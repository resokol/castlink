'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {EventEmitter,once}=require('node:events');
const {PassThrough}=require('node:stream');
const fs=require('node:fs'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {createRustVmixWorker,rustJob,lineReader}=require('../src/vmix-rust-worker.cjs');
const job={mode:'srt',origin:'https://studio.example',link:'https://studio.example/output/slot/a#access=private-capability',
  id:'a',name:'CastLink-a',width:1920,height:1080,fps:60,bitrateKbps:4000,executable:path.resolve('ffmpeg.exe'),
  config:{mode:'caller',address:'127.0.0.1',latencyMs:120,passphrase:'private-passphrase',keyLength:16,slots:[{id:'a',port:9001,streamId:'private-stream'}]}};
const metrics={inputFps:30,outputFps:60,width:1920,height:1080,videoAgeMs:20,repeated:60,black:0,superseded:0,videoRejected:0,audioRejected:0,missedTicks:0,audioDroppedMs:0,audioSilenceMs:0};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function fakeSpawn(calls){
  return (exe,args,options)=>{
    const child=new EventEmitter();child.pid=100+calls.length;child.stdin=new PassThrough();child.stdout=new PassThrough();
    const call={exe,args,options,child,lines:[]};calls.push(call);
    let input='';child.stdin.on('data',chunk=>{input+=chunk;let at;while((at=input.indexOf('\n'))>=0){call.lines.push(JSON.parse(input.slice(0,at)));input=input.slice(at+1);}});
    child.kill=()=>{queueMicrotask(()=>child.emit('close',1));return true;};
    child.stdin.on('end',()=>queueMicrotask(()=>child.emit('close',0)));
    queueMicrotask(()=>child.emit('spawn'));
    return child;
  };
}
function write(child,obj){child.stdout.write(JSON.stringify(obj)+'\n');}
test('Rust worker sends secrets only on inherited stdin and restarts an independent failed slot',async()=>{
  const calls=[],messages=[];
  const worker=createRustVmixWorker({executable:path.resolve('castlink-media-core.exe'),spawnProcess:fakeSpawn(calls),restartDelay:()=>5});
  worker.on('message',m=>messages.push(m));
  await once(worker,'spawn');worker.postMessage({action:'start',options:job});await delay(10);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].args,['--slot-worker']);
  assert.equal(calls[0].lines[0].job.link,job.link);
  assert.equal(calls[0].lines[0].job.srt.passphrase,'private-passphrase');
  assert.equal(calls[0].lines[0].job.srt.stream_id,'private-stream');
  assert.ok(!JSON.stringify(calls[0].args).includes('private'));
  write(calls[0].child,{started:true});write(calls[0].child,{metrics});write(calls[0].child,{assignment:'Caster'});
  calls[0].child.stdout.write(Buffer.alloc(40_000,120));calls[0].child.stdout.write('\n');
  write(calls[0].child,{state:'source'});
  assert.ok(messages.some(m=>m.metrics?.outputFps===60));
  assert.ok(messages.some(m=>m.assignment==='Caster'));
  calls[0].child.emit('close',1);await delay(25);
  assert.equal(calls.length,2);
  assert.ok(messages.some(m=>m.state==='restarting'));
  assert.deepEqual(calls[1].lines[0],calls[0].lines[0]);
  write(calls[1].child,{started:true});
  const finished=once(worker,'exit');worker.postMessage({action:'stop'});await finished;
  assert.equal(calls[1].lines.at(-1).action,'stop');
  await delay(15);assert.equal(calls.length,2);
});
test('revoked capability is terminal and invalid startup is not retried',async()=>{
  for(const revoke of [true,false]){
    const calls=[];const worker=createRustVmixWorker({executable:path.resolve('worker.exe'),spawnProcess:fakeSpawn(calls),restartDelay:()=>1});
    await once(worker,'spawn');worker.postMessage({action:'start',options:job});await delay(5);
    if(revoke){write(calls[0].child,{started:true});write(calls[0].child,{state:'revoked'});}
    else write(calls[0].child,{state:'error',code:'secret-not-allowed'});
    const done=once(worker,'exit');calls[0].child.emit('close',1);await done;await delay(10);
    assert.equal(calls.length,1);assert.equal(worker.revoked===true,revoke);
  }
});
test('bounded line parser recovers after oversized or malformed runtime stdout',()=>{
  const seen=[],read=lineReader(value=>seen.push(value));
  read(Buffer.from('{"heart'));read(Buffer.from('beat":true}\n'));
  read(Buffer.alloc(40000,120));read(Buffer.from('\nnoise\n{"started":true}\n'));
  assert.deepEqual(seen,[{heartbeat:true},{started:true}]);
});

const binary=process.env.CASTLINK_TEST_RUST_WORKER;
test('real Rust slot process starts native NDI fixture, emits diagnostics and stops through private pipes',
  {skip:!binary||process.platform==='win32',timeout:15000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'castlink-rust-worker-'));
  const library=path.join(dir,'libndi.so.6'),log=path.join(dir,'native.log');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.resolve(__dirname,'../../media-core-rust/tests/ndi_fixture.c');
  assert.equal(spawnSync('cc',['-shared','-fPIC','-O2',source,'-o',library]).status,0);
  const info=JSON.parse(spawnSync(binary,['--worker-info'],{encoding:'utf8'}).stdout);
  assert.equal(info.protocol,1);assert.deepEqual(info.modes,['ndi','srt','omt']);
  const worker=createRustVmixWorker({executable:binary,env:{...process.env,CASTLINK_NDI_FIXTURE_LOG:log,NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1'}});
  const messages=[];worker.on('message',m=>messages.push(m));
  t.after(()=>worker.kill());
  await once(worker,'spawn');
  worker.postMessage({action:'start',options:{mode:'ndi',origin:'https://127.0.0.1:1',link:'https://127.0.0.1:1/output/slot/a#access=fixture-only',
    id:'a',name:'RustTest',width:16,height:16,fps:60,libraryPath:library}});
  const deadline=Date.now()+8000;
  while(!messages.some(m=>m.metrics?.outputFps>0)){assert.ok(Date.now()<deadline,JSON.stringify(messages));await delay(100);}
  assert.ok(messages.some(m=>m.started===true));
  assert.ok(messages.some(m=>m.state==='unavailable'));
  assert.ok(messages.some(m=>m.metrics?.width===null&&m.metrics?.black>0));
  const exit=once(worker,'exit');worker.postMessage({action:'stop'});await exit;
  const native=fs.readFileSync(log,'utf8');
  assert.match(native,/create RustTest/);assert.match(native,/video RustTest 16 16/);assert.match(native,/stop RustTest\ndestroy/);
  assert.ok(!JSON.stringify(messages).includes('fixture-only'));
});
