//! Transport lifecycle policy, independent of the SDK and output sink.
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Transport {
    Connected,
    Reconnecting,
    Disconnected,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BindingAction {
    Reconcile,
    Retain,
    Clear,
}

pub(crate) fn binding_action(authorized: bool, transport: Transport) -> BindingAction {
    match (authorized, transport) {
        (true, Transport::Connected) => BindingAction::Reconcile,
        (true, Transport::Reconnecting) => BindingAction::Retain,
        _ => BindingAction::Clear,
    }
}

#[derive(Default)]
pub(crate) struct JoinRetry {
    failures: u32,
    next: Option<Instant>,
}
impl JoinRetry {
    pub(crate) fn ready(&self, now: Instant) -> bool {
        self.next.is_none_or(|next| now >= next)
    }
    pub(crate) fn failed(&mut self, now: Instant) {
        let delay_ms = (250u64 << self.failures.min(5)).min(5000);
        self.failures = self.failures.saturating_add(1);
        self.next = Some(now + Duration::from_millis(delay_ms));
    }
    pub(crate) fn reset(&mut self) {
        *self = Self::default();
    }
}

pub(crate) fn stale_reconnecting_video(transport: Transport, age: Duration) -> bool {
    transport == Transport::Reconnecting && age >= Duration::from_millis(750)
}

#[derive(Default)]
pub(crate) struct RejoinBudget {
    received: u64,
    used: bool,
}
impl RejoinBudget {
    pub(crate) fn allow(&mut self, received: u64, stalled: bool) -> bool {
        if received != self.received {
            self.received = received;
            self.used = false;
        }
        if stalled && !self.used {
            self.used = true;
            true
        } else {
            false
        }
    }
    pub(crate) fn reset(&mut self) { *self = Self::default(); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authorized_transport_resume_does_not_discard_media_readers() {
        assert_eq!(binding_action(true, Transport::Connected), BindingAction::Reconcile);
        assert_eq!(binding_action(true, Transport::Reconnecting), BindingAction::Retain);
        assert_eq!(binding_action(true, Transport::Disconnected), BindingAction::Clear);
    }

    #[test]
    fn no_authorized_snapshot_always_clears_even_during_resume() {
        for state in [Transport::Connected, Transport::Reconnecting, Transport::Disconnected] {
            assert_eq!(binding_action(false, state), BindingAction::Clear);
        }
    }

    #[test]
    fn retries_are_bounded_and_reset_after_success() {
        let mut retry = JoinRetry::default();
        let start = Instant::now();
        assert!(retry.ready(start));
        retry.failed(start);
        assert!(!retry.ready(start + Duration::from_millis(249)));
        assert!(retry.ready(start + Duration::from_millis(250)));
        for (i, ms) in [500, 1000, 2000, 4000, 5000, 5000].into_iter().enumerate() {
            let now = start + Duration::from_secs(10 * (i as u64 + 1));
            retry.failed(now);
            assert!(!retry.ready(now + Duration::from_millis(ms - 1)));
            assert!(retry.ready(now + Duration::from_millis(ms)));
        }
        retry.reset();
        assert!(retry.ready(start));
    }

    #[test]
    fn exhausted_reader_repair_allows_one_rejoin_until_real_frames_return() {
        let mut budget = RejoinBudget::default();
        assert!(!budget.allow(100, false));
        assert!(budget.allow(100, true));
        assert!(!budget.allow(100, true));
        assert!(!budget.allow(100, false));
        assert!(!budget.allow(100, true));
        assert!(budget.allow(101, true));
        assert!(!budget.allow(101, true));
        budget.reset();
        assert!(budget.allow(101, true));
    }

    #[test]
    fn resume_retains_fresh_video_but_not_a_stale_last_frame() {
        assert!(!stale_reconnecting_video(Transport::Reconnecting, Duration::from_millis(749)));
        assert!(stale_reconnecting_video(Transport::Reconnecting, Duration::from_millis(750)));
        assert!(!stale_reconnecting_video(Transport::Connected, Duration::from_secs(1)));
    }
}
