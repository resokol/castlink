const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);

const appRoot = path.resolve(__dirname, '..');
const compile = file => ts.transpileModule(fs.readFileSync(path.join(appRoot, file), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));

class FakeVideo {
  constructor(frame) { this.parentElement=frame; this.style={}; this.videoWidth=1920; this.videoHeight=1080; this.listeners=new Map(); this.savedStyle=null; }
  addEventListener(name,fn) { this.listeners.set(name,fn); }
  removeEventListener(name) { this.listeners.delete(name); }
  getAttribute() { return this.savedStyle; }
  setAttribute(_name,value) { this.savedStyle=value; }
  removeAttribute() { this.savedStyle=null; this.style={}; }
}
class FakeMutationObserver {
  constructor(fn) { this.fn=fn; FakeMutationObserver.instances.push(this); }
  observe() {}
  disconnect() { this.disconnected=true; }
  fire() { if(!this.disconnected)this.fn(); }
}
FakeMutationObserver.instances=[];
class FakeResizeObserver { constructor(fn){this.fn=fn;} observe(){} unobserve(){} disconnect(){} }

function makeFixture(sourceMode, abortSignal = AbortSignal, pendingBody = false) {
  const eventNames=['TrackSubscribed','TrackPublished','ParticipantConnected','ParticipantDisconnected','ParticipantMetadataChanged','TrackUnsubscribed','TrackMuted','TrackUnmuted','SignalReconnecting','Reconnecting','Reconnected','Disconnected'];
  const RoomEvent=Object.fromEntries(eventNames.map(name=>[name,name]));
  const Track={Kind:{Video:'video',Audio:'audio'},Source:{Camera:'camera',Microphone:'microphone',ScreenShare:'screen_share',ScreenShareAudio:'screen_share_audio'}};
  const ConnectionState={Disconnected:'disconnected',Connecting:'connecting',Connected:'connected',Reconnecting:'reconnecting',SignalReconnecting:'signalReconnecting'};
  const DisconnectReason={CLIENT_INITIATED:1,DUPLICATE_IDENTITY:2,SERVER_SHUTDOWN:3,PARTICIPANT_REMOVED:4,ROOM_DELETED:5};
  const VideoQuality={LOW:0,MEDIUM:1,HIGH:2};
  const calls={quality:[],attached:[],subscribed:[],requests:[]},timers=[],documentClasses=new Set();
  const frame={clientWidth:1280,clientHeight:720},cameraVideo=new FakeVideo(frame),screenVideo=new FakeVideo(frame);
  const videos=[], ownedTracks=new Map();
  const videoContainer={current:{querySelectorAll:()=>videos.slice()}};
  const target={sessionId:'session-a',identity:'guest-a',generation:4,participantSid:'PA-A'};
  const participant={identity:target.identity,sid:target.participantSid,metadata:JSON.stringify({admissionId:target.sessionId,admissionGeneration:target.generation,studioImageTransform:{zoom:2,panX:.1,cropLeft:.2,rotation:12}}),trackPublications:new Map()};
  const camera=makePublication('camera',cameraVideo,calls),screen=makePublication('screen_share',screenVideo,calls);
  const microphone=makePublication('microphone',null,calls),screenAudio=makePublication('screen_share_audio',null,calls);
  participant.trackPublications.set('camera',camera);participant.trackPublications.set(screen.trackSid,screen);
  participant.trackPublications.set('microphone',microphone);participant.trackPublications.set(screenAudio.trackSid,screenAudio);
  class Room extends EventEmitter {
    constructor(){super();this.state='disconnected';this.localParticipant={identity:'output-client'};this.remoteParticipants=new Map([[participant.identity,participant]]);Room.instance=this;}
    async connect(_url,_token,options){this.connectOptions=options;this.state='connected';}
    async disconnect(){this.state='disconnected';}
    async startAudio(){}
  }
  const slots=[],pendingEffects=[];let cursor=0;
  const React={
    begin(){cursor=0;},
    useRef(initial){const i=cursor++;return slots[i] ||= {current:initial};},
    useState(initial){const i=cursor++;slots[i] ||= {value:initial};return [slots[i].value,value=>{slots[i].value=typeof value==='function'?value(slots[i].value):value;}];},
    useEffect(fn,deps){const i=cursor++,old=slots[i];if(old&&deps?.every((value,index)=>Object.is(value,old.deps?.[index])))return;pendingEffects.push(()=>{old?.cleanup?.();slots[i]={deps,cleanup:fn()};});},
    flushEffects(){while(pendingEffects.length)pendingEffects.shift()();},
  };
  const mediaBindings={
    attach(track){
      if(ownedTracks.get(track.kind)===track)return false;
      ownedTracks.set(track.kind,track);
      calls.attached.push(track.source);
      if(track.kind==='video')videos.splice(0,1,track.source==='camera'?cameraVideo:screenVideo);
      return true;
    },
    detach(track){
      if(ownedTracks.get(track.kind)!==track)return;
      ownedTracks.delete(track.kind);
      calls.attached=calls.attached.filter(x=>x!==track.source);
      if(track.kind==='video')videos.length=0;
    },
    clear(){ownedTracks.clear();videos.length=0;calls.attached.length=0;},
    resumeAudio:async()=>'playing',
    inspectVideoPlayback:async()=>{},
  };
  const videoRotationModule={exports:{}};
  vm.runInNewContext(compile('lib/video-rotation.ts'),{
    module:videoRotationModule,exports:videoRotationModule.exports,
    require:name=>({
      react:React,'livekit-client':{Room,RoomEvent},
      './studio-image-transform':require('../lib/studio-image-transform.ts'),
      './video-fit':require('../lib/video-fit.ts'),
    }[name]),
    HTMLVideoElement:FakeVideo,MutationObserver:FakeMutationObserver,ResizeObserver:FakeResizeObserver,console,
  });
  const pageModule={exports:{}},deps={
    react:React,'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},
    'next/navigation':{useParams:()=>({slotId:'slot-a'}),useSearchParams:()=>({get:key=>key==='studioId'?'studio-a':key==='source'?sourceMode:null})},
    'livekit-client':{Room,RoomEvent,Track,VideoQuality,ConnectionState,DisconnectReason},
    '@/lib/output-track-bindings':{createOutputTrackBindings:()=>mediaBindings},
    '@/lib/slot-output-controller':require('../lib/slot-output-controller.ts'),
    '@/lib/livekit-url':{getLiveKitUrl:()=> 'wss://example.invalid'},
    '@/components/I18nProvider':{useI18n:()=>({t:value=>value})},
    '@/lib/video-rotation':videoRotationModule.exports,
    './output.module.css':{default:{output:'qa-output',status:'qa-status'}},
  };
  let delayBody=false,releaseBody;
  let httpStatus=200,snapshot={revision:1,phase:'assigned',target,source:sourceMode};
  vm.runInNewContext(compile('app/output/slot/[slotId]/page.tsx'),{
    module:pageModule,exports:pageModule.exports,require:name=>deps[name],
    crypto:{randomUUID:()=> 'output-client'},URLSearchParams,AbortController,AbortSignal:abortSignal,
    setTimeout:(fn,ms)=>{const timer={fn,ms};timers.push(timer);return timer;},clearTimeout:timer=>{if(timer)timer.cancelled=true;},
    fetch:async(url, options)=>{calls.requests.push({url,signal:options.signal});return {ok:httpStatus===200,status:httpStatus,json:async()=>{const body={room:'room-a',token:'opaque',snapshot};if(pendingBody)await new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));if(delayBody)await new Promise(resolve=>{releaseBody=resolve;delayBody=false;});return body;}};},
    window:{location:{hash:'#access=slot-token'},setTimeout:()=>1,clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{}},
    document:{documentElement:{classList:{add:value=>documentClasses.add(value),remove:value=>documentClasses.delete(value)}}},console,
  });
  const wrapper=pageModule.exports.default(),element=wrapper.props.children;
  const render=()=>{React.begin();element.type(element.props);React.flushEffects();};
  const mount=()=>{render();slots[0].current=videoContainer.current;React.flushEffects();};
  const flushTimers=async()=>{await tick();await tick();};
  return {Room,RoomEvent,Track,VideoQuality,calls,timers,target,participant,camera,screen,microphone,screenAudio,cameraVideo,screenVideo,videos,videoContainer,ownedTracks,
    documentClasses,get snapshot(){return snapshot;},setSnapshot(value){snapshot=value;},setHttpStatus(value){httpStatus=value;},delayNextBody(){delayBody=true;},releaseBody(){releaseBody();},render,mount,flushTimers,unmount:()=>slots.forEach(slot=>slot?.cleanup?.()),room:()=>Room.instance};
}
function makePublication(source,video,calls) {
  const kind=video?'video':'audio';
  const mediaStreamTrack=new EventTarget();
  Object.assign(mediaStreamTrack,{readyState:'live',muted:false});
  const stats={timestamp:100,packetAt:90,iceState:'connected'};
  const track={source,kind,mediaStreamTrack,async getRTCStatsReport(){
    const report=new Map([
      ['incoming',{id:'incoming',type:'inbound-rtp',mediaType:kind,transportId:'transport',timestamp:stats.timestamp,lastPacketReceivedTimestamp:stats.packetAt}],
      ['transport',{type:'transport',iceState:stats.iceState}],
    ]);
    await stats.pending;
    return report;
  }};
  return {source,kind,track,stats,trackSid:source,isSubscribed:false,isDesired:false,isMuted:false,
    setSubscribed(value){this.isDesired=value;this.isSubscribed=value;calls.subscribed.push([source,value]);},setVideoQuality(value){calls.quality.push([source,value]);}};
}

