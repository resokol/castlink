const dgram = require("node:dgram");
const { randomBytes } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const { isIP } = require("node:net");
const tls = require("node:tls");

const stunCookie = 0x2112a442;

function probeHost(value) {
  const host = value?.trim().replace(/^\[([^\]]+)\]$/, "$1");
  if (!host || host.length > 253) return undefined;
  return isIP(host) || /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)*[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.?$/i.test(host) ? host : undefined;
}

function probePort(raw, fallback) {
  const value = raw?.trim() || String(fallback);
  return /^\d{1,5}$/.test(value) && Number(value) > 0 && Number(value) <= 65535 ? Number(value) : undefined;
}

function livekitHost(env) {
  try {
    const url = new URL(env.LIVEKIT_SERVER_URL || "http://127.0.0.1:7880");
    if (url.protocol === "http:" || url.protocol === "https:") return probeHost(url.hostname);
  } catch { /* Invalid local signaling endpoint cannot locate a TURN listener. */ }
}

function resolveTurnProbe(env = process.env) {
  const configured = env.CASTLINK_GUEST_RELAY_ENABLED === "1";
  const transport = ["udp", "tls443"].includes(env.CASTLINK_TURN_TRANSPORT) ? env.CASTLINK_TURN_TRANSPORT : null;
  const override = env.CASTLINK_TURN_HEALTH_HOST?.trim();
  const base = { configured, transport, endpoint: null, scope: null, measuredEndpoint: null, method: null, source: null, relaySession: "not-tested" };
  if (!override && !configured) return { ...base, status: "not-configured" };
  if (!override && !transport) return { ...base, status: "invalid-config" };

  // The explicit legacy override has always selected a TLS probe.
  const method = override || transport === "tls443" ? "tls-handshake" : "stun-binding-udp";
  const rawHost = override || env.CASTLINK_TURN_ENDPOINT_HOST?.trim();
  const companion = livekitHost(env);
  const host = rawHost ? probeHost(rawHost) : method === "stun-binding-udp" ? companion : undefined;
  const port = method === "tls-handshake" ? probePort(env.CASTLINK_TURN_TLS_PORT, 443) : probePort(env.CASTLINK_TURN_UDP_PORT, 3478);
  const rawLocal = !override && env.CASTLINK_TURN_LOCAL_HOST?.trim();
  const local = rawLocal ? probeHost(rawLocal) : method === "stun-binding-udp" ? companion : undefined;
  const source = override ? "override" : rawHost ? "configured-endpoint" : "livekit-companion";
  const info = { ...base, method, source };
  if (!port || (rawHost && !host) || (rawLocal && !local)) return { ...info, status: "invalid-config" };
  if (!host) return { ...info, status: "probe-unavailable" };
  return {
    ...info,
    status: "pending",
    endpoint: { host, port },
    scope: local ? "local" : "external",
    measuredEndpoint: { host: local || host, port },
    caFile: local && method === "tls-handshake" ? env.CASTLINK_TURN_HEALTH_CA_FILE?.trim() : undefined,
  };
}

function probeError(error, fallback) {
  return typeof error?.code === "string" && /^[A-Z0-9_]+$/.test(error.code) ? error.code : fallback;
}

function checkUdp(host, port, timeout) {
  const request = Buffer.alloc(20);
  request.writeUInt16BE(1, 0);
  request.writeUInt32BE(stunCookie, 4);
  randomBytes(12).copy(request, 8);
  return new Promise(resolve => {
    const socket = dgram.createSocket(isIP(host) === 6 ? "udp6" : "udp4");
    const started = Date.now();
    let done = false;
    const finish = (ok, reachable, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { socket.close(); } catch { /* A socket can fail before binding. */ }
      resolve({ ok, endpointReachable: reachable, latencyMs: Date.now() - started, ...(error ? { error } : {}) });
    };
    const timer = setTimeout(() => finish(false, false, "timeout"), timeout);
    socket.on("error", error => finish(false, false, probeError(error, "udp_error")));
    socket.on("message", packet => {
      if (packet.length < 20 || packet.readUInt32BE(4) !== stunCookie ||
          packet.length !== 20 + packet.readUInt16BE(2) || !packet.subarray(8, 20).equals(request.subarray(8))) return;
      const type = packet.readUInt16BE(0);
      if (type === 0x0101 || type === 0x0111) finish(type === 0x0101, true, type === 0x0111 ? "stun_error" : undefined);
    });
    socket.connect(port, host, () => {
      if (!done) socket.send(request, error => { if (error) finish(false, false, probeError(error, "udp_error")); });
    });
  });
}

function checkTls(host, port, expectedHost, timeout, ca) {
  return new Promise(resolve => {
    const started = Date.now();
    let reachable = false;
    const socket = tls.connect({
      host, port, servername: isIP(expectedHost) ? undefined : expectedHost, rejectUnauthorized: true,
      checkServerIdentity: (_host, cert) => tls.checkServerIdentity(expectedHost, cert),
      ...(ca ? { ca } : {}),
    });
    let done = false;
    const finish = (ok, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve({ ok, endpointReachable: reachable, latencyMs: Date.now() - started, ...(error ? { error } : {}) });
    };
    const timer = setTimeout(() => finish(false, "timeout"), timeout);
    socket.once("connect", () => { reachable = true; });
    socket.once("secureConnect", () => { reachable = true; finish(true); });
    socket.once("error", error => finish(false, probeError(error, "tls_error")));
  });
}

async function inspectTurn(env = process.env, requestedTimeout = 1500) {
  const { caFile, ...info } = resolveTurnProbe(env);
  if (info.status !== "pending") return info;
  const timeout = Number.isFinite(requestedTimeout) && requestedTimeout > 0 ? requestedTimeout : 1500;
  let ca;
  if (caFile) {
    try { ca = await readFile(caFile); }
    catch { return { ...info, status: "probe-unavailable" }; }
  }
  const host = info.measuredEndpoint.host;
  try {
    const check = info.method === "tls-handshake"
      ? await checkTls(host, info.endpoint.port, info.endpoint.host, timeout, ca)
      : await checkUdp(host, info.endpoint.port, timeout);
    const unavailable = ["EAFNOSUPPORT", "EPROTONOSUPPORT", "EACCES", "EPERM"].includes(check.error);
    return { ...info, status: unavailable ? "probe-unavailable" : check.ok ? "transport-ok" : "transport-failed", check };
  } catch {
    return { ...info, status: "probe-unavailable" };
  }
}

module.exports = { resolveTurnProbe, inspectTurn };
