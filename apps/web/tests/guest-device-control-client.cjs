const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),Module=require('node:module'),{EventEmitter}=require('node:events');
Module._extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {watchGuestDeviceRequests}=require('../lib/guest-device-control-client.ts'),{GUEST_DEVICE_REQUEST_TOPIC}=require('../lib/guest-device-control.ts');
const sdk=require('livekit-client');
let now=Date.now();const originalNow=Date.now;Date.now=()=>now;
const timers=new Map();global.setInterval=(fn,ms)=>{timers.set(fn,ms);return fn;};global.clearInterval=fn=>timers.delete(fn);
const reports=[];global.fetch=async(_url,options)=>{reports.push(JSON.parse(options.body));return{ok:true};};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const bytes=value=>new TextEncoder().encode(JSON.stringify(value));
const room=new EventEmitter();Object.assign(room,{state:'connected',localParticipant:{sid:'PA-1'}});
const state={devices:[{kind:'audioinput',deviceId:'new',label:'New microphone'}],selected:{audioinput:'new'},actual:{audioinput:'new'},microphoneEnabled:true,cameraEnabled:false,outputSupported:false};
let applied=0,prompt,applying=false,errors=[],gate,stateGate;
const watcher=watchGuestDeviceRequests(room,{studioId:'one',roomName:'one',identity:'guest-one',token:'token',state:async()=>{const snapshot={...state,selected:{...state.selected},actual:{...state.actual}};if(stateGate){const wait=stateGate;stateGate=undefined;await wait;}return snapshot;},apply:async(request,current)=>{applied++;if(gate)await gate;if(!current())throw new Error('invalidated');state.selected.audioinput='new';state.actual.audioinput='new';return'applied';},onRequest:(value,busy)=>{prompt=value;applying=busy;},onError:error=>errors.push(error)});
const command=(id,extra={})=>({id,participantSid:'PA-1',issuedAt:now,expiresAt:now+60000,target:state.devices[0],...extra});
const send=(request,sender)=>room.emit(sdk.RoomEvent.DataReceived,bytes(request),sender,undefined,GUEST_DEVICE_REQUEST_TOPIC);
(async()=>{
 await settle();send(command('spoof'),{identity:'studio-panel-main'});assert.equal(prompt,undefined);
 send(command('one'));assert.equal(prompt.id,'one');assert.equal(applied,0,'studio request only opens a prompt');
 await watcher.respond(false);assert.equal(applied,0);assert.equal(reports.at(-1).outcome,'declined');assert.equal(prompt,undefined);
 send(command('one'));assert.equal(prompt,undefined,'duplicate rejected after decline');
 send(command('two'));await watcher.respond(true);assert.equal(applied,1);assert.equal(reports.at(-1).outcome,'applied');assert.equal(prompt,undefined);
 send(command('expires'));now+=60001;for(const [fn,ms]of timers)if(ms===1000)fn();assert.equal(prompt,undefined);await watcher.respond(true);assert.equal(applied,1);
 send(command('disconnect'));room.state='reconnecting';room.emit(sdk.RoomEvent.Reconnecting);assert.equal(prompt,undefined);await watcher.respond(true);assert.equal(applied,1);
 room.state='connected';room.localParticipant.sid='PA-2';send(command('old-sid'));assert.equal(prompt,undefined);
 room.localParticipant.sid='PA-1';let resolve;gate=new Promise(r=>resolve=r);send(command('queued'));const accepting=watcher.respond(true);await settle();assert.equal(applying,true);room.state='reconnecting';room.emit(sdk.RoomEvent.Reconnecting);assert.equal(prompt,undefined);assert.equal(applying,true,'invalidating the prompt must keep controls locked until in-flight mutation settles');resolve();await accepting;assert.equal(applying,false,'settled invalidated mutation releases the device lock');
 assert.equal(reports.filter(report=>report.requestId==='queued'&&report.outcome==='applied').length,0,'disconnect during application cannot ACK success');
 assert.ok(errors.includes('invalidated'));
 room.state='connected';gate=undefined;state.selected.audioinput='old';state.actual.audioinput='old';let resolveState;stateGate=new Promise(resolve=>resolveState=resolve);watcher.report();await settle();send(command('report-order'));const finish=watcher.respond(true);await settle();resolveState();await finish;
 assert.equal(reports.at(-1).requestId,'report-order');assert.equal(reports.at(-1).state.selected.audioinput,'new','final ACK follows older event report and samples committed selection');assert.equal(reports.at(-2).state.selected.audioinput,'old','delayed old snapshot is serialized before final ACK');
 let finishExpiredState;stateGate=new Promise(resolve=>finishExpiredState=resolve);send(command('ack-expires'));const expiredAck=watcher.respond(true);await settle();now+=60001;finishExpiredState();await expiredAck;
 assert.equal(reports.some(report=>report.requestId==='ack-expires'),false,'expired snapshot must never be ACKed');
 assert.ok(errors.includes('Запрос устройства уже устарел'),'expiry during ACK sampling must be visible to the caster');
 // Seven thousand reporting ticks while device enumeration is stalled must
 // not build a promise queue. After completion only the original report runs.
 let unblock;stateGate=new Promise(resolve=>unblock=resolve);const before=reports.length;
 watcher.report();await settle();
 for(let i=0;i<7000;i++) watcher.report();
 unblock();await settle();await settle();
 assert.equal(reports.length-before,1,'optional reports coalesce instead of queuing behind a stalled browser');
 watcher.report();await settle();assert.equal(reports.length-before,2,'periodic reporting resumes after enumeration');
 watcher.stop();assert.equal(timers.size,0);assert.equal(room.listenerCount(sdk.RoomEvent.DataReceived),0);
 const {retainSessionHttpBearer}=require('../lib/session-http-bearer.ts');
 const jwt=exp=>'header.'+Buffer.from(JSON.stringify({iss:'fixture',sub:'guest-one',exp,video:{room:'one'},metadata:JSON.stringify({studioId:'one',role:'guest'})})).toString('base64url')+'.signature';
 const old=jwt(100),fresh=jwt(200),owner=retainSessionHttpBearer(old),sent=[],authErrors=[];
 let retryWatcher;
 try {
  global.fetch=async(_url,options)=>{sent.push(options.headers.authorization);if(sent.length===1){assert.equal(owner.update(fresh,old),true);return{ok:false,status:401}}return{ok:true,status:200}};
  retryWatcher=watchGuestDeviceRequests(room,{studioId:'one',roomName:'one',identity:'guest-one',token:old,state:async()=>state,apply:async()=>{throw Error('not a device command')},onRequest(){},onError:error=>authErrors.push(error)});
  await settle();await settle();
  assert.equal(sent.length,2,'retry a stale 401 only with an accepted newer credential');assert.ok(sent[0]==='Bearer '+old&&sent[1]==='Bearer '+fresh);
  assert.deepEqual(authErrors,[],'a resolved token-rotation race must not display a device failure');
  sent.length=0;global.fetch=async(_url,options)=>{sent.push(options.headers.authorization);return{ok:false,status:403}};
  retryWatcher.report();await settle();assert.equal(sent.length,1,'explicit denial must not be retried');assert.equal(authErrors.length,1);
 }finally{retryWatcher?.stop();owner.release();}
 console.log('PASS: explicit accept/decline only, spoof/replay/SID rejected, expiry/disconnect clear prompt, invalidated mutation retains lock until settled, no stale success ACK, ACK-sampling expiry visible, serialized fresh reports and lifecycle cleanup');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>Date.now=originalNow);
