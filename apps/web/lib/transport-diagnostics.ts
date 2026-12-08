import type { StreamStat } from "./telemetry-types";
export type Route = "SFU"|"P2P"|"—";
export type Metric = {route:Route; bitrate:number|null; fps:number|null; width:number|null;height:number|null;rtt:number|null;loss:number|null;jitter:number|null;freezes:number|null;local:string|null;remote:string|null;decoded:number|null;codec?:string|null;freezeDuration?:number|null};
export type TransportSnapshot={video:Metric;audio:Metric};
export type TransportRow={guest:string;output:string;sample:TransportSnapshot|null};
const blank=():Metric=>({route:"—",bitrate:null,fps:null,width:null,height:null,rtt:null,loss:null,jitter:null,freezes:null,local:null,remote:null,decoded:null});
const num=(v:unknown):number|null=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1e12?v:null;
// RTCStats.timestamp is an epoch-based DOMHighResTimeStamp in Chromium,
// commonly above 10^12 ms. It is not a displayed metric.
const counter=(v:unknown):number|null=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER?v:null;
const ms=(v:unknown)=>{const n=num(v);return n===null?null:n*1000;};
const codec=(v:unknown)=>typeof v==="string"&&/^(audio|video)\/[a-zA-Z0-9.+_-]{1,32}$/.test(v)?v:null;
const candidate=(v:unknown)=>typeof v==="string"&&["host","srflx","prflx","relay"].includes(v)?v:null;
const inbound=new WeakMap<object,{at:number;streams:StreamStat[]}>();
const direct=new WeakMap<object,Map<string,{at:number;sample:TransportSnapshot}>>();
const selected=new WeakMap<object,Set<string>>();
export function cacheSfuStats(room:object,streams:StreamStat[]){inbound.set(room,{at:Date.now(),streams});}
export function noteSelectedVideo(room:object,identity:string,on:boolean){let ids=selected.get(room);if(!ids){ids=new Set();selected.set(room,ids);}if(on)ids.add(identity);else ids.delete(identity);}
export function selectedVideo(room:object,identity:string){return selected.get(room)?.has(identity)===true;}
export function cacheDirectStats(room:object,identity:string,sample:TransportSnapshot){let m=direct.get(room);if(!m){m=new Map();direct.set(room,m);}m.set(identity,{at:Date.now(),sample});}
export function clearDirectStats(room:object,identity:string){direct.get(room)?.delete(identity);}
export function directSampler(){
  let previous=new Map<string,{time:number;bytes:number;received:number|null;lost:number|null;decoded:number}>();
  return (report:RTCStatsReport):TransportSnapshot=>{
    const result={video:blank(),audio:blank()},next=new Map<string,{time:number;bytes:number;received:number|null;lost:number|null;decoded:number}>();
    report.forEach(s=>{
      const kind=s.kind||s.mediaType;if(s.type!=="inbound-rtp"||s.isRemote||(kind!=="video"&&kind!=="audio"))return;
      const key=String(s.id),time=counter(s.timestamp),bytes=counter(s.bytesReceived),received=counter(s.packetsReceived),lost=counter(s.packetsLost),decoded=counter(kind==="video"?s.framesDecoded:s.totalSamplesReceived);
      const p=previous.get(key);
      if(time!==null&&bytes!==null&&decoded!==null)next.set(key,{time,bytes,received,lost,decoded});
      const transport=report.get(s.transportId),pair=transport?.selectedCandidatePairId?report.get(transport.selectedCandidatePairId):undefined;
      const local=candidate(report.get(pair?.localCandidateId)?.candidateType),remote=candidate(report.get(pair?.remoteCandidateId)?.candidateType);
      const realtime=p&&time!==null&&time>p.time&&time-p.time<6000&&bytes!==null&&bytes>=p.bytes;
      const got=p&&received!==null&&p.received!==null?received-p.received:null,missed=p&&lost!==null&&p.lost!==null?lost-p.lost:null;
      const advancing=!!(realtime&&decoded!==null&&decoded>p!.decoded);
      const metric:Metric={route:pair?.state==="succeeded"&&local&&remote&&local!=="relay"&&remote!=="relay"&&advancing?"P2P":"—",bitrate:realtime?(bytes!-p!.bytes)*8/(time!-p!.time):null,
        fps:num(s.framesPerSecond),width:num(s.frameWidth),height:num(s.frameHeight),rtt:ms(pair?.currentRoundTripTime),loss:realtime&&got!==null&&missed!==null&&got>=0&&missed>=0&&got+missed>0?missed*100/(got+missed):null,jitter:ms(s.jitter),freezes:num(s.freezeCount),local,remote,decoded,codec:codec(report.get(s.codecId)?.mimeType),freezeDuration:num(s.totalFreezesDuration)};
      if(result[kind as "audio"|"video"].route!=="P2P"||metric.route==="P2P")result[kind as "audio"|"video"]=metric;
    });
    previous=next;return result;
  };
}
export function transportSnapshot(room:object,identity:string,routes:{video:boolean;audio:boolean}):TransportSnapshot{
  const sfu=inbound.get(room),p2p=direct.get(room)?.get(identity),now=Date.now();
  const result={video:blank(),audio:blank()};
  for(const kind of ["video","audio"] as const){
    if(routes[kind]){if(p2p&&now-p2p.at<5000)result[kind]=p2p.sample[kind];continue;}
    if(!sfu||now-sfu.at>6500)continue;
    const stat=sfu.streams.find(s=>s.direction==="in"&&s.participant===identity&&s.kind===kind&&s.source===(kind==="video"?"camera":"microphone"));
    if(!stat)continue;
    result[kind]={route:stat.bitrateKbps!==null&&stat.bitrateKbps>0?"SFU":"—",bitrate:stat.bitrateKbps,fps:stat.fps,width:stat.width,height:stat.height,rtt:stat.rttMs,loss:stat.lossPct,jitter:stat.jitterMs,freezes:stat.freezes,local:candidate(stat.candidateType),remote:null,decoded:kind==="video"?stat.video?.framesDecoded??null:stat.audio?.receivedSamples??null,codec:codec(stat.codec),freezeDuration:stat.video?.totalFreezesDuration??null};
  }
  return result;
}
export function sanitizeTransportSnapshot(value:unknown):TransportSnapshot|null{
  if(!value||typeof value!=="object")return null;
  const out={video:blank(),audio:blank()},input=value as Record<string,unknown>;
  for(const kind of ["video","audio"] as const){
    const raw=input[kind];if(!raw||typeof raw!=="object")return null;
    const m=raw as Record<string,unknown>,local=candidate(m.local),remote=candidate(m.remote);
    const route=m.route==="SFU"?"SFU":m.route==="P2P"&&local&&remote&&local!=="relay"&&remote!=="relay"?"P2P":"—";
    out[kind]={route,local,remote,bitrate:num(m.bitrate),fps:num(m.fps),width:num(m.width),height:num(m.height),rtt:num(m.rtt),loss:num(m.loss),jitter:num(m.jitter),freezes:num(m.freezes),decoded:num(m.decoded),codec:codec(m.codec),freezeDuration:num(m.freezeDuration)};
  }
  return out;
}

export type TransportHistoryRow={guest:string;sample:TransportSnapshot};
export function sanitizeTransportHistory(value:unknown):TransportHistoryRow[]|undefined{
  if(!Array.isArray(value))return undefined;
  const rows:TransportHistoryRow[]=[];
  const seen=new Set<string>();
  for(const item of value.slice(0,32)){
    if(!item||typeof item!=="object"||typeof item.guest!=="string"||!/^guest-[A-Za-z0-9_-]{1,128}$/.test(item.guest)||seen.has(item.guest))continue;
    const sample=sanitizeTransportSnapshot(item.sample);if(!sample)continue;
    seen.add(item.guest);rows.push({guest:item.guest,sample});
  }
  return rows.length?rows:undefined;
}
