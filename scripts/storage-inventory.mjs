// Read-only comparison of the active installation's persisted room and feature stores.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { storageBackend } from "./storage-backend.mjs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const studioIdPattern = /^[A-Za-z0-9._:-]{6,128}$/;
const featureTables = ["caster_slots", "guest_admissions"];
const roomColumns = {
  name: "name",
  creatorAccessId: "creator_access_id",
  slotAssociationId: "slot_association_id",
  studioPasswordHash: "studio_password_hash",
  diagnosticCreationId: "diagnostic_creation_id",
  diagnosticRevision: "diagnostic_revision",
  passwordHash: "password_hash",
  passwordCiphertext: "password_ciphertext",
  studioOnly: "studio_only",
  transferRoomId: "transfer_room_id",
  adminAccessVersion: "admin_access_version",
  guestInviteVersion: "guest_invite_version",
  viewerAccessVersion: "viewer_access_version",
  outputAccessVersion: "output_access_version",
};

class InventoryError extends Error {}
const digest = value => createHash("sha256").update(value).digest("hex");
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!object(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function roomRecord(value, sql = false) {
  if (typeof value === "string" && !sql) value = { name: value };
  if (!object(value) || typeof value.name !== "string") throw new InventoryError("invalid_room_record");
  return Object.fromEntries(Object.entries(roomColumns).map(([key, column]) => {
    const field = value[sql ? column : key];
    return [key, key === "studioOnly" ? field === true : field ?? null];
  }));
}

function roomScopes(rows) {
  const grouped = new Map();
  for (const [studioId, room] of rows) {
    if (!studioIdPattern.test(studioId)) throw new InventoryError("invalid_room_studio");
    if (!grouped.has(studioId)) grouped.set(studioId, []);
    grouped.get(studioId).push(room);
  }
  return [...grouped.keys()].sort().map(studioId => {
    const rooms = grouped.get(studioId);
    return { studioId, rooms: rooms.length, fingerprint: digest(JSON.stringify(canonical(rooms))) };
  });
}

function featureScopes(feature, entries) {
  return entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([studioId, state]) => {
    if (!studioIdPattern.test(studioId) || !object(state) || state.schemaVersion !== 1) {
      throw new InventoryError(`invalid_${feature}_state`);
    }
    const fields = feature === "caster_slots" ? ["slots", "invites"] : ["sessions", "legacyIdentities"];
    const optional = feature === "guest_admissions" ? "legacyIdentities" : null;
    const counts = Object.fromEntries(fields.map(field => {
      if (field === optional && state[field] === undefined) return [field, 0];
      if (!object(state[field])) throw new InventoryError(`invalid_${feature}_state`);
      return [field, Object.keys(state[field]).length];
    }));
    return { studioId, ...counts, fingerprint: digest(JSON.stringify(canonical(state))) };
  });
}

async function readInput(file, name) {
  let bytes;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if (error.code === "ENOENT") return { state: "missing" };
    throw new InventoryError(`unreadable_${name}`);
  }
  try {
    return { state: "present", fileDigest: digest(bytes), data: JSON.parse(bytes.toString("utf8")) };
  } catch {
    throw new InventoryError(`invalid_${name}`);
  }
}

function readJsonInventory(input, installationId, studioId) {
  const stored = input.rooms.data;
  const rooms = input.rooms.state === "missing" ? [] :
    Array.isArray(stored) ? stored : stored?.schemaVersion === 1 && Array.isArray(stored.rooms) ? stored.rooms : null;
  if (!rooms) throw new InventoryError("invalid_rooms");
  const result = { rooms: { state: input.rooms.state, scopes: roomScopes(rooms.map(room => [studioId, roomRecord(room)])) } };
  for (const feature of featureTables) {
    const envelope = input[feature].data;
    if (input[feature].state === "present" && (envelope?.schemaVersion !== 1 || !object(envelope.scopes))) {
      throw new InventoryError(`invalid_${feature}`);
    }
    const prefix = `${installationId}:`;
    const entries = Object.entries(envelope?.scopes ?? {})
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, state]) => [key.slice(prefix.length), state]);
    result[feature] = { state: input[feature].state, scopes: featureScopes(feature, entries) };
  }
  return result;
}

