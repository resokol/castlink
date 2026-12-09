//! Experimental standalone probes, never started by the existing client.
mod control;
#[cfg(feature = "desktop-worker")]
mod desktop_worker;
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
    #[cfg(feature = "desktop-worker")]
    if args.len() == 2 && args[1] == "--worker-info" {
        println!("{{\"protocol\":1,\"modes\":[\"ndi\",\"srt\",\"omt\"]}}");
        return;
    }
    #[cfg(feature = "desktop-worker")]
    if args.len() == 2 && args[1] == "--slot-worker" {
        if !desktop_worker::run() {
            std::process::exit(1);
        }
        return;
    }
    #[cfg(feature = "livekit-receiver")]
    if args.len() == 2 && args[1] == "--livekit-slot-probe" {
        if !livekit_probe("slot") {
            std::process::exit(1);
        }
        return;
    }
    #[cfg(all(feature = "livekit-receiver", feature = "ndi-output"))]
    if args.len() == 2 && args[1] == "--livekit-ndi-probe" {
        if !livekit_probe("ndi") {
            std::process::exit(1);
        }
        return;
    }
    #[cfg(all(feature = "livekit-receiver", feature = "srt-output"))]
    if args.len() == 2 && args[1] == "--livekit-srt-probe" {
        if !livekit_probe("srt") {
            std::process::exit(1);
        }
        return;
    }
    #[cfg(feature = "srt-output")]
    if args.len() == 2 && args[1] == "--synthetic-srt-probe" {
        if !synthetic_srt_probe() {
            std::process::exit(1);
        }
        return;
    }
    #[cfg(all(feature = "livekit-receiver", feature = "omt-output"))]
    if args.len() == 2 && args[1] == "--livekit-omt-probe" {
        if !livekit_probe("omt") {
            std::process::exit(1);
        }
        return;
    }
    #[cfg(feature = "omt-output")]
    if args.get(1).map(String::as_str) == Some("--synthetic-omt-probe") {
        if !synthetic_omt_probe(&args) {
            std::process::exit(1);
        }
        return;
    }
    #[cfg(feature = "ndi-output")]
    if args.get(1).map(String::as_str) == Some("--synthetic-ndi-probe") {
        if !synthetic_ndi_probe(&args) {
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
fn livekit_probe(mode: &str) -> bool {
    use castlink_media_core::livekit_receiver::{receive, ReceiverBuffer, SlotLink};
    use std::{
        io::Read,
        sync::{Arc, Mutex},
    };
    #[cfg(feature = "ndi-output")]
    #[derive(serde::Deserialize)]
    struct NdiInput {
        name: String,
        width: u32,
        height: u32,
        fps: u32,
        library_path: Option<std::path::PathBuf>,
    }
    #[cfg(feature = "omt-output")]
    #[derive(serde::Deserialize)]
    struct OmtInput {
        name: String,
        width: u32,
        height: u32,
        fps: u32,
        library_path: std::path::PathBuf,
        quality: Option<u8>,
    }
    #[derive(serde::Deserialize)]
    struct Input {
        trusted_origin: String,
        link: String,
        seconds: u64,
        #[cfg(feature = "ndi-output")]
        ndi: Option<NdiInput>,
        #[cfg(feature = "srt-output")]
        srt: Option<SrtInput>,
        #[cfg(feature = "omt-output")]
        omt: Option<OmtInput>,
    }
    #[cfg(not(feature = "ndi-output"))]
    if mode == "ndi" {
        return false;
    }
    #[cfg(not(feature = "srt-output"))]
    if mode == "srt" {
        return false;
    }
    #[cfg(not(feature = "omt-output"))]
    if mode == "omt" {
        return false;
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
        #[cfg(feature="ndi-output")]
        let ndi_worker=if mode=="ndi"{
            use castlink_media_core::{ndi::NdiWorker,output::{self,Format,OutputError}};
            let Some(ndi)=input.ndi else{eprintln!("Missing NDI configuration");return false;};
            let source=buffer.clone();
            match NdiWorker::start(ndi.library_path,ndi.name,Format{width:ndi.width,height:ndi.height,fps:ndi.fps},
                move|pcm,skip|output::pull_slot(&mut source.lock().map_err(|_|OutputError::Source)?.slot,pcm,skip)){
                Ok(worker)=>Some(worker),Err(error)=>{eprintln!("NDI startup: {:?}",error);return false;}
            }
        }else{None};
        #[cfg(feature="srt-output")]
        let srt_worker=if mode=="srt"{
            use castlink_media_core::{srt::SrtWorker,output::{self,OutputError}};
            let Some(srt)=input.srt else{eprintln!("Missing SRT configuration");return false;};
            let source=buffer.clone();let format=srt.format();
            match SrtWorker::start(srt.executable,srt.relay_executable,srt.config,format,
                move|pcm,skip|output::pull_slot(&mut source.lock().map_err(|_|OutputError::Source)?.slot,pcm,skip)){
                Ok(worker)=>Some(worker),Err(error)=>{eprintln!("SRT startup: {:?}",error);return false;}
            }
        }else{None};
        #[cfg(feature="omt-output")]
        let omt_worker=if mode=="omt"{
            use castlink_media_core::{omt::OmtWorker,output::{self,Format,OutputError}};
            let Some(omt)=input.omt else{eprintln!("Missing OMT configuration");return false;};
            let Some(quality)=omt_quality(omt.quality.unwrap_or(0)) else{eprintln!("Invalid OMT quality");return false;};
            let source=buffer.clone();
            match OmtWorker::start(omt.library_path,omt.name,Format{width:omt.width,height:omt.height,fps:omt.fps},quality,
                move|pcm,skip|output::pull_slot(&mut source.lock().map_err(|_|OutputError::Source)?.slot,pcm,skip)){
                Ok(worker)=>Some(worker),Err(error)=>{eprintln!("OMT startup: {:?}",error);return false;}
            }
        }else{None};
        let mut task=tokio::spawn(receive(link,buffer.clone(),rx));
        let timer=tokio::time::sleep(Duration::from_secs(input.seconds));
        tokio::pin!(timer);
        let result=tokio::select!{
            result=&mut task=>result,
            _=&mut timer=>{let _=stop.send(true);task.await},
        };
        #[cfg(feature="ndi-output")]
        let ndi_ok=if let Some(worker)=ndi_worker{
            match worker.join(){
                Ok(m)=>{println!("NDI output: video={} audio={} repeats={} black={} missed={}",m.video_sent,m.audio_sent,m.repeated,m.black,m.missed_ticks);m.video_sent>0&&m.audio_sent>0&&m.video_sent>m.black},
                Err(_)=>{eprintln!("NDI output failed");false}
            }
        }else{true};
        #[cfg(not(feature="ndi-output"))]
        let ndi_ok=true;
        #[cfg(feature="srt-output")]
        let srt_ok=if let Some(worker)=srt_worker{
            match worker.join(){
                Ok(s)=>{println!("SRT input metrics: video={} audio={} repeated={} black={} missed={} restarts={}",s.metrics.video_sent,s.metrics.audio_sent,s.metrics.repeated,s.metrics.black,s.metrics.missed_ticks,s.restarts);s.metrics.video_sent>s.metrics.black&&s.metrics.audio_sent>0},
                Err(_)=>{eprintln!("SRT output failed");false}
            }
        }else{true};
        #[cfg(not(feature="srt-output"))]
        let srt_ok=true;
        #[cfg(feature="omt-output")]
        let omt_ok=if let Some(worker)=omt_worker{
            match worker.join(){
                Ok(m)=>{println!("OMT output: {:?}",m);m.native.video_calls>0&&m.native.audio_calls>0&&m.output.video_sent>m.output.black},
                Err(_)=>{eprintln!("OMT output failed");false}
            }
        }else{true};
        #[cfg(not(feature="omt-output"))]
        let omt_ok=true;
        let s=buffer.lock().unwrap().status;
        println!("{{\"mode\":\"livekit-slot-probe\",\"video_frames\":{},\"audio_samples\":{},\"invalid_frames\":{},\"reader_restarts\":{}}}",s.video_frames,s.audio_samples,s.invalid_frames,s.reader_restarts);
        matches!(result,Ok(Ok(())))&&s.video_frames>0&&s.audio_samples>0&&ndi_ok&&srt_ok&&omt_ok
    })
}

#[cfg(feature = "ndi-output")]
fn synthetic_ndi_probe(args: &[String]) -> bool {
    use castlink_media_core::{
        ndi::NdiWorker,
        output::{self, Format, OutputError},
    };
    use std::{
        path::PathBuf,
        sync::{Arc, Mutex},
    };
    if !(7..=8).contains(&args.len()) {
        eprintln!("Usage: castlink-media-core --synthetic-ndi-probe NAME WIDTH HEIGHT FPS SECONDS [ABSOLUTE_LIBRARY_PATH]");
        return false;
    }
    let format = Format {
        width: args[3].parse().unwrap_or(0),
        height: args[4].parse().unwrap_or(0),
        fps: args[5].parse().unwrap_or(0),
    };
    let seconds = args[6].parse::<u64>().unwrap_or(0);
    if !format.valid() || !(1..=120).contains(&seconds) {
        return false;
    }
    let buffer = Arc::new(Mutex::new(SlotBuffer::new(1)));
    let source = buffer.clone();
    let worker = match NdiWorker::start(
        args.get(7).map(PathBuf::from),
        args[2].clone(),
        format,
        move |pcm, skip| {
            output::pull_slot(
                &mut *source.lock().map_err(|_| OutputError::Source)?,
                pcm,
                skip,
            )
        },
    ) {
        Ok(worker) => worker,
        Err(error) => {
            eprintln!("NDI startup: {:?}", error);
            return false;
        }
    };
    let started = Instant::now();
    let mut clock = FrameClock::new(started, format.fps).unwrap();
    let mut phase = 0u64;
    while started.elapsed() < Duration::from_secs(seconds) && !worker.is_finished() {
        let mut data = vec![128; format.byte_len()];
        data[..format.width as usize * format.height as usize]
            .fill(16 + ((started.elapsed().as_millis() / 33) % 180) as u8);
        {
            let mut b = buffer.lock().unwrap();
            let _ = b.push_video(Frame {
                generation: 1,
                width: format.width,
                height: format.height,
                data,
            });
            // Quiet synthetic 440 Hz PCM; no microphone or local device capture.
            let pcm: Vec<i16> = (0..format.samples() / 2)
                .flat_map(|_| {
                    let s = (1500.0
                        * (phase as f64 * 440.0 * std::f64::consts::TAU / 48_000.0).sin())
                        as i16;
                    phase += 1;
                    [s, s]
                })
                .collect();
            let _ = b.push_audio(1, &pcm);
        }
        std::thread::sleep(clock.deadline().saturating_duration_since(Instant::now()));
        clock.advance(Instant::now());
    }
    match worker.join() {
        Ok(m) => {
            println!(
                "synthetic NDI video={} audio={} repeated={} black={} missed={}",
                m.video_sent, m.audio_sent, m.repeated, m.black, m.missed_ticks
            );
            m.video_sent > 0 && m.audio_sent > 0
        }
        Err(_) => false,
    }
}

#[cfg(feature = "srt-output")]
#[derive(serde::Deserialize)]
struct SrtInput {
    executable: std::path::PathBuf,
    relay_executable: Option<std::path::PathBuf>,
    config: castlink_media_core::srt::Config,
    width: u32,
    height: u32,
    fps: u32,
}
#[cfg(feature = "srt-output")]
impl SrtInput {
    fn format(&self) -> castlink_media_core::output::Format {
        castlink_media_core::output::Format {
            width: self.width,
            height: self.height,
            fps: self.fps,
        }
    }
}
#[cfg(feature = "srt-output")]
fn synthetic_srt_probe() -> bool {
    use castlink_media_core::{
        output::{self, OutputError},
        srt::SrtWorker,
    };
    use std::{
        io::Read,
        sync::{Arc, Mutex},
    };
    #[derive(serde::Deserialize)]
    struct Input {
        seconds: u64,
        srt: SrtInput,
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
        eprintln!("Invalid SRT probe input");
        return false;
    };
    let format = input.srt.format();
    if !format.valid() || !(1..=120).contains(&input.seconds) {
        return false;
    }
    let buffer = Arc::new(Mutex::new(SlotBuffer::new(1)));
    let shared = buffer.clone();
    let worker = match SrtWorker::start(
        input.srt.executable,
        input.srt.relay_executable,
        input.srt.config,
        format,
        move |pcm, skip| {
            output::pull_slot(
                &mut *shared.lock().map_err(|_| OutputError::Source)?,
                pcm,
                skip,
            )
        },
    ) {
        Ok(w) => w,
        Err(e) => {
            eprintln!("SRT startup: {:?}", e);
            return false;
        }
    };
    let start = Instant::now();
    let mut clock = FrameClock::new(start, format.fps).unwrap();
    let mut phase = 0u64;
    while start.elapsed() < Duration::from_secs(input.seconds) && !worker.is_finished() {
        let mut data = vec![128; format.byte_len()];
        data[..format.width as usize * format.height as usize]
            .fill(60 + ((start.elapsed().as_millis() / 33) % 120) as u8);
        let pcm: Vec<i16> = (0..format.samples() / 2)
            .flat_map(|_| {
                let v = (1500.0 * (phase as f64 * 440.0 * std::f64::consts::TAU / 48_000.0).sin())
                    as i16;
                phase += 1;
                [v, v]
            })
            .collect();
        {
            let mut b = buffer.lock().unwrap();
            let _ = b.push_video(Frame {
                generation: 1,
                width: format.width,
                height: format.height,
                data,
            });
            let _ = b.push_audio(1, &pcm);
        }
        std::thread::sleep(clock.deadline().saturating_duration_since(Instant::now()));
        clock.advance(Instant::now());
    }
    match worker.join() {
        Ok(s) => {
            println!("synthetic SRT encoder input: {:?}", s);
            s.metrics.video_sent > 0 && s.metrics.audio_sent > 0
        }
        Err(_) => false,
    }
}

#[cfg(feature = "omt-output")]
fn omt_quality(value: u8) -> Option<castlink_media_core::omt::Quality> {
    use castlink_media_core::omt::Quality;
    match value {
        0 => Some(Quality::Default),
        1 => Some(Quality::Low),
        50 => Some(Quality::Medium),
        100 => Some(Quality::High),
        _ => None,
    }
}
#[cfg(feature = "omt-output")]
fn synthetic_omt_probe(args: &[String]) -> bool {
    use castlink_media_core::{
        omt::OmtWorker,
        output::{self, Format, OutputError},
    };
    use std::{
        path::PathBuf,
        sync::{Arc, Mutex},
    };
    if !(8..=9).contains(&args.len()) {
        eprintln!("Usage: castlink-media-core --synthetic-omt-probe NAME WIDTH HEIGHT FPS SECONDS ABSOLUTE_LIBRARY_PATH [QUALITY]");
        return false;
    }
    let format = Format {
        width: args[3].parse().unwrap_or(0),
        height: args[4].parse().unwrap_or(0),
        fps: args[5].parse().unwrap_or(0),
    };
    let secs = args[6].parse::<u64>().unwrap_or(0);
    let Some(quality) = omt_quality(args.get(8).map(|s| s.parse().unwrap_or(255)).unwrap_or(0))
    else {
        return false;
    };
    if !format.valid() || !(1..=120).contains(&secs) {
        return false;
    }
    let buffer = Arc::new(Mutex::new(SlotBuffer::new(1)));
    let shared = buffer.clone();
    let worker = match OmtWorker::start(
        PathBuf::from(&args[7]),
        args[2].clone(),
        format,
        quality,
        move |pcm, skip| {
            output::pull_slot(
                &mut *shared.lock().map_err(|_| OutputError::Source)?,
                pcm,
                skip,
            )
        },
    ) {
        Ok(w) => w,
        Err(e) => {
            eprintln!("OMT startup: {:?}", e);
            return false;
        }
    };
    let start = Instant::now();
    let mut clock = FrameClock::new(start, format.fps).unwrap();
    let mut phase = 0u64;
    let mut n = 0usize;
    while start.elapsed() < Duration::from_secs(secs) && !worker.is_finished() {
        let mut data = vec![128; format.byte_len()];
        let (w, h) = (format.width as usize, format.height as usize);
        data[..w * h].fill(60 + ((n / 2) % 120) as u8);
        let (rw, rh) = (w / 4, h / 4);
        let (x, y) = ((n * 17) % (w - rw + 1), (n * 7) % (h - rh + 1));
        for row in y..y + rh {
            data[row * w + x..row * w + x + rw].fill(220);
        }
        let pcm: Vec<i16> = (0..format.samples() / 2)
            .flat_map(|_| {
                let v = (1500.0 * (phase as f64 * 440.0 * std::f64::consts::TAU / 48_000.0).sin())
                    as i16;
                phase += 1;
                [v, v]
            })
            .collect();
        {
            let mut b = buffer.lock().unwrap();
            let _ = b.push_video(Frame {
                generation: 1,
                width: format.width,
                height: format.height,
                data,
            });
            let _ = b.push_audio(1, &pcm);
        }
        n += 1;
        std::thread::sleep(clock.deadline().saturating_duration_since(Instant::now()));
        clock.advance(Instant::now());
    }
    match worker.join() {
        Ok(m) => {
            println!("synthetic OMT output: {:?}", m);
            m.native.video_calls > 0 && m.native.audio_calls > 0
        }
        Err(_) => false,
    }
}
