import { NextRequest, NextResponse } from "next/server";
import { verifiedNodeRequest } from "../../../../lib/node-request";
import { readStudioActivity, reserveStudioGrant, observeStudioActivity, listHeldStudioActivity } from "../../../../lib/control-plane-store";
import { validateStudioId } from "../../../../lib/studio-scope";
import { activityRevision, activitySnapshot, STUDIO_ACTIVITY_PROTOCOL } from "../../../../lib/studio-activity-protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {"Cache-Control": "no-store"};
const envelope = (value: object) => ({schemaVersion: 1, protocol: STUDIO_ACTIVITY_PROTOCOL, ...value});
const failure = (error: unknown) => {
  const code = (error as {status?: unknown})?.status;
  const status = code === 403 ? 403 : code === 409 ? 409 : 503;
  return NextResponse.json({error: status === 403 ? "studio_assignment_denied" : status === 409 ? "studio_activity_changed" : "studio_activity_unavailable"}, {status, headers});
};

export async function GET(request: NextRequest) {
  const nodeId = verifiedNodeRequest(request, undefined, false);
  if (!nodeId) return new NextResponse(null, {status: 401, headers});
  const params = request.nextUrl.searchParams;
  if (params.size === 0) {
    try {
      const studios = await listHeldStudioActivity(nodeId);
      if (!Array.isArray(studios) || studios.length > 256 ||
          studios.some(item => !activitySnapshot(item, item.studioId, nodeId)) ||
          new Set(studios.map(item => item.studioId)).size !== studios.length) throw new Error();
      return NextResponse.json(envelope({nodeId, studios}), {headers});
    } catch (error) { return failure(error); }
  }
  let studioId: string;
  try {
    if (params.size !== 1 || params.getAll("studioId").length !== 1) throw new Error();
    studioId = validateStudioId(params.get("studioId") || "");
  } catch { return new NextResponse(null, {status: 400, headers}); }
  try {
    const activity = await readStudioActivity(studioId, nodeId);
    if (!activitySnapshot(activity, studioId, nodeId)) throw new Error();
    return NextResponse.json(envelope(activity), {headers});
  }
  catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  let raw: string;
  const reader = request.body?.getReader();
  if (!reader) return new NextResponse(null, {status: 400, headers});
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {await reader.cancel(); return new NextResponse(null, {status: 413, headers});}
      chunks.push(value);
    }
    raw = new TextDecoder("utf-8", {fatal: true}).decode(Buffer.concat(chunks));
  } catch { return new NextResponse(null, {status: 400, headers}); }
  finally { reader.releaseLock(); }
  const nodeId = verifiedNodeRequest(request, raw, false);
  if (!nodeId) return new NextResponse(null, {status: 401, headers});
  let data: Record<string, unknown>, studioId: string;
  try {
    data = JSON.parse(raw);
    if (!data || Array.isArray(data) || request.nextUrl.search) throw new Error();
    const reserve = data.action === "reserve", observe = data.action === "observe";
    if (!reserve && !observe) throw new Error();
    const keys = reserve ? ["action", "studioId", "assignmentRevision", "activityRevision"] :
      ["action", "studioId", "assignmentRevision", "activityRevision", "grantGeneration", "state"];
    if (Object.keys(data).length !== keys.length || keys.some(key => !Object.hasOwn(data, key))) throw new Error();
    studioId = validateStudioId(typeof data.studioId === "string" ? data.studioId : "");
    if (!activityRevision(data.assignmentRevision) || !activityRevision(data.activityRevision)) throw new Error();
    if (observe && (!activityRevision(data.grantGeneration) || !["live", "stopping"].includes(String(data.state)))) throw new Error();
  } catch { return new NextResponse(null, {status: 400, headers}); }
  try {
    const expected = {assignmentRevision: data.assignmentRevision as string, activityRevision: data.activityRevision as string};
    const result = data.action === "reserve" ? await reserveStudioGrant(studioId, nodeId, expected) :
      await observeStudioActivity(studioId, nodeId, {...expected, grantGeneration: data.grantGeneration as string, state: data.state as "live" | "stopping"});
    if (!activitySnapshot(result, studioId, nodeId)) throw new Error();
    return NextResponse.json(envelope(result), {headers});
  } catch (error) { return failure(error); }
}
