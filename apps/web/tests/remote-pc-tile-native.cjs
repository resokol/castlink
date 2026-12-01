// Actual controller hook -> frozen desktop MAC/replay/lease gate. No OS effects.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),crypto=require('node:crypto').webcrypto;
const {createInputGate}=require('../../desktop/src/remote-pc-input-gate.cjs');
const {createRemotePcInputController}=require('../../desktop/src/remote-pc-input.cjs');
const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream'),path=require('node:path'),os=require('node:os');
function fixture(withRaw=false,sourceSize={width:1600,height:900}){
 const effects=[],frames=[],receipts=[],native=[],handlers=new Map(),windowHandlers=new Map(),docHandlers=new Map(),sequences={move:0,reliable:0};let heartbeat,now=0,lease=0,signGate,failEvent;
 const wall=Date.now();
 class FixtureDate extends Date { static now(){return wall;} }
 let sender,signStarted,notifySigning;
 let rect={left:0,top:0,width:400,height:400},css={objectFit:'contain',objectPosition:'50% 50%',transform:'none',rotate:'none',scale:'none'};
 const editor={},button={},document={hidden:false,activeElement:null,addEventListener:(k,f)=>docHandlers.set(k,f),removeEventListener:k=>docHandlers.delete(k)};
 const shell={parentElement:null,clientHeight:400,querySelector:()=>video,contains:node=>[editor,button,video,shell].includes(node),focus(){document.activeElement=shell;},addEventListener:(k,f)=>handlers.set(k,f),removeEventListener:k=>handlers.delete(k),setPointerCapture(){},hasPointerCapture:()=>false};
 const video={parentElement:shell,readyState:2,videoWidth:sourceSize.width,videoHeight:sourceSize.height,paused:false,ended:false,getBoundingClientRect:()=>rect};
 let credential={sessionId:'s',generation:'g',captureId:'c',grantId:'grant',revision:1,geometryRevision:1,helper:{identity:'guest-owner',sid:'PA_owner'},inputKey:Buffer.alloc(32,3).toString('base64url'),expiresAt:FixtureDate.now()+10000};
 let raw,rawRoot;const rawErrors=[],rawCommands=[];
 const gate=createInputGate({now:()=>now,wall:()=>FixtureDate.now(),input:async frame=>{try{if(raw)await raw.input(frame);native.push(frame.event);}catch(error){rawErrors.push(error.code);throw error;}},releaseAll:()=>{native.push({type:'releaseAll'});if(raw)void raw.releaseAll().catch(error=>rawErrors.push(error.code));}});
 const room={state:'connected',remoteParticipants:new Map(),localParticipant:{identity:'guest-controller',sid:'PA_controller',publishData:async(bytes,options)=>{const frame=JSON.parse(new TextDecoder().decode(bytes));if(frame.event.type==='key'&&frame.event.down&&frame.event.code===failEvent){failEvent=undefined;throw Error('fixture publish failure');}frames.push(frame);receipts.push({event:frame.event,accepted:gate.receive({senderSid:'PA_controller',topic:options.topic,bytes})});await gate.settled();}}};
 const renew=()=>{now+=200;gate.authorize({...credential,controller:{identity:room.localParticipant.identity,sid:room.localParticipant.sid},leaseSerial:++lease,receivedAt:now,deadline:now+750,serverTime:FixtureDate.now()});};renew();
 const ready=withRaw?(async()=>{
  rawRoot=fs.mkdtempSync(path.join(os.tmpdir(),'castlink-web-raw-'));fs.mkdirSync(path.join(rawRoot,'remote-input'));fs.writeFileSync(path.join(rawRoot,'remote-input/CastLink.RemoteInput.exe'),'fixture only - never executed');
  raw=createRemotePcInputController({resourcesPath:rawRoot,platform:'win32',now:()=>FixtureDate.now(),spawn:()=>{
   const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};let buffer='';
   child.stdin.on('data',bytes=>{buffer+=bytes;while(buffer.includes('\n')){const end=buffer.indexOf('\n'),command=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);rawCommands.push(command);queueMicrotask(()=>child.stdout.write(JSON.stringify({id:command.id,ok:true,state:{captureId:'c',geometry:{...sourceSize,revision:1},ready:true,pointerReady:true,active:command.op!=='stop'}})+'\n'));}});return child;
  }});
  await raw.bind({captureId:'c',source:{kind:'window',hwnd:'123'},video:{...sourceSize},mapping:{kind:'dwm-frame'},fullInputPause:true});
  await raw.activate({grantId:'grant',revision:1,leaseSerial:1,captureId:'c',geometryRevision:1,expiresAt:FixtureDate.now()+700});
 })():Promise.resolve();
 const track={source:'screen_share',participant:{identity:'guest-owner',sid:'PA_owner'},publication:{trackSid:'TR_video',track:{mediaStreamTrack:{readyState:'live'}}}};
 const session={id:'s',generation:'g',phase:'sharing',owner:{identity:'guest-owner',sid:'PA_owner'},source:{helper:credential.helper,videoTrackSid:'TR_video',geometry:{revision:1},inputStatus:{state:'ready',pointerReady:true}},grant:{id:'grant',revision:1,phase:'active',controller:{identity:room.localParticipant.identity,sid:room.localParticipant.sid}}};
 const globals={exports:{},crypto:{subtle:{importKey:(...args)=>crypto.subtle.importKey(...args),sign:async(...args)=>{if(signGate){notifySigning();await signGate;}return crypto.subtle.sign(...args);}}},atob,btoa,TextEncoder,Uint8Array,Date:FixtureDate,setTimeout,clearTimeout,requestAnimationFrame:cb=>{cb();return 1;},cancelAnimationFrame(){},document,window:{setInterval:cb=>(heartbeat=cb,1),clearInterval(){},addEventListener:(k,f)=>windowHandlers.set(k,f),removeEventListener:k=>windowHandlers.delete(k)},getComputedStyle:node=>node===video?css:{transform:'none',rotate:'none',scale:'none'}};
 function load(name,mocks={}){const out={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(__dirname+'/../lib/'+name+'.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{...globals,exports:out,require:id=>mocks[id]||require(id)});return out;}
 const protocol=load('remote-pc-protocol'),input=load('remote-pc-input'),hook=load('use-remote-pc-tile',{'react':{useEffect:effect=>{const dispose=effect();if(dispose)effects.push(dispose);},useState:()=>[false,()=>{}],useRef:value=>({current:value})},'./use-remote-pc':{useRemotePc:()=>({ready:true,sessions:[session],requests:[]})},'./remote-pc-client':{remotePcSnapshot:()=>({ready:true,sessions:[session],requests:[]}),remotePcCredential:()=>credential,remotePcServerTime:()=>FixtureDate.now(),remotePcInputSequences:()=>sequences,remotePcRequest:async()=>({})},'./remote-pc-input':{...input,createRemotePcInputSender:options=>(sender=input.createRemotePcInputSender(options))},'./remote-pc-protocol':protocol});
 const api=hook.useRemotePcTile(room,{current:shell},track),event=extra=>({type:'pointerdown',target:video,clientX:200,clientY:200,button:0,pointerId:1,preventDefault(){},stopPropagation(){},...extra});
 const settle=async()=>{
  if(signGate){
   // Every blocked-signing case uses the cached key, so the serialized sender
   // must reach the hold before the next turn, even if it never signs.
   const reachedSigner=await Promise.race([
    signStarted.then(()=>true),
    new Promise(resolve=>setImmediate(()=>resolve(false))),
   ]);
   assert.equal(reachedSigner,true,'input reached the controlled signer');
   return;
  }
  await sender.flush().catch(()=>{});
  // A failed dispatch can enqueue its release from a rejection handler.
  await sender.flush().catch(()=>{});
  await gate.settled();
 };
 const click=async()=>{handlers.get('pointerdown')(event());await settle();handlers.get('pointerup')(event({type:'pointerup'}));await settle();};
 const inside=target=>{document.activeElement=target;handlers.get('blur')({relatedTarget:target});};
 return{api,frames,receipts,native,replaceCredential(changes){credential={...credential,...changes};},failPublish:code=>{failEvent=code;},ready,rawErrors,rawCommands,async renewNative(){renew();await raw.renew({grantId:'grant',revision:1,leaseSerial:lease,captureId:'c',geometryRevision:1,expiresAt:FixtureDate.now()+700});},handlers,windowHandlers,docHandlers,editor,button,document,shell,video,event,settle,click,inside,renew,heartbeat:()=>heartbeat(),rect:value=>{rect=value;},css:value=>{css={...css,...value};},blockSign(){signStarted=new Promise(resolve=>notifySigning=resolve);signGate=new Promise(resolve=>this.unblock=()=>{signGate=undefined;resolve();});},async close(){effects.reverse().forEach(f=>f());await settle();gate.close();if(raw)await raw.stop();if(rawRoot)fs.rmSync(rawRoot,{recursive:true,force:true});}};
}
(async()=>{
 const hover=fixture();try{
  await hover.click();const before=hover.frames.length;
  hover.handlers.get('pointermove')(hover.event({type:'pointermove',clientY:20}));await hover.settle();
  assert.equal(hover.frames.length,before,'hover over healthy letterbox does not release input');
  hover.heartbeat();await hover.settle();await hover.api.text('still controlling after letterbox');
  assert.equal(hover.native.at(-1).text,'still controlling after letterbox');
  hover.handlers.get('pointerdown')(hover.event());await hover.settle();const drag=hover.frames.length;
  hover.handlers.get('pointermove')(hover.event({type:'pointermove',clientY:20}));await hover.settle();
  assert.ok(hover.frames.slice(drag).some(frame=>frame.event.type==='releaseAll'),'unmapped held drag still releases remote button');
 }finally{await hover.close();}
 const renewal=fixture();try{
  await renewal.click();renewal.blockSign();
  renewal.handlers.get('keydown')(renewal.event({type:'keydown',target:renewal.shell,code:'ArrowRight',key:'ArrowRight'}));await renewal.settle();
  renewal.replaceCredential({expiresAt:Date.now()+11000});renewal.unblock();await renewal.settle();
  assert.ok(renewal.native.some(event=>event.type==='key'&&event.down&&event.code==='ArrowRight'),'ordinary lease renewal during MAC preserves queued input');
  renewal.handlers.get('keyup')(renewal.event({type:'keyup',target:renewal.shell,code:'ArrowRight',key:'ArrowRight'}));await renewal.settle();
  await renewal.api.text('still controlling after renewal');assert.equal(renewal.native.at(-1).text,'still controlling after renewal');
  renewal.blockSign();const stale=renewal.api.text('must reject changed input key');await renewal.settle();
  renewal.replaceCredential({inputKey:Buffer.alloc(32,4).toString('base64url')});renewal.unblock();
  await assert.rejects(stale,/focus changed/i);assert.equal(renewal.native.some(event=>event.text==='must reject changed input key'),false);
 }finally{await renewal.close();}
 console.log('PASS actual hook healthy letterbox hover and lease-renewal MAC race; changed authority stays blocked');
 const fractional=fixture(true,{width:1920,height:664});try{
  await fractional.ready;const rect={left:34,top:136,width:998.11669921875,height:585},point={clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2};fractional.rect(rect);
  const click=async()=>{fractional.handlers.get('pointerdown')(fractional.event(point));await fractional.settle();fractional.handlers.get('pointerup')(fractional.event({...point,type:'pointerup'}));await fractional.settle();};
  await click();assert.ok(fractional.native.some(event=>event.type==='button'&&event.down&&event.x===32768&&event.y===32768),'neutral click on exact QA fractional mapping reaches native gate/raw adapter');
  fractional.handlers.get('keydown')(fractional.event({type:'keydown',target:fractional.shell,code:'ArrowRight',key:'ArrowRight'}));fractional.handlers.get('keyup')(fractional.event({type:'keyup',target:fractional.shell,code:'ArrowRight',key:'ArrowRight'}));await fractional.api.text('fractional 中文 👋');fractional.heartbeat();await fractional.settle();assert.ok(fractional.native.some(event=>event.type==='key'&&event.down&&event.code==='ArrowRight'));assert.ok(fractional.native.some(event=>event.type==='text'&&event.text==='fractional 中文 👋'));assert.deepEqual(fractional.rawErrors,[]);
  fractional.blockSign();const late=fractional.api.text('must drop after real geometry loss');await fractional.settle();fractional.rect({...rect,width:0});fractional.heartbeat();fractional.rect(rect);fractional.unblock();await assert.rejects(late,/focus|changed/i);await fractional.settle();await assert.rejects(fractional.api.text('no automatic fractional recovery'),/focus/i);assert.equal(fractional.native.some(event=>event.type==='text'&&event.text==='must drop after real geometry loss'),false);
  await fractional.renewNative();await click();await fractional.api.text('fresh fractional recovery');await fractional.settle();assert.equal(fractional.native.at(-1).text,'fresh fractional recovery');assert.deepEqual(fractional.rawErrors,[]);
 }finally{await fractional.close();}console.log('PASS actual QA fractional geometry through hook/gate/raw: neutral point/key/text, post-MAC loss fencing and fresh-click recovery');
 const gestures=fixture(true);try{
  await gestures.ready;await gestures.click();
  for(const [code,key,modifier,drag]of [['ControlLeft','Control','ctrlKey',false],['ShiftLeft','Shift','shiftKey',false],['ControlLeft','Control','ctrlKey',true]]){
   await gestures.renewNative();gestures.handlers.get('keydown')(gestures.event({type:'keydown',target:gestures.shell,code,key,[modifier]:true}));await gestures.settle();const start=gestures.frames.length;
   gestures.handlers.get('pointerdown')(gestures.event({[modifier]:true}));await gestures.settle();if(drag){gestures.handlers.get('pointermove')(gestures.event({type:'pointermove',clientX:250,[modifier]:true}));await gestures.settle();}gestures.heartbeat();await gestures.settle();gestures.handlers.get('pointerup')(gestures.event({type:'pointerup',[modifier]:true}));await gestures.settle();
   assert.deepEqual(gestures.frames.slice(start).filter(frame=>frame.event.type==='button').map(frame=>frame.event.down),[true,false],code+(drag?' drag':' click')+' forwards both button transitions under existing focus');
   if(drag)assert.ok(gestures.native.some(event=>event.type==='move'&&event.x===40959),'modifier drag reaches real native adapter');
   gestures.handlers.get('keyup')(gestures.event({type:'keyup',target:gestures.shell,code,key}));await gestures.settle();assert.deepEqual(gestures.rawErrors,[]);
  }
  gestures.handlers.get('keydown')(gestures.event({type:'keydown',target:gestures.shell,code:'ControlLeft',key:'Control',ctrlKey:true}));await gestures.settle();gestures.windowHandlers.get('blur')();await gestures.settle();await gestures.renewNative();const lost=gestures.frames.length;
  gestures.handlers.get('pointerdown')(gestures.event({ctrlKey:true}));gestures.handlers.get('pointerup')(gestures.event({type:'pointerup',ctrlKey:true}));gestures.handlers.get('pointerdown')(gestures.event());gestures.heartbeat();await gestures.settle();assert.equal(gestures.frames.length,lost,'held modifier cannot reacquire a lost focus latch even when event modifier flag is absent');
  await assert.rejects(gestures.api.text('no modifier rearm'),/focus/i);gestures.windowHandlers.get('keyup')({code:'ControlLeft'});await gestures.click();await gestures.api.text('fresh neutral recovery');await gestures.settle();assert.equal(gestures.native.at(-1).text,'fresh neutral recovery');assert.deepEqual(gestures.rawErrors,[]);
 }finally{await gestures.close();}console.log('PASS actual hook -> gate/raw adapter: focused Ctrl/Shift clicks and modifier drag, held modifier cannot recover lost latch');
 const unfocusedModifier=fixture(true);try{
  await unfocusedModifier.ready;await unfocusedModifier.click();
  unfocusedModifier.windowHandlers.get('blur')();await unfocusedModifier.settle();await unfocusedModifier.renewNative();
  const framesBefore=unfocusedModifier.frames.length,nativeBefore=unfocusedModifier.native.length;
  unfocusedModifier.handlers.get('keydown')(unfocusedModifier.event({type:'keydown',target:unfocusedModifier.shell,code:'ControlLeft',key:'Control',ctrlKey:true}));
  await unfocusedModifier.click();
  assert.equal(unfocusedModifier.frames.length,framesBefore,'an observed held modifier on the unfocused tile prevents reacquisition');
  assert.equal(unfocusedModifier.native.length,nativeBefore,'the held key and blocked click never reach the native adapter');
  unfocusedModifier.windowHandlers.get('keyup')({code:'ControlLeft'});
  await unfocusedModifier.click();await unfocusedModifier.api.text('neutral click after modifier release');
  assert.equal(unfocusedModifier.native.at(-1).text,'neutral click after modifier release');
 }finally{await unfocusedModifier.close();}
 const raw=fixture(true);try{
  await raw.ready;await raw.click();raw.inside(raw.button);await raw.settle();const start=raw.frames.length;
  raw.blockSign();const chord=raw.api.chord(['AltLeft','Tab']);await raw.settle();raw.heartbeat();raw.unblock();await chord;await raw.settle();
  assert.deepEqual(raw.rawErrors,[],'interleaved heartbeat must pass actual raw adapter held-state validation');
  const ordered=raw.frames.slice(start);assert.equal(ordered[0].event.code,'AltLeft');assert.equal(ordered[0].event.down,true);assert.equal(ordered[1].event.type,'heartbeat');assert.deepEqual(ordered[1].event.pressedKeys,['AltLeft']);
  assert.deepEqual(raw.native.filter(e=>e.type==='key').map(e=>[e.code,e.down]),[['AltLeft',true],['Tab',true],['Tab',false],['AltLeft',false]]);
  assert.equal(raw.rawCommands.some(command=>command.op==='releaseAll'),false,'normal chord interleaving must not pause the raw receiver');raw.heartbeat();await raw.settle();assert.deepEqual(raw.frames.at(-1).event.pressedKeys,[]);assert.deepEqual(raw.rawErrors,[]);for(let i=0;i<4;i++){await raw.renewNative();raw.heartbeat();await raw.settle();}await raw.api.text('editor after chord 中文');await raw.settle();assert.equal(raw.native.at(-1).text,'editor after chord 中文');assert.deepEqual(raw.rawErrors,[],'long editor heartbeats and text stay synchronized through actual renewed raw authority');raw.failPublish('Tab');await assert.rejects(raw.api.chord(['AltLeft','Tab']),/publish failure/);await raw.settle();assert.ok(raw.rawCommands.some(command=>command.op==='releaseAll'),'partial chord publish failure releases synthetic held Alt');await assert.rejects(raw.api.text('failure must clear latch'),/focus/i);
 }finally{await raw.close();}console.log('PASS actual hook -> frozen gate -> real raw adapter: blocked Alt MAC, interleaved heartbeat held snapshot, complete chord without pause');
 if(!process.env.CASTLINK_GEOMETRY_ONLY){const f=fixture();try{
 await f.click();f.handlers.get('keydown')(f.event({type:'keydown',target:f.shell,code:'ControlLeft',key:'Control'}));await f.settle();const transition=f.native.length;
 f.inside(f.editor);await f.settle();assert.ok(f.native.slice(transition).some(e=>e.type==='key'&&e.code==='ControlLeft'&&!e.down),'owned editor transition releases held key individually');assert.equal(f.native.slice(transition).some(e=>e.type==='releaseAll'),false,'owned editor must preserve gate synchronization');
 f.windowHandlers.get('keyup')({code:'ControlLeft'});f.renew();f.heartbeat();await f.settle();await f.api.text('中文 👋 é');await f.settle();assert.ok(f.native.some(e=>e.type==='text'&&e.text==='中文 👋 é'),'native accepts committed editor text after renewed lease');
 f.inside(f.button);f.renew();f.heartbeat();await f.settle();await f.api.chord(['AltLeft','Tab']);await f.settle();assert.deepEqual(f.native.filter(e=>e.type==='key').slice(-4).map(e=>[e.code,e.down]),[['AltLeft',true],['Tab',true],['Tab',false],['AltLeft',false]]);assert.ok(f.receipts.every(frame=>frame.accepted),'all normal click/editor/shortcut frames pass frozen gate');
 f.document.activeElement=f.shell;f.handlers.get('pointerdown')(f.event({pointerId:2}));await f.settle();const heldButton=f.native.length;f.inside(f.editor);await f.settle();assert.ok(f.native.slice(heldButton).some(e=>e.type==='button'&&e.button===0&&!e.down),'owned editor releases a held pointer button without reset');assert.equal(f.native.slice(heldButton).some(e=>e.type==='releaseAll'),false);f.windowHandlers.get('pointerup')({button:0});
 for(let i=0;i<4;i++){f.renew();f.heartbeat();await f.settle();assert.equal(f.receipts.at(-1).event.type,'heartbeat');assert.equal(f.receipts.at(-1).accepted,true);}
 f.windowHandlers.get('blur')();await f.settle();f.renew();const paused=f.frames.length;f.heartbeat();await assert.rejects(f.api.text('must not rearm'),/focus/i);await assert.rejects(f.api.chord(['AltLeft','Tab']),/focus/i);await f.settle();assert.equal(f.frames.length,paused,'external blur remains inactive under renewed native lease');f.renew();await f.click();f.inside(f.editor);await f.settle();f.document.hidden=true;f.docHandlers.get('visibilitychange')();await f.settle();f.renew();f.document.hidden=false;await assert.rejects(f.api.text('hidden latch cannot recover'),/focus/i);await assert.rejects(f.api.chord(['AltLeft','Tab']),/focus/i);
 }finally{await f.close();}console.log('PASS actual hook -> frozen native gate: held-key UP, editor/shortcut synchronization, renewed-editor heartbeat and external-blur latch');}
 const f=fixture();try{
 await f.click();const geometryProbe=f.frames.length;f.rect({left:0,top:0,width:0,height:0});f.heartbeat();await f.settle();assert.deepEqual(f.frames.slice(geometryProbe).map(frame=>frame.event.type),['releaseAll'],'zero rendered rectangle immediately releases instead of heartbeat');f.rect({left:0,top:0,width:400,height:400});f.renew();await f.click();f.blockSign();const late=f.api.text('late signed text');await f.settle();const collapsed=f.frames.length;f.rect({left:0,top:0,width:0,height:0});f.heartbeat();
 f.handlers.get('keydown')(f.event({type:'keydown',target:f.shell,code:'ArrowRight',key:'ArrowRight'}));f.handlers.get('pointermove')(f.event({type:'pointermove'}));f.handlers.get('wheel')(f.event({type:'wheel',deltaX:0,deltaY:120,deltaMode:0}));
 await assert.rejects(f.api.text('collapsed'),/focus/i);await assert.rejects(f.api.chord(['AltLeft','Tab']),/focus/i);f.unblock();await assert.rejects(late,/focus|changed/i);await f.settle();assert.deepEqual(f.frames.slice(collapsed).map(frame=>frame.event.type),['releaseAll'],'collapse releases and blocks all normal effects, including post-MAC text');
 f.rect({left:0,top:0,width:400,height:400});f.renew();await assert.rejects(f.api.text('no automatic recovery'),/focus/i);const restored=f.frames.length;f.heartbeat();f.handlers.get('keydown')(f.event({type:'keydown',target:f.shell,code:'ArrowLeft',key:'ArrowLeft'}));await f.settle();assert.equal(f.frames.length,restored);await f.click();await f.api.text('fresh click');await f.settle();assert.equal(f.native.at(-1).text,'fresh click');
 for(const rect of [{left:NaN,top:0,width:400,height:400},{left:0,top:0,width:Infinity,height:400}]){f.rect(rect);await assert.rejects(f.api.text('invalid rectangle'),/focus/i);f.rect({left:0,top:0,width:400,height:400});f.renew();await assert.rejects(f.api.text('still needs click'),/focus/i);await f.click();}
 f.css({objectPosition:'999px 999px'});await assert.rejects(f.api.chord(['AltLeft','Tab']),/focus/i);f.css({objectPosition:'50% 50%'});await assert.rejects(f.api.text('unmappable source cleared latch'),/focus/i);
 }finally{await f.close();}console.log('PASS actual hook collapse/nonfinite/unmappable geometry: all effects blocked, late MAC dropped, release and click-only recovery through frozen gate');
})().catch(e=>{console.error(e);process.exitCode=1;});
