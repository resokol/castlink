//! Standalone media primitives. No web renderer, network or platform APIs.
use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const MAX_FRAME_BYTES: usize = 3840 * 2160 * 4;
pub const AUDIO_CAPACITY: usize = 48_000 * 2 / 5; // 200 ms, stereo 48 kHz
pub const MAX_SLOTS: usize = 8;

#[derive(Debug, PartialEq, Eq)]
pub enum MediaError {
    InvalidFrame,
    InvalidAudio,
    StaleGeneration,
}

pub struct Frame {
    pub generation: u64,
    pub width: u32,
    pub height: u32,
    // Packed I420: Y, U, V; even dimensions only.
    pub data: Vec<u8>,
}

impl Frame {
    pub fn validate(&self) -> Result<(), MediaError> {
        let (w, h) = (self.width as usize, self.height as usize);
        if w == 0
            || h == 0
            || w > 3840
            || h > 2160
            || w % 2 != 0
            || h % 2 != 0
            || self.data.len() != w * h * 3 / 2
            || self.data.len() > MAX_FRAME_BYTES
        {
            return Err(MediaError::InvalidFrame);
        }
        Ok(())
    }
}

#[derive(Default, Debug, Clone, Copy)]
pub struct Metrics {
    pub received: u64,
    pub superseded: u64,
    pub repeated: u64,
    pub blank: u64,
    pub audio_dropped_samples: u64,
    pub audio_silence_samples: u64,
}

/// One slot only retains the latest decoded frame and bounded PCM.
/// Callers own synchronization; never hold a shared lock across sink writes.
pub struct SlotBuffer {
    generation: u64,
    frame: Option<Arc<Frame>>,
    rotation: u16,
    fresh: bool,
    audio: VecDeque<i16>,
    pub metrics: Metrics,
}

impl SlotBuffer {
    pub fn new(generation: u64) -> Self {
        Self {
            generation,
            frame: None,
            rotation: 0,
            fresh: false,
            audio: VecDeque::with_capacity(AUDIO_CAPACITY),
            metrics: Metrics::default(),
        }
    }

    pub fn replace(&mut self, generation: u64) -> Result<(), MediaError> {
        if generation <= self.generation {
            return Err(MediaError::StaleGeneration);
        }
        self.generation = generation;
        self.frame = None;
        self.fresh = false;
        self.audio.clear();
        self.metrics = Metrics::default();
        Ok(())
    }

    pub fn clear_video(&mut self) {
        self.frame = None;
        self.fresh = false;
    }
    pub fn clear_audio(&mut self) {
        self.audio.clear();
    }

    pub fn push_video(&mut self, frame: Frame) -> Result<(), MediaError> {
        self.push_video_rotated(frame, 0)
    }
    pub fn push_video_rotated(&mut self, frame: Frame, rotation: u16) -> Result<(), MediaError> {
        if ![0, 90, 180, 270].contains(&rotation) {
            return Err(MediaError::InvalidFrame);
        }
        if frame.generation != self.generation {
            return Err(MediaError::StaleGeneration);
        }
        frame.validate()?;
        if self.fresh {
            self.metrics.superseded += 1;
        }
        self.frame = Some(Arc::new(frame));
        self.rotation = rotation;
        self.fresh = true;
        self.metrics.received += 1;
        Ok(())
    }

    fn mark_video_tick(&mut self) {
        if self.frame.is_none() {
            self.metrics.blank += 1;
        } else if !self.fresh {
            self.metrics.repeated += 1;
        }
        self.fresh = false;
    }
    pub fn video_for_tick(&mut self) -> Option<&Frame> {
        self.mark_video_tick();
        self.frame.as_deref()
    }
    /// Share one immutable decoded frame without copying pixels or retaining a lock.
    pub fn video_snapshot_for_tick(&mut self) -> Option<(Arc<Frame>, u16)> {
        self.mark_video_tick();
        self.frame
            .as_ref()
            .map(|frame| (frame.clone(), self.rotation))
    }
    pub fn discard_audio(&mut self, count: usize) {
        let n = (count & !1).min(self.audio.len());
        self.audio.drain(..n);
        self.metrics.audio_dropped_samples += n as u64;
    }

    pub fn push_audio(&mut self, generation: u64, samples: &[i16]) -> Result<(), MediaError> {
        if generation != self.generation {
            return Err(MediaError::StaleGeneration);
        }
        if samples.len() % 2 != 0 {
            return Err(MediaError::InvalidAudio);
        }
        let discard_input = samples.len().saturating_sub(AUDIO_CAPACITY);
        let samples = &samples[discard_input..];
        let discard_queue = (self.audio.len() + samples.len()).saturating_sub(AUDIO_CAPACITY);
        self.audio.drain(..discard_queue);
        self.metrics.audio_dropped_samples += (discard_queue + discard_input) as u64;
        self.audio.extend(samples.iter().copied());
        Ok(())
    }

