const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { load } = require('./load-typescript.cjs');
const RoomEvent = Object.fromEntries(['AudioPlaybackStatusChanged','TrackSubscribed','DataReceived','ParticipantDisconnected','TrackUnsubscribed','SignalReconnecting','Reconnecting','Disconnected','TrackPublished','ParticipantConnected','Reconnected','TrackMuted','TrackUnmuted','TrackUnpublished'].map(x=>[x,x]));
const DisconnectReason = {CLIENT_INITIATED:1,DUPLICATE_IDENTITY:2,SERVER_SHUTDOWN:3,PARTICIPANT_REMOVED:4,ROOM_DELETED:5};
const ConnectionState = {Disconnected:'disconnected',Connecting:'connecting',Connected:'connected',Reconnecting:'reconnecting',SignalReconnecting:'signalReconnecting'};
const Track = { Source:{Camera:'camera',Microphone:'microphone',ScreenShare:'screen',ScreenShareAudio:'screen-audio'},Kind:{Video:'video',Audio:'audio'} };
const settle = ()=>new Promise(resolve=>setImmediate(resolve));
async function check(source, bitrate) {
  let cursor=0; const hooks=[],effects=[],cleanups=[],rooms=[],timers=[],requests=[],connectTokens=[];
  let feedClears=0;const audioResets=[];
  const react={
    useState(initial){const i=cursor++; if(!hooks[i])hooks[i]={value:initial};return[hooks[i].value,value=>hooks[i].value=value];},
    useRef(initial){const i=cursor++;return hooks[i]??={current:initial};},
    useEffect(fn,deps){const i=cursor++,old=hooks[i];if(old&&deps.every((x,j)=>x===old[j]))return;hooks[i]=deps;effects.push(fn);}
  };
  let publicationId=0;
  function publication(trackSource) {return {trackSid:'track-'+(++publicationId),source:trackSource,kind:'video',quality:undefined,dimensions:undefined,setVideoQuality(value){this.quality=value;this.dimensions=undefined;},setVideoDimensions(value){this.dimensions=value;},setSubscribed(value){this.isSubscribed=value;}};}
  const camera=publication('camera'),screen=publication('screen');
  const participant={identity:'guest-one',trackPublications:new Map([['camera',camera],['screen',screen]]),getTrackPublication(source){return this.trackPublications.get(source);}};
  class Room extends EventEmitter {
    constructor(options){super();this.localParticipant={identity:'output-viewer'};this.options=options;this.state='disconnected';this.remoteParticipants=new Map([['guest-one',participant]]);rooms.push(this);}
    async connect(_url,_token,options){connectTokens.push(_token);this.connectOptions=options;this.state='connected';} async startAudio(){} disconnect(){}
  }
  const saved={window:global.window,document:global.document,fetch:global.fetch,setTimeout:global.setTimeout,clearTimeout:global.clearTimeout};
  global.window={location:{href:'https://example.test/output/guest-one#access=viewer-test'},history:{replaceState(){}},setInterval:()=>1,clearInterval(){}};
  global.document={hidden:false,documentElement:{classList:{add(){},remove(){}}},addEventListener(){},removeEventListener(){}};
  global.setTimeout=(fn,ms)=>{const task={fn,ms,active:true};timers.push(task);return task;};
  global.clearTimeout=task=>{if(task)task.active=false;};
  let deny=false;
  global.fetch=async(url,options)=>{
    if(!url.startsWith('/api/token?'))return {ok:true,json:async()=>({sources:[]})};
    requests.push({url,options});
    if(deny)return {ok:false,status:403,text:async()=>'Denied'};
    const token='test-token-'+requests.length;
    return {ok:true,json:async()=>({token})};
  };
  try{
    const page=load('../app/output/[identity]/page.tsx',{
      react,'next/navigation':{useParams:()=>({identity:'guest-one'}),useSearchParams:()=>new URLSearchParams({source,bitrate:String(bitrate),studioId:'studio-a',room:'Комната + 1'})},
      'livekit-client':{Room,RoomEvent,Track,DisconnectReason,ConnectionState,VideoQuality:{LOW:0,MEDIUM:1,HIGH:2}},
      '@/components/I18nProvider':{useI18n:()=>({t:x=>x,locale:'en'})},
      '@/lib/video-rotation':{useVideoRotation(){}},
      '@/lib/output-track-bindings':{createOutputTrackBindings:()=>({clear(){feedClears++;},attach(){},detach(){},retain(){},inspectVideoPlayback:async()=>{},inspectAudio(){},resumeAudio:async(reset,reason)=>{audioResets.push({reset,reason});return'idle';}})},
      '@/lib/livekit-url':{getLiveKitUrl:()=>'wss://example.test'},
      '@/lib/rtc-telemetry':{startRoomTelemetry:()=>()=>{}}
    });
    for(let pass=0;pass<2;pass++){cursor=0;page.default();while(effects.length){const cleanup=effects.shift()();if(cleanup)cleanups.push(cleanup);}await settle();}
    assert.equal(audioResets.filter(x=>x.reset).length,0,"ordinary subscription restoration cannot reset audio retry budget");
    const room=rooms.at(-1),wanted=source==='screen'?screen:camera,other=source==='screen'?camera:screen;
    const tokenUrl=new URL(requests[0].url,'https://example.test');
    assert.equal(tokenUrl.pathname,'/api/token');
    assert.equal(tokenUrl.searchParams.get('studioId'),'studio-a');
    assert.equal(tokenUrl.searchParams.get('room'),'Комната + 1');
    assert.equal(tokenUrl.searchParams.get('targetIdentity'),'guest-one');
    assert.equal(room.options.adaptiveStream,false);
    assert.equal(room.connectOptions.subscriberAllowPause,false,'the SFU should keep forwarding production video during congestion');
    assert.equal(wanted.isSubscribed,true);
    assert.equal(other.isSubscribed,false,'other source is explicitly kept unsubscribed');
    assert.equal(wanted.quality,2,'production output requests the highest available layer');
    assert.equal(wanted.dimensions,undefined,'a stale URL bitrate must not cap a 1080 source to 720');
    const previousClears=feedClears;
    room.state=ConnectionState.SignalReconnecting;
    room.emit(RoomEvent.SignalReconnecting);
    assert.equal(feedClears,previousClears,'signal-only resume preserves existing decoded media');
    room.state=ConnectionState.Connected;
    wanted.quality=undefined;room.emit(RoomEvent.Reconnected);assert.equal(wanted.quality,2,'highest layer restored on reconnect');assert.ok(audioResets.some(x=>x.reset&&x.reason==="room-reconnected"));
    const next=publication(wanted.source);participant.trackPublications.set(wanted.source,next);
    room.emit(RoomEvent.TrackPublished,next,participant);
    room.emit(RoomEvent.TrackSubscribed,{kind:'video',source:wanted.source},next,participant);
    assert.equal(next.quality,2,'republished camera requests highest layer');
    assert.equal(next.dimensions,undefined);
    if(source==='camera'&&bitrate===500){
      room.state='disconnected';
      room.emit(RoomEvent.Disconnected,DisconnectReason.SERVER_SHUTDOWN);
      room.emit(RoomEvent.Disconnected,DisconnectReason.SERVER_SHUTDOWN);
      await settle();
      const retry=timers.filter(task=>task.active&&task.ms<=5000);
      assert.equal(retry.length,1,'terminal transport loss schedules one new join');
      retry[0].active=false;retry[0].fn();await settle();
      assert.equal(rooms.length,1,'old and new joins use the same Room owner');
      assert.deepEqual(connectTokens,['test-token-1','test-token-2'],'terminal transport loss requires a fresh token');
      assert.match(requests.at(-1).url,/targetIdentity=guest-one/);
      assert.equal(requests.at(-1).options.headers?.['x-castlink-view-access'],'viewer-test','fresh join checks the same viewer grant');
      assert.equal(requests.at(-1).options.headers?.authorization,undefined,'fresh join does not depend on bearer renewal');

      deny=true;
      room.state='disconnected';
      room.emit(RoomEvent.Disconnected,DisconnectReason.SERVER_SHUTDOWN);
      const denied=timers.find(task=>task.active&&task.ms<=5000);
      assert.ok(denied,'another transport loss retries after recovery');
      denied.active=false;denied.fn();await settle();
      assert.equal(requests.length,3,'revocation is checked by the next token request');
      assert.equal(connectTokens.length,2,'revoked grant cannot reconnect');
      assert.equal(timers.some(task=>task.active&&task.ms<=5000),false,'grant denial cancels background rejoin');
    }
    if(source==='camera'&&bitrate===2500){
      room.state='disconnected';
      room.emit(RoomEvent.Disconnected,DisconnectReason.PARTICIPANT_REMOVED);
      await settle();
      assert.equal(requests.length,1,'removal ends the session');
      assert.equal(timers.some(task=>task.active&&task.ms<=5000),false,'removal schedules no rejoin');
    }
  }finally{cleanups.reverse().forEach(fn=>fn());Object.assign(global,saved);}
}
(async()=>{for(const source of ['camera','screen'])for(const bitrate of [500,2500,5000])await check(source,bitrate);console.log('PASS legacy output: full source layer at every URL bitrate, reconnect, republish and source isolation');})().catch(error=>{console.error(error);process.exitCode=1;});
