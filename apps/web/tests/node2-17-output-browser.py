"""Isolated Chromium/WebRTC browser smoke. No production endpoints or real devices."""
import json, subprocess, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
web = Path(__file__).resolve().parents[1]
def compile_module(name):
    return subprocess.check_output(["node", "-e", "const fs=require('fs'),ts=require('./tests/node_modules/typescript');process.stdout.write(ts.transpileModule(fs.readFileSync(process.argv[1],'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)", f"lib/{name}.ts"], cwd=web, text=True)
stats = compile_module("media-stats")
bindings = compile_module("output-track-bindings")
bundle = f"const statsModule=(()=>{{const exports={{}};{stats};return exports}})();const exports={{}};function require(id){{if(id==='./media-stats')return statsModule;throw Error(id)}};{bindings};window.createBindings=exports.createOutputTrackBindings;"
scenario = r"""
async () => {
  const wait = async (fn, ms=20000) => { const until=performance.now()+ms; while(!fn()){if(performance.now()>until)throw Error('timeout waiting for WebRTC/media');await new Promise(r=>setTimeout(r,50));} };
  const canvas=document.createElement('canvas');canvas.width=1920;canvas.height=1080;
  const ctx=canvas.getContext('2d');let frame=0;
  const paint=()=>{ctx.fillStyle='#203045';ctx.fillRect(0,0,1920,1080);ctx.fillStyle='orange';ctx.fillRect((frame++*23)%1600,100,300,800);};
  paint();const clock=setInterval(paint,1000/60),stream=canvas.captureStream(60),all=[];
  let recovery=0;
  try {
    async function receiver(id){
      const tx=new RTCPeerConnection({iceServers:[]}),rx=new RTCPeerConnection({iceServers:[]});all.push(tx,rx);
      let remote,txIce=[],rxIce=[],gatheredTx=0,gatheredRx=0;
      tx.onicecandidate=e=>{if(e.candidate){gatheredTx++;if(rx.remoteDescription)rx.addIceCandidate(e.candidate).catch(()=>{});else txIce.push(e.candidate);}};
      rx.onicecandidate=e=>{if(e.candidate){gatheredRx++;if(tx.remoteDescription)tx.addIceCandidate(e.candidate).catch(()=>{});else rxIce.push(e.candidate);}};
      rx.ontrack=e=>{remote=new LivekitClient.RemoteVideoTrack(e.track,id,e.receiver);};
      tx.addTrack(stream.getVideoTracks()[0],stream);
      await tx.setLocalDescription(await tx.createOffer()); await rx.setRemoteDescription(tx.localDescription);
      for(const c of txIce)await rx.addIceCandidate(c);
      await rx.setLocalDescription(await rx.createAnswer());await tx.setRemoteDescription(rx.localDescription);
      for(const c of rxIce)await tx.addIceCandidate(c);
      try{await wait(()=>remote&&tx.connectionState==='connected'&&rx.connectionState==='connected');}catch(e){throw Error(JSON.stringify({stage:'ice',tx:tx.connectionState,rx:rx.connectionState,txIce:tx.iceConnectionState,rxIce:rx.iceConnectionState,gatheredTx,gatheredRx,remote:!!remote}));}
      const box=document.createElement('div');document.body.append(box);
      const api=createBindings(()=>box,()=>null,()=>recovery++);
      if(!api.attach(remote))throw Error('first attach missing');
      await wait(()=>box.querySelector('video')?.videoWidth>0);
      return {tx,rx,remote,box,api};
    }
    const receivers=await Promise.all([receiver('a'),receiver('b')]);
    const sample=async r=>{const s=await r.rx.getStats();let inb;for(const v of s.values())if(v.type==='inbound-rtp'&&v.kind==='video')inb=v;const el=r.box.querySelector('video');return {frames:inb?.framesDecoded||0,packets:inb?.packetsReceived||0,width:el.videoWidth,height:el.videoHeight,presented:el.getVideoPlaybackQuality().totalVideoFrames};};
    const first=await Promise.all(receivers.map(sample));const started=performance.now();
    for(let i=0;i<12;i++){
      for(const r of receivers){if(r.api.attach(r.remote))throw Error('healthy repeat attach restarted decoder');await r.api.inspectVideoPlayback();}
      await new Promise(r=>setTimeout(r,500));
    }
    const last=await Promise.all(receivers.map(sample)),elapsed=(performance.now()-started)/1000;
    const result=last.map((x,i)=>({...x,decodedFps:(x.frames-first[i].frames)/elapsed,renderedFps:(x.presented-first[i].presented)/elapsed,packetsDelta:x.packets-first[i].packets}));
    for(const x of result)if(x.decodedFps<5||x.renderedFps<5||!x.packetsDelta)throw Error('media not progressing '+JSON.stringify(result));
    if(recovery)throw Error('false stall recovery while media healthy');
    for(const r of receivers){r.api.clear();if(r.box.children.length)throw Error('binding not removed');}
    return {source:'1920x1080@60 synthetic',connections:result,falseRecoveries:recovery};
  }finally{clearInterval(clock);stream.getTracks().forEach(t=>t.stop());all.forEach(p=>p.close());}
}
"""
render_only=r"""
async()=>{
 const canvas=document.createElement('canvas');canvas.width=1920;canvas.height=1080;
 const ctx=canvas.getContext('2d');let tick=0;
 const paint=()=>{ctx.fillStyle='hsl('+(tick++%360)+' 75% 40%)';ctx.fillRect(0,0,1920,1080);};
 paint();const timer=setInterval(paint,1000/60),stream=canvas.captureStream(60);
 const remote=new LivekitClient.RemoteVideoTrack(stream.getVideoTracks()[0],'qa-local');
 const box=document.createElement('div');document.body.append(box);
 const api=createBindings(()=>box,()=>null);
 try{
  api.attach(remote);
  const video=box.querySelector('video');await video.play();
  await new Promise(r=>setTimeout(r,500));
  const first=video.getVideoPlaybackQuality().totalVideoFrames,start=performance.now();
  for(let i=0;i<12;i++){if(api.attach(remote))throw Error('reattach');await api.inspectVideoPlayback();await new Promise(r=>setTimeout(r,250));}
  const fps=(video.getVideoPlaybackQuality().totalVideoFrames-first)*1000/(performance.now()-start);
  if(video.videoWidth!==1920||video.videoHeight!==1080||fps<10)throw Error('local video renderer failed');
  api.clear();if(box.children.length)throw Error('cleanup failed');
  return{scope:'local browser renderer only, no network',width:1920,height:1080,renderedFps:fps,healthyAttachCount:1};
 }finally{clearInterval(timer);stream.getTracks().forEach(t=>t.stop());api.clear();}
}
"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/chromium", headless=True, args=["--no-sandbox","--disable-dev-shm-usage","--disable-features=WebRtcHideLocalIpsWithMdns","--allow-loopback-in-peer-connection","--autoplay-policy=no-user-gesture-required"])
    try:
        page=browser.new_page()
        page.goto("http://127.0.0.1:3017/api/version")
        page.set_content("<html><body></body></html>")
        page.add_script_tag(path=str(web/"node_modules/livekit-client/dist/livekit-client.umd.js"))
        page.add_script_tag(content=bundle)
        print(json.dumps(page.evaluate(render_only if "--local-render" in sys.argv else scenario),indent=2))
    finally:
        browser.close()
