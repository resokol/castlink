const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {RoomEvent,Track}=require('livekit-client');
const {createHybridMediaRoom}=require('../lib/hybrid-media-room.ts');
const {HYBRID_MEDIA_TOPIC,encodeHybridSignal}=require('../lib/hybrid-media-signalling.ts');
const sourceTrack=kind=>({kind,readyState:'live',muted:false,stop(){throw Error('capture stopped')}});
global.MediaStream=class{tracks=[];getTracks(){return this.tracks.slice()}addTrack(t){this.tracks.push(t)}removeTrack(t){this.tracks=this.tracks.filter(x=>x!==t)}};
const peers=[];
global.RTCPeerConnection=class extends EventTarget{
  constructor(){super();peers.push(this)}
  connectionState='new';iceGatheringState='complete';signalingState='stable';transceivers=[];closed=false;
  addTransceiver(kind){const t={sender:{track:null,async replaceTrack(value){this.track=value;}},receiver:{track:sourceTrack(kind)},direction:'sendrecv'};this.transceivers.push(t);return t}
  getTransceivers(){return this.transceivers}
  async createOffer(){return{type:'offer',sdp:'v=0\r\n'}}
  async createAnswer(){return{type:'answer',sdp:'v=0\r\n'}}
  async setLocalDescription(d){this.localDescription=d;this.signalingState=d.type==='offer'?'have-local-offer':'stable'}
  async setRemoteDescription(d){if(d.type==='offer'){this.addTransceiver('video');this.addTransceiver('audio')}this.signalingState='stable'}
  async getStats(){return new Map()}
  close(){this.closed=true}
};
function participant(identity,sid,role){
  const publications=new Map([[Track.Source.Camera,{isMuted:false,track:{mediaStreamTrack:sourceTrack('video')}}],[Track.Source.Microphone,{isMuted:false,track:{mediaStreamTrack:sourceTrack('audio')}}]]);
  return {identity,sid,metadata:JSON.stringify({role,...(role==='studio-panel'?{accessRole:'admin'}:{})}),permissions:{canPublish:true,canSubscribe:true,canPublishSources:[]},getTrackPublication:source=>publications.get(source),publications};
}
function room(local,remotes){
  const r=new EventEmitter();r.state='connected';r.localParticipant=local;r.remoteParticipants=new Map(remotes.map(x=>[x.identity,x]));return r;
}
const flush=()=>new Promise(setImmediate);
(async()=>{
  const studio=participant('studio-panel-main','PA_studio','studio-panel'),a=participant('guest-a','PA_a','guest'),b=participant('guest-b','PA_b','guest');
  const studioRoom=room(studio,[a,b]),aRoom=room(a,[studio,b]),bRoom=room(b,[studio,a]);
  const rooms=new Map([[studio.identity,studioRoom],[a.identity,aRoom],[b.identity,bRoom]]);const messages=[];
  for(const r of rooms.values())r.localParticipant.publishData=async(payload,opts)=>{
    assert.equal(opts.destinationIdentities.length,1);assert.equal(opts.topic,HYBRID_MEDIA_TOPIC);assert.equal(opts.reliable,true);
    messages.push({sender:r.localParticipant,who:opts.destinationIdentities[0],payload});
    rooms.get(opts.destinationIdentities[0]).emit(RoomEvent.DataReceived,payload,r.localParticipant,undefined,opts.topic);
  };
  const statuses=[];const options={configuration:{},authorized:()=>true,allowSource:()=>true,onState:(...s)=>statuses.push(s)};
  const studioController=createHybridMediaRoom(studioRoom,options),aController=createHybridMediaRoom(aRoom,options),bController=createHybridMediaRoom(bRoom,options);
  try{
    await assert.rejects(aController.start(studio.identity),/Only the primary/);
    await studioController.start(a.identity);await studioController.start(b.identity);await flush();await flush();
    assert.equal(peers.length,4,'one pair per caster');
    assert.equal(messages.filter(x=>x.sender===studio).length,2);
    const aMic=a.publications.get(Track.Source.Microphone).track.mediaStreamTrack;
    assert.equal(peers[1].transceivers[1].sender.track,aMic);
    a.permissions={...a.permissions,canPublishSources:[Track.sourceToProto(Track.Source.Camera)]};
    aRoom.emit(RoomEvent.ParticipantPermissionsChanged);await flush();
    assert.equal(peers[0].closed,true);assert.equal(peers[1].closed,true);
    assert.equal(peers[2].closed,false);assert.equal(peers[3].closed,false);
    const oldOffer=messages[0];aRoom.emit(RoomEvent.DataReceived,oldOffer.payload,studio,undefined,HYBRID_MEDIA_TOPIC);await flush();assert.equal(peers.length,4,'replay cannot reopen revoked connection');
    studioController.stop(b.identity);await flush();assert.equal(peers[2].closed,true);assert.equal(peers[3].closed,true);
    assert.equal(aMic.readyState,'live');
    console.log('PASS: addressed pairs, only studio initiates, independent teardown, permission revoke, replay rejection, shared capture intact');
  }finally{studioController.close();aController.close();bController.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
