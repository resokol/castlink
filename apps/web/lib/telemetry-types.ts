export type StreamStat = {
  id: string; participant: string; name: string; direction: "in" | "out";
  kind: "audio" | "video"; source: string; codec: string | null;
  bitrateKbps: number | null; lossPct: number | null; lostPackets: number | null;
  jitterMs: number | null; rttMs: number | null; fps: number | null;
  width: number | null; height: number | null; bytes: number;
  freezes: number | null; protocol: string | null; candidateType: string | null;
  qualityLimitation: string | null;
  audio?: AudioReceiveDiagnostic;
  audioTrack?: AudioTrackDiagnostic;
  video?: VideoDiagnostic;
  trackSid?: string; peerReport?: RtcpPeerReport;
};

/** SFU-origin RTCP, observed by a browser through its existing RTCStatsReport. */
export type RtcpPeerReport = {
  kind: "remote-inbound-rtp" | "remote-outbound-rtp"; fresh: boolean; ageMs: number;
  fractionLost?: number; packetsSent?: number; bytesSent?: number;
  egressKbps?: number; egressIntervalMs?: number;
};

/** Cumulative RTC counters; seconds remain seconds as defined by getStats. */
export type VideoDiagnostic = {
  statsAt: number | null; trackSid: string | null;
  framesSent: number | null; framesEncoded: number | null;
  framesReceived: number | null; framesDecoded: number | null; framesDropped: number | null;
  keyFramesEncoded: number | null; keyFramesDecoded: number | null;
  freezeCount: number | null; totalFreezesDuration: number | null;
  totalEncodeTime: number | null; totalDecodeTime: number | null; totalPacketSendDelay: number | null;
  packetsSent: number | null; packetsReceived: number | null;
  nackCount: number | null; pliCount: number | null; firCount: number | null;
  jitterBufferDelay: number | null; jitterBufferEmittedCount: number | null;
  captureFrames: number | null; captureFps: number | null; availableOutgoingBitrate: number | null;
  publicationMuted: boolean | null; trackMuted: boolean | null;
  mediaTrackEnabled: boolean | null; mediaTrackMuted: boolean | null;
  mediaTrackReadyState: "live" | "ended" | null;
  requestedQuality?: "low" | "medium" | "high" | "adaptive";
  requestedShortSide?: number;
  receiverStreamState?: "active" | "paused";
};

export type AudioTrackDiagnostic = {
  publicationMuted: boolean | null; trackMuted: boolean | null;
  mediaTrackEnabled: boolean | null; mediaTrackMuted: boolean | null;
  mediaTrackReadyState: "live" | "ended" | null;
  sourceAudioLevel: number | null;
  capture?: {
    sampleRate: number | null; channelCount: number | null;
    noiseSuppression: boolean | null; echoCancellation: boolean | null;
    autoGainControl: boolean | null; voiceIsolation: boolean | null;
  };
};

export type AudioReceiveDiagnostic = {
  statsAt: number | null; intervalMs: number | null;
  receivedSamples: number | null; concealedSamples: number | null; concealmentEvents: number | null;
  receivedSamplesDelta: number | null; concealedSamplesDelta: number | null; concealmentEventsDelta: number | null;
  concealedPct: number | null; jitterBufferDelayMs: number | null; audioLevel: number | null;
  // Optional for older stored records and browsers without these counters.
  silentConcealedSamples?: number | null; silentConcealedSamplesDelta?: number | null;
  insertedSamplesForDeceleration?: number | null; insertedSamplesForDecelerationDelta?: number | null;
  removedSamplesForAcceleration?: number | null; removedSamplesForAccelerationDelta?: number | null;
};

export type AudioPlaybackDiagnostic = {
  enabled: boolean; subscribed?: boolean; trackState?: "live" | "ended" | null;
  paused?: boolean | null; muted?: boolean | null; readyState?: number | null;
  currentTime?: number | null; errorCode?: number | null; contextState?: string | null;
  recoveryAttempts?: number; lastRecoveryAt?: number | null; lastRecoveryReason?: string | null;
};