async function testSource(sourceMode, abortSignal) {
  const f=makeFixture(sourceMode, abortSignal);f.mount();await f.flushTimers();f.render();f.room().emit(f.RoomEvent.TrackSubscribed);f.render();
  const pendingPublication=sourceMode==='screen'?f.screen:f.camera;
  if(pendingPublication){const count=f.calls.subscribed.length;pendingPublication.isSubscribed=false;f.room().emit(f.RoomEvent.TrackPublished);assert.equal(f.calls.subscribed.length,count,'do not resend subscription while desired state already matches');pendingPublication.isSubscribed=true;}

  assert.equal(f.calls.requests.length,1,`${sourceMode} sends the output request even without AbortSignal static helpers`);
  assert.equal(f.room().connectOptions.subscriberAllowPause,false,'a stable slot uses the production congestion policy');
  assert.equal(f.calls.requests[0].signal.aborted,false,'completed request is not aborted');
  assert.ok(f.timers.some(timer=>timer.ms===8000&&timer.cancelled),'completed request clears its timeout');
  const expected=sourceMode==='camera'?'camera':'screen_share',other=sourceMode==='camera'?'screen_share':'camera';
  assert.ok(f.calls.quality.some(([source,quality])=>source===expected&&quality===f.VideoQuality.HIGH),`${sourceMode} output asks LiveKit for its highest available layer`);
  assert.equal(f.calls.quality.some(([source])=>source===other),false,`${sourceMode} output leaves the other publication quality untouched`);
  return f;
}

