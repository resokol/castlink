const assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),{load}=require('./load-typescript.cjs');
const bearer=load('../lib/session-http-bearer.ts'),{RoomEvent}=require('livekit-client');
const {startRoomSessionAuthorization}=load('../lib/room-session-authorization.ts',{'./session-http-bearer':bearer});
const saved={fetch:global.fetch,setTimeout:global.setTimeout,clearTimeout:global.clearTimeout,now:Date.now};
let now=1_800_000_000_000,sequence=0;const timers=new Map(),requests=[];
Date.now=()=>now;global.setTimeout=(callback,ms)=>{const id=++sequence;timers.set(id,{callback,at:now+ms});return id;};global.clearTimeout=id=>timers.delete(id);
const jwt=(sub,exp,extra={})=>'header.'+Buffer.from(JSON.stringify({iss:'test',sub,exp,video:{room:'media-room'},metadata:JSON.stringify({studioId:'studio-alpha',roomDisplayName:'room',role:'guest',roomChatAssociation:'room-a',transferSessionId:'session-a',...extra})})).toString('base64url')+'.signature';
const room=()=>Object.assign(new EventEmitter(),{state:'connected',name:'media-room',localParticipant:{identity:'guest-one',sid:'PA-stable'},connect(){throw Error('renewal must never connect')},disconnect(){throw Error('renewal must never disconnect')}});
const settle=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const advance=async ms=>{const end=now+ms;while(true){const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;now=next[1].at;timers.delete(next[0]);next[1].callback();await settle();}now=end;};
(async()=>{let auth;
 try{
  const initial=jwt('guest-one',now/1000+7200),r=room();
  let current=initial;global.fetch=async(url,options)=>{assert.equal(options.headers.authorization,'Bearer '+current);requests.push(url);current=jwt('guest-one',Math.floor(now/1000)+7200);return {ok:true,status:200,json:async()=>({token:current})};};
  auth=startRoomSessionAuthorization(r,'room',initial);await auth.ready;
  await advance(8*3600_000);
  assert.equal(requests.length,4,'eight-hour call renews without collecting a single media-statistics sample');
  assert.equal(auth.token(),current);assert.equal(bearer.sessionHttpBearer(initial),current,'all shared HTTP consumers see the current credential');assert.equal(r.localParticipant.sid,'PA-stable');assert.equal(r.state,'connected');
  auth.stop();auth=undefined;assert.equal(timers.size,0);assert.equal(bearer.sessionHttpBearer(initial),initial);
  // A temporary outage spanning the old two-minute renewal window must not
  // turn a healthy, authorized two-hour session into a new identity.
  const outageStart=now+110*60_000,outageEnd=now+125*60_000;
  const roles=['guest','output','monitor'];
  const clients=roles.map(role=>{
    const identity=role+'-long-call',r=room();r.localParticipant.identity=identity;
    const extra={role,...(role==='output'?{outputTarget:'guest-long-call'}:{})};
    const original=jwt(identity,now/1000+7200,extra);
    return{role,identity,r,extra,original,current:original,renewals:0};
  });
  global.fetch=async(url,options)=>{
    const parsed=new URL(url,'https://test.invalid'),client=clients.find(c=>c.identity===parsed.searchParams.get('identity'));
    assert.ok(client);assert.equal(parsed.searchParams.get('role'),client.role);
    assert.ok(options.headers.authorization==='Bearer '+client.current,'latest bearer must be used for every renewal');
    if(client.role==='output')assert.equal(options.headers['x-castlink-view-access'],'fixture-view-access');
    if(now>=outageStart&&now<outageEnd)throw Error('temporary HTTP outage');
    const oldExpiry=JSON.parse(Buffer.from(client.current.split('.')[1],'base64url')).exp*1000;
    if(oldExpiry<=now)return{ok:false,status:401};
    client.current=jwt(client.identity,Math.floor(now/1000)+7200,client.extra);client.renewals++;
    return{ok:true,status:200,json:async()=>({token:client.current})};
  };
  for(const client of clients){client.auth=startRoomSessionAuthorization(client.r,'room',client.original,undefined,client.role==='output'?'fixture-view-access':'');await client.auth.ready;}
  await advance(24*3600_000);
  try {
    for(const client of clients){
      assert.equal(client.auth.status(),'active',client.role+' must survive the old expiry window');
      assert.ok(client.renewals>=12,client.role+' must renew repeatedly over 24h');
      assert.ok(bearer.sessionHttpBearer(client.original)===client.current,'dependent HTTP consumers use latest credential');
      assert.equal(client.r.localParticipant.sid,'PA-stable');
    }
  } finally {for(const client of clients)client.auth.stop();}
  assert.equal(timers.size,0);
  // Revocation stops renewal rather than creating a new session or repeatedly retrying it.
  const next=jwt('guest-one',now/1000+110);let calls=0;global.fetch=async()=>{calls++;return {ok:false,status:403};};
  auth=startRoomSessionAuthorization(room(),'room',next);await auth.ready;assert.equal(auth.status(),'reauth-required');await advance(60_000);assert.equal(calls,1);assert.equal(auth.token(),next);auth.stop();auth=undefined;
  // Brief network failure does not end the active media connection or cause a request storm.
  const recovering=jwt('guest-one',now/1000+110);calls=0;global.fetch=async()=>{if(++calls===1)throw Error('offline');return{ok:true,status:200,json:async()=>({token:jwt('guest-one',now/1000+7200)})};};
  auth=startRoomSessionAuthorization(room(),'room',recovering);await auth.ready;assert.equal(auth.status(),'retrying');await advance(2000);assert.equal(auth.status(),'active');assert.equal(calls,2);assert.notEqual(auth.token(),recovering);auth.stop();auth=undefined;
  // Short-lived staff credentials renew through their existing lease-scoped endpoint.
  const staffRoom=room();staffRoom.localParticipant.identity='studio-moderator-one';
  const staffToken=jwt('studio-moderator-one',now/1000+300,{role:'studio-moderator',clientId:'staff-client',panelMode:'moderator'});
  let staffCalls=0;global.fetch=async(url,options)=>{const parsed=new URL(url,'https://test.invalid');assert.equal(parsed.searchParams.get('role'),'studio-moderator');assert.equal(parsed.searchParams.get('clientId'),'staff-client');assert.equal(parsed.searchParams.get('panelMode'),'moderator');assert.ok(options.headers.authorization.startsWith('Bearer '));staffCalls++;return{ok:true,status:200,json:async()=>({token:jwt('studio-moderator-one',now/1000+300,{role:'studio-moderator',clientId:'staff-client',panelMode:'moderator'})})};};
  auth=startRoomSessionAuthorization(staffRoom,'room',staffToken,{role:'studio-moderator',clientId:'staff-client',epoch:0});await auth.ready;await advance(10*60_000);assert.equal(staffCalls,3);assert.equal(staffRoom.localParticipant.sid,'PA-stable');auth.stop();auth=undefined;
  // An expired bearer is not silently exchanged for a privilege-bearing token.
  const expired=jwt('guest-one',now/1000-1);calls=0;global.fetch=async()=>{calls++;throw Error('must not fetch');};auth=startRoomSessionAuthorization(room(),'room',expired);await auth.ready;assert.equal(auth.status(),'reauth-required');await advance(60_000);assert.equal(calls,0);auth.stop();auth=undefined;
  // Output authorization stays tied to its originally selected guest.
  const output=jwt('output-one',now/1000+7200,{role:'output',outputTarget:'guest-one'}),outputOwner=bearer.retainSessionHttpBearer(output);
  assert.equal(outputOwner.update(jwt('output-one',now/1000+7400,{role:'output',outputTarget:'guest-two'}),output),false);
  assert.equal(outputOwner.update(jwt('output-one',now/1000+7400,{role:'output',outputTarget:'guest-one',roomChatAssociation:'room-b'}),output),false);
  outputOwner.release();
  // A stale session, mismatched target/association and late response cannot replace the live bearer.
  const scoped=jwt('guest-one',now/1000+110);global.fetch=async()=>({ok:true,status:200,json:async()=>({token:jwt('guest-one',now/1000+7200,{transferSessionId:'session-b'})})});
  const gone=room();auth=startRoomSessionAuthorization(gone,'room',scoped);await auth.ready;assert.equal(auth.token(),scoped);assert.equal(auth.status(),'retrying');gone.emit(RoomEvent.Disconnected);assert.equal(auth.status(),'closed');assert.equal(timers.size,0);auth.stop();auth=undefined;
  let finish;global.fetch=()=>new Promise(resolve=>finish=resolve);auth=startRoomSessionAuthorization(room(),'room',scoped);await settle();auth.stop();await auth.ready;finish({ok:true,status:200,json:async()=>({token:jwt('guest-one',now/1000+7200)})});await settle();assert.equal(bearer.sessionHttpBearer(scoped),scoped);assert.equal(timers.size,0);
  console.log('PASS 8-hour guest + 24-hour guest/output/monitor sessions, independent renewal, no WebRTC reconnect, bounded recovery, revocation, scope isolation, late completion and timer cleanup');
 }finally{auth?.stop();Date.now=saved.now;global.fetch=saved.fetch;global.setTimeout=saved.setTimeout;global.clearTimeout=saved.clearTimeout;}
})().catch(e=>{console.error(e);process.exitCode=1;});
