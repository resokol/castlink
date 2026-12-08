import { hybridVideoEncoding } from "./hybrid-video-profile";
/**
 * Experimental direct-media transport primitive. Not a signalling service.
 * Callers must bind messages to an authenticated room/peer/session and enforce
 * publication and subscription permissions before supplying tracks.
 * Owns only its RTCPeerConnection, never the shared capture or the SFU.
 */
export type DirectMediaKind = "audio" | "video";
export type DirectMediaTracks = Partial<Record<DirectMediaKind, MediaStreamTrack>>;
export type DirectMediaStatus = "preparing" | "direct" | "fallback" | "closed";
export type DirectMediaReason = "timeout" | "gather-timeout" | "answer-timeout" | "connect-timeout" | "media-timeout" | "signal-auth" | "signal-http" | "signal-mode" | "ice" | "relay" | "stalled" | "negotiation" | "permission" | "playback";
export type DirectFailureDetail={connection:string;ice:string;gathering:string;phase:string;wasDirect:boolean;elapsedMs:number;local:string|null;remote:string|null};
export type DirectMediaOptions = {
  configuration: RTCConfiguration;
  /** Expected active incoming kinds; intentional off is not a failure. */
  expected: () => readonly DirectMediaKind[];
  allowed: () => boolean;
  onStatus: (status: DirectMediaStatus, reason?: DirectMediaReason) => void;
  createPeer?: (configuration: RTCConfiguration) => RTCPeerConnection;
  timeoutMs?: number;
  sampleMs?: number;
  stallSamples?: number;
  videoMaxBitrate?: number;
  videoPreview?: boolean;
  /** Omit to retain the complete-SDP negotiation used by older callers. */
  onStats?: (report:RTCStatsReport)=>void;
  onIceCandidate?: (candidate: RTCIceCandidateInit) => void;
};
const kinds: readonly DirectMediaKind[] = ["video", "audio"];
type Sample = { direct: boolean; relay: boolean; counts: Partial<Record<DirectMediaKind, number>> };

/** Require a nominated transport and actual decoder progress, not merely ICE connected. */
export function readDirectMediaSample(report: RTCStatsReport): Sample {
  let direct = false, relay = false;
  const counts: Sample["counts"] = {};
  report.forEach(stat => {
    if (stat.type === "transport" && stat.selectedCandidatePairId) {
      const pair = report.get(stat.selectedCandidatePairId);
      if (pair?.state !== "succeeded") return;
      const local = report.get(pair.localCandidateId), remote = report.get(pair.remoteCandidateId);
      if (!local?.candidateType || !remote?.candidateType) return;
      if (local.candidateType === "relay" || remote.candidateType === "relay") relay = true;
      else direct = true;
    }
    if (stat.type === "inbound-rtp" && !stat.isRemote) {
      const kind: unknown = stat.kind || stat.mediaType;
      const count = kind === "video" ? stat.framesDecoded : kind === "audio" ? stat.totalSamplesReceived : undefined;
      if ((kind === "video" || kind === "audio") && typeof count === "number" && Number.isFinite(count) && count >= 0) {
        counts[kind] = (counts[kind] || 0) + count;
      }
    }
  });
  return { direct: direct && !relay, relay, counts };
}

export class HybridMediaPeer {
  readonly connection: RTCPeerConnection;
  readonly stream = new MediaStream();
  private status: DirectMediaStatus = "preparing";
  private createdAt=Date.now();
  private pairTypes:{local:string|null;remote:string|null}={local:null,remote:null};
  failureDetail?:DirectFailureDetail;
  describeFailure():DirectFailureDetail{
    return {connection:this.connection.connectionState,ice:this.connection.iceConnectionState,gathering:this.connection.iceGatheringState,phase:this.phase,wasDirect:this.status==="direct",elapsedMs:Date.now()-this.createdAt,...this.pairTypes};
  }
  private senders = new Map<DirectMediaKind, RTCRtpSender>();
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private sampleTimer: ReturnType<typeof setTimeout> | undefined;
  private previous: Sample["counts"] = {};
  private previousExpected = "";
  private stalled = 0;
  private statsErrors=0;
  private readySamples = 0;
  private phase: "negotiation" | "gather" | "answer" | "connect" | "media" = "negotiation";
  private queue: Promise<unknown> = Promise.resolve();
  private pendingIce = new Set<() => void>();
  private options: DirectMediaOptions;
  constructor(options: DirectMediaOptions) {
    this.options = options;
    this.connection = (options.createPeer || (cfg => new RTCPeerConnection(cfg)))(options.configuration);
    this.connection.addEventListener("icecandidate", event => {
      if (!this.terminal() && event.candidate?.candidate) options.onIceCandidate?.(event.candidate.toJSON());
    });
    this.connection.addEventListener("track", event => {
      if (this.terminal()) return;
      const kind = event.track.kind;
      if (kind !== "video" && kind !== "audio") return;
      for (const track of this.stream.getTracks()) if (track.kind === kind && track !== event.track) this.stream.removeTrack(track);
      if (!this.stream.getTracks().includes(event.track)) this.stream.addTrack(event.track);
    });
    this.connection.addEventListener("connectionstatechange", () => {
      if (this.terminal()) return;
      if (this.connection.connectionState === "failed" || this.connection.connectionState === "closed") this.fail("ice");
    });
    this.deadline = setTimeout(() => {
      const reason = this.phase === "gather" ? "gather-timeout" : this.phase === "answer" ? "answer-timeout" : this.phase === "connect" ? "connect-timeout" : this.phase === "media" ? "media-timeout" : "timeout";
      this.fail(reason);
    }, options.timeoutMs ?? 25000);
    this.schedule();
    options.onStatus("preparing");
  }

