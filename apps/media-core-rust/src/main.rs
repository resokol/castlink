//! Explicit synthetic probe, not a production receiver.
//! No server connections or device access.
mod control;
use castlink_media_core::{Frame, FrameClock, SlotBuffer};
use std::time::{Duration, Instant};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() == 2 && args[1] == "--version" {
        println!("castlink-media-core {} (experimental)",env!("CARGO_PKG_VERSION"));
        return;
    }
    if args.len() == 2 && args[1] == "--synthetic-control" {
        if control::run(std::io::stdin().lock(),std::io::stdout().lock()).is_err() {
            std::process::exit(1);
        }
        return;
    }
    if args.len() != 2 || args[1] != "--synthetic-probe" {
        eprintln!("Usage: castlink-media-core --version | --synthetic-probe | --synthetic-control");
        std::process::exit(2);
    }
    let start=Instant::now();
    let mut clock=FrameClock::new(start,60).unwrap();
    let mut slot=SlotBuffer::new(1);
    let mut skipped=0;
    let mut ticks=0;
    while clock.deadline() <= start+Duration::from_secs(2) {
        std::thread::sleep(clock.deadline().saturating_duration_since(Instant::now()));
        slot.push_video(Frame { generation:1,width:2,height:2,data:vec![16;6] }).unwrap();
        slot.push_audio(1,&[0;1600]).unwrap();
        let _=slot.video_for_tick();
        slot.read_audio(&mut [0;1600]).unwrap();
        ticks+=1;
        skipped+=clock.advance(Instant::now());
    }
    println!("{{\"mode\":\"synthetic\",\"ticks\":{},\"skipped\":{},\"received\":{},\"audio_dropped_samples\":{}}}",
        ticks,skipped,slot.metrics.received,slot.metrics.audio_dropped_samples);
}
