import { writeFile } from "node:fs/promises";
import net from "node:net";
import turnHealth from "./turn-health.cjs";
import { storageBackend } from "./storage-backend.mjs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const output = path.resolve(process.argv[2] || `castlink-support-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
const livekitUrl = new URL(process.env.LIVEKIT_SERVER_URL || "http://127.0.0.1:7880");
const timeout = Number(process.env.CASTLINK_SUPPORT_TIMEOUT_MS || 3000);

function checkTcp(host, port) {
  const started = Date.now();
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = result => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ...result, latencyMs: Date.now() - started });
    };
    socket.setTimeout(timeout);
    socket.once("connect", () => finish({ ok: true }));
    socket.once("timeout", () => finish({ ok: false, error: "timeout" }));
    socket.once("error", error => finish({ ok: false, error: typeof error?.code === "string" ? error.code : "connect_error" }));
  });
}

const livekitPort = Number(livekitUrl.port || (livekitUrl.protocol === "https:" ? 443 : 80));
const [livekit, turn] = await Promise.all([
  checkTcp(livekitUrl.hostname, livekitPort),
  turnHealth.inspectTurn(process.env, timeout),
]);

const configuredStatsMax = Number(process.env.STUDIOLINK_STATS_MAX_BYTES);
const statsMaxBytes = Number.isSafeInteger(configuredStatsMax) && configuredStatsMax >= 64 * 1024 * 1024
  ? configuredStatsMax
  : 512 * 1024 * 1024;

let backend;
try { backend = storageBackend(); }
catch { backend = null; }

const bundle = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  runtime: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    totalMemoryMiB: Math.round(os.totalmem() / 1024 / 1024),
    freeMemoryMiB: Math.round(os.freemem() / 1024 / 1024),
  },
  config: {
    storageBackend: backend,
    storageStatus: backend ? "configured" : "invalid-config",
    statsRetentionHours: 26,
    statsMaxBytes,
  },
  checks: { livekit, ...(turn.check ? { [turn.method === "tls-handshake" ? "turnTls" : "turnUdp"]: turn.check } : {}) },
  turn,
};

await writeFile(output, JSON.stringify(bundle, null, 2) + "\n", { mode: 0o600 });
console.log(output);
