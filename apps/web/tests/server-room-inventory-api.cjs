const assert = require('node:assert/strict');
const { load } = require('./load-typescript.cjs');

class NextResponse extends Response { static json(body, init) { return new Response(JSON.stringify(body), init); } }
let reads = 0;
const access = load('../lib/super-admin-access.ts', {
  './platform-credentials': { readPlatformSession: async token => token === 'valid-session' ? { principalId: 'platform-owner' } : null },
  './control-plane-store': {},
});
const api = load('../app/api/super-admin/room-inventory/route.ts', {
  'next/server': { NextResponse },
  '@/lib/super-admin-access': access,
  '@/lib/room-store': { readNodeRoomInventory: async () => { reads++; return [{studioId: 'studio-default', name: 'DEADLOCK', passwordHash: 'private'}, {studioId: 'studio-default', name: 'VIEW'}]; } },
});
const request = cookies => ({ cookies: { get: key => cookies[key] ? { value: cookies[key] } : undefined } });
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
  console.log('PASS: local room inventory is authorized and excludes credentials');
})().catch(error => { console.error(error); process.exitCode = 1; });
