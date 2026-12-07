/** Addressed, bounded session messages. Transport is the authenticated room data channel. */
export const HYBRID_MEDIA_TOPIC = "castlink-hybrid-media-v1";
export type HybridSignal = {
  version: 1;
  session: string;
  senderSid: string;
  receiverSid: string;
  kind: "offer" | "answer" | "stop";
  sdp?: string;
};
export type HybridParticipant = { identity: string; sid: string; metadata?: string };
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const sessionPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const maxPayload = 14 * 1024;

export function hybridRole(participant: HybridParticipant): "studio" | "guest" | undefined {
  if (!idPattern.test(participant.sid)) return;
  try {
    const metadata = JSON.parse(participant.metadata || "{}");
    if (participant.identity === "studio-panel-main" && metadata.role === "studio-panel" && metadata.accessRole === "admin") return "studio";
    if (participant.identity.startsWith("guest-") && metadata.role === "guest") return "guest";
  } catch { /* Unknown metadata is not authority. */ }
}

/** Only an explicitly addressed, current studio/guest pair may negotiate. */
export function parseHybridSignal(payload: Uint8Array, sender: HybridParticipant, receiver: HybridParticipant, topic?: string): HybridSignal | null {
  if (topic !== HYBRID_MEDIA_TOPIC || payload.byteLength > maxPayload) return null;
  const from = hybridRole(sender), to = hybridRole(receiver);
  if (!from || !to || from === to || sender.sid === receiver.sid) return null;
  try {
    const value = JSON.parse(new TextDecoder().decode(payload));
    if (!value || value.version !== 1 || !sessionPattern.test(value.session) ||
        value.senderSid !== sender.sid || value.receiverSid !== receiver.sid ||
        !["offer", "answer", "stop"].includes(value.kind)) return null;
    if (value.kind === "offer" && from !== "studio" || value.kind === "answer" && from !== "guest") return null;
    if (value.kind === "stop") {
      if (value.sdp !== undefined) return null;
    } else if (typeof value.sdp !== "string" || !value.sdp.startsWith("v=0") || value.sdp.length > maxPayload) return null;
    return { version: 1, session: value.session, senderSid: value.senderSid, receiverSid: value.receiverSid, kind: value.kind, ...(value.sdp !== undefined ? { sdp: value.sdp } : {}) };
  } catch { return null; }
}

export function encodeHybridSignal(signal: HybridSignal): Uint8Array<ArrayBuffer> {
  const payload = new TextEncoder().encode(JSON.stringify(signal));
  if (payload.byteLength > maxPayload) throw Error("Direct-media signalling payload exceeds limit");
  return payload;
}
