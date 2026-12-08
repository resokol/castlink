/** Volatile, bounded negotiation state. The server route must authorize every caller. */
export type OutputActor = { role: "studio"|"guest"|"output"; identity:string; sid:string; scope:string; target?:string };
type Mode = { studioSid:string; guestSid:string; expires:number; generation:string; revision:number; enabled:boolean };
export const guestFailureReasons = ["timeout","gather-timeout","answer-timeout","connect-timeout","media-timeout","ice","relay","stalled","negotiation","permission","signal-http","signal-auth"] as const;
export type GuestFailureReason = typeof guestFailureReasons[number];
type Session = { id:string; generation:string; guestSid:string; outputSid:string; outputIdentity:string; offer?:string; answer?:string; failure?:GuestFailureReason; expires:number };
const TTL=15_000;
export class HybridOutputState {
  private modes = new Map<string,Mode>();
  private sessions = new Map<string,Session>();
  private key(scope:string,guest:string){return JSON.stringify([scope,guest]);}
  private sessionKey(scope:string,guest:string,outputSid:string){return JSON.stringify([scope,guest,outputSid]);}
  prune(now=Date.now()){
    for(const [k,v] of this.modes)if(v.expires<=now)this.modes.delete(k);
    for(const [k,v] of this.sessions)if(v.expires<=now)this.sessions.delete(k);
  }
  setMode(actor:OutputActor,guest:string,guestSid:string,enabled:boolean,revision:number,now=Date.now()){
    if(actor.role!=="studio")throw Error("Forbidden");
    this.prune(now);const k=this.key(actor.scope,guest),previous=this.modes.get(k);
    if(previous?.studioSid===actor.sid&&revision<=previous.revision)return;
    if(!previous&&this.modes.size>=128)throw Error("Capacity");
    this.modes.set(k,{studioSid:actor.sid,guestSid,expires:now+TTL,enabled,revision,generation:previous?.enabled&&enabled&&previous?.studioSid===actor.sid&&previous.guestSid===guestSid?previous.generation:crypto.randomUUID()});
  }
  poll(actor:OutputActor,guest:string,guestSid:string,studioSid:string,outputs:readonly {identity:string;sid:string}[],now=Date.now()){
    this.prune(now);
    if(actor.role==="studio"&&actor.sid!==studioSid||actor.role==="guest"&&(actor.identity!==guest||actor.sid!==guestSid)||actor.role==="output"&&actor.target!==guest)throw Error("Forbidden");
    const mode=this.modes.get(this.key(actor.scope,guest));
    if(!mode?.enabled||mode.guestSid!==guestSid||mode.studioSid!==studioSid)return [];
    const targets=actor.role==="output"||actor.role==="studio"?outputs.filter(o=>o.sid===actor.sid&&o.identity===actor.identity):outputs;
    const result:Session[]=[];
    for(const out of targets.slice(0,16)){
      const k=this.sessionKey(actor.scope,guest,out.sid);let s=this.sessions.get(k);
      if(!s||s.generation!==mode.generation||s.guestSid!==guestSid||s.outputIdentity!==out.identity){
        if(this.sessions.size>=256)continue;
        s={id:crypto.randomUUID(),generation:mode.generation,guestSid,outputSid:out.sid,outputIdentity:out.identity,expires:now+TTL};this.sessions.set(k,s);
      }
      s.expires=now+TTL;result.push({...s});
    }
    return result;
  }
  modeStatus(scope:string,guest:string,guestSid:string,studioSid:string,now=Date.now()){
    this.prune(now);
    const mode=this.modes.get(this.key(scope,guest));
    return mode?.enabled&&mode.guestSid===guestSid&&mode.studioSid===studioSid?"enabled":"disabled";
  }
  guestFailure(actor:OutputActor,guest:string,guestSid:string,studioSid:string,id:string,reason:GuestFailureReason,now=Date.now()){
    this.prune(now);
    const mode=this.modes.get(this.key(actor.scope,guest));
    if(actor.role!=="guest"||actor.identity!==guest||actor.sid!==guestSid||!mode?.enabled||mode.guestSid!==guestSid||mode.studioSid!==studioSid||!guestFailureReasons.includes(reason))throw Error("Forbidden");
    const session=[...this.sessions.entries()].find(([k,s])=>k===this.sessionKey(actor.scope,guest,s.outputSid)&&s.id===id&&s.generation===mode.generation)?.[1];
    if(!session)throw Error("Expired");
    session.failure=reason;
  }
  signal(actor:OutputActor,guest:string,guestSid:string,studioSid:string,id:string,kind:"offer"|"answer",sdp:string,now=Date.now()){
    this.prune(now);
    const mode=this.modes.get(this.key(actor.scope,guest));
    if(!mode?.enabled||mode.studioSid!==studioSid||mode.guestSid!==guestSid||typeof sdp!=="string"||sdp.length>14000||!sdp.startsWith("v=0"))throw Error("Forbidden");
    const s=[...this.sessions.entries()].find(([k,s])=>k===this.sessionKey(actor.scope,guest,s.outputSid)&&s.id===id&&s.generation===mode.generation)?.[1];
    if(!s)throw Error("Expired");
    if(kind==="offer"){
      if(actor.role!=="guest"||actor.identity!==guest||actor.sid!==guestSid||s.offer!==undefined)throw Error("Forbidden");
      s.offer=sdp;
    }else{
      if((actor.role!=="output"||actor.target!==guest)&&!(actor.role==="studio"&&actor.sid===studioSid&&s.outputIdentity==="studio-panel-main")||actor.sid!==s.outputSid||actor.identity!==s.outputIdentity||!s.offer||s.answer!==undefined)throw Error("Forbidden");
      s.answer=sdp;
    }
  }
}
const key=Symbol.for("castlink.hybrid-output-state");
const globalState=globalThis as typeof globalThis & {[key]:HybridOutputState|undefined};
export const hybridOutputState=globalState[key]??=new HybridOutputState();
