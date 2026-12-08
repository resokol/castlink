import { NextRequest, NextResponse } from "next/server";
import { TokenVerifier } from "livekit-server-sdk";
import { clearDisconnected, readAudioHistory, readRuntimeHistory, readVideoHistory, readHistory, saveSample } from "@/lib/telemetry-store";
import { sanitizeAudioPlayback } from "@/lib/audio-diagnostics";
import { sanitizeTransportHistory } from "@/lib/transport-diagnostics";
import { sanitizeRuntimeDiagnostic } from "@/lib/runtime-diagnostics";
import { sanitizeTelemetryStreams, telemetryMetric as metric, telemetryText as text } from "@/lib/telemetry-sanitize";
import { roomDiagnosticsResponse } from "@/lib/room-diagnostics-export";
import { sameOrigin } from "@/lib/access";
import { isRoomAdmin } from "@/lib/room-admin";
import { canHostNamedRoom } from "@/lib/room-studio-access";
import { defaultStudioId, mediaRoomName, validateStudioId } from "../../../lib/studio-scope";
import type { TelemetryRole, TelemetrySample } from "@/lib/telemetry-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const periods = [15, 60, 360, 720, 1440];
const historyHeaders = { "Cache-Control": "no-store" };

type StatsAuth = {
  identity: string;
  mediaRoom: string;
  studioId: string;
  roomDisplayName: string;
  metadata: Record<string, unknown>;
};

async function authenticate(request: NextRequest): Promise<StatsAuth | null> {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  const key = process.env.LIVEKIT_API_KEY, secret = process.env.LIVEKIT_API_SECRET;
  if (!token || !key || !secret) return null;
  try {
    const claims = await new TokenVerifier(key, secret).verify(token);
    if (!claims.sub || !claims.video?.room) return null;
    let metadata: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(claims.metadata || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) metadata = parsed;
    } catch {}
    const studioId = validateStudioId(typeof metadata.studioId === "string" ? metadata.studioId : defaultStudioId());
    const roomDisplayName = typeof metadata.roomDisplayName === "string" && metadata.roomDisplayName.length <= 100
      ? metadata.roomDisplayName
      : claims.video.room;
    return { identity: claims.sub, mediaRoom: claims.video.room, studioId, roomDisplayName, metadata };
  } catch { return null; }
}

export async function POST(request: NextRequest) {
  const auth = await authenticate(request);
  if (!auth) return NextResponse.json({ error: "Необходим действующий токен комнаты" }, { status: 401 });
  if (Number(request.headers.get("content-length")) > 100_000) return new NextResponse(null, { status: 413 });
  try {
    const raw = await request.text();
    if (raw.length > 100_000) return new NextResponse(null, { status: 413 });
    const data = JSON.parse(raw);
    if (data.room !== auth.mediaRoom || data.identity !== auth.identity || !/^[a-zA-Z0-9-]{10,80}$/.test(data.session) || !Array.isArray(data.streams) || data.streams.length > 256) {
      return NextResponse.json({ error: "Некорректный замер" }, { status: 400 });
    }
    const streams = sanitizeTelemetryStreams(data.streams);
    const accessRole = typeof auth.metadata.accessRole === "string" ? auth.metadata.accessRole : "";
    const role: TelemetrySample["role"] = auth.identity.startsWith("studio-panel-") ? "studio" :
      auth.identity.startsWith("studio-moderator-") ? (auth.metadata.panelMode !== "moderator" && accessRole === "admin" ? "admin" : "moderator") :
      auth.identity.startsWith("output-") ? "output" : auth.identity.startsWith("monitor-") ? "monitor" : "guest";
    const selectedTransport = role === "studio" || role === "output" ? sanitizeTransportHistory(data.selectedTransport) : undefined;
    const browserHealth = role === "guest" || role === "output" ? sanitizeRuntimeDiagnostic(data.browserHealth) : undefined;
    if (browserHealth) delete browserHealth.media;
    const disconnectReasons = ["UNKNOWN_REASON","CLIENT_INITIATED","DUPLICATE_IDENTITY","SERVER_SHUTDOWN","PARTICIPANT_REMOVED","ROOM_DELETED","STATE_MISMATCH","JOIN_FAILURE","MIGRATION","SIGNAL_CLOSE","ROOM_CLOSED","CONNECTION_TIMEOUT","MEDIA_FAILURE"];
    await saveSample({ ...(selectedTransport ? { selectedTransport } : {}), ...(browserHealth ? { browserHealth } : {}), ...(disconnectReasons.includes(data.disconnectReason) ? { disconnectReason: data.disconnectReason } : {}), at: Date.now(), room: auth.mediaRoom, identity: auth.identity, name: text(data.name), session: data.session,
      role, state: text(data.state, 30), quality: text(data.quality, 30), reconnects: metric(data.reconnects, 100000) ?? 0,
      uptimeSec: metric(data.uptimeSec) ?? 0, streams, clientAt: metric(data.at, 1e15) ?? undefined,
      audioPlayback: sanitizeAudioPlayback(data.audioPlayback),
      ...(data.peerReportsLimited === true ? { peerReportsLimited: true } : {}),
      ...(data.videoDiagnosticsLimited === true ? { videoDiagnosticsLimited: true } : {}),
      ...(role === "studio" && auth.identity.startsWith("studio-panel-") ? { runtime: sanitizeRuntimeDiagnostic(data.runtime) } : {}) });
    return new NextResponse(null, { status: 204 });
  } catch {
    return NextResponse.json({ error: "Не удалось сохранить замер" }, { status: 400 });
  }
}