async function checkSignalChanges(source, change, message) {
  const f=await testSource(source);
  f.room().state='signalReconnecting';
  f.room().emit(f.RoomEvent.SignalReconnecting);
  assert.equal(f.ownedTracks.size,2,'keep the existing feed pending the authority change');
  await change(f);
  assert.equal(f.ownedTracks.size,0,message);
  f.room().emit(f.RoomEvent.TrackSubscribed);
  assert.equal(f.ownedTracks.size,0,'no tracked event bypasses the current signal-only state');
  f.unmount();
}

const pollNow=async f=>{f.timers.filter(timer=>timer.ms===1000).at(-1).fn();await f.flushTimers();};

(async()=>{
  for(const source of ['camera','screen']){
    const media=await testSource(source);
    const picture=source==='camera'?media.camera:media.screen;
    const sound=source==='camera'?media.microphone:media.screenAudio;
    media.room().state='signalReconnecting';
    media.room().emit(media.RoomEvent.SignalReconnecting);
    await media.flushTimers();

    Object.assign(picture.stats,{timestamp:1100});
    Object.assign(sound.stats,{timestamp:1100,packetAt:1090});
    await pollNow(media);
    assert.equal(media.ownedTracks.size,2,'one progressing receiver cannot prove simultaneous media loss');

    Object.assign(picture.stats,{timestamp:2100});
    Object.assign(sound.stats,{timestamp:2100});
    await pollNow(media);
    assert.equal(media.ownedTracks.size,0,'two exact receiver plateaus in the same polling round clear frozen A/V');

    media.room().state='connected';
    media.room().emit(media.RoomEvent.Reconnected);
    assert.equal(media.ownedTracks.size,0,'SDK recovery alone cannot attach stalled media');
    await media.flushTimers();
    Object.assign(picture.stats,{timestamp:3100,packetAt:3090});
    Object.assign(sound.stats,{timestamp:3100,packetAt:3090});
    await pollNow(media);
    assert.equal(media.ownedTracks.size,2,'actual resumed packets allow currently verified A/V to reattach');
    picture.track.mediaStreamTrack.readyState='ended';
    await pollNow(media);
    assert.equal(media.ownedTracks.has('video'),false,'ended receiver clears only its output');
    assert.equal(media.ownedTracks.get('audio'),sound.track,'healthy sibling stays attached');
    media.unmount();

    const recovered=await testSource(source);
    const recoveredTracks=source==='camera'?[recovered.camera,recovered.microphone]:[recovered.screen,recovered.screenAudio];
    recovered.room().state='signalReconnecting';
    recovered.room().emit(recovered.RoomEvent.SignalReconnecting);
    await recovered.flushTimers();
    let settleStats;
    const delayedStats=new Promise(resolve=>{settleStats=resolve;});
    for(const publication of recoveredTracks)Object.assign(publication.stats,{timestamp:1100,pending:delayedStats});
    await pollNow(recovered);
    recovered.room().state='connected';
    recovered.room().emit(recovered.RoomEvent.Reconnected);
    settleStats();await recovered.flushTimers();
    assert.equal(recovered.ownedTracks.size,2,'late outage stats cannot remove the recovered binding');
    recovered.unmount();

    const sparse=await testSource(source);
    const sparsePicture=source==='camera'?sparse.camera:sparse.screen;
    const sparseSound=source==='camera'?sparse.microphone:sparse.screenAudio;
    Object.assign(sparsePicture.stats,{timestamp:4000,packetAt:90});
    Object.assign(sparseSound.stats,{timestamp:4000,packetAt:3990});
    sparse.room().state='signalReconnecting';
    sparse.room().emit(sparse.RoomEvent.SignalReconnecting);
    await sparse.flushTimers();
    for(const publication of [sparsePicture,sparseSound])publication.stats.timestamp=5000;
    await pollNow(sparse);
    assert.equal(sparse.ownedTracks.size,2,'already sparse video does not establish newly lost A/V');
    sparse.unmount();

    for(const httpStatus of [403,410,503]){
      await checkSignalChanges(source,async f=>{f.setHttpStatus(httpStatus);await pollNow(f);},`HTTP ${httpStatus} clears existing A/V during signal-only reconnect`);
    }
    await checkSignalChanges(source,async f=>{
      f.setSnapshot({...f.snapshot,revision:2,phase:'empty',target:null});
      await pollNow(f);
    },'release snapshot clears existing A/V during signal-only reconnect');
    await checkSignalChanges(source,async f=>{
      f.setSnapshot({...f.snapshot,revision:2,target:{...f.target,generation:5,participantSid:'PA-NEW'}});
      await pollNow(f);
    },'new admission/SID snapshot clears both existing tracks during signal-only reconnect');
    await checkSignalChanges(source,async f=>{
      f.room().remoteParticipants.delete(f.target.identity);
      f.room().emit(f.RoomEvent.ParticipantDisconnected,f.participant);
    },'confirmed participant departure clears both existing tracks during signal-only reconnect');
  }
  for(const source of ['camera','screen']){
    const f=await testSource(source);
    assert.ok(f.calls.attached.length>0,'assigned source is attached before departure');
    const initialVideo=f.ownedTracks.get('video'),initialAudio=f.ownedTracks.get('audio');
    assert.ok(initialVideo&&initialAudio, 'authorized source initially has both tracks');
    f.room().state='signalReconnecting';
    f.room().emit(f.RoomEvent.SignalReconnecting);
    assert.equal(f.ownedTracks.get('video'),initialVideo,`${source} signal-only failure keeps the current video`);
    assert.equal(f.ownedTracks.get('audio'),initialAudio,`${source} signal-only failure keeps the current audio`);
    const activePublication=source==='camera'?f.camera:f.screen;
    const replacement={...initialVideo};
    activePublication.track=replacement;
    f.room().emit(f.RoomEvent.TrackSubscribed,replacement,activePublication,f.participant);
    assert.equal(f.ownedTracks.get('video'),initialVideo,'signal-only callback does not attach an unverified replacement');
    activePublication.track=initialVideo;
    f.timers.filter(timer=>timer.ms===1000).at(-1).fn();await f.flushTimers();
    assert.equal(f.ownedTracks.get('video'),initialVideo,`${source} matching snapshot preserves the current video`);
    assert.equal(f.ownedTracks.get('audio'),initialAudio,`${source} matching snapshot preserves the current audio`);
    f.room().state='reconnecting';
    f.room().emit(f.RoomEvent.Reconnecting);
    assert.equal(f.ownedTracks.size,2,`${source} SDK label alone does not establish media loss`);
    f.room().remoteParticipants.delete(f.target.identity);
    f.room().emit(f.RoomEvent.ParticipantDisconnected,f.participant);
    assert.equal(f.ownedTracks.size,0,`${source} roster unwind clears the old A/V immediately`);
    f.room().emit(f.RoomEvent.TrackSubscribed);
    assert.equal(f.ownedTracks.size,0,`${source} ignores subscription callbacks while media reconnects`);
    f.timers.filter(timer=>timer.ms===1000).at(-1).fn();await f.flushTimers();
    assert.equal(f.ownedTracks.size,0,`${source} poll cannot attach stale roster while media reconnects`);
    f.room().remoteParticipants.set(f.target.identity,f.participant);
    f.room().state='connected';
    f.room().emit(f.RoomEvent.Reconnected);
    assert.equal(f.ownedTracks.size,2,`${source} restores only from the connected roster`);
    f.delayNextBody();
    f.timers.filter(timer=>timer.ms===1000).at(-1).fn();await f.flushTimers();
    f.room().state='signalReconnecting';
    f.room().emit(f.RoomEvent.SignalReconnecting);
    f.room().state='reconnecting';
    f.room().remoteParticipants.delete(f.target.identity);
    f.room().emit(f.RoomEvent.Reconnecting);
    f.releaseBody();await f.flushTimers();
    f.room().remoteParticipants.set(f.target.identity,f.participant);
    f.room().state='connected';
    f.room().emit(f.RoomEvent.Reconnected);
    assert.equal(f.videos.length,0,`${source} cannot restore a snapshot that predates the transport interruption`);
    f.timers.filter(timer=>timer.ms===1000).at(-1).fn();await f.flushTimers();
    assert.ok(f.videos.length>0,`${source} resumes after verifying the current snapshot`);
    f.setHttpStatus(503);
    f.timers.filter(timer=>timer.ms===1000).at(-1).fn();await f.flushTimers();
    assert.equal(f.videos.length,0,`${source} clears when the slot cannot be verified`);
    f.room().emit(f.RoomEvent.Reconnected);
    assert.equal(f.videos.length,0,`${source} reconnect cannot restore a snapshot after verification fails`);
    f.setHttpStatus(200);
    f.timers.filter(timer=>timer.ms===1000).at(-1).fn();await f.flushTimers();
    assert.ok(f.videos.length>0,`${source} resumes after a successful snapshot`);
    f.room().remoteParticipants.delete(f.target.identity);
    f.room().emit(f.RoomEvent.ParticipantDisconnected,f.participant);
    assert.equal(f.videos.length,0,`${source} departure removes the old decoded frame immediately, before the next poll`);
    f.room().remoteParticipants.set(f.target.identity,f.participant);
    f.room().emit(f.RoomEvent.Reconnected);
    assert.ok(f.videos.length>0,`${source} reconnect restores the assigned source`);
    assert.ok(f.documentClasses.has('studiolink-output-document'),'slot output makes the document transparent');
    f.unmount();
    assert.equal(f.documentClasses.has('studiolink-output-document'),false,'leaving output restores normal document styling');
  }
  for(const source of ['camera','screen']){
    for(const reason of ['timeout','unmount']){
      const f=makeFixture(source,{},true);f.mount();await f.flushTimers();
      assert.equal(f.calls.requests.length,1,'request headers arrived while body is pending');
      assert.equal(f.calls.requests[0].signal.aborted,false,'body initially remains active');
      if(reason==='timeout')f.timers.find(timer=>timer.ms===8000).fn();else f.unmount();
      await f.flushTimers();
      assert.equal(f.calls.requests[0].signal.aborted,true,`${source} ${reason} cancels response body`);
      assert.equal(f.calls.attached.length,0,'cancelled body never attaches media');
      assert.equal(f.timers.some(timer=>timer.ms===1000),reason==='timeout','only active output retries after cancellation');
    }
  }
  // vMix/CEF engines can have AbortController without AbortSignal.any/timeout.
  await testSource('camera', {});
  await testSource('screen', {});
  const camera=await testSource('camera');
  assert.match(camera.cameraVideo.style.transform,/scale\(2, 2\)/,'assigned camera output applies saved caster zoom/position');
  assert.match(camera.cameraVideo.style.transform,/translate\(10%/,'saved camera pan is applied');
  assert.match(camera.cameraVideo.style.clipPath,/20%/,'saved camera crop is applied');
  assert.match(camera.cameraVideo.style.transform,/rotate\(12deg\)/,'saved image rotation is applied');
  camera.room().emit(camera.RoomEvent.TrackPublished);
  camera.room().emit(camera.RoomEvent.Reconnected);
  assert.ok(camera.calls.quality.filter(([source,quality])=>source==='camera'&&quality===camera.VideoQuality.HIGH).length>=3,'republish and reconnect reapply highest layer request');

  // A replacement SID no longer matches the assigned output snapshot.
  camera.participant.sid='PA-REPLACEMENT';
  camera.room().emit(camera.RoomEvent.ParticipantMetadataChanged);camera.render();
  assert.equal(camera.cameraVideo.style.transform,undefined,'replacement SID loses the old session transform');
  assert.equal(camera.cameraVideo.style.clipPath,undefined,'replacement SID loses the old session crop');

  // Unassignment removes the participant and clears any remaining inline styling.
  camera.room().remoteParticipants.delete(camera.target.identity);
  camera.room().emit(camera.RoomEvent.ParticipantDisconnected);camera.render();
  assert.equal(camera.cameraVideo.style.transform,undefined,'unassignment clears camera transform');

  const screen=await testSource('screen');
  assert.equal(screen.screenVideo.style.transform,undefined,'screen output has no caster camera transform');
  assert.equal(screen.screenVideo.style.clipPath,undefined,'screen output has no caster camera crop');
  assert.equal(screen.cameraVideo.style.transform,undefined,'screen output does not transform the camera publication');
  assert.ok(screen.calls.quality.some(([source,quality])=>source==='screen_share'&&quality===screen.VideoQuality.HIGH));
  screen.room().emit(screen.RoomEvent.Reconnected);
  assert.ok(screen.calls.quality.filter(([source,quality])=>source==='screen_share'&&quality===screen.VideoQuality.HIGH).length>=2,'reconnect reapplies highest layer request');
  console.log('PASS slot output: authenticated caster transforms, camera/screen isolation, highest layer on subscribe and reconnect');
})().catch(error=>{console.error(error);process.exitCode=1;});
