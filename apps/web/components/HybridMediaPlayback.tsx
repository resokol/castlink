"use client";
import {noteSelectedVideo} from "@/lib/transport-diagnostics";
import { useEffect, useRef, useState } from "react";
import type { HybridView } from "@/lib/use-hybrid-media";
import { useVideoRotation } from "@/lib/video-rotation";
import type { Room } from "livekit-client";
import type { MonitorPreference } from "@/lib/personal-monitoring";
import { defaultMonitor } from "@/lib/personal-monitoring";

/** Retain SFU video underneath; reveal only a playing, decoded direct camera. */
export function HybridVideo({ room, identity, view, enabled = true, studioImage = false, onFailure }: {room:Room; identity:string; view?:HybridView; enabled?:boolean; studioImage?:boolean; onFailure:(identity:string)=>void}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useVideoRotation(room, identity, ref, studioImage);
  const track = view?.state === "direct" ? view.stream?.getVideoTracks()[0] : undefined;
  useEffect(() => {
    const node = ref.current;
    setPlaying(false);
    if (!node || !track || !enabled) return;
    let active = true;
    node.srcObject = new MediaStream([track]);
    const ready = () => { if(active && node.videoWidth && node.videoHeight) setPlaying(true); };
    const failed = () => { if (active) {setPlaying(false); onFailure(identity);} };
    const muted = () => setPlaying(false);
    node.addEventListener("playing",ready); node.addEventListener("error",failed);
    track.addEventListener("ended",failed); track.addEventListener("mute",muted);
    void node.play().then(ready,failed);
    return () => { active=false; node.removeEventListener("playing",ready);node.removeEventListener("error",failed);track.removeEventListener("ended",failed);track.removeEventListener("mute",muted);node.srcObject=null; };
  }, [track,enabled,identity,onFailure]);
  useEffect(()=>{noteSelectedVideo(room,identity,!!track&&enabled&&playing);return()=>noteSelectedVideo(room,identity,false);},[room,identity,track,enabled,playing]);
  if (!track || !enabled) return null;
  return <video ref={ref} autoPlay playsInline muted aria-label="P2P" style={{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"contain",background:"black",zIndex:1,visibility:playing?"visible":"hidden",pointerEvents:"none"}} />;
}

/** Direct audio is initially muted. The caller hides only the matching SFU
 * microphone renderer after playback succeeds; the SFU subscription stays alive. */
function DirectAudio({identity, track, preference, output, selected, onSelected, onFailure}: {identity:string;track:MediaStreamTrack;preference:MonitorPreference;output?:string;selected:boolean;onSelected:(identity:string,ready:boolean)=>void;onFailure:(identity:string)=>void}) {
  const element=useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const node=element.current;
    if(!node)return;
    let alive=true;
    const fail=()=>{if(alive){node.muted=true;onSelected(identity,false);onFailure(identity);}};
    node.muted=true;node.srcObject=new MediaStream([track]);
    const launch=async()=>{
      if(output&&output!=="default"){
        if(!("setSinkId" in node))throw Error("Audio output selection unavailable");
        await node.setSinkId(output);
      }
      await node.play();
      if(alive)onSelected(identity,true);
    };
    void launch().catch(fail);track.addEventListener("ended",fail);track.addEventListener("mute",fail);node.addEventListener("error",fail);
    return()=>{alive=false;node.muted=true;node.srcObject=null;track.removeEventListener("ended",fail);track.removeEventListener("mute",fail);node.removeEventListener("error",fail);onSelected(identity,false);};
  },[identity,track,output,onSelected,onFailure]);
  useEffect(()=>{if(element.current){element.current.volume=preference.audio?Math.max(0,Math.min(1,preference.volume/100)):0;element.current.muted=!selected;}},[selected,preference.audio,preference.volume]);
  return <audio ref={element} autoPlay muted={!selected} />;
}
export function HybridAudio({views,preferences,output,listenGain=100,selected,onSelected,onFailure}:{views:Record<string,HybridView>;preferences:Record<string,MonitorPreference>;output?:string;listenGain?:number;selected:Record<string,boolean>;onSelected:(identity:string,ready:boolean)=>void;onFailure:(identity:string)=>void}){
  return <div style={{display:"none"}}>{Object.entries(views).map(([identity,view])=>{
    const track=view.state==="direct"?view.stream?.getAudioTracks()[0]:undefined;
    const p=preferences[identity]??defaultMonitor;
    return track&&track.readyState==="live"&&!track.muted&&<DirectAudio key={identity} identity={identity} track={track} preference={{...p,volume:p.volume*listenGain/100}} output={output} selected={!!selected[identity]} onSelected={onSelected} onFailure={onFailure}/>;
  })}</div>;
}
