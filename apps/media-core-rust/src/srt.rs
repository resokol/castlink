//! FFmpeg-backed H.264/AAC SRT sender. Separate processes and loopback
//! raw inputs; a slow or broken transport can never lock the media receiver.
use crate::output::{self, Format, OutputError, OutputMetrics, Sink, VideoSnapshot};
use serde::Deserialize;
use std::{
    io::{self, Write},
    net::{IpAddr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Caller,
    Listener,
    Rendezvous,
}
impl Mode {
    fn name(self) -> &'static str {
        match self {
            Self::Caller => "caller",
            Self::Listener => "listener",
            Self::Rendezvous => "rendezvous",
        }
    }
}
#[derive(Clone, Deserialize)]
pub struct Config {
    pub mode: Mode,
    pub address: String,
    pub port: u16,
    #[serde(default = "default_latency")]
    pub latency_ms: u32,
    #[serde(default)]
    pub passphrase: String,
    #[serde(default = "default_key")]
    pub key_length: u8,
    #[serde(default)]
    pub stream_id: String,
    #[serde(default)]
    pub local_address: Option<String>,
    pub bitrate_kbps: u32,
}
fn default_latency() -> u32 {
    200
}
fn default_key() -> u8 {
    32
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SrtError {
    Config,
    Executable,
    Encoder,
    Relay,
    Input,
    Stopped,
}
fn host(input: &str) -> Option<String> {
    let raw = input
        .strip_prefix('[')
        .and_then(|v| v.strip_suffix(']'))
        .unwrap_or(input);
    if let Ok(ip) = raw.parse::<IpAddr>() {
        return Some(match ip {
            IpAddr::V4(v) => v.to_string(),
            IpAddr::V6(v) => format!("[{v}]"),
        });
    }
    if raw.is_empty()
        || raw.len() > 253
        || !raw.trim_end_matches('.').split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && label.as_bytes()[0].is_ascii_alphanumeric()
                && label.as_bytes()[label.len() - 1].is_ascii_alphanumeric()
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        return None;
    }
    Some(raw.to_ascii_lowercase())
}
fn encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
impl Config {
    pub fn validate(&self, format: Format) -> Result<(), SrtError> {
        let addr = host(&self.address).ok_or(SrtError::Config)?;
        if !format.valid()
            || self.port == 0
            || self.latency_ms > 60_000
            || !(100..=50_000).contains(&self.bitrate_kbps)
            || ![16, 24, 32].contains(&self.key_length)
            || (!self.passphrase.is_empty() && !(10..=79).contains(&self.passphrase.len()))
            || self.passphrase.chars().any(char::is_control)
            || self.stream_id.len() > 512
            || self.stream_id.chars().any(char::is_control)
            || (self.mode != Mode::Listener && ["0.0.0.0", "[::]"].contains(&addr.as_str()))
        {
            return Err(SrtError::Config);
        }
        if self.mode == Mode::Rendezvous {
            let local = self
                .local_address
                .as_ref()
                .ok_or(SrtError::Config)?
                .parse::<IpAddr>()
                .map_err(|_| SrtError::Config)?;
            if let Ok(remote) = self.address.trim_matches(&['[', ']'][..]).parse::<IpAddr>() {
                if local.is_ipv4() != remote.is_ipv4() {
                    return Err(SrtError::Config);
                }
            }
        } else if self.local_address.is_some() {
            return Err(SrtError::Config);
        }
        Ok(())
    }
    fn ffmpeg_endpoint(&self) -> String {
        format!(
            "srt://{}:{}?mode={}&latency={}&pkt_size=1316&{}&timeout=6000000",
            host(&self.address).unwrap(),
            self.port,
            self.mode.name(),
            self.latency_ms * 1000,
            if self.mode == Mode::Listener {
                "listen_timeout=12000000"
            } else {
                "connect_timeout=5000"
            }
        )
    }
    fn relay_endpoint(&self) -> String {
        let local = self.local_address.as_deref().unwrap();
        let mut url = format!(
            "srt://{}:{}?mode=rendezvous&adapter={}&port={}&latency={}",
            host(&self.address).unwrap(),
            self.port,
            encode(local),
            self.port,
            self.latency_ms
        );
        if local.parse::<IpAddr>().is_ok_and(|ip| ip.is_ipv6()) {
            url.push_str("&ipv6only=1");
        }
        if !self.passphrase.is_empty() {
            url.push_str(&format!(
                "&passphrase={}&pbkeylen={}",
                encode(&self.passphrase),
                self.key_length
            ));
        }
        if !self.stream_id.is_empty() {
            url.push_str(&format!("&streamid={}", encode(&self.stream_id)));
        }
        url
    }
}

