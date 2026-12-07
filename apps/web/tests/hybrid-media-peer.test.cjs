const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {HybridMediaPeer, readDirectMediaSample}=require('../lib/hybrid-media-peer.ts');
class MediaStream {
  tracks = [];
  getTracks() { return [...this.tracks]; }
  addTrack(t) { this.tracks.push(t); }
  removeTrack(t) { this.tracks = this.tracks.filter(x => x !== t); }
}
globalThis.MediaStream = MediaStream;
const track = kind => ({kind, readyState:'live', muted:false, stop(){throw Error('shared source stopped');}});
const counts = (frames, samples, candidateType='host') => new Map([
  ['transport',{type:'transport',selectedCandidatePairId:'pair'}],
  ['pair',{type:'candidate-pair',state:'succeeded',localCandidateId:'local',remoteCandidateId:'remote'}],
  ['local',{type:'local-candidate',candidateType}],['remote',{type:'remote-candidate',candidateType:'srflx'}],
  ['v',{type:'inbound-rtp',kind:'video',framesDecoded:frames}],['a',{type:'inbound-rtp',kind:'audio',totalSamplesReceived:samples}],
]);
class Peer extends EventTarget {
  connectionState = 'new'; iceGatheringState = 'complete'; signalingState = 'stable';
  transceivers = []; localDescription = null; stats = counts(0,0); closes = 0;
  addTransceiver(kind) {
    const sender = {track:null, async replaceTrack(t){this.track=t;}};
    const value = {sender,receiver:{track:track(kind)},direction:'sendrecv'};
    this.transceivers.push(value); return value;
  }
  getTransceivers(){return this.transceivers;}
  async createOffer(){return {type:'offer',sdp:'test-offer'};}
  async createAnswer(){return {type:'answer',sdp:'test-answer'};}
  async setLocalDescription(d){this.localDescription=d;this.signalingState=d.type==='offer'?'have-local-offer':'stable';}
  async setRemoteDescription(d){if(d.type==='offer'){this.addTransceiver('video');this.addTransceiver('audio');}this.signalingState='stable';}
  async getStats(){return this.stats;}
  close(){this.closes++;this.connectionState='closed';}
  incoming(kind){const e=new Event('track');e.track=track(kind);this.dispatchEvent(e);}
}
const sleep = ms=>new Promise(r=>setTimeout(r,ms));
async function until(predicate,deadline=1500){
  const start=Date.now();
  while(!predicate()){if(Date.now()-start>deadline)throw Error('timed out');await sleep(5);}
}
function setup(overrides={}){
  const pc=new Peer(),states=[];let allowed=true;
  const peer=new HybridMediaPeer({configuration:{},expected:()=>['video','audio'],allowed:()=>allowed,onStatus:(...s)=>states.push(s),createPeer:()=>pc,timeoutMs:500,sampleMs:20,stallSamples:4,...overrides});
  return {peer,pc,states,revoke:()=>{allowed=false;}};
}
test('route identification excludes TURN on either side and unknown transport',()=>{
  assert.deepEqual(readDirectMediaSample(counts(12,1000)),{direct:true,relay:false,counts:{video:12,audio:1000}});
  assert.equal(readDirectMediaSample(counts(12,1000,'relay')).direct,false);
  const remoteRelay=counts(1,1);remoteRelay.get('remote').candidateType='relay';
  assert.equal(readDirectMediaSample(remoteRelay).relay,true);
  assert.equal(readDirectMediaSample(new Map()).direct,false);
});
test('direct route requires two progressing samples for both media; stall falls back without stopping capture',async()=>{
  const {peer,pc,states}=setup();const v=track('video'),a=track('audio');
  try{
    assert.equal((await peer.offer({video:v,audio:a})).type,'offer');
    await peer.accept({type:'answer',sdp:'test-answer'});
    assert.equal(pc.transceivers[0].sender.track,v);
    pc.incoming('video');pc.incoming('audio');pc.connectionState='connected';
    pc.stats=counts(10,0);await sleep(70);assert.deepEqual(states,[['preparing']]);
    let n=10;const flowing=setInterval(()=>{n+=10;pc.stats=counts(n,n*1000);},10);
    try{await until(()=>states.some(x=>x[0]==='direct'));}finally{clearInterval(flowing);}
    await until(()=>states.some(x=>x[0]==='fallback'));
    assert.deepEqual(states.at(-1),['fallback','stalled']);assert.equal(pc.closes,1);
    assert.equal(v.readyState,'live');assert.equal(a.readyState,'live');
  }finally{peer.close();}
});
test('microphone off unbinds sender without stopping camera; lost permission closes promptly',async()=>{
  const {peer,pc,states,revoke}=setup();
  try{
    const v=track('video'),a=track('audio');
    await peer.answer({type:'offer',sdp:'test-offer'},{video:v,audio:a});
    await peer.updateTracks({video:v});assert.equal(pc.transceivers[1].sender.track,null);assert.equal(pc.transceivers[0].sender.track,v);
    revoke();await until(()=>states.some(x=>x[0]==='fallback'));assert.deepEqual(states.at(-1),['fallback','permission']);
    await assert.rejects(peer.updateTracks({video:v}),/ended/);assert.equal(pc.closes,1);
  }finally{peer.close();}
});
test('relay cannot be labelled direct; other independent peer remains intact',async()=>{
  const first=setup(),second=setup();
  try{
    first.pc.stats=counts(20,2000,'relay');await until(()=>first.states.some(x=>x[0]==='fallback'));
    assert.deepEqual(first.states.at(-1),['fallback','relay']);assert.equal(second.pc.closes,0);
  }finally{first.peer.close();second.peer.close();}
});
test('ICE gather timeout cancels the pending offer and closes once',async()=>{
  const {peer,pc,states}=setup({timeoutMs:60});
  pc.iceGatheringState='gathering';
  try{
    await assert.rejects(peer.offer({video:track('video')}),/Direct ICE ended/);
    assert.deepEqual(states.at(-1),['fallback','gather-timeout']);assert.equal(pc.closes,1);
  }finally{peer.close();}
});

test('missing answer is distinguished from a connected stream without decoded media',async()=>{
  const first=setup({timeoutMs:100}),second=setup({timeoutMs:140});
  try{
    await first.peer.offer({});await second.peer.offer({});await second.peer.accept({type:'answer',sdp:'test-answer'});
    second.pc.connectionState='connected';
    await until(()=>first.states.at(-1)?.[0]==='fallback');
    assert.deepEqual(first.states.at(-1),['fallback','answer-timeout']);
    await until(()=>second.states.at(-1)?.[0]==='fallback');
    assert.deepEqual(second.states.at(-1),['fallback','media-timeout']);
  }finally{first.peer.close();second.peer.close();}
});
