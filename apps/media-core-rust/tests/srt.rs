#![cfg(feature = "srt-output")]
use castlink_media_core::{
    output::{pull_slot, Format},
    srt::{Config, Mode, SrtWorker},
    Frame, FrameClock, SlotBuffer,
};
use std::{
    net::UdpSocket,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

struct ChildGuard(Child);
impl Drop for ChildGuard {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn wait(child: &mut ChildGuard, timeout: Duration) {
    let end = Instant::now() + timeout;
    loop {
        if let Some(status) = child.0.try_wait().unwrap() {
            assert!(status.success(), "receiver exit {status}");
            break;
        }
        assert!(Instant::now() < end, "receiver timeout");
        std::thread::sleep(Duration::from_millis(100));
    }
}
struct TestDir(PathBuf);
impl TestDir {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "castlink-rust-srt-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn encoder() -> PathBuf {
    std::env::var_os("CASTLINK_TEST_FFMPEG")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/usr/bin/ffmpeg"))
}
fn probe() -> PathBuf {
    std::env::var_os("CASTLINK_TEST_FFPROBE")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/usr/bin/ffprobe"))
}
fn port() -> u16 {
    UdpSocket::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}
fn config(mode: Mode, port: u16, format: Format) -> Config {
    Config {
        mode,
        address: "127.0.0.1".into(),
        port,
        latency_ms: 120,
        passphrase: "fixture&only@secret".into(),
        key_length: 16,
        stream_id: String::new(),
        local_address: None,
        bitrate_kbps: if format.width == 1920 { 4000 } else { 900 },
    }
}
fn receiver(config: &Config, recording: &Path, secs: u32) -> ChildGuard {
    let mode = if config.mode == Mode::Listener {
        "caller&connect_timeout=8000"
    } else {
        "listener&listen_timeout=12000000"
    };
    let url = format!(
        "srt://127.0.0.1:{}?mode={mode}&latency=120000&timeout=12000000",
        config.port
    );
    ChildGuard(
        Command::new(encoder())
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostdin",
                "-y",
                "-passphrase",
                &config.passphrase,
                "-pbkeylen",
                &config.key_length.to_string(),
                "-i",
                &url,
                "-map",
                "0:v:0",
                "-map",
                "0:a:0",
                "-t",
                &secs.to_string(),
                "-c",
                "copy",
            ])
            .arg(recording)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap(),
    )
}
fn verify(recording: &Path, format: Format, min_frames: u64) {
    let output = Command::new(probe())
        .args([
            "-v",
            "error",
            "-count_frames",
            "-show_entries",
            "stream=codec_name,width,height,r_frame_rate,sample_rate,channels,nb_read_frames,start_time,duration",
            "-of",
            "json",
        ])
        .arg(recording)
        .output()
        .unwrap();
    assert!(output.status.success(), "ffprobe failed");
    let json: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    let streams = json["streams"].as_array().unwrap();
    let v = streams.iter().find(|s| s["codec_name"] == "h264").unwrap();
    let a = streams.iter().find(|s| s["codec_name"] == "aac").unwrap();
    assert_eq!(v["width"], format.width);
    assert_eq!(v["height"], format.height);
    assert_eq!(v["r_frame_rate"], format!("{}/1", format.fps));
    assert_eq!(a["sample_rate"], "48000");
    assert_eq!(a["channels"], 2);
    let frames = v["nb_read_frames"]
        .as_str()
        .unwrap()
        .parse::<u64>()
        .unwrap();
    assert!(frames >= min_frames, "only {frames} decoded video frames");
    let number = |stream: &serde_json::Value, key: &str| {
        stream[key].as_str().unwrap().parse::<f64>().unwrap()
    };
    let start_delta = (number(v, "start_time") - number(a, "start_time")).abs();
    let duration_delta = (number(v, "duration") - number(a, "duration")).abs();
    assert!(start_delta <= 0.15, "packet start delta {start_delta}");
    assert!(
        duration_delta <= 0.20,
        "packet duration delta {duration_delta}"
    );
    let audio = Command::new(encoder())
        .args(["-v", "error", "-i"])
        .arg(recording)
        .args(["-map", "0:a:0", "-t", "1", "-f", "s16le", "pipe:1"])
        .output()
        .unwrap();
    assert!(audio.status.success());
    assert!(
        audio
            .stdout
            .chunks_exact(2)
            .any(|s| i16::from_le_bytes([s[0], s[1]]).unsigned_abs() > 100),
        "decoded AAC is silent"
    );
    println!(
        "received H.264 {}x{} {}fps: {} decoded frames; AAC 48 kHz stereo non-silent; packet timeline start delta={:.3}s duration delta={:.3}s",
        format.width, format.height, format.fps, frames,start_delta,duration_delta
    );
}
struct Producer {
    slot: Arc<Mutex<SlotBuffer>>,
    stop: Arc<AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}
