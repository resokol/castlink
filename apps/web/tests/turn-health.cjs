const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const { execFile } = require("node:child_process");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { resolveTurnProbe, inspectTurn } = require("../../../scripts/turn-health.cjs");

async function run() {
  const enabled = { CASTLINK_GUEST_RELAY_ENABLED: "1", CASTLINK_TURN_TRANSPORT: "udp" };
  assert.equal(resolveTurnProbe({}).status, "not-configured");
  assert.equal(resolveTurnProbe({ ...enabled, CASTLINK_TURN_ENDPOINT_HOST: "https://user:secret@example.org" }).status, "invalid-config");
  assert.equal(resolveTurnProbe({ ...enabled, CASTLINK_TURN_UDP_PORT: "70000" }).status, "invalid-config");
  assert.equal(resolveTurnProbe({ CASTLINK_GUEST_RELAY_ENABLED: "1", CASTLINK_TURN_TRANSPORT: "unexpected" }).status, "invalid-config");

  const override = resolveTurnProbe({ ...enabled, CASTLINK_TURN_HEALTH_HOST: "relay.example.org", CASTLINK_TURN_TLS_PORT: "8443" });
  assert.equal(override.transport, "udp");
  assert.equal(override.method, "tls-handshake");
  assert.equal(override.endpoint.host, "relay.example.org");
  assert.equal(override.endpoint.port, 8443);
  assert.equal(override.source, "override");

  const wsl = resolveTurnProbe({
    CASTLINK_GUEST_RELAY_ENABLED: "1", CASTLINK_TURN_TRANSPORT: "tls443",
    CASTLINK_TURN_ENDPOINT_HOST: "relay.test", CASTLINK_TURN_LOCAL_HOST: "127.0.0.1",
  });
  assert.equal(wsl.method, "tls-handshake");
  assert.equal(wsl.endpoint.host, "relay.test");
  assert.equal(wsl.scope, "local");
  assert.equal(resolveTurnProbe({ CASTLINK_GUEST_RELAY_ENABLED: "1", CASTLINK_TURN_TRANSPORT: "tls443" }).status, "probe-unavailable");

  const dir = await mkdtemp(path.join(os.tmpdir(), "castlink-turn-test-"));
  const server = dgram.createSocket("udp4");
  let reply = false;
  server.on("message", (packet, sender) => {
    assert.equal(packet.readUInt16BE(0), 1);
    assert.equal(packet.readUInt32BE(4), 0x2112a442);
    if (reply) {
      const response = Buffer.from(packet);
      response.writeUInt16BE(0x0101);
      server.send(response, sender.port, sender.address);
    }
  });
  try {
    await new Promise(resolve => server.bind(0, "127.0.0.1", resolve));
    const local = {
      ...enabled, LIVEKIT_SERVER_URL: "http://127.0.0.1:7880",
      CASTLINK_TURN_ENDPOINT_HOST: "192.0.2.8", CASTLINK_TURN_UDP_PORT: String(server.address().port),
    };
    const silent = await inspectTurn(local, 50);
    assert.equal(silent.status, "transport-failed");
    assert.equal(silent.check.error, "timeout");
    reply = true;
    const healthy = await inspectTurn(local, 1000);
    assert.equal(healthy.status, "transport-ok");
    assert.deepEqual(healthy.endpoint, { host: "192.0.2.8", port: server.address().port });
    assert.equal(healthy.scope, "local");
    assert.deepEqual(healthy.measuredEndpoint, { host: "127.0.0.1", port: server.address().port });
    assert.equal(healthy.method, "stun-binding-udp");
    assert.equal(healthy.relaySession, "not-tested");
    assert.equal(healthy.check.ok, true);
    assert.doesNotMatch(JSON.stringify(await inspectTurn({ ...local, CASTLINK_TURN_ENDPOINT_HOST: "username:secret@relay.test" }, 50)), /secret|username/);
    const unavailable = await inspectTurn({
      CASTLINK_GUEST_RELAY_ENABLED: "1", CASTLINK_TURN_TRANSPORT: "tls443",
      CASTLINK_TURN_ENDPOINT_HOST: "relay.test", CASTLINK_TURN_LOCAL_HOST: "127.0.0.1",
      CASTLINK_TURN_HEALTH_CA_FILE: path.join(dir, "missing-ca.pem"),
    });
    assert.equal(unavailable.status, "probe-unavailable");
    assert.equal(unavailable.check, undefined);
    const bundleFile = path.join(dir, "support.json");
    await promisify(execFile)(process.execPath, [require.resolve("../../../scripts/support-bundle.mjs"), bundleFile], {
      env: { ...local, CASTLINK_STORAGE_BACKEND: " POSTGRES ", CASTLINK_SESSION_SECRET: "test-secret" },
    });
    const bundle = await readFile(bundleFile, "utf8");
    assert.doesNotMatch(bundle, /test-secret|turn\.castlink\.ru/);
    const parsed = JSON.parse(bundle);
    assert.equal(parsed.config.storageBackend, "postgres");
    assert.equal(parsed.checks.turnUdp.ok, true);
    assert.equal(parsed.turn.relaySession, "not-tested");
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
  console.log("PASS TURN diagnostics: enabled and invalid config, legacy TLS override, local endpoint, UDP STUN reachability, sanitization and separate relay status");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
