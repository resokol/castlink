const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

require.extensions[".ts"] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f);

const { canonicalHeartbeatBody, signHeartbeat, verifyHeartbeatSignature, validateHeartbeat } = require("../lib/node-heartbeat.ts");
const { heartbeatSecretForNode } = require("../lib/node-heartbeat-auth.ts");

const now = Date.now();
const heartbeat = {
  schemaVersion: 1,
  nodeId: "node-vps-01",
  sentAt: now,
  region: "frankfurt",
  nodeType: "cloud",
  activeStudios: 2,
  activeParticipants: 8,
  activeVideoTracks: 10,
  cpuLoad: 0.35,
  memoryLoad: 0.42,
};

const body = canonicalHeartbeatBody(heartbeat);
const signature = signHeartbeat(body, "node-secret");
assert.equal(verifyHeartbeatSignature(body, signature, "node-secret"), true);
assert.equal(verifyHeartbeatSignature(body.replace('"activeStudios":2', '"activeStudios":3'), signature, "node-secret"), false);
assert.deepEqual(validateHeartbeat(heartbeat, now), heartbeat);
assert.throws(() => validateHeartbeat({ ...heartbeat, sentAt: now - 120000 }, now), /Stale heartbeat/);
assert.throws(() => validateHeartbeat({ ...heartbeat, activeParticipants: -1 }, now), /activeParticipants/);
assert.throws(() => validateHeartbeat({ ...heartbeat, cpuLoad: 1.5 }, now), /cpuLoad/);

const previousSecrets = process.env.CASTLINK_NODE_SECRETS_JSON;
const previousNodeId = process.env.CASTLINK_NODE_ID;
const previousNodeSecret = process.env.CASTLINK_NODE_SECRET;
process.env.CASTLINK_NODE_ID = "node-home-01";
process.env.CASTLINK_NODE_SECRET = "abcdefghijklmnopqrstuvwxyz0123456789-own-secret";
delete process.env.CASTLINK_NODE_SECRETS_JSON;
assert.equal(heartbeatSecretForNode("node-home-01"), "abcdefghijklmnopqrstuvwxyz0123456789-own-secret", "a node can verify requests signed with its own node secret");
assert.equal(heartbeatSecretForNode("node-other-01"), null, "own secret cannot authenticate another node id");
if (previousNodeId === undefined) delete process.env.CASTLINK_NODE_ID; else process.env.CASTLINK_NODE_ID = previousNodeId;
if (previousNodeSecret === undefined) delete process.env.CASTLINK_NODE_SECRET; else process.env.CASTLINK_NODE_SECRET = previousNodeSecret;
process.env.CASTLINK_NODE_SECRETS_JSON = JSON.stringify({
  "node-vps-01": "abcdefghijklmnopqrstuvwxyz0123456789-node-secret",
});
assert.equal(heartbeatSecretForNode("node-vps-01"), "abcdefghijklmnopqrstuvwxyz0123456789-node-secret");
assert.equal(heartbeatSecretForNode("node-home-01"), null);
process.env.CASTLINK_NODE_SECRETS_JSON = "{broken";
assert.equal(heartbeatSecretForNode("node-vps-01"), null);
if (previousSecrets === undefined) delete process.env.CASTLINK_NODE_SECRETS_JSON;
else process.env.CASTLINK_NODE_SECRETS_JSON = previousSecrets;

const route = fs.readFileSync(require.resolve("../app/v1/nodes/heartbeat/route.ts"), "utf8");
assert.match(route, /x-castlink-node-id/);
assert.match(route, /x-castlink-node-signature/);
assert.match(route, /verifyHeartbeatSignature\(raw, signature, secret\)/);
assert.match(route, /validateHeartbeat\(payload\)/);
assert.match(route, /applyNodeHeartbeat\(heartbeat\)/);

console.log("PASS: node heartbeat signing/auth rejects tampering and validates freshness/load fields");

