import { createHash } from "node:crypto";
import { signNodeControlRequest } from "./node-control-auth";
import { resolveStudioRoute, studioOwnerAccessVersion, transferStudioAssignment } from "./control-plane-store";

type RemoteStudioInfo = {
  studioId: string;
  ownerAccessVersion: string;
  route:
    | { ok: true; studioId: string; nodeId: string; nodeName: string; region: string; endpoint: string; broadcastState: string }
    | { ok: false; reason: string; studioId: string; nodeId?: string; broadcastState?: string };
};

export function remoteControlPlaneConfig() {
  const raw = process.env.CASTLINK_CONTROL_PLANE_URL?.trim();
  const nodeId = process.env.CASTLINK_NODE_ID?.trim();
  const secret = process.env.CASTLINK_NODE_SECRET?.trim();
  // Node identity also authenticates local admission and heartbeat. Only a URL selects remote control-plane mode.
  if (!raw) return null;
  if (!nodeId || !secret) throw new Error("Control plane node configuration is incomplete");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("CASTLINK_CONTROL_PLANE_URL is invalid");
  }
  if (url.username || url.password) throw new Error("CASTLINK_CONTROL_PLANE_URL must not contain credentials");
  const localDev = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !localDev) throw new Error("Control plane must use HTTPS");
  return { url, nodeId, secret };
}

async function remoteStudioInfo(studioId: string): Promise<RemoteStudioInfo | null> {
  const config = remoteControlPlaneConfig();
  if (!config) return null;
  const target = new URL("/v1/control/studio", config.url);
  target.searchParams.set("studioId", studioId);
  const pathAndQuery = target.pathname + target.search;
  const timestamp = String(Date.now());
  const signature = signNodeControlRequest(config.secret, timestamp, "GET", pathAndQuery);

  const response = await fetch(target, {
    cache: "no-store",
    headers: {
      accept: "application/json",
      "x-castlink-node-id": config.nodeId,
      "x-castlink-node-time": timestamp,
      "x-castlink-node-signature": signature,
    },
    signal: AbortSignal.timeout(Number(process.env.CASTLINK_CONTROL_PLANE_TIMEOUT_MS || 5000)),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : `Control plane request failed (HTTP ${response.status})`);
  if (!data || typeof data !== "object" || data.studioId !== studioId || typeof data.ownerAccessVersion !== "string" || !data.route) {
    throw new Error("Invalid control plane studio response");
  }
  return data as RemoteStudioInfo;
}

export async function currentStudioOwnerAccessVersion(studioId: string) {
  const remote = await remoteStudioInfo(studioId);
  return remote ? remote.ownerAccessVersion : studioOwnerAccessVersion(studioId);
}

export async function currentStudioRoute(studioId: string) {
  const remote = await remoteStudioInfo(studioId);
  return remote ? remote.route : resolveStudioRoute(studioId);
}


export async function commitStudioTransfer(studioId: string, targetNodeId: string, expectedAssignmentRevision?: string) {
  const config = remoteControlPlaneConfig();
  if (!config) {
    const route = await resolveStudioRoute(studioId);
    if (!route.ok || !route.nodeId) throw new Error("Studio has no current source node");
    return transferStudioAssignment(studioId, route.nodeId, targetNodeId);
  }

  const target = new URL("/v1/control/studio-transfer", config.url);
  if (expectedAssignmentRevision === undefined) throw new Error("Studio transfer assignment is unavailable");
  const body = JSON.stringify({ studioId, targetNodeId, expectedAssignmentRevision });
  const timestamp = String(Date.now());
  const bodyDigest = createHash("sha256").update(body).digest("hex");
  const signature = signNodeControlRequest(config.secret, timestamp, "POST", `${target.pathname}:${bodyDigest}`);

  const response = await fetch(target, {
    method: "POST",
    cache: "no-store",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-castlink-node-id": config.nodeId,
      "x-castlink-node-time": timestamp,
      "x-castlink-node-signature": signature,
    },
    body,
    signal: AbortSignal.timeout(Number(process.env.CASTLINK_CONTROL_PLANE_TIMEOUT_MS || 5000)),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : `Control plane transfer failed (HTTP ${response.status})`);
  if (!data || data.ok !== true || data.studioId !== studioId || data.targetNodeId !== targetNodeId) {
    throw new Error("Invalid control plane transfer response");
  }
  return data;
}
