//! OMT native adapter using the public C ABI (libomt v1.0.0.19).
//! The runtime owns process-wide NativeAOT/discovery state and is retained
//! until process exit; a slot never invokes omt_shutdown.
use crate::output::{self, Format, OutputError, OutputMetrics, Sink, VideoSnapshot};
use libloading::Library;
use std::{
    ffi::{c_char, c_void, CString},
    path::{Path, PathBuf},
    ptr,
    sync::{
        atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering},
        Arc, Condvar, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const VIDEO: i32 = 2;
const AUDIO: i32 = 4;
const NV12: i32 = 0x3231564e;
const FPA1: i32 = 0x31415046;

/// Matches official MIT-licensed libomt.h OMTMediaFrame (public ABI).
/// Unused fields are zero/null; buffers remain owned until omt_send returns.
#[repr(C)]
struct MediaFrame {
    kind: i32,
    timestamp: i64,
    codec: i32,
    width: i32,
    height: i32,
    stride: i32,
    flags: i32,
    rate_n: i32,
    rate_d: i32,
    aspect: f32,
    color_space: i32,
    sample_rate: i32,
    channels: i32,
    samples_per_channel: i32,
    data: *mut c_void,
    data_length: i32,
    compressed_data: *mut c_void,
    compressed_length: i32,
    metadata: *mut c_void,
    metadata_length: i32,
}
impl Default for MediaFrame {
    fn default() -> Self {
        Self {
            kind: 0,
            timestamp: 0,
            codec: 0,
            width: 0,
            height: 0,
            stride: 0,
            flags: 0,
            rate_n: 0,
            rate_d: 0,
            aspect: 0.0,
            color_space: 0,
            sample_rate: 0,
            channels: 0,
            samples_per_channel: 0,
            data: ptr::null_mut(),
            data_length: 0,
            compressed_data: ptr::null_mut(),
            compressed_length: 0,
            metadata: ptr::null_mut(),
            metadata_length: 0,
        }
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(i32)]
pub enum Quality {
    #[default]
    Default = 0,
    Low = 1,
    Medium = 50,
    High = 100,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OmtError {
    Config,
    RuntimeUnavailable,
    RuntimeBusy,
    SenderCreate,
}
struct Runtime {
    _library: Library,
    create: unsafe extern "C" fn(*const c_char, i32) -> *mut c_void,
    send: unsafe extern "C" fn(*mut c_void, *mut MediaFrame) -> i32,
    destroy: unsafe extern "C" fn(*mut c_void),
    connections: unsafe extern "C" fn(*mut c_void) -> i32,
}
static RUNTIME: Mutex<Option<(PathBuf, Arc<Runtime>)>> = Mutex::new(None);
fn load_runtime(path: &Path) -> Result<Arc<Runtime>, OmtError> {
    if !path.is_absolute() {
        return Err(OmtError::Config);
    }
    let path = path
        .canonicalize()
        .map_err(|_| OmtError::RuntimeUnavailable)?;
    if !path.is_file() {
        return Err(OmtError::RuntimeUnavailable);
    }
    let mut runtime = RUNTIME.lock().map_err(|_| OmtError::RuntimeBusy)?;
    if let Some((old, library)) = runtime.as_ref() {
        return if old == &path {
            Ok(library.clone())
        } else {
            Err(OmtError::RuntimeBusy)
        };
    }
    // SAFETY: only an explicit trusted local runtime path is accepted. The
    // library stays loaded process-wide, including across slot recreation.
    let loaded = unsafe {
        #[cfg(windows)]
        let lib: Library = libloading::os::windows::Library::load_with_flags(
            &path,
            libloading::os::windows::LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR
                | libloading::os::windows::LOAD_LIBRARY_SEARCH_DEFAULT_DIRS,
        )
        .map_err(|_| OmtError::RuntimeUnavailable)?
        .into();
        #[cfg(not(windows))]
        let lib = Library::new(&path).map_err(|_| OmtError::RuntimeUnavailable)?;
        let create = *lib
            .get(b"omt_send_create\0")
            .map_err(|_| OmtError::RuntimeUnavailable)?;
        let send = *lib
            .get(b"omt_send\0")
            .map_err(|_| OmtError::RuntimeUnavailable)?;
        let destroy = *lib
            .get(b"omt_send_destroy\0")
            .map_err(|_| OmtError::RuntimeUnavailable)?;
        let connections = *lib
            .get(b"omt_send_connections\0")
            .map_err(|_| OmtError::RuntimeUnavailable)?;
        Arc::new(Runtime {
            _library: lib,
            create,
            send,
            destroy,
            connections,
        })
    };
    *runtime = Some((path, loaded.clone()));
    Ok(loaded)
}
fn validate(name: &str, format: Format) -> Result<CString, OmtError> {
    if !format.valid()
        || format.width < 16
        || format.height < 16
        || name.trim().is_empty()
        || name.len() > 1023
        || name.chars().any(char::is_control)
    {
        return Err(OmtError::Config);
    }
    CString::new(name).map_err(|_| OmtError::Config)
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct NativeMetrics {
    pub video_calls: u64,
    pub audio_calls: u64,
    pub video_bytes: u64,
    pub audio_bytes: u64,
    pub video_zero: u64,
    pub audio_zero: u64,
    pub video_superseded: u64,
    pub audio_superseded: u64,
    /// OMT uses separate connections for video and audio; not receiver count.
    pub connections: i32,
}
#[derive(Default)]
struct NativeCounters {
    video_calls: AtomicU64,
    audio_calls: AtomicU64,
    video_bytes: AtomicU64,
    audio_bytes: AtomicU64,
    video_zero: AtomicU64,
    audio_zero: AtomicU64,
    video_superseded: AtomicU64,
    audio_superseded: AtomicU64,
    connections: AtomicI32,
    failed: AtomicBool,
}
impl NativeCounters {
    fn snapshot(&self) -> NativeMetrics {
        let get = |a: &AtomicU64| a.load(Ordering::Relaxed);
        NativeMetrics {
            video_calls: get(&self.video_calls),
            audio_calls: get(&self.audio_calls),
            video_bytes: get(&self.video_bytes),
            audio_bytes: get(&self.audio_bytes),
            video_zero: get(&self.video_zero),
            audio_zero: get(&self.audio_zero),
            video_superseded: get(&self.video_superseded),
            audio_superseded: get(&self.audio_superseded),
            connections: self.connections.load(Ordering::Relaxed),
        }
    }
}
struct NativeSender {
    runtime: Arc<Runtime>,
    handle: *mut c_void,
    format: Format,
    _name: CString,
    counters: Arc<NativeCounters>,
}
// SAFETY: libomtnet v1.0.0.19 OMTSend.SendVideo and SendAudio use separate
// native locks. Exactly one thread invokes each media kind; connections()
// reads SDK state. Handle lifetime is Arc-managed; destroy follows both joins.
// No frame pointers are shared between threads.
unsafe impl Send for NativeSender {}
unsafe impl Sync for NativeSender {}
impl NativeSender {
    fn open(
        path: &Path,
        name: &str,
        format: Format,
        quality: Quality,
        counters: Arc<NativeCounters>,
    ) -> Result<Arc<Self>, OmtError> {
        let name = validate(name, format)?;
        let runtime = load_runtime(path)?;
        let handle = unsafe { (runtime.create)(name.as_ptr(), quality as i32) };
        if handle.is_null() {
            return Err(OmtError::SenderCreate);
        }
        Ok(Arc::new(Self {
            runtime,
            handle,
            format,
            _name: name,
            counters,
        }))
    }
    fn send_video(&self, data: &mut [u8], stamp: i64) -> Result<(), OutputError> {
        let f = self.format;
        let mut frame = MediaFrame {
            kind: VIDEO,
            timestamp: stamp,
            codec: NV12,
            width: f.width as i32,
            height: f.height as i32,
            stride: f.width as i32,
            rate_n: f.fps as i32,
            rate_d: 1,
            aspect: f.width as f32 / f.height as f32,
            color_space: if f.height < 720 { 601 } else { 709 },
            data: data.as_mut_ptr().cast(),
            data_length: data.len() as i32,
            ..Default::default()
        };
        let result = unsafe { (self.runtime.send)(self.handle, &mut frame) };
        self.record(true, result)
    }
    fn send_audio(&self, data: &mut [f32], stamp: i64) -> Result<(), OutputError> {
        let mut frame = MediaFrame {
            kind: AUDIO,
            timestamp: stamp,
            codec: FPA1,
            sample_rate: 48_000,
            channels: 2,
            samples_per_channel: (data.len() / 2) as i32,
            data: data.as_mut_ptr().cast(),
            data_length: (data.len() * 4) as i32,
            ..Default::default()
        };
        let result = unsafe { (self.runtime.send)(self.handle, &mut frame) };
        self.record(false, result)
    }
    fn record(&self, video: bool, result: i32) -> Result<(), OutputError> {
        let c = &self.counters;
        let (calls, bytes, zeros) = if video {
            (&c.video_calls, &c.video_bytes, &c.video_zero)
        } else {
            (&c.audio_calls, &c.audio_bytes, &c.audio_zero)
        };
        calls.fetch_add(1, Ordering::Relaxed);
        if result < 0 {
            c.failed.store(true, Ordering::Release);
            return Err(OutputError::Sink);
        }
        if result == 0 {
            zeros.fetch_add(1, Ordering::Relaxed);
        } else {
            bytes.fetch_add(result as u64, Ordering::Relaxed);
        }
        Ok(())
    }
    fn connections(&self) {
        let n = unsafe { (self.runtime.connections)(self.handle) };
        self.counters.connections.store(n.max(0), Ordering::Relaxed);
    }
}
impl Drop for NativeSender {
    fn drop(&mut self) {
        unsafe {
            (self.runtime.destroy)(self.handle);
        }
    }
}

fn convert_video(format: Format, data: &[u8]) -> Result<Vec<u8>, OutputError> {
    if data.len() != format.byte_len() {
        return Err(OutputError::Buffer);
    }
    let y = format.width as usize * format.height as usize;
    let uv = y / 4;
    let mut out = vec![0; data.len()];
    out[..y].copy_from_slice(&data[..y]);
    for (pair, (u, v)) in out[y..]
        .chunks_exact_mut(2)
        .zip(data[y..y + uv].iter().zip(&data[y + uv..]))
    {
        pair[0] = *u;
        pair[1] = *v;
    }
    Ok(out)
}
fn convert_audio(data: &[i16]) -> Result<Vec<f32>, OutputError> {
    if data.is_empty() || data.len() % 2 != 0 || data.len() > 96_000 {
        return Err(OutputError::Buffer);
    }
    let n = data.len() / 2;
    let mut out = vec![0.0; data.len()];
    for (i, pair) in data.chunks_exact(2).enumerate() {
        out[i] = pair[0] as f32 / 32768.0;
        out[n + i] = pair[1] as f32 / 32768.0;
    }
    Ok(out)
}

struct Mailbox<T> {
    state: Mutex<(Option<T>, bool)>,
    wake: Condvar,
}
impl<T> Mailbox<T> {
    fn new() -> Self {
        Self {
            state: Mutex::new((None, false)),
            wake: Condvar::new(),
        }
    }
    fn put(&self, value: T) -> Result<bool, OutputError> {
        let mut state = self.state.lock().map_err(|_| OutputError::Sink)?;
        if state.1 {
            return Err(OutputError::Stopped);
        }
        let replaced = state.0.replace(value).is_some();
        self.wake.notify_one();
        Ok(replaced)
    }
    fn take(&self) -> Option<T> {
        let mut state = self.state.lock().ok()?;
        while state.0.is_none() && !state.1 {
            state = self.wake.wait(state).ok()?;
        }
        if state.1 {
            return None;
        }
        state.0.take()
    }
    fn close(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.1 = true;
            state.0 = None;
            self.wake.notify_all();
        }
    }
}
type VideoPacket = (Vec<u8>, i64);
type AudioPacket = (Vec<f32>, i64);
struct AsyncSink {
    native: Arc<NativeSender>,
    video: Arc<Mailbox<VideoPacket>>,
    audio: Arc<Mailbox<AudioPacket>>,
    threads: Vec<JoinHandle<()>>,
    epoch: Instant,
    last_stamp: i64,
    last_connections: Instant,
}
impl AsyncSink {
    fn new(native: Arc<NativeSender>) -> Result<Self, OmtError> {
        let video = Arc::new(Mailbox::<VideoPacket>::new());
        let audio = Arc::new(Mailbox::<AudioPacket>::new());
        let mut sink = Self {
            native: native.clone(),
            video: video.clone(),
            audio: audio.clone(),
            threads: vec![],
            epoch: Instant::now(),
            last_stamp: -1,
            last_connections: Instant::now(),
        };
        let vm = native.clone();
        sink.threads.push(
            thread::Builder::new()
                .name("castlink-omt-video".into())
                .spawn(move || {
                    while let Some((mut data, stamp)) = video.take() {
                        if vm.send_video(&mut data, stamp).is_err() {
                            break;
                        }
                    }
                })
                .map_err(|_| OmtError::SenderCreate)?,
        );
        let am = native;
        sink.threads.push(
            thread::Builder::new()
                .name("castlink-omt-audio".into())
                .spawn(move || {
                    while let Some((mut data, stamp)) = audio.take() {
                        if am.send_audio(&mut data, stamp).is_err() {
                            break;
                        }
                    }
                })
                .map_err(|_| OmtError::SenderCreate)?,
        );
        Ok(sink)
    }
    fn stamp(&mut self) -> i64 {
        let elapsed = (self.epoch.elapsed().as_nanos() / 100).min(i64::MAX as u128) as i64;
        self.last_stamp = elapsed.max(self.last_stamp.saturating_add(1));
        self.last_stamp
    }
    fn put_video(&self, data: &[u8], stamp: i64) -> Result<(), OutputError> {
        if self.native.counters.failed.load(Ordering::Acquire) {
            return Err(OutputError::Sink);
        }
        if self
            .video
            .put((convert_video(self.native.format, data)?, stamp))?
        {
            self.native
                .counters
                .video_superseded
                .fetch_add(1, Ordering::Relaxed);
        }
        Ok(())
    }
    fn put_audio(&self, data: &[i16], stamp: i64) -> Result<(), OutputError> {
        if self.native.counters.failed.load(Ordering::Acquire) {
            return Err(OutputError::Sink);
        }
        if self.audio.put((convert_audio(data)?, stamp))? {
            self.native
                .counters
                .audio_superseded
                .fetch_add(1, Ordering::Relaxed);
        }
        Ok(())
    }
}
impl Sink for AsyncSink {
    fn video(&mut self, data: &[u8]) -> Result<(), OutputError> {
        let stamp = self.stamp();
        self.put_video(data, stamp)
    }
    fn audio(&mut self, data: &[i16]) -> Result<(), OutputError> {
        let stamp = self.stamp();
        self.put_audio(data, stamp)
    }
    fn pair(
        &mut self,
        video: &[u8],
        audio: &[i16],
    ) -> (Result<(), OutputError>, Result<(), OutputError>) {
        let stamp = self.stamp();
        // Audio is enqueued first; video conversion/encoding cannot delay it.
        let a = self.put_audio(audio, stamp);
        let v = self.put_video(video, stamp);
        if self.last_connections.elapsed() >= Duration::from_secs(1) {
            self.native.connections();
            self.last_connections = Instant::now();
        }
        (v, a)
    }
}
impl Drop for AsyncSink {
    fn drop(&mut self) {
        self.video.close();
        self.audio.close();
        for worker in self.threads.drain(..) {
            let _ = worker.join();
        }
        self.native.connections();
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct OmtStatus {
    pub output: OutputMetrics,
    pub native: NativeMetrics,
}
pub struct OmtWorker {
    stop: Arc<AtomicBool>,
    output: Arc<Mutex<OutputMetrics>>,
    native: Arc<NativeCounters>,
    handle: Option<JoinHandle<Result<OmtStatus, OutputError>>>,
}
impl OmtWorker {
    pub fn start(
        path: PathBuf,
        name: String,
        format: Format,
        quality: Quality,
        pull: impl FnMut(&mut [i16], usize) -> Result<VideoSnapshot, OutputError> + Send + 'static,
    ) -> Result<Self, OmtError> {
        validate(&name, format)?;
        if !path.is_absolute() {
            return Err(OmtError::Config);
        }
        let stop = Arc::new(AtomicBool::new(false));
        let output = Arc::new(Mutex::new(OutputMetrics::default()));
        let native = Arc::new(NativeCounters::default());
        let (s, o, n) = (stop.clone(), output.clone(), native.clone());
        let (ready, rx) = std::sync::mpsc::sync_channel(1);
        let handle = thread::Builder::new()
            .name("castlink-omt-output".into())
            .spawn(move || {
                let sink = NativeSender::open(&path, &name, format, quality, n.clone())
                    .and_then(AsyncSink::new);
                let sink = match sink {
                    Ok(sink) => {
                        let _ = ready.send(Ok(()));
                        sink
                    }
                    Err(e) => {
                        let _ = ready.send(Err(e));
                        return Err(OutputError::Sink);
                    }
                };
                let metrics = output::run(sink, format, &s, pull, |m| {
                    if let Ok(mut state) = o.lock() {
                        *state = m;
                    }
                })?;
                Ok(OmtStatus {
                    output: metrics,
                    native: n.snapshot(),
                })
            })
            .map_err(|_| OmtError::SenderCreate)?;
        match rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                output,
                native,
                handle: Some(handle),
            }),
            Ok(Err(e)) => {
                stop.store(true, Ordering::Release);
                let _ = handle.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::Release);
                Err(OmtError::SenderCreate)
            }
        }
    }
    pub fn status(&self) -> OmtStatus {
        OmtStatus {
            output: *self.output.lock().unwrap_or_else(|e| e.into_inner()),
            native: self.native.snapshot(),
        }
    }
    pub fn is_finished(&self) -> bool {
        self.handle.as_ref().map_or(true, |h| h.is_finished())
    }
    pub fn request_stop(&self) {
        self.stop.store(true, Ordering::Release);
    }
    pub fn join(mut self) -> Result<OmtStatus, OutputError> {
        self.request_stop();
        self.handle
            .take()
            .ok_or(OutputError::Sink)?
            .join()
            .map_err(|_| OutputError::Sink)?
    }
}
impl Drop for OmtWorker {
    fn drop(&mut self) {
        self.request_stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_i420_to_nv12_and_planar_audio() {
        let f = Format {
            width: 4,
            height: 2,
            fps: 60,
        };
        assert_eq!(
            convert_video(f, &[1, 2, 3, 4, 5, 6, 7, 8, 70, 71, 190, 191]).unwrap(),
            [1, 2, 3, 4, 5, 6, 7, 8, 70, 190, 71, 191]
        );
        assert_eq!(
            convert_audio(&[-32768, 32767, -16384, 16384]).unwrap(),
            [-1.0, -0.5, 32767.0 / 32768.0, 0.5]
        );
        assert!(convert_video(f, &[0; 11]).is_err());
        assert!(convert_audio(&[1]).is_err());
    }
    #[test]
    fn latest_mailbox_bounds_and_replaces() {
        let q = Mailbox::new();
        assert_eq!(q.put(1), Ok(false));
        assert_eq!(q.put(2), Ok(true));
        assert_eq!(q.take(), Some(2));
        q.close();
        assert_eq!(q.take(), None);
        assert_eq!(q.put(3), Err(OutputError::Stopped));
    }
}
