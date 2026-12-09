import { readTrackStats } from "./media-stats";
import { guestRouteCaptureConstraints } from "./guest-route-capture";
import { guestCameraSource } from "./guest-camera-source";
import { RoomEvent, Track, type LocalVideoTrack, type Room, type TrackPublishOptions, type VideoCaptureOptions } from "livekit-client";
import { applyGuestCaptureConstraints, applyPreferredGuestCameraCapture, cameraFrameRate, effectiveGuestCameraCapture, guestCameraConstraints, parseActualCameraCapture, staffGuestCameraCapture, type GuestCameraCapture, type GuestCameraPreferences } from "./guest-capture-settings";
import type { GuestChoices } from "./guest-media";
import { defaultGuestVideoCodec, guestVideoBitrate, isStudioVideoCodec, STUDIO_VIDEO_CODECS, type StudioVideoCodec } from "./video-quality";

const tasks = new WeakMap<Room, Promise<unknown>>();
export function enqueueGuestCameraTask<T>(room: Room, task: () => Promise<T>): Promise<T> {
  const next = (tasks.get(room) || Promise.resolve()).catch(() => undefined).then(task);
  tasks.set(room, next); return next;
}
export const guestVideoCodec = (value: unknown): StudioVideoCodec => isStudioVideoCodec(value) ? value : defaultGuestVideoCodec();
export function supportedGuestVideoCodecs(): StudioVideoCodec[] {
  const capabilities = typeof RTCRtpSender !== "undefined" ? RTCRtpSender.getCapabilities?.("video") : undefined;
  return STUDIO_VIDEO_CODECS.filter(codec => capabilities?.codecs.some(value => value.mimeType.toLowerCase() === `video/${codec}`));
}
function assertSupported(codec: StudioVideoCodec) {
  if (!supportedGuestVideoCodecs().includes(codec)) throw new Error(`Кодек ${codec.toUpperCase()} не поддерживается браузером гостя.`);
}
function assertPublished(track: LocalVideoTrack | undefined, codec: StudioVideoCodec) {
  if (track?.codec !== codec) throw new Error(`Не удалось согласовать кодек ${codec.toUpperCase()} с сервером для камеры гостя.`);
}
/** Verify primary sender RTP rather than merely the codec requested in publish options.
 * A muted camera has no active RTP, so only verify negotiation in that case. */
