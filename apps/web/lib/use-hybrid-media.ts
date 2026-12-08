"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Room } from "livekit-client";
import { startHybridOutputClient } from "./hybrid-output-client";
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
  const guestController=useRef<(()=>void)|undefined>(undefined);
  const controllers=useRef(new Map<string,{stop:()=>void;timer?:ReturnType<typeof setTimeout>}>());
  const update=useCallback((identity:string,state:DirectMediaStatus,stream?:MediaStream,reason?:DirectMediaReason)=>{
    if(state!=="direct")setAudioReady(previous=>({...previous,[identity]:false}));
    setViews(previous=>({...previous,[identity]:{state,stream,reason}}));
    const active=controllers.current.get(identity);
    if(active&&(state==="direct"||state==="fallback"))clearTimeout(active.timer);
    if(active&&state==="fallback"){controllers.current.delete(identity);active.stop();}
  },[]);
  useEffect(()=>{setEnabled(hybridExperimentEnabled(window.location.hostname));},[]);
  useEffect(()=>{
    if(!enabled||!authorized||!scope.token){setViews(emptyHybridViews);return;}
    let alive=true;
    const current=()=>alive&&authority.current;
    const serverScope={studioId:scope.studioId,room:scope.roomName,token:()=>latest.current.token};
    const guestStop=scope.role==="guest"&&scope.identity?startHybridOutputClient(room,serverScope,"guest",()=>latest.current.identity||"",current,undefined,(...args)=>{if(current())update(...args);}):undefined;
    guestController.current=guestStop;
    return()=>{alive=false;guestController.current=undefined;guestStop?.();for(const entry of controllers.current.values()){clearTimeout(entry.timer);entry.stop();}controllers.current.clear();setViews(emptyHybridViews);setAudioReady({});};
  },[room,enabled,authorized,scope.studioId,scope.roomName,scope.role,scope.identity,!!scope.token,update]);
  const start=useCallback((identity:string)=>{
    if(!enabled||!authority.current||latest.current.role!=="studio"||!latest.current.token||controllers.current.has(identity))return;
    update(identity,"preparing");
    const serverScope={studioId:latest.current.studioId,room:latest.current.roomName,token:()=>latest.current.token};
    const stop=startHybridOutputClient(room,serverScope,"studio",()=>identity,()=>authority.current,undefined,update);
    const timer=setTimeout(()=>update(identity,"fallback",undefined,"answer-timeout"),30000);
    controllers.current.set(identity,{stop,timer});
  },[room,enabled,update]);
  const stop=useCallback((identity:string)=>{
    if(latest.current.role==="guest"){const guestStop=guestController.current;guestController.current=undefined;guestStop?.();}
    const entry=controllers.current.get(identity);controllers.current.delete(identity);if(entry){clearTimeout(entry.timer);entry.stop();}
    update(identity,"fallback");
  },[update]);
  const activeViews=enabled&&authorized?views:emptyHybridViews;
  const selectedAudio=Object.fromEntries(Object.entries(audioReady).filter(([identity,ready])=>ready&&activeViews[identity]?.state==="direct"));
  const fail=useCallback((identity:string,reason:DirectMediaReason)=>update(identity,"fallback",undefined,reason),[update]);
  return {enabled:enabled&&authorized,views:activeViews,selectedAudio,onAudioSelected,start,stop,fail};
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
    case "permission": return "Источник или права изменились";
    case "negotiation": return "Не удалось согласовать соединение";
    case "timeout": return "Истекло время подготовки";
    default: return "";
  }
}
