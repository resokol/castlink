import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { RoomServiceClient, TrackSource } from "livekit-server-sdk";
import { isSuperAdmin } from "@/lib/super-admin-access";
import { readNodeRoomInventory, readRooms, updateRooms } from "@/lib/room-store";
import { sameOrigin } from "@/lib/access";
import { mediaRoomName,defaultStudioId,validateStudioId } from "@/lib/studio-scope";
import { validPublicRoomName } from "@/lib/public-room-name";
import { readStudioState } from "@/lib/studio-control";
import { liveGuestPublisherRates } from "@/lib/live-telemetry-cache";
import { selectedOutputRates } from "@/lib/transport-diagnostics-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store, max-age=0" };
const response=(body:unknown,status=200)=>NextResponse.json(body,{status,headers});
const lk=()=>new RoomServiceClient(process.env.LIVEKIT_SERVER_URL||"http://127.0.0.1:7880",process.env.LIVEKIT_API_KEY,process.env.LIVEKIT_API_SECRET);
export async function GET(request: NextRequest) {
  try {
    if (!(await isSuperAdmin(request))) return response({error:"Недостаточно прав"},403);
    const inventory=(await readNodeRoomInventory()).map(({studioId,name})=>({studioId,name}));
    if(request.nextUrl?.searchParams.get("live")!=="1")return response({rooms:inventory});
    const client=lk(),active=new Set((await client.listRooms()).map(r=>r.name));
    // Query only configured active rooms, with bounded concurrency. No media control.
    const rooms=[];
    for(let i=0;i<inventory.length;i+=8)rooms.push(...await Promise.all(inventory.slice(i,i+8).map(async r=>{
      const key=mediaRoomName(r.studioId,r.name);
      const participants=active.has(key)?await client.listParticipants(key):[];
      const direct=selectedOutputRates(key,[],()=>true).filter(rate=>rate.route==="P2P");
      const casters=participants.filter(p=>{try{return JSON.parse(p.metadata||"{}").role==="guest"&&p.identity.startsWith("guest-");}catch{return false;}}).map(p=>{
        const video=p.tracks.find(t=>t.source===TrackSource.CAMERA&&!t.muted)?.sid,audio=p.tracks.find(t=>t.source===TrackSource.MICROPHONE&&!t.muted)?.sid;
        const rates=liveGuestPublisherRates(key,p.identity,{video,audio});
        const outputs=direct.filter(rate=>rate.participant===p.identity&&rate.trackSid===video).map(rate=>rate.kbps);
        return {name:p.name||p.identity,...rates,p2pVideoKbps:outputs.length?outputs:null};
      });
      return {...r,connections:participants.length,casters};
    })));
    return response({rooms});
  }catch{return response({error:"Список комнат сервера недоступен"},503);}
}
export async function POST(request:NextRequest){
  try{
    if(!sameOrigin(request)||!(await isSuperAdmin(request)))return response({error:"Недостаточно прав"},403);
    const raw=await request.text();if(raw.length>4096)return response({error:"Слишком большой запрос"},413);
    const body=JSON.parse(raw),studioId=validateStudioId(body.studioId),name=typeof body.name==="string"?body.name.trim():"";
    if(!name||name.length>100||!validPublicRoomName(name)||!["create","delete"].includes(body.action))return response({error:"Некорректная комната или действие"},400);
    const inventory=await readNodeRoomInventory();
    if(studioId!==defaultStudioId()&&!inventory.some(r=>r.studioId===studioId))return response({error:"Студия не найдена"},404);
    if(body.action==="create"){
      await updateRooms(current=>{if(current.some(r=>r.name===name))throw Error("Комната уже существует");return [...current,{name,guestInviteVersion:randomUUID(),viewerAccessVersion:randomUUID(),outputAccessVersion:randomUUID()}];},studioId);
      return response({ok:true});
    }
    if(body.confirm!==name)return response({error:"Подтвердите удаление комнаты"},400);
    const key=mediaRoomName(studioId,name),studio=await readStudioState(key),client=lk();
    if(studio.primaryClientId&&studio.leaseUntil>Date.now()||(await client.listRooms([key])).length&&(await client.listParticipants(key)).length)return response({error:"Нельзя удалить активную комнату. Сначала отключите участников."},409);
    const before=(await readRooms(studioId)).find(r=>r.name===name);if(!before)return response({error:"Комната не найдена"},404);
    await updateRooms(current=>{
      if(current.length<2)throw Error("Нельзя удалить последнюю комнату");
      if(JSON.stringify(current.find(r=>r.name===name))!==JSON.stringify(before))throw Error("Комната изменилась. Обновите список.");
      return current.filter(r=>r.name!==name);
    },studioId);
    return response({ok:true});
  }catch(error){return response({error:error instanceof Error&&["Комната уже существует","Нельзя удалить последнюю комнату","Комната изменилась. Обновите список."].includes(error.message)?error.message:"Не удалось изменить комнату"},409);}
}
