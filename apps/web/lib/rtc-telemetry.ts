"use client";
import { GUEST_MEDIA_RENEWAL_LEAD_MS } from "./guest-token-lifetime";
import { cacheSfuStats, type TransportHistoryRow } from "./transport-diagnostics";

import { retainSessionHttpBearer, sessionHttpBearer } from "./session-http-bearer";
import { refreshGuestResumeToken } from "./guest-resume";
import { startBrowserRuntimeDiagnostics } from "./browser-runtime-diagnostics";
import { publishRoomOutboundStats } from "./room-outbound-stats";
import { previewShortSide } from "./adaptive-preview-room";
import { readTrackStats } from "./media-stats";
import { observePeerReport, type RtcpReportMarker } from "./rtcp-peer-report";
import { videoDiagnostic, telemetryBody } from "./video-diagnostics";
import { telemetryContext } from "./telemetry-context";
import { Room, RoomEvent, Track, VideoQuality, DisconnectReason, type LocalAudioTrack } from "livekit-client";
import type { AudioPlaybackDiagnostic, StreamStat, TelemetrySample, StudioMediaDiagnostic } from "./telemetry-types";
import { audioReceiveDiagnostic, sanitizeAudioPlayback, sanitizeAudioTrack, type AudioCounters } from "./audio-diagnostics";

type Counter = { at: number; bytes: number; packets: number | null; lost: number | null; peer?: RtcpReportMarker };
const numberOrNull = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;
const millis = (value: unknown) => { const n = numberOrNull(value); return n === null ? null : n * 1000; };
const tokenExpiresAt = (value: string) => telemetryContext(value, "").expiresAt;
// A manual retry reuses the Room and original React token, including after renewal.
const renewedRoomTokens = new WeakMap<Room, { source: string; token: string }>();
/** Reuse only a server renewal accepted for this Room and exact source token. */
export function roomTelemetryToken(room: Room, source: string) {
  const renewed = renewedRoomTokens.get(room);
  const bearer = sessionHttpBearer(source);
  return bearer !== source ? bearer : renewed?.source === source ? renewed.token : source;
}

/** Accept a scoped renewal only while its request's predecessor is still current. */
export function acceptRoomTelemetryToken(room: Room, source: string, next: string, expected: string): boolean {
  if (roomTelemetryToken(room, source) !== expected) return false;
  const owner = retainSessionHttpBearer(source);
  try {
    // Rehydrate the accepted cache when a deliberate rejoin released the last HTTP owner.
    if (sessionHttpBearer(source) !== expected && !owner.update(expected, source)) return false;
    if (!owner.update(next, expected)) return false;
    renewedRoomTokens.set(room, { source, token: next });
    const scope = telemetryContext(source, room.name);
    if (scope.tokenRole === "guest") refreshGuestResumeToken(scope.studioId, scope.roomName, room.localParticipant.identity, expected, next);
    return true;
  } finally { owner.release(); }
}

export function rateDelta(previous: Counter | undefined, next: Counter) {
  if (!previous || next.at <= previous.at || next.bytes < previous.bytes) return { bitrateKbps: null, lossPct: null };
  const bitrateKbps = (next.bytes - previous.bytes) * 8 / (next.at - previous.at);
  if (next.packets === null || previous.packets === null || next.lost === null || previous.lost === null ||
      next.packets < previous.packets || next.lost < previous.lost) return { bitrateKbps, lossPct: null };
  const lost = next.lost - previous.lost;
  const packets = next.packets - previous.packets;
  return { bitrateKbps, lossPct: packets + lost > 0 ? Math.min(100, lost / (packets + lost) * 100) : null };
}