export async function GET(request: NextRequest) {
  // History is a room capability, independent of LiveKit connections and the primary lease.
  // A JWT is only an optional routing fallback for older clients without explicit room parameters.
  const params = request.nextUrl.searchParams;
  const auth = !params.get("room") || !params.get("studioId") ? await authenticate(request) : null;
  const requestedRoom = params.get("room") || auth?.roomDisplayName;
  const requestedStudio = params.get("studioId") || auth?.studioId || defaultStudioId();
  if (!requestedRoom) return NextResponse.json({ error: "Укажите комнату статистики" }, { status: 401, headers: historyHeaders });
  let studioId: string;
  try { studioId = validateStudioId(requestedStudio); }
  catch { return NextResponse.json({ error: "Некорректный studioId" }, { status: 400, headers: historyHeaders }); }
  let owner = false, roomAdmin = false;
  try {
    owner = await canHostNamedRoom(request, requestedRoom, studioId);
    roomAdmin = !owner && await isRoomAdmin(request, requestedRoom, studioId);
  } catch { /* Unsupported/deleted scopes cannot authorize a history read. */ }
  if (!owner && !roomAdmin) return NextResponse.json({ error: "Статистика доступна только владельцу студии и администратору комнаты" }, { status: 403, headers: historyHeaders });
  const mediaRoom = mediaRoomName(studioId, requestedRoom);
  const minutes = Number(params.get("minutes") || 15);
  if (!periods.includes(minutes)) return NextResponse.json({ error: "Неизвестный период" }, { status: 400, headers: historyHeaders });
  const selectedSession = request.nextUrl.searchParams.get("session") || undefined;
  const selectedIdentity = request.nextUrl.searchParams.get("participant") || undefined;
  const rawRole = request.nextUrl.searchParams.get("role") || "";
  const allowedRoles: TelemetryRole[] = ["guest", "admin", "moderator", "studio", "output", "monitor"];
  if (selectedSession && !/^[a-zA-Z0-9-]{10,80}$/.test(selectedSession)) return NextResponse.json({ error: "Некорректная сессия" }, { status: 400, headers: historyHeaders });
  if (selectedIdentity && selectedIdentity.length > 160) return NextResponse.json({ error: "Некорректный участник" }, { status: 400, headers: historyHeaders });
  if (rawRole && !allowedRoles.includes(rawRole as TelemetryRole)) return NextResponse.json({ error: "Некорректная роль" }, { status: 400, headers: historyHeaders });
  const diagnostics = request.nextUrl.searchParams.get("diagnostics");
  if (diagnostics === "full" || diagnostics === "analysis") {
    return roomDiagnosticsResponse(mediaRoom, params, request.signal);
  }
  if (diagnostics === "audio" || diagnostics === "runtime" || diagnostics === "video") {
    const params = request.nextUrl.searchParams;
    try {
      const readDiagnostics = diagnostics === "video" ? readVideoHistory : diagnostics === "runtime" ? readRuntimeHistory : readAudioHistory;
      const detail = await readDiagnostics(mediaRoom, minutes, { session: selectedSession, identity: selectedIdentity,
        role: rawRole ? rawRole as TelemetryRole : undefined, limit: Number(params.get("limit") || 1000),
        cursor: params.get("cursor") || undefined, to: params.has("to") ? Number(params.get("to")) : undefined });
      return NextResponse.json(detail, { headers: historyHeaders });
    } catch (error) {
      const invalid = error instanceof Error && /^invalid_(audio|runtime|video)_/.test(error.message);
      const errorMessage = diagnostics === "video"
        ? invalid ? "Некорректные параметры диагностики видео" : "Не удалось прочитать диагностику видео"
        : diagnostics === "runtime"
        ? invalid ? "Некорректные параметры диагностики студии" : "Не удалось прочитать диагностику студии"
        : invalid ? "Некорректные параметры аудиоистории" : "Не удалось прочитать аудиоисторию";
      return NextResponse.json({ error: errorMessage }, { status: invalid ? 400 : 500 });
    }
  }
  try {
    const history = await readHistory(mediaRoom, minutes, selectedSession, params.get("resolution") === "2s", selectedIdentity, rawRole ? rawRole as TelemetryRole : undefined,
      params.has("to") ? Number(params.get("to")) : undefined);
    return NextResponse.json(history, { headers: historyHeaders });
  } catch (error) {
    const invalid = error instanceof Error && error.message.startsWith("invalid_audio_");
    return NextResponse.json({ error: invalid ? "Некорректный период истории" : "Не удалось прочитать историю статистики" }, { status: invalid ? 400 : 500 });
  }
}

export async function DELETE(request: NextRequest) {
  if (!sameOrigin(request)) return new NextResponse(null, { status: 401 });
  const auth = await authenticate(request);
  if (!auth || !(await canHostNamedRoom(request, auth.roomDisplayName, auth.studioId)) || !auth.identity.startsWith("studio-panel-")) return new NextResponse(null, { status: 403 });
  await clearDisconnected(auth.mediaRoom);
  return NextResponse.json({ ok: true });
}
