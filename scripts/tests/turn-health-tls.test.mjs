import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import turn from "../turn-health.cjs";

const dir = await mkdtemp(path.join(os.tmpdir(), "castlink-turn-tls-"));
const cert = path.join(dir, "cert.pem");
const key = path.join(dir, "key.pem");
let server;
try {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=relay.test", "-addext", "subjectAltName=DNS:relay.test",
    "-keyout", key, "-out", cert], { stdio: "ignore" });
  let servername;
  const credentials = { cert: await readFile(cert), key: await readFile(key) };
  const context = tls.createSecureContext(credentials);
  server = tls.createServer({ ...credentials, SNICallback(name, callback) {
    servername = name;
    callback(null, context);
  } }, socket => socket.end());
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const env = {
    CASTLINK_GUEST_RELAY_ENABLED: "1", CASTLINK_TURN_TRANSPORT: "tls443",
    CASTLINK_TURN_ENDPOINT_HOST: "relay.test", CASTLINK_TURN_LOCAL_HOST: "127.0.0.1",
    CASTLINK_TURN_TLS_PORT: String(port), CASTLINK_TURN_HEALTH_CA_FILE: cert,
  };
  const valid = await turn.inspectTurn(env);
  assert.equal(valid.status, "transport-ok");
  assert.equal(valid.check.endpointReachable, true);
  assert.equal(valid.relaySession, "not-tested");
  assert.equal(servername, "relay.test");
  const invalid = await turn.inspectTurn({ ...env, CASTLINK_TURN_ENDPOINT_HOST: "wrong.test" });
  assert.equal(invalid.status, "transport-failed");
  assert.equal(invalid.check.endpointReachable, true);
  assert.equal(invalid.check.error, "ERR_TLS_CERT_ALTNAME_INVALID");
  console.log("PASS local TLS: trusted CA, expected SNI, measured endpoint, wrong host rejection, no relay claim");
} finally {
  server?.close();
  await rm(dir, { recursive: true, force: true });
}
