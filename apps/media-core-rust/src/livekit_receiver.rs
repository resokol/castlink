//! Opt-in subscriber for the existing CastLink slot output contract.
//! No publication, camera/microphone capture, or server configuration changes.
use crate::{Frame, SlotBuffer};
use crate::recovery::{binding_action, stale_reconnecting_video, BindingAction, JoinRetry, RejoinBudget, Transport};
use futures_util::StreamExt;
use livekit::prelude::*;
use livekit::webrtc::{
    audio_stream::native::NativeAudioStream, video_frame::VideoBuffer,
    video_stream::native::NativeVideoStream,
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{sync::watch, task::JoinHandle};
use url::Url;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReceiverError {
    InvalidLink,
    Network,
    Revoked,
    Response,
    Connect,
    Closed,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Camera,
    Screen,
}
impl Source {
    fn as_str(self) -> &'static str {
        match self {
            Self::Camera => "camera",
            Self::Screen => "screen",
        }
    }
}
pub struct SlotLink {
    api: Url,
    livekit: String,
    access: String,
    studio: String,
    source: Source,
}
impl SlotLink {
    pub fn parse(link: &str, trusted_origin: &str) -> Result<Self, ReceiverError> {
        use ReceiverError::InvalidLink as E;
        if link.len() > 12_000 {
            return Err(E);
        }
        let base = Url::parse(trusted_origin).map_err(|_| E)?;
        if base.scheme() != "https"
            || base.host_str().is_none()
            || !base.username().is_empty()
            || base.password().is_some()
            || base.path() != "/"
            || base.query().is_some()
            || base.fragment().is_some()
        {
            return Err(E);
        }
        let page = base.join(link).map_err(|_| E)?;
        if page.origin() != base.origin()
            || !page.username().is_empty()
            || page.password().is_some()
        {
            return Err(E);
        }
        let path = page
            .path()
            .strip_prefix("/output/slot/")
            .ok_or(E)?
            .trim_end_matches('/');
        if path.is_empty()
            || path.len() > 100
            || !path
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(E);
        }
        let mut query = page.query_pairs();
        let source = match query
            .find(|(k, _)| k == "source")
            .map(|(_, v)| v.into_owned())
            .as_deref()
        {
            None | Some("camera") => Source::Camera,
            Some("screen") => Source::Screen,
            _ => return Err(E),
        };
        let studio = page
            .query_pairs()
            .find(|(k, _)| k == "studioId")
            .map(|(_, v)| v.into_owned())
            .unwrap_or_else(|| "studio-default".into());
        if !(6..=128).contains(&studio.len())
            || !studio
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
        {
            return Err(E);
        }
        let access = url::form_urlencoded::parse(page.fragment().unwrap_or("").as_bytes())
            .find(|(k, _)| k == "access")
            .map(|(_, v)| v.into_owned())
            .ok_or(E)?;
        if access.is_empty() || access.bytes().any(|b| b <= 32 || b == 127) {
            return Err(E);
        }
        let mut api = base.join("/api/caster-slot-output").map_err(|_| E)?;
        api.query_pairs_mut()
            .append_pair("studioId", &studio)
            .append_pair("slot", path)
            .append_pair("source", source.as_str())
            .append_pair("client", &uuid::Uuid::new_v4().to_string());
        let mut lk = base.clone();
        lk.set_scheme("wss").map_err(|_| E)?;
        Ok(Self {
            api,
            livekit: lk.origin().ascii_serialization(),
            access,
            studio,
            source,
        })
    }
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Target {
    identity: String,
    participant_sid: Option<String>,
    session_id: String,
    generation: Option<u64>,
    #[serde(default)]
    legacy: bool,
}
#[derive(Clone, Deserialize, PartialEq, Eq)]
struct Peer {
    identity: String,
    sid: String,
}
#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Alias {
    owner: Peer,
    helper: Peer,
    video_track_sid: String,
    audio_track_sid: Option<String>,
}
#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    revision: u64,
    phase: String,
    target: Option<Target>,
    source: Source,
    remote_pc_source: Option<Alias>,
}
#[derive(Deserialize)]
struct Response {
    snapshot: Snapshot,
    token: String,
    room: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Metadata {
    admission_id: Option<String>,
    admission_generation: Option<u64>,
    role: Option<String>,
    studio_id: Option<String>,
    video_rotation: Option<serde_json::Value>,
}
fn admits(target: &Target, sid: &str, metadata: &str, studio: &str) -> bool {
    if target.participant_sid.as_deref() != Some(sid) {
        return false;
    }
    let Ok(meta) = serde_json::from_str::<Metadata>(metadata) else {
        return false;
    };
    (meta.admission_id.as_deref() == Some(target.session_id.as_str())
        && meta.admission_generation == target.generation)
        || (target.legacy
            && meta.role.as_deref() == Some("guest")
            && meta.studio_id.as_deref() == Some(studio))
}
fn selected(
    room: &Room,
    snap: &Snapshot,
    studio: &str,
) -> (Vec<RemoteTrackPublication>, u16, Option<String>) {
    if snap.phase != "assigned" {
        return (vec![], 0, None);
    }
    let Some(target) = &snap.target else {
        return (vec![], 0, None);
    };
    let participants = room.remote_participants();
    let Some(owner) = participants
        .values()
        .find(|p| p.identity().as_str() == target.identity)
    else {
        return (vec![], 0, None);
    };
    if !admits(target, owner.sid().as_str(), &owner.metadata(), studio) {
        return (vec![], 0, None);
    }
    let name: String = owner
        .name()
        .chars()
        .filter(|c| !c.is_control())
        .take(120)
        .collect();
    let assignment = if name.is_empty() { None } else { Some(name) };
    let owner_rotation = if snap.source == Source::Camera {
        serde_json::from_str::<Metadata>(&owner.metadata())
            .ok()
            .and_then(|m| m.video_rotation)
            .and_then(|v| v.as_u64())
            .and_then(|v| u16::try_from(v).ok())
            .filter(|r| [0, 90, 180, 270].contains(r))
            .unwrap_or(0)
    } else {
        0
    };
    let mut exact = None;
    let sender = if snap.source == Source::Screen {
        if let Some(alias) = &snap.remote_pc_source {
            if alias.owner.identity != target.identity || alias.owner.sid != owner.sid().as_str() {
                return (vec![], 0, assignment);
            }
            let Some(helper) = participants.values().find(|p| {
                p.identity().as_str() == alias.helper.identity
                    && p.sid().as_str() == alias.helper.sid
            }) else {
                return (vec![], 0, assignment);
            };
            exact = Some(alias);
            helper
        } else {
            owner
        }
    } else {
        owner
    };
    let (video, audio) = match snap.source {
        Source::Camera => (TrackSource::Camera, TrackSource::Microphone),
        Source::Screen => (TrackSource::Screenshare, TrackSource::ScreenshareAudio),
    };
    let pubs = sender.track_publications();
    let mut out = vec![];
    if let Some(p) = pubs
        .values()
        .filter(|p| {
            p.source() == video && exact.map_or(true, |a| p.sid().as_str() == a.video_track_sid)
        })
        .min_by_key(|p| p.sid())
    {
        out.push(p.clone());
    } else if exact.is_some() {
        return (out, 0, assignment);
    }
    if let Some(p) = pubs
        .values()
        .filter(|p| {
            p.source() == audio
                && exact.map_or(true, |a| {
                    a.audio_track_sid.as_deref() == Some(p.sid().as_str())
                })
        })
        .min_by_key(|p| p.sid())
    {
        out.push(p.clone());
    }
    (out, owner_rotation, assignment)
}
async fn snapshot(http: &reqwest::Client, link: &SlotLink) -> Result<Response, ReceiverError> {
    let mut response = http
        .get(link.api.clone())
        .header("x-castlink-slot-access", &link.access)
        .send()
        .await
        .map_err(|_| ReceiverError::Network)?;
    if matches!(response.status().as_u16(), 403 | 410) {
        return Err(ReceiverError::Revoked);
    }
    if !response.status().is_success() {
        return Err(ReceiverError::Network);
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ReceiverError::Network)? {
        if data.len() + chunk.len() > 128 * 1024 {
            return Err(ReceiverError::Response);
        }
        data.extend_from_slice(&chunk);
    }
    let result: Response = serde_json::from_slice(&data).map_err(|_| ReceiverError::Response)?;
    if result.token.is_empty() || result.room.is_empty() || result.snapshot.source != link.source {
        return Err(ReceiverError::Response);
    }
    Ok(result)
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ReceiverPhase {
    #[default]
    Connecting,
    Waiting,
    Source,
    Unavailable,
    Revoked,
}
impl ReceiverPhase {
    pub fn name(self) -> &'static str {
        match self {
            Self::Connecting => "connecting",
            Self::Waiting => "waiting",
            Self::Source => "source",
            Self::Unavailable => "unavailable",
            Self::Revoked => "revoked",
        }
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ReceiverStatus {
    pub video_frames: u64,
    pub audio_samples: u64,
    pub width: u32,
    pub height: u32,
    pub invalid_frames: u64,
    pub reader_restarts: u64,
    pub connected: bool,
    pub expects_video: bool,
    pub audio_active: bool,
    pub phase: ReceiverPhase,
}
pub struct ReceiverBuffer {
    pub slot: SlotBuffer,
    pub status: ReceiverStatus,
    pub assignment: Option<String>,
    last_video: Instant,
    generation: u64,
    video_epoch: u64,
    owner_rotation: u16,
    audio_epoch: u64,
}
impl ReceiverBuffer {
    pub fn new() -> Self {
        Self {
            slot: SlotBuffer::new(1),
            status: ReceiverStatus::default(),
            assignment: None,
            last_video: Instant::now(),
            generation: 1,
            video_epoch: 1,
            owner_rotation: 0,
            audio_epoch: 1,
        }
    }
    pub fn video_age_ms(&self) -> Option<u64> {
        (self.status.width > 0 && self.status.height > 0)
            .then(|| self.last_video.elapsed().as_millis().min(u64::MAX as u128) as u64)
    }
    fn clear_video(&mut self) {
        self.video_epoch += 1;
        self.slot.clear_video();
        self.status.width = 0;
        self.status.height = 0;
        self.last_video = Instant::now();
    }
    fn clear_audio(&mut self) {
        self.audio_epoch += 1;
        self.slot.clear_audio();
        self.status.audio_active = false;
    }
    fn reset(&mut self) {
        self.generation += 1;
        self.owner_rotation = 0;
        self.assignment = None;
        self.status.audio_active = false;
        self.video_epoch += 1;
        self.audio_epoch += 1;
        let _ = self.slot.replace(self.generation);
        self.status.width = 0;
        self.status.height = 0;
        self.last_video = Instant::now();
    }
}
pub type SharedBuffer = Arc<Mutex<ReceiverBuffer>>;

/// Copy I420 rows without SDK stride padding. Odd dimensions are cropped to even.
fn pack_i420(
    width: u32,
    height: u32,
    planes: [&[u8]; 3],
    strides: [u32; 3],
) -> Option<(u32, u32, Vec<u8>)> {
    let (w, h) = (width & !1, height & !1);
    if w == 0 || h == 0 || width > 3840 || height > 2160 {
        return None;
    }
    let mut data = Vec::with_capacity(w as usize * h as usize * 3 / 2);
    for (index, plane) in planes.iter().enumerate() {
        let (cols, rows) = if index == 0 { (w, h) } else { (w / 2, h / 2) };
        let stride = strides[index] as usize;
        if stride < cols as usize {
            return None;
        }
        for row in 0..rows as usize {
            let start = row.checked_mul(stride)?;
            data.extend_from_slice(plane.get(start..start.checked_add(cols as usize)?)?);
        }
    }
    Some((w, h, data))
}
struct Reader {
    task: JoinHandle<()>,
    rtc_id: String,
    video: bool,
}
impl Drop for Reader {
    fn drop(&mut self) {
        self.task.abort();
    }
}
// Recovery is bounded for a continuous outage. Real decoded frames, not
// connection-state events or audio, replenish the per-camera budget.
#[derive(Default)]
struct CameraRecoveryBudget {
    received: u64,
    attempts: u8,
}
impl CameraRecoveryBudget {
    fn should_restart(&mut self, received: u64, stalled: bool) -> bool {
        if received != self.received {
            self.received = received;
            self.attempts = 0;
        }
        if stalled && self.attempts < 2 {
            self.attempts += 1;
            true
        } else {
            false
        }
    }
}
struct Binding {
    publications: HashMap<TrackSid, RemoteTrackPublication>,
    readers: HashMap<TrackSid, Reader>,
    camera_recovery: CameraRecoveryBudget,
}
impl Binding {
    fn new() -> Self {
        Self {
            publications: HashMap::new(),
            readers: HashMap::new(),
            camera_recovery: CameraRecoveryBudget::default(),
        }
    }
    fn clear(&mut self, buffer: &SharedBuffer) {
        if let Ok(mut b) = buffer.lock() {
            b.reset();
            b.status.expects_video = false;
        }
        self.readers.clear();
        self.camera_recovery = CameraRecoveryBudget::default();
        for (_, p) in self.publications.drain() {
            p.set_subscribed(false);
        }
    }
    fn reconcile(
        &mut self,
        desired: Vec<RemoteTrackPublication>,
        rotation: u16,
        source: Source,
        buffer: &SharedBuffer,
    ) -> bool {
        let ids: Vec<_> = desired.iter().map(|p| p.sid()).collect();
        // Track replacements are local to one media kind. A camera mute or
        // reader ending must not flush the microphone's PCM queue.
        let (mut clear_video, mut clear_audio) = (false, false);
        self.readers.retain(|id, r| {
            let current = desired.iter().find(|p| p.sid() == *id).and_then(|p| {
                if p.is_muted() {
                    None
                } else {
                    p.track()
                }
            });
            let stale = r.task.is_finished()
                || current
                    .map(|t| match t {
                        RemoteTrack::Video(t) => t.rtc_track().id(),
                        RemoteTrack::Audio(t) => t.rtc_track().id(),
                    })
                    .as_deref()
                    != Some(&r.rtc_id);
            if stale {
                if r.video {
                    clear_video = true;
                } else {
                    clear_audio = true;
                }
            }
            !stale
        });
        if let Ok(mut b) = buffer.lock() {
            if clear_video {
                self.camera_recovery = CameraRecoveryBudget::default();
                b.clear_video();
            }
            if clear_audio {
                b.clear_audio();
            }
        }
        self.publications.retain(|id, p| {
            if ids.contains(id) {
                true
            } else {
                p.set_subscribed(false);
                false
            }
        });
        let expects = desired.iter().any(|p| {
            matches!(p.source(), TrackSource::Camera | TrackSource::Screenshare) && !p.is_muted()
        });
        let mut restart = false;
        let mut exhausted = false;
        if let Ok(mut b) = buffer.lock() {
            b.status.expects_video = expects;
            b.owner_rotation = rotation;
            let stalled = source == Source::Camera
                && expects
                && b.last_video.elapsed() > Duration::from_secs(8);
            if self.camera_recovery.should_restart(b.status.video_frames, stalled) {
                b.status.reader_restarts += 1;
                b.clear_video();
                restart = true;
            } else if stalled {
                exhausted = true;
            }
        }
        if restart {
            self.readers.retain(|_, r| !r.video);
        }
        for p in desired {
            let id = p.sid();
            // A full SDK reconnect can recreate a publication with the same SID.
            // Its desired-subscription state is independent of the previous handle.
            if !self.publications.contains_key(&id) || !p.is_desired() {
                p.set_subscribed(true);
                if p.simulcasted() && p.kind() == TrackKind::Video {
                    p.set_video_quality(livekit::track::VideoQuality::High);
                }
                self.publications.insert(id.clone(), p.clone());
            }
            if p.is_muted() || self.readers.contains_key(&id) {
                continue;
            }
            let Some(track) = p.track() else {
                continue;
            };
            let (generation, video_epoch, audio_epoch) = {
                let b = buffer.lock().unwrap();
                (b.generation, b.video_epoch, b.audio_epoch)
            };
            let shared = buffer.clone();
            let (rtc_id, task, video) = match track {
                RemoteTrack::Video(track) => {
                    let id = track.rtc_track().id();
                    let mut stream = NativeVideoStream::new(track.rtc_track());
                    (
                        id,
                        tokio::spawn(async move {
                            while let Some(frame) = stream.next().await {
                                if frame.buffer.width() > 3840 || frame.buffer.height() > 2160 {
                                    continue;
                                }
                                let i420 = frame.buffer.to_i420();
                                let (y, u, v) = i420.data();
                                let (sy, su, sv) = i420.strides();
                                let packed =
                                    pack_i420(i420.width(), i420.height(), [y, u, v], [sy, su, sv]);
                                let Ok(mut b) = shared.lock() else {
                                    break;
                                };
                                if b.generation != generation || b.video_epoch != video_epoch {
                                    break;
                                }
                                if let Some((width, height, data)) = packed {
                                    let rotation = (frame.rotation as u16 + b.owner_rotation) % 360;
                                    if b.slot
                                        .push_video_rotated(
                                            Frame {
                                                generation,
                                                width,
                                                height,
                                                data,
                                            },
                                            rotation,
                                        )
                                        .is_ok()
                                    {
                                        b.status.video_frames += 1;
                                        b.status.width = width;
                                        b.status.height = height;
                                        b.last_video = Instant::now();
                                    }
                                } else {
                                    b.status.invalid_frames += 1;
                                }
                            }
                        }),
                        true,
                    )
                }
                RemoteTrack::Audio(track) => {
                    let id = track.rtc_track().id();
                    let mut stream = NativeAudioStream::new(track.rtc_track(), 48_000, 2);
                    (
                        id,
                        tokio::spawn(async move {
                            while let Some(frame) = stream.next().await {
                                let Ok(mut b) = shared.lock() else {
                                    break;
                                };
                                if b.generation != generation || b.audio_epoch != audio_epoch {
                                    break;
                                }
                                if frame.sample_rate == 48_000
                                    && frame.num_channels == 2
                                    && b.slot.push_audio(generation, &frame.data).is_ok()
                                {
                                    b.status.audio_samples += frame.data.len() as u64;
                                    b.status.audio_active = true;
                                }
                            }
                        }),
                        false,
                    )
                }
            };
            self.readers.insert(
                id,
                Reader {
                    task,
                    rtc_id,
                    video,
                },
            );
        }
        exhausted
    }
}

// Polling and reconnection do not run inside the decoder workers. Dropping the
// stop sender is equivalent to stopping this receiver.
pub async fn receive(
    link: SlotLink,
    buffer: SharedBuffer,
    mut stop: watch::Receiver<bool>,
) -> Result<(), ReceiverError> {
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|_| ReceiverError::Network)?;
    let mut binding = Binding::new();
    let mut room: Option<Room> = None;
    let mut events: Option<tokio::sync::mpsc::UnboundedReceiver<RoomEvent>> = None;
    let mut accepted: Option<Snapshot> = None;
    let mut snapshot_unavailable = false;
    let mut last_revision = None;
    let mut active_room = String::new();
    let mut join_retry = JoinRetry::default();
    let mut rejoin_budget = RejoinBudget::default();
    // HTTP latency never blocks room event handling or decoder tasks.
    let link = Arc::new(link);
    let polling_link = link.clone();
    let (updates, mut snapshots) = tokio::sync::mpsc::channel(1);
    let mut polling = stop.clone();
    let poll_task = tokio::spawn(async move {
        let mut timer = tokio::time::interval(Duration::from_secs(1));
        timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            if *polling.borrow() {
                break;
            }
            tokio::select! {_=timer.tick()=>{},_=polling.changed()=>break}
            let next =
                tokio::select! {r=snapshot(&http,&polling_link)=>r,_=polling.changed()=>break};
            let revoked = matches!(next, Err(ReceiverError::Revoked));
            if updates.send(next).await.is_err() || revoked {
                break;
            }
        }
    });
    let mut inspect = tokio::time::interval(Duration::from_millis(250));
    inspect.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let result = loop {
        if *stop.borrow() {
            break Ok(());
        }
        tokio::select! {
            _=stop.changed()=>break Ok(()),
            next=snapshots.recv()=>{
                let Some(next)=next else{break Err(ReceiverError::Closed);};
                match next{
                    Err(ReceiverError::Revoked)=>break Err(ReceiverError::Revoked),
                    Err(_)=>{
                        snapshot_unavailable=true;
                        accepted=None;binding.clear(&buffer);
                        if let Ok(mut b)=buffer.lock(){b.status.phase=ReceiverPhase::Unavailable;}
                        if let Some(old)=room.take(){let _=old.close().await;}
                        events=None;
                    }
                    Ok(next)=>{
                        snapshot_unavailable=false;
                        if active_room!=next.room{
                            binding.clear(&buffer);accepted=None;
                            if let Some(old)=room.take(){let _=old.close().await;}
                            events=None;active_room=next.room;last_revision=None;join_retry.reset();rejoin_budget.reset();
                        }
                        if last_revision.is_some_and(|old|old>next.snapshot.revision){continue;}
                        last_revision=Some(next.snapshot.revision);
                        if accepted.as_ref().is_some_and(|old|old.target!=next.snapshot.target||old.remote_pc_source!=next.snapshot.remote_pc_source||old.phase!=next.snapshot.phase){
                            // Native SDK/SFU may retain the old peer-connection receiver after
                            // unsubscribe/resubscribe to the same SID. Use a fresh per-slot
                            // room for an assignment change; other slots are independent.
                            binding.clear(&buffer);
                            if let Some(old)=room.take(){let _=old.close().await;}
                            events=None;rejoin_budget.reset();
                        }
                        let assigned=next.snapshot.phase=="assigned"&&next.snapshot.target.is_some();
                        accepted=Some(next.snapshot);
                        if assigned&&join_retry.ready(Instant::now())&&room.as_ref().map_or(true,|r|r.connection_state()==ConnectionState::Disconnected){
                            binding.clear(&buffer);
                            if let Ok(mut b)=buffer.lock(){b.status.phase=ReceiverPhase::Connecting;}
                            if let Some(old)=room.take(){let _=old.close().await;}
                            events=None;
                            let mut options=RoomOptions::default();
                            options.auto_subscribe=false;options.adaptive_stream=false;options.dynacast=false;
                            options.single_peer_connection=false;options.join_retries=0;options.connect_timeout=Duration::from_secs(8);
                            let joined=tokio::select!{r=Room::connect(&link.livekit,&next.token,options)=>r,_=stop.changed()=>break Ok(())};
                            if let Ok((new,rx))=joined{
                                if new.name()!=active_room{let _=new.close().await;break Err(ReceiverError::Response);}
                                room=Some(new);events=Some(rx);join_retry.reset();
                            }else{join_retry.failed(Instant::now());}
                        }
                    }
                }
            }
            _=inspect.tick()=>{},
            _=async {match events.as_mut(){Some(rx)=>{let _=rx.recv().await;},None=>std::future::pending::<()>().await}}=>{}
        }
        let transport = match room.as_ref().map(|r| r.connection_state()) {
            Some(ConnectionState::Connected) => Transport::Connected,
            Some(ConnectionState::Reconnecting) => Transport::Reconnecting,
            _ => Transport::Disconnected,
        };
        let connected = transport == Transport::Connected;
        let authorized = !snapshot_unavailable && accepted.as_ref()
            .is_some_and(|s| s.phase == "assigned" && s.target.is_some());
        if let Ok(mut b) = buffer.lock() {
            b.status.connected = connected;
        }
        match binding_action(authorized, transport) {
            BindingAction::Reconcile => {
                let (desired, rotation, assignment) = match (&room, &accepted) {
                    (Some(r), Some(s)) => selected(r, s, &link.studio),
                    _ => (vec![], 0, None),
                };
                let exhausted = binding.reconcile(desired, rotation, link.source, &buffer);
                let received = if let Ok(mut b) = buffer.lock() {
                    b.assignment = assignment;
                    b.status.video_frames
                } else { 0 };
                if rejoin_budget.allow(received, exhausted) {
                    // A running reader may be unusable even after two local repairs.
                    // Retire this slot's room first; the next authorized snapshot
                    // supplies the join token. Never overlap live rooms of one identity.
                    binding.clear(&buffer);
                    if let Some(old) = room.take() {
                        let closed = old.close().await.is_ok()
                            || old.connection_state() == ConnectionState::Disconnected;
                        if closed {
                            events = None;
                            join_retry.reset();
                        } else {
                            room = Some(old);
                        }
                    }
                }
            }
            BindingAction::Retain => {
                // The SDK owns signal/ICE resume. Do not destroy its still-valid
                // readers. Never replay an arbitrarily old image during an outage;
                // clear only the cached pixel buffer, not its reader epoch.
                if let Ok(mut b) = buffer.lock() {
                    if stale_reconnecting_video(transport, b.last_video.elapsed()) {
                        b.slot.clear_video();
                        b.status.width = 0;
                        b.status.height = 0;
                    }
                }
            }
            BindingAction::Clear => {
                if !binding.publications.is_empty() || !binding.readers.is_empty() {
                    binding.clear(&buffer);
                }
            }
        }
        let connected = room.as_ref().is_some_and(|r| r.connection_state() == ConnectionState::Connected);
        if let Ok(mut b) = buffer.lock() {
            b.status.connected = connected;
            if !connected {
                b.assignment = None;
            }
            b.status.phase = if snapshot_unavailable {
                ReceiverPhase::Unavailable
            } else if accepted
                .as_ref()
                .is_some_and(|s| s.phase != "assigned" || s.target.is_none())
            {
                ReceiverPhase::Waiting
            } else if connected
                && (if b.status.expects_video {
                    b.status.width > 0
                } else {
                    b.status.audio_active || b.status.width > 0
                })
            {
                ReceiverPhase::Source
            } else {
                ReceiverPhase::Connecting
            };
        }
        if events.as_ref().is_some_and(|rx| rx.is_closed()) {
            events = None;
        }
    };
    poll_task.abort();
    let _ = poll_task.await;
    binding.clear(&buffer);
    if let Ok(mut b) = buffer.lock() {
        b.status.connected = false;
        b.status.phase = if result == Err(ReceiverError::Revoked) {
            ReceiverPhase::Revoked
        } else {
            ReceiverPhase::Waiting
        };
    }
    if let Some(room) = room {
        let _ = room.close().await;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn camera_recovery_is_bounded_until_actual_decoded_progress() {
        let mut budget = CameraRecoveryBudget::default();
        assert!(!budget.should_restart(20, false));
        assert!(budget.should_restart(20, true));
        assert!(budget.should_restart(20, true));
        for _ in 0..100 {
            assert!(!budget.should_restart(20, true));
        }
        assert!(!budget.should_restart(21, false));
        assert!(budget.should_restart(21, true));
    }
    #[test]
    fn link_keeps_capability_out_of_url_and_rejects_other_origin() {
        let link = SlotLink::parse(
            "https://studio.example/output/slot/a?source=screen#access=abc",
            "https://studio.example",
        )
        .unwrap();
        assert_eq!(link.livekit, "wss://studio.example");
        assert!(!link.api.as_str().contains("abc"));
        assert!(SlotLink::parse(
            "https://other.example/output/slot/a#access=abc",
            "https://studio.example"
        )
        .is_err());
        assert!(SlotLink::parse("/output/slot/a#access=abc", "http://studio.example").is_err());
    }
    #[test]
    fn assignment_requires_sid_and_admission_generation() {
        let t = Target {
            identity: "guest".into(),
            participant_sid: Some("PA_1".into()),
            session_id: "s".into(),
            generation: Some(3),
            legacy: false,
        };
        assert!(admits(
            &t,
            "PA_1",
            r#"{"admissionId":"s","admissionGeneration":3}"#,
            "studio-default"
        ));
        assert!(admits(
            &t,
            "PA_1",
            r#"{"admissionId":"s","admissionGeneration":3,"videoRotation":"invalid"}"#,
            "studio-default"
        ));
        assert!(!admits(
            &t,
            "PA_2",
            r#"{"admissionId":"s","admissionGeneration":3}"#,
            "studio-default"
        ));
        assert!(!admits(
            &t,
            "PA_1",
            r#"{"admissionId":"s","admissionGeneration":2}"#,
            "studio-default"
        ));
    }
    #[test]
    fn packed_rows_drop_padding_and_odd_edges() {
        let (w, h, bytes) = pack_i420(
            3,
            3,
            [
                &[1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 0],
                &[10, 0, 0, 0],
                &[11, 0, 0, 0],
            ],
            [4, 2, 2],
        )
        .unwrap();
        assert_eq!((w, h), (2, 2));
        assert_eq!(bytes, [1, 2, 4, 5, 10, 11]);
        assert!(pack_i420(2, 2, [&[1], &[2], &[3]], [2, 1, 1]).is_none());
    }
    // Explicit opt-in; fixed loopback endpoints and synthetic media only.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "requires an isolated LiveKit dev server on 127.0.0.1:17880"]
    async fn local_livekit_camera_audio_and_unassignment() {
        use livekit::webrtc::{
            audio_frame::AudioFrame,
            audio_source::{native::NativeAudioSource, AudioSourceOptions, RtcAudioSource},
            video_frame::{I420Buffer, VideoFrame, VideoRotation},
            video_source::{native::NativeVideoSource, RtcVideoSource, VideoResolution},
        };
        use std::io::{Read, Write};
        let pub_token =
            std::env::var("CASTLINK_LOCAL_PUBLISHER_TOKEN").expect("local fixture token");
        let sub_token =
            std::env::var("CASTLINK_LOCAL_RECEIVER_TOKEN").expect("local fixture token");
        let endpoint = "ws://127.0.0.1:17880";
        let mut options = RoomOptions::default();
        options.auto_subscribe = false;
        options.join_retries = 0;
        options.single_peer_connection = false;
        let (publisher, _events) = Room::connect(endpoint, &pub_token, options)
            .await
            .expect("local publisher");
        let sid = publisher.local_participant().sid().to_string();
        let video = NativeVideoSource::new(
            VideoResolution {
                width: 640,
                height: 360,
            },
            false,
        );
        let audio = NativeAudioSource::new(AudioSourceOptions::default(), 48_000, 2, 100);
        let vt =
            LocalVideoTrack::create_video_track("camera", RtcVideoSource::Native(video.clone()));
        let at = LocalAudioTrack::create_audio_track("mic", RtcAudioSource::Native(audio.clone()));
        publisher
            .local_participant()
            .publish_track(
                LocalTrack::Video(vt),
                TrackPublishOptions {
                    source: TrackSource::Camera,
                    simulcast: false,
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        publisher
            .local_participant()
            .publish_track(
                LocalTrack::Audio(at),
                TrackPublishOptions {
                    source: TrackSource::Microphone,
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let video_task = tokio::spawn(async move {
            loop {
                let mut buffer = I420Buffer::new(640, 360);
                let (y, u, v) = buffer.data_mut();
                y.fill(180);
                u.fill(128);
                v.fill(128);
                video.capture_frame(&VideoFrame::new(VideoRotation::VideoRotation0, buffer));
                tokio::time::sleep(Duration::from_millis(33)).await;
            }
        });
        let audio_task = tokio::spawn(async move {
            let mut phase = 0usize;
            loop {
                let samples: Vec<i16> = (0..480)
                    .flat_map(|_| {
                        let value = (5000.0
                            * (phase as f64 * 440.0 * std::f64::consts::TAU / 48000.0).sin())
                            as i16;
                        phase += 1;
                        [value, value]
                    })
                    .collect();
                let frame = AudioFrame {
                    data: samples.into(),
                    sample_rate: 48000,
                    num_channels: 2,
                    samples_per_channel: 480,
                };
                if audio.capture_frame(&frame).await.is_err() {
                    break;
                }
            }
        });
        let make_body = |revision: u64, assigned: bool| {
            let target = if assigned {
                serde_json::json!({"identity":"rust-test-publisher","participantSid":sid,"sessionId":"test-admission","generation":1})
            } else {
                serde_json::Value::Null
            };
            serde_json::json!({"snapshot":{"revision":revision,"phase":if assigned{"assigned"}else{"empty"},"target":target,"source":"camera"},"token":sub_token,"room":"rust-local-test"}).to_string()
        };
        let body = Arc::new(Mutex::new(make_body(1, true)));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let fixture_body = body.clone();
        let status_code = Arc::new(std::sync::atomic::AtomicU16::new(200));
        let fixture_status = status_code.clone();
        let fixture_stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stopped = fixture_stop.clone();
        let fixture = std::thread::spawn(move || {
            while !stopped.load(std::sync::atomic::Ordering::Relaxed) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
                        let mut req = [0; 4096];
                        let _ = stream.read(&mut req);
                        let body = fixture_body.lock().unwrap().clone();
                        let code = fixture_status.load(std::sync::atomic::Ordering::Relaxed);
                        let _=write!(stream,"HTTP/1.1 {} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",code,body.len(),body);
                    }
                    Err(_) => std::thread::sleep(Duration::from_millis(10)),
                }
            }
        });
        // The loopback HTTP endpoint is constructed only inside this test.
        // The public parser always requires same-origin HTTPS/WSS.
        let link = SlotLink {
            api: Url::parse(&format!("http://{addr}/api/caster-slot-output")).unwrap(),
            livekit: std::env::var("CASTLINK_LOCAL_RECEIVER_ENDPOINT").unwrap_or_else(|_| endpoint.into()),
            access: "fixture".into(),
            studio: "studio-default".into(),
            source: Source::Camera,
        };
        let buffer = Arc::new(Mutex::new(ReceiverBuffer::new()));
        #[cfg(feature = "ndi-output")]
        let ndi_worker = if let Some(path) = std::env::var_os("CASTLINK_LOCAL_NDI_FIXTURE") {
            use crate::{
                ndi::NdiWorker,
                output::{self, Format, OutputError},
            };
            let source = buffer.clone();
            Some(
                NdiWorker::start(
                    Some(path.into()),
                    "LocalLiveKit".into(),
                    Format {
                        width: 640,
                        height: 360,
                        fps: 60,
                    },
                    move |pcm, skip| {
                        output::pull_slot(
                            &mut source.lock().map_err(|_| OutputError::Source)?.slot,
                            pcm,
                            skip,
                        )
                    },
                )
                .unwrap(),
            )
        } else {
            None
        };
        #[cfg(feature = "ndi-output")]
        let ndi_enabled = ndi_worker.is_some();
        #[cfg(not(feature = "ndi-output"))]
        let ndi_enabled = false;
        #[cfg(feature = "srt-output")]
        let srt_worker = if let Ok(port) = std::env::var("CASTLINK_LOCAL_SRT_PORT") {
            use crate::{
                output::{self, Format, OutputError},
                srt::{Config, Mode, SrtWorker},
            };
            let source = buffer.clone();
            let ffmpeg = std::env::var_os("CASTLINK_TEST_FFMPEG")
                .unwrap_or_else(|| "/usr/bin/ffmpeg".into());
            Some(
                SrtWorker::start(
                    ffmpeg.into(),
                    None,
                    Config {
                        mode: Mode::Caller,
                        address: "127.0.0.1".into(),
                        port: port.parse().unwrap(),
                        latency_ms: 120,
                        passphrase: "fixture&only@secret".into(),
                        key_length: 16,
                        stream_id: String::new(),
                        local_address: None,
                        bitrate_kbps: 1500,
                    },
                    Format {
                        width: 640,
                        height: 360,
                        fps: 30,
                    },
                    move |pcm, skip| {
                        output::pull_slot(
                            &mut source.lock().map_err(|_| OutputError::Source)?.slot,
                            pcm,
                            skip,
                        )
                    },
                )
                .unwrap(),
            )
        } else {
            None
        };
        #[cfg(feature = "srt-output")]
        let srt_enabled = srt_worker.is_some();
        #[cfg(not(feature = "srt-output"))]
        let srt_enabled = false;
        #[cfg(feature = "omt-output")]
        let omt_worker = if let Some(path) = std::env::var_os("CASTLINK_LOCAL_OMT_FIXTURE") {
            use crate::{
                omt::{OmtWorker, Quality},
                output::{self, Format, OutputError},
            };
            let source = buffer.clone();
            Some(
                OmtWorker::start(
                    path.into(),
                    "LocalLiveKitOMT".into(),
                    Format {
                        width: 640,
                        height: 360,
                        fps: 60,
                    },
                    Quality::Default,
                    move |pcm, skip| {
                        output::pull_slot(
                            &mut source.lock().map_err(|_| OutputError::Source)?.slot,
                            pcm,
                            skip,
                        )
                    },
                )
                .unwrap(),
            )
        } else {
            None
        };
        #[cfg(feature = "omt-output")]
        let omt_enabled = omt_worker.is_some();
        #[cfg(not(feature = "omt-output"))]
        let omt_enabled = false;
        assert!(
            (srt_enabled as u8 + ndi_enabled as u8 + omt_enabled as u8) <= 1,
            "only one output may consume a test slot"
        );
        let (stop, rx) = watch::channel(false);
        let receiver = tokio::spawn(receive(link, buffer.clone(), rx));
        let media = tokio::time::timeout(Duration::from_secs(20), async {
            loop {
                {
                    let mut b = buffer.lock().unwrap();
                    if b.status.video_frames >= 15 && b.status.audio_samples >= 48000 && b.status.phase == ReceiverPhase::Source && b.assignment.as_deref() == Some("Fixture caster") {
                        let frame = b.slot.video_for_tick().unwrap();
                        assert_eq!((frame.width, frame.height), (640, 360));
                        assert!(frame.data[0] > 140);
                        if ndi_enabled || srt_enabled || omt_enabled {
                            break;
                        }
                        let mut out = [0; 4800];
                        b.slot.read_audio(&mut out).unwrap();
                        if out.iter().any(|s| s.abs() > 100) {
                            break;
                        }
                    }
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await;
        if srt_enabled {
            tokio::time::sleep(Duration::from_millis(1200)).await;
        }
        if let Ok(block_file) = std::env::var("CASTLINK_LOCAL_SIGNAL_BLOCK_FILE") {
            // The fixture controls only a local TCP signaling relay, not RTP or
            // the publisher. Each outage keeps valid assignment polling active.
            assert!(media.is_ok(), "require a healthy source before outage matrix");
            for seconds in [1, 3, 10, 30] {
                let before = buffer.lock().unwrap().status.video_frames;
                std::fs::write(&block_file, b"blocked").unwrap();
                tokio::time::sleep(Duration::from_secs(seconds)).await;
                let during = buffer.lock().unwrap().status.video_frames;
                std::fs::remove_file(&block_file).unwrap();
                let started = Instant::now();
                let result = tokio::time::timeout(Duration::from_secs(25), async {
                    loop {
                        let b = buffer.lock().unwrap().status;
                        if b.phase == ReceiverPhase::Source && b.video_frames >= during + 10 { break; }
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }).await;
                if result.is_err() {
                    eprintln!("signal outage {seconds}s: before={before}, during={during}, status={:?}", buffer.lock().unwrap().status);
                }
                result.expect("RTC signal must recover without manual restart");
                println!("local signaling outage {seconds}s: {} decoded frames during outage; restored in {}ms", during - before, started.elapsed().as_millis());
            }
        }
        // Real local RTC transport: simulated temporary HTTP service failures
        // must not preserve an unverified assignment, and the receiver must
        // recover by itself after a successful snapshot. Keep the native sink
        // fixture tests short; the long outage matrix runs in the receiver test.
        if !ndi_enabled && !srt_enabled && !omt_enabled {
            use std::sync::atomic::Ordering;
            for seconds in [1, 3, 10, 30] {
                status_code.store(503, Ordering::Relaxed);
                tokio::time::timeout(Duration::from_secs(12), async {
                    loop {
                        let cleared = {
                            let mut b = buffer.lock().unwrap();
                            b.status.phase == ReceiverPhase::Unavailable
                                && b.slot.video_for_tick().is_none()
                        };
                        if cleared { break; }
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }).await.expect("temporary snapshot failure must clear stale video");
                let paused = buffer.lock().unwrap().status;
                tokio::time::sleep(Duration::from_secs(seconds)).await;
                let during = buffer.lock().unwrap().status;
                assert_eq!(paused.video_frames, during.video_frames);
                assert_eq!(paused.audio_samples, during.audio_samples);
                status_code.store(200, Ordering::Relaxed);
                let started = Instant::now();
                tokio::time::timeout(Duration::from_secs(20), async {
                    loop {
                        let b = buffer.lock().unwrap().status;
                        if b.phase == ReceiverPhase::Source && b.video_frames >= during.video_frames + 10
                            && b.audio_samples >= during.audio_samples + 24000 { break; }
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }).await.expect("authorized output must resume without manual reload");
                println!("local HTTP outage {seconds}s: verified media recovery in {}ms", started.elapsed().as_millis());
            }
        }
        let before = buffer.lock().unwrap().status;
        *body.lock().unwrap() = make_body(2, false);
        tokio::time::sleep(Duration::from_millis(1600)).await;
        let cleared = {
            let mut b = buffer.lock().unwrap();
            b.slot.video_for_tick().is_none() && !b.status.expects_video && b.status.phase == ReceiverPhase::Waiting && b.assignment.is_none()
        };
        let after = buffer.lock().unwrap().status;
        // Delayed snapshots must not restore an assignment that was released.
        *body.lock().unwrap() = make_body(1, true);
        tokio::time::sleep(Duration::from_millis(1400)).await;
        let final_status = buffer.lock().unwrap().status;
        *body.lock().unwrap() = make_body(3, true);
        let resumed = tokio::time::timeout(Duration::from_secs(15), async {
            loop {
                {
                    let b = buffer.lock().unwrap();
                    if b.status.video_frames >= final_status.video_frames + 10
                        && b.status.audio_samples >= final_status.audio_samples + 24000
                    {
                        break;
                    }
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await;
        let resumed_status = buffer.lock().unwrap().status;
        let _ = stop.send(true);
        let stopped_receiver = receiver.await;
        #[cfg(feature = "ndi-output")]
        if let Some(worker) = ndi_worker {
            let m = worker.join().unwrap();
            println!("Local LiveKit to NDI ABI: {:?}", m);
            assert!(m.video_sent > m.black && m.audio_sent > 0);
        }
        #[cfg(feature = "srt-output")]
        if let Some(worker) = srt_worker {
            let state = worker.join().unwrap();
            println!("Local LiveKit to SRT encoder: {:?}", state);
            assert!(state.metrics.video_sent > state.metrics.black && state.metrics.audio_sent > 0);
        }
        #[cfg(feature = "omt-output")]
        if let Some(worker) = omt_worker {
            let m = worker.join().unwrap();
            println!("Local LiveKit to OMT ABI: {:?}", m);
            assert!(
                m.native.video_calls > 0
                    && m.native.audio_calls > 0
                    && m.output.video_sent > m.output.black
            );
        }
        video_task.abort();
        audio_task.abort();
        let _ = publisher.close().await;
        fixture_stop.store(true, std::sync::atomic::Ordering::Relaxed);
        fixture.join().unwrap();
        println!(
            "local decoded frames={} audio samples={} resolution={}x{}",
            before.video_frames, before.audio_samples, before.width, before.height
        );
        assert!(media.is_ok(), "no decoded audio/video");
        assert!(cleared, "unassigned buffer retains a previous caster");
        assert_eq!(after.video_frames, final_status.video_frames);
        assert_eq!(after.audio_samples, final_status.audio_samples);
        assert!(
            resumed.is_ok(),
            "reassignment did not resume audio and video"
        );
        println!(
            "reassigned frames={} audio samples={}",
            resumed_status.video_frames - final_status.video_frames,
            resumed_status.audio_samples - final_status.audio_samples
        );
        assert!(matches!(stopped_receiver, Ok(Ok(()))));
    }
}
