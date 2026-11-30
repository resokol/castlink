const assert = require("node:assert/strict");
const { mkdtemp, rm, writeFile, mkdir, readFile, stat } = require("node:fs/promises");
const { spawnSync } = require("node:child_process");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { load } = require("./load-typescript.cjs");

const installationId = "10000000-0000-4000-8000-000000000001";
const foreignId = "20000000-0000-4000-8000-000000000002";
const envNames = ["CASTLINK_STORAGE_BACKEND", "STUDIOLINK_DATA_DIR", "STUDIOLINK_INSTALLATION_ID",
  "CASTLINK_DEPLOYMENT_MODEL", "CASTLINK_ENFORCE_NODE_ADMISSION", "CASTLINK_CONTROL_PLANE_URL",
  "CASTLINK_NODE_ID", "CASTLINK_NODE_SECRET", "STUDIOLINK_TRANSFER_SERVER_ID", "DATABASE_URL",
  "CASTLINK_CONTROL_PLANE_DATABASE_URL", "NODE_ENV"];
const saved = Object.fromEntries(envNames.map(name => [name, process.env[name]]));

(async () => {
  const root = await mkdtemp(path.join(tmpdir(), "castlink-storage-config-"));
  try {
    for (const name of envNames) delete process.env[name];
    process.env.STUDIOLINK_DATA_DIR = root;
    process.env.STUDIOLINK_INSTALLATION_ID = installationId;
    process.env.CASTLINK_STORAGE_BACKEND = "POSTGRES";
    const queries = [];

    const store = load("../lib/server-feature-store.ts", {
      "./postgres-room-store": { createPostgresPool: () => ({ query: async (sql, values) => {
        queries.push({ sql, values });
        return { rows: [{ state: "postgres-feature" }] };
      } }) },
    });
    assert.equal(await store.readServerFeatureState("caster_slots", "studio-default", () => "default"), "postgres-feature",
      "feature reads use the same PostgreSQL selection as rooms");
    assert.deepEqual(queries.map(query => query.values), [[installationId, "studio-default"]]);

    const { storageBackend } = require("../../../scripts/storage-backend.mjs");
    for (const [raw, expected] of [[undefined, "json"], ["", "json"], [" json ", "json"], ["JsOn", "json"],
      ["postgres", "postgres"], ["POSTGRES", "postgres"], [" postgres ", "postgres"]]) {
      delete process.env.CASTLINK_STORAGE_BACKEND;
      assert.equal(storageBackend(raw), expected, String(raw));
    }
    for (const raw of ["  ", "unknown-secret-value"]) {
      assert.throws(() => storageBackend(raw), error => /CASTLINK_STORAGE_BACKEND/.test(error.message) && !error.message.includes(raw.trim() || "not expected"));
    }

    const { validateRuntimeConfiguration } = load("../lib/runtime-configuration.ts");
    const env = values => {
      for (const name of envNames) if (!["STUDIOLINK_DATA_DIR", "STUDIOLINK_INSTALLATION_ID"].includes(name)) delete process.env[name];
      Object.assign(process.env, values);
    };
    env({ CASTLINK_DEPLOYMENT_MODEL: "legacy" });
    await validateRuntimeConfiguration();
    env({ CASTLINK_STORAGE_BACKEND: "json", DATABASE_URL: "postgresql://fixture", CASTLINK_ENFORCE_NODE_ADMISSION: "1", CASTLINK_NODE_ID: "local-node" });
    await validateRuntimeConfiguration();
    env({ CASTLINK_STORAGE_BACKEND: "json", CASTLINK_ENFORCE_NODE_ADMISSION: "1", CASTLINK_NODE_ID: "local-node" });
    await assert.rejects(validateRuntimeConfiguration(), /database/);
    env({ CASTLINK_STORAGE_BACKEND: "json", CASTLINK_ENFORCE_NODE_ADMISSION: "1", CASTLINK_CONTROL_PLANE_URL: "https://test.invalid",
      CASTLINK_NODE_ID: "remote-node", CASTLINK_NODE_SECRET: "fixture-secret" });
    await validateRuntimeConfiguration(); // Remote never requires a local room/control database.
    env({ CASTLINK_CONTROL_PLANE_URL: "https://test.invalid", CASTLINK_NODE_ID: "remote-node" });
    await assert.rejects(validateRuntimeConfiguration(), /configuration is incomplete/);

    const privateUrlFragment = "synthetic-password-must-not-appear";
    for (const url of [`https://node:${privateUrlFragment}@[`, `https://node:${privateUrlFragment}@example.invalid`]) {
      env({ CASTLINK_CONTROL_PLANE_URL: url, CASTLINK_NODE_ID: "remote-node", CASTLINK_NODE_SECRET: "test-secret" });
      await assert.rejects(validateRuntimeConfiguration(), error => {
        assert.match(error.message, /CASTLINK_CONTROL_PLANE_URL/);
        assert.doesNotMatch(require("node:util").inspect(error), new RegExp(privateUrlFragment));
        return true;
      });
    }

    env({ CASTLINK_STORAGE_BACKEND: " postgres ", DATABASE_URL: "postgresql://fixture" });
    await rm(path.join(root, "installation.json"), { force: true });
    await mkdir(path.join(root, "runtime"));
    const feature = path.join(root, "runtime", "castlink-caster_slots.json");
    await writeFile(feature, JSON.stringify({ schemaVersion: 1, scopes: { [`${installationId}:studio-default`]: {} } }));
    await assert.rejects(validateRuntimeConfiguration(), /installation identity/i, "feature data with unknown on-disk UUID blocks switch");
    await writeFile(path.join(root, "installation.json"), JSON.stringify({ schemaVersion: 1, installationId, createdAt: new Date().toISOString() }));
    await assert.rejects(validateRuntimeConfiguration(), /storage-inventory/, "a current installation feature scope cannot be hidden");
    await writeFile(feature, JSON.stringify({ schemaVersion: 1, scopes: { [`${foreignId}:studio-default`]: {} } }));
    await validateRuntimeConfiguration();
    await writeFile(feature, "{");
    await assert.rejects(validateRuntimeConfiguration(), /storage-inventory/, "unreadable legacy feature state is unknown");
    env({ CASTLINK_STORAGE_BACKEND: "postgres", DATABASE_URL: "postgresql://fixture" });
    await validateRuntimeConfiguration(); // Canonical postgres does not consult inactive JSON.
    env({});
    const inventory = path.resolve(__dirname, "../../../scripts/storage-inventory.mjs");
    const rooms = path.join(root, "alternate-rooms.json");
    await writeFile(rooms, JSON.stringify([{ name: "private-room", passwordCiphertext: "private-room-secret" }]));
    const featurePayload = JSON.stringify({ schemaVersion: 1, scopes: {
      [`${installationId}:studio-default`]: { schemaVersion: 1, slots: { "private-slot": { secret: "private-slot-secret" } }, invites: {} },
      [`${foreignId}:foreign-studio`]: { schemaVersion: 1, slots: { foreign: {} }, invites: {} },
    } });
    await writeFile(feature, featurePayload);
    const readInventory = expected => spawnSync(process.execPath, [inventory], {
      env: { ...process.env, STUDIOLINK_INSTALLATION_ID: expected, STUDIOLINK_ROOMS_FILE: rooms }, encoding: "utf8",
    });
    const incomplete = readInventory(installationId);
    assert.equal(incomplete.status, 2, incomplete.stderr);
    const report = JSON.parse(incomplete.stdout);
    assert.equal(report.comparison, "unknown");
    assert.equal(report.error, "missing_database_url");
    assert.equal(report.json.rooms.scopes[0].rooms, 1);
    assert.equal(report.json.caster_slots.scopes[0].slots, 1);
    assert.equal(report.json.caster_slots.scopes.length, 1);
    assert.equal(report.json.guest_admissions.state, "missing");
    assert.doesNotMatch(incomplete.stdout, /private-room|private-slot|foreign-studio|private-(?:room|slot)-secret/);
    assert.equal(await readFile(feature, "utf8"), featurePayload);

    const mismatch = readInventory(foreignId);
    assert.equal(mismatch.status, 2);
    assert.equal(JSON.parse(mismatch.stdout).error, "installation_identity_mismatch");
    await rm(path.join(root, "installation.json"));
    const missing = readInventory(installationId);
    assert.equal(missing.status, 2);
    assert.equal(JSON.parse(missing.stdout).error, "missing_identity");
    await assert.rejects(stat(path.join(root, "installation.json")), { code: "ENOENT" }, "inventory cannot initialize storage");
  } finally {
    for (const name of envNames) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    await rm(root, { recursive: true, force: true });
  }
  console.log("PASS storage backend normalization, standalone/Legacy/admission configuration and split-backend data guard");
})().catch(error => { console.error(error); process.exitCode = 1; });
