const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const {test}=require('node:test');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
process.env.NEXT_PUBLIC_CASTLINK_NODE2_P2P='1';
global.location={hostname:'node2.castlink.ru'};
const {HybridOutputState}=require('../lib/hybrid-output-state.ts');
const {startHybridOutputClient}=require('../lib/hybrid-output-client.ts');
global.MediaStream=class {getTracks(){return [];}};
let received=0;
class Peer extends EventTarget{
  iceGatheringState='gathering';connectionState='new';signalingState='stable';transceivers=[];
  addTransceiver(kind){const sender={track:null,async replaceTrack(t){this.track=t;},getParameters(){return {encodings:[]};}};const result={sender,receiver:{track:{kind}}};this.transceivers.push(result);return result;}
  getTransceivers(){return this.transceivers;}
  async createOffer(){return {type:'offer',sdp:'v=0 offer'};}
  async createAnswer(){return {type:'answer',sdp:'v=0 answer'};}
  async setLocalDescription(d){this.localDescription=d;this.signalingState=d.type==='offer'?'have-local-offer':'stable';const e=new Event('icecandidate');e.candidate={candidate:'candidate:1 1 udp 1 192.0.2.1 1234 typ host',toJSON(){return {candidate:this.candidate,sdpMid:'0',sdpMLineIndex:0};}};this.dispatchEvent(e);}
  async addIceCandidate(c){assert.ok(c.candidate.startsWith('candidate:'));received++;}
  async setRemoteDescription(d){if(d.type==='offer'){this.addTransceiver('video');this.addTransceiver('audio');}this.signalingState='stable';}
  async getStats(){return new Map();}
  close(){this.connectionState='closed';}
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){const end=Date.now()+4500;while(!fn()){if(Date.now()>end)throw Error('condition not reached');await sleep(20);}}
test('client waits for exact live roster then exchanges both descriptions over broker',async()=>{
  global.RTCPeerConnection=Peer;
  const broker=new HybridOutputState(),scope='room',guest='guest-a',studio='studio-panel-main',guestSid='PA_guest',studioSid='PA_studio';
  const ga={role:'guest',identity:guest,sid:guestSid,scope},sa={role:'studio',identity:studio,sid:studioSid,scope};
  const output={identity:"output-independent",sid:"PA_output"};const participants=[{identity:studio,sid:studioSid},output];
  const cam={kind:'video',readyState:'live'};
  const remoteStudio={sid:studioSid,getTrackPublication:()=>undefined};
  const remoteGuest={sid:guestSid,getTrackPublication:source=>source==='camera'?{trackSid:'TR_camera',isMuted:false}:undefined};
  const guestRoom={state:'connected',localParticipant:{sid:guestSid,permissions:{canPublish:true},getTrackPublication:source=>source==='camera'?{track:{mediaStreamTrack:cam},isMuted:false}:undefined},remoteParticipants:new Map([[studio,{...remoteStudio,sid:'PA_stale'}],[output.identity,{sid:output.sid,getTrackPublication:()=>undefined}]])};
  const studioRoom={state:'connected',localParticipant:{sid:studioSid,permissions:{canPublish:true},getTrackPublication:()=>undefined},remoteParticipants:new Map([[guest,remoteGuest]])};
  const requests=[];
  global.fetch=async(_url,opts)=>{
    const b=JSON.parse(opts.body),actor=b.sid===guestSid?ga:sa;
    requests.push([actor.role,b.action,b.kind]);
    if(b.action==='poll')return Response.json({sessions:broker.poll(actor,guest,guestSid,studioSid,participants)});
    if(b.action==='signal')broker.signal(actor,guest,guestSid,studioSid,b.id,b.kind,b.sdp);
    if(b.action==='candidates'){
      const session=broker.poll(ga,guest,guestSid,studioSid,participants).find(s=>s.id===b.id);
      if(actor.role==='guest'&&session?.outputSid===output.sid)return Response.json({error:'negotiation-candidates'},{status:403});
      broker.candidates(actor,guest,guestSid,studioSid,b.id,b.candidates);
    }
    if(b.action==='failure')broker.guestFailure(actor,guest,guestSid,studioSid,b.id,b.reason);
    return Response.json({ok:true});
  };
  broker.setMode(sa,guest,guestSid,true,1);
  const guestStop=startHybridOutputClient(guestRoom,{studioId:'test',room:scope,token:()=> 'guest-test'},'guest',()=>guest,()=>true);
  const studioStop=startHybridOutputClient(studioRoom,{studioId:'test',room:scope,token:()=> 'studio-test'},'studio',()=>guest,()=>true);
  try{
    await until(()=>requests.some(x=>x[0]==='guest'&&x[1]==='poll'));
    await sleep(100);
    assert.equal(broker.poll(sa,guest,guestSid,studioSid,participants)[0].offer,undefined);
    guestRoom.remoteParticipants.set(studio,remoteStudio);
    await until(()=>!!broker.poll(sa,guest,guestSid,studioSid,participants)[0].answer);
    assert.ok(requests.some(x=>x[0]==='guest'&&x[2]==='offer'));
    assert.ok(requests.some(x=>x[0]==='studio'&&x[2]==='answer'));
    await until(()=>broker.poll(sa,guest,guestSid,studioSid,participants)[0].guestCandidates?.length===1&&broker.poll(ga,guest,guestSid,studioSid,participants)[0].outputCandidates?.length===1);
    assert.equal(broker.poll(sa,guest,guestSid,studioSid,participants)[0].outputCandidates,undefined);
    assert.equal(broker.poll(ga,guest,guestSid,studioSid,participants)[0].guestCandidates,undefined);
    await until(()=>received===2);
    await until(()=>broker.poll(ga,guest,guestSid,studioSid,participants).find(s=>s.outputSid===output.sid)?.failure==='signal-auth');
    assert.equal(broker.poll(sa,guest,guestSid,studioSid,participants)[0].failure,undefined,'one output rejection must not close studio peer');
    const firstId=broker.poll(sa,guest,guestSid,studioSid,participants)[0].id;
    guestStop.reject(studio);
    await until(()=>!!broker.poll(sa,guest,guestSid,studioSid,participants)[0].failure);
    studioStop();
    broker.setMode(sa,guest,guestSid,false,2);
    broker.setMode(sa,guest,guestSid,true,3,Date.now(),'attempt-two');
    const retry=startHybridOutputClient(studioRoom,{studioId:'test',room:scope,token:()=> 'studio-test'},'studio',()=>guest,()=>true);
    try{
      await until(()=>!!broker.poll(sa,guest,guestSid,studioSid,participants)[0].answer);
      assert.notEqual(broker.poll(sa,guest,guestSid,studioSid,participants)[0].id,firstId);
      assert.equal(broker.poll(sa,guest,guestSid,studioSid,participants)[0].failure,undefined);
    }finally{retry();}
  }finally{guestStop();studioStop();}
});
