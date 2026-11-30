'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{createRequire}=require('node:module'),{EventEmitter}=require('node:events');
const tick=()=>new Promise(r=>setImmediate(r));
const ticket=letter=>'rp1_'+letter.repeat(43),link=(letter,server='https://studio.example')=>'castlink-remote://connect?server='+encodeURIComponent(server)+'#'+ticket(letter);
async function fixture({failStop=false,holdStop=false,standalone=false,pickerCancel=false,pairPending=false,loadPending=false,pickerPending=false,noUri=false,pairError=false,loadError=false}={}){
 let startupTimeout;
 const setFixtureTimeout=(callback,delay,...args)=>{
  if(delay!==25)return setTimeout(callback,delay,...args);
  const timer={callback:()=>callback(...args)};
  startupTimeout=timer;
  return timer;
 };
 const clearFixtureTimeout=timer=>{if(timer===startupTimeout)startupTimeout=undefined;else clearTimeout(timer);};
 const filename=path.resolve(__dirname,'../src/remote-pc-helper.cjs'),localRequire=createRequire(filename),handlers=new Map(),windows=[],pairs=[],order=[];
 let nativeState,shortcutCalls=0,leaseCalls=0,dialogCalls=0,unblock;const barrier=holdStop?new Promise(resolve=>unblock=resolve):Promise.resolve();
 const app=new EventEmitter();Object.assign(app,{isPackaged:false,quitCount:0,whenReady:()=>Promise.resolve(),quit(){this.quitCount++;}});
 class Window extends EventEmitter{constructor(){super();this.dead=false;this.webContents=new EventEmitter();Object.assign(this.webContents,{mainFrame:{url:''},setWindowOpenHandler(){},send(){}});windows.push(this);}setMenu(){}isDestroyed(){return this.dead;}show(){}focus(){}getBounds(){return{x:0,y:0,width:620,height:270};}setMinimumSize(){}setBounds(value){this.bounds=value;}setContentProtection(value){this.protected=value;}setAlwaysOnTop(value){this.onTop=value;}showInactive(){this.shownInactive=true;}minimize(){this.minimized=true;}loadURL(url){this.webContents.mainFrame.url=url;if(loadError)return Promise.reject(Error('Load failure'));return loadPending?new Promise(()=>{}):Promise.resolve();}destroy(){if(this.dead)return;this.dead=true;order.push('destroy-'+windows.indexOf(this));this.emit('closed');}}
 const ipcMain={handle:(n,f)=>handlers.set(n,f),removeHandler:n=>handlers.delete(n)};
 const ses={setDisplayMediaRequestHandler(){},setPermissionCheckHandler(){},setPermissionRequestHandler(){}};
 const capture={createCaptureGate:()=>({select(){},dispose(){order.push('capture-dispose');}}),bindSelectedSource:()=>({kind:'window',hwnd:'123'}),createRemotePicker:()=>{let finish;return {choose:async()=>pickerPending?new Promise(resolve=>finish=resolve):pickerCancel?null:({source:{id:'window:123:82',name:'Own fixture'},audio:false}),dispose(){order.push('picker-dispose');finish?.(null);}};}};
 let nextSession=0;
 const sessions={createRemoteSession:()=>{const id=nextSession++;return{pair:async value=>{pairs.push(value);if(pairError)throw Error('Pair rejected');if(pairPending)return new Promise(()=>{});order.push('pair-'+id);return{publisher:{identity:'helper',token:'narrow',url:'wss://lk.example'},context:{sessionId:'session',generation:'generation',owner:{identity:'guest-owner',sid:'PA_owner'}}};},published:async()=>{order.push('published-'+id);},lease:async()=>{leaseCalls++;},selected:async()=>{},stop:async()=>{order.push('stop-'+id);if(id===0){await barrier;if(failStop)throw Error('Native release failed');}order.push('stopped-'+id);}};}};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(filename,'utf8'),{module,__dirname:path.dirname(filename),require:n=>n==='./remote-pc-capture.cjs'?capture:n==='./remote-pc-session.cjs'?sessions:n==='./remote-pc-input.cjs'?{createRemotePcInputController:options=>{nativeState=options.onState;return{};}}:localRequire(n),process:{...process,argv:noUri?['app']:['app',standalone?link('a').replace('castlink-remote:','castlink-share:'):link('a')]},URL,Buffer,Uint8Array,AbortSignal,performance,setInterval,clearInterval,setTimeout:setFixtureTimeout,clearTimeout:clearFixtureTimeout},{filename});
 await module.exports.runRemotePcHelper({standalone,scheme:standalone?'castlink-share:':'castlink-remote:',startupTimeoutMs:25,app,BrowserWindow:Window,ipcMain,session:{fromPartition:()=>ses},desktopCapturer:{},screen:{getDisplayMatching:()=>({workArea:{x:0,y:0,width:1920,height:1080}})},globalShortcut:{register:()=>{shortcutCalls++;return true;},unregister(){shortcutCalls++;}},dialog:{showMessageBox:async()=>{dialogCalls++;return{};}}});await tick();await tick();
 return{app,windows,pairs,order,handlers,async expireStartup(){assert.ok(startupTimeout,'startup deadline armed');startupTimeout.callback();await tick();},unblock,leaseCalls:()=>leaseCalls,dialogCalls:()=>dialogCalls,nativeState:value=>nativeState(value),shortcutCalls:()=>shortcutCalls,invite:(letter,server)=>app.emit('second-instance',{},['app',standalone?link(letter,server).replace('castlink-remote:','castlink-share:'):link(letter,server)]),stop(){const window=windows.at(-1);return handlers.get('remote-pc:stop')({sender:window.webContents,senderFrame:window.webContents.mainFrame});}};
}
test('replacement tickets queue one latest exact-origin request and drain only after old cleanup',async()=>{
 const f=await fixture({holdStop:true});f.invite('b');f.invite('b');f.invite('c');f.invite('z','https://foreign.example');f.invite('a');await tick();assert.deepEqual(f.pairs,[ticket('a')]);
 const closing=f.stop();await tick();assert.equal(f.windows[0].dead,false,'old owned window stays until native stop finishes');assert.equal(f.pairs.length,1,'no new picker/pair before exact old cleanup');f.unblock();await closing;await tick();await tick();
 assert.deepEqual(f.pairs,[ticket('a'),ticket('c')],'same-ticket dedup, latest only; foreign origin never replaces queue');assert.equal(f.windows[0].dead,true);assert.ok(f.order.indexOf('destroy-0')<f.order.indexOf('pair-1'));assert.equal(f.app.quitCount,0,'handoff must not quit the shared helper process');await f.stop();assert.equal(f.app.quitCount,1);
});
test('owned windows close and queued exact-origin handoff survives a native release rejection',async()=>{
 const f=await fixture({failStop:true});f.invite('b');await f.stop().catch(()=>{});await tick();await tick();assert.equal(f.windows[0].dead,true,'native release error cannot strand publisher window');assert.deepEqual(f.pairs,[ticket('a'),ticket('b')]);await f.stop();assert.equal(f.app.quitCount,1);
});

