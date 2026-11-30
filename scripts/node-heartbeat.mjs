import { createRequire } from "node:module";
import os from "node:os";
import { createHash, createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";
import { sampleHostNetwork } from "./heartbeat-host-metrics.mjs";
import process from "node:process";

const requireFromWeb = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { RoomServiceClient } = requireFromWeb("livekit-server-sdk");

const studioIdPattern = /^[A-Za-z0-9._:-]{6,128}$/;
const decimal = value => typeof value === "string" && /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n;

export function heldStudioSnapshot(reply, nodeId) {
  if (reply?.schemaVersion !== 1 || reply.protocol !== "castlink-studio-activity-v1" || reply.nodeId !== nodeId ||
      !Array.isArray(reply.studios) || reply.studios.length > 256) throw Error("invalid studio observation scope");
  const seen = new Set();
  for (const row of reply.studios) {
    if (!row || row.nodeId !== nodeId || typeof row.studioId !== "string" || !studioIdPattern.test(row.studioId) ||
        seen.has(row.studioId) || !["starting", "live", "stopping"].includes(row.state) ||
        ![row.assignmentRevision, row.activityRevision, row.grantGeneration].every(decimal) || row.grantGeneration === "0") {
      throw Error("invalid studio observation scope");
    }
    seen.add(row.studioId);
  }
  return reply.studios;
}

function roomInventory(rooms) {
  if (!Array.isArray(rooms)) return null;
  const byName = new Map();
  for (const room of rooms) {
    if (!room?.name || !room.sid || byName.has(room.name)) return null;
    byName.set(room.name, room.sid);
  }
  return byName;
}

// The source is the authenticated RoomService API. Mutable or legacy participant
// metadata, an incomplete enumeration, or a recycled room cannot prove a transition.
export async function sampleNodeMedia(livekit, held) {
  const rooms = await livekit.listRooms();
  const scopes = new Map(held.map(row => [row.studioId, {row, published: false, live: false}]));
  const activeStudioIds = new Set();
  const initial = roomInventory(rooms);
  let complete = Boolean(initial);
  let activeParticipants = 0, activeVideoTracks = 0;
  for (const room of rooms) {
    let participants;
    try { participants = await livekit.listParticipants(room.name); }
    catch { complete = false; continue; }
    if (!Array.isArray(participants)) { complete = false; continue; }
    let roomHasStudio = false;
    activeParticipants += participants.length;
    for (const participant of participants) {
      let studio, metadata;
      try { metadata = JSON.parse(participant.metadata); studio = metadata?.studioId; } catch {}
      if (typeof studio === "string" && studio) { activeStudioIds.add(studio); roomHasStudio = true; }
      const tracks = Array.isArray(participant.tracks) ? participant.tracks : [];
      activeVideoTracks += tracks.filter(track => track?.type === 1).length;
      if (!scopes.size) continue;
      if (!participant.sid || participant.state !== 2 || participant.permission?.canUpdateMetadata !== false ||
          typeof studio !== "string" || !studioIdPattern.test(studio) || !Array.isArray(participant.tracks)) {
        complete = false; continue;
      }
      const scope = scopes.get(studio);
      if (!scope) continue;
      if ((participant.permission.canPublish || tracks.length) && metadata.studioAssignmentRevision !== scope.row.assignmentRevision) {
        complete = false; continue;
      }
      for (const track of tracks) {
        if (!track?.sid || ![0, 1, 2].includes(track.type) || typeof track.muted !== "boolean") { complete = false; continue; }
        if (track.type === 2) continue; // LiveKit data tracks are not audio/video.
        scope.published = true;
        if (!track.muted) scope.live = true;
      }
    }
    if (participants.length && !roomHasStudio) activeStudioIds.add("legacy-room:" + room.name);
  }
  const observations = [];
  if (scopes.size && complete) {
    let final;
    try { final = roomInventory(await livekit.listRooms()); } catch {}
    if (final && final.size === initial.size && [...initial].every(([name, sid]) => final.get(name) === sid)) {
      for (const {row, published, live} of scopes.values()) {
        const lostMedia = !published && (row.state === "live" || row.state === "stopping");
        const state = live ? "live" : lostMedia ? "stopping" : null;
        const needsRefresh = row.observation === "stale" || row.observation === "unknown";
        if (state && (state !== row.state || needsRefresh)) observations.push({action: "observe", studioId: row.studioId,
          assignmentRevision: row.assignmentRevision, activityRevision: row.activityRevision,
          grantGeneration: row.grantGeneration, state});
      }
    }
  }
  return {activeStudios: activeStudioIds.size, activeParticipants, activeVideoTracks, observations};
}

export async function runNodeHeartbeat() {
  const nodeId = process.env.CASTLINK_NODE_ID?.trim();
  const nodeSecret = process.env.CASTLINK_NODE_SECRET?.trim();
  const region = process.env.CASTLINK_NODE_REGION?.trim() || "unknown";
  const nodeType = process.env.CASTLINK_NODE_TYPE?.trim() || "self-hosted";
  const controlPlaneRaw = process.env.CASTLINK_CONTROL_PLANE_URL?.trim();
  const livekitUrl = process.env.LIVEKIT_SERVER_URL?.trim() || "http://127.0.0.1:7880";
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();

  for (const [name, value] of Object.entries({
    CASTLINK_NODE_ID: nodeId,
    CASTLINK_NODE_SECRET: nodeSecret,
    CASTLINK_CONTROL_PLANE_URL: controlPlaneRaw,
    LIVEKIT_API_KEY: apiKey,
    LIVEKIT_API_SECRET: apiSecret,
  })) {
    if (!value) throw new Error(`${name} is required`);
  }
  if (!["cloud", "self-hosted", "edge"].includes(nodeType)) throw new Error("CASTLINK_NODE_TYPE is invalid");

  const controlPlane = new URL(controlPlaneRaw);
  const localDev = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(controlPlane.hostname);
  if (controlPlane.protocol !== "https:" && !localDev) throw new Error("Control plane must use HTTPS");

  const livekit = new RoomServiceClient(livekitUrl, apiKey, apiSecret);
  const control = async (path, payload, timeout = 5000) => {
    const body = payload === undefined ? undefined : JSON.stringify(payload);
    const method = body === undefined ? "GET" : "POST";
    const timestamp = String(Date.now());
    const signedPath = body === undefined ? path : path + ":" + createHash("sha256").update(body).digest("hex");
    const signature = createHmac("sha256", nodeSecret)
      .update("castlink-node-control-v1:" + timestamp + ":" + method + ":" + signedPath).digest("base64url");
    return fetch(new URL(path, controlPlane), {method, body, cache: "no-store", redirect: "error",
      headers: {"content-type": "application/json", "x-castlink-node-id": nodeId,
        "x-castlink-node-time": timestamp, "x-castlink-node-signature": signature},
      signal: AbortSignal.timeout(timeout)});
  };
  const activityPath = "/v1/control/studio-activity";
  let held = [];
  try {
    const reply = await control(activityPath);
    if (reply.ok) held = heldStudioSnapshot(await reply.json(), nodeId);
    else console.error(JSON.stringify({event: "node.studio_activity_unavailable", nodeId, status: reply.status}));
  } catch {
    console.error(JSON.stringify({event: "node.studio_activity_unavailable", nodeId}));
  }
  const observedAt = Date.now();
  const { activeStudios, activeParticipants, activeVideoTracks, observations } = await sampleNodeMedia(livekit, held);
  const cpus = os.cpus();
  const load = os.loadavg()[0];
  const cpuLoad = cpus.length ? Math.max(0, Math.min(1, load / cpus.length)) : 0;
  const memoryLoad = Math.max(0, Math.min(1, 1 - os.freemem() / os.totalmem()));

  const networkOutMbps = await sampleHostNetwork();
  const payload = {
    schemaVersion: 1,
    nodeId,
    sentAt: Date.now(),
    region,
    nodeType,
    activeStudios,
    activeParticipants,
    activeVideoTracks,
    cpuLoad,
    memoryLoad,
    ...(networkOutMbps === null ? {} : {networkOutMbps}),
  };

  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", nodeSecret)
    .update("castlink-node-heartbeat-v1:")
    .update(body)
    .digest("base64url");

  const response = await fetch(new URL("/v1/nodes/heartbeat", controlPlane), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-castlink-node-id": nodeId,
      "x-castlink-node-signature": signature,
    },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(Number(process.env.CASTLINK_CONTROL_PLANE_TIMEOUT_MS || 5000)),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data.error === "string" ? data.error : `heartbeat failed (HTTP ${response.status})`);
  }

  if (process.env.CASTLINK_ENFORCE_NODE_ADMISSION === "1") {
    const applied = await control("/v1/control/node-admission", {action: "reconcile"}, 12000);
    if (!applied.ok) console.error(JSON.stringify({event: "node.reconcile_pending", nodeId, status: applied.status}));
  }

  // A delayed sample cannot describe a current transition. A later heartbeat retries.
  for (const change of observations) {
    if (Date.now() - observedAt >= 15000) break;
    try {
      const reply = await control(activityPath, change);
      if (!reply.ok) console.error(JSON.stringify({event: "node.studio_activity_deferred", nodeId, status: reply.status}));
    } catch { console.error(JSON.stringify({event: "node.studio_activity_deferred", nodeId})); }
  }

  console.log(JSON.stringify({
    ok: true,
    nodeId,
    activeStudios,
    activeParticipants,
    activeVideoTracks,
  }));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await runNodeHeartbeat();
