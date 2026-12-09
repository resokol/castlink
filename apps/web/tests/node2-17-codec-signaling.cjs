/** Local-only integration: real HTTP API + LiveKit data channel; simulated camera apply.
 * Browser encoding and rollback are covered by separate codec tests. */
const assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),{setTimeout:delay}=require('node:timers/promises'),{load}=require('./load-typescript.cjs');
const base=process.env.TEST_BASE_URL||'http://127.0.0.1:3017',lk=process.env.CASTLINK_TEST_LIVEKIT_URL||'ws://127.0.0.1:17880';
assert.equal(new URL(base).hostname,'127.0.0.1');assert.equal(new URL(lk).hostname,'127.0.0.1');
const sdk=require('../../desktop/node_modules/@livekit/rtc-node'),{RoomEvent}=require('livekit-client');
const nativeFetch=global.fetch,roomName='CODEC_QA_'+Date.now();let cookie='';
async function req(path,body,authenticated=true){
 const r=await nativeFetch(base+path,{...(body?{method:'POST',body:JSON.stringify(body)}:{}),headers:{'Content-Type':'application/json',origin:base,...(authenticated&&cookie?{cookie}:{})}});
 const c=r.headers.get('set-cookie');if(c&&authenticated)cookie=c.split(';')[0];
 return{status:r.status,data:await r.json()};
}
(async()=>{
 const room=new sdk.Room();let watcher;
 try{
  assert.equal((await req('/api/auth',{kind:'studio',password:'test-studio-password'})).status,200);
  assert.equal((await req('/api/rooms',{action:'create',name:roomName})).status,200);
  const guest=await req('/api/token?role=guest&room='+roomName+'&name=QA',undefined,false);
  assert.equal(guest.status,200);const {token,identity}=guest.data;
  await room.connect(lk,token,{autoSubscribe:false});
  const adapter=new EventEmitter();adapter.state='connected';adapter.localParticipant=room.localParticipant;
  room.on(sdk.RoomEvent.DataReceived,(payload,sender,kind,topic)=>adapter.emit(RoomEvent.DataReceived,payload,sender??undefined,kind,topic));
  let codec='h264',ack=0,apply=0,errors=[];
  global.fetch=async(path,opts)=>{
   const body=JSON.parse(opts.body),r=await nativeFetch(base+path,opts);
   if(body.commandId&&!body.phase&&r.ok&&++ack===1)throw Error('synthetic lost HTTP response after commit');
   return r;
  };
  const {watchGuestMediaSettings}=load('../lib/guest-media-control-client.ts');
  watcher=watchGuestMediaSettings(adapter,{studioId:'studio-default',roomName,identity,token,state:()=>({audioProfile:'raw',connectionRoute:'auto',videoCodec:codec,actualVideoCodec:codec,videoEnabled:true}),apply:async p=>{apply++;codec=p.videoCodec;},onError:m=>errors.push(m)});
  watcher.report();await delay(100);
  const controlPath='/api/guest-media-control',readPath=controlPath+'?room='+roomName+'&identity='+identity;
  const issued=await req(controlPath,{action:'command',room:roomName,identity,participantSid:room.localParticipant.sid,patch:{videoCodec:'vp8'}});
  assert.equal(issued.status,200);
  const deadline=Date.now()+10000;let view;
  do{view=(await req(readPath)).data;if(view.result?.ok&&ack>=2)break;await delay(150);}while(Date.now()<deadline);
  assert.equal(view.result?.ok,true);assert.equal(view.state.actualVideoCodec,'vp8');assert.equal(apply,1);assert.equal(ack,2);assert.deepEqual(errors,[]);
  console.log('PASS real LiveKit server command delivery, real HTTP receipt/ACK, lost response after server commit, idempotent retry, one simulated apply');
 }finally{watcher?.stop();global.fetch=nativeFetch;await room.disconnect().catch(()=>{});await sdk.dispose();await req('/api/rooms',{action:'delete',name:roomName});}
})().catch(e=>{console.error(e);process.exitCode=1});
