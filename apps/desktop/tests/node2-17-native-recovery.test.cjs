'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{setTimeout:delay}=require('node:timers/promises');
const {createSlotSource}=require('../src/vmix-slot-source.cjs');
const url=process.env.CASTLINK_TEST_LIVEKIT_URL;
test('two actual native SFU receivers at synthetic 1080p60; transient snapshot failure recovers independently',
 {skip:!url,timeout:45000},async()=>{
  assert.equal(new URL(url).hostname,'127.0.0.1','isolated local LiveKit only');
  const sdk=require('@livekit/rtc-node'),{AccessToken}=require('../../web/node_modules/livekit-server-sdk');
  const roomName='native-recovery-qa-'+Date.now(),identity='guest-qa';
  async function token(id,canPublish){const t=new AccessToken('devkey','secret',{identity:id,metadata:JSON.stringify({role:canPublish?'guest':'output'})});t.addGrant({roomJoin:true,room:roomName,canPublish,canSubscribe:!canPublish});return t.toJwt();}
  const publisher=new sdk.Room(),sources=[],width=1920,height=1080,fps=60;
  let video,audio,videoTimer,audioTimer;
  async function wait(predicate,label,ms=12000){const deadline=Date.now()+ms;while(!predicate()){if(Date.now()>deadline)assert.fail(label);await delay(50);}}
  try{
    await publisher.connect(url,await token(identity,true),{autoSubscribe:false});
    video=new sdk.VideoSource(width,height);audio=new sdk.AudioSource(48000,2);
    const vt=sdk.LocalVideoTrack.createVideoTrack('camera',video),at=sdk.LocalAudioTrack.createAudioTrack('mic',audio);
    await publisher.localParticipant.publishTrack(vt,new sdk.TrackPublishOptions({source:sdk.TrackSource.SOURCE_CAMERA,simulcast:false,videoEncoding:{maxBitrate:8000000,maxFramerate:60}}));
    await publisher.localParticipant.publishTrack(at,new sdk.TrackPublishOptions({source:sdk.TrackSource.SOURCE_MICROPHONE}));
    const pixels=new Uint8Array(width*height*3/2).fill(128),frame=new sdk.VideoFrame(pixels,width,height,sdk.VideoBufferType.I420);
    let n=0;videoTimer=setInterval(()=>{pixels.fill(40+n++%100,0,width*height);video.captureFrame(frame);},1000/fps);
    const samples=Int16Array.from({length:960},(_,i)=>Math.round(4000*Math.sin(i/20)));const af=new sdk.AudioFrame(samples,48000,2,480);
    audioTimer=setInterval(()=>void audio.captureFrame(af).catch(()=>{}),10);
    async function make(id){
     const access=await token(id,false);let fail=false,n=0,state,frames=0,audioFrames=0,res=[];
     const receiver=createSlotSource({sdk,link:{direct:true,identity,source:'camera',livekitUrl:url,origin:'http://127.0.0.1:17880',room:roomName,studioId:'studio-default'},
       requestSnapshot:async()=>{if(fail)throw new Error('synthetic temporary HTTP failure');return{room:roomName,token:access,snapshot:{revision:++n,source:'camera',phase:'assigned'}};},
       frames:{video(f){frames++;res=[f.width,f.height]},audio(){audioFrames++},clearVideo(){},clearAudio(){}},onState:s=>state=s});
     sources.push(receiver);await receiver.refresh();
     return{receiver,setFail:v=>fail=v,stats:()=>({frames,audioFrames,res,state})};
    }
    const [a,b]=await Promise.all([make('output-a'),make('output-b')]);
    await wait(()=>a.stats().frames>=20&&b.stats().frames>=20&&a.stats().audioFrames>=10&&b.stats().audioFrames>=10,'both native receivers must decode audio/video');
    const first=[a.stats(),b.stats()],started=Date.now();
    await delay(2500);const before=[a.stats(),b.stats()],elapsed=(Date.now()-started)/1000;
    const measured=before.map((x,i)=>({width:x.res[0],height:x.res[1],decodedFps:(x.frames-first[i].frames)/elapsed,audioFrames:x.audioFrames-first[i].audioFrames}));
    assert.ok(measured.every(x=>x.width===1920&&x.height===1080&&x.decodedFps>=8&&x.audioFrames>0));
    a.setFail(true);await a.receiver.refresh();assert.equal(a.stats().state,'unavailable');
    await delay(600);assert.ok(b.stats().frames>before[1].frames,'independent output continues during other failure');
    a.setFail(false);await a.receiver.refresh();const recovering=a.stats().frames;
    await wait(()=>a.stats().frames>=recovering+20&&a.stats().state==='source','first receiver recovers via fresh peer');
    console.log('Actual native receiver metrics:',JSON.stringify(measured));
  }finally{clearInterval(videoTimer);clearInterval(audioTimer);await Promise.allSettled(sources.map(s=>s.stop()));await video?.close();await audio?.close();await publisher.disconnect();await sdk.dispose();}
});
