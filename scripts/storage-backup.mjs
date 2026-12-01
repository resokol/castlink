import { createHash } from "node:crypto";
import { chmod, copyFile, lstat, mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";

const validIdentity = value => value?.schemaVersion === 1 && typeof value.installationId === "string" &&
  /^[0-9a-f-]{36}$/i.test(value.installationId) && typeof value.createdAt === "string";

const args = process.argv.slice(2);
const valueOf = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const rawDataDir = valueOf("--data-dir") || process.env.STUDIOLINK_DATA_DIR || "";
const rawOutput = valueOf("--output") || "";
const dataDir = rawDataDir ? path.resolve(rawDataDir) : "";
const output = rawOutput ? path.resolve(rawOutput) : "";
if (!dataDir || dataDir === path.parse(dataDir).root || !output) {
  console.error("Usage: node scripts/storage-backup.mjs --data-dir <dir> --output <empty-dir> [--config <file> ...]");
  process.exit(2);
}
const configs = [];
for (let i = 0; i < args.length; i++) if (args[i] === "--config" && args[i + 1]) configs.push(path.resolve(args[++i]));

async function exists(file) {
  try { await lstat(file); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}
function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return !relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
}
async function sha256(p) { const b = await readFile(p); return createHash("sha256").update(b).digest("hex"); }
async function walk(root, rel = "") {
  const out = [];
  for (const entry of await readdir(path.join(root, rel), { withFileTypes: true })) {
    const child = path.join(rel, entry.name);
    if (entry.isDirectory()) out.push(...await walk(root, child));
    else if (entry.isFile()) out.push(child);
    else throw new Error("Unsupported backup source entry: " + child);
  }
  return out;
}

if (!(await exists(dataDir))) throw new Error("Data directory not found: " + dataDir);
if (isWithin(dataDir, output)) throw new Error("Backup destination must be outside the source");
async function resolvedDestination(file) {
  return await exists(file) ? realpath(file) : path.join(await resolvedDestination(path.dirname(file)), path.basename(file));
}
const sourceRoot = await realpath(dataDir);
if (isWithin(sourceRoot, await resolvedDestination(output))) throw new Error("Backup destination must be outside the source");
if (await exists(output)) {
  if (!(await lstat(output)).isDirectory() || (await readdir(output)).length) {
    throw new Error("Backup destination is not an empty directory: " + output);
  }
} else {
  await mkdir(path.dirname(output), { recursive: true, mode: 0o700 });
  await mkdir(output, { mode: 0o700 });
}
await chmod(output, 0o700);

const installationPath = path.join(dataDir, "installation.json");
const installation = JSON.parse(await readFile(installationPath, "utf8"));
if (!validIdentity(installation)) throw new Error("Invalid installation.json");

const files = [];
for (const rel of await walk(dataDir)) {
  const source = path.join(dataDir, rel);
  const targetRel = path.join("data", rel);
  const target = path.join(output, targetRel);
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await copyFile(source, target, constants.COPYFILE_EXCL);
  if (rel.startsWith("runtime" + path.sep) && rel.endsWith(".json")) JSON.parse(await readFile(target, "utf8"));
  const info = await stat(target);
  files.push({ path: targetRel.split(path.sep).join("/"), bytes: info.size, sha256: await sha256(target) });
}

const usedNames = new Set();
for (const source of configs) {
  if (!(await exists(source))) throw new Error("Config file not found: " + source);
  let name = path.basename(source), n = 2;
  while (usedNames.has(name)) name = path.basename(source, path.extname(source)) + "-" + n++ + path.extname(source);
  usedNames.add(name);
  const targetRel = path.join("config", name), target = path.join(output, targetRel);
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await copyFile(source, target, constants.COPYFILE_EXCL);
  await chmod(target, 0o600);
  const info = await stat(target);
  files.push({ path: targetRel.split(path.sep).join("/"), bytes: info.size, sha256: await sha256(target) });
}

const copiedIdentity = JSON.parse(await readFile(path.join(output, "data", "installation.json"), "utf8"));
if (!validIdentity(copiedIdentity) || copiedIdentity.installationId !== installation.installationId) {
  throw new Error("Installation identity changed during backup");
}
const manifest = { schemaVersion: 1, createdAt: new Date().toISOString(), installationId: installation.installationId, files: files.sort((a, b) => a.path.localeCompare(b.path)) };
await writeFile(path.join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600, flag: "wx" });
console.log("Backup complete: " + output);
console.log("Installation: " + manifest.installationId);
console.log("Files: " + manifest.files.length);
