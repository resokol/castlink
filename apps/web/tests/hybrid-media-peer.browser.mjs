import { stripTypeScriptTypes } from 'node:module';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const source = stripTypeScriptTypes(await readFile(new URL('../lib/hybrid-media-peer.ts', import.meta.url), 'utf8')).replace('./hybrid-video-profile','/profile.js');
const profileSource=stripTypeScriptTypes(await readFile(new URL('../lib/hybrid-video-profile.ts',import.meta.url),'utf8'));
const trickle = process.env.CASTLINK_TEST_TRICKLE === '1';
const stun=process.env.CASTLINK_TEST_STUN==='1';
const hold=Math.max(0,Math.min(90000,Number(process.env.CASTLINK_TEST_HOLD_MS)||0));
const diagnostics=stripTypeScriptTypes(await readFile(new URL('../lib/transport-diagnostics.ts',import.meta.url),'utf8'));
const scenario = `
const trickle = ${JSON.stringify(trickle)};
const stun=${JSON.stringify(stun)},hold=${JSON.stringify(hold)};
import { HybridMediaPeer } from '/peer.js';
import { directSampler } from '/diagnostics.js';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const check = (ok, why) => { if (!ok) throw Error(why); };
const peers = [], cleanup = [];
const context = new AudioContext();
await context.resume();
function source(freq,width=320,height=180) {
  const canvas = document.createElement('canvas'); canvas.width=width; canvas.height=height;
  const ctx=canvas.getContext('2d');let n=0;
  const paint=()=>{ctx.fillStyle='hsl('+(n++%360)+' 80% 40%)';ctx.fillRect(0,0,width,height);};
  paint();const timer=setInterval(paint,40);
  const video=canvas.captureStream(25).getVideoTracks()[0];
  const dest=context.createMediaStreamDestination(), tone=context.createOscillator();
  tone.frequency.value=freq;tone.connect(dest);tone.start();const audio=dest.stream.getAudioTracks()[0];
  cleanup.push(()=>{clearInterval(timer);video.stop();audio.stop();tone.stop();});
  return {video,audio};
}
function endpoint(expected, name, profile={}) {
  const states=[], candidates=[];
  const peer=new HybridMediaPeer({configuration:{iceServers:stun?[{urls:'stun:turn.node2.castlink.ru:3478'}]:[],bundlePolicy:'max-bundle'},...(trickle?{onIceCandidate:c=>candidates.push(c)}:{}),...profile,expected:()=>expected,allowed:()=>true,timeoutMs:18000,sampleMs:500,stallSamples:4,onStatus:(...s)=>states.push(s)});
  peers.push(peer);
  const video=document.createElement('video');video.muted=true;video.autoplay=true;video.srcObject=peer.stream;document.body.append(video);
  return {peer,states,video,name,candidates};
}
async function pair(a,b,name,profile={}){
  const x=endpoint(['video','audio'],name+'-a',profile), y=endpoint(['video','audio'],name+'-b');
  const offer=await x.peer.offer(a);const answer=await y.peer.answer(offer,b);await x.peer.accept(answer);
  if(trickle){
    let stopped=false;cleanup.push(()=>{stopped=true;});
    const transfer=async()=>{
      while(!stopped){
        while(x.candidates.length)await y.peer.addRemoteCandidate(x.candidates.shift());
        while(y.candidates.length)await x.peer.addRemoteCandidate(y.candidates.shift());
        await sleep(50);
      }
    };
    void transfer().catch(()=>{});
  }
  return [x,y];
}
async function ready(entries){
  const end=performance.now()+20000;
  while(performance.now()<end){
    if(entries.every(e=>e.states.at(-1)?.[0]==='direct'&&e.video.videoWidth>0))return;
    if(entries.some(e=>e.states.at(-1)?.[0]==='fallback'))break;
    await sleep(100);
  }
  throw Error('direct unavailable '+JSON.stringify(entries.map(e=>({name:e.name,states:e.states,connection:e.peer.connection.connectionState,ice:e.peer.connection.iceConnectionState,width:e.video.videoWidth}))));
}
async function measure(e){
  const stats=[...(await e.peer.connection.getStats()).values()];
  return {video:stats.filter(s=>s.type==='inbound-rtp'&&s.kind==='video').reduce((n,s)=>n+(s.framesDecoded||0),0),audio:stats.filter(s=>s.type==='inbound-rtp'&&s.kind==='audio').reduce((n,s)=>n+(s.totalSamplesReceived||0),0)};
}
try {
  const a=source(440), b=source(660), studio=source(880);
  const reserveA=await pair(a,studio,'reserveA'),reserveB=await pair(b,studio,'reserveB');
  await ready([...reserveA,...reserveB]);
  const directA=await pair(a,studio,'directA'),directB=await pair(b,studio,'directB');
  await ready([...directA,...directB]);
  const sampler=directSampler();
  const report=await directA[0].peer.connection.getStats();sampler(report);
  await sleep(1100);
  const diagnostic=sampler(await directA[0].peer.connection.getStats());
  check(diagnostic.video.route==='P2P'&&diagnostic.video.bitrate>0,'actual video metrics '+JSON.stringify(diagnostic.video));
  check(diagnostic.audio.route==='P2P'&&diagnostic.audio.bitrate>0,'actual audio metrics '+JSON.stringify(diagnostic.audio));
  const timestamp=[...report.values()].find(s=>s.type==='inbound-rtp')?.timestamp;
  const unaffected=[...reserveA,...reserveB,...directB];
  const before=await Promise.all(unaffected.map(measure));
  directA[0].peer.fail('ice');directA[1].peer.close();
  await sleep(1800);
  const after=await Promise.all(unaffected.map(measure));
  for(let i=0;i<after.length;i++){
    check(after[i].video>before[i].video,'video stopped: '+unaffected[i].name);
    check(after[i].audio>before[i].audio,'audio stopped: '+unaffected[i].name);
  }
  // Repeatedly recreate only the selected direct path while reserve and
  // other guest pairs remain alive.
  for(let attempt=0;attempt<2;attempt++){
    const again=await pair(a,studio,'retry'+attempt);await ready(again);
    again[0].peer.close();again[1].peer.close();
  }
  const final=await Promise.all(unaffected.map(measure));
  check(final.every((m,i)=>m.video>after[i].video&&m.audio>after[i].audio),'reserve stalled during repeated retry');
  check([a,b,studio].every(s=>Object.values(s).every(t=>t.readyState==='live')),'shared track ended');
  peers.forEach(p=>p.close());
  const hi=source(550,1920,1080),preview=await pair(hi,studio,'preview',{videoMaxBitrate:4000000,videoPreview:true}),full=await pair(hi,studio,'full',{videoMaxBitrate:4000000});
  await ready([...preview,...full]);
  const dimensions={preview:[preview[1].video.videoWidth,preview[1].video.videoHeight],full:[full[1].video.videoWidth,full[1].video.videoHeight],source:[hi.video.getSettings().width,hi.video.getSettings().height]};
  check(dimensions.preview[0]<=640&&dimensions.preview[1]<=360,'preview not reduced '+JSON.stringify(dimensions));
  check(dimensions.full[0]===1920&&dimensions.full[1]===1080,'output quality changed '+JSON.stringify(dimensions));
  check(dimensions.source[0]===1920&&dimensions.source[1]===1080,'capture changed '+JSON.stringify(dimensions));
  if(hold){
    const watched=[preview[1],full[1]],initial=await Promise.all(watched.map(measure));
    for(let elapsed=0;elapsed<hold;elapsed+=5000){await sleep(Math.min(5000,hold-elapsed));check(watched.every(e=>e.states.at(-1)?.[0]==='direct'&&e.peer.connection.connectionState==='connected'),'sustained direct failed '+JSON.stringify(watched.map(e=>({name:e.name,states:e.states,ice:e.peer.connection.iceConnectionState,connection:e.peer.connection.connectionState}))));}
    const end=await Promise.all(watched.map(measure));check(end.every((m,i)=>m.video>initial[i].video&&m.audio>initial[i].audio),'sustained decoding stalled');
  }
  window.result={pass:true,hold,stun,dimensions,before,after,scope:'real local WebRTC parallel pairs; no LiveKit or production',trickle,diagnostic,timestamp};
} catch(e){window.result={pass:false,error:String(e)};}
finally { peers.forEach(p=>p.close());cleanup.forEach(f=>f());await context.close(); await fetch('/result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(window.result)}); }
`;
const browser = process.env.CHROME_PATH || (process.platform==='win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/chromium');
const profile=await mkdtemp(join(process.env.CASTLINK_TEST_TEMP||tmpdir(),'castlink-hybrid-'));
let answer;
const resultPromise=new Promise(resolve=>answer=resolve);
const server=createServer((req,res)=>{
  if(req.url==='/result'&&req.method==='POST'){
    let body='';req.on('data',chunk=>{body+=chunk;if(body.length>100000)req.destroy();});
    req.on('end',()=>{try{answer(JSON.parse(body));res.end('ok');}catch{res.writeHead(400);res.end();}});
  } else if(req.url==='/profile.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(profileSource);}
  else if(req.url==='/diagnostics.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(diagnostics);}
  else if(req.url==='/peer.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(source);}
  else if(req.url==='/scenario.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(scenario);}
  else{res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><script type="module" src="/scenario.js"></script>');}
});
let proc,timer;
try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const url='http://127.0.0.1:'+server.address().port;
  proc=spawn(browser,['--headless','--no-first-run','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','--user-data-dir='+profile,url],{stdio:['ignore','ignore','pipe']});
  let stderr='';proc.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-4000);});
  const exit=new Promise((_,reject)=>{proc.once('error',reject);proc.once('exit',code=>reject(Error('Browser exited '+code+' '+stderr)));});
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Browser probe timed out '+stderr)),65000+hold);});
  const result=await Promise.race([resultPromise,exit,timeout]);
  console.log(JSON.stringify(result));assert.equal(result.pass,true,result.error);
}finally{
  clearTimeout(timer);
  if(proc&&!proc.killed){proc.kill();await new Promise(resolve=>{if(proc.exitCode!==null)return resolve();proc.once('exit',resolve);setTimeout(resolve,2000);});}
  await new Promise(resolve=>server.close(resolve));await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
}
