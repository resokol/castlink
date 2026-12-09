//! Experimental standalone probes, never started by the existing client.
mod control;
use castlink_media_core::{Frame, FrameClock, SlotBuffer};
use std::time::{Duration, Instant};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() == 2 && args[1] == "--version" {
        println!(
            "castlink-media-core {} (experimental)",
            env!("CARGO_PKG_VERSION")
        );
        return;
    }
    #[cfg(feature = "livekit-receiver")]
    if args.len() == 2 && args[1] == "--livekit-slot-probe" {
        if !livekit_probe() {
            std::process::exit(1);
        }
        return;
    }
    if args.len() == 2 && args[1] == "--synthetic-control" {
        if control::run(std::io::stdin().lock(), std::io::stdout().lock()).is_err() {
            std::process::exit(1);
        }
        return;
    }
    if args.len() != 2 || args[1] != "--synthetic-probe" {
        eprintln!("Usage: castlink-media-core --version | --synthetic-probe | --synthetic-control");
        std::process::exit(2);
    }
    let start = Instant::now();
    let mut clock = FrameClock::new(start, 60).unwrap();
    let mut slot = SlotBuffer::new(1);
    let mut skipped = 0;
    let mut ticks = 0;
    while clock.deadline() <= start + Duration::from_secs(2) {
        std::thread::sleep(clock.deadline().saturating_duration_since(Instant::now()));
        slot.push_video(Frame {
            generation: 1,
            width: 2,
            height: 2,
            data: vec![16; 6],
        })
        .unwrap();
        slot.push_audio(1, &[0; 1600]).unwrap();
        let _ = slot.video_for_tick();
        slot.read_audio(&mut [0; 1600]).unwrap();
        ticks += 1;
        skipped += clock.advance(Instant::now());
    }
    println!("{{\"mode\":\"synthetic\",\"ticks\":{},\"skipped\":{},\"received\":{},\"audio_dropped_samples\":{}}}",
        ticks,skipped,slot.metrics.received,slot.metrics.audio_dropped_samples);
}

#[cfg(feature = "livekit-receiver")]
fn livekit_probe() -> bool {
    use castlink_media_core::livekit_receiver::{receive, ReceiverBuffer, SlotLink};
    use std::{
        io::Read,
        sync::{Arc, Mutex},
    };
    #[derive(serde::Deserialize)]
    struct Input {
        trusted_origin: String,
        link: String,
        seconds: u64,
    }
    let mut bytes = Vec::new();
    if std::io::stdin()
        .take(16_385)
        .read_to_end(&mut bytes)
        .is_err()
        || bytes.len() > 16_384
    {
        return false;
    }
    let Ok(input) = serde_json::from_slice::<Input>(&bytes) else {
        eprintln!("Invalid probe input");
        return false;
    };
    let Ok(link) = SlotLink::parse(&input.link, &input.trusted_origin) else {
        eprintln!("Invalid slot link");
        return false;
    };
    if !(1..=120).contains(&input.seconds) {
        eprintln!("Invalid duration");
        return false;
    }
    let Ok(runtime) = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    else {
        return false;
    };
    runtime.block_on(async{
        let (stop,rx)=tokio::sync::watch::channel(false);
        let buffer=Arc::new(Mutex::new(ReceiverBuffer::new()));
        let mut task=tokio::spawn(receive(link,buffer.clone(),rx));
        let timer=tokio::time::sleep(Duration::from_secs(input.seconds));
        tokio::pin!(timer);
        let result=tokio::select!{
            result=&mut task=>result,
            _=&mut timer=>{let _=stop.send(true);task.await},
        };
        let s=buffer.lock().unwrap().status;
        println!("{{\"mode\":\"livekit-slot-probe\",\"video_frames\":{},\"audio_samples\":{},\"invalid_frames\":{},\"reader_restarts\":{}}}",s.video_frames,s.audio_samples,s.invalid_frames,s.reader_restarts);
        matches!(result,Ok(Ok(())))&&s.video_frames>0&&s.audio_samples>0
    })
}
