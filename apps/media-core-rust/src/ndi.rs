//! Native NDI send adapter. Uses the public NDI C ABI and separately installed
//! runtime; no SDK binary is included or redistributed.
use crate::output::{Format, OutputError, Sink};
use libloading::Library;
use std::{
    ffi::{c_char, c_void, CString},
    path::{Path, PathBuf},
    ptr,
    sync::{Arc, Mutex},
};

const I420: i32 = 0x30323449;
const SYNTHESIZE: i64 = i64::MAX;

#[repr(C)]
struct SendCreate {
    name: *const c_char,
    groups: *const c_char,
    clock_video: bool,
    clock_audio: bool,
}
#[repr(C)]
struct VideoFrame {
    xres: i32,
    yres: i32,
    fourcc: i32,
    rate_n: i32,
    rate_d: i32,
    aspect: f32,
    format: i32,
    timecode: i64,
    data: *const u8,
    stride: i32,
    metadata: *const c_char,
    timestamp: i64,
}
#[repr(C)]
struct AudioFrame {
    sample_rate: i32,
    channels: i32,
    samples: i32,
    timecode: i64,
    reference_level: i32,
    data: *const i16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NdiError {
    Format,
    Name,
    LibraryPath,
    RuntimeUnavailable,
    Initialize,
    SenderUnavailable,
    RuntimeBusy,
}
struct Runtime {
    // The library stays loaded until all callers and all sender handles are gone.
    _library: Library,
    destroy: unsafe extern "C" fn(),
    create: unsafe extern "C" fn(*const SendCreate) -> *mut c_void,
    stop: unsafe extern "C" fn(*mut c_void),
    video: unsafe extern "C" fn(*mut c_void, *const VideoFrame),
    audio: unsafe extern "C" fn(*mut c_void, *const AudioFrame),
}
impl Runtime {
    fn open(path: &Path) -> Result<Self, NdiError> {
        // SAFETY: caller chooses an installed trusted NDI runtime, never a path
        // supplied by a remote page. All symbols are resolved before initialize.
        unsafe {
            #[cfg(windows)]
            let library: Library = libloading::os::windows::Library::load_with_flags(
                path,
                libloading::os::windows::LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR
                    | libloading::os::windows::LOAD_LIBRARY_SEARCH_DEFAULT_DIRS,
            )
            .map_err(|_| NdiError::RuntimeUnavailable)?
            .into();
            #[cfg(not(windows))]
            let library = Library::new(path).map_err(|_| NdiError::RuntimeUnavailable)?;
            let initialize = *library
                .get::<unsafe extern "C" fn() -> bool>(b"NDIlib_initialize\0")
                .map_err(|_| NdiError::RuntimeUnavailable)?;
            let destroy = *library
                .get(b"NDIlib_destroy\0")
                .map_err(|_| NdiError::RuntimeUnavailable)?;
            let create = *library
                .get(b"NDIlib_send_create\0")
                .map_err(|_| NdiError::RuntimeUnavailable)?;
            let stop = *library
                .get(b"NDIlib_send_destroy\0")
                .map_err(|_| NdiError::RuntimeUnavailable)?;
            let video = *library
                .get(b"NDIlib_send_send_video_v2\0")
                .map_err(|_| NdiError::RuntimeUnavailable)?;
            let audio = *library
                .get(b"NDIlib_util_send_send_audio_interleaved_16s\0")
                .map_err(|_| NdiError::RuntimeUnavailable)?;
            if !initialize() {
                return Err(NdiError::Initialize);
            }
            Ok(Self {
                _library: library,
                destroy,
                create,
                stop,
                video,
                audio,
            })
        }
    }
}
struct Loaded {
    path: PathBuf,
    refs: usize,
    runtime: Arc<Runtime>,
}
static ACTIVE: Mutex<Option<Loaded>> = Mutex::new(None);
struct Lease {
    runtime: Arc<Runtime>,
}
impl Lease {
    fn acquire(explicit: Option<&Path>) -> Result<Self, NdiError> {
        let candidates = runtime_candidates(explicit)?;
        let mut active = ACTIVE.lock().map_err(|_| NdiError::RuntimeBusy)?;
        for candidate in candidates {
            let Ok(path) = candidate.canonicalize() else {
                continue;
            };
            if !path.is_file() {
                continue;
            }
            if let Some(loaded) = active.as_mut() {
                if loaded.path != path {
                    continue;
                }
                loaded.refs += 1;
                return Ok(Self {
                    runtime: loaded.runtime.clone(),
                });
            }
            let runtime = match Runtime::open(&path) {
                Ok(r) => Arc::new(r),
                Err(NdiError::RuntimeUnavailable) => continue,
                Err(e) => return Err(e),
            };
            *active = Some(Loaded {
                path,
                refs: 1,
                runtime: runtime.clone(),
            });
            return Ok(Self { runtime });
        }
        Err(if active.is_some() {
            NdiError::RuntimeBusy
        } else {
            NdiError::RuntimeUnavailable
        })
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        // Destroy under the same mutex as initialization, so a newly acquired
        // lease cannot race with destruction of the previous runtime.
        let mut active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(loaded) = active.as_mut() {
            debug_assert!(Arc::ptr_eq(&loaded.runtime, &self.runtime));
            loaded.refs -= 1;
            if loaded.refs == 0 {
                // SAFETY: every sender releases its handle before its lease.
                unsafe {
                    (loaded.runtime.destroy)();
                }
                *active = None;
            }
        }
    }
}
fn runtime_candidates(explicit: Option<&Path>) -> Result<Vec<PathBuf>, NdiError> {
    if let Some(p) = explicit {
        if !p.is_absolute() {
            return Err(NdiError::LibraryPath);
        }
        return Ok(vec![p.to_owned()]);
    }
    #[cfg(windows)]
    let filename = "Processing.NDI.Lib.x64.dll";
    #[cfg(target_os = "macos")]
    let filename = "libndi.dylib";
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let filename = "libndi.so.6";
    let mut paths = vec![];
    for key in ["NDI_RUNTIME_DIR_V6", "NDI_RUNTIME_DIR_V5"] {
        if let Some(path) = std::env::var_os(key)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
        {
            paths.push(path.join(filename));
        }
    }
    #[cfg(windows)]
    {
        let folder = std::env::var_os("ProgramFiles")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
        paths.push(
            folder
                .join("NDI")
                .join("NDI 6 Runtime")
                .join("v6")
                .join(filename),
        );
        paths.push(
            folder
                .join("NDI")
                .join("NDI 6 Tools")
                .join("Runtime")
                .join(filename),
        );
    }
    #[cfg(not(windows))]
    {
        paths.push(PathBuf::from("/usr/local/lib").join(filename));
        paths.push(PathBuf::from("/usr/lib").join(filename));
        #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
        paths.push(PathBuf::from("/usr/lib/x86_64-linux-gnu").join(filename));
        #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
        paths.push(PathBuf::from("/usr/lib/aarch64-linux-gnu").join(filename));
    }
    Ok(paths)
}

/// Sender is created and used on one dedicated worker thread; it is
/// deliberately not Send/Sync. Synchronous ABI calls borrow frame data only.
pub struct NdiSender {
    handle: *mut c_void,
    lease: Lease,
    format: Format,
    _name: CString,
}
impl NdiSender {
    pub fn open(path: Option<&Path>, name: &str, format: Format) -> Result<Self, NdiError> {
        if !format.valid() {
            return Err(NdiError::Format);
        }
        if name.trim().is_empty()
            || name.len() > 253
            || name
                .chars()
                .any(|c| c.is_control() || "\\/:*?\"<>|".contains(c))
        {
            return Err(NdiError::Name);
        }
        let name = CString::new(name).map_err(|_| NdiError::Name)?;
        let lease = Lease::acquire(path)?;
        let config = SendCreate {
            name: name.as_ptr(),
            groups: ptr::null(),
            clock_video: false,
            clock_audio: false,
        };
        // SAFETY: repr(C) struct and NUL-terminated name retained for sender life.
        let handle = unsafe { (lease.runtime.create)(&config) };
        if handle.is_null() {
            return Err(NdiError::SenderUnavailable);
        }
        Ok(Self {
            handle,
            lease,
            format,
            _name: name,
        })
    }
}
impl Sink for NdiSender {
    fn video(&mut self, data: &[u8]) -> Result<(), OutputError> {
        if data.len() != self.format.byte_len() {
            return Err(OutputError::Buffer);
        }
        let f = self.format;
        let frame = VideoFrame {
            xres: f.width as i32,
            yres: f.height as i32,
            fourcc: I420,
            rate_n: f.fps as i32,
            rate_d: 1,
            aspect: f.width as f32 / f.height as f32,
            format: 1,
            timecode: SYNTHESIZE,
            data: data.as_ptr(),
            stride: f.width as i32,
            metadata: ptr::null(),
            timestamp: 0,
        };
        // SAFETY: synchronous send copies/consumes the validated frame during this call.
        unsafe {
            (self.lease.runtime.video)(self.handle, &frame);
        }
        Ok(())
    }
    fn audio(&mut self, data: &[i16]) -> Result<(), OutputError> {
        if data.is_empty() || data.len() % 2 != 0 || data.len() > 96_000 {
            return Err(OutputError::Buffer);
        }
        let frame = AudioFrame {
            sample_rate: 48_000,
            channels: 2,
            samples: (data.len() / 2) as i32,
            timecode: SYNTHESIZE,
            reference_level: 0,
            data: data.as_ptr(),
        };
        // SAFETY: interleaved PCM buffer lives through the synchronous call.
        unsafe {
            (self.lease.runtime.audio)(self.handle, &frame);
        }
        Ok(())
    }
}
impl Drop for NdiSender {
    fn drop(&mut self) {
        // SAFETY: unique valid native sender, destroyed before the runtime lease.
        unsafe {
            (self.lease.runtime.stop)(self.handle);
        }
    }
}

use crate::output::{self, OutputMetrics, VideoSnapshot};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread::{self, JoinHandle},
    time::Duration,
};

