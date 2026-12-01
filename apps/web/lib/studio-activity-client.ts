import { createHash } from "node:crypto";
import { remoteControlPlaneConfig } from "./control-plane-client";
import { signNodeControlRequest } from "./node-control-auth";
import { validateStudioId } from "./studio-scope";
import { activityRevision, activitySnapshot, STUDIO_ACTIVITY_PROTOCOL, type StudioActivity } from "./studio-activity-protocol";

export class StudioActivityError extends Error {
  constructor(public readonly status: 403 | 409 | 503, code: string) { super(code); this.name = "StudioActivityError"; }
}

function configuration() {
  try {
    const config = remoteControlPlaneConfig();
    if (config && !/^[A-Za-z0-9._:-]{8,128}$/.test(config.nodeId)) throw new Error();
    return config;
  } catch { throw new StudioActivityError(503, "studio_activity_configuration_unavailable"); }
}

async function activityRequest(config: NonNullable<ReturnType<typeof configuration>>, studioId: string,
  body?: {action: "reserve"; studioId: string; assignmentRevision: string; activityRevision: string}): Promise<StudioActivity> {
  const target = new URL("/v1/control/studio-activity", config.url);
  if (!body) target.searchParams.set("studioId", studioId);
  const text = body ? JSON.stringify(body) : undefined;
  const method = body ? "POST" : "GET", timestamp = String(Date.now());
  const path = target.pathname + target.search + (text === undefined ? "" : ":" + createHash("sha256").update(text).digest("hex"));
  try {
    const response = await fetch(target, {method, body: text, cache: "no-store", redirect: "error", credentials: "omit",
      signal: AbortSignal.timeout(5000), headers: {accept: "application/json", ...(body ? {"content-type": "application/json"} : {}),
        "x-castlink-node-id": config.nodeId, "x-castlink-node-time": timestamp,
        "x-castlink-node-signature": signNodeControlRequest(config.secret, timestamp, method, path)}});
    if (!response.ok) {
      await response.body?.cancel();
      throw new StudioActivityError(response.status === 403 ? 403 : response.status === 409 ? 409 : 503,
        response.status === 403 ? "studio_assignment_denied" : response.status === 409 ? "studio_activity_changed" : "studio_activity_unavailable");
    }
    // Bound even chunked responses from a misconfigured or mixed-version peer.
    const reader = response.body?.getReader();
    if (!reader) throw new Error();
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 8192) { await reader.cancel(); throw new Error(); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data.schemaVersion !== 1 || data.protocol !== STUDIO_ACTIVITY_PROTOCOL || !activitySnapshot(data, studioId, config.nodeId)) throw new Error();
    return data;
  } catch (error) {
    if (error instanceof StudioActivityError) throw error;
    throw new StudioActivityError(503, "studio_activity_unavailable");
  }
}

function checkedStudio(studioId: string) {
  try { return validateStudioId(studioId); }
  catch { throw new StudioActivityError(403, "studio_assignment_denied"); }
}

/** Local Standalone has a fixed node and does not acquire a new central dependency. */
export async function readLocalStudioAssignment(studioId: string): Promise<{assignmentRevision: string} | null> {
  const config = configuration(); if (!config) return null;
  const current = await activityRequest(config, checkedStudio(studioId));
  return {assignmentRevision: current.assignmentRevision};
}

/** Persist the central placement hold before exposing any new publishing permission. */
export async function reserveLocalStudioGrant(studioId: string): Promise<{assignmentRevision: string} | null> {
  const config = configuration(); if (!config) return null;
  if (process.env.CASTLINK_ENFORCE_NODE_ADMISSION !== "1") throw new StudioActivityError(503, "studio_activity_admission_required");
  const scope = checkedStudio(studioId);
  let originalAssignment: string | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await activityRequest(config, scope);
    if (originalAssignment !== undefined && current.assignmentRevision !== originalAssignment) {
      throw new StudioActivityError(409, "studio_assignment_changed");
    }
    originalAssignment = current.assignmentRevision;
    let reserved: StudioActivity;
    try {
      reserved = await activityRequest(config, scope, {action: "reserve", studioId: scope,
        assignmentRevision: current.assignmentRevision, activityRevision: current.activityRevision});
    } catch (error) {
      if (error instanceof StudioActivityError && error.status === 409 && attempt < 2) continue;
      throw error;
    }
    if (reserved.assignmentRevision !== current.assignmentRevision || !["starting", "live", "stopping"].includes(reserved.state) ||
        BigInt(reserved.activityRevision) <= BigInt(current.activityRevision) || BigInt(reserved.grantGeneration) <= BigInt(current.grantGeneration)) {
      throw new StudioActivityError(503, "studio_activity_reservation_unconfirmed");
    }
    return {assignmentRevision: reserved.assignmentRevision};
  }
  throw new StudioActivityError(409, "studio_activity_changed");
}

/** Invoked at signalling admission; established RTP is deliberately outside this path. */
export async function verifyLocalStudioGrant(studioId: string, claimedRevision: unknown): Promise<void> {
  const config = configuration(); if (!config) return;
  if (!activityRevision(claimedRevision)) throw new StudioActivityError(403, "studio_assignment_grant_missing");
  const current = await activityRequest(config, checkedStudio(studioId));
  if (current.assignmentRevision !== claimedRevision) throw new StudioActivityError(403, "studio_assignment_grant_stale");
}
