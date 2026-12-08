"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Room } from "livekit-client";
import { startHybridOutputClient, hybridOutputRequest, HybridOutputHttpError, type HybridOutputController } from "./hybrid-output-client";
import type { DirectMediaReason, DirectMediaStatus } from "./hybrid-media-peer";
import { hybridExperimentEnabled } from "./hybrid-feature";
export { hybridExperimentEnabled } from "./hybrid-feature";
export type HybridView = { state: DirectMediaStatus; stream?: MediaStream; reason?: DirectMediaReason };
export const emptyHybridViews: Record<string, HybridView> = {};
type Scope={studioId:string;roomName:string;token?:string;role:"studio"|"guest";identity?:string};
export function useHybridMedia(room: Room, authorized: boolean, scope:Scope) {
  const [enabled, setEnabled] = useState(false);
  const [views, setViews] = useState<Record<string, HybridView>>(emptyHybridViews);
  const [audioReady, setAudioReady] = useState<Record<string,boolean>>({});
  const onAudioSelected = useCallback((identity:string,ready:boolean) => setAudioReady(previous => previous[identity] === ready ? previous : {...previous,[identity]:ready}), []);
  const authority=useRef(authorized);authority.current=authorized;
  const latest=useRef(scope);latest.current=scope;
  const guestController=useRef<HybridOutputController|undefined>(undefined);
  type Controller={stop:()=>void;stopPeer:()=>void;retry:()=>void;failed:boolean;timer?:ReturnType<typeof setTimeout>};
  const controllers=useRef(new Map<string,Controller>());
  const revision=useRef(Date.now());
  const update=useCallback((identity:string,state:DirectMediaStatus,stream?:MediaStream,reason?:DirectMediaReason)=>{
    if(state!=="direct")setAudioReady(previous=>({...previous,[identity]:false}));
    setViews(previous=>({...previous,[identity]:{state,stream,reason}}));
    const active=controllers.current.get(identity);
    if(active&&(state==="direct"||state==="fallback"))clearTimeout(active.timer);
    if(active&&state==="fallback"){
      active.failed=true;active.stopPeer();

    }
  },[]);
  useEffect(()=>{setEnabled(hybridExperimentEnabled(window.location.hostname));},[]);
  useEffect(()=>{
    if(!enabled||!authorized||!scope.token){setViews(emptyHybridViews);return;}
    let alive=true;
    const current=()=>alive&&authority.current;
    const serverScope={studioId:scope.studioId,room:scope.roomName,token:()=>latest.current.token};
    const guestStop=scope.role==="guest"&&scope.identity?startHybridOutputClient(room,serverScope,"guest",()=>latest.current.identity||"",current,undefined,(...args)=>{if(current())update(...args);}):undefined;
    guestController.current=guestStop;
    return()=>{alive=false;guestController.current=undefined;guestStop?.();const entries=[...controllers.current.values()];controllers.current.clear();for(const entry of entries){clearTimeout(entry.timer);entry.stop();}setViews(emptyHybridViews);setAudioReady({});};
  },[room,enabled,authorized,scope.studioId,scope.roomName,scope.role,scope.identity,!!scope.token,update]);
  const start=useCallback((identity:string)=>{
    if(!enabled||!authority.current||latest.current.role!=="studio"||!latest.current.token)return;
    const previous=controllers.current.get(identity);
    if(previous){if(previous.failed)previous.retry();return;}
    update(identity,"preparing");
    const serverScope={studioId:latest.current.studioId,room:latest.current.roomName,token:()=>latest.current.token};
    const attempt=crypto.randomUUID();
    let peerStop:HybridOutputController|undefined,heartbeat:ReturnType<typeof setInterval>|undefined,lastModeConfirmed=Date.now(),retrying=false;
    const entry:Controller={failed:false,stopPeer:()=>{peerStop?.();peerStop=undefined;},stop:()=>{
      entry.stopPeer();clearInterval(heartbeat);
      void hybridOutputRequest(room,serverScope,identity,{action:"mode",enabled:false,revision:++revision.current}).catch(()=>{});
    },retry:()=>{
      if(!current()||retrying||!entry.failed)return;
      retrying=true;entry.stopPeer();entry.failed=false;update(identity,"preparing");
      clearTimeout(entry.timer);entry.timer=setTimeout(()=>update(identity,"fallback",undefined,"answer-timeout"),30000);
      void hybridOutputRequest(room,serverScope,identity,{action:"retry-studio"}).then(result=>{
        if(!current())return;
        if(result.ok!==true){update(identity,"fallback",undefined,"signal-mode");return;}
        if(!entry.failed)launchPeer();
      }).catch(error=>{if(current())update(identity,"fallback",undefined,error instanceof HybridOutputHttpError&&error.status===403?"signal-auth":"signal-http");}).finally(()=>{retrying=false;});
    },timer:setTimeout(()=>update(identity,"fallback",undefined,"answer-timeout"),30000)};
    controllers.current.set(identity,entry);
    const current=()=>authority.current&&controllers.current.get(identity)===entry;
    const failMode=(reason:DirectMediaReason)=>{update(identity,"fallback",undefined,reason);controllers.current.delete(identity);entry.stop();};
    const launchPeer=()=>{if(!peerStop&&!entry.failed)peerStop=startHybridOutputClient(room,serverScope,"studio",()=>identity,current,undefined,(...args)=>{if(current())update(...args);});};
    const refresh=async()=>{
      if(!current())return;
      try{
        const result=await hybridOutputRequest(room,serverScope,identity,{action:"mode",enabled:true,attempt,revision:++revision.current});
        if(!current())return;
        if(result.ok!==true){failMode("signal-mode");return;}
        lastModeConfirmed=Date.now();
        if(!retrying)launchPeer();
      }catch(error){
        if(current()&&(error instanceof HybridOutputHttpError&&error.status===403||Date.now()-lastModeConfirmed>=10000))failMode(error instanceof HybridOutputHttpError&&error.status===403?"signal-auth":"signal-http");
      }
    };
    void refresh();heartbeat=setInterval(()=>void refresh(),4000);
  },[room,enabled,update]);
  const stop=useCallback((identity:string)=>{
    if(latest.current.role==="guest"){guestController.current?.reject(identity);}
    const entry=controllers.current.get(identity);controllers.current.delete(identity);if(entry){clearTimeout(entry.timer);entry.stop();}
    update(identity,"fallback");
  },[update]);
  const playbackFailed=useCallback((identity:string)=>{
    if(latest.current.role==="guest")guestController.current?.reject(identity,"playback");
    update(identity,"fallback",undefined,"playback");
  },[update]);
  const activeViews=enabled&&authorized?views:emptyHybridViews;
  const selectedAudio=Object.fromEntries(Object.entries(audioReady).filter(([identity,ready])=>ready&&activeViews[identity]?.state==="direct"));
  const fail=useCallback((identity:string,reason:DirectMediaReason)=>update(identity,"fallback",undefined,reason),[update]);
  return {enabled:enabled&&authorized,views:activeViews,selectedAudio,onAudioSelected,start,stop,fail,playbackFailed};
}

export function hybridFailureMessage(reason?:DirectMediaReason):string {
  switch(reason){
    case "gather-timeout": return "ICE: не завершён сбор кандидатов";
    case "answer-timeout": return "Сигналинг: нет ответа второго участника";
    case "connect-timeout": return "ICE/DTLS: прямой маршрут не установился";
    case "signal-auth": return "HTTPS сигналинг: отказ в авторизации (403)";
    case "signal-http": return "HTTPS сигналинг: запрос не выполнен";
    case "signal-mode": return "Сервер не подтвердил режим P2P";
    case "media-timeout": return "Соединение есть, нет подтверждённого декодирования";
    case "ice": return "ICE: соединение потеряно";
    case "relay": return "Прямой маршрут недоступен (TURN)";
    case "stalled": return "Остановилось декодирование";
    case "playback": return "Ошибка воспроизведения прямого потока";
    case "permission": return "Источник или права изменились";
    case "negotiation": return "Не удалось согласовать соединение";
    case "timeout": return "Истекло время подготовки";
    default: return "";
  }
}