fn command(path: &Path) -> Command {
    let mut c = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    c.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    c
}
fn verified_executable(path: &Path) -> Result<PathBuf, SrtError> {
    if !path.is_absolute() {
        return Err(SrtError::Executable);
    }
    let p = path.canonicalize().map_err(|_| SrtError::Executable)?;
    if !p.is_file() {
        return Err(SrtError::Executable);
    }
    Ok(p)
}
// Windows Job Object owns FFmpeg/relay. If the Rust slot process crashes
// or is force-terminated, Windows closes the non-inherited job handle and
// reaps its children instead of leaving a stale SRT listener behind.
#[cfg(windows)]
struct ChildJob(windows_sys::Win32::Foundation::HANDLE);
#[cfg(windows)]
impl ChildJob {
    fn new() -> Result<Self, SrtError> {
        use windows_sys::Win32::System::JobObjects::*;
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err(SrtError::Encoder);
        }
        let job = Self(handle);
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let success = unsafe {
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of_val(&info) as u32,
            )
        };
        if success == 0 {
            return Err(SrtError::Encoder);
        }
        Ok(job)
    }
    fn assign(&self, child: &mut Child) -> Result<(), SrtError> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
        if unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle().cast()) } == 0 {
            let _ = child.kill();
            let _ = child.wait();
            return Err(SrtError::Encoder);
        }
        Ok(())
    }
}
#[cfg(windows)]
impl Drop for ChildJob {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.0);
        }
    }
}
struct Children {
    encoder: Child,
    relay: Option<Child>,
    #[cfg(windows)]
    job: ChildJob,
}
impl Children {
    fn alive(&mut self) -> bool {
        self.encoder.try_wait().is_ok_and(|v| v.is_none())
            && self
                .relay
                .as_mut()
                .map_or(true, |r| r.try_wait().is_ok_and(|v| v.is_none()))
    }
}
impl Drop for Children {
    fn drop(&mut self) {
        let _ = self.encoder.kill();
        let _ = self.encoder.wait();
        if let Some(relay) = self.relay.as_mut() {
            let _ = relay.kill();
            let _ = relay.wait();
        }
    }
}