  private terminal() { return this.status === "closed" || this.status === "fallback"; }
  private assertActive() {
    if (this.terminal()) throw Error("Direct media session ended");
    if (!this.options.allowed()) { this.fail("permission"); throw Error("Direct media permission revoked"); }
  }
  private exclusive<T>(op: () => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      this.assertActive();
      try { const result = await op(); this.assertActive(); return result; }
      catch (error) { if (!this.terminal()) this.fail("negotiation"); throw error; }
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
  private encoding(track:MediaStreamTrack):RTCRtpEncodingParameters|undefined{
    return this.options.videoMaxBitrate?hybridVideoEncoding(this.options.videoMaxBitrate,!!this.options.videoPreview,track.getSettings?.()):undefined;
  }
  /** No capture is opened here. A muted/unpublished/forbidden source must be supplied as undefined. */
  private async replace(tracks: DirectMediaTracks) {
    for (const kind of kinds) {
      const track = tracks[kind];
      if (track && (track.kind !== kind || track.readyState !== "live")) throw Error("Invalid direct media source");
      const sender = this.senders.get(kind);
      if (!sender) throw Error("Direct media not negotiated");
      this.assertActive();
      if (sender.track !== (track || null)) await sender.replaceTrack(track || null);
      if(kind==="video"&&track&&this.options.videoMaxBitrate){
        const parameters=sender.getParameters();
        if(parameters.encodings.length){
          const desired=this.encoding(track);
          for(const encoding of parameters.encodings)Object.assign(encoding,desired);
          parameters.degradationPreference="maintain-resolution";
          await sender.setParameters(parameters);
        }
      }
    }
  }
  updateTracks(tracks: DirectMediaTracks) { return this.exclusive(() => this.replace(tracks)); }
  /** Start with SFU still receiving. Only use the direct stream after onStatus('direct'). */
  offer(tracks: DirectMediaTracks): Promise<RTCSessionDescriptionInit> {
    return this.exclusive(async () => {
      if (this.senders.size) throw Error("Duplicate offer");
      for (const kind of kinds) {
        const encoding=kind==="video"&&tracks.video&&this.options.videoPreview?this.encoding(tracks.video):undefined;
        this.senders.set(kind,this.connection.addTransceiver(kind,{direction:"sendrecv",...(encoding?{sendEncodings:[encoding]}:{})}).sender);
      }
      await this.replace(tracks);
      await this.connection.setLocalDescription(await this.connection.createOffer());
      const description = this.options.onIceCandidate ? this.localDescription() : await this.gathered();
      this.phase = "answer";
      return description;
    });
  }
  answer(offer: RTCSessionDescriptionInit, tracks: DirectMediaTracks): Promise<RTCSessionDescriptionInit> {
    return this.exclusive(async () => {
      if (this.senders.size || offer.type !== "offer") throw Error("Invalid direct offer");
      await this.connection.setRemoteDescription(offer);
      const transceivers = this.connection.getTransceivers();
      if (transceivers.length !== 2 || !kinds.every(kind => transceivers.filter(t => t.receiver.track.kind === kind).length === 1)) throw Error("Unexpected direct media layout");
      for (const transceiver of transceivers) {
        const kind = transceiver.receiver.track.kind as DirectMediaKind;
        transceiver.direction = "sendrecv";
        this.senders.set(kind, transceiver.sender);
      }
      await this.replace(tracks);
      await this.connection.setLocalDescription(await this.connection.createAnswer());
      const description = this.options.onIceCandidate ? this.localDescription() : await this.gathered();
      this.phase = "connect";
      return description;
    });
  }
  accept(answer: RTCSessionDescriptionInit): Promise<void> {
    return this.exclusive(async () => {
      if (answer.type !== "answer" || this.connection.signalingState !== "have-local-offer") throw Error("Invalid direct answer");
      this.phase = "connect";
      await this.connection.setRemoteDescription(answer);
    });
  }
  addRemoteCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    return this.exclusive(async () => { await this.connection.addIceCandidate(candidate); });
  }
  private localDescription(): RTCSessionDescriptionInit {
    const description = this.connection.localDescription;
    if (!description?.sdp) throw Error("No local SDP");
    return { type: description.type, sdp: description.sdp };
  }
  /** One bounded complete SDP per side. No separate trickle ICE queue or stale candidate reuse. */
  private async gathered(): Promise<RTCSessionDescriptionInit> {
    const peer = this.connection;
    this.phase = "gather";
    this.assertActive();
    if (peer.iceGatheringState !== "complete") await new Promise<void>((resolve, reject) => {
      const cleanup = () => { peer.removeEventListener("icegatheringstatechange", update); this.pendingIce.delete(cancel); };
      const cancel = () => { cleanup(); reject(Error("Direct ICE ended")); };
      const update = () => { if (peer.iceGatheringState === "complete") { cleanup(); resolve(); } };
      this.pendingIce.add(cancel);
      peer.addEventListener("icegatheringstatechange", update); update();
    });
    this.assertActive();
    const description = peer.localDescription;
    if (!description?.sdp) throw Error("No local SDP");
    return { type: description.type, sdp: description.sdp };
  }
  private schedule() {
    if (!this.terminal()) this.sampleTimer = setTimeout(() => void this.sample(), this.options.sampleMs ?? 1000);
  }
  private async sample() {
    if (this.terminal()) return;
    try {
      if (!this.options.allowed()) { this.fail("permission"); return; }
      const report=await this.connection.getStats();
      if (this.terminal()) return;
      this.statsErrors=0;
      const sample = readDirectMediaSample(report);
      report.forEach(s=>{
        if(s.type!=="transport"||!s.selectedCandidatePairId)return;
        const pair=report.get(s.selectedCandidatePairId);
        this.pairTypes={local:report.get(pair?.localCandidateId)?.candidateType??null,remote:report.get(pair?.remoteCandidateId)?.candidateType??null};
      });
      try{this.options.onStats?.(report);}catch{/* Diagnostics must not affect transport. */}
      if (sample.relay) { this.fail("relay"); return; }
      if(this.connection.connectionState === "connected" && (this.phase === "connect" || this.phase === "answer")) this.phase = "media";
      const expected = [...new Set(this.options.expected())].sort();
      const signature = expected.join(",");
      const changed = signature !== this.previousExpected;
      const growing = expected.every(kind => (sample.counts[kind] ?? 0) > (this.previous[kind] ?? 0));
      const usable = this.connection.connectionState === "connected" && sample.direct && growing &&
        expected.every(kind => this.stream.getTracks().some(t => t.kind === kind && t.readyState === "live" && !t.muted));
      this.previous = sample.counts;
      this.previousExpected = signature;
      if (changed) { this.readySamples = 0; this.stalled = 0; }
      if (usable && !changed) {
        this.stalled = 0;
        if (this.status === "preparing" && ++this.readySamples >= 2) {
          this.status = "direct"; clearTimeout(this.deadline); this.options.onStatus("direct");
        }
      } else {
        this.readySamples = 0;
        if (this.status === "direct" && !changed && ++this.stalled >= (this.options.stallSamples ?? 3)) { this.fail("stalled"); return; }
      }
    } catch { if (!this.terminal()&&++this.statsErrors>=3) this.fail("stalled"); }
    finally { this.schedule(); }
  }
  private dispose() {
    clearTimeout(this.deadline); clearTimeout(this.sampleTimer);
    for (const cancel of this.pendingIce) cancel();
    this.pendingIce.clear();
    this.connection.close();
    for (const track of this.stream.getTracks()) this.stream.removeTrack(track);
    // Do not call stop() on any local or remote track; LiveKit owns the source.
  }
  fail(reason: DirectMediaReason) {
    if (this.terminal()) return;
    this.failureDetail=this.describeFailure();
    this.status = "fallback"; this.dispose(); this.options.onStatus("fallback", reason);
  }
  close() {
    if (this.terminal()) return;
    this.status = "closed"; this.dispose(); this.options.onStatus("closed");
  }
}