impl Producer {
    fn new(f: Format) -> Self {
        let slot = Arc::new(Mutex::new(SlotBuffer::new(1)));
        let stop = Arc::new(AtomicBool::new(false));
        let (s, flag) = (slot.clone(), stop.clone());
        let handle = std::thread::spawn(move || {
            let mut clock = FrameClock::new(Instant::now(), f.fps).unwrap();
            let mut phase = 0u64;
            let mut n = 0u64;
            // Bounded-memory synthetic motion, changing luminance and stereo tone.
            while !flag.load(Ordering::Acquire) {
                let mut data = vec![128; f.byte_len()];
                data[..f.width as usize * f.height as usize].fill(60 + (n % 120) as u8);
                let (w, h) = (f.width as usize, f.height as usize);
                let (rw, rh) = ((w / 4).max(1), (h / 4).max(1));
                let (left, top) = (
                    (n as usize * 17) % (w - rw + 1),
                    (n as usize * 7) % (h - rh + 1),
                );
                for row in top..top + rh {
                    data[row * w + left..row * w + left + rw].fill(220);
                }

                let pcm: Vec<i16> = (0..f.samples() / 2)
                    .flat_map(|_| {
                        let v = (2500.0
                            * (phase as f64 * 440.0 * std::f64::consts::TAU / 48_000.0).sin())
                            as i16;
                        phase += 1;
                        [v, v]
                    })
                    .collect();
                {
                    let mut slot = s.lock().unwrap();
                    slot.push_video(Frame {
                        generation: 1,
                        width: f.width,
                        height: f.height,
                        data,
                    })
                    .unwrap();
                    slot.push_audio(1, &pcm).unwrap();
                }
                n += 1;
                std::thread::sleep(clock.deadline().saturating_duration_since(Instant::now()));
                clock.advance(Instant::now());
            }
        });
        Self {
            slot,
            stop,
            handle: Some(handle),
        }
    }
    fn worker(&self, config: Config, format: Format, relay: Option<PathBuf>) -> SrtWorker {
        let source = self.slot.clone();
        SrtWorker::start(encoder(), relay, config, format, move |pcm, skip| {
            pull_slot(&mut source.lock().unwrap(), pcm, skip)
        })
        .unwrap()
    }
}
impl Drop for Producer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

#[test]
#[ignore = "requires local FFmpeg with SRT and loopback networking"]
fn encrypted_caller_and_listener_1080p60() {
    let dir = TestDir::new();
    for (mode, f, secs) in [
        (
            Mode::Caller,
            Format {
                width: 160,
                height: 90,
                fps: 30,
            },
            2,
        ),
        (
            Mode::Listener,
            Format {
                width: 1920,
                height: 1080,
                fps: 60,
            },
            3,
        ),
    ] {
        let conf = config(mode, port(), f);
        let media = Producer::new(f);
        let recording = dir.0.join(format!(
            "{}.ts",
            if mode == Mode::Caller {
                "caller"
            } else {
                "listener"
            }
        ));
        let mut rec = if mode == Mode::Caller {
            Some(receiver(&conf, &recording, secs))
        } else {
            None
        };
        if rec.is_some() {
            std::thread::sleep(Duration::from_millis(300));
        }
        let worker = media.worker(conf.clone(), f, None);
        if rec.is_none() {
            rec = Some(receiver(&conf, &recording, secs));
        }
        wait(rec.as_mut().unwrap(), Duration::from_secs(20));
        let state = worker.join().unwrap();
        println!("Rust SRT {mode:?}: {state:?}");
        verify(
            &recording,
            f,
            (secs as u64 * f.fps as u64).saturating_sub(8),
        );
    }
}