    /// Fill a caller-provided, stereo-aligned output buffer; pad underflow with silence.
    pub fn read_audio(&mut self, out: &mut [i16]) -> Result<(), MediaError> {
        if out.len() % 2 != 0 {
            return Err(MediaError::InvalidAudio);
        }
        let count = out.len().min(self.audio.len());
        for (sample, value) in out.iter_mut().zip(self.audio.drain(..count)) {
            *sample = value;
        }
        out[count..].fill(0);
        self.metrics.audio_silence_samples += (out.len() - count) as u64;
        Ok(())
    }
}

/// Absolute deadlines; skip missed ticks instead of sending a burst after stalls.
pub struct FrameClock {
    epoch: Instant,
    fps: u32,
    tick: u64,
}
impl FrameClock {
    pub fn new(epoch: Instant, fps: u32) -> Option<Self> {
        if ![30, 50, 60].contains(&fps) {
            return None;
        }
        Some(Self {
            epoch,
            fps,
            tick: 1,
        })
    }
    pub fn deadline(&self) -> Instant {
        self.epoch
            + Duration::from_nanos(((self.tick as u128 * 1_000_000_000) / self.fps as u128) as u64)
    }
    pub fn advance(&mut self, now: Instant) -> u64 {
        let elapsed = now.saturating_duration_since(self.epoch).as_nanos();
        let next = (((elapsed + 1) * self.fps as u128 + 999_999_999) / 1_000_000_000) as u64;
        self.tick += 1;
        let skipped = next.saturating_sub(self.tick);
        self.tick += skipped;
        skipped
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frame(generation: u64, value: u8) -> Frame {
        Frame {
            generation,
            width: 2,
            height: 2,
            data: vec![value; 6],
        }
    }
    #[test]
    fn newest_frame_only_and_generation_fence() {
        let mut slot = SlotBuffer::new(1);
        slot.push_video(frame(1, 1)).unwrap();
        slot.push_video(frame(1, 2)).unwrap();
        assert_eq!(slot.video_for_tick().unwrap().data[0], 2);
        slot.video_for_tick();
        assert_eq!(slot.metrics.superseded, 1);
        assert_eq!(slot.metrics.repeated, 1);
        slot.push_audio(1, &[1, 2]).unwrap();
        slot.replace(2).unwrap();
        assert_eq!(
            slot.push_video(frame(1, 3)),
            Err(MediaError::StaleGeneration)
        );
        assert!(slot.video_for_tick().is_none());
        let mut out = [9; 2];
        slot.read_audio(&mut out).unwrap();
        assert_eq!(out, [0, 0]);
    }
    #[test]
    fn camera_reader_reset_does_not_clear_audio() {
        let mut slot = SlotBuffer::new(2);
        slot.push_video(frame(2, 7)).unwrap();
        slot.push_audio(2, &[42, 43]).unwrap();
        slot.clear_video();
        assert!(slot.video_for_tick().is_none());
        let mut out = [0; 2];
        slot.read_audio(&mut out).unwrap();
        assert_eq!(out, [42, 43]);
    }
    #[test]
    fn audio_overflow_preserves_newest_aligned_samples() {
        let mut slot = SlotBuffer::new(1);
        slot.push_audio(1, &vec![1; AUDIO_CAPACITY]).unwrap();
        slot.push_audio(1, &[9, 8]).unwrap();
        assert_eq!(slot.metrics.audio_dropped_samples, 2);
        let mut out = vec![0; AUDIO_CAPACITY + 2];
        slot.read_audio(&mut out).unwrap();
        assert_eq!(&out[AUDIO_CAPACITY - 2..], &[9, 8, 0, 0]);
        assert_eq!(slot.metrics.audio_silence_samples, 2);
        assert_eq!(slot.push_audio(1, &[1]), Err(MediaError::InvalidAudio));
    }
    #[test]
    fn rejects_invalid_frames_and_old_generation() {
        let mut slot = SlotBuffer::new(5);
        let mut invalid = frame(5, 1);
        invalid.width = 3;
        assert_eq!(slot.push_video(invalid), Err(MediaError::InvalidFrame));
        assert_eq!(slot.replace(5), Err(MediaError::StaleGeneration));
    }
    #[test]
    fn clock_has_no_cumulative_rounding_and_skips_stalls() {
        let now = Instant::now();
        let mut clock = FrameClock::new(now, 60).unwrap();
        for _ in 1..60 {
            let deadline = clock.deadline();
            assert_eq!(clock.advance(deadline), 0);
        }
        assert_eq!(clock.deadline(), now + Duration::from_secs(1));
        assert_eq!(clock.advance(now + Duration::from_secs(2)), 60);
        assert!(clock.deadline() > now + Duration::from_secs(2));
    }
}

#[cfg(feature = "livekit-receiver")]
pub mod livekit_receiver;

#[cfg(feature = "ndi-output")]
pub mod ndi;
pub mod output;

#[cfg(feature = "srt-output")]
pub mod srt;

#[cfg(feature = "omt-output")]
pub mod omt;

#[cfg(any(feature = "livekit-receiver", test))]
mod recovery;
