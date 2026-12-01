const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const {createHash} = require('node:crypto');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true},
}).outputText, file);

const snapshot = {studioId: 'studio-alpha', nodeId: 'node-alpha', assignmentRevision: '9007199254740993',
  activityRevision: '2', grantGeneration: '3', state: 'unknown'};
let storeError, reserveCalls = 0;
let held = [snapshot], observationCalls = 0;
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  if (name.endsWith('/control-plane-store') || name === './control-plane-store') return {
    readStudioActivity: async (studio, node) => {
      assert.equal(studio, snapshot.studioId); assert.equal(node, snapshot.nodeId);
      if (storeError) throw storeError;
      return {...snapshot};
    },
    reserveStudioGrant: async (studio, node, expected) => {
      reserveCalls++;
      assert.equal(studio, snapshot.studioId); assert.equal(node, snapshot.nodeId);
      assert.deepEqual(expected, {assignmentRevision: snapshot.assignmentRevision, activityRevision: snapshot.activityRevision});
      if (storeError) throw storeError;
      return {...snapshot, activityRevision: '3', grantGeneration: '4', state: 'starting'};
    },
    listHeldStudioActivity: async node => {assert.equal(node, snapshot.nodeId); return held;},
    observeStudioActivity: async (studio, node, expected) => {
      observationCalls++; assert.equal(studio, snapshot.studioId); assert.equal(node, snapshot.nodeId);
      assert.deepEqual(expected, {assignmentRevision: snapshot.assignmentRevision, activityRevision: '2', grantGeneration: '3', state: 'live'});
      return {...snapshot, activityRevision: '3', state: 'live'};
    },
  };
  return originalLoad.call(this, name, ...args);
};
const {NextRequest} = require('next/server');
const {signNodeControlRequest, verifyNodeControlRequest} = require('../lib/node-control-auth.ts');
const secret = 'fixture-node-secret-abcdefghijklmnopqrstuvwxyz';
Object.assign(process.env, {NODE_ENV: 'production', CASTLINK_NODE_ID: snapshot.nodeId, CASTLINK_NODE_SECRET: secret,
  CASTLINK_ENFORCE_NODE_ADMISSION: '1', CASTLINK_NODE_HEARTBEAT_SECRETS: JSON.stringify({[snapshot.nodeId]: secret})});
const protocol = 'castlink-studio-activity-v1';
const envelope = data => ({schemaVersion: 1, protocol, ...data});
const client = require('../lib/studio-activity-client.ts');
const api = require('../app/v1/control/studio-activity/route.ts');

function request(method, query = '?studioId=studio-alpha', body, alter = {}) {
  const url = new URL('/v1/control/studio-activity' + query, 'https://central.invalid');
  const raw = body === undefined ? undefined : JSON.stringify(body), timestamp = String(Date.now());
  const target = url.pathname + url.search + (raw === undefined ? '' : ':' + createHash('sha256').update(raw).digest('hex'));
  return new NextRequest(url, {method, body: raw, headers: {'x-castlink-node-id': snapshot.nodeId,
    'x-castlink-node-time': timestamp, 'x-castlink-node-signature': signNodeControlRequest(secret, timestamp, method, target), ...alter}});
}

