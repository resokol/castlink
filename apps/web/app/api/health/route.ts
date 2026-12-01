import net from "node:net";
import { inspectTurn } from "../../../../../scripts/turn-health.cjs";
import { NextRequest, NextResponse } from "next/server";
import { isRoomAdmin } from "../../../lib/room-admin";
import { isStudioOwner } from "../../../lib/studio-owner-access";
import { defaultStudioId, validateStudioId } from "../../../lib/studio-scope";
import { storageBackend as configuredStorageBackend } from "../../../../../scripts/storage-backend.mjs";

export const dynamic = "force-dynamic";

type CheckResult = {
  ok: boolean;
  latencyMs: number;
  error?: string;
};

function timeoutMs() {
  return Number(process.env.CASTLINK_HEALTH_TIMEOUT_MS || 1500);
}

function errorCode(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
  }
  return fallback;
}

async function checkTcp(host: string, port: number): Promise<CheckResult> {
  const started = Date.now();
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (result: CheckResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs());
    socket.once("connect", () => finish({ ok: true, latencyMs: Date.now() - started }));
    socket.once("timeout", () => finish({ ok: false, latencyMs: Date.now() - started, error: "timeout" }));
    socket.once("error", error => finish({ ok: false, latencyMs: Date.now() - started, error: errorCode(error, "connect_error") }));
  });
}

function parseHttpEndpoint(raw: string | undefined, fallback: string) {
  const value = raw?.trim() || fallback;
  const url = new URL(value);
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  return { host: url.hostname, port, protocol: url.protocol };
}

export async function GET(request: NextRequest) {
  const room = request.nextUrl.searchParams.get("room")?.trim() || "";
  let studioId: string;
  try { studioId = validateStudioId(request.nextUrl.searchParams.get("studioId") || defaultStudioId()); }
  catch { return NextResponse.json({ error: "Некорректный studioId" }, { status: 400, headers: { "Cache-Control": "no-store" } }); }
  const allowed = await isStudioOwner(request, studioId) || (!!room && await isRoomAdmin(request, room, studioId));
  if (!allowed) return NextResponse.json({ error: "Недостаточно прав" }, { status: 403, headers: { "Cache-Control": "no-store, max-age=0" } });
  const headers = { "Cache-Control": "no-store, max-age=0" };
  const livekit = parseHttpEndpoint(process.env.LIVEKIT_SERVER_URL, "http://127.0.0.1:7880");
  const [livekitTcp, turn] = await Promise.all([
    checkTcp(livekit.host, livekit.port),
    inspectTurn(process.env, timeoutMs()),
  ]);

  const productVersion = process.env.NEXT_PUBLIC_PRODUCT_VERSION?.trim() || null;
  const buildId = process.env.STUDIOLINK_RELEASE?.trim() || process.env.NEXT_PUBLIC_BUILD_ID?.trim() || process.env.NEXT_PUBLIC_APP_VERSION?.trim() || null;
  const storageBackend = configuredStorageBackend();
  const nodeId = process.env.CASTLINK_NODE_ID?.trim() || process.env.STUDIOLINK_TRANSFER_SERVER_ID?.trim() || null;
  const controlPlaneMode = process.env.CASTLINK_CONTROL_PLANE_URL?.trim() ? "remote" : "local";
  const configuredStatsMax = Number(process.env.STUDIOLINK_STATS_MAX_BYTES);
  const statsMaxBytes = Number.isSafeInteger(configuredStatsMax) && configuredStatsMax >= 64 * 1024 * 1024
    ? configuredStatsMax
    : 512 * 1024 * 1024;

  const checks = {
    web: { ok: true },
    livekit: livekitTcp,
    ...(turn.check ? { [turn.method === "tls-handshake" ? "turnTls" : "turnUdp"]: turn.check } : {}),
  };
  const ok = turn.status !== "invalid-config" && Object.values(checks).every(check => check.ok);

  return NextResponse.json({
    status: ok ? "ok" : "degraded",
    productVersion,
    buildId,
    storageBackend,
    nodeId,
    controlPlaneMode,
    statsRetentionHours: 26,
    statsMaxBytes,
    uptimeSec: Math.floor(process.uptime()),
    checks,
    turn,
  }, { status: ok ? 200 : 503, headers });
}