fn input(
    listener: &TcpListener,
    children: &mut Children,
    stop: &AtomicBool,
    timeout: Duration,
) -> Result<TcpStream, SrtError> {
    let deadline = Instant::now() + timeout;
    loop {
        if stop.load(Ordering::Acquire) {
            return Err(SrtError::Stopped);
        }
        if !children.alive() {
            return Err(SrtError::Encoder);
        }
        match listener.accept() {
            Ok((stream, address)) => {
                if !address.ip().is_loopback() {
                    continue;
                }
                stream.set_nonblocking(true).map_err(|_| SrtError::Input)?;
                stream.set_nodelay(true).map_err(|_| SrtError::Input)?;
                return Ok(stream);
            }
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {}
            Err(_) => return Err(SrtError::Input),
        }
        if Instant::now() >= deadline {
            return Err(SrtError::Input);
        }
        thread::sleep(Duration::from_millis(2));
    }
}
fn write_data(
    stream: &mut TcpStream,
    children: &mut Children,
    stop: &AtomicBool,
    mut data: &[u8],
    timeout: Duration,
) -> Result<(), SrtError> {
    let deadline = Instant::now() + timeout;
    while !data.is_empty() {
        if stop.load(Ordering::Acquire) {
            return Err(SrtError::Stopped);
        }
        if !children.alive() {
            return Err(SrtError::Encoder);
        }
        if Instant::now() >= deadline {
            return Err(SrtError::Input);
        }
        match stream.write(data) {
            Ok(0) => return Err(SrtError::Input),
            Ok(n) => data = &data[n..],
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(1))
            }
            Err(_) => return Err(SrtError::Input),
        }
    }
    Ok(())
}
fn write_pair<'a>(
    video: &mut TcpStream,
    audio: &mut TcpStream,
    children: &mut Children,
    stop: &AtomicBool,
    mut v: &'a [u8],
    mut a: &'a [u8],
    timeout: Duration,
) -> Result<(), SrtError> {
    let deadline = Instant::now() + timeout;
    while !v.is_empty() || !a.is_empty() {
        if stop.load(Ordering::Acquire) {
            return Err(SrtError::Stopped);
        }
        if !children.alive() {
            return Err(SrtError::Encoder);
        }
        if Instant::now() >= deadline {
            return Err(SrtError::Input);
        }
        let mut progressed = false;
        // Audio first: its small writes should not wait behind a multi-MB video frame.
        for (stream, data) in [(&mut *audio, &mut a), (&mut *video, &mut v)] {
            if data.is_empty() {
                continue;
            }
            match stream.write(data) {
                Ok(0) => return Err(SrtError::Input),
                Ok(n) => {
                    *data = &data[n..];
                    progressed = true;
                }
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::Interrupted | io::ErrorKind::WouldBlock
                    ) => {}
                Err(_) => return Err(SrtError::Input),
            }
        }
        if !progressed {
            thread::sleep(Duration::from_millis(1));
        }
    }
    Ok(())
}
fn video_input(listener: &TcpListener) -> String {
    format!("tcp://{}", listener.local_addr().unwrap())
}
fn ffmpeg_args(config: &Config, f: Format, v: &TcpListener, a: &TcpListener) -> Vec<String> {
    let mut args: Vec<String> = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-thread_queue_size",
        "8",
        "-probesize",
        "32",
        "-analyzeduration",
        "0",
        "-f",
        "rawvideo",
        "-pixel_format",
        "yuv420p",
        "-video_size",
    ]
    .into_iter()
    .map(str::to_owned)
    .collect();
    args.extend([
        format!("{}x{}", f.width, f.height),
        "-framerate".into(),
        f.fps.to_string(),
        "-i".into(),
        video_input(v),
    ]);
    args.extend(
        [
            "-thread_queue_size",
            "32",
            "-probesize",
            "32",
            "-analyzeduration",
            "0",
            "-f",
            "s16le",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-i",
        ]
        .into_iter()
        .map(str::to_owned),
    );
    args.push(video_input(a));
    args.extend(
        [
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-tune",
            "zerolatency",
            "-b:v",
        ]
        .into_iter()
        .map(str::to_owned),
    );
    let bitrate = format!("{}k", config.bitrate_kbps);
    args.extend([
        bitrate.clone(),
        "-maxrate".into(),
        bitrate.clone(),
        "-bufsize".into(),
        bitrate,
        "-g".into(),
        f.fps.to_string(),
    ]);
    args.extend(
        [
            "-c:a",
            "aac",
            "-profile:a",
            "aac_low",
            "-b:a",
            "192k",
            "-f",
            "mpegts",
            "-muxdelay",
            "0",
            "-muxpreload",
            "0",
            "-flush_packets",
            "1",
        ]
        .into_iter()
        .map(str::to_owned),
    );
    if config.mode == Mode::Rendezvous {
        args.push("pipe:1".into());
    } else {
        // These parameters are passed as separate arguments, never interpolated into a shell.
        // FFmpeg requires credentials in argv; they are never printed or included in errors.
        if !config.passphrase.is_empty() {
            args.extend([
                "-passphrase".into(),
                config.passphrase.clone(),
                "-pbkeylen".into(),
                config.key_length.to_string(),
                "-enforced_encryption".into(),
                "1".into(),
            ]);
        }
        if config.mode != Mode::Listener && !config.stream_id.is_empty() {
            args.extend(["-srt_streamid".into(), config.stream_id.clone()]);
        }
        args.push(config.ffmpeg_endpoint());
    }
    args
}