test('native sole-owner local Stop closes capture immediately; ordinary paused state preserves capture',async()=>{const f=await fixture({holdStop:true});f.nativeState({ready:false,active:false,pointerReady:false,stopped:false});assert.equal(f.windows[0].dead,false,'geometry/desktop pause is not a local Stop');f.nativeState({ready:false,active:false,pointerReady:false,stopped:true});assert.equal(f.windows[0].dead,true,'native local Stop tears down capture before a blocked cleanup ACK');assert.equal(f.shortcutCalls(),0,'Electron must not compete with native RegisterHotKey');f.nativeState({ready:false,stopped:true});f.unblock();await tick();await tick();assert.equal(f.app.quitCount,1,'duplicate stopped events share one cleanup');});

test('standalone terminal Stop discards queued launch and quits rather than opening another picker',async()=>{const f=await fixture({standalone:true,holdStop:true});const stopping=f.stop();f.invite('b');f.unblock();await stopping;await tick();assert.deepEqual(f.pairs,[ticket('a')]);assert.equal(f.app.quitCount,1);});
test('standalone picker cancel exits and destroys owned publisher',async()=>{const f=await fixture({standalone:true,pickerCancel:true});assert.equal(f.windows[0].dead,true);assert.equal(f.app.quitCount,1);});
for(const stage of ['pairPending','loadPending','pickerPending'])test('standalone bounded startup closes at '+stage,async()=>{const f=await fixture({standalone:true,[stage]:true});await f.expireStartup();assert.equal(f.windows[0].dead,true);assert.equal(f.app.quitCount,1);});

