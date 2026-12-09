"use client";
import { remotePcOutputMatches } from '@/lib/remote-pc-sources';
import { Suspense, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { ConnectionState, DisconnectReason, Room, RoomEvent, Track, VideoQuality, type Participant, type RemoteParticipant, type RemoteTrack, type TrackPublication } from "livekit-client";
import { reportBrowserError } from "@/lib/browser-errors";
import { createOutputTrackBindings } from "@/lib/output-track-bindings";
import { createSlotOutputController, type SlotOutputSnapshot } from "@/lib/slot-output-controller";
import { getLiveKitUrl } from "@/lib/livekit-url";
import { useI18n } from "@/components/I18nProvider";
import { useVideoRotation } from "@/lib/video-rotation";
import styles from "./output.module.css";

const pollIntervalMs = 1000;
type PacketSample = { id: string; timestamp: number; packetAt: number };
type OutputReceiver = {
 track: RemoteTrack;
 sample?: PacketSample;
 sampling?: boolean;
 stalledRound?: number;
 blocked?: boolean;
};
function Output(){
 const params=useParams<{slotId:string}>(),search=useSearchParams(),{t}=useI18n(),studioId=search.get("studioId")||"studio-default",source=search.get("source")||"camera";
 const video=useRef<HTMLDivElement>(null),audio=useRef<HTMLDivElement>(null),[status,setStatus]=useState("Ожидание кастера"),[blocked,setBlocked]=useState(false),resume=useRef<()=>void>(()=>{});
 const [rotationRoom,setRotationRoom]=useState<Room>(),[rotationTarget,setRotationTarget]=useState<{identity:string;sid:string}|null>(null);
 useVideoRotation(source==="camera"&&rotationTarget?rotationRoom:undefined,rotationTarget?.identity||"",video,source==="camera");
 useEffect(()=>{
  document.documentElement.classList.add("studiolink-output-document");
  const access=new URLSearchParams(window.location.hash.slice(1)).get("access")||"",client=crypto.randomUUID(),room=new Room({adaptiveStream:false,dynacast:false});
  setRotationRoom(room);
  const bindings=createOutputTrackBindings(()=>video.current,()=>audio.current,()=>reportBrowserError("error",new Error("Slot video renderer stalled while RTP decoder advanced; local rebind"))),abort=new AbortController();
  const receivers=new Map<Track.Kind,OutputReceiver>();
  const controller=createSlotOutputController({
   attach(track){
    const attached=bindings.attach(track);
    if(attached&&receivers.get(track.kind)?.track!==track)receivers.set(track.kind,{track});
    return attached;
   },
   detach(track){
    if(receivers.get(track.kind)?.track===track)receivers.delete(track.kind);
    bindings.detach(track);
   },
   clear(){
    receivers.clear();
    bindings.clear();
   },
  });
  let stopped=false,timer:ReturnType<typeof setTimeout>,snapshot:SlotOutputSnapshot|null=null,connectedRoom="",snapshotRoom="",connection:Promise<void>|null=null;
  let authorized=false,switchingRoom=false,interrupted=false,recoveryGeneration=0,receiverRound=0;
  const canPlay=()=>!stopped&&authorized&&!interrupted&&connectedRoom===snapshotRoom&&room.state===ConnectionState.Connected;
  const nativeUnavailable=(track:RemoteTrack)=>track.mediaStreamTrack?.readyState==="ended"||track.mediaStreamTrack?.muted;
  const receiverBlocked=(track:RemoteTrack)=>{
   const receiver=receivers.get(track.kind);
   return nativeUnavailable(track)||receiver?.track===track&&receiver.blocked;
  };
  const playback=(manual=false)=>{
   if(!canPlay())return;
   void bindings.resumeAudio(manual,manual?"manual":"paused").then(state=>{
    if(canPlay()&&state!=="idle")setBlocked(state==="blocked"||state==="failed");
   });
  };
  resume.current=()=>{
   if(!canPlay())return;
   void room.startAudio().catch(()=>undefined);
   playback(true);
  };
  const matchesTarget=(participant:RemoteParticipant|undefined)=>{
   const target=snapshot?.target;
   if(!participant||!target||participant.identity!==target.identity||participant.sid!==target.participantSid)return false;
   let metadata;
   try{metadata=JSON.parse(participant.metadata||"{}");}catch{metadata={};}
   return metadata.admissionId===target.sessionId&&metadata.admissionGeneration===target.generation||
    target.legacy&&metadata.role==="guest"&&metadata.studioId===studioId;
  };
  const reconcile=()=>{
   if(!snapshot||!canPlay())return;
   setStatus(snapshot.phase==="assigned"?"":"Ожидание кастера");
   let nextRotationTarget:{identity:string;sid:string}|null=null,hasTarget=false;
   for(const participant of room.remoteParticipants.values()){
    const target=snapshot.target,match=matchesTarget(participant);
    if(match&&snapshot.phase==="assigned")hasTarget=true;
    if(match&&snapshot.phase==="assigned"&&source==="camera"&&target)nextRotationTarget={identity:participant.identity,sid:participant.sid};
    for(const publication of participant.trackPublications.values()){
     const aliased=source==="screen"&&target&&snapshot.remotePcSource&&snapshot.remotePcSource.owner.sid===target.participantSid&&remotePcOutputMatches(room,target.identity,source,publication,participant,[snapshot.remotePcSource]);
     const wanted=snapshot.phase==="assigned"&&(source==="screen"?!!aliased||!!match&&!snapshot.remotePcSource&&[Track.Source.ScreenShare,Track.Source.ScreenShareAudio].includes(publication.source):!!match&&[Track.Source.Camera,Track.Source.Microphone].includes(publication.source));
     if(wanted)hasTarget=true;
     if(wanted&&publication.kind===Track.Kind.Video)publication.setVideoQuality(VideoQuality.HIGH);
     if(publication.isSubscribed!==wanted)publication.setSubscribed(wanted);
     if(publication.track){
      if(wanted&&!publication.isMuted&&target){
       if(!receiverBlocked(publication.track))controller.trackSubscribed(publication.track,target,snapshot.revision);
      }else controller.trackUnsubscribed(publication.track);
     }
    }
   }
   // ParticipantDisconnected may arrive before the slot snapshot changes. Drop
   // its decoded frame immediately, including tracks absent from the roster.
   if(!hasTarget){controller.clear();setBlocked(false);}
   setRotationTarget(current=>current?.identity===nextRotationTarget?.identity&&current?.sid===nextRotationTarget?.sid?current:nextRotationTarget);
   playback();
  };
  const inspectReceivers=()=>{
   const generation=recoveryGeneration, round=++receiverRound, duringInterruption=interrupted;
   for(const receiver of receivers.values()){
    const {track}=receiver;
    if(nativeUnavailable(track))bindings.detach(track);
    if((!interrupted&&!receiver.blocked)||receiver.sampling||!track.getRTCStatsReport)continue;
    receiver.sampling=true;
    void track.getRTCStatsReport().then(report=>{
     if(stopped||generation!==recoveryGeneration||duringInterruption&&!interrupted||
        receivers.get(track.kind)!==receiver)return;
     let next:PacketSample|undefined;
     let transportId:string|undefined;
     report?.forEach(stat=>{
      if(stat.type==="inbound-rtp"&&(stat.kind||stat.mediaType)===track.kind&&Number.isFinite(stat.timestamp)&&
         Number.isFinite(stat.lastPacketReceivedTimestamp)&&stat.lastPacketReceivedTimestamp>0&&
         (!next||stat.lastPacketReceivedTimestamp>next.packetAt)){
       next={id:stat.id,timestamp:stat.timestamp,packetAt:stat.lastPacketReceivedTimestamp};
       transportId=stat.transportId;
      }
     });
     const transport=transportId?report?.get(transportId):undefined;
     if(["failed","closed"].includes(transport?.iceState)||["failed","closed"].includes(transport?.dtlsState)){
      receiver.blocked=true;
      bindings.detach(track);
      return;
     }
     if(!next)return;
     const previous=receiver.sample;
     if(!previous||next.id!==previous.id||next.packetAt>previous.packetAt){
      receiver.sample=next;
      receiver.stalledRound=undefined;
      if(previous&&next.packetAt>previous.packetAt&&receiver.blocked){
       receiver.blocked=false;
       reconcile();
      }
     }else if(duringInterruption&&next.timestamp-previous.timestamp>=pollIntervalMs&&
              previous.timestamp-previous.packetAt>=0&&previous.timestamp-previous.packetAt<=pollIntervalMs){
      receiver.stalledRound=round;
      // Both exact receivers must have received packets recently and now have
      // stalled together. A sparse sender alone is not evidence of transport loss.
      const owned=[...receivers.values()];
      if(owned.length===2&&owned.every(current=>current.stalledRound===round)){
       for(const current of owned){current.blocked=true;bindings.detach(current.track);}
      }
     }
    }).catch(()=>undefined).finally(()=>{receiver.sampling=false;});
   }
  };
  const unsubscribed=(track:RemoteTrack)=>controller.trackUnsubscribed(track);
  const clearOutput=()=>{setRotationTarget(null);controller.clear();setBlocked(false);};
  const rosterChanged=()=>{
   if(stopped)return;
   if(canPlay()){reconcile();return;}
   const target=snapshot?.target;
   if(!target)return;
   const owner=room.remoteParticipants.get(target.identity);
   const alias=snapshot?.remotePcSource;
   const helper=alias&&room.remoteParticipants.get(alias.helper.identity);
   if(!matchesTarget(owner)||alias&&helper?.sid!==alias.helper.sid)clearOutput();
  };
  const muted=(publication:TrackPublication,participant:Participant)=>{
   const remote=room.remoteParticipants.get(participant.identity);
   const current=remote?.sid===participant.sid?remote?.trackPublications.get(publication.trackSid):undefined;
   if(current?.isMuted&&current.track)unsubscribed(current.track);
   reconcile();
  };
  const signalReconnecting=()=>{
   if(stopped)return;
   if(!interrupted){
    // A request started before this interruption cannot verify the recovered feed.
    interrupted=true;
    recoveryGeneration++;
    authorized=false;
    for(const receiver of receivers.values()){receiver.sample=undefined;receiver.stalledRound=undefined;}
    inspectReceivers();
   }
   setStatus("Переподключение…");
  };
  const reconnecting=()=>{
   if(stopped)return;
   signalReconnecting();
   rosterChanged();
   inspectReceivers();
  };
  const reconnected=()=>{
   inspectReceivers();
   interrupted=false;
   rosterChanged();
  };
  const disconnected=(reason?:DisconnectReason)=>{
   if(stopped||reason===DisconnectReason.CLIENT_INITIATED&&switchingRoom)return;
   if(reason===DisconnectReason.CLIENT_INITIATED||reason===DisconnectReason.PARTICIPANT_REMOVED||
      reason===DisconnectReason.ROOM_DELETED||reason===DisconnectReason.DUPLICATE_IDENTITY){
    stopped=true;
    abort.abort();
    clearTimeout(timer);
    clearOutput();
    setStatus("Ссылка выхода недействительна");
    return;
   }
   signalReconnecting();
   clearOutput();
  };
  room.on(RoomEvent.TrackSubscribed,reconcile).on(RoomEvent.TrackPublished,reconcile).on(RoomEvent.ParticipantConnected,rosterChanged).on(RoomEvent.ParticipantDisconnected,rosterChanged).on(RoomEvent.ParticipantMetadataChanged,rosterChanged).on(RoomEvent.TrackUnsubscribed,unsubscribed).on(RoomEvent.TrackMuted,muted).on(RoomEvent.TrackUnmuted,reconcile)
   .on(RoomEvent.SignalReconnecting,signalReconnecting).on(RoomEvent.Reconnecting,reconnecting).on(RoomEvent.Reconnected,reconnected).on(RoomEvent.Disconnected,disconnected);
  const poll=async()=>{
   // vMix/CEF may support AbortController without AbortSignal.any or timeout.
   inspectReceivers();
   if(canPlay())void bindings.inspectVideoPlayback();
   const generation=recoveryGeneration;
   const request=new AbortController(),cancel=()=>request.abort(),timeout=setTimeout(cancel,8000);
   abort.signal.addEventListener("abort",cancel,{once:true});
   try{
   const response=await fetch(`/api/caster-slot-output?${new URLSearchParams({studioId,slot:params.slotId,source,client})}`,{cache:"no-store",signal:request.signal,headers:{"x-castlink-slot-access":access}});
   if(stopped)return;
   if(!response.ok){
    authorized=false;
    clearOutput();
    const denied=response.status===403||response.status===410;
    setStatus(denied?"Ссылка выхода недействительна":"Выход временно недоступен");
    if(denied){stopped=true;await room.disconnect();}
    return;
   }
   const data=await response.json();
   if(stopped||request.signal.aborted||generation!==recoveryGeneration)return;
   if(snapshot&&data.snapshot.revision<snapshot.revision)return;
   snapshot=data.snapshot;
   snapshotRoom=data.room;
   controller.applySnapshot(data.snapshot);
   if(connectedRoom!==snapshotRoom)clearOutput();
   authorized=true;
   if(connectedRoom!==data.room||room.state===ConnectionState.Disconnected){
    if(!connection){
     connection=(async()=>{
      if(room.state!==ConnectionState.Disconnected){
       switchingRoom=true;
       try{await room.disconnect();}finally{switchingRoom=false;}
      }
      if(stopped)return;
      await room.connect(getLiveKitUrl(),data.token,{autoSubscribe:false,subscriberAllowPause:false});
      connectedRoom=data.room;
      interrupted=false;
     })().finally(()=>{connection=null;});
    }
    await connection;
   }
   reconcile();
  }catch{
   if(!stopped){authorized=false;clearOutput();setStatus("Выход временно недоступен");}
  }finally{
   clearTimeout(timeout);
   abort.signal.removeEventListener("abort",cancel);
   if(!stopped)timer=setTimeout(poll,pollIntervalMs);
  }};
  void poll();return()=>{stopped=true;setRotationTarget(null);setRotationRoom(undefined);abort.abort();clearTimeout(timer);controller.dispose();room.removeAllListeners();document.documentElement.classList.remove("studiolink-output-document");void (connection||Promise.resolve()).catch(()=>undefined).then(()=>room.disconnect());};
 },[studioId,params.slotId,source]);
 return <main className={`slot-output ${styles.output}`} data-castlink-clean-output="slot"><div ref={video} className="slot-output-video"/><div ref={audio}/>{status&&<p className={`slot-output-status ${status==="Ожидание кастера"||status==="Переподключение…"?styles.status:""}`} role="status">{t(status)}</p>}{blocked&&<button className="slot-output-audio" onClick={()=>resume.current()}>{t("Включить звук")}</button>}</main>;
}
export default function SlotOutputPage(){return <Suspense><Output/></Suspense>;}
