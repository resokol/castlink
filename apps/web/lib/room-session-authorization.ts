"use client";

import { Room, RoomEvent } from "livekit-client";
import { retainSessionHttpBearer, sessionHttpBearer } from "./session-http-bearer";
import { refreshGuestResumeToken } from "./guest-resume";
import { telemetryContext } from "./telemetry-context";
import { GUEST_MEDIA_RENEWAL_LEAD_MS } from "./guest-token-lifetime";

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

type StudioControl = { clientId: string; epoch: number; role: "studio-panel" | "studio-moderator" };

/** One independent renewal loop for the connection; it never changes media or calls connect/disconnect. */
export function startRoomSessionAuthorization(room: Room, roomName: string, source: string, studioControl?: StudioControl, viewAccess = "") {
  const scope = telemetryContext(source, roomName);
  const owner = retainSessionHttpBearer(source);
  const latest = roomTelemetryToken(room, source);
  if (latest !== source) owner.update(latest, source);
  const identity = room.localParticipant.identity;
  const role = identity.startsWith("studio-panel-") ? "studio-panel" : identity.startsWith("output-") ? "output" : identity.startsWith("monitor-") ? "monitor" : "guest";
  const tokenUrl = studioControl
    ? `/api/token?room=${encodeURIComponent(scope.roomName)}&role=${studioControl.role}&clientId=${encodeURIComponent(studioControl.clientId)}${studioControl.role === "studio-panel" ? `&epoch=${encodeURIComponent(String(studioControl.epoch))}` : ""}`
    : `/api/token?room=${encodeURIComponent(scope.roomName)}&identity=${encodeURIComponent(identity)}&role=${role}`;
  const url = `${tokenUrl}&studioId=${encodeURIComponent(scope.studioId)}${scope.moderatorPanel ? "&panelMode=moderator" : ""}`;
  let stopped = false, released = false, terminal = false, timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined, lastIssued = Date.now(), retries = 0;
  let status: "active" | "retrying" | "reauth-required" | "closed" = "active";
  const schedule = (ms: number) => { if (!stopped && !terminal) timer = setTimeout(() => void renew(), ms); };
  const cancel = () => { terminal = true; if (timer) clearTimeout(timer); controller?.abort(); };
  const disconnected = () => { status = "closed"; cancel(); };
  room.on(RoomEvent.Disconnected, disconnected);
  async function renew() {
    if (stopped || terminal || controller) return;
    const previous = roomTelemetryToken(room, source);
    const credential = telemetryContext(previous, roomName);
    const expires = credential.expiresAt;
    // A two-minute lead is too short for long calls with a brief outage around
    // expiry. Renew long-lived credentials earlier, without enlarging their
    // authority or extending the server's expiry policy.
    const lifetime = expires === null ? 0 : Math.max(0, expires - (credential.issuedAt ?? lastIssued));
    const calculatedLead = lifetime > 60 * 60_000 ? Math.min(60 * 60_000, Math.max(120_000, lifetime / 8)) : 120_000;
    // Legacy guest JWTs without issuance metadata must keep .17's 15-minute
    // early-refresh guard even when first observed near the end of a call.
    const lead = credential.issuedAt === null && scope.tokenRole === "guest"
      ? Math.max(GUEST_MEDIA_RENEWAL_LEAD_MS, calculatedLead) : calculatedLead;
    const remaining = expires === null ? 50 * 60_000 - (Date.now() - lastIssued) : expires - Date.now() - lead;
    if (remaining > 0) { schedule(Math.min(30_000, remaining)); return; }
    // An expired or revoked credential never grants new permissions. The server remains the authority.
    if (expires !== null && expires <= Date.now()) { status = "reauth-required"; cancel(); return; }
    const pending = new AbortController(); controller = pending;
    const timeout = setTimeout(() => pending.abort(), 5000);
    try {
      const aborted = new Promise<never>((_, reject) => pending.signal.addEventListener("abort", () => reject(new Error("renewal cancelled")), { once: true }));
      const response = await Promise.race([fetch(url, { signal: pending.signal, headers: {
        authorization: `Bearer ${previous}`,
        ...(viewAccess ? { "x-castlink-view-access": viewAccess } : {}),
      }, cache: "no-store" }), aborted]);
      if (stopped || terminal) return;
      if (pending.signal.aborted) throw new Error("renewal timed out");
      // A deliberate route renewal may already have superseded this request.
      if (roomTelemetryToken(room, source) !== previous) { retries = 0; status = "active"; schedule(1000); return; }
      if (response.status === 401 || response.status === 403 || response.status === 409 || response.status === 404) { status = "reauth-required"; cancel(); return; }
      if (!response.ok) throw new Error("renewal rejected");
      const next: unknown = (await Promise.race([response.json(), aborted])).token;
      if (stopped || terminal) return;
      if (pending.signal.aborted) throw new Error("renewal timed out");
      if (typeof next !== "string") throw new Error("invalid renewal response");
      const nextExpiry = tokenExpiresAt(next);
      if (nextExpiry === null || nextExpiry <= Date.now() || expires !== null && nextExpiry <= expires) throw new Error("renewal did not extend expiry");
      if (acceptRoomTelemetryToken(room, source, next, previous)) { lastIssued = Date.now(); retries = 0; status = "active"; }
      else if (roomTelemetryToken(room, source) === previous) throw new Error("renewal rejected by scope guard");
      schedule(1000);
    } catch {
      if (!stopped && !terminal) { status = "retrying"; schedule(Math.min(30_000, 1000 * 2 ** Math.min(++retries, 5))); }
    } finally { clearTimeout(timeout); if (controller === pending) controller = undefined; }
  }
  const ready = renew();
  return { ready, token: () => roomTelemetryToken(room, source), status: () => status, stop() {
    if (released) return;
    stopped = true; released = true; status = "closed"; cancel(); room.off(RoomEvent.Disconnected, disconnected); owner.release();
  } };
}
