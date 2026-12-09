//! Private per-slot process protocol. Only the Electron main process owns the
//! inherited stdin/stdout pipes. No socket server, no renderer IPC, no secrets
//! in command-line arguments, diagnostics, or files.
use castlink_media_core::{
    livekit_receiver::{receive, ReceiverBuffer, ReceiverError, SharedBuffer, SlotLink},
    ndi::NdiWorker,
    omt::{OmtWorker, Quality},
    output::{self, Format, OutputError, OutputMetrics},
    srt::{Config as SrtConfig, SrtWorker},
    Metrics,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{self, BufRead, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::watch;

const MAX_LINE: usize = 32_768;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    action: String,
    protocol: u8,
    job: Job,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Job {
    mode: String,
    origin: String,
    link: String,
    name: String,
    width: u32,
    height: u32,
    fps: u32,
    library_path: Option<PathBuf>,
    executable: Option<PathBuf>,
    relay_executable: Option<PathBuf>,
    srt: Option<SrtConfig>,
}
fn line(reader: &mut impl BufRead) -> io::Result<Option<Result<Vec<u8>, ()>>> {
    let mut data = Vec::new();
    let mut large = false;
    loop {
        let buf = reader.fill_buf()?;
        if buf.is_empty() {
            if data.is_empty() && !large {
                return Ok(None);
            }
            break;
        }
        let nl = buf.iter().position(|v| *v == b'\n');
        let n = nl.map_or(buf.len(), |i| i + 1);
        if !large && data.len() + n <= MAX_LINE {
            data.extend_from_slice(&buf[..n]);
        } else {
            large = true;
        }
        reader.consume(n);
        if nl.is_some() {
            break;
        }
    }
    Ok(Some(if large { Err(()) } else { Ok(data) }))
}
fn emit(writer: &mut impl Write, value: Value) -> bool {
    serde_json::to_writer(&mut *writer, &value).is_ok()
        && writer.write_all(b"\n").is_ok()
        && writer.flush().is_ok()
}
fn failure(writer: &mut impl Write, code: &'static str) -> bool {
    let _ = emit(writer, json!({"state":"error","code":code}));
    false
}
enum Output {
    Ndi(NdiWorker),
    Srt(SrtWorker),
    Omt(OmtWorker),
}
#[derive(Clone, Copy, Default)]
struct OutputSample {
    metrics: OutputMetrics,
    video_calls: u64,
    audio_calls: u64,
    video_rejected: u64,
    audio_rejected: u64,
}
impl Output {
    fn open(job: &Job, format: Format, buffer: SharedBuffer) -> Result<Self, &'static str> {
        let pull = move |pcm: &mut [i16], skip: usize| {
            output::pull_slot(
                &mut buffer.lock().map_err(|_| OutputError::Source)?.slot,
                pcm,
                skip,
            )
        };
        match job.mode.as_str() {
            "ndi" => NdiWorker::start(job.library_path.clone(), job.name.clone(), format, pull)
                .map(Self::Ndi)
                .map_err(|_| "VMIX_RUST_NDI"),
            "srt" => SrtWorker::start(
                job.executable.clone().ok_or("VMIX_RUST_SRT")?,
                job.relay_executable.clone(),
                job.srt.clone().ok_or("VMIX_RUST_SRT")?,
                format,
                pull,
            )
            .map(Self::Srt)
            .map_err(|_| "VMIX_RUST_SRT"),
            "omt" => OmtWorker::start(
                job.library_path.clone().ok_or("VMIX_RUST_OMT")?,
                job.name.clone(),
                format,
                Quality::Default,
                pull,
            )
            .map(Self::Omt)
            .map_err(|_| "VMIX_RUST_OMT"),
            _ => Err("VMIX_RUST_CONFIG"),
        }
    }
    fn status(&self) -> OutputSample {
        let (metrics, video_calls, audio_calls, vr, ar) = match self {
            Self::Ndi(w) => {
                let m = w.metrics();
                (m, m.video_sent, m.audio_sent, 0, 0)
            }
            Self::Srt(w) => {
                let m = w.status().metrics;
                (m, m.video_sent, m.audio_sent, 0, 0)
            }
            Self::Omt(w) => {
                let m = w.status();
                (
                    m.output,
                    m.native.video_calls,
                    m.native.audio_calls,
                    m.native.video_superseded,
                    m.native.audio_superseded,
                )
            }
        };
        OutputSample {
            metrics,
            video_calls,
            audio_calls,
            video_rejected: metrics.video_errors + vr,
            audio_rejected: metrics.audio_errors + ar,
        }
    }
    fn finished(&self) -> bool {
        match self {
            Self::Ndi(w) => w.is_finished(),
            Self::Srt(w) => w.is_finished(),
            Self::Omt(w) => w.is_finished(),
        }
    }
    fn request_stop(&self) {
        match self {
            Self::Ndi(w) => w.request_stop(),
            Self::Srt(w) => w.request_stop(),
            Self::Omt(w) => w.request_stop(),
        }
    }
    fn join(self) -> bool {
        match self {
            Self::Ndi(w) => w.join().is_ok(),
            Self::Srt(w) => w.join().is_ok(),
            Self::Omt(w) => w.join().is_ok(),
        }
    }
}
#[derive(Clone, Copy, Default)]
struct Sample {
    video_frames: u64,
    source: Metrics,
    output: OutputSample,
}
fn delta(a: u64, b: u64) -> u64 {
    if a >= b {
        a - b
    } else {
        a
    }
}
fn measures(
    old: Sample,
    next: Sample,
    elapsed: f64,
    width: Option<u32>,
    height: Option<u32>,
    age: Option<u64>,
) -> Value {
    let n = next.output.metrics;
    let o = old.output.metrics;
    let fps = |a, b| delta(a, b) as f64 / elapsed.max(0.001);
    json!({"inputFps":fps(next.video_frames,old.video_frames),"outputFps":fps(next.output.video_calls,old.output.video_calls),
        "width":width,"height":height,"videoAgeMs":age,
        "repeated":delta(n.repeated,o.repeated),"black":delta(n.black,o.black),
        "superseded":delta(next.source.superseded,old.source.superseded),
        "videoRejected":delta(next.output.video_rejected,old.output.video_rejected),
        "audioRejected":delta(next.output.audio_rejected,old.output.audio_rejected),
        "missedTicks":delta(n.missed_ticks,o.missed_ticks),
        "audioDroppedMs":delta(next.source.audio_dropped_samples,old.source.audio_dropped_samples) as f64/96.0,
        "audioSilenceMs":delta(next.source.audio_silence_samples,old.source.audio_silence_samples) as f64/96.0})
}
pub fn run() -> bool {
    let stdin = io::stdin();
    let mut reader = stdin.lock();
    let mut writer = io::stdout().lock();
    let Ok(Some(Ok(data))) = line(&mut reader) else {
        return failure(&mut writer, "VMIX_RUST_CONFIG");
    };
    let Ok(start) = serde_json::from_slice::<Start>(&data) else {
        return failure(&mut writer, "VMIX_RUST_CONFIG");
    };
    if start.action != "start" || start.protocol != 1 {
        return failure(&mut writer, "VMIX_RUST_CONFIG");
    }
    let job = start.job;
    let format = Format {
        width: job.width,
        height: job.height,
        fps: job.fps,
    };
    if !format.valid() {
        return failure(&mut writer, "VMIX_RUST_CONFIG");
    }
    let Ok(link) = SlotLink::parse(&job.link, &job.origin) else {
        return failure(&mut writer, "VMIX_RUST_CONFIG");
    };
    drop(reader);
    let (stop, rx) = watch::channel(false);
    let parent_stop = stop.clone();
    // EOF (parent exit) stops the worker; commands never alter a running job.
    std::thread::spawn(move || {
        let stdin = io::stdin();
        let mut reader = stdin.lock();
        loop {
            match line(&mut reader) {
                Ok(Some(Ok(data))) => {
                    if serde_json::from_slice::<Value>(&data)
                        .ok()
                        .is_some_and(|v| v.get("action") == Some(&json!("stop")))
                    {
                        break;
                    }
                }
                Ok(Some(Err(_))) => {}
                _ => break,
            }
        }
        let _ = parent_stop.send(true);
    });
    let buffer = Arc::new(Mutex::new(ReceiverBuffer::new()));
    let output = match Output::open(&job, format, buffer.clone()) {
        Ok(w) => w,
        Err(code) => return failure(&mut writer, code),
    };
    let Ok(runtime) = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    else {
        return failure(&mut writer, "VMIX_RUST_START");
    };
    if !emit(&mut writer, json!({"started":true})) {
        output.request_stop();
        let _ = output.join();
        return false;
    }
    let ok=runtime.block_on(async{
        let mut task=tokio::spawn(receive(link,buffer.clone(),rx));
        let mut control=stop.subscribe();
        let mut poll=tokio::time::interval(Duration::from_millis(500));
        poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut previous=Sample::default();let mut last_metrics=Instant::now();
        let mut last_phase=None;let mut last_assignment=None;
        let result=loop{
            if *control.borrow(){break true;}
            tokio::select!{
                _=control.changed()=>break true,
                done=&mut task=>{
                    match done{
                        Ok(Err(ReceiverError::Revoked))=>{let _=emit(&mut writer,json!({"state":"revoked"}));break true;}
                        Ok(Ok(())) if *control.borrow()=>break true,
                        _=>{let _=emit(&mut writer,json!({"state":"error","code":"VMIX_RUST_RECEIVER"}));break false;}
                    }
                }
                _=poll.tick()=>{
                    if output.finished(){let _=emit(&mut writer,json!({"state":"error","code":"VMIX_RUST_OUTPUT"}));break false;}
                    let (status,assignment,age,source)={let b=buffer.lock().unwrap();(b.status,b.assignment.clone(),b.video_age_ms(),b.slot.metrics)};
                    if last_phase!=Some(status.phase){
                        if !emit(&mut writer,json!({"state":status.phase.name()})){break false;}
                        last_phase=Some(status.phase);
                    }
                    if last_assignment.as_ref()!=Some(&assignment){
                        if !emit(&mut writer,json!({"assignment":assignment})){break false;}
                        last_assignment=Some(assignment);
                    }
                    if last_metrics.elapsed()>=Duration::from_secs(2){
                        let next=Sample{video_frames:status.video_frames,source,output:output.status()};
                        let width=(status.width>0).then_some(status.width);let height=(status.height>0).then_some(status.height);
                        let data=measures(previous,next,last_metrics.elapsed().as_secs_f64(),width,height,age);
                        if !emit(&mut writer,json!({"metrics":data})){break false;}
                        previous=next;last_metrics=Instant::now();
                    }
                    if !emit(&mut writer,json!({"heartbeat":true,"audioCalls":output.status().audio_calls})){break false;}
                }
            }
        };
        let _=stop.send(true);
        output.request_stop();
        if !task.is_finished(){let _=task.await;}
        result
    });
    output.join() && ok
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_protocol_drops_long_lines() {
        let mut input = vec![b'x'; MAX_LINE + 10];
        input.extend_from_slice(b"\n{\"action\":\"stop\"}\n");
        let mut reader = io::Cursor::new(input);
        assert!(matches!(line(&mut reader).unwrap(), Some(Err(()))));
        assert!(matches!(line(&mut reader).unwrap(), Some(Ok(_))));
    }
    #[test]
    fn diagnostic_schema_and_reset_safe_delta() {
        let old = Sample {
            video_frames: 10,
            source: Metrics {
                audio_dropped_samples: 1000,
                ..Default::default()
            },
            ..Default::default()
        };
        let next = Sample {
            video_frames: 70,
            source: Metrics {
                audio_dropped_samples: 96,
                ..Default::default()
            },
            output: OutputSample {
                video_calls: 120,
                audio_calls: 120,
                ..Default::default()
            },
        };
        let m = measures(old, next, 2.0, Some(1920), Some(1080), Some(10));
        assert_eq!(m["inputFps"], 30.0);
        assert_eq!(m["outputFps"], 60.0);
        assert_eq!(m["audioDroppedMs"], 1.0);
        assert_eq!(m.as_object().unwrap().len(), 13);
    }
}
