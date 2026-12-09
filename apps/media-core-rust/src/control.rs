//! Local, synthetic-only control protocol. The production transport will use
//! an access-controlled endpoint, not expose this protocol over the network.
use castlink_media_core::{Frame, FrameClock, SlotBuffer, MAX_SLOTS};
use std::collections::BTreeMap;
use std::io::{self, BufRead, Write};
use std::sync::{Arc, atomic::{AtomicBool, AtomicU64, Ordering}};
use std::thread::{self, JoinHandle};
use std::time::Instant;

struct Probe {
    stop: Arc<AtomicBool>,
    ticks: Arc<AtomicU64>,
    thread: Option<JoinHandle<()>>,
}
impl Probe {
    fn start(fps: u32) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let ticks = Arc::new(AtomicU64::new(0));
        let (stop_worker,ticks_worker)=(stop.clone(),ticks.clone());
        let thread=thread::spawn(move || {
            let mut clock=FrameClock::new(Instant::now(),fps).unwrap();
            let mut slot=SlotBuffer::new(1);
            let mut audio=vec![0; (96_000/fps) as usize];
            while !stop_worker.load(Ordering::Acquire) {
                thread::sleep(clock.deadline().saturating_duration_since(Instant::now()));
                if stop_worker.load(Ordering::Acquire) { break; }
                slot.push_video(Frame {generation:1,width:2,height:2,data:vec![16;6]}).unwrap();
                slot.push_audio(1,&audio).unwrap();
                let _=slot.video_for_tick();
                slot.read_audio(&mut audio).unwrap();
                ticks_worker.fetch_add(1,Ordering::Relaxed);
                clock.advance(Instant::now());
            }
        });
        Self {stop,ticks,thread:Some(thread)}
    }
}
impl Drop for Probe {
    fn drop(&mut self) {
        self.stop.store(true,Ordering::Release);
        if let Some(thread)=self.thread.take() {let _=thread.join();}
    }
}

fn valid_id(id:&str)->bool {
    !id.is_empty() && id.len()<=32 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b==b'-' || b==b'_')
}

// Read one bounded line, discarding oversized input without allocating it.
fn line(reader:&mut impl BufRead)->io::Result<Option<Result<String,()>>> {
    let mut bytes=Vec::new();
    let mut too_long=false;
    loop {
        let buf=reader.fill_buf()?;
        if buf.is_empty() {
            if bytes.is_empty()&&!too_long {return Ok(None);}
            break;
        }
        let newline=buf.iter().position(|b| *b==b'\n');
        let n=newline.map_or(buf.len(),|i|i+1);
        if !too_long && bytes.len()+n<=256 {bytes.extend_from_slice(&buf[..n]);}
        else {too_long=true;}
        reader.consume(n);
        if newline.is_some(){break;}
    }
    if too_long {return Ok(Some(Err(())));}
    Ok(Some(String::from_utf8(bytes).map_err(|_|())))
}

pub fn run(mut reader:impl BufRead,mut writer:impl Write)->io::Result<()> {
    let mut probes=BTreeMap::<String,Probe>::new();
    while let Some(input)=line(&mut reader)? {
        let mut quit=false;
        let response=if let Ok(input)=input {
            let fields:Vec<_>=input.split_ascii_whitespace().collect();
            match fields.as_slice() {
                ["HELLO","1"]=>"{\"protocol\":1,\"mode\":\"synthetic\"}".to_owned(),
                ["START",id,fps] if valid_id(id) => {
                    let fps=fps.parse::<u32>().unwrap_or(0);
                    if probes.contains_key(*id) {"{\"error\":\"exists\"}".into()}
                    else if probes.len()>=MAX_SLOTS {"{\"error\":\"capacity\"}".into()}
                    else if ![30,50,60].contains(&fps) {"{\"error\":\"fps\"}".into()}
                    else {probes.insert(id.to_string(),Probe::start(fps));"{\"ok\":true}".into()}
                }
                ["STATUS",id] if valid_id(id) => match probes.get(*id) {
                    Some(probe)=>format!("{{\"mode\":\"synthetic\",\"id\":\"{}\",\"ticks\":{}}}",id,probe.ticks.load(Ordering::Relaxed)),
                    None=>"{\"error\":\"missing\"}".into(),
                },
                ["STOP",id] if valid_id(id) => {
                    if probes.remove(*id).is_some() {"{\"ok\":true}".into()}
                    else {"{\"error\":\"missing\"}".into()}
                }
                ["QUIT"]=>{quit=true;"{\"ok\":true}".into()}
                _=>"{\"error\":\"command\"}".into(),
            }
        } else {"{\"error\":\"line\"}".into()};
        writeln!(writer,"{}",response)?;
        writer.flush()?;
        if quit {break;}
    }
    Ok(())
}