(async () => {
  const { sampleNodeMedia, heldStudioSnapshot, runNodeHeartbeat } = await import("../../../scripts/node-heartbeat.mjs");
  const held = { nodeId: "node-primary", studioId: "studio-abc", state: "live", observation: "fresh",
    assignmentRevision: "5", activityRevision: "8", grantGeneration: "7" };
  const room = { name: "viewing-room", sid: "RM_1" };
  const publisher = { sid: "PA_1", state: 2, permission: { canUpdateMetadata: false, canPublish: true },
    metadata: JSON.stringify({ studioId: held.studioId, studioAssignmentRevision: "5" }),
    tracks: [{ sid: "TR_1", type: 0, muted: false }] };
  const sample = async (participants, scope = held, roomsAtEnd = [room]) => {
    let first = true;
    const sf = {
      listRooms: async () => { if (first) { first = false; return [room]; } return roomsAtEnd; },
      listParticipants: async () => { if (participants instanceof Error) throw participants; return participants; },
    };
    return sampleNodeMedia(sf, [scope]);
  };
  const expected = state => ({action: "observe", studioId: held.studioId, assignmentRevision: "5",
    activityRevision: "8", grantGeneration: "7", state});
  assert.deepEqual((await sample([publisher], {...held, state: "starting"})).observations, [expected("live")]);
  assert.deepEqual((await sample([])).observations, [expected("stopping")]);
  assert.deepEqual((await sample([], {...held, state: "starting"})).observations, []);
  assert.deepEqual((await sample([publisher])).observations, []);
  assert.deepEqual((await sample([], {...held, state: "stopping"})).observations, []);
  for (const observation of ["stale", "unknown"]) {
    assert.deepEqual((await sample([publisher], {...held, observation})).observations, [expected("live")]);
    assert.deepEqual((await sample([], {...held, state: "stopping", observation})).observations, [expected("stopping")]);
    assert.deepEqual((await sample([publisher], {...held, observation}, [])).observations, []);
  }
  for (const uncertain of [
    new Error("SFU unavailable"), [{...publisher, metadata: "{}"}],
    [{...publisher, permission: {...publisher.permission, canUpdateMetadata: true}}],
    [{...publisher, metadata: JSON.stringify({studioId: held.studioId, studioAssignmentRevision: "4"})}],
    [{...publisher, tracks: [{sid: "TR_1", type: 1, muted: true}]}],
    [{...publisher, state: 0}], [{...publisher, tracks: undefined}],
  ]) assert.deepEqual((await sample(uncertain)).observations, []);
  assert.deepEqual((await sample([], held, [{name: room.name, sid: "RM_new"}])).observations, []);
  assert.deepEqual((await sample([publisher], {...held, state: "starting"}, [])).observations, []);
  const protocol = {schemaVersion: 1, protocol: "castlink-studio-activity-v1", nodeId: held.nodeId, studios: [held]};
  assert.deepEqual(heldStudioSnapshot(protocol, held.nodeId), [held]);
  for (const invalid of [{...protocol, nodeId: "wrong-node"}, {...protocol, studios: [held, held]},
    {...protocol, studios: [{...held, grantGeneration: "0"}]}, {...protocol, studios: [{...held, activityRevision: "9e3"}]}]) {
    assert.throws(() => heldStudioSnapshot(invalid, held.nodeId));
  }

  // Exercise the real signed request builder and aggregate heartbeat with isolated transport.
  const {RoomServiceClient} = require("livekit-server-sdk");
  const {createHash} = require("node:crypto");
  const {verifyNodeControlRequest} = require("../lib/node-control-auth.ts");
  const savedFetch = global.fetch, savedEnv = {...process.env}, original = RoomServiceClient.prototype;
  const listRooms = original.listRooms, listParticipants = original.listParticipants, calls = [];
  const secret = "fixture-heartbeat-node-secret-12345678";
  Object.assign(process.env, {CASTLINK_NODE_ID: held.nodeId, CASTLINK_NODE_SECRET: secret,
    CASTLINK_CONTROL_PLANE_URL: "https://central.invalid", LIVEKIT_API_KEY: "qa", LIVEKIT_API_SECRET: secret,
    CASTLINK_ENFORCE_NODE_ADMISSION: "0", CASTLINK_NETWORK_INTERFACE: "nonexistent-qa-interface"});
  try {
    original.listRooms = async () => { calls.push("rooms"); return [room]; };
    original.listParticipants = async () => [publisher];
    global.fetch = async (url, options) => {
      const pathname = new URL(url).pathname, body = options.body, headers = new Headers(options.headers);
      if (pathname === "/v1/nodes/heartbeat") {
        assert.equal(verifyHeartbeatSignature(body, headers.get("x-castlink-node-signature"), secret), true);
        assert.equal(JSON.parse(body).activeParticipants, 1);
        calls.push("heartbeat"); return Response.json({ok: true});
      }
      assert.equal(pathname, "/v1/control/studio-activity");
      const signed = body === undefined ? pathname : pathname + ":" + createHash("sha256").update(body).digest("hex");
      assert.equal(verifyNodeControlRequest(secret, headers.get("x-castlink-node-time"), options.method, signed,
        headers.get("x-castlink-node-signature")), true);
      assert.equal(options.redirect, "error");
      assert.equal(headers.get("x-castlink-node-id"), held.nodeId);
      calls.push(options.method);
      if (options.method === "GET") return Response.json({...protocol, studios: [{...held, state: "starting"}]});
      assert.deepEqual(JSON.parse(body), expected("live")); return Response.json({ok: true});
    };
    await runNodeHeartbeat();
    assert.deepEqual(calls, ["GET", "rooms", "rooms", "heartbeat", "POST"]);
  } finally {
    original.listRooms = listRooms; original.listParticipants = listParticipants; global.fetch = savedFetch;
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
  }
  console.log("PASS: complete scoped media observations, guarded stopping, uncertain SFU reads preserve state");
})().catch(error => { console.error(error); process.exitCode = 1; });