/// The potentially blocking SDK stays on one worker thread per output.
/// A failure does not poison the receiver or any neighboring slot.
pub struct NdiWorker {
    stop: Arc<AtomicBool>,
    metrics: Arc<Mutex<OutputMetrics>>,
    handle: Option<JoinHandle<Result<OutputMetrics, OutputError>>>,
}
impl NdiWorker {
    pub fn start(
        path: Option<PathBuf>,
        name: String,
        format: Format,
        pull: impl FnMut(&mut [i16], usize) -> Result<VideoSnapshot, OutputError> + Send + 'static,
    ) -> Result<Self, NdiError> {
        if !format.valid() {
            return Err(NdiError::Format);
        }
        let stop = Arc::new(AtomicBool::new(false));
        let metrics = Arc::new(Mutex::new(OutputMetrics::default()));
        let (thread_stop, thread_metrics) = (stop.clone(), metrics.clone());
        let (ready, ready_rx) = std::sync::mpsc::sync_channel(1);
        let handle = thread::Builder::new()
            .name("castlink-ndi-output".into())
            .spawn(move || {
                let sender = match NdiSender::open(path.as_deref(), &name, format) {
                    Ok(s) => {
                        let _ = ready.send(Ok(()));
                        s
                    }
                    Err(e) => {
                        let _ = ready.send(Err(e));
                        return Err(OutputError::Sink);
                    }
                };
                output::run(sender, format, &thread_stop, pull, |m| {
                    if let Ok(mut v) = thread_metrics.lock() {
                        *v = m;
                    }
                })
            })
            .map_err(|_| NdiError::SenderUnavailable)?;
        match ready_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                metrics,
                handle: Some(handle),
            }),
            Ok(Err(e)) => {
                stop.store(true, Ordering::Release);
                let _ = handle.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::Release);
                Err(NdiError::SenderUnavailable)
            }
        }
    }
    pub fn metrics(&self) -> OutputMetrics {
        *self.metrics.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn is_finished(&self) -> bool {
        self.handle.as_ref().map_or(true, |h| h.is_finished())
    }
    pub fn request_stop(&self) {
        self.stop.store(true, Ordering::Release);
    }
    /// Probe/worker shutdown only. Do not call from the UI thread.
    /// A blocking native call is handled by the future process supervisor.
    pub fn join(mut self) -> Result<OutputMetrics, OutputError> {
        self.request_stop();
        self.handle
            .take()
            .ok_or(OutputError::Sink)?
            .join()
            .map_err(|_| OutputError::Sink)?
    }
}
impl Drop for NdiWorker {
    fn drop(&mut self) {
        self.request_stop();
    }
}
