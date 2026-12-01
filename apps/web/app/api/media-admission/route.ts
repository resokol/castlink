import { NextRequest, NextResponse } from "next/server";
import { TokenVerifier } from "livekit-server-sdk";
import { admissionConfigured, localNodeAdmission } from "../../../lib/node-admission";
import { verifyLocalStudioGrant, StudioActivityError } from "../../../lib/studio-activity-client";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store"};
/** Caddy forward_auth runs only before a signalling handshake, never on RTP/UDP. */
export async function GET(request: NextRequest) {
  if(!admissionConfigured()) return new NextResponse(null,{status:503,headers});
  const original=request.headers.get("x-forwarded-uri") || "";
  if(original.length>18000) return new NextResponse(null,{status:413,headers});
  let room:string,identity:string,publisherMetadata:string | undefined;
  try {
    const url=new URL(original,"https://node.invalid");
    const headerToken=request.headers.get("authorization")?.replace(/^Bearer\s+/i,"");
    const queryTokens=url.searchParams.getAll("access_token");
    if(queryTokens.length>1 || headerToken && queryTokens[0] && headerToken!==queryTokens[0]) return new NextResponse(null,{status:403,headers});
    const token=queryTokens[0] || headerToken;
    const key=process.env.LIVEKIT_API_KEY,secret=process.env.LIVEKIT_API_SECRET;
    if(!token || token.length>16000 || !key || !secret) return new NextResponse(null,{status:401,headers});
    const claims=await new TokenVerifier(key,secret).verify(token);
    if(!claims.video?.roomJoin || !claims.video.room || !claims.sub) return new NextResponse(null,{status:403,headers});
    room=claims.video.room; identity=claims.sub;
    // LiveKit can resume a guest's existing permissions with an older receive-only token.
    const guestCanResumePublisher = identity.startsWith("guest-") || identity.startsWith("private-guest-");
    if (claims.video.canPublish !== false || guestCanResumePublisher) publisherMetadata = claims.metadata || "{}";
  } catch {return new NextResponse(null,{status:401,headers});}
  try {
    const decision=await localNodeAdmission(room,identity);
    if (!decision.allowed) return new NextResponse(null,{status:403,headers});
    if (publisherMetadata !== undefined && process.env.CASTLINK_CONTROL_PLANE_URL?.trim()) {
      let grant;
      try { grant = JSON.parse(publisherMetadata); }
      catch { return new NextResponse(null,{status:403,headers}); }
      if (typeof grant?.studioId !== "string") return new NextResponse(null,{status:403,headers});
      await verifyLocalStudioGrant(grant.studioId, grant.studioAssignmentRevision);
    }
    return new NextResponse(null,{status:204,headers});
  } catch (error) {
    const status = error instanceof StudioActivityError && error.status === 403 ? 403 : 503;
    return new NextResponse(null,{status,headers});
  }
}