async function readPostgresInventory(connectionString, installationId) {
  const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 3000, statement_timeout: 5000,
    application_name: "castlink-storage-inventory" });
  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const versions = await client.query("SELECT version FROM castlink_schema_migrations WHERE version BETWEEN 1 AND 6");
    if (versions.rowCount !== 6) throw new InventoryError("postgres_schema_incomplete");
    const registration = await client.query("SELECT installation_id FROM castlink_installations WHERE installation_id=$1", [installationId]);
    const rooms = await client.query(
      `SELECT studio_id,${Object.values(roomColumns).join(",")} FROM castlink_rooms
       WHERE installation_id=$1 ORDER BY studio_id,sort_order,name`, [installationId]);
    const result = { registered: registration.rowCount === 1, rooms: { scopes: roomScopes(rooms.rows.map(row => [row.studio_id, roomRecord(row, true)])) } };
    for (const feature of featureTables) {
      const { rows } = await client.query(`SELECT scope,state FROM castlink_${feature} WHERE installation_id=$1`, [installationId]);
      result[feature] = { scopes: featureScopes(feature, rows.map(row => [row.scope, row.state])) };
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof InventoryError) throw error;
    throw new InventoryError("postgres_unavailable");
  } finally {
    client?.release();
    await pool.end();
  }
}

async function compareStorage() {
  const report = { schemaVersion: 1, checkedAt: new Date().toISOString(), comparison: "unknown" };
  try {
    try { report.configuredBackend = storageBackend(); }
    catch { report.configuredBackend = "invalid"; }
    const dataDir = process.env.STUDIOLINK_DATA_DIR?.trim();
    const studioId = process.env.STUDIOLINK_DEFAULT_STUDIO_ID?.trim() || "studio-default";
    if (!dataDir) throw new InventoryError("missing_data_directory");
    if (!studioIdPattern.test(studioId)) throw new InventoryError("invalid_default_studio");
    const root = path.resolve(dataDir);
    const runtime = path.join(root, "runtime");
    const paths = {
      identity: path.join(root, "installation.json"),
      rooms: process.env.STUDIOLINK_ROOMS_FILE?.trim() || path.join(runtime, "studiolink-rooms.json"),
      caster_slots: path.join(runtime, "castlink-caster_slots.json"),
      guest_admissions: path.join(runtime, "castlink-guest_admissions.json"),
    };
    const readAll = async () => Object.fromEntries(await Promise.all(
      Object.entries(paths).map(async ([name, file]) => [name, await readInput(file, name)])));
    const initial = await readAll();
    const identity = initial.identity.data;
    if (initial.identity.state === "missing") throw new InventoryError("missing_identity");
    if (identity?.schemaVersion !== 1 || typeof identity.installationId !== "string" ||
        !uuid.test(identity.installationId) || typeof identity.createdAt !== "string") {
      throw new InventoryError("invalid_identity");
    }
    const installationId = identity.installationId;
    const expected = process.env.STUDIOLINK_INSTALLATION_ID?.trim();
    if (expected && expected !== installationId) throw new InventoryError("installation_identity_mismatch");
    report.installationId = installationId;
    report.json = readJsonInventory(initial, installationId, studioId);
    const connectionString = process.env.DATABASE_URL?.trim();
    if (!connectionString) throw new InventoryError("missing_database_url");
    report.postgres = await readPostgresInventory(connectionString, installationId);
    const final = await readAll();
    if (Object.keys(paths).some(key => initial[key].fileDigest !== final[key].fileDigest)) {
      throw new InventoryError("json_changed_during_inventory");
    }
    report.differences = ["rooms", ...featureTables].filter(group =>
      JSON.stringify(report.json[group].scopes) !== JSON.stringify(report.postgres[group].scopes));
    report.comparison = report.differences.length ? "diverged" : "match";
  } catch (error) {
    report.error = error instanceof InventoryError ? error.message : "inventory_unavailable";
  }
  return report;
}

function updatePolicy(report, rawBackend) {
  if (report.configuredBackend !== "postgres" || report.comparison === "unknown") {
    return report.error || "postgres_inventory_required";
  }
  if (!report.postgres.registered || !report.postgres.rooms.scopes.length) return "postgres_identity_or_rooms_missing";
  if (rawBackend !== "postgres" && featureTables.some(group => report.json[group].scopes.length > 0)) {
    return "legacy_json_feature_state";
  }
  // SQL-only data naturally compares unequal to missing JSON. A differing active
  // JSON scope is evidence of two possible sources, even at identical counts.
  if (report.differences.some(group => report.json[group].scopes.length > 0)) return "diverging_active_stores";
  return null;
}

if (process.argv.includes("--help")) {
  console.log("Usage: node scripts/storage-inventory.mjs [--check-update] (reads STUDIOLINK_DATA_DIR, optional STUDIOLINK_ROOMS_FILE, and DATABASE_URL)");
} else {
  const report = await compareStorage();
  if (process.argv.includes("--check-update")) {
    const reason = updatePolicy(report, process.env.CASTLINK_STORAGE_BACKEND);
    const policy = reason ? "blocked" : "safe";
    console.log(JSON.stringify({ schemaVersion: 1, installationId: report.installationId, policy, ...(reason ? { reason } : {}) }));
    process.exitCode = reason ? 2 : 0;
  } else {
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.comparison === "match" ? 0 : report.comparison === "diverged" ? 1 : 2;
  }
}
