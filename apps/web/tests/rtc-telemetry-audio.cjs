const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript'), Module = require('node:module');
const { EventEmitter } = require('node:events');
const original = Module._extensions['.ts'];
Module._extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const tasks = [], samples = [], statsTimers = new Set();
let now = 1000;
class FixtureDate extends Date { static now(){return now;} }
const statsModule = {exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../lib/media-stats.ts'),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {module:statsModule,exports:statsModule.exports,
    setTimeout:(callback,ms)=>{const timer={callback,at:now+ms};statsTimers.add(timer);return timer;},
    clearTimeout:timer=>statsTimers.delete(timer)});
const advance = ms => {
  now += ms;
  for (const timer of statsTimers) if (timer.at <= now) {
    statsTimers.delete(timer);
    timer.callback();
  }
};
const flush = async condition => {
  for (let step=0;step<40&&!condition();step++) await Promise.resolve();
  assert.ok(condition(),'expected telemetry step did not complete');
};
const imports = { './room-session-authorization':{startRoomSessionAuthorization:(_room,_name,token)=>({ready:Promise.resolve(),token:()=>token,stop(){}})}, './transport-diagnostics':{cacheSfuStats(){}}, './rtcp-peer-report':require('../lib/rtcp-peer-report.ts'), './browser-runtime-diagnostics': require('../lib/browser-runtime-diagnostics.ts'), './session-http-bearer': require('./load-typescript.cjs').load('../lib/session-http-bearer.ts'), './media-stats':statsModule.exports,'./telemetry-context':require('../lib/telemetry-context.ts'),
  './audio-diagnostics':require('../lib/audio-diagnostics.ts'),'./video-diagnostics':require('../lib/video-diagnostics.ts'),'livekit-client':require('livekit-client') };
const loaded = { exports:{} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../lib/rtc-telemetry.ts'),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {module:loaded,exports:loaded.exports,require:name=>imports[name],Date:FixtureDate,crypto:require('node:crypto').webcrypto,AbortSignal,
    fetch:async(_url,options)=>{samples.push(JSON.parse(options.body));return {ok:true};},
    setTimeout:(callback,ms)=>{const timer={callback,ms};tasks.push(timer);return timer;},clearTimeout:timer=>{const index=tasks.indexOf(timer);if(index>=0)tasks.splice(index,1);}});
