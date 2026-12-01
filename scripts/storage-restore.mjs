import { createHash, randomUUID } from "node:crypto";
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";

const validIdentity = value => value?.schemaVersion === 1 && typeof value.installationId === "string" &&
  /^[0-9a-f-]{36}$/i.test(value.installationId) && typeof value.createdAt === "string";

const args = process.argv.slice(2);
const valueOf = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const has = flag => args.includes(flag);
const rawBackup = valueOf("--backup") || "";
const rawDataDir = valueOf("--data-dir") || process.env.STUDIOLINK_DATA_DIR || "";
const backup = rawBackup ? path.resolve(rawBackup) : "";
const dataDir = rawDataDir ? path.resolve(rawDataDir) : "";
const configDir = valueOf("--config-dir") ? path.resolve(valueOf("--config-dir")) : null;
if (!backup || !dataDir || dataDir === path.parse(dataDir).root || !has("--confirm-stopped")) {
  console.error("Usage: node scripts/storage-restore.mjs --backup <dir> --data-dir <dir> --confirm-stopped [--force] [--replace-installation] [--config-dir <dir>]");
  process.exit(2);
}

async function optionalStat(file) {
  try { return await lstat(file); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}
const within = (root, child) => {
  const relative = path.relative(root, child);
  return !relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
};
const overlaps = (a, b) => within(a, b) || within(b, a);
async function resolvedDestination(file) {
  return await optionalStat(file) ? realpath(file) : path.join(await resolvedDestination(path.dirname(file)), path.basename(file));
}
const backupRoot = await realpath(backup);
const dataLocation = await resolvedDestination(dataDir);
const configLocation = configDir ? await resolvedDestination(configDir) : null;
if (overlaps(dataLocation, backupRoot) || configLocation && (within(dataLocation, configLocation) || within(backupRoot, configLocation))) {
  throw new Error("Backup and restore destinations must be separate");
}

function manifestPath(rel) {
  if (typeof rel !== "string") throw new Error("Unsafe manifest path");
  const parts = rel.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || /[\\:\0]/.test(part)) ||
      (parts[0] === "config" ? parts.length !== 2 : parts[0] !== "data" || parts.length < 2)) {
    throw new Error("Unsafe manifest path");
  }
  return parts;
}
async function verify(file, entry) {
  const info = await lstat(file);
  if (!info.isFile() || info.size !== entry.bytes ||
      createHash("sha256").update(await readFile(file)).digest("hex") !== entry.sha256) {
    throw new Error("Backup verification failed: " + entry.path);
  }
}
const manifest = JSON.parse(await readFile(path.join(backupRoot, "manifest.json"), "utf8"));
if (manifest.schemaVersion !== 1 || typeof manifest.installationId !== "string" || !Array.isArray(manifest.files)) {
  throw new Error("Unsupported backup manifest");
}
const entries = new Map();
for (const entry of manifest.files) {
  const parts = manifestPath(entry?.path);
  const key = process.platform === "win32" ? entry.path.toLowerCase() : entry.path;
  if (entries.has(key)) throw new Error("Duplicate manifest path");
  const source = path.join(backupRoot, ...parts);
  if (await realpath(source) !== source) throw new Error("Unsafe backup source path");
  await verify(source, entry);
  entries.set(key, { entry, parts, source });
}
const identity = entries.get("data/installation.json");
const archived = identity && JSON.parse(await readFile(identity.source, "utf8"));
if (!validIdentity(archived) || archived.installationId !== manifest.installationId) {
  throw new Error("Backup installation identity does not match its manifest");
}

const current = await optionalStat(dataDir);
if (current && !current.isDirectory()) throw new Error("Data destination is not a directory");
const existingIdentityPath = path.join(dataDir, "installation.json");
const existingIdentity = await optionalStat(existingIdentityPath);
if (existingIdentity) {
  if (!existingIdentity.isFile()) throw new Error("Invalid destination installation identity");
  const existing = JSON.parse(await readFile(existingIdentityPath, "utf8"));
  if (!validIdentity(existing)) throw new Error("Invalid destination installation identity");
  if (existing.installationId !== manifest.installationId && !has("--replace-installation")) {
    throw new Error("Backup belongs to another installation; pass --replace-installation only for an intentional full replacement");
  }
}
if (current && (await readdir(dataDir)).length && !has("--force")) {
  throw new Error("Destination is not empty; make a fresh backup and pass --force for an intentional restore");
}

