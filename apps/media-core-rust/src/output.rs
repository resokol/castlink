//! Common fixed-format output timeline, independent of SDK, UI and native sink.
use crate::{Frame, FrameClock, SlotBuffer};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Format {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
}
impl Format {
    pub fn valid(self) -> bool {
        self.width >= 2
            && self.width <= 3840
            && self.height >= 2
            && self.height <= 2160
            && self.width % 2 == 0
            && self.height % 2 == 0
            && [30, 50, 60].contains(&self.fps)
    }
    pub fn byte_len(self) -> usize {
        self.width as usize * self.height as usize * 3 / 2
    }
    pub fn samples(self) -> usize {
        96_000 / self.fps as usize
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutputError {
    Format,
    Buffer,
    Source,
    Sink,
    Stopped,
}
pub trait Sink {
    fn video(&mut self, data: &[u8]) -> Result<(), OutputError>;
    fn audio(&mut self, data: &[i16]) -> Result<(), OutputError>;
    // Some sinks (FFmpeg's separate raw inputs) must advance both streams
    // concurrently to avoid a circular wait between the demuxers.
    fn pair(
        &mut self,
        video: &[u8],
        audio: &[i16],
    ) -> (Result<(), OutputError>, Result<(), OutputError>) {
        (self.video(video), self.audio(audio))
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct OutputMetrics {
    pub video_sent: u64,
    pub audio_sent: u64,
    pub repeated: u64,
    pub black: u64,
    pub missed_ticks: u64,
    pub video_errors: u64,
    pub audio_errors: u64,
}

/// Pull a snapshot under the source lock, then release it before scaling or FFI.
pub type VideoSnapshot = Option<(Arc<Frame>, u16)>;
pub fn pull_slot(
    slot: &mut SlotBuffer,
    pcm: &mut [i16],
    skipped: usize,
) -> Result<VideoSnapshot, OutputError> {
    slot.discard_audio(skipped);
    slot.read_audio(pcm).map_err(|_| OutputError::Buffer)?;
    Ok(slot.video_snapshot_for_tick())
}

fn black(format: Format) -> Vec<u8> {
    let mut data = vec![128; format.byte_len()];
    data[..format.width as usize * format.height as usize].fill(16);
    data
}

/// Bypass scaling entirely for matching, unrotated I420. Otherwise fit the
/// rotated image into a fixed, even-sized canvas with neutral black bars.
fn fit(frame: &Frame, rotation: u16, format: Format, output: &mut [u8]) -> Result<(), OutputError> {
    frame.validate().map_err(|_| OutputError::Buffer)?;
    if ![0, 90, 180, 270].contains(&rotation)
        || !format.valid()
        || output.len() != format.byte_len()
    {
        return Err(OutputError::Buffer);
    }
    let (iw, ih) = (frame.width as usize, frame.height as usize);
    let (ow, oh) = (format.width as usize, format.height as usize);
    let quarter = rotation == 90 || rotation == 270;
    let (dw, dh) = if quarter { (ih, iw) } else { (iw, ih) };
    let (w, h) = if ow * dh <= oh * dw {
        (ow, (ow * dh / dw) & !1)
    } else {
        ((oh * dw / dh) & !1, oh)
    };
    let (w, h) = (w.max(2), h.max(2));
    let (left, top) = ((ow - w) / 4 * 2, (oh - h) / 4 * 2);
    output[..ow * oh].fill(16);
    output[ow * oh..].fill(128);
    for plane in 0..3 {
        let d = if plane == 0 { 1 } else { 2 };
        let (sw, sh) = (iw / d, ih / d);
        let (avw, avh) = if quarter { (sh, sw) } else { (sw, sh) };
        let (cols, rows) = (w / d, h / d);
        let in_start = if plane == 0 {
            0
        } else {
            iw * ih + (plane - 1) * iw * ih / 4
        };
        let out_start = if plane == 0 {
            0
        } else {
            ow * oh + (plane - 1) * ow * oh / 4
        };
        let stride = ow / d;
        for row in 0..rows {
            let y = row * avh / rows;
            let out_row = out_start + (top / d + row) * stride + left / d;
            for col in 0..cols {
                let x = col * avw / cols;
                let (sx, sy) = match rotation {
                    0 => (x, y),
                    90 => (y, sh - 1 - x),
                    180 => (sw - 1 - x, sh - 1 - y),
                    270 => (sw - 1 - y, x),
                    _ => unreachable!(),
                };
                output[out_row + col] = frame.data[in_start + sy * sw + sx];
            }
        }
    }
    Ok(())
}

pub struct Pump {
    format: Format,
    blank: Vec<u8>,
    fitted: Vec<u8>,
    pcm: Vec<i16>,
    last: VideoSnapshot,
    pub metrics: OutputMetrics,
}
impl Pump {
    pub fn new(format: Format) -> Result<Self, OutputError> {
        if !format.valid() {
            return Err(OutputError::Format);
        }
        Ok(Self {
            format,
            blank: black(format),
            fitted: black(format),
            pcm: vec![0; format.samples()],
            last: None,
            metrics: OutputMetrics::default(),
        })
    }
    pub fn tick(
        &mut self,
        sink: &mut impl Sink,
        mut pull: impl FnMut(&mut [i16], usize) -> Result<VideoSnapshot, OutputError>,
        skipped: usize,
    ) -> Result<(), OutputError> {
        let snapshot = pull(&mut self.pcm, skipped.saturating_mul(self.format.samples()))?;
        let repeated = match (&snapshot, &self.last) {
            (Some((a, ra)), Some((b, rb))) => Arc::ptr_eq(a, b) && ra == rb,
            _ => false,
        };
        let data = match &snapshot {
            None => &self.blank[..],
            Some((frame, rotation)) => {
                if *rotation == 0
                    && frame.width == self.format.width
                    && frame.height == self.format.height
                {
                    frame.validate().map_err(|_| OutputError::Buffer)?;
                    &frame.data
                } else {
                    if !repeated {
                        fit(frame, *rotation, self.format, &mut self.fitted)?;
                    }
                    &self.fitted
                }
            }
        };
        // Sink writes are synchronous. Audio is still attempted if video fails.
        let (video, audio) = sink.pair(data, &self.pcm);
        if video.is_ok() {
            self.metrics.video_sent += 1;
            if snapshot.is_none() {
                self.metrics.black += 1;
            } else if repeated {
                self.metrics.repeated += 1;
            }
        } else if video != Err(OutputError::Stopped) {
            self.metrics.video_errors += 1;
        }
        if audio.is_ok() {
            self.metrics.audio_sent += 1;
        } else if audio != Err(OutputError::Stopped) {
            self.metrics.audio_errors += 1;
        }
        self.last = snapshot;
        video.and(audio)
    }
}

/// Dedicated worker thread owns the sink. The source decoder and other
/// workers do not wait for its writes. Skip missed deadlines (never burst).
pub fn run(
    mut sink: impl Sink,
    format: Format,
    stop: &AtomicBool,
    mut pull: impl FnMut(&mut [i16], usize) -> Result<VideoSnapshot, OutputError>,
    mut report: impl FnMut(OutputMetrics),
) -> Result<OutputMetrics, OutputError> {
    let mut pump = Pump::new(format)?;
    let mut clock = FrameClock::new(Instant::now(), format.fps).ok_or(OutputError::Format)?;
    let mut skipped = 0;
    let mut last_report = Instant::now();
    while !stop.load(Ordering::Acquire) {
        std::thread::sleep(clock.deadline().saturating_duration_since(Instant::now()));
        if stop.load(Ordering::Acquire) {
            break;
        }
        if let Err(error) = pump.tick(&mut sink, &mut pull, skipped) {
            report(pump.metrics);
            if error == OutputError::Stopped && stop.load(Ordering::Acquire) {
                return Ok(pump.metrics);
            }
            return Err(error);
        }
        skipped = clock.advance(Instant::now()) as usize;
        pump.metrics.missed_ticks += skipped as u64;
        if last_report.elapsed() >= Duration::from_secs(2) {
            report(pump.metrics);
            last_report = Instant::now();
        }
    }
    report(pump.metrics);
    Ok(pump.metrics)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Capture {
        video: Vec<u8>,
        audio: Vec<i16>,
    }
    impl Sink for Capture {
        fn video(&mut self, data: &[u8]) -> Result<(), OutputError> {
            self.video = data.to_vec();
            Ok(())
        }
        fn audio(&mut self, data: &[i16]) -> Result<(), OutputError> {
            self.audio = data.to_vec();
            Ok(())
        }
    }
    #[test]
    fn pump_formats_repeats_and_clears() {
        let format = Format {
            width: 4,
            height: 4,
            fps: 60,
        };
        let mut pump = Pump::new(format).unwrap();
        let mut slot = SlotBuffer::new(1);
        let mut sink = Capture {
            video: vec![],
            audio: vec![],
        };
        slot.push_video(Frame {
            generation: 1,
            width: 4,
            height: 2,
            data: vec![180; 12],
        })
        .unwrap();
        slot.push_audio(1, &[11, 12]).unwrap();
        pump.tick(&mut sink, |pcm, skip| pull_slot(&mut slot, pcm, skip), 0)
            .unwrap();
        assert_eq!(&sink.video[..8], &[180; 8]);
        assert_eq!(&sink.video[8..16], &[16; 8]);
        assert_eq!(&sink.audio[..4], &[11, 12, 0, 0]);
        assert_eq!(sink.audio.len(), 1600);
        pump.tick(&mut sink, |pcm, skip| pull_slot(&mut slot, pcm, skip), 0)
            .unwrap();
        assert_eq!(pump.metrics.repeated, 1);
        slot.replace(2).unwrap();
        pump.tick(&mut sink, |pcm, skip| pull_slot(&mut slot, pcm, skip), 0)
            .unwrap();
        assert_eq!(&sink.video[..16], &[16; 16]);
        assert_eq!(pump.metrics.black, 1);
    }
    #[test]
    fn rotation_changes_orientation() {
        let f = Frame {
            generation: 1,
            width: 4,
            height: 2,
            data: vec![1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13],
        };
        let format = Format {
            width: 2,
            height: 4,
            fps: 60,
        };
        let mut out = vec![0; 12];
        fit(&f, 90, format, &mut out).unwrap();
        assert_eq!(&out[..8], &[5, 1, 6, 2, 7, 3, 8, 4]);
    }
}