/// Raw input writes are paired and complete. If a partially written raw frame
/// times out, the entire encoder is discarded, never continued mid-frame.
struct SrtSink {
    children: Children,
    video: TcpStream,
    audio: TcpStream,
    format: Format,
    stop: Arc<AtomicBool>,
    pcm: Vec<u8>,
    prime: Option<(Vec<u8>, usize)>,
}
impl SrtSink {
    fn open(
        executable: &Path,
        relay: Option<&Path>,
        config: &Config,
        format: Format,
        stop: Arc<AtomicBool>,
    ) -> Result<Self, SrtError> {
        let v = TcpListener::bind("127.0.0.1:0").map_err(|_| SrtError::Input)?;
        let a = TcpListener::bind("127.0.0.1:0").map_err(|_| SrtError::Input)?;
        v.set_nonblocking(true).map_err(|_| SrtError::Input)?;
        a.set_nonblocking(true).map_err(|_| SrtError::Input)?;
        let mut c = command(executable);
        c.args(ffmpeg_args(config, format, &v, &a));
        if config.mode == Mode::Rendezvous {
            c.stdout(Stdio::piped());
        }
        #[cfg(windows)]
        let job = ChildJob::new()?;
        #[allow(unused_mut)]
        let mut encoder = c.spawn().map_err(|_| SrtError::Encoder)?;
        #[cfg(windows)]
        job.assign(&mut encoder)?;
        let mut children = Children {
            encoder,
            relay: None,
            #[cfg(windows)]
            job,
        };
        if config.mode == Mode::Rendezvous {
            let stdout = children.encoder.stdout.take().ok_or(SrtError::Relay)?;
            let relay = relay.ok_or(SrtError::Relay)?;
            children.relay = Some(
                command(relay)
                    .args([
                        "-q",
                        "-t:12",
                        "-tm:1",
                        "-chunk:1316",
                        "file://con",
                        &config.relay_endpoint(),
                    ])
                    .stdin(Stdio::from(stdout))
                    .spawn()
                    .map_err(|_| SrtError::Relay)?,
            );
        }
        #[cfg(windows)]
        if let Some(relay) = children.relay.as_mut() {
            children.job.assign(relay)?;
        }
        let mut video = input(&v, &mut children, &stop, Duration::from_secs(5))?;
        // FFmpeg opens the video input before audio. Prime raw probing with
        // one full neutral-black frame, then an aligned silent PCM frame.
        let mut blank = vec![128; format.byte_len()];
        blank[..format.width as usize * format.height as usize].fill(16);
        write_data(
            &mut video,
            &mut children,
            &stop,
            &blank,
            Duration::from_secs(5),
        )?;
        let mut audio = input(&a, &mut children, &stop, Duration::from_secs(5))?;
        let pcm = vec![0; format.samples() * 2];
        // FFmpeg's AVIO can probe a full 32 KiB raw PCM buffer before
        // opening output. Prime sufficient *aligned* silence, then send
        // matching black video frames after the worker is ready (the SRT
        // listener must not hold start() hostage while waiting for its peer).
        let prime_ticks = (32_768usize + 4096).div_ceil(pcm.len());
        for _ in 0..prime_ticks {
            write_data(
                &mut audio,
                &mut children,
                &stop,
                &pcm,
                Duration::from_secs(5),
            )?;
        }
        Ok(Self {
            children,
            video,
            audio,
            format,
            stop,
            pcm,
            prime: Some((blank, prime_ticks - 1)),
        })
    }
}
fn output_error(error: SrtError) -> OutputError {
    if error == SrtError::Stopped {
        OutputError::Stopped
    } else {
        OutputError::Sink
    }
}
impl Sink for SrtSink {
    fn video(&mut self, data: &[u8]) -> Result<(), OutputError> {
        if data.len() != self.format.byte_len() {
            return Err(OutputError::Buffer);
        }
        write_data(
            &mut self.video,
            &mut self.children,
            &self.stop,
            data,
            Duration::from_secs(13),
        )
        .map_err(output_error)
    }
    fn audio(&mut self, data: &[i16]) -> Result<(), OutputError> {
        if data.len() != self.format.samples() {
            return Err(OutputError::Buffer);
        }
        for (out, sample) in self.pcm.chunks_exact_mut(2).zip(data) {
            out.copy_from_slice(&sample.to_le_bytes());
        }
        write_data(
            &mut self.audio,
            &mut self.children,
            &self.stop,
            &self.pcm,
            Duration::from_secs(13),
        )
        .map_err(output_error)
    }
    fn pair(
        &mut self,
        video: &[u8],
        audio: &[i16],
    ) -> (Result<(), OutputError>, Result<(), OutputError>) {
        if video.len() != self.format.byte_len() || audio.len() != self.format.samples() {
            return (Err(OutputError::Buffer), Err(OutputError::Buffer));
        }
        if let Some((blank, count)) = self.prime.take() {
            for _ in 0..count {
                if let Err(error) = write_data(
                    &mut self.video,
                    &mut self.children,
                    &self.stop,
                    &blank,
                    Duration::from_secs(13),
                ) {
                    let error = output_error(error);
                    return (Err(error), Err(error));
                }
            }
        }
        for (out, sample) in self.pcm.chunks_exact_mut(2).zip(audio) {
            out.copy_from_slice(&sample.to_le_bytes());
        }
        let result = write_pair(
            &mut self.video,
            &mut self.audio,
            &mut self.children,
            &self.stop,
            video,
            &self.pcm,
            Duration::from_secs(13),
        )
        .map_err(output_error);
        (result, result)
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SrtStatus {
    pub metrics: OutputMetrics,
    pub restarts: u64,
    pub feeding: bool,
}
fn add(a: OutputMetrics, b: OutputMetrics) -> OutputMetrics {
    OutputMetrics {
        video_sent: a.video_sent + b.video_sent,
        audio_sent: a.audio_sent + b.audio_sent,
        repeated: a.repeated + b.repeated,
        black: a.black + b.black,
        missed_ticks: a.missed_ticks + b.missed_ticks,
        video_errors: a.video_errors + b.video_errors,
        audio_errors: a.audio_errors + b.audio_errors,
    }
}

pub struct SrtWorker {
    stop: Arc<AtomicBool>,
    status: Arc<Mutex<SrtStatus>>,
    handle: Option<JoinHandle<SrtStatus>>,
}
impl SrtWorker {
    pub fn start(
        executable: PathBuf,
        relay: Option<PathBuf>,
        config: Config,
        format: Format,
        mut pull: impl FnMut(&mut [i16], usize) -> Result<VideoSnapshot, OutputError> + Send + 'static,
    ) -> Result<Self, SrtError> {
        config.validate(format)?;
        let executable = verified_executable(&executable)?;
        let relay = if config.mode == Mode::Rendezvous {
            Some(verified_executable(
                relay.as_deref().ok_or(SrtError::Relay)?,
            )?)
        } else {
            None
        };
        let stop = Arc::new(AtomicBool::new(false));
        let status = Arc::new(Mutex::new(SrtStatus::default()));
        let (thread_stop, thread_status) = (stop.clone(), status.clone());
        let (ready, rx) = std::sync::mpsc::sync_channel(1);
        let handle = thread::Builder::new()
            .name("castlink-srt-output".into())
            .spawn(move || {
                let mut state = SrtStatus::default();
                let mut first = Some(ready);
                while !thread_stop.load(Ordering::Acquire) {
                    match SrtSink::open(
                        &executable,
                        relay.as_deref(),
                        &config,
                        format,
                        thread_stop.clone(),
                    ) {
                        Ok(sink) => {
                            if let Some(tx) = first.take() {
                                let _ = tx.send(Ok(()));
                            }
                            state.feeding = true;
                            *thread_status.lock().unwrap() = state;
                            let base = state.metrics;
                            let mut last = OutputMetrics::default();
                            let result = output::run(sink, format, &thread_stop, &mut pull, |m| {
                                last = m;
                                let mut live = state;
                                live.metrics = add(base, m);
                                *thread_status.lock().unwrap() = live;
                            });
                            state.metrics = add(base, result.unwrap_or(last));
                            state.feeding = false;
                        }
                        Err(error) => {
                            if let Some(tx) = first.take() {
                                let _ = tx.send(Err(error));
                                break;
                            }
                        }
                    }
                    if thread_stop.load(Ordering::Acquire) {
                        break;
                    }
                    state.restarts += 1;
                    *thread_status.lock().unwrap() = state;
                    for _ in 0..100 {
                        if thread_stop.load(Ordering::Acquire) {
                            break;
                        }
                        thread::sleep(Duration::from_millis(10));
                    }
                }
                state.feeding = false;
                *thread_status.lock().unwrap() = state;
                state
            })
            .map_err(|_| SrtError::Encoder)?;
        match rx.recv_timeout(Duration::from_secs(12)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                status,
                handle: Some(handle),
            }),
            Ok(Err(e)) => {
                stop.store(true, Ordering::Release);
                let _ = handle.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::Release);
                Err(SrtError::Input)
            }
        }
    }
    pub fn status(&self) -> SrtStatus {
        *self.status.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn request_stop(&self) {
        self.stop.store(true, Ordering::Release);
    }
    pub fn is_finished(&self) -> bool {
        self.handle.as_ref().map_or(true, |h| h.is_finished())
    }
    pub fn join(mut self) -> Result<SrtStatus, SrtError> {
        self.request_stop();
        self.handle
            .take()
            .ok_or(SrtError::Encoder)?
            .join()
            .map_err(|_| SrtError::Encoder)
    }
}
impl Drop for SrtWorker {
    fn drop(&mut self) {
        self.request_stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config() -> Config {
        Config {
            mode: Mode::Caller,
            address: "127.0.0.1".into(),
            port: 9000,
            latency_ms: 120,
            passphrase: "fixture&only@secret".into(),
            key_length: 16,
            stream_id: "name&foo=bar".into(),
            local_address: None,
            bitrate_kbps: 4000,
        }
    }
    #[test]
    fn validates_and_encodes_endpoint() {
        let f = Format {
            width: 1920,
            height: 1080,
            fps: 60,
        };
        let mut c = config();
        assert!(c.validate(f).is_ok());
        assert!(!c.ffmpeg_endpoint().contains("secret"));
        c.address = "bad?mode=listener".into();
        assert!(c.validate(f).is_err());
        c.address = "::1".into();
        assert!(c.validate(f).is_ok());
        assert!(c.ffmpeg_endpoint().starts_with("srt://[::1]:9000"));
        c.mode = Mode::Rendezvous;
        c.local_address = Some("::1".into());
        assert!(c.validate(f).is_ok());
        let endpoint = c.relay_endpoint();
        assert!(endpoint.contains("passphrase=fixture%26only%40secret"));
        assert!(endpoint.contains("streamid=name%26foo%3Dbar"));
        c.local_address = Some("127.0.0.1".into());
        assert!(c.validate(f).is_err());
    }
}
