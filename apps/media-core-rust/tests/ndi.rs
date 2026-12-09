#![cfg(all(feature = "ndi-output", target_os = "linux"))]
use castlink_media_core::{
    ndi::{NdiError, NdiSender, NdiWorker},
    output::{pull_slot, Format, Sink},
    Frame, SlotBuffer,
};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

struct Fixture {
    dir: PathBuf,
    lib: PathBuf,
    log: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("castlink-ndi-abi-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let lib = dir.join("libndi.so.6");
        let log = dir.join("calls.log");
        let fixture = Self { dir, lib, log };
        compile(&fixture.lib, false);
        std::env::set_var("CASTLINK_NDI_FIXTURE_LOG", &fixture.log);
        fixture
    }
    fn lines(&self) -> String {
        std::fs::read_to_string(&self.log).unwrap_or_default()
    }
    fn reset(&self) {
        std::fs::write(&self.log, "").unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        std::env::remove_var("CASTLINK_NDI_FIXTURE_LOG");
        std::env::remove_var("CASTLINK_NDI_FIXTURE_FAIL_INIT");
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
fn compile(path: &Path, omit: bool) {
    let mut c = Command::new("cc");
    c.args(["-shared", "-fPIC", "-O2"]);
    if omit {
        c.arg("-DOMIT_VIDEO");
    }
    assert!(c
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/ndi_fixture.c"))
        .arg("-o")
        .arg(path)
        .status()
        .unwrap()
        .success());
}

#[test]
fn native_abi_lifetime_errors_and_1080p60_worker() {
    let fixture = Fixture::new();
    let format = Format {
        width: 4,
        height: 4,
        fps: 60,
    };
    assert!(matches!(
        NdiSender::open(Some(Path::new("relative.dll")), "Test", format),
        Err(NdiError::LibraryPath)
    ));
    assert!(matches!(
        NdiSender::open(Some(&fixture.lib), "bad/name", format),
        Err(NdiError::Name)
    ));
    assert!(matches!(
        NdiSender::open(Some(&fixture.lib), "Test", Format { width: 3, ..format }),
        Err(NdiError::Format)
    ));
    let missing = fixture.dir.join("missing.so");
    compile(&missing, true);
    assert!(matches!(
        NdiSender::open(Some(&missing), "Test", format),
        Err(NdiError::RuntimeUnavailable)
    ));
    assert!(fixture.lines().is_empty());
    std::env::set_var("CASTLINK_NDI_FIXTURE_FAIL_INIT", "1");
    assert!(matches!(
        NdiSender::open(Some(&fixture.lib), "Test", format),
        Err(NdiError::Initialize)
    ));
    std::env::remove_var("CASTLINK_NDI_FIXTURE_FAIL_INIT");
    assert_eq!(fixture.lines(), "init\n");
    fixture.reset();
    assert!(matches!(
        NdiSender::open(Some(&fixture.lib), "Fail sender", format),
        Err(NdiError::SenderUnavailable)
    ));
    assert_eq!(fixture.lines(), "init\ncreate Fail sender 1 0 0\ndestroy\n");
    fixture.reset();
    let mut first = NdiSender::open(Some(&fixture.lib), "SlotA", format).unwrap();
    let mut second = NdiSender::open(Some(&fixture.lib), "SlotB", format).unwrap();
    let video: Vec<u8> = (0..24).collect();
    assert!(first.video(&video[..23]).is_err());
    assert!(first.audio(&[1]).is_err());
    first.video(&video).unwrap();
    first.audio(&[-32768, 32767, 0, -1]).unwrap();
    drop(first);
    assert!(!fixture.lines().contains("destroy"));
    second.video(&video).unwrap();
    drop(second);
    assert_eq!(fixture.lines().lines().filter(|l| *l == "init").count(), 1);
    assert!(fixture.lines().contains("create SlotA 1 0 0"));
    assert!(fixture
        .lines()
        .contains("video SlotA 4 4 30323449 60 1 1.00000 1 9223372036854775807 4 1 0 0 16 20"));
    assert!(fixture
        .lines()
        .contains("audio SlotA 48000 2 2 9223372036854775807 0 -32768 32767 1"));
    assert!(fixture.lines().ends_with("stop SlotB\ndestroy\n"));
    fixture.reset();

    // 1080p60 fixed-format worker runs through actual native ABI fixture.
    let format = Format {
        width: 1920,
        height: 1080,
        fps: 60,
    };
    let slot = Arc::new(Mutex::new(SlotBuffer::new(1)));
    let mut pixels = vec![128; format.byte_len()];
    pixels[..1920 * 1080].fill(180);
    slot.lock()
        .unwrap()
        .push_video(Frame {
            generation: 1,
            width: 1920,
            height: 1080,
            data: pixels,
        })
        .unwrap();
    let producer_stop = Arc::new(AtomicBool::new(false));
    let producer_flag = producer_stop.clone();
    let producer_slot = slot.clone();
    let producer = std::thread::spawn(move || {
        while !producer_flag.load(Ordering::Acquire) {
            producer_slot
                .lock()
                .unwrap()
                .push_audio(1, &[1234; 960])
                .unwrap();
            std::thread::sleep(Duration::from_millis(10));
        }
    });
    let source = slot.clone();
    let worker = NdiWorker::start(
        Some(fixture.lib.clone()),
        "HD".into(),
        format,
        move |pcm, skip| pull_slot(&mut source.lock().unwrap(), pcm, skip),
    )
    .unwrap();
    std::thread::sleep(Duration::from_secs(2));
    let metrics = worker.join().unwrap();
    producer_stop.store(true, Ordering::Release);
    producer.join().unwrap();
    eprintln!("1080p60 native ABI: {:?}", metrics);
    assert!(metrics.video_sent >= 100 && metrics.video_sent <= 125);
    assert_eq!(metrics.video_sent, metrics.audio_sent);
    assert_eq!(metrics.video_errors + metrics.audio_errors, 0);
    assert!(fixture
        .lines()
        .contains("video HD 1920 1080 30323449 60 1 1.77778 1"));
    assert!(fixture.lines().contains("audio HD 48000 2 800"));
    assert!(fixture.lines().ends_with("stop HD\ndestroy\n"));
    fixture.reset();
    let format = Format {
        width: 4,
        height: 4,
        fps: 60,
    };
    let input_a = Arc::new(Mutex::new(SlotBuffer::new(1)));
    let input_b = Arc::new(Mutex::new(SlotBuffer::new(1)));
    let a = input_a.clone();
    let b = input_b.clone();
    let slow = NdiWorker::start(
        Some(fixture.lib.clone()),
        "Slow".into(),
        format,
        move |pcm, skip| pull_slot(&mut a.lock().unwrap(), pcm, skip),
    )
    .unwrap();
    let fast = NdiWorker::start(
        Some(fixture.lib.clone()),
        "Fast".into(),
        format,
        move |pcm, skip| pull_slot(&mut b.lock().unwrap(), pcm, skip),
    )
    .unwrap();
    for n in 0..60 {
        input_a
            .lock()
            .unwrap()
            .push_video(Frame {
                generation: 1,
                width: 4,
                height: 4,
                data: vec![n; 24],
            })
            .unwrap();
        input_b
            .lock()
            .unwrap()
            .push_video(Frame {
                generation: 1,
                width: 4,
                height: 4,
                data: vec![n; 24],
            })
            .unwrap();
        std::thread::sleep(Duration::from_millis(16));
    }
    fast.request_stop();
    slow.request_stop();
    let fast_result = fast.join().unwrap();
    let slow_result = slow.join().unwrap();
    eprintln!(
        "independent NDI workers: slow={:?}, fast={:?}",
        slow_result, fast_result
    );
    assert!(slow_result.missed_ticks > 10);
    assert!(fast_result.video_sent >= 45);
    assert!(fast_result.video_sent > slow_result.video_sent * 2);
    assert_eq!(
        fixture.lines().lines().filter(|l| *l == "destroy").count(),
        1
    );
}
