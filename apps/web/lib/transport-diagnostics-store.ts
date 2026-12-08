import {sanitizeTransportSnapshot,type TransportSnapshot} from "./transport-diagnostics";
const entries=new Map<string,{at:number;sample:TransportSnapshot}>();
const key=(scope:string,guest:string,sid:string)=>JSON.stringify([scope,guest,sid]);
const prune=(now:number)=>{for(const [k,v] of entries)if(now-v.at>6500)entries.delete(k);};
export function saveOutputDiagnostic(scope:string,guest:string,sid:string,value:unknown,now=Date.now()){
  prune(now);const sample=sanitizeTransportSnapshot(value),k=key(scope,guest,sid);if(sample&&(entries.has(k)||entries.size<256))entries.set(k,{at:now,sample});
}
export function readOutputDiagnostics(scope:string,guest:string,outputs:readonly {identity:string;sid:string}[],now=Date.now()){
  prune(now);return outputs.filter(o=>o.identity.startsWith("output-")).slice(0,32).map(o=>({output:o.identity,sample:entries.get(key(scope,guest,o.sid))?.sample??null}));
}