(async () => {
  delete process.env.CASTLINK_CONTROL_PLANE_URL;
  global.fetch = async () => {throw Error('Standalone must not call central');};
  assert.equal(await client.reserveLocalStudioGrant(snapshot.studioId), null);
  assert.equal(await client.readLocalStudioAssignment(snapshot.studioId), null);
  await client.verifyLocalStudioGrant(snapshot.studioId, undefined);

  process.env.CASTLINK_CONTROL_PLANE_URL = 'https://central.invalid';
  delete process.env.CASTLINK_ENFORCE_NODE_ADMISSION;
  await assert.rejects(client.reserveLocalStudioGrant(snapshot.studioId), e => e.status === 503);
  process.env.CASTLINK_ENFORCE_NODE_ADMISSION = '1';
  const requests = [];
  global.fetch = async (target, options) => {
    const url = new URL(target), headers = new Headers(options.headers);
    const signed = url.pathname + url.search + (options.body === undefined ? '' : ':' + createHash('sha256').update(options.body).digest('hex'));
    assert.equal(verifyNodeControlRequest(secret, headers.get('x-castlink-node-time'), options.method, signed, headers.get('x-castlink-node-signature')), true);
    assert.equal(options.redirect, 'error');
    requests.push({method: options.method, body: options.body && JSON.parse(options.body)});
    return Response.json(envelope({...snapshot, ...(options.method === 'POST' ? {state: 'starting', activityRevision: '3', grantGeneration: '4'} : {})}));
  };
  assert.deepEqual(await client.reserveLocalStudioGrant(snapshot.studioId), {assignmentRevision: '9007199254740993'});
  assert.deepEqual(requests.map(r => r.method), ['GET', 'POST']);
  assert.deepEqual(requests[1].body, {action: 'reserve', studioId: snapshot.studioId, assignmentRevision: snapshot.assignmentRevision, activityRevision: '2'});
  await client.verifyLocalStudioGrant(snapshot.studioId, snapshot.assignmentRevision);
  await assert.rejects(client.verifyLocalStudioGrant(snapshot.studioId, undefined), e => e.status === 403);
  await assert.rejects(client.verifyLocalStudioGrant(snapshot.studioId, '4'), e => e.status === 403);
  for (const reply of [{status: 404, body: {}}, {status: 200, body: snapshot},
    {status: 200, body: envelope({...snapshot, assignmentRevision: 3})},
    {status: 200, body: envelope({...snapshot, nodeId: 'node-other'})}]) {
    global.fetch = async () => Response.json(reply.body, {status: reply.status});
    await assert.rejects(client.readLocalStudioAssignment(snapshot.studioId), e => e.status === 503);
  }
  global.fetch = async () => Response.json({error: 'fixture'}, {status: 409});
  await assert.rejects(client.reserveLocalStudioGrant(snapshot.studioId), e => e.status === 409);

  for (const state of ['live', 'stopping']) {
    global.fetch = async (_target, options) => Response.json(envelope({...snapshot, state,
      ...(options.method === 'POST' ? {activityRevision: '3', grantGeneration: '4'} : {})}));
    assert.deepEqual(await client.reserveLocalStudioGrant(snapshot.studioId), {assignmentRevision: snapshot.assignmentRevision});
  }
  let sequence = 0;
  global.fetch = async (_target, options) => {
    sequence++;
    if (sequence === 2) return Response.json({}, {status: 409});
    return Response.json(envelope({...snapshot, activityRevision: String(sequence === 1 ? 2 : sequence === 3 ? 3 : 4),
      grantGeneration: String(sequence === 1 ? 3 : sequence === 3 ? 4 : 5), state: 'live'}));
  };
  await client.reserveLocalStudioGrant(snapshot.studioId); assert.equal(sequence, 4);
  sequence = 0;
  global.fetch = async () => {
    sequence++;
    if (sequence === 2) return Response.json({}, {status: 409});
    return Response.json(envelope({...snapshot, assignmentRevision: sequence === 1 ? snapshot.assignmentRevision : '9007199254740995'}));
  };
  await assert.rejects(client.reserveLocalStudioGrant(snapshot.studioId), e => e.status === 409);
  assert.equal(sequence, 3, 'changed assignment is not retried even if a node is assigned again');
  sequence = 0;
  global.fetch = async (_target, options) => {sequence++; return options.method === 'GET' ? Response.json(envelope(snapshot)) : Response.json({}, {status: 503});};
  await assert.rejects(client.reserveLocalStudioGrant(snapshot.studioId), e => e.status === 503);
  assert.equal(sequence, 2, 'unknown commit outcome is never retried');
  sequence = 0;
  global.fetch = async (_target, options) => {sequence++; return options.method === 'GET' ? Response.json(envelope(snapshot)) : Response.json({}, {status: 409});};
  await assert.rejects(client.reserveLocalStudioGrant(snapshot.studioId), e => e.status === 409);
  assert.equal(sequence, 6, 'CAS contention has at most three attempts');

  let response = await api.GET(request('GET'));
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), envelope(snapshot));
  response = await api.GET(request('GET', '?studioId=studio-alpha&studioId=studio-other'));
  assert.equal(response.status, 400);
  response = await api.GET(request('GET', undefined, undefined, {'x-castlink-node-signature': 'invalid'}));
  assert.equal(response.status, 401);
  response = await api.GET(request('GET', '')); assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), envelope({nodeId: snapshot.nodeId, studios: [snapshot]}));
  held = Array.from({length: 257}, () => snapshot);
  response = await api.GET(request('GET', '')); assert.equal(response.status, 503); held = [snapshot];
  const body = {action: 'reserve', studioId: snapshot.studioId, assignmentRevision: snapshot.assignmentRevision, activityRevision: '2'};
  response = await api.POST(request('POST', '', body)); assert.equal(response.status, 200);
  const count = reserveCalls;
  response = await api.POST(request('POST', '', {...body, action: 'observe', grantGeneration: '3', state: 'live'}));
  assert.equal(response.status, 200); assert.equal(observationCalls, 1);
  for (const invalid of [{...body, assignmentRevision: 3}, {...body, assignmentRevision: '01'},
    {...body, assignmentRevision: '9223372036854775808'}, {...body, action: 'observe', state: 'idle'}, {...body, extra: true}]) {
    response = await api.POST(request('POST', '', invalid)); assert.equal(response.status, 400);
  }
  assert.equal(reserveCalls, count);
  response = await api.POST(request('POST', '', {...body, padding: 'x'.repeat(4096)}));
  assert.equal(response.status, 413);
  for (const status of [403, 409, 503]) {
    storeError = Object.assign(Error('private fixture failure'), {status});
    response = await api.POST(request('POST', '', body)); assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /private fixture/);
  }
  console.log('PASS studio activity signed protocol, exact bigint CAS, scope, mixed-version refusal, and Standalone bypass');
})().catch(error => {console.error(error); process.exitCode = 1;});
