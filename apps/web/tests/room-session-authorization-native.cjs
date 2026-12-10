// Manual isolated real LiveKit media test: run with a loopback LiveKit --dev only.
// Uses the production browser-session authorization module with native RTC rooms,
// so it remains useful when a managed Chromium cannot establish WebRTC.
const assert=require('node:assert/strict'),http=require('node:http'),{setTimeout:delay}=require('node:timers/promises'),{createRequire}=require('node:module'),path=require('node:path');
const sdk=process.env.CASTLINK_TEST_RTC_NODE?require(process.env.CASTLINK_TEST_RTC_NODE):createRequire(path.resolve(__dirname,'../../desktop/package.json'))('@livekit/rtc-node');
const {AccessToken,TokenVerifier}=require('livekit-server-sdk');
const {load}=require('./load-typescript.cjs');
const authModule=load('../lib/room-session-authorization.ts');
const endpoint='ws://127.0.0.1:32120',roomName='local-session-auth-native',key='devkey',secret='secret';
const identity=['guest-one','guest-two','output-one'];
const isOutput=id=>id==='output-one';
const metadata=id=>JSON.stringify({studioId:'studio-alpha',roomDisplayName:roomName,role:isOutput(id)?'output':'guest',roomChatAssociation:'fixture-association',...(isOutput(id)?{outputTarget:'guest-one'}:{transferSessionId:id+'-fixture'})});
const issue=async(id,ttl)=>{const t=new AccessToken(key,secret,{identity:id,ttl,metadata:metadata(id)});t.addGrant({roomJoin:true,room:roomName,canPublish:!isOutput(id),canSubscribe:true});return t.toJwt()};
const verifier=new TokenVerifier(key,secret);
const renewed=new Map(identity.map(id=>[id,[]]));
const originalFetch=global.fetch,rooms=[],auth=[],sources=[],timers=[],streams=[],frames=new Map();
const expiration=t=>JSON.parse(Buffer.from(t.split('.')[1],'base64url')).exp*1000;
(async()=>{let server;
 try{
  server=http.createServer(async(req,res)=>{
   try{
    const url=new URL(req.url,'http://127.0.0.1:32118');
    const claims=await verifier.verify(req.headers.authorization?.replace(/^Bearer /,''));
    assert.ok(identity.includes(claims.sub));assert.equal(claims.video.room,roomName);assert.equal(claims.metadata,metadata(claims.sub));
    if(url.pathname==='/probe')return res.end('ok');
    assert.equal(url.pathname,'/api/token');assert.equal(url.searchParams.get('identity'),claims.sub);assert.equal(url.searchParams.get('role'),isOutput(claims.sub)?'output':'guest');assert.equal(url.searchParams.get('room'),roomName);assert.equal(url.searchParams.get('studioId'),'studio-alpha');
    if(isOutput(claims.sub))assert.equal(req.headers['x-castlink-view-access'],'fixture-view-access');
    const token=await issue(claims.sub,'130s');renewed.get(claims.sub).push(token);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({token}));
   }catch{res.statusCode=403;res.end();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(32118,'127.0.0.1',resolve)});
  global.fetch=(url,options)=>{assert.ok(typeof url==='string'&&url.startsWith('/api/token?'),'only local fixture requests expected');return originalFetch('http://127.0.0.1:32118'+url,options)};
  const initial=new Map();
  for(const id of identity){
    const room=new sdk.Room();rooms.push(room);
    const state={reconnects:0,disconnects:0};room.on(sdk.RoomEvent.Reconnecting,()=>state.reconnects++).on(sdk.RoomEvent.Disconnected,()=>state.disconnects++);
    if(isOutput(id))room.on(sdk.RoomEvent.TrackSubscribed,(track,_pub,participant)=>{
      if(track instanceof sdk.RemoteVideoTrack){
       const stream=new sdk.VideoStream(track);streams.push(stream);frames.set(participant.identity,0);
       void (async()=>{try{for await(const _ of stream)frames.set(participant.identity,(frames.get(participant.identity)||0)+1)}catch{}})();
      }
    });
    const token=await issue(id,'25s');initial.set(id,token);
    await room.connect(endpoint,token,{autoSubscribe:isOutput(id)});
    const lifecycle=authModule.startRoomSessionAuthorization(room,roomName,token,undefined,isOutput(id)?'fixture-view-access':'');auth.push({id,room,lifecycle,sid:room.localParticipant.sid,state});await lifecycle.ready;
    assert.ok(renewed.get(id).length>=1);
    if(!isOutput(id)){
      const width=160,height=90,source=new sdk.VideoSource(width,height);sources.push(source);
      const track=sdk.LocalVideoTrack.createVideoTrack('camera',source);
      await room.localParticipant.publishTrack(track,new sdk.TrackPublishOptions({source:sdk.TrackSource.SOURCE_CAMERA}));
      const pixels=new Uint8Array(width*height*3/2).fill(128);let i=0;timers.push(setInterval(()=>{pixels.fill(100+(i++%2)*70,0,width*height);source.captureFrame(new sdk.VideoFrame(pixels,width,height,sdk.VideoBufferType.I420))},50));
    }
  }
  const started=Date.now();
  while(identity.slice(0,2).some(id=>(frames.get(id)||0)<10)){assert.ok(Date.now()-started<20000,'both guest sources must decode');await delay(100)}
  const before=Object.fromEntries(frames);
  const first=identity.map(id=>renewed.get(id)[0]);await delay(Math.max(0,Math.max(...first.map(expiration))-Date.now()+12000));
  for(const old of [...initial.values(),...first])await assert.rejects(()=>verifier.verify(old));
  for(const c of auth){
   assert.equal(c.room.localParticipant.sid,c.sid);assert.equal(c.state.reconnects,0);assert.equal(c.state.disconnects,0);assert.equal(c.lifecycle.status(),'active');assert.ok(renewed.get(c.id).length>=2);
   assert.equal((await originalFetch('http://127.0.0.1:32118/probe',{headers:{authorization:'Bearer '+c.lifecycle.token()}})).status,200);
  }
  for(const id of identity.slice(0,2))assert.ok(frames.get(id)>before[id]+20,'guest video continues after multiple real JWT expiries');
  console.log('PASS native LiveKit, 2 guests + output, multiple real expirations, same SIDs, no reconnect/disconnect',JSON.stringify({renewals:Object.fromEntries(identity.map(id=>[id,renewed.get(id).length])),before,after:Object.fromEntries(frames)}));
 }finally{
  global.fetch=originalFetch;for(const timer of timers)clearInterval(timer);for(const c of auth)c.lifecycle.stop();
  for(const room of rooms)await room.disconnect().catch(()=>{});
  for(const source of sources)await source.close().catch(()=>{});
  if(server)await new Promise(resolve=>server.close(resolve));
  await sdk.dispose();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
