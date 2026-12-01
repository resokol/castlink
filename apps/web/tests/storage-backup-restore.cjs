const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "castlink-backup-restore-"));
const source = path.join(root, "source");
const backup = path.join(root, "backup");
const restored = path.join(root, "restored");
const config = path.join(root, "docker-compose.yml");
const envConfig = path.join(root, "web.env");
const installationId = "11111111-1111-4111-8111-111111111111";

fs.mkdirSync(path.join(source, "runtime"), { recursive: true });
fs.mkdirSync(path.join(source, "stats", "roomhash"), { recursive: true });
fs.writeFileSync(path.join(source, "installation.json"), JSON.stringify({ schemaVersion: 1, installationId, createdAt: new Date().toISOString() }));
fs.writeFileSync(path.join(source, "runtime", "studiolink-rooms.json"), JSON.stringify({ schemaVersion: 1, rooms: [{ name: "room-a" }] }));
fs.writeFileSync(path.join(source, "runtime", "studiolink-moderator-access.json"), JSON.stringify({ schemaVersion: 1, version: "v", scopedInvites: {}, scopedSessions: {} }));
fs.writeFileSync(path.join(source, "stats", "roomhash", "1.jsonl"), JSON.stringify({ room: "room-a", at: 1 }) + "\n");
fs.writeFileSync(config, "services: {}\n");
fs.writeFileSync(envConfig, "SYNTHETIC=fixture\n");

const repo = path.resolve(__dirname, "../../..");
const run = (script, args, nodeArgs = [], env = process.env) => spawnSync(process.execPath,
  [...nodeArgs, path.join(repo, "scripts", script), ...args], { encoding: "utf8", env });