const configEntries = configDir ? [...entries.values()].filter(({parts}) => parts[0] === "config") : [];
const configCurrent = configDir ? await optionalStat(configDir) : undefined;
if (configCurrent && !configCurrent.isDirectory()) throw new Error("Config destination is not a directory");
for (const config of configEntries) {
  config.target = path.join(configDir, config.parts[1]);
  const targetLocation = await resolvedDestination(config.target);
  if (overlaps(targetLocation, dataLocation) || overlaps(targetLocation, backupRoot)) {
    throw new Error("Backup and restore destinations must be separate");
  }
  config.previous = await optionalStat(config.target);
  if (config.previous && !config.previous.isFile()) throw new Error("Config destination must contain only regular replacement files");
}

async function checkUnchanged(file, before) {
  const after = await optionalStat(file);
  if (before?.dev !== after?.dev || before?.ino !== after?.ino || (before?.isFile() && before.mtimeMs !== after?.mtimeMs)) {
    throw new Error("Restore destination changed during verification");
  }
}

const parent = path.dirname(dataDir);
await mkdir(parent, { recursive: true });
const stage = await mkdtemp(path.join(parent, "." + path.basename(dataDir) + ".restore-"));
let configStage, rollback, installedData = false, madeConfigDir = false, keepStage = false;
try {
  for (const {entry, parts, source} of entries.values()) {
    if (parts[0] !== "data") continue;
    const target = path.join(stage, ...parts.slice(1));
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await copyFile(source, target);
    await verify(target, entry);
  }
  if (configEntries.length) {
    const configParent = path.dirname(configDir);
    await mkdir(configParent, { recursive: true });
    configStage = await mkdtemp(path.join(configParent, ".castlink-config-restore-"));
    for (const [index, config] of configEntries.entries()) {
      config.staged = path.join(configStage, "new-" + index);
      config.rollback = path.join(configStage, "old-" + index);
      await copyFile(config.source, config.staged);
      await chmod(config.staged, 0o600);
      await verify(config.staged, config.entry);
    }
  }
  await checkUnchanged(dataDir, current);
  await checkUnchanged(existingIdentityPath, existingIdentity);
  if (configDir) await checkUnchanged(configDir, configCurrent);
  for (const config of configEntries) await checkUnchanged(config.target, config.previous);
  if (current) {
    rollback = dataDir + ".pre-restore-" + new Date().toISOString().replaceAll(/[:.]/g, "-") + "-" + randomUUID();
    await rename(dataDir, rollback);
  }
  await rename(stage, dataDir);
  installedData = true;
  if (configStage && !configCurrent) {
    await mkdir(configDir, { mode: 0o700 });
    madeConfigDir = true;
  }
  for (const config of configEntries) {
    if (config.previous) {
      await rename(config.target, config.rollback);
      config.moved = true;
    }
    await rename(config.staged, config.target);
    config.installed = true;
  }
} catch (error) {
  const rollbackErrors = [];
  const attempt = async operation => { try { await operation(); } catch (cause) { rollbackErrors.push(cause); } };
  for (const config of configEntries.toReversed()) {
    if (config.installed) await attempt(() => rename(config.target, config.staged));
    if (config.moved) await attempt(() => rename(config.rollback, config.target));
  }
  if (madeConfigDir) await attempt(() => rmdir(configDir));
  if (installedData) await attempt(() => rename(dataDir, stage));
  if (rollback && await optionalStat(rollback)) await attempt(() => rename(rollback, dataDir));
  if (rollbackErrors.length) {
    keepStage = true;
    throw new AggregateError([error, ...rollbackErrors],
      [ "Restore failed and recovery files were retained", stage, rollback, configStage ].filter(Boolean).join(" "));
  }
  throw error;
} finally {
  if (!keepStage) {
    await rm(stage, { recursive: true, force: true });
    if (configStage) await rm(configStage, { recursive: true, force: true });
  }
}

console.log("Restore complete: " + dataDir);
console.log("Installation: " + manifest.installationId);
if (rollback) console.log("Previous data retained at: " + rollback);
