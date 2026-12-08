import { TrackSource } from "livekit-server-sdk";
import { NextRequest,NextResponse } from "next/server";
import { remotePcPrincipal,remotePcReader,remotePcRoomClient } from "@/lib/remote-pc-access";
import { mediaRoomName,validateStudioId } from "@/lib/studio-scope";
import { readStudioState,validStudioRoom } from "@/lib/studio-control";
import { hybridOutputState,guestFailureReasons,type OutputActor } from "@/lib/hybrid-output-state";
import {saveOutputDiagnostic,readOutputDiagnostics} from "@/lib/transport-diagnostics-store";
import { sameOrigin } from "@/lib/access";

const response=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
// Only coarse fixed reason codes. Never journal bearer, SDP, ICE addresses or room names.
const lastLog=new Map<string,number>();
const denied=(reason:string,status=403)=>{
  const now=Date.now();if(now-(lastLog.get(reason)||0)>10000){lastLog.set(reason,now);console.warn(JSON.stringify({event:"hybrid-output.denied",reason,status}));}
  return response({error:reason},status);
};
export async function POST(request:NextRequest){
  if(process.env.NEXT_PUBLIC_CASTLINK_NODE2_P2P!=="1"||request.headers.get("host")?.toLowerCase()!=="node2.castlink.ru"||!sameOrigin(request))return denied("origin");
  let stage="request";
  try{
    const raw=await request.text();if(raw.length>18000)return denied("size",413);
    const body=JSON.parse(raw);if(["mode","poll","signal","candidates","failure","diagnostics","retry-studio"].includes(body.action))stage=body.action;const studioId=validateStudioId(body.studioId),room=body.room,guest=body.guest;
    if(!validStudioRoom(room)||typeof guest!=="string"||!/^guest-[A-Za-z0-9_-]{1,128}$/.test(guest))return denied("request",400);
    const scope={studioId,room},mediaRoom=mediaRoomName(studioId,room);
    const principal=await remotePcPrincipal(request,scope),reader=principal?null:await remotePcReader(request,scope);
    if(!principal&&(!reader||reader.target!==guest))return denied("authority");
    const lk=remotePcRoomClient(),live=await lk.listParticipants(mediaRoom);
    const actual=live.find(p=>p.identity===(principal?.identity||reader?.principal.identity));
    const meta=(p:typeof actual)=>{try{return JSON.parse(p?.metadata||"{}");}catch{return {};}};
    if(!actual||!actual.sid||actual.sid!==body.sid||principal&&principal.sid!==actual.sid)return denied("sid");
    const role=meta(actual).role;
    const actor:OutputActor={role:role==="studio-panel"?"studio":role==="guest"?"guest":"output",identity:actual.identity,sid:actual.sid,scope:mediaRoom,...(reader?.target?{target:reader.target}:{})};
    if(role==="studio-panel"&&(!principal||actual.identity!=="studio-panel-main")||role==="guest"&&(!principal||actual.identity!==guest)||role==="output"&&(!reader||meta(actual).outputTarget!==guest)||!["studio-panel","guest","output"].includes(role))return denied("role");
    const target=live.find(p=>p.identity===guest&&meta(p).role==="guest");
    const studio=live.find(p=>p.identity==="studio-panel-main"&&meta(p).role==="studio-panel");
    if(!target||!studio||!target.permission?.canPublish)return response({sessions:[],state:"participant"});
    const lease=await readStudioState(mediaRoom);
    if(lease.primaryClientId!==meta(studio).clientId||lease.leaseUntil<=Date.now())return response({sessions:[],state:"lease"});
    // The current signed participant and active studio lease are the authority.
    // remotePcPrincipal validates primary lease for every mode update.
    const outs=[{identity:studio.identity,sid:studio.sid},...live.filter(p=>meta(p).role==="output"&&meta(p).outputTarget===guest&&p.permission?.canSubscribe).map(p=>({identity:p.identity,sid:p.sid}))];
    if(body.action==="mode"&&actor.role==="studio"&&typeof body.enabled==="boolean"&&Number.isSafeInteger(body.revision)&&body.revision>0&&(!body.enabled||typeof body.attempt==="string"&&/^[0-9a-f-]{36}$/.test(body.attempt))){
      hybridOutputState.setMode(actor,guest,target.sid,body.enabled,body.revision,Date.now(),body.enabled?body.attempt:undefined);return response({ok:true});
    }
    if(body.action==="diagnostics"&&actor.role==="studio")return response({outputs:readOutputDiagnostics(mediaRoom,guest,outs)});
    if(body.action==="poll"&&actor.role==="output"&&body.diagnostic)saveOutputDiagnostic(mediaRoom,guest,actual.sid,body.diagnostic,Date.now(),{receiver:actual.identity,videoSid:target.tracks.find(t=>t.source===TrackSource.CAMERA&&!t.muted)?.sid,audioSid:target.tracks.find(t=>t.source===TrackSource.MICROPHONE&&!t.muted)?.sid});
    if(body.action==="poll")return response({sessions:hybridOutputState.poll(actor,guest,target.sid,studio.sid,outs),state:hybridOutputState.modeStatus(mediaRoom,guest,target.sid,studio.sid)});
    if(body.action==="retry-studio"&&actor.role==="studio"){
      hybridOutputState.retryStudio(actor,guest,target.sid,studio.sid);return response({ok:true});
    }
    if(body.action==="failure"&&typeof body.id==="string"&&guestFailureReasons.includes(body.reason)){
      if(actor.role==="guest")hybridOutputState.guestFailure(actor,guest,target.sid,studio.sid,body.id,body.reason);
      else hybridOutputState.receiverFailure(actor,guest,target.sid,studio.sid,body.id,body.reason);
      // Fixed coarse values, no SDP, addresses, identifiers or credentials.
      const detail=body.detail||{},pick=(value:unknown,allowed:readonly string[])=>typeof value==="string"&&allowed.includes(value)?value:null;
      const now=Date.now(),logKey="failure:"+actor.role+":"+body.reason;
      if(now-(lastLog.get(logKey)||0)>2000){
        lastLog.set(logKey,now);
        console.warn(JSON.stringify({event:"hybrid-output.peer-failure",role:actor.role,reason:body.reason,
          connection:pick(detail.connection,["new","connecting","connected","disconnected","failed","closed"]),
          ice:pick(detail.ice,["new","checking","connected","completed","disconnected","failed","closed"]),
          gathering:pick(detail.gathering,["new","gathering","complete"]),
          phase:pick(detail.phase,["negotiation","gather","answer","connect","media"]),
          local:pick(detail.local,["host","srflx","prflx","relay"]),remote:pick(detail.remote,["host","srflx","prflx","relay"]),
          wasDirect:detail.wasDirect===true,elapsedMs:typeof detail.elapsedMs==="number"&&Number.isFinite(detail.elapsedMs)?Math.max(0,Math.min(86400000,Math.round(detail.elapsedMs))):null}));
      }
      return response({ok:true});
    }
    if(body.action==="candidates"&&typeof body.id==="string"){
      hybridOutputState.candidates(actor,guest,target.sid,studio.sid,body.id,body.candidates);return response({ok:true});
    }
    if(body.action==="signal"&&typeof body.id==="string"&&["offer","answer"].includes(body.kind)){
      hybridOutputState.signal(actor,guest,target.sid,studio.sid,body.id,body.kind,body.sdp);return response({ok:true});
    }
    return denied("action");
  }catch{return denied("negotiation-"+stage);}
}
