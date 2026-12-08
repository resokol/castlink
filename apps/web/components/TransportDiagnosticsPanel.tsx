"use client";
import {formatBitrate} from "@/lib/bitrate-format";
import {useEffect,useRef,useState} from "react";
import type {Room} from "livekit-client";
import {hybridOutputRequest} from "@/lib/hybrid-output-client";
import {selectedVideo,transportSnapshot,type TransportRow,type Metric} from "@/lib/transport-diagnostics";
type Row=TransportRow&{name:string};
const fmt=(n:number|null|undefined,unit="",digits=0)=>n==null?"—":n.toFixed(digits)+unit;
const rate=(n:number|null|undefined)=>formatBitrate(n,"ru-RU");
export function TransportDiagnosticsPanel({room,studioId,roomName,token,guests,audio,onClose}:{room:Room;studioId:string;roomName:string;token:string;guests:readonly {identity:string;name:string}[];audio:Record<string,boolean>;onClose:()=>void}){
  const [rows,setRows]=useState<Row[]>([]),[filter,setFilter]=useState("all"),[expanded,setExpanded]=useState(""),[height,setHeight]=useState(250);
  const latest=useRef({token,guests,audio});latest.current={token,guests,audio};
  useEffect(()=>{
    let alive=true,timer:ReturnType<typeof setTimeout>|undefined;const abort=new AbortController();
    async function collect(){
      const start=Date.now(),data=latest.current,targets=data.guests.slice(0,32);
      const groups=await Promise.all(targets.map(async g=>{
        const local:Row={guest:g.identity,name:g.name,output:"studio-panel-main",sample:transportSnapshot(room,g.identity,{video:selectedVideo(room,g.identity),audio:!!data.audio[g.identity]})};
        try{
          const response=await hybridOutputRequest(room,{studioId,room:roomName,token:()=>latest.current.token},g.identity,{action:"diagnostics"},abort.signal);
          const outputs=Array.isArray(response.outputs)?response.outputs as Omit<TransportRow,"guest">[]:[];
          return [local,...outputs.map(o=>({...o,guest:g.identity,name:g.name}))];
        }catch{return [local];}
      }));
      if(!alive)return;setRows(groups.flat());timer=setTimeout(()=>void collect(),Math.max(100,2000-(Date.now()-start)));
    }
    void collect();return()=>{alive=false;abort.abort();clearTimeout(timer);};
  },[room,studioId,roomName]);
  const filtered=rows.filter(r=>filter==="all"||r.sample?.video.route===filter||r.sample?.audio.route===filter);
  const route=(m?:Metric)=><span className={`transport-badge transport-${m?.route==="P2P"?"p2p":m?.route==="SFU"?"sfu":"unknown"}`}>{m?.route??"—"}</span>;
  const id=(r:Row)=>r.guest+":"+r.output;
  const detail=rows.find(r=>id(r)===expanded);
  const outputLabel=(r:Row)=>r.output==="studio-panel-main"?"Студия":`Browser Source ${rows.filter(o=>o.guest===r.guest&&o.output!=="studio-panel-main").findIndex(o=>o.output===r.output)+1}`;
  const ice=(m?:Metric)=>m?.local?`${m.local} ↔ ${m.remote??"—"}`:"—";
  return <section id="studio-transport-diagnostics" className="studio-transport-diagnostics" style={{height:`min(${height}px, 44dvh)`}} aria-label="Диагностика медиатранспорта">
    <div role="separator" aria-label="Изменить высоту панели" aria-orientation="horizontal" tabIndex={0} className="transport-resize" onKeyDown={e=>{if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();setHeight(h=>Math.max(140,Math.min(window.innerHeight*.44,h+(e.key==="ArrowUp"?24:-24))));}}} onPointerDown={e=>{const node=e.currentTarget,y=e.clientY,h=node.parentElement!.getBoundingClientRect().height;node.setPointerCapture(e.pointerId);const move=(ev:PointerEvent)=>setHeight(Math.max(140,Math.min(window.innerHeight*.44,h+y-ev.clientY)));const end=()=>{node.removeEventListener("pointermove",move);node.removeEventListener("pointerup",end);node.removeEventListener("pointercancel",end);};node.addEventListener("pointermove",move);node.addEventListener("pointerup",end);node.addEventListener("pointercancel",end);}} />
    <header><strong>Медиатранспорт</strong><small>{rows.length} маршрутов · обновление ≈ 2 сек · «—» нет свежих данных</small><div className="transport-filters">{[["all","Все"],["P2P","P2P"],["SFU","SFU"]].map(([v,label])=><button type="button" key={v} aria-pressed={filter===v} onClick={()=>setFilter(v)}>{label}</button>)}</div><button type="button" onClick={onClose} aria-label="Свернуть диагностику">−</button></header>
    <div className="transport-table-scroll"><table><thead><tr>{["Источник","Получатель","Видео","Аудио","Разрешение / FPS","Видео / аудио битрейт","RTT","Потери","Фризы"].map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>
    {filtered.map(r=>{const v=r.sample?.video,a=r.sample?.audio;return <tr key={id(r)} className={expanded===id(r)?"selected":""}><td><button type="button" className="transport-row-title" onClick={()=>setExpanded(x=>x===id(r)?"":id(r))}>{r.name}</button></td><td title={r.output}>{outputLabel(r)}</td><td>{route(v)}</td><td>{route(a)}</td><td>{v?.width&&v?.height?`${v.width}×${v.height}`:"—"} / {fmt(v?.fps)}</td><td>{rate(v?.bitrate)} / {rate(a?.bitrate)}</td><td>{fmt(v?.rtt??a?.rtt," мс")}</td><td>{fmt(v?.loss,"%",1)} / {fmt(a?.loss,"%",1)}</td><td>{fmt(v?.freezes)}</td></tr>;})}
    {!filtered.length&&<tr><td colSpan={9}>Нет активных маршрутов с данными</td></tr>}</tbody></table>
    {detail&&<div className="transport-details"><strong>{detail.name} → {outputLabel(detail)}</strong><span>ICE видео: {ice(detail.sample?.video)}</span><span>ICE аудио: {ice(detail.sample?.audio)}</span><span>Джиттер видео / аудио: {fmt(detail.sample?.video.jitter," мс",1)} / {fmt(detail.sample?.audio.jitter," мс",1)}</span><span>Декодировано кадров: {fmt(detail.sample?.video.decoded)}</span><span>Аудиосэмплы: {fmt(detail.sample?.audio.decoded)}</span></div>}
    </div>
  </section>;
}
