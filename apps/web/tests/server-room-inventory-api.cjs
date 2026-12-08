const assert = require('node:assert/strict');
const { load } = require('./load-typescript.cjs');

class NextResponse extends Response { static json(body, init) { return new Response(JSON.stringify(body), init); } }
let reads = 0, participants=[],rooms=[{studioId:'studio-default',name:'DEADLOCK',passwordHash:'private'},{studioId:'studio-default',name:'VIEW'}];
const TrackSource={CAMERA:1,MICROPHONE:2};
const access = load('../lib/super-admin-access.ts', {
  './platform-credentials': { readPlatformSession: async token => token === 'valid-session' ? { principalId: 'platform-owner' } : null },
  './control-plane-store': {},
});
const api = load('../app/api/super-admin/room-inventory/route.ts', {
  'next/server': { NextResponse },
  '@/lib/super-admin-access': access,
  '@/lib/room-store': { readNodeRoomInventory: async () => { reads++; return rooms; },readRooms:async()=>rooms,updateRooms:async change=>{rooms=change(rooms)} },
  'livekit-server-sdk':{TrackSource,RoomServiceClient:class {async listRooms(){return [{name:'DEADLOCK'}]}async listParticipants(){return participants}}},
  '@/lib/access':{sameOrigin:r=>r.origin===true},
  '@/lib/studio-scope':{defaultStudioId:()=> 'studio-default',validateStudioId:v=>v,mediaRoomName:(_,v)=>v},
  '@/lib/studio-control':{readStudioState:async()=>({})},
  '@/lib/live-telemetry-cache':{liveGuestPublisherRates:()=>({videoKbps:4200,audioKbps:128})},
  '@/lib/transport-diagnostics-store':{selectedOutputRates:()=>[]},
});
const request = cookies => ({ origin:true,cookies: { get: key => cookies[key] ? { value: cookies[key] } : undefined } });
(async () => {
  for (const cookies of [{}, {'castlink-studio-owner': 'owner'}, {'castlink-room-admin': 'admin'}, {'castlink-super-admin-v2': 'forged'}]) {
    assert.equal((await api.GET(request(cookies))).status, 403);
  }
  assert.equal(reads, 0);
  const response = await api.GET(request({'castlink-super-admin-v2': 'valid-session'}));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual((await response.json()).rooms, [{studioId: 'studio-default', name: 'DEADLOCK'}, {studioId: 'studio-default', name: 'VIEW'}]);
  assert.equal(reads, 1);
  const owner=request({'castlink-super-admin-v2':'valid-session'});
  const post=(body,auth=owner)=>api.POST({...auth,text:async()=>JSON.stringify(body)});
  assert.equal((await post({action:'create',studioId:'studio-default',name:'NEW'},request({}))).status,403);
  assert.equal((await post({action:'create',studioId:'studio-default',name:'NEW'},{...owner,origin:false})).status,403);
  assert.equal((await post({action:'create',studioId:'studio-default',name:'NEW'})).status,200);
  assert.equal(rooms.find(r=>r.name==='NEW').passwordHash,undefined);
  participants=[{identity:'guest-test',name:'Кастер',metadata:'{"role":"guest"}',tracks:[{source:1,sid:'v'}]},{identity:'output-test',metadata:'{"role":"output"}',tracks:[]}];
  const live=await(await api.GET({...owner,nextUrl:new URL('https://test/api/super-admin/room-inventory?live=1')})).json();
  assert.equal(live.rooms[0].casters[0].name,'Кастер');assert.equal(live.rooms[0].casters[0].videoKbps,4200);assert.equal(live.rooms[0].connections,2);
  assert.equal((await post({action:'delete',studioId:'studio-default',name:'DEADLOCK',confirm:'DEADLOCK'})).status,409);
  assert.equal((await post({action:'delete',studioId:'studio-default',name:'NEW'})).status,400);
  participants=[];
  assert.equal((await post({action:'delete',studioId:'studio-default',name:'NEW',confirm:'NEW'})).status,200);
  assert.ok(!rooms.some(r=>r.name==='NEW'));
  console.log('PASS: local room inventory is authorized and excludes credentials');
})().catch(error => { console.error(error); process.exitCode = 1; });
