import { NextRequest,NextResponse } from "next/server";
import { remotePcPrincipal,remotePcReader,remotePcRoomClient } from "@/lib/remote-pc-access";
import { mediaRoomName,validateStudioId } from "@/lib/studio-scope";
import { readStudioState,validStudioRoom } from "@/lib/studio-control";
import { hybridOutputState,type OutputActor } from "@/lib/hybrid-output-state";
import { sameOrigin } from "@/lib/access";

const response=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
export async function POST(request:NextRequest){
  if(process.env.NEXT_PUBLIC_CASTLINK_NODE2_P2P!=="1"||request.headers.get("host")?.toLowerCase()!=="node2.castlink.ru"||!sameOrigin(request))return response({},403);
  try{
    const raw=await request.text();if(raw.length>18000)return response({},413);
    const body=JSON.parse(raw);const studioId=validateStudioId(body.studioId),room=body.room,guest=body.guest;
    if(!validStudioRoom(room)||typeof guest!=="string"||!/^guest-[A-Za-z0-9_-]{1,128}$/.test(guest))return response({},400);
    const scope={studioId,room},mediaRoom=mediaRoomName(studioId,room);
    const principal=await remotePcPrincipal(request,scope),reader=principal?null:await remotePcReader(request,scope);
    if(!principal&&(!reader||reader.target!==guest))return response({},403);
    const lk=remotePcRoomClient(),live=await lk.listParticipants(mediaRoom);
    const actual=live.find(p=>p.identity===(principal?.identity||reader?.principal.identity));
    const meta=(p:typeof actual)=>{try{return JSON.parse(p?.metadata||"{}");}catch{return {};}};
    if(!actual||!actual.sid||actual.sid!==body.sid||principal&&principal.sid!==actual.sid)return response({},403);
    const role=meta(actual).role;
    const actor:OutputActor={role:role==="studio-panel"?"studio":role==="guest"?"guest":"output",identity:actual.identity,sid:actual.sid,scope:mediaRoom,...(reader?.target?{target:reader.target}:{})};
    if(role==="studio-panel"&&(!principal||actual.identity!=="studio-panel-main")||role==="guest"&&(!principal||actual.identity!==guest)||role==="output"&&(!reader||meta(actual).outputTarget!==guest)||!["studio-panel","guest","output"].includes(role))return response({},403);
    const target=live.find(p=>p.identity===guest&&meta(p).role==="guest");
    const studio=live.find(p=>p.identity==="studio-panel-main"&&meta(p).role==="studio-panel");
    if(!target||!studio||!target.permission?.canPublish)return response({sessions:[]});
    const lease=await readStudioState(mediaRoom);
    if(lease.primaryClientId!==meta(studio).clientId||lease.leaseUntil<=Date.now())return response({sessions:[]});
    // The current signed participant and active studio lease are the authority.
    // remotePcPrincipal validates primary lease for every mode update.
    const outs=[{identity:studio.identity,sid:studio.sid},...live.filter(p=>meta(p).role==="output"&&meta(p).outputTarget===guest&&p.permission?.canSubscribe).map(p=>({identity:p.identity,sid:p.sid}))];
    if(body.action==="mode"&&actor.role==="studio"&&typeof body.enabled==="boolean"&&Number.isSafeInteger(body.revision)&&body.revision>0){
      hybridOutputState.setMode(actor,guest,target.sid,body.enabled,body.revision);return response({ok:true});
    }
    if(body.action==="poll")return response({sessions:hybridOutputState.poll(actor,guest,target.sid,studio.sid,outs)});
    if(body.action==="signal"&&typeof body.id==="string"&&["offer","answer"].includes(body.kind)){
      hybridOutputState.signal(actor,guest,target.sid,studio.sid,body.id,body.kind,body.sdp);return response({ok:true});
    }
    return response({},403);
  }catch{return response({},403);}
}