export type AudioHistorySummary = {
  samples: number; lossIntervals: number; concealmentIntervals: number;
  // Recovery totals are observed session counter maxima, not attempts limited to the time window.
  // Detailed page summaries are page-local and must not be added across pages.
  noSampleProgressIntervals: number; playbackWarnings: number; recoveryAttempts: number;
};

export type AudioHistoryResponse = {
  from: number; to: number; samples: TelemetrySample[]; nextCursor: string | null;
  limited: boolean; summary: AudioHistorySummary;
};

export type TelemetryRole = "guest" | "admin" | "moderator" | "studio" | "output" | "monitor";

export type RuntimeEventKind = "started" | "hidden" | "visible" | "offline" | "online" | "reconnecting" |
  "signal-reconnecting" | "reconnected" | "disconnected" | "error" | "rejection" | "pagehide" | "pageshow" | "loop-stall";

export type StudioSourceTrackDiagnostic = {
  present: boolean; readyState: "live" | "ended" | null;
  muted: boolean | null; enabled: boolean | null;
};
export type StudioMediaDiagnostic = {
  onAir: boolean; preview: boolean; source: "camera" | "black";
  audioContextState: "running" | "suspended" | "closed" | "interrupted" | "unknown";
  videoPublished: boolean; audioPublished: boolean;
  video: StudioSourceTrackDiagnostic; audio: StudioSourceTrackDiagnostic;
};

export type RuntimeDiagnostic = {
  visibility: "visible" | "hidden" | "prerender" | "unknown";
  browser: "chrome" | "edge" | "firefox" | "safari" | "other";
  environment: "browser" | "desktop";
  loopLagMs: number | null; maxLoopLagMs: number | null;
  longTasks: number | null; longTaskMaxMs: number | null;
  heapUsedBytes: number | null; heapLimitBytes: number | null;
  errors: number; rejections: number;
  events: { at: number; kind: RuntimeEventKind }[];
  media?: StudioMediaDiagnostic;
};

export type RuntimeHistoryResponse = {
  from: number; to: number; samples: TelemetrySample[]; nextCursor: string | null; limited: boolean;
};

export type VideoHistoryResponse = RuntimeHistoryResponse;

export type TelemetrySample = {
  at: number; room: string; identity: string; name: string; session: string;
  role: TelemetryRole;
  state: string; quality: string; reconnects: number; uptimeSec: number;
  streams: StreamStat[];
  clientAt?: number;
  audioPlayback?: AudioPlaybackDiagnostic;
  runtime?: RuntimeDiagnostic;
  browserHealth?: RuntimeDiagnostic;
  selectedTransport?: import("./transport-diagnostics").TransportHistoryRow[];
  disconnectReason?: string;
  videoDiagnosticsLimited?: boolean;
  peerReportsLimited?: boolean;
};

export type MetricPoint = {
  at: number; inbound: number | null; outbound: number | null;
  audioIn: number | null; videoIn: number | null; audioOut: number | null; videoOut: number | null;
  loss: number | null; jitter: number | null; rtt: number | null; connections: number;
};

export type ConnectionHistory = {
  session: string; identity: string; name: string; role: TelemetrySample["role"];
  firstSeen: number; lastSeen: number; latest: TelemetrySample;
};

export type ConnectionProblemPeriod = {
  firstAt: number; lastAt: number; from: number; to: number;
  lossPct: number; concealedPct: number; freezes: number; reconnect: boolean; poorQuality: boolean;
  videoLayerDrop?: boolean;
};

export type HistoryResponse = {
  problemPeriods?: { total: number; periods: ConnectionProblemPeriod[] };
  from: number; to: number; bucketMs: number; series: MetricPoint[];
  connections: ConnectionHistory[]; retainedFrom: number | null;
  audioSummary?: AudioHistorySummary;
  retention?: { days: number; maxBytes: number; availableFrom: number | null };
};

export function sumRates(streams: StreamStat[], direction: "in" | "out", kind?: "audio" | "video") {
  const values = streams.filter((s) => s.direction === direction && (!kind || s.kind === kind))
    .map((s) => s.bitrateKbps).filter((v): v is number => v !== null);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
}

export function mean(values: (number | null | undefined)[]) {
  const valid = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
}