export function startRoomTelemetry(room: Room, roomName: string, initialToken: string, studioControl?: { clientId: string; epoch: number; role: "studio-panel" | "studio-moderator" }, viewAccess = "", playbackDiagnostic?: () => AudioPlaybackDiagnostic | undefined, mediaDiagnostic?: () => StudioMediaDiagnostic | undefined, transportDiagnostic?: () => TransportHistoryRow[]) {
  const scope = telemetryContext(initialToken, roomName);
  const httpBearer = retainSessionHttpBearer(initialToken);
  const renewed = roomTelemetryToken(room, initialToken);
  if (renewed !== initialToken) httpBearer.update(renewed, initialToken);
  const session = crypto.randomUUID();
  const runtime = studioControl?.role === "studio-panel" ? startBrowserRuntimeDiagnostics(session, mediaDiagnostic) : undefined;
  const started = Date.now();
  const previous = new Map<string, Counter>();
  const previousAudio = new Map<string, AudioCounters>();
  let token = sessionHttpBearer(initialToken), tokenAt = Date.now(), reconnects = 0, recovering = false, stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const identity = room.localParticipant.identity;
  const role: TelemetrySample["role"] = identity.startsWith("studio-panel-") ? "studio" :
    identity.startsWith("output-") ? "output" : identity.startsWith("monitor-") ? "monitor" : "guest";
  const health = role === "guest" && identity.startsWith("guest-") || role === "output" ? startBrowserRuntimeDiagnostics(session, undefined, false) : undefined;
  let disconnectReason: string | undefined;
  const beginRecovery = () => { if (!recovering) { reconnects++; for (const counter of previous.values()) delete counter.peer; } recovering = true; };
  const onReconnect = () => { beginRecovery(); runtime?.event("reconnecting"); health?.event("reconnecting"); };
  const onSignalReconnect = () => { beginRecovery(); runtime?.event("signal-reconnecting"); health?.event("signal-reconnecting"); };
  const onReconnected = () => { recovering = false; disconnectReason = undefined; runtime?.event("reconnected"); health?.event("reconnected"); };
  const onDisconnected = (reason?: DisconnectReason) => { recovering = false; disconnectReason = reason === undefined ? "UNKNOWN_REASON" : DisconnectReason[reason]; runtime?.event("disconnected"); health?.event("disconnected"); if (!stopped) void send({ ...base(), state: "disconnected", streams: [] }, true).catch(() => undefined); };
  room.on(RoomEvent.Reconnecting, onReconnect);
  room.on(RoomEvent.SignalReconnecting, onSignalReconnect);
  room.on(RoomEvent.Reconnected, onReconnected);
  room.on(RoomEvent.Disconnected, onDisconnected);

  const playback = () => { try { return sanitizeAudioPlayback(playbackDiagnostic?.()); } catch { return undefined; } };
  const base = (): Omit<TelemetrySample, "streams"> => ({
    at: Date.now(), room: scope.mediaRoom, identity, name: room.localParticipant.name || identity,
    session, role, state: room.state, quality: room.localParticipant.connectionQuality,
    reconnects, uptimeSec: Math.round((Date.now() - started) / 1000),
    audioPlayback: playback(),
    runtime: runtime?.snapshot(), browserHealth: health?.snapshot(), disconnectReason,
  });
  const send = (sample: TelemetrySample, keepalive = false) => fetch("/api/stats", {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: telemetryBody(sample), keepalive, signal: AbortSignal.timeout(5000),
  });

  const collect = async () => {
    const cycleStarted = Date.now();
    try {
      token = roomTelemetryToken(room, initialToken);
      const expiresAt = tokenExpiresAt(token);
      if (expiresAt !== null ? expiresAt - Date.now() < (scope.tokenRole === "guest" ? GUEST_MEDIA_RENEWAL_LEAD_MS : 120_000) : Date.now() - tokenAt > 50 * 60_000) {
        const tokenUrl = studioControl
          ? `/api/token?room=${encodeURIComponent(scope.roomName)}&role=${studioControl.role}&clientId=${encodeURIComponent(studioControl.clientId)}${studioControl.role === "studio-panel" ? `&epoch=${encodeURIComponent(String(studioControl.epoch))}` : ""}`
          : `/api/token?room=${encodeURIComponent(scope.roomName)}&identity=${encodeURIComponent(identity)}&role=${role === "studio" ? "studio-panel" : role}`;
        const scopedTokenUrl = `${tokenUrl}&studioId=${encodeURIComponent(scope.studioId)}${scope.moderatorPanel ? "&panelMode=moderator" : ""}`;
        const renewalSource = token;
        const response = await fetch(scopedTokenUrl, { signal: AbortSignal.timeout(5000), headers: {
          authorization: `Bearer ${token}`,
          ...(viewAccess ? { "x-castlink-view-access": viewAccess } : {}),
        }, cache: "no-store" });
        if (response.ok && !stopped) {
          const next = (await response.json()).token;
          if (!stopped && typeof next === "string" && acceptRoomTelemetryToken(room, initialToken, next, renewalSource)) {
            token = next; tokenAt = Date.now();
          } else token = roomTelemetryToken(room, initialToken);
        }
      }
      const streams: StreamStat[] = [];
      const seen = new Set<string>();
      const statsDeadline = Date.now() + 1000;
      const publications = [room.localParticipant, ...room.remoteParticipants.values()].flatMap(participant =>
        [...participant.trackPublications.values()].map(publication => ({ participant, publication })))
        .sort((a, b) => Number(b.publication.kind === Track.Kind.Audio) - Number(a.publication.kind === Track.Kind.Audio));
      for (const { participant, publication } of publications) {
        if (stopped || Date.now() >= statsDeadline) break;
        const direction = participant.isLocal ? "out" : "in";
        if (!publication.track || (publication.kind !== Track.Kind.Audio && publication.kind !== Track.Kind.Video)) continue;
        const track = publication.track;
        const participantSid = participant.sid;
        let report: RTCStatsReport | undefined;
        try { report = await readTrackStats(track, "getRTCStatsReport", Math.min(600, Math.max(1, statsDeadline - Date.now()))); } catch { continue; }
        if (stopped) return;
        if (publication.track !== track) continue;
        if (!report) continue;
        if (direction === "out" && participant.sid === participantSid &&
            room.localParticipant.getTrackPublication?.(publication.source) === publication) {
          publishRoomOutboundStats(room, { publication: publication as any, track, report, sid: participantSid, at: Date.now() });
        }
        const stats: Record<string, any>[] = [];
        report.forEach((stat) => stats.push(stat));
        const transport = stats.find((s) => s.type === "transport" && s.selectedCandidatePairId);
        const pair = (transport && report.get(transport.selectedCandidatePairId)) || stats.find((s) => s.type === "candidate-pair" && s.state === "succeeded" && (s.nominated || s.selected));
        const candidate = pair ? report.get(pair.localCandidateId) : undefined;
        const quality = direction === "in" && "videoQuality" in publication ? publication.videoQuality : undefined;
        const adaptive = direction === "in" && "isAdaptiveStream" in track && track.isAdaptiveStream === true;
        const requestedQuality = adaptive ? "adaptive" : quality === undefined ? undefined : quality === VideoQuality.HIGH ? "high" :
          quality === VideoQuality.MEDIUM ? "medium" : quality === VideoQuality.LOW ? "low" : undefined;
        const streamState = direction === "in" ? track.streamState : undefined;
        let mediaTrack: MediaStreamTrack | undefined, capture: MediaTrackSettings | undefined;
        try { mediaTrack = track.mediaStreamTrack; } catch { /* Keep RTP stats if capture became unavailable. */ }
        if (publication.kind === Track.Kind.Audio) {
          if (direction === "out") {
            // The exposed track may be processor output; only source settings describe capture DSP.
            try { capture = (track as LocalAudioTrack).getSourceTrackSettings(); } catch { /* Unsupported settings stay unknown. */ }
          }
        }
        for (const stat of stats) {
          if (stat.type !== (direction === "in" ? "inbound-rtp" : "outbound-rtp") || stat.isRemote) continue;
          const id = `${direction}:${stat.id}`;
          // Participant + publication avoids mixing counters between track replacements.
          const counterKey = `${participant.identity}:${publication.trackSid}:${id}`;
          if (seen.has(counterKey)) continue;
          seen.add(counterKey);
          const peerKind = direction === "out" ? "remote-inbound-rtp" : "remote-outbound-rtp";
          const linked = stat.remoteId ? report.get(stat.remoteId) : stats.find(s => s.type === peerKind && s.localId === stat.id);
          const observation = observePeerReport(direction, stat, linked, previous.get(counterKey)?.peer);
          const remote = direction === "out" && observation ? linked : undefined;
          const packets = numberOrNull(direction === "in" ? stat.packetsReceived : stat.packetsSent);
          const lost = numberOrNull(direction === "in" ? stat.packetsLost : remote?.packetsLost);
          const next = { at: stat.timestamp, bytes: Number((direction === "in" ? stat.bytesReceived : stat.bytesSent) || 0), packets, lost, peer: observation?.marker };
          const delta = rateDelta(previous.get(counterKey), next);
          if (direction === "out") delta.lossPct = observation?.lossPct ?? null;
          previous.set(counterKey, next);
          let audio;
          if (direction === "in" && publication.kind === Track.Kind.Audio) {
            const diagnostic = audioReceiveDiagnostic(stat, previousAudio.get(counterKey));
            previousAudio.set(counterKey, diagnostic.counters);
            audio = diagnostic.diagnostic;
          }
          const mediaSource = direction === "out" && stat.mediaSourceId ? report.get(stat.mediaSourceId) : undefined;
          const audioTrack = publication.kind === Track.Kind.Audio ? sanitizeAudioTrack({
            publicationMuted: publication.isMuted, trackMuted: track.isMuted,
            mediaTrackEnabled: mediaTrack?.enabled, mediaTrackMuted: mediaTrack?.muted, mediaTrackReadyState: mediaTrack?.readyState,
            capture, sourceAudioLevel: mediaSource?.type === "media-source" && mediaSource.kind === "audio" ? mediaSource.audioLevel : null,
          }, direction === "out") : undefined;
          streams.push({ id, participant: participant.identity, name: participant.name || participant.identity,
            ...(publication.trackSid ? { trackSid: publication.trackSid } : {}),
            ...(observation ? { peerReport: observation.report } : {}),
            direction, kind: publication.kind === Track.Kind.Video ? "video" : "audio", source: publication.source,
            codec: report.get(stat.codecId)?.mimeType ?? null, ...delta, lostPackets: lost,
            jitterMs: millis(direction === "in" ? stat.jitter : remote?.jitter),
            rttMs: millis(remote?.roundTripTime ?? pair?.currentRoundTripTime),
            fps: numberOrNull(stat.framesPerSecond), width: numberOrNull(stat.frameWidth), height: numberOrNull(stat.frameHeight),
            bytes: next.bytes, freezes: numberOrNull(stat.freezeCount), protocol: candidate?.protocol ?? null,
            candidateType: candidate?.candidateType ?? null, qualityLimitation: stat.qualityLimitationReason ?? null,
            ...(audio ? { audio } : {}),
            ...(audioTrack ? { audioTrack } : {}),
            ...(publication.kind === Track.Kind.Video ? { video: videoDiagnostic(stat, mediaSource, pair, {
              trackSid: publication.trackSid, publicationMuted: publication.isMuted, trackMuted: track.isMuted,
              mediaTrackEnabled: mediaTrack?.enabled, mediaTrackMuted: mediaTrack?.muted,
              mediaTrackReadyState: mediaTrack?.readyState,
              requestedQuality,
              requestedShortSide: adaptive && "videoQuality" in publication ? previewShortSide(publication) : undefined,
              receiverStreamState: streamState === "active" || streamState === "paused" ? streamState : undefined,
            }) } : {}),
          });
        }
      }
      for (const key of previous.keys()) if (!seen.has(key)) previous.delete(key);
      for (const key of previousAudio.keys()) if (!seen.has(key)) previousAudio.delete(key);
      if (!stopped) { cacheSfuStats(room,streams); let selectedTransport: TransportHistoryRow[] | undefined; try { selectedTransport = transportDiagnostic?.(); } catch {} await send({ ...base(), streams, selectedTransport }); }
    } catch { /* A telemetry failure must never interrupt the call. */ }
    finally { if (!stopped) timer = setTimeout(collect, Math.max(0, 2000 - (Date.now() - cycleStarted))); }
  };
  void collect();
  return () => {
    stopped = true;
    httpBearer.release();
    runtime?.stop(); health?.stop();
    if (timer) clearTimeout(timer);
    room.off(RoomEvent.Reconnecting, onReconnect);
    room.off(RoomEvent.SignalReconnecting, onSignalReconnect);
    room.off(RoomEvent.Reconnected, onReconnected);
    room.off(RoomEvent.Disconnected, onDisconnected);
    void send({ ...base(), state: "disconnected", streams: [] }, true).catch(() => undefined);
  };
}
