import {sanitizeTransportSnapshot,type TransportSnapshot} from "./transport-diagnostics";
import type {OutputTrackRate} from "./guest-receive-bitrate";
type Binding={receiver:string;guest:string;videoSid?:string;audioSid?:string};
type Entry={at:number;sample:TransportSnapshot;scope:string;binding?:Binding};
const holder=globalThis as typeof globalThis & {__castlinkTransportDiagnostics?:Map<string,Entry>};
const entries=holder.__castlinkTransportDiagnostics??=new Map();
const key=(scope:string,guest:string,sid:string)=>JSON.stringify([scope,guest,sid]);
const TTL=6500;
const prune=(now:number)=>{for(const [k,v] of entries)if(now-v.at>TTL)entries.delete(k);};
export function saveOutputDiagnostic(scope:string,guest:string,sid:string,value:unknown,now=Date.now(),binding?:Omit<Binding,"guest">){
  prune(now);const sample=sanitizeTransportSnapshot(value),k=key(scope,guest,sid);
  if(sample&&(entries.has(k)||entries.size<256))entries.set(k,{at:now,sample,scope,...(binding?{binding:{...binding,guest}}:{})});
}
export function readOutputDiagnostics(scope:string,guest:string,outputs:readonly {identity:string;sid:string}[],now=Date.now()){
  prune(now);return outputs.filter(o=>o.identity.startsWith("output-")).slice(0,32).map(o=>({output:o.identity,sample:entries.get(key(scope,guest,o.sid))?.sample??null}));
}
/** Use exactly the selected receiver samples shown in the diagnostics dock.
 * Do not substitute the concurrently decoded SFU reserve for an active P2P
 * output with missing/stale measurement.
 */
export function selectedOutputRates(scope:string,legacy:OutputTrackRate[],p2pRequested:(guest:string)=>boolean,now=Date.now()):OutputTrackRate[]{
  prune(now);
  const reports=new Set<string>(),result:OutputTrackRate[]=[];
  for(const entry of entries.values()){
    const b=entry.binding,ttlMs=TTL-(now-entry.at);if(entry.scope!==scope||!b||ttlMs<=0)continue;
    reports.add(JSON.stringify([b.receiver,b.guest]));
    for(const kind of ["video","audio"] as const){
      const stat=entry.sample[kind],trackSid=kind==="video"?b.videoSid:b.audioSid;
      if(trackSid&&stat.route!=="—"&&stat.bitrate!==null)result.push({receiver:b.receiver,participant:b.guest,trackSid,kbps:stat.bitrate,ttlMs,route:stat.route});
    }
  }
  return result.concat(legacy.filter(r=>!reports.has(JSON.stringify([r.receiver,r.participant]))&&!p2pRequested(r.participant)).map(r=>({...r,route:"SFU" as const})));
}
