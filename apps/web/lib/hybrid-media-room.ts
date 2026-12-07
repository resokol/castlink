import { Room, RoomEvent, Track, type RemoteParticipant } from "livekit-client";
import { HybridMediaPeer, type DirectMediaKind, type DirectMediaTracks, type DirectMediaStatus, type DirectMediaReason } from "./hybrid-media-peer";
import { HYBRID_MEDIA_TOPIC, encodeHybridSignal, hybridRole, parseHybridSignal, type HybridSignal } from "./hybrid-media-signalling";

type Session = {
  id: string;
  remote: RemoteParticipant;
  localSid: string;
  remoteSid: string;
  peer: HybridMediaPeer;
  tracks: DirectMediaTracks;
  incoming: string;
};
export type HybridRoomOptions = {
  configuration: RTCConfiguration;
  /** Must remain true only while the local primary lease / admitted guest is current. */
  authorized: () => boolean;
  onState: (identity: string, state: DirectMediaStatus, stream?: MediaStream, reason?: DirectMediaReason) => void;
  /** Mandatory caller policy: direct media must not bypass private talkback or room restrictions. */
  allowSource: (kind: DirectMediaKind, remote: RemoteParticipant) => boolean;
};
const sources = { video: Track.Source.Camera, audio: Track.Source.Microphone } as const;
const kinds = ["video", "audio"] as const;

