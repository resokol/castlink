#![cfg(all(feature = "omt-output", target_os = "linux"))]
use castlink_media_core::{
    omt::{OmtError, OmtWorker, Quality},
    output::{pull_slot, Format},
    Frame, SlotBuffer,
};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    time::Duration,
};

struct Fixture {
    dir: PathBuf,
    lib: PathBuf,
    log: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("castlink-omt-abi-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let lib = dir.join("libomt.so");
        let log = dir.join("calls.log");
        compile(&lib, false);
        std::env::set_var("CASTLINK_OMT_FIXTURE_LOG", &log);
        Self { dir, lib, log }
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
        std::env::remove_var("CASTLINK_OMT_FIXTURE_LOG");
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
fn compile(path: &Path, omit: bool) {
    let mut c = Command::new("cc");
    c.args(["-shared", "-fPIC", "-O2"]);
    if omit {
        c.arg("-DOMIT_SEND");
    }
    assert!(c
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/omt_fixture.c"))
        .arg("-o")
        .arg(path)
        .status()
        .unwrap()
        .success());
}
fn source(f: Format) -> Arc<Mutex<SlotBuffer>> {
    let mut slot = SlotBuffer::new(1);
    let y = f.width as usize * f.height as usize;
    let mut data = vec![190; f.byte_len()];
    data[..y].fill(16);
    data[y..y + y / 4].fill(70);
    slot.push_video(Frame {
        generation: 1,
        width: f.width,
        height: f.height,
        data,
    })
    .unwrap();
    slot.push_audio(1, &[-32768, 32767, -16384, 16384]).unwrap();
    Arc::new(Mutex::new(slot))
}
fn worker(
    path: PathBuf,
    name: &str,
    f: Format,
    quality: Quality,
    source: Arc<Mutex<SlotBuffer>>,
) -> Result<OmtWorker, OmtError> {
    OmtWorker::start(path, name.into(), f, quality, move |pcm, skip| {
        pull_slot(&mut source.lock().unwrap(), pcm, skip)
    })
}
#[test]
fn native_abi_runtime_lifetime_and_audio_isolation() {
    let fixture = Fixture::new();
    let f = Format {
        width: 16,
        height: 16,
        fps: 60,
    };
    assert!(matches!(
        worker(
            PathBuf::from("relative.dll"),
            "test",
            f,
            Quality::Default,
            source(f)
        ),
        Err(OmtError::Config)
    ));
    assert!(matches!(
        worker(
            fixture.lib.clone(),
            "bad\0name",
            f,
            Quality::Default,
            source(f)
        ),
        Err(OmtError::Config)
    ));
    let missing = fixture.dir.join("missing.so");
    compile(&missing, true);
    assert!(matches!(
        worker(missing, "test", f, Quality::Default, source(f)),
        Err(OmtError::RuntimeUnavailable)
    ));
    assert!(matches!(
        worker(
            fixture.lib.clone(),
            "FailCreate",
            f,
            Quality::Default,
            source(f)
        ),
        Err(OmtError::SenderCreate)
    ));
    fixture.reset();
    let first = worker(fixture.lib.clone(), "SlotA", f, Quality::High, source(f)).unwrap();
    let zero = worker(fixture.lib.clone(), "ZeroB", f, Quality::Default, source(f)).unwrap();
    std::thread::sleep(Duration::from_millis(200));
    let one = first.join().unwrap();
    assert!(one.native.video_calls > 0 && one.native.audio_calls > 0);
    assert!(one.native.video_bytes > 0 && one.native.audio_bytes > 0);
    std::thread::sleep(Duration::from_millis(100));
    assert!(
        !zero.is_finished(),
        "zero returned without receivers must not stop the slot"
    );
    let two = zero.join().unwrap();
    assert!(two.native.video_zero > 0 && two.native.audio_zero > 0);
    let log = fixture.lines();
    assert!(log.contains("create SlotA 100"));
    assert!(log.contains("create ZeroB 0"));
    assert!(log.lines().any(|l| l
        .starts_with("video SlotA 16 16 16 3231564e 60 1 1.00000 601 384")
        && l.ends_with(" 16 70 190 1")));
    assert!(log
        .lines()
        .any(|l| l.starts_with("audio SlotA 48000 2 800 31415046 6400")
            && l.ends_with(" -1.000000 0.999969 1 1")));
    let video = log.lines().find(|l| l.starts_with("video SlotA")).unwrap();
    let audio = log.lines().find(|l| l.starts_with("audio SlotA")).unwrap();
    assert_eq!(
        video.split_whitespace().nth(11),
        audio.split_whitespace().nth(7),
        "first video/audio share timestamp"
    );
    assert!(log.contains("stop SlotA") && log.contains("stop ZeroB") && !log.contains("shutdown"));
    // Slow video blocks its own native encoder, not PCM or another sender.
    fixture.reset();
    let slow_source = source(f);
    let fast_source = source(f);
    let slow = worker(
        fixture.lib.clone(),
        "Slow",
        f,
        Quality::Default,
        slow_source.clone(),
    )
    .unwrap();
    let fast = worker(
        fixture.lib.clone(),
        "Fast",
        f,
        Quality::Default,
        fast_source.clone(),
    )
    .unwrap();
    for _ in 0..60 {
        slow_source
            .lock()
            .unwrap()
            .push_audio(1, &[1000; 1600])
            .unwrap();
        fast_source
            .lock()
            .unwrap()
            .push_audio(1, &[1200; 1600])
            .unwrap();
        std::thread::sleep(Duration::from_millis(16));
    }
    slow.request_stop();
    fast.request_stop();
    let slow = slow.join().unwrap();
    let fast = fast.join().unwrap();
    println!("OMT native slow={slow:?} fast={fast:?}");
    assert!(slow.native.video_superseded > 10);
    assert!(
        slow.native.audio_calls >= 45,
        "video encoding blocked audio"
    );
    assert!(
        fast.native.video_calls >= 45 && fast.native.audio_calls >= 45,
        "slow slot blocked neighboring slot"
    );
    assert!(!fixture.lines().contains("shutdown"));
    let failed = worker(
        fixture.lib.clone(),
        "FailSend",
        f,
        Quality::Default,
        source(f),
    )
    .unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    while !failed.is_finished() {
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(
        failed.join().is_err(),
        "negative native error must end only its output"
    );
    assert!(!fixture.lines().contains("shutdown"));
}