test('standalone validates current authority before publication; legacy helper starts only after publication',async()=>{const component=await fixture({standalone:true,pickerPending:true}),legacy=await fixture();assert.ok(component.leaseCalls()>0);assert.equal(legacy.leaseCalls(),0);await component.stop();await legacy.stop();});
test('standalone no URI quits quietly without any window or message box',async()=>{const f=await fixture({standalone:true,noUri:true});assert.equal(f.windows.length,0);assert.equal(f.dialogCalls(),0);assert.equal(f.app.quitCount,1);});
for(const stage of ['pairError','loadError'])test('standalone startup '+stage+' cleans up and exits',async()=>{const f=await fixture({standalone:true,[stage]:true});assert.equal(f.windows[0].dead,true);assert.equal(f.app.quitCount,1);assert.ok(f.order.includes('stopped-0'));});
test('standalone native release failure still destroys owned window and never drains queued ticket',async()=>{const f=await fixture({standalone:true,failStop:true,holdStop:true});const stopping=f.stop();f.invite('b');f.unblock();await stopping;await tick();assert.equal(f.windows[0].dead,true);assert.deepEqual(f.pairs,[ticket('a')]);assert.equal(f.app.quitCount,1);});

test('standalone fresh same-origin Retry while picker is open retires old helper then opens only latest explicit ticket',async()=>{const f=await fixture({standalone:true,pickerPending:true,holdStop:true});f.invite('a');f.invite('z','https://foreign.example');await tick();assert.equal(f.order.includes('stop-0'),false,'same ticket and foreign server cannot retire selection');f.invite('b');await tick();f.invite('b');f.invite('c');f.invite('z','https://foreign.example');await tick();assert.ok(f.order.includes('picker-dispose'),'real picker disposal resolves old in-flight choose');assert.ok(f.order.includes('stop-0'),'replacement closes local authority immediately');assert.deepEqual(f.pairs,[ticket('a')],'new picker cannot run before exact old native cleanup');assert.equal(f.app.quitCount,0);f.unblock();await tick();await tick();await tick();assert.deepEqual(f.pairs,[ticket('a'),ticket('c')]);assert.ok(f.order.indexOf('stopped-0')<f.order.indexOf('pair-1'));assert.ok(f.order.indexOf('destroy-0')<f.order.indexOf('pair-1'));assert.equal(f.app.quitCount,0,'explicit replacement never loses new ticket to terminal-stop callbacks');await f.stop();assert.equal(f.app.quitCount,1);});


test('actual published handler shows compact protected topmost owner controls instead of minimizing',async()=>{
 const f=await fixture({standalone:true}),window=f.windows[0],event={sender:window.webContents,senderFrame:window.webContents.mainFrame};
 const config=await f.handlers.get('remote-pc:config')(event);
 try{
  assert.deepEqual(JSON.parse(JSON.stringify(config.controls)),{sessionId:'session',generation:'generation',owner:{identity:'guest-owner',sid:'PA_owner'}});
  assert.equal(JSON.stringify(config).includes('nativeToken'),false);
  await f.handlers.get('remote-pc:published')(event,{captureId:config.captureId,helperSid:'PA_helper',videoTrackSid:'TR_video'});
  assert.equal(window.minimized,undefined);assert.equal(window.onTop,true);assert.equal(window.protected,true);assert.equal(window.shownInactive,true);
  assert.equal(window.bounds.width,420);assert.equal(window.bounds.height,340);
 }finally{await f.stop();}
});
