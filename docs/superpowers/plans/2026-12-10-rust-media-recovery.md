# CastLink Rust media resilience — implementation plan

**Goal:** Preserve valid, independent media paths across temporary network interruptions; recover without duplicate sessions, preserve authorization and accurately report actual FPS.
**Base:** desktop/rust-media-stability-17, 4e99f2072ba2461275e83b3c9f6a12e53a430175. Node2.17 is independent; never deploy from this task.
**Architecture:** Existing native Rust receivers and independent NDI/SRT/OMT sinks; no protocol change. Preserve valid existing media during SDK reconnect, clear obsolete samples, reconnect only when necessary. Keep explicit access denial and invalid/failed assignment snapshots fail-closed. Separate local output cadence from actual decoded-frame cadence.

## Acceptance
- Short signaling/ICE recovery with unchanged authorized assignment: keep same SDK room, reader and media whenever still flowing; recover without a duplicate join or manual reload.
- Actual full disconnect: release old session, rejoin under bounded backoff using a new authorized snapshot. No concurrent joins; no retry storm.
- Assignment changed, muted, denied, invalid or unavailable: no stale previous source; output black/silence and do not override access checks.
- Two simultaneous sources remain isolated; independent output progress; no permanent frozen last frame.
- Reproduce capture 30/60 FPS and output 30/60 cadence. A nominal 60 FPS NDI sink must not be represented as 60 distinct source frames when input is 30.
- Compare web and Rust on same publisher, codec, resolution and interruptions 1/3/10/30s. Obtain actual Windows NDI receiver evidence, not only local sink counters. NVIDIA Broadcast hardware check requires real virtual device; no simulated driver assertion.

## Work
- [x] Write failing pure transport-policy tests for connected/reconnecting/disconnected and loss of validated assignment. Add bounded retry and stale-media tests.
- [x] Integrate recovery into apps/media-core-rust/src/livekit_receiver.rs, preserving permissions, explicit revocation handling and assignment/session fencing.
- [ ] Test with independent synthetic media paths on isolated LiveKit, including loss of signaling, failed HTTP, full reconnect, repeated outages and assignment change.
- [x] Inspect input/output FPS metrics and current camera constraints; diagnose capture-vs-encoder-vs-receiver using existing Node2 observations. Do not invent a 60 FPS source or alter device choices blindly.
- [ ] Run features and desktop unit suite, Windows build and isolated install/NDI/vMix receive check; compare exact output cadence and frame gaps against web.
- [ ] Commit source on separate branch; archive source ref, manifest, hashes, test report and rollback in owner registry. No Node2 changes.

## Implementation notes
- Regression: signaling reconnect can re-create a publication with the same SID but a new desired-subscription state; reconcile the current publication, not just the SID cache.
- The native reader watchdog now includes an expected camera whose reader is missing; one bounded room rejoin is allowed after local repair attempts.
- Linux fault and desktop regression tests are not substitutes for a Windows hardware A/B.