/** Explicitly opt-in controller; does not alter existing subscriptions, publishing or UI. */
export function createHybridMediaRoom(room: Room, options: HybridRoomOptions) {
  const sessions = new Map<string, Session>();
  const seen = new Set<string>();
  let closed = false;
  const local = room.localParticipant;
  const allowed = (remote: RemoteParticipant, localSid = local.sid) => {
    const ourRole = hybridRole(local), theirRole = hybridRole(remote);
    return !closed && options.authorized() && room.state === "connected" && local.sid === localSid &&
      room.remoteParticipants.get(remote.identity) === remote && !!ourRole && !!theirRole && ourRole !== theirRole &&
      local.permissions?.canSubscribe === true && remote.permissions?.canSubscribe === true;
  };
  const outgoing = (remote: RemoteParticipant): DirectMediaTracks => {
    const tracks: DirectMediaTracks = {};
    for (const kind of kinds) {
      if (!options.allowSource(kind, remote) || local.permissions?.canPublish !== true ||
          (local.permissions.canPublishSources?.length && !local.permissions.canPublishSources.includes(Track.sourceToProto(sources[kind])))) continue;
      const publication = local.getTrackPublication(sources[kind]);
      const track = publication?.track?.mediaStreamTrack;
      if (track && !publication.isMuted && track.readyState === "live") tracks[kind] = track;
    }
    return tracks;
  };
  const expected = (remote: RemoteParticipant) => kinds.filter(kind => {
    const publication = remote.getTrackPublication(sources[kind]);
    return remote.permissions?.canPublish === true &&
      (!remote.permissions.canPublishSources?.length || remote.permissions.canPublishSources.includes(Track.sourceToProto(sources[kind]))) &&
      !!publication && !publication.isMuted;
  });
  const incomingSignature = (remote: RemoteParticipant) => JSON.stringify(expected(remote).map(kind=>[kind,remote.getTrackPublication(sources[kind])?.trackSid]));
  const send = (session: Session, kind: HybridSignal["kind"], sdp?: string) => {
    if (!allowed(session.remote, session.localSid) || session.remote.sid !== session.remoteSid) throw Error("Direct media authority changed");
    return local.publishData(encodeHybridSignal({version:1,session:session.id,senderSid:session.localSid,receiverSid:session.remoteSid,kind,...(sdp !== undefined ? {sdp} : {})}),
      {reliable:true,topic:HYBRID_MEDIA_TOPIC,destinationIdentities:[session.remote.identity]});
  };
  const finish = (session: Session, notify: boolean, reason?: DirectMediaReason) => {
    if (sessions.get(session.remote.identity) !== session) return;
    sessions.delete(session.remote.identity);
    // Tell the other endpoint before releasing the peer. A failed message is
    // harmless; its connection-state/decoder watchdog will return it to SFU.
    if (notify && allowed(session.remote, session.localSid)) {
      try { void send(session,"stop").catch(() => undefined); } catch { /* Already disconnected. */ }
    }
    session.peer.close();
    options.onState(session.remote.identity, "fallback", undefined, reason);
  };
  function open(remote: RemoteParticipant, id: string): Session {
    if (!allowed(remote) || sessions.has(remote.identity) || seen.has(id) || seen.size >= 4096) throw Error("Direct media session unavailable");
    const localSid = local.sid, remoteSid = remote.sid;
    const tracks = outgoing(remote), incoming = incomingSignature(remote);
    let session: Session;
    const peer = new HybridMediaPeer({
      configuration: options.configuration,
      expected: () => expected(remote),
      allowed: () => allowed(remote, localSid) && remote.sid === remoteSid && incomingSignature(remote) === incoming && kinds.every(kind => outgoing(remote)[kind] === tracks[kind]),
      onStatus: (state, reason) => {
        if (state === "preparing") return;
        if (sessions.get(remote.identity) !== session) return;
        if (state === "direct") options.onState(remote.identity, state, peer.stream);
        else if (state === "fallback") finish(session, true, reason);
      },
    });
    seen.add(id);
    session = {id, remote, localSid, remoteSid, peer, tracks, incoming};
    sessions.set(remote.identity, session);
    options.onState(remote.identity,"preparing");
    return session;
  }
  async function start(identity: string) {
    const remote = room.remoteParticipants.get(identity);
    if (!remote || hybridRole(local) !== "studio") throw Error("Only the primary studio can start direct media");
    const session = open(remote, crypto.randomUUID());
    try {
      const offer = await session.peer.offer(session.tracks);
      if (sessions.get(identity) === session) await send(session,"offer",offer.sdp);
    } catch { finish(session,true,"negotiation"); }
  }
  const stop = (identity: string) => {
    const session = sessions.get(identity);
    if (session) finish(session,true);
  };
  const receive = (payload: Uint8Array, sender?: RemoteParticipant, _kind?: unknown, topic?: string) => {
    if (!sender || !allowed(sender)) return;
    const message = parseHybridSignal(payload,sender,local,topic);
    if (!message) return;
    const current = sessions.get(sender.identity);
    if (message.kind === "offer") {
      if (current || seen.has(message.session)) return;
      let session: Session;
      try { session = open(sender,message.session); } catch { return; }
      void session.peer.answer({type:"offer",sdp:message.sdp},session.tracks).then(answer => {
        if (sessions.get(sender.identity) === session) return send(session,"answer",answer.sdp);
      }).catch(() => finish(session,true,"negotiation"));
    } else if (current?.id === message.session && current.remoteSid === sender.sid) {
      if (message.kind === "stop") finish(current,false);
      else void current.peer.accept({type:"answer",sdp:message.sdp}).catch(() => finish(current,true,"negotiation"));
    }
  };
  const invalidate = () => {
    for (const session of sessions.values()) {
      if (!allowed(session.remote,session.localSid) || session.remote.sid !== session.remoteSid || incomingSignature(session.remote) !== session.incoming || kinds.some(kind => outgoing(session.remote)[kind] !== session.tracks[kind])) finish(session,true,"permission");
    }
  };
  const disconnect = () => { for (const session of sessions.values()) finish(session,false,"ice"); };
  const changes = [RoomEvent.LocalTrackPublished,RoomEvent.LocalTrackUnpublished,RoomEvent.TrackMuted,RoomEvent.TrackUnmuted,
    RoomEvent.TrackPublished,RoomEvent.TrackUnpublished,RoomEvent.ParticipantPermissionsChanged,RoomEvent.ParticipantMetadataChanged,RoomEvent.ParticipantDisconnected,RoomEvent.ActiveDeviceChanged];
  for (const event of changes) room.on(event,invalidate);
  room.on(RoomEvent.DataReceived,receive).on(RoomEvent.Reconnecting,disconnect).on(RoomEvent.Disconnected,disconnect);
  return { start, stop, close() {
    if (closed) return;
    for (const session of sessions.values()) finish(session,true);
    closed = true;
    for (const event of changes) room.off(event,invalidate);
    room.off(RoomEvent.DataReceived,receive).off(RoomEvent.Reconnecting,disconnect).off(RoomEvent.Disconnected,disconnect);
  } };
}