#[test]
#[ignore = "requires local FFmpeg and SRT relay"]
fn encrypted_rendezvous() {
    let relay =
        PathBuf::from(std::env::var_os("CASTLINK_TEST_SRT_RELAY").expect("test relay path"));
    let dir = TestDir::new();
    let f = Format {
        width: 160,
        height: 90,
        fps: 30,
    };
    let mut conf = config(Mode::Rendezvous, port(), f);
    conf.address = "127.0.0.2".into();
    conf.local_address = Some("127.0.0.1".into());
    let recording = dir.0.join("rendezvous.ts");
    // The receiver is a separate SRT relay on a different loopback adapter.
    let peer=format!("srt://127.0.0.1:{}?mode=rendezvous&adapter=127.0.0.2&port={}&latency=120&passphrase=fixture%26only%40secret&pbkeylen=16",conf.port,conf.port);
    let mut recv_relay = ChildGuard(
        Command::new(&relay)
            .args(["-q", "-t:12", "-chunk:1316", &peer, "file://con"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap(),
    );
    let stdout = recv_relay.0.stdout.take().unwrap();
    let mut rec = ChildGuard(
        Command::new(encoder())
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostdin",
                "-y",
                "-f",
                "mpegts",
                "-i",
                "pipe:0",
                "-map",
                "0:v:0",
                "-map",
                "0:a:0",
                "-t",
                "2",
                "-c",
                "copy",
            ])
            .arg(&recording)
            .stdin(Stdio::from(stdout))
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap(),
    );
    let media = Producer::new(f);
    let worker = media.worker(conf, f, Some(relay));
    wait(&mut rec, Duration::from_secs(20));
    let state = worker.join().unwrap();
    println!("Rust SRT rendezvous: {state:?}");
    verify(&recording, f, 50);
}

#[test]
#[ignore = "requires local FFmpeg and loopback networking"]
fn listener_reconnect_and_cancel_without_peer() {
    let dir = TestDir::new();
    let f = Format {
        width: 640,
        height: 360,
        fps: 30,
    };
    let conf = config(Mode::Listener, port(), f);
    let media = Producer::new(f);
    let worker = media.worker(conf.clone(), f, None);
    let first = dir.0.join("first.ts");
    let mut rec = receiver(&conf, &first, 1);
    wait(&mut rec, Duration::from_secs(20));
    verify(&first, f, 25);
    let end = Instant::now() + Duration::from_secs(15);
    while worker.status().restarts == 0 {
        assert!(
            Instant::now() < end,
            "sender did not restart after receiver disconnected"
        );
        std::thread::sleep(Duration::from_millis(100));
    }
    let second = dir.0.join("second.ts");
    let mut rec = receiver(&conf, &second, 1);
    wait(&mut rec, Duration::from_secs(20));
    verify(&second, f, 25);
    let state = worker.join().unwrap();
    assert!(state.restarts >= 1);
    println!("SRT reconnect on same UDP port: {state:?}");

    let absent = config(Mode::Listener, port(), f);
    let worker = media.worker(absent, f, None);
    std::thread::sleep(Duration::from_millis(300));
    let at = Instant::now();
    let state = worker.join().unwrap();
    assert!(
        at.elapsed() < Duration::from_secs(2),
        "stop blocked while waiting for SRT peer"
    );
    assert_eq!(state.metrics.video_errors + state.metrics.audio_errors, 0);
    println!("cancel without receiver: {:?}", at.elapsed());
}
