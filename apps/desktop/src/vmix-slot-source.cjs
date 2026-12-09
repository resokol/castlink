'use strict';

const { randomUUID } = require('node:crypto');
const { selectSlotPublications } = require('./vmix-slot-tracks.cjs');
const { selectDirectPublications, createDirectSnapshotReader } = require('./vmix-direct-source.cjs');

function createSlotSource({ sdk, link, frames, onState, onAssignment = () => {}, requestSnapshot, fetcher = fetch, now = () => performance.now(), cameraStallMs = 8000 }) {
  const abort = new AbortController();
  const directReader = link.direct && createDirectSnapshotReader(link, fetcher, abort.signal);
  const url = link.apiUrl && new URL(link.apiUrl);
  url?.searchParams.set('client', randomUUID());
  const subscribed = new Set();
  const readers = new Map();
  let videoRecovery = new WeakMap();
  const kinds = ['video', 'audio'];
  const sources = {
    camera: sdk.TrackSource.SOURCE_CAMERA, microphone: sdk.TrackSource.SOURCE_MICROPHONE,
    screen: sdk.TrackSource.SOURCE_SCREENSHARE, screenAudio: sdk.TrackSource.SOURCE_SCREENSHARE_AUDIO,
  };
  let source, snapshot, revision = -1, roomName, pending, state, assignment, rotation = 0, revoked = false, reconnecting = false;
  let expectsVideo = false;

  function publishState(next) {
    if (state !== next) { state = next; onState(next); }
  }
  function publishAssignment(next) {
    if (assignment !== next) { assignment = next; onAssignment(next); }
  }

  async function fetchSnapshot() {
    const reply = await fetcher(url.href, { headers: { 'x-castlink-slot-access': link.access }, redirect: 'error',
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(6000)]) });
    if (reply.status === 403 || reply.status === 410) {
      revoked = true;
      throw new Error('VMIX_SLOT_REVOKED');
    }
    if (!reply.ok) throw new Error('VMIX_SLOT_UNAVAILABLE');
    return reply.json();
  }

  function detach(kind) {
    const binding = readers.get(kind);
    readers.delete(kind);
    if (kind === 'video') frames.clearVideo(); else frames.clearAudio();
    void binding?.reader.cancel().catch(() => {});
  }

  function reconcile() {
    const available = source?.isConnected && !reconnecting && !abort.signal.aborted;
    const tracks = available ? (link.direct ? selectDirectPublications(link, snapshot, source.remoteParticipants, sources) : selectSlotPublications(snapshot, source.remoteParticipants, sources, link.studioId)) : {};
    expectsVideo = Boolean(tracks.video && !tracks.video.muted);
    const participant = available && snapshot && source.remoteParticipants.get(link.direct ? link.identity : snapshot.target?.identity);
    publishAssignment(participant && (link.direct || participant.sid === snapshot?.target?.participantSid) ? participant.name || null : null);
    rotation = 0;
    if (tracks.video && link.source === 'camera') {
      try {
        const angle = JSON.parse(participant.metadata ?? '{}').videoRotation;
        if ([90, 180, 270].includes(angle)) rotation = angle;
      } catch { /* The sender may have no custom rotation metadata. */ }
    }
    const desired = new Set(Object.values(tracks));
    for (const old of subscribed) {
      if (desired.has(old)) continue;
      subscribed.delete(old);
      if (source?.isConnected) old.setSubscribed(false);
    }
    for (const publication of desired) {
      if (subscribed.has(publication)) continue;
      subscribed.add(publication);
      publication.setSubscribed(true);
    }
    for (const kind of kinds) {
      const track = tracks[kind]?.muted ? undefined : tracks[kind]?.track;
      const previous = readers.get(kind);
      if (previous?.track === track) {
        // A camera can retain the same publication/track after a native reader
        // stops delivering decoded frames. Recreate only that local reader.
        // Screen shares may intentionally emit no new frames in a static scene.
        if (kind !== 'video' || link.source !== 'camera' || !track || now() - previous.lastFrameAt < cameraStallMs) continue;
        publishState('connecting');
        previous.received = false;
        frames.clearVideo();
        const attempts = videoRecovery.get(track) || 0;
        // A sustained upstream outage must not recreate a native stream every
        // eight seconds indefinitely. Leave the last reader alive to recover.
        if (attempts >= 2) continue;
        videoRecovery.set(track, attempts + 1);
      }
      detach(kind);
      if (!track) continue;
      const stream = kind === 'video' ? new sdk.VideoStream(track) : new sdk.AudioStream(track, { sampleRate: 48_000, numChannels: 2 });
      const binding = { track, reader: stream.getReader(), lastFrameAt: now(), received: false };
      readers.set(kind, binding);
      void (async () => {
        try {
          while (readers.get(kind) === binding && !abort.signal.aborted) {
            const { value, done } = await binding.reader.read();
            if (done || readers.get(kind) !== binding || abort.signal.aborted) break;
            binding.lastFrameAt = now(); binding.received = true;
            if (kind === "video") videoRecovery.delete(track);
            if (kind === 'video') {
              const frame = value.frame.type === sdk.VideoBufferType.I420 ? value.frame : value.frame.convert(sdk.VideoBufferType.I420);
              const encodedAngle = [0, 90, 180, 270][value.rotation] || 0;
              frames.video(frame, (encodedAngle + rotation) % 360);
            } else frames.audio(value.data);
            // Audio does not prove that the expected video is decoding.
            if (kind === 'video' || !expectsVideo || readers.get('video')?.received) publishState('source');
          }
        } catch { /* The SDK can end a reader during a track replacement. */ }
        finally { if (readers.get(kind) === binding) detach(kind); }
      })();
    }
    if (expectsVideo && !readers.get('video')?.received) publishState('connecting');
    else if (!readers.size) publishState(link.direct ? (participant ? 'connecting' : 'waiting') : (snapshot?.phase === 'assigned' ? 'connecting' : 'waiting'));
  }

  const clear = () => {
    expectsVideo = false;
    videoRecovery = new WeakMap();
    for (const kind of kinds) detach(kind);
    subscribed.clear();
  };
  function createRoom() {
    const room = new sdk.Room();
    function register(name, apply) {
      if (sdk.RoomEvent[name]) room.on(sdk.RoomEvent[name], () => { if (room === source && !abort.signal.aborted) apply(); });
    }
    for (const name of ['TrackPublished', 'TrackUnpublished', 'TrackSubscribed', 'TrackUnsubscribed', 'TrackMuted', 'TrackUnmuted',
      'ParticipantConnected', 'ParticipantDisconnected', 'ParticipantMetadataChanged', 'ParticipantNameChanged']) register(name, reconcile);
    register('Reconnected', () => { reconnecting = false; reconcile(); });
    const disconnected = () => {
      reconnecting = true;
      clear();
      publishAssignment(null);
      publishState('connecting');
    };
    register('Reconnecting', disconnected);
    register('Disconnected', disconnected);
    return room;
  }

  async function refreshOnce() {
    if (abort.signal.aborted || revoked) return;
    try {
      const { snapshot: next, token, room } = await (requestSnapshot || directReader || fetchSnapshot)();
      if (abort.signal.aborted) return;
      if (typeof token !== 'string' || !room || !Number.isSafeInteger(next?.revision) || next.source !== link.source) throw new Error('VMIX_SLOT_RESPONSE');
      if (roomName !== room) {
        snapshot = undefined;
        revision = -1;
        clear();
        const previous = source;
        source = undefined;
        if (previous) await previous.disconnect().catch(() => {});
        roomName = room;
      }
      if (next.revision < revision) return;
      revision = next.revision;
      snapshot = next;
      if (!source?.isConnected && !abort.signal.aborted) {
        source = createRoom();
        reconnecting = false;
        await source.connect(link.livekitUrl, token, { autoSubscribe: false, dynacast: false });
      }
      reconcile();
    } catch (error) {
      if (error?.revoked) revoked = true;
      snapshot = undefined;
      if (!abort.signal.aborted) {
        // The invalidated snapshot has already removed authorization to play.
        // A native SDK can retain an unsubscribed receiver under the same SID;
        // discard only this output's room before the next authorized join.
        const previous = source;
        source = undefined;
        clear();
        publishAssignment(null);
        if (previous) await previous.disconnect().catch(() => {});
        publishState(revoked ? 'revoked' : 'unavailable');
      }
    }
  }

  return {
    refresh() {
      if (!pending) pending = refreshOnce().finally(() => { pending = undefined; });
      return pending;
    },
    async stop() {
      abort.abort();
      snapshot = undefined;
      clear();
      await pending;
      await source?.disconnect();
    },
  };
}

module.exports = { createSlotSource };