const room = new EventEmitter();
room.localParticipant={identity:'output-audio-test',name:'Output',isLocal:true,trackPublications:new Map()};
room.remoteParticipants=new Map();room.state='connected';
let rtcAt=1000, received=1000, calls=[];
const publication=(kind,sid,getRTCStatsReport)=>({kind,source:kind==='audio'?'microphone':'camera',trackSid:sid,track:{getRTCStatsReport}});
const hungAudio=publication('audio','hung-audio',()=>{calls.push('hung-audio');return new Promise(()=>{});});
const healthy=publication('audio','healthy',async()=>{calls.push('healthy-audio');return new Map([['audio',{id:'audio',type:'inbound-rtp',timestamp:rtcAt,bytesReceived:received,packetsReceived:received,packetsLost:0,totalSamplesReceived:received,concealedSamples:0}]]);});
healthy.isMuted=true;healthy.track.isMuted=true;
healthy.track.mediaStreamTrack={enabled:false,muted:false,readyState:'live',getSettings(){throw Error('processed settings must not be read');}};
healthy.track.getSourceTrackSettings=()=>{throw Error('remote capture settings must not be read');};
const hungVideo=publication('video','hung-video',()=>{calls.push('hung-video');return new Promise(()=>{});});
const participant={identity:'guest-one',name:'Guest',isLocal:false,trackPublications:new Map([['video',hungVideo],['audio-hung',hungAudio],['audio-good',healthy]])};
room.remoteParticipants.set('guest-one',participant);
(async()=>{
 const stop=loaded.exports.startRoomTelemetry(room,'media-room','malformed',undefined,'',()=>({enabled:true,paused:false,recoveryAttempts:3}));
 await flush(()=>calls.length===1 && statsTimers.size===1);
 advance(599);
 assert.equal(calls.length,1);
 assert.equal(samples.length,0);
 advance(1);
 await flush(()=>calls.length===3 && statsTimers.size===1);
 advance(399);
 assert.equal(samples.length,0);
 advance(1);
 await flush(()=>tasks.length===1);
 assert.equal(samples.length,1,'whole cycle publishes at 1000 ms with multiple hanging tracks');
 assert.deepEqual(calls,['hung-audio','healthy-audio','hung-video'],'audio is sampled before video');
 assert.equal(samples[0].audioPlayback.recoveryAttempts,3,'recovery counters are recorded even when stats hang');
 assert.equal(samples[0].streams.length,1);assert.equal(samples[0].streams[0].audio.receivedSamplesDelta,null);
 assert.ok(samples[0].streams[0].audioTrack,'audio stream must include publication and native track state');
 assert.equal(samples[0].streams[0].audioTrack.publicationMuted,true,'publisher intent is distinct from playback element mute');
 assert.equal(samples[0].streams[0].audioTrack.trackMuted,true);
 assert.equal(samples[0].streams[0].audioTrack.mediaTrackEnabled,false);
 assert.equal(samples[0].streams[0].audioTrack.mediaTrackMuted,false);
 assert.equal(samples[0].streams[0].audioTrack.mediaTrackReadyState,'live');
 assert.equal(samples[0].streams[0].audioTrack.capture,undefined,'remote streams never inspect local capture settings');
 // Remove the track for a complete cycle, then reinsert the same reported IDs.
 participant.trackPublications.clear();await tasks.shift().callback();
 rtcAt=3000;received=3000;participant.trackPublications.set('audio-good',healthy);await tasks.shift().callback();
 assert.equal(samples.at(-1).streams[0].audio.receivedSamplesDelta,null,'discontinued counters are pruned before reused track IDs');
 rtcAt=5000;received=5000;await tasks.shift().callback();
 assert.equal(samples.at(-1).streams[0].audio.receivedSamplesDelta,2000);
 let settingsReads=0,sourceId='source-a';
 const local=publication('audio','local',async()=>new Map([
  ['sent',{id:'sent',type:'outbound-rtp',timestamp:rtcAt,bytesSent:received,packetsSent:10,mediaSourceId:sourceId}],
  ['source-a',{id:'source-a',type:'media-source',kind:'audio',audioLevel:0.25}],
  ['other',{id:'other',type:'media-source',kind:'audio',audioLevel:0.99}],
  ['wrong-type',{id:'wrong-type',type:'inbound-rtp',audioLevel:0.88}],
 ]));
 local.isMuted=false;local.track.isMuted=false;
 local.track.mediaStreamTrack={enabled:true,muted:false,readyState:'live',getSettings(){throw Error('processed track is not original capture');}};
 local.track.getSourceTrackSettings=()=>{settingsReads++;return{sampleRate:48000,channelCount:2,noiseSuppression:true,echoCancellation:true,autoGainControl:false,voiceIsolation:false,deviceId:'secret',groupId:'secret'};};
 room.localParticipant.trackPublications.set('local',local);await tasks.shift().callback();
 let sent=samples.at(-1).streams.find(s=>s.direction==='out');
 assert.equal(sent.audioTrack.capture.sampleRate,48000);assert.equal(sent.audioTrack.capture.channelCount,2);
 assert.equal(sent.audioTrack.capture.noiseSuppression,true);assert.equal(sent.audioTrack.capture.autoGainControl,false);
 assert.equal(sent.audioTrack.capture.voiceIsolation,false);assert.equal(sent.audioTrack.capture.deviceId,undefined);
 assert.equal(sent.audioTrack.sourceAudioLevel,0.25,'source energy is linked to this RTP stream, not first media-source');
 assert.equal(settingsReads,1,'capture settings read once per publication collection');
 sourceId=undefined;await tasks.shift().callback();
 sent=samples.at(-1).streams.find(s=>s.direction==='out');assert.equal(sent.audioTrack.sourceAudioLevel,null,'unlinked audio energy remains unknown');
 sourceId='wrong-type';await tasks.shift().callback();
 sent=samples.at(-1).streams.find(s=>s.direction==='out');assert.equal(sent.audioTrack.sourceAudioLevel,null,'non media-source records cannot supply capture energy');
 local.track.getSourceTrackSettings=()=>{throw Error('capture no longer available');};await tasks.shift().callback();
 sent=samples.at(-1).streams.find(s=>s.direction==='out');assert.equal(sent.audioTrack.capture.sampleRate,null,'failed settings read does not drop RTP diagnostics');
 room.localParticipant.trackPublications.clear();
 participant.trackPublications=new Map([['hung',publication('audio','new-hung',()=>new Promise(()=>{}))]]);
 const pending=tasks.shift().callback();await flush(()=>statsTimers.size===1);stop();const afterStop=samples.length;advance(600);await pending;
 assert.equal(samples.length,afterStop,'a pending stats read cannot send connected telemetry after teardown');
 assert.equal(samples.at(-1).state,'disconnected');assert.equal(tasks.length,0);
 console.log('PASS: audio-first bounded collection, mute/track metadata, original local capture settings, linked source energy, pruned counters, interval sampling, no post-stop writes');
})().finally(()=>{if(original)Module._extensions['.ts']=original;else delete Module._extensions['.ts'];})
 .catch(error=>{console.error(error);process.exitCode=1;});