try {
  let result = run("storage-backup.mjs", ["--data-dir", source, "--output", backup, "--config", config, "--config", envConfig]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const manifest = JSON.parse(fs.readFileSync(path.join(backup, "manifest.json"), "utf8"));
  assert.equal(manifest.installationId, installationId);
  assert.ok(manifest.files.some(x => x.path === "data/runtime/studiolink-rooms.json"));
  assert.ok(manifest.files.some(x => x.path === "config/docker-compose.yml"));

  const restoredConfig = path.join(root, "restored-config");
  fs.mkdirSync(restoredConfig);
  fs.writeFileSync(path.join(restoredConfig, "unrelated.txt"), "keep");
  result = run("storage-restore.mjs", ["--backup", backup, "--data-dir", restored, "--config-dir", restoredConfig, "--confirm-stopped"]);
  assert.equal(fs.readFileSync(path.join(restoredConfig, "web.env"), "utf8"), fs.readFileSync(envConfig, "utf8"));
  assert.equal(fs.readFileSync(path.join(restoredConfig, "unrelated.txt"), "utf8"), "keep");
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(restoredConfig, "web.env")).mode & 0o777, 0o600);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(restored, "runtime", "studiolink-rooms.json"), "utf8")),
    JSON.parse(fs.readFileSync(path.join(source, "runtime", "studiolink-rooms.json"), "utf8")),
  );
  assert.equal(fs.readFileSync(path.join(restored, "stats", "roomhash", "1.jsonl"), "utf8"), fs.readFileSync(path.join(source, "stats", "roomhash", "1.jsonl"), "utf8"));

  const foreign = path.join(root, "foreign");
  fs.mkdirSync(foreign);
  fs.writeFileSync(path.join(foreign, "installation.json"), JSON.stringify({ schemaVersion: 1, installationId: "22222222-2222-4222-8222-222222222222", createdAt: new Date().toISOString() }));
  result = run("storage-restore.mjs", ["--backup", backup, "--data-dir", foreign, "--confirm-stopped", "--force"]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /another installation/);

  const existing = path.join(root, "existing");
  fs.mkdirSync(existing);
  fs.copyFileSync(path.join(source, "installation.json"), path.join(existing, "installation.json"));
  fs.writeFileSync(path.join(existing, "current.txt"), "keep");
  const blockedConfig = path.join(root, "not-a-directory");
  fs.writeFileSync(blockedConfig, "keep-config");
  result = run("storage-restore.mjs", ["--backup", backup, "--data-dir", existing, "--config-dir", blockedConfig,
    "--confirm-stopped", "--force"]);
  assert.notEqual(result.status, 0);
  assert.equal(fs.existsSync(path.join(existing, "current.txt")), true, "invalid config destination cannot replace current data");
  assert.equal(fs.readFileSync(blockedConfig, "utf8"), "keep-config");

  const stagedConfigDir = path.join(root, "staged-config-test");
  fs.mkdirSync(stagedConfigDir);
  for (const name of ["docker-compose.yml", "web.env", "unrelated.txt"]) fs.writeFileSync(path.join(stagedConfigDir, name), name);
  const inject = path.join(root, "fail-config-rename.cjs");
  fs.writeFileSync(inject, `
    const fs = require("node:fs/promises");
    const path = require("node:path");
    const rename = fs.rename;
    fs.rename = (source, destination) => {
      if (path.basename(source) === "new-1" && destination === process.env.CL09_CONFIG_FAILURE) {
        throw new Error("Injected second config rename failure");
      }
      return rename(source, destination);
    };
    require("node:module").syncBuiltinESMExports();
  `);
  result = run("storage-restore.mjs", ["--backup", backup, "--data-dir", existing, "--config-dir", stagedConfigDir,
    "--confirm-stopped", "--force"], ["--require", inject],
  { ...process.env, CL09_CONFIG_FAILURE: path.join(stagedConfigDir, "web.env") });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Injected second config rename failure/);
  assert.equal(fs.readFileSync(path.join(existing, "current.txt"), "utf8"), "keep");
  for (const name of ["docker-compose.yml", "web.env", "unrelated.txt"]) {
    assert.equal(fs.readFileSync(path.join(stagedConfigDir, name), "utf8"), name, "failed restore reverts all config work");
  }

  const invalidCurrent = path.join(root, "invalid-current");
  fs.mkdirSync(invalidCurrent);
  fs.writeFileSync(path.join(invalidCurrent, "installation.json"), JSON.stringify({ schemaVersion: 1, installationId: "" }));
  result = run("storage-restore.mjs", ["--backup", backup, "--data-dir", invalidCurrent,
    "--confirm-stopped", "--force", "--replace-installation"]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Invalid destination installation identity/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(invalidCurrent, "installation.json"), "utf8")).installationId, "");

  result = run("storage-backup.mjs", ["--data-dir", invalidCurrent, "--output", path.join(root, "invalid-backup")]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Invalid installation.json/);
  assert.equal(fs.existsSync(path.join(root, "invalid-backup", "manifest.json")), false);

  const archiveIdentity = path.join(backup, "data", "installation.json");
  const originalIdentity = fs.readFileSync(archiveIdentity);
  const wrongIdentity = Buffer.from(JSON.stringify({ schemaVersion: 1, installationId: "22222222-2222-4222-8222-222222222222", createdAt: new Date().toISOString() }));
  fs.writeFileSync(archiveIdentity, wrongIdentity);
  const wrongManifest = structuredClone(manifest);
  const entry = wrongManifest.files.find(file => file.path === "data/installation.json");
  Object.assign(entry, { bytes: wrongIdentity.length, sha256: createHash("sha256").update(wrongIdentity).digest("hex") });
  const manifestPath = path.join(backup, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(wrongManifest));
  const mismatch = path.join(root, "mismatch");
  result = run("storage-restore.mjs", ["--backup", backup, "--data-dir", mismatch, "--confirm-stopped", "--replace-installation"]);
  assert.notEqual(result.status, 0, "the installation identity must agree with the verified archive manifest even for deliberate replacement");
  assert.equal(fs.existsSync(mismatch), false);
  fs.writeFileSync(archiveIdentity, originalIdentity);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));

  fs.writeFileSync(path.join(backup, "data", "runtime", "studiolink-rooms.json"), "tampered");
  const tampered = path.join(root, "tampered");
  result = run("storage-restore.mjs", ["--backup", backup, "--data-dir", tampered, "--confirm-stopped"]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /verification failed/);

  console.log("PASS: backup manifest/checksums, full restore, installation guard and tamper detection");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