async function confirmCameraCodec(track: LocalVideoTrack, codec: StudioVideoCodec, valid: () => boolean) {
  assertPublished(track, codec);
  if (track.isMuted || typeof track.getRTCStatsReport !== "function") return;
  const deadline = Date.now() + 8000;
  let actual = "";
  let previous: Map<string, number> | undefined;
  while (valid() && Date.now() < deadline) {
    try {
      const report = await readTrackStats(track, "getRTCStatsReport", Math.min(1500, Math.max(1, deadline - Date.now()))) as RTCStatsReport | undefined;
      const observed = new Set<string>(), current = new Map<string, number>();
      report?.forEach((stat, key) => {
        if (stat.type !== "outbound-rtp" || (stat.kind ?? stat.mediaType) !== "video") return;
        const counter = Number(stat.framesEncoded ?? stat.packetsSent ?? 0);
        current.set(key, counter);
        // Cumulative counters from an inactive former SSRC do not prove that
        // codec is currently sending. Require actual progress between samples.
        if (!previous || !(counter > (previous.get(key) ?? 0))) return;
        const mime = report.get(stat.codecId)?.mimeType as string | undefined;
        if (mime && isStudioVideoCodec(mime.toLowerCase().replace("video/", ""))) observed.add(mime.toLowerCase().replace("video/", ""));
      });
      if (current.size) previous = current;
      if (observed.size) actual = [...observed].join(", ");
      if (observed.size === 1 && observed.has(codec) && valid()) return;
    } catch { /* Bounded retries tolerate negotiation/statistics startup. */ }
    if (valid() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!valid()) throw new Error("Смена кодека отменена из-за переподключения");
  throw new Error(`RTP не подтвердил кодек ${codec.toUpperCase()}: ${actual ? "фактически " + actual.toUpperCase() : "нет исходящих кадров"}`);
}
export function guestCameraPublishOptions(room: Room, codec: StudioVideoCodec, prior: TrackPublishOptions = {}): TrackPublishOptions {
  return { ...prior, source: Track.Source.Camera, videoCodec: codec, simulcast: codec !== "av1" && codec !== "vp9",
    // Clear former SVC options when returning to an ordinary simulcast codec.
    scalabilityMode: (codec === "av1" || codec === "vp9") ? "L3T3_KEY" : undefined, backupCodec: (codec === "av1" || codec === "vp9" || codec === "h265") ? false : undefined,
    videoEncoding: { ...prior.videoEncoding, maxBitrate: guestVideoBitrate(room.localParticipant.metadata) * 1000 } };
}

async function applyRoomCameraCapture(room: Room, track: MediaStreamTrack, preferences: GuestCameraPreferences | undefined, valid: () => boolean) {
  const retained = guestRouteCaptureConstraints(room, preferences);
  if (!retained) return applyPreferredGuestCameraCapture(track, room.localParticipant.metadata, preferences, valid);
  try { await track.applyConstraints(retained); }
  catch (cause) {
    if (!valid()) throw cause;
    const fallback = { ...retained }; delete (fallback as Record<string, unknown>).resizeMode;
    await track.applyConstraints(fallback);
  }
}

async function applyGuestCameraHeightNow(room: Room, participantSid: string, isCurrent: () => boolean, preferences?: GuestCameraPreferences): Promise<boolean> {
  const participant = room.localParticipant;
  const publication = participant.getTrackPublication(Track.Source.Camera);
  const track = publication?.track as LocalVideoTrack | undefined;
  const intent = JSON.stringify(staffGuestCameraCapture(participant.metadata));
  const valid = () => isCurrent() && room.state === "connected" && participant.sid === participantSid && participant.getTrackPublication(Track.Source.Camera)?.track === track && JSON.stringify(staffGuestCameraCapture(participant.metadata)) === intent;
  if (!valid() || !participant.isCameraEnabled || !track) return false;
  await applyRoomCameraCapture(room, guestCameraSource(track), preferences, valid);
  return valid();
}

/** Apply inside an existing guest-camera task. */
export function applyGuestCameraHeightInTask(room: Room, isCurrent: () => boolean, preferences?: GuestCameraPreferences): Promise<boolean> {
  return applyGuestCameraHeightNow(room, room.localParticipant.sid, isCurrent, preferences);
}

/** Apply the current staff-selected capture height without changing camera or audio enable state. */
export function applyGuestCameraHeight(room: Room, isCurrent: () => boolean, preferences?: GuestCameraPreferences): Promise<boolean> {
  const participantSid = room.localParticipant.sid;
  return enqueueGuestCameraTask(room, () => applyGuestCameraHeightNow(room, participantSid, isCurrent, preferences));
}

/** Follow staff metadata through reconnects and reconfigure only an active local camera. */
export function watchGuestCameraHeight(room: Room, isCurrent: () => boolean, onError: (error: unknown) => void, preferences?: () => GuestCameraPreferences | undefined): () => void {
  let active = true;
  const apply = () => {
    const participantSid = room.localParticipant.sid;
    void enqueueGuestCameraTask(room, () => applyGuestCameraHeightNow(room, participantSid, () => active && isCurrent(), preferences?.()))
      .catch(error => { if (active && isCurrent()) onError(error); });
  };
  const metadataChanged = (_metadata: string | undefined, participant: unknown) => {
    if (participant === room.localParticipant) apply();
  };
  room.on(RoomEvent.ParticipantMetadataChanged, metadataChanged);
  room.on(RoomEvent.Reconnected, apply);
  apply();
  return () => { active = false; room.off(RoomEvent.ParticipantMetadataChanged, metadataChanged); room.off(RoomEvent.Reconnected, apply); };
}

/** Change only publication encoding; keep the exact camera capture and mute state. */
export function switchGuestCameraCodec(room: Room, codec: StudioVideoCodec, isCurrent: () => boolean): Promise<boolean> {
  return enqueueGuestCameraTask(room, async () => {
    if (!isCurrent() || room.state !== "connected") return false;
    assertSupported(codec);
    const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const participantSid = room.localParticipant.sid;
    const track = publication?.track as LocalVideoTrack | undefined;
    if (!track) return true;
    const prior = { ...publication!.options, videoCodec: guestVideoCodec(track.codec) };
    const currentTrack = () => room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
    const valid = () => isCurrent() && room.state === "connected" && room.localParticipant.sid === participantSid;
    if (track.codec === codec) { await confirmCameraCodec(track, codec, valid); return valid(); }
    const cleanup = async () => {
      if (room.localParticipant.sid === participantSid && currentTrack() === track) await room.localParticipant.unpublishTrack(track, false).catch(() => undefined);
      if (currentTrack() !== track) track.stop();
    };
    try {
      await room.localParticipant.unpublishTrack(track, false);
      if (!valid()) { if (currentTrack() !== track) track.stop(); return false; }
      await room.localParticipant.publishTrack(track, guestCameraPublishOptions(room, codec, prior));
      if (!valid()) throw new Error("Смена кодека отменена из-за переподключения");
      await confirmCameraCodec(track, codec, valid);
      return valid();
    } catch (cause) {
      // Full reconnect may restore this same SDK track under a new SID. The old
      // command owns only the original publication, never that restored camera.
      if (room.localParticipant.sid !== participantSid) { if (currentTrack() !== track) track.stop(); throw cause; }
      if (room.localParticipant.getTrackPublication(Track.Source.Camera)?.track === track) await room.localParticipant.unpublishTrack(track, false).catch(() => undefined);
      if (valid()) {
        try { await room.localParticipant.publishTrack(track, prior); if (!valid()) await cleanup(); else await confirmCameraCodec(track, guestVideoCodec(prior.videoCodec), valid); }
        catch (rollbackError) { await cleanup(); if (valid()) throw new Error(`${cause instanceof Error ? cause.message : String(cause)}; не удалось восстановить предыдущий кодек: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`); }
      } else if (currentTrack() !== track) track.stop();
      throw cause;
    }
  });
}

/** Toolbar, studio enable and reconnect use the same serialized selected codec. */
export function setGuestCameraEnabled(room: Room, enabled: boolean, choices: () => GuestChoices, isCurrent: () => boolean): Promise<boolean> {
  return enqueueGuestCameraTask(room, async () => {
    if (!isCurrent() || room.state !== "connected") return false;
    const current = choices(), codec = guestVideoCodec(current.videoCodec);
    const participantSid = room.localParticipant.sid;
    const valid = () => isCurrent() && room.state === "connected" && room.localParticipant.sid === participantSid;
    if (enabled && codec !== "vp8") assertSupported(codec);
    const selected = effectiveGuestCameraCapture(room.localParticipant.metadata, current);
    const retained = guestRouteCaptureConstraints(room, current);
    const base = retained || guestCameraConstraints(selected);
    // LiveKit flattens the resolution into getUserMedia constraints.
    const capture = { ...(base.deviceId ? { deviceId: base.deviceId } : current.videoDeviceId ? { deviceId: current.videoDeviceId } : {}), resolution: base } as unknown as VideoCaptureOptions;
    const publish = guestCameraPublishOptions(room, codec);
    const frameRate = typeof base.frameRate === "object" ? cameraFrameRate(base.frameRate.ideal) : undefined;
    if (frameRate) publish.videoEncoding!.maxFramerate = frameRate;
    const publication = await room.localParticipant.setCameraEnabled(enabled, enabled ? capture : undefined, enabled ? publish : undefined);
    const track = publication?.track as LocalVideoTrack | undefined;
    if (!valid()) {
      if (track && room.localParticipant.getTrackPublication(Track.Source.Camera)?.track !== track) track.stop();
      return false;
    }
    if (enabled) {
      try {
        if (track) {
          await applyRoomCameraCapture(room, guestCameraSource(track), current, valid);
        }
        if (!valid()) return false;
        assertPublished(track, codec);
      }
      catch (cause) {
        if (track) {
          if (room.localParticipant.sid === participantSid && room.localParticipant.getTrackPublication(Track.Source.Camera)?.track === track) await room.localParticipant.unpublishTrack(track, false).catch(() => undefined);
          if (room.localParticipant.getTrackPublication(Track.Source.Camera)?.track !== track) track.stop();
        }
        throw cause;
      }
    }
    return true;
  });
}

export function guestCameraCodecState(room: Room, choices: GuestChoices | undefined) {
  const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
  const videoEnabled = room.state === "connected" && room.localParticipant.isCameraEnabled;
  return { videoCodec: guestVideoCodec(choices?.videoCodec), videoEnabled, supportedVideoCodecs: supportedGuestVideoCodecs(),
    ...(videoEnabled && isStudioVideoCodec(track?.codec) ? { actualVideoCodec: track.codec } : {}) };
}

/** Only capture constraints change; camera publication, microphone and screen stay intact. */
export function switchGuestCameraCapture(room: Room, cameraCapture: GuestCameraCapture, isCurrent: () => boolean): Promise<boolean> {
  const sid = room.localParticipant.sid;
  return enqueueGuestCameraTask(room, async () => {
    const selected = staffGuestCameraCapture(room.localParticipant.metadata).cameraCapture;
    if (!selected || JSON.stringify(selected) !== JSON.stringify(cameraCapture)) return false;
    const publicationTrack = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    const track = publicationTrack ? guestCameraSource(publicationTrack) : undefined;
    const valid = () => isCurrent() && room.state === "connected" && room.localParticipant.sid === sid && JSON.stringify(staffGuestCameraCapture(room.localParticipant.metadata).cameraCapture) === JSON.stringify(selected) && (room.localParticipant.getTrackPublication(Track.Source.Camera)?.track === publicationTrack && (!publicationTrack || guestCameraSource(publicationTrack) === track));
    if (!valid()) return false;
    if (!room.localParticipant.isCameraEnabled || !track) return true;
    if (typeof track.applyConstraints !== "function") throw new Error("Браузер гостя не поддерживает настройки захвата камеры");
    const prior = track.getConstraints();
    try {
      await applyGuestCaptureConstraints(track, { cameraCapture }, valid);
      if (!valid()) return false;
      if (!parseActualCameraCapture(track.getSettings())) throw new Error("Браузер не подтвердил фактические параметры камеры");
      return true;
    } catch (cause) {
      if (valid()) await track.applyConstraints(prior).catch(() => undefined);
      throw cause;
    }
  });
}
export function guestCameraCaptureState(room: Room, _choices?: Pick<GuestChoices, "cameraCapture">) {
  const choices = staffGuestCameraCapture(room.localParticipant.metadata);
  const publicationTrack = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
  const track = publicationTrack ? guestCameraSource(publicationTrack) : undefined;
  const actual = room.localParticipant.isCameraEnabled && room.state === "connected" && track ? parseActualCameraCapture(track.getSettings()) : undefined;
  const supported = typeof MediaStreamTrack !== "undefined" && typeof MediaStreamTrack.prototype.applyConstraints === "function";
  return { ...(choices?.cameraCapture ? { cameraCapture: choices.cameraCapture } : {}), cameraCaptureSupported: supported, ...(actual ? { actualCameraCapture: actual } : {}) };
}
