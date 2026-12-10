"use client";
import { Room, Track } from "livekit-client";
import { HybridMediaPeer,type DirectMediaTracks,type DirectMediaKind,type DirectMediaReason,type DirectMediaStatus } from "./hybrid-media-peer";
import { sessionHttpBearer } from "./session-http-bearer";
import { guestVideoBitrate } from "./video-quality";
import {cacheDirectStats,clearDirectStats,directSampler,type TransportSnapshot} from "./transport-diagnostics";
import { hybridExperimentEnabled } from "./hybrid-feature";

export type HybridOutputScope={studioId:string;room:string;token:()=>string|undefined};
type Negotiation={id:string;guestSid:string;outputSid:string;outputIdentity:string;offer?:string;answer?:string;failure?:DirectMediaReason;guestCandidates?:RTCIceCandidateInit[];outputCandidates?:RTCIceCandidateInit[]};
export class HybridOutputHttpError extends Error { constructor(readonly status:number,readonly reason?:string){super("Direct output HTTP "+status);} }
export async function hybridOutputRequest(room:Room,scope:HybridOutputScope,guest:string,body:Record<string,unknown>,signal?:AbortSignal){
  const token=scope.token(); if(!token||room.state!=="connected")throw Error("Disconnected");
  const request=new AbortController(),cancel=()=>request.abort();
  if(signal?.aborted)cancel();else signal?.addEventListener("abort",cancel,{once:true});
  const timer=setTimeout(cancel,4000);
  const sid=room.localParticipant.sid;
  const payload=JSON.stringify({...body,studioId:scope.studioId,room:scope.room,guest,sid});
  try{
    let bearer=sessionHttpBearer(token);
    for(let attempt=0;attempt<2;attempt++){
      const r=await fetch("/api/hybrid-output",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+bearer},body:payload,cache:"no-store",signal:request.signal});
      if(r.ok)return await r.json();
      const error=await r.json().catch(()=>({}));
      const reason=typeof error.error==="string"?error.error:undefined;
      const latest=sessionHttpBearer(token);
      // Only an authority rejection before the operation was executed can be
      // retried, and only with an already accepted newer credential in the
      // same live session. Never retry a revoked/unchanged credential here.
      if(attempt===0&&(r.status===401||r.status===403&&reason==="authority")&&latest!==bearer&&scope.token()===token&&room.state==="connected"&&room.localParticipant.sid===sid&&!request.signal.aborted){bearer=latest;continue;}
      throw new HybridOutputHttpError(r.status,reason);
    }
    throw Error("Direct output authorization retry exhausted");
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",cancel);}
}
const kinds=["video","audio"] as const;
const sources={video:Track.Source.Camera,audio:Track.Source.Microphone} as const;
const config={bundlePolicy:"max-bundle" as const,iceServers:[{urls:"stun:turn.node2.castlink.ru:3478"}]};
function publicationTracks(room:Room):DirectMediaTracks{
  const local=room.localParticipant,tracks:DirectMediaTracks={};
  for(const kind of kinds){
    const pub=local.getTrackPublication(sources[kind]),track=pub?.track?.mediaStreamTrack;
    if(local.permissions?.canPublish&&(!local.permissions.canPublishSources?.length||local.permissions.canPublishSources.includes(Track.sourceToProto(sources[kind])))&&track?.readyState==="live"&&!pub?.isMuted)tracks[kind]=track;
  }
  return tracks;
}
export type HybridOutputController = (()=>void)&{reject:(identity?:string,reason?:DirectMediaReason)=>void};
export function startHybridOutputClient(room:Room,scope:HybridOutputScope,role:"guest"|"output"|"studio",guestIdentity:()=>string,authorized:()=>boolean,onStream?:(stream?:MediaStream)=>void,onMonitor?:(identity:string,state:DirectMediaStatus,stream?:MediaStream,reason?:DirectMediaReason)=>void,diagnostics?:()=>TransportSnapshot):HybridOutputController{
  if(!hybridExperimentEnabled(location.hostname))return Object.assign(()=>{},{reject:()=>{}});
  const abort=new AbortController(),peers=new Map<string,{peer:HybridMediaPeer;accepted:boolean;tracks:DirectMediaTracks;sourceSid:string;outputSid:string;localIce:RTCIceCandidateInit[];sentIce:number;remoteIce:number;descriptionSent:boolean}>(),seen=new Set<string>();
  let timer:ReturnType<typeof setTimeout>|undefined,lastConfirmed=0,lastDiagnostic=0,denials=0;
  let blockedAuthority:{bearer:string;sid:string}|undefined;
  const request=(body:Record<string,unknown>)=>hybridOutputRequest(room,scope,guestIdentity(),body,abort.signal);
  const close=(id:string,reason?:DirectMediaReason,reportFailure=true)=>{const s=peers.get(id);if(!s)return;peers.delete(id);const detail=reason?(s.peer.failureDetail||s.peer.describeFailure()):undefined;s.peer.close();if(role!=="guest")clearDirectStats(room,guestIdentity());if(role==="output")onStream?.();if(reason&&reportFailure&&!abort.signal.aborted)void hybridOutputRequest(room,scope,guestIdentity(),{action:"failure",id,reason,detail}).catch(()=>{});if(role==="studio"&&!abort.signal.aborted)onMonitor?.(guestIdentity(),"fallback",undefined,reason);if(role==="guest"&&s.outputSid===room.remoteParticipants.get("studio-panel-main")?.sid)onMonitor?.("studio-panel-main","fallback",undefined,reason);};
  const clear=(reason?:DirectMediaReason,reportFailure=true)=>{for(const id of peers.keys())close(id,reason,reportFailure);};
  const allowed=()=>!abort.signal.aborted&&authorized()&&room.state==="connected";

  async function poll(){
    let delay=1000;
    const attempted={bearer:sessionHttpBearer(scope.token()),sid:room.localParticipant.sid};
    try{
      if(!allowed()||!guestIdentity()){clear();return;}
      if(blockedAuthority){
        if(blockedAuthority.bearer===attempted.bearer&&blockedAuthority.sid===attempted.sid)return;
        blockedAuthority=undefined;denials=0;
      }
      let diagnostic:TransportSnapshot|undefined;
      if(role==="output"&&diagnostics&&Date.now()-lastDiagnostic>=1800){lastDiagnostic=Date.now();try{diagnostic=diagnostics();}catch{}}
      const data=await request({action:"poll",...(diagnostic?{diagnostic}:{})});if(!allowed())return;lastConfirmed=Date.now();denials=0;
      const sessions=(data.sessions||[]) as Negotiation[];
      const ids=new Set(sessions.map(s=>s.id));
      for(const id of peers.keys())if(!ids.has(id))close(id);
      for(const session of sessions){
        if(session.failure){
          if(role==="studio"){onMonitor?.(guestIdentity(),"fallback",undefined,session.failure);return;}
          close(session.id);
          continue;
        }
        const current=peers.get(session.id);
        if(current){
          if(role==="guest"&&!current.accepted&&session.answer){current.accepted=true;void current.peer.accept({type:"answer",sdp:session.answer}).catch(()=>close(session.id,"negotiation"));}
          if(role!=="guest"||current.accepted){
            const remote=role==="guest"?session.outputCandidates:session.guestCandidates;
            if(remote)for(const candidate of remote.slice(current.remoteIce)){
              current.remoteIce++;
              void current.peer.addRemoteCandidate(candidate).catch(()=>close(session.id,"negotiation"));
            }
          }
          if(current.descriptionSent&&current.sentIce<current.localIce.length){
            const batch=current.localIce.slice(current.sentIce,current.sentIce+8);
            try{
              await request({action:"candidates",id:session.id,candidates:batch});current.sentIce+=batch.length;
            }catch(error){
              // An expired/failed receiver negotiation must not tear down unrelated peers.
              if(error instanceof HybridOutputHttpError&&error.status===403)close(session.id,"signal-auth");
              // Transient upload failures retry the idempotent candidate batch at the next poll.
            }
          }
          continue;
        }
        if(seen.has(session.id)||seen.size>=4096||role!=="guest"&&!session.offer)continue;
        const localSid=room.localParticipant.sid;
        const remoteIdentity=role==="guest"?session.outputIdentity:guestIdentity();
        const remoteSid=role==="guest"?session.outputSid:session.guestSid;
        // HTTP can observe a new LiveKit participant before the browser roster.
        // Do not consume this negotiation until both exact SIDs are visible.
        if(localSid!==(role==="guest"?session.guestSid:session.outputSid)||room.remoteParticipants.get(remoteIdentity)?.sid!==remoteSid)continue;
        seen.add(session.id);
        try {
        const tracks=role==="output"?{}:publicationTracks(room);
        const monitor=role==="studio"||role==="guest"&&remoteIdentity==="studio-panel-main";
        const expected=():DirectMediaKind[]=>role==="guest"&&!monitor?[]:kinds.filter(kind=>{const p=room.remoteParticipants.get(remoteIdentity)?.getTrackPublication(sources[kind]);return !!p&&!p.isMuted;});
        const sourceSignature=()=>JSON.stringify(expected().map(kind=>[kind,room.remoteParticipants.get(remoteIdentity)?.getTrackPublication(sources[kind])?.trackSid]));
        const signature=sourceSignature();
        const localIce:RTCIceCandidateInit[]=[];
        const sampleDirect=directSampler();
        const peer=new HybridMediaPeer({configuration:config,expected,...(role!=="guest"?{onStats:(report:RTCStatsReport)=>cacheDirectStats(room,guestIdentity(),sampleDirect(report))}:{}),onIceCandidate:c=>{
          if(localIce.length<64)localIce.push({candidate:c.candidate,sdpMid:c.sdpMid??null,sdpMLineIndex:c.sdpMLineIndex??null,usernameFragment:c.usernameFragment??null});
        },...(role==="guest"?{videoMaxBitrate:guestVideoBitrate(room.localParticipant.metadata)*1000,videoPreview:remoteIdentity==="studio-panel-main"}:{}),allowed:()=>allowed()&&Date.now()-lastConfirmed<6000&&room.localParticipant.sid===localSid&&room.remoteParticipants.get(remoteIdentity)?.sid===remoteSid&&sourceSignature()===signature&&kinds.every(kind=>role==="output"||publicationTracks(room)[kind]===tracks[kind]),onStatus:(state,reason)=>{if(state==="direct"){if(role==="output")onStream?.(peer.stream);if(monitor)onMonitor?.(remoteIdentity,"direct",peer.stream);}if(state==="fallback")close(session.id,reason);}});
        const entry={peer,accepted:false,tracks,sourceSid:session.guestSid,outputSid:session.outputSid,localIce,sentIce:0,remoteIce:0,descriptionSent:false};
        peers.set(session.id,entry);
        if(monitor)onMonitor?.(remoteIdentity,"preparing");
        const negotiation=role==="guest"?peer.offer(tracks):peer.answer({type:"offer",sdp:session.offer},tracks);
        void negotiation.then(async desc=>{if(peers.has(session.id)){await request({action:"signal",id:session.id,kind:role==="guest"?"offer":"answer",sdp:desc.sdp});entry.descriptionSent=true;}}).catch(error=>close(session.id,error instanceof HybridOutputHttpError?error.status===403?"signal-auth":"signal-http":"negotiation"));
        } catch {
          if(role==="guest")void request({action:"failure",id:session.id,reason:"negotiation"}).catch(()=>{});
          if(role==="studio"){onMonitor?.(guestIdentity(),"fallback",undefined,"negotiation");return;}
        }
      }
    }catch(error){
      // Revoke immediately on authority denial; a brief network error does not
      // discard a healthy peer. The existing six-second confirmed lease still fences it.
      if(error instanceof HybridOutputHttpError&&(error.status===401||error.status===403)){
        // Fail closed now and avoid multiplying a global authorization rejection
        // into one failure POST per peer. Recheck with bounded backoff.
        delay=Math.min(30000,1000*2**Math.min(++denials,5));
        if(denials>=3&&(error.status===401||["authority","role","origin"].includes(error.reason||""))){
          // Do not keep hitting the server with the same refused credential.
          // A locally observed accepted renewal or new live SID permits a
          // fresh request, which still undergoes all server-side checks.
          blockedAuthority=attempted;delay=1000;
        }
        clear("signal-auth",false);if(role==="studio")onMonitor?.(guestIdentity(),"fallback",undefined,"signal-auth");
      }else if(Date.now()-lastConfirmed>=6000&&peers.size){
        clear("signal-http");if(role==="studio")onMonitor?.(guestIdentity(),"fallback",undefined,"signal-http");
      }
    }
    finally{if(!abort.signal.aborted)timer=setTimeout(()=>void poll(),delay);}
  }
  void poll();
  return Object.assign(()=>{abort.abort();clearTimeout(timer);clear();},{reject:(identity?:string,reason:DirectMediaReason="permission")=>{
    for(const [id,entry] of peers)if(role!=="guest"||room.remoteParticipants.get(identity||"studio-panel-main")?.sid===entry.outputSid)close(id,reason);
  }});
}
