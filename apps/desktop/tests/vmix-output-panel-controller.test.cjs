'use strict';

const { EventEmitter } = require('node:events');
const { existsSync, mkdtempSync, rmSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');
const { createVmixOutputPanel } = require('../src/vmix-output-panel.cjs');

const studioEntries = [
  ['/studio?studioId=studio-default&room=On+air', 'On air'],
  ['/?name=' + encodeURIComponent('Эфир А + B') + '&mode=studio&studioId=studio-default', 'Эфир А + B'],
];

for (const [studioPath, room] of studioEntries) test('opens the studio route ' + studioPath.split('?')[0] + ' and keeps running slots on reopen', async t => {
  const origin = 'https://studio.example';
  const slots = id => [{ id, name: 'Caster 1', cameraPath: `/output/slot/${id}#access=camera`,
    screenPath: `/output/slot/${id}?source=screen#access=screen` }];
  const mainFrame = { url: `${origin}/studio` };
  let studioUrl = origin + studioPath;
  let requested;
  const webContents = {
    mainFrame, getURL: () => studioUrl,
    session: { fetch: async (url, options) => {
      requested = { url: new URL(url), options };
      return { ok: true, json: async () => ({ slots: slots('slot-a'), queue: [] }) };
    } },
  };
  const client = { webContents, isDestroyed: () => false };
  const trustedEvent = { sender: webContents, senderFrame: mainFrame };
  const localEvent = {};
  const handlers = new Map();
  const windows = [];
  const workers = [];
  const ndiInterfaces = [{ name: 'Wi-Fi', address: '192.168.1.7' }, { name: 'Ethernet', address: '10.8.0.2' }];
  class Window extends EventEmitter {
    constructor() { super(); windows.push(this); this.webContents = { send() {} }; }
    setMenu() {}
    loadFile() { return Promise.resolve(); }
    show() {}
    focus() {}
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  const folder = mkdtempSync(path.join(tmpdir(), 'castlink-vmix-panel-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const profile = path.join(folder, 'vmix.json');
  const controller = createVmixOutputPanel({ client, ipcMain: { handle: (name, callback) => handlers.set(name, callback),
    removeHandler: name => handlers.delete(name) }, BrowserWindow: Window, utilityProcess: {
    fork(_file, _args, options) {
      const worker = new EventEmitter();
      worker.environment = options.env;
      worker.postMessage = ({ action }) => { if (action === 'stop') worker.emit('exit'); else worker.emit('message', { started: true }); };
      workers.push(worker);
      queueMicrotask(() => worker.emit('spawn'));
      return worker;
    },
  }, preferences() {}, isLocal: event => event === localEvent, protectLocal() {}, ui: name => name, profile,
  resourcesPath: folder, trustedOrigins: new Set([origin]), getLocale: () => 'ru', getNdiInterfaces: () => ndiInterfaces });
  t.after(() => controller.dispose());
  const invoke = (name, event, body) => handlers.get(`castlink:vmix-${name}`)(event, body);
  assert.throws(() => invoke('open', localEvent, slots('slot-a')), /Denied/);
  await controller.openStudio();
  assert.equal(requested.url.pathname, '/api/caster-slots');
  assert.equal(requested.url.searchParams.get('room'), room);
  assert.equal(requested.options.credentials, 'include');
  assert.equal(requested.options.redirect, 'error');
  studioUrl = origin + '/?mode=guest&name=On+air';
  await assert.rejects(controller.openStudio(), /VMIX_STUDIO/);
  studioUrl = 'https://outside.example/studio?room=On+air';
  await assert.rejects(controller.openStudio(), /VMIX_STUDIO/);
  assert.deepEqual(invoke('initial', localEvent).ndiInterfaces, ndiInterfaces);
  const config = { mode: 'ndi', slots: [{ id: 'slot-a', source: 'camera' }], passphrase: 'do-not-store' };
  assert.deepEqual(await invoke('start', localEvent, { ...config, ndiAddress: '192.168.1.99' }), { ok: false, error: 'VMIX_NDI_INTERFACE' });
  assert.equal(workers.length, 0);
  if (studioPath.startsWith('/studio?')) config.ndiAddress = '192.168.1.7';
  assert.deepEqual(await invoke('start', localEvent, config), { ok: true });
  assert.doesNotMatch(readFileSync(profile, 'utf8'), /do-not-store|#access/);
  const networkDirectory = workers[0].environment?.NDI_CONFIG_DIR;
  if (config.ndiAddress) {
    assert.ok(networkDirectory);
    const ndiConfig = JSON.parse(readFileSync(path.join(networkDirectory, 'ndi-config.v1.json'), 'utf8'));
    assert.deepEqual(ndiConfig.ndi.adapters.allowed, ['192.168.1.7']);
    assert.equal(JSON.parse(readFileSync(profile, 'utf8')).config.ndiAddress, '192.168.1.7');
  } else {
    assert.equal(workers[0].environment, undefined);
  }
  workers[0].emit('message', { assignment: 'One' });
  windows[0].destroy();
  invoke('open', trustedEvent, slots('slot-a'));
  assert.equal(windows.length, 2);
  assert.equal(workers.length, 1);
  const model = invoke('initial', localEvent);
  assert.equal(model.running, true);
  assert.equal(model.assignments['slot-a'], 'One');
  assert.throws(() => invoke('open', trustedEvent, slots('slot-b')), /VMIX_BUSY/);
  await invoke('stop', localEvent);
  assert.equal(invoke('initial', localEvent).running, false);
  if (networkDirectory) assert.equal(existsSync(networkDirectory), false);
});

test('opt-in Rust slots survive room reload and controller reopen but not scope changes',async t=>{
  const origin='https://studio.example',roomUrl=origin+'/studio?room=DEADLOCK&studioId=studio-default';
  let current=roomUrl,fetches=0,offline=false,nodeStarts=0,rustStarts=0;
  const handlers=new Map(),windows=[],workers=[];
  const local={};
  const slots=[{id:'slot-a',name:'Caster',cameraPath:'/output/slot/slot-a#access=private-camera',screenPath:'/output/slot/slot-a?source=screen#access=private-screen'}];
  const contents={getURL:()=>current,session:{fetch:async()=>{fetches++;if(offline)throw Error('offline');return {ok:true,json:async()=>({slots,queue:[]})};}}};
  const client={webContents:contents,isDestroyed:()=>false};
  class Window extends EventEmitter{
    constructor(){super();windows.push(this);this.webContents={send(){}};}
    setMenu(){}loadFile(){return Promise.resolve();}show(){}focus(){}isDestroyed(){return this.destroyed;}destroy(){this.destroyed=true;this.emit('closed');}
  }
  function fakeWorker(){
    const worker=new EventEmitter();
    worker.postMessage=({action})=>action==='start'?worker.emit('message',{started:true}):worker.emit('exit');
    worker.kill=()=>worker.emit('exit');
    workers.push(worker);queueMicrotask(()=>worker.emit('spawn'));return worker;
  }
  const folder=mkdtempSync(path.join(tmpdir(),'castlink-rust-panel-'));
  const executable=path.join(folder,'castlink-media-core.exe');
  require('node:fs').writeFileSync(executable,'test fixture');
  const profile=path.join(folder,'vmix.json');
  const controller=createVmixOutputPanel({client,ipcMain:{handle:(n,h)=>handlers.set(n,h),removeHandler:n=>handlers.delete(n)},BrowserWindow:Window,
    utilityProcess:{fork(){nodeStarts++;return fakeWorker();}},rustExecutable:executable,rustWorkerFactory:()=>{rustStarts++;return fakeWorker();},
    preferences(){},isLocal:event=>event===local,protectLocal(){},ui:n=>n,profile,resourcesPath:folder,
    trustedOrigins:new Set([origin]),getLocale:()=> 'ru',getNdiInterfaces:()=>[]});
  t.after(async()=>{await controller.dispose();rmSync(folder,{recursive:true,force:true});});
  const invoke=(name,body)=>handlers.get('castlink:vmix-'+name)(local,body);
  await controller.openStudio();assert.equal(fetches,1);assert.equal(invoke('initial').rustAvailable,true);
  const config={mode:'ndi',slots:[{id:'slot-a',source:'camera'}]};
  assert.deepEqual(await invoke('start',{...config,engine:'rust'}),{ok:true});
  assert.equal(rustStarts,1);assert.equal(nodeStarts,0);assert.equal(controller.isRustRunning(),true);
  assert.equal(controller.canKeepForNavigation(roomUrl+'&refresh=1'),true);
  assert.equal(controller.canKeepForNavigation(origin+'/?mode=studio&name=DEADLOCK'),true);
  assert.equal(controller.canKeepForNavigation(origin+'/studio?room=OTHER'),false);
  assert.equal(controller.canKeepForNavigation(origin+'/studio?room=DEADLOCK&studioId=studio-other'),false);
  assert.equal(controller.canKeepForNavigation('https://other.example/studio?room=DEADLOCK'),false);
  assert.equal(controller.canKeepForNavigation(origin+'/?mode=guest&name=DEADLOCK'),false);
  workers[0].emit('message',{assignment:'Replacement'});
  windows[0].destroy();offline=true;await controller.openStudio();
  assert.equal(fetches,1,'reopening active output does not need the web renderer or server');
  assert.equal(windows.length,2);assert.equal(rustStarts,1);
  assert.equal(invoke('initial').assignments['slot-a'],'Replacement');
  assert.equal(invoke('initial').engine,'rust');
  assert.doesNotMatch(readFileSync(profile,'utf8'),/private-camera|private-screen|#access/);
  await invoke('stop');assert.equal(controller.isRustRunning(),false);
  assert.deepEqual(await invoke('start',config),{ok:true});
  assert.equal(nodeStarts,1,'old engine remains default when not opted in');
  assert.equal(controller.canKeepForNavigation(roomUrl),false);
  await invoke('stop');
  current=origin+'/studio?room=OTHER';
  assert.deepEqual(await invoke('start',{...config,engine:'rust'}),{ok:false,error:'VMIX_RUST_UNAVAILABLE'});
});
