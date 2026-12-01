// Real PostgreSQL concurrency regression. Use a fresh, loopback-only castlink_cl02_test database.
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { execFileSync } = require("node:child_process");
const product = path.resolve(process.env.CL02_PRODUCT_REPO || path.join(__dirname, "../../.."));
const appTests = path.join(product, "apps/web/tests");
const { Pool } = require(require("node:module").createRequire(path.join(appTests, "load-typescript.cjs")).resolve("pg"));
const { load } = require(path.join(appTests, "load-typescript.cjs"));
const productRevision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: product, encoding: "utf8" }).trim();

const database = new URL(process.env.TEST_DATABASE_URL ?? "");
if (!["127.0.0.1", "localhost"].includes(database.hostname) || database.pathname !== "/castlink_cl02_test") {
  throw new Error("Refusing non-test control-plane database");
}
process.env.CASTLINK_CONTROL_PLANE_DATABASE_URL = database.href;
const store = load("../lib/control-plane-store.ts");
const observer = new Pool({ connectionString: database.href, max: 2, application_name: "cl02-concurrency-fixture" });
const suffix = randomUUID().slice(0, 8);
const organization = `org-cl02-${suffix}`;
const activeNode = `node-cl02-active-${suffix}`;
const candidateNode = `node-cl02-candidate-${suffix}`;
const thirdNode = `node-cl02-third-${suffix}`;
const orders = [];

async function waitForSelection(pid) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { rows } = await observer.query(
      `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND application_name='castlink-control-plane'
          AND $1 = ANY(pg_blocking_pids(pid)) AND query LIKE '%FROM castlink_control.nodes%') AS waiting`, [pid],
    );
    if (rows[0].waiting) return;
    await delay(15);
  }
  throw new Error("Placement did not reach its node selection boundary");
}

async function waitForHeartbeatUpdate(pid) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { rows } = await observer.query(
      `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND application_name='castlink-control-plane'
          AND $1 = ANY(pg_blocking_pids(pid)) AND query LIKE 'UPDATE castlink_control.nodes%') AS waiting`, [pid],
    );
    if (rows[0].waiting) return;
    await delay(15);
  }
  throw new Error("Heartbeat did not reach its blocked UPDATE");
}

async function exerciseHeartbeat(winningUpdate) {
  const writer = await observer.connect();
  let pending;
  try {
    const { rows: [connection] } = await writer.query("SELECT pg_backend_pid() AS pid");
    await observer.query("UPDATE castlink_control.nodes SET last_seen_at=now()-interval '1 second',state='active' WHERE node_id=$1", [activeNode]);
    const sentAt = Date.now();
    await writer.query("BEGIN");
    await writer.query(winningUpdate, [activeNode, sentAt]);
    pending = store.applyNodeHeartbeat({
      schemaVersion: 1, nodeId: activeNode, region: activeNode, nodeType: "edge", sentAt,
      activeStudios: 7, activeParticipants: 13, activeVideoTracks: 17,
    }).catch(error => error);
    await waitForHeartbeatUpdate(connection.pid);
    await writer.query("COMMIT");
    assert.match((await pending).message, /stale timestamp|disabled/);
    const { rows } = await observer.query("SELECT state,health,active_studios FROM castlink_control.nodes WHERE node_id=$1", [activeNode]);
    return rows[0];
  } finally {
    await writer.query("ROLLBACK").catch(() => undefined);
    writer.release();
    await pending;
  }
}

async function waitForBlocked(queryPattern, blocker) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { rows } = await observer.query(
      `SELECT pid FROM pg_stat_activity
        WHERE datname=current_database() AND application_name='castlink-control-plane'
          AND $1 = ANY(pg_blocking_pids(pid)) AND query LIKE $2`, [blocker, queryPattern],
    );
    if (rows.length === 1) return rows[0].pid;
    await delay(15);
  }
  throw new Error("Operation did not reach its expected PostgreSQL lock barrier");
}

async function freshAssignedStudio() {
  const { studioId } = await store.createStudio("Concurrency fixture", organization);
  assert.equal((await store.pinStudio(studioId, activeNode, organization)).ok, true);
  // Simulate prior independently verified idle state. The shipped node API has no idle release.
  await observer.query(`UPDATE castlink_control.studio_activity
      SET state='idle',observed_at=clock_timestamp() WHERE studio_id=$1 AND grant_generation=0`, [studioId]);
  return studioId;
}

const place = (mode, studioId, nodeId = candidateNode) => mode === "auto"
  ? store.assignStudioAuto(studioId, { preferredRegion: nodeId }, organization)
  : store.pinStudio(studioId, nodeId, organization);
const lockedStudioQuery = "%FROM castlink_control.studios%FOR UPDATE%";
const lockedNodeQuery = "%FROM castlink_control.nodes%FOR SHARE%";

async function exerciseReserveOrder(mode, first) {
  const studioId = await freshAssignedStudio();
  const current = await store.readStudioActivity(studioId, activeNode);
  const barrier = await observer.connect();
  const pending = [];
  try {
    await barrier.query("BEGIN");
    const { rows: [{ pid }] } = await barrier.query("SELECT pg_backend_pid() AS pid");
    let assignment, reserve;
    const beginPlacement = () => {
      assignment = place(mode, studioId).catch(error => error);
      pending.push(assignment);
    };
    const beginReserve = () => {
      reserve = store.reserveStudioGrant(studioId, activeNode, current).catch(error => error);
      pending.push(reserve);
    };
    if (first === "reserve") {
      await barrier.query("LOCK TABLE castlink_control.nodes IN ACCESS EXCLUSIVE MODE");
      beginPlacement();
      await waitForSelection(pid);
      beginReserve();
      // Reservation already owns the studio row and is blocked on the node table.
      await waitForBlocked(lockedNodeQuery, pid);
    } else {
      await barrier.query("SELECT node_id FROM castlink_control.nodes WHERE node_id=$1 FOR UPDATE", [candidateNode]);
      beginPlacement();
      const placementPid = await waitForBlocked(lockedNodeQuery, pid);
      beginReserve();
      await waitForBlocked(lockedStudioQuery, placementPid);
    }
    await barrier.query("COMMIT");
    const [placement, reservation] = await Promise.all([assignment, reserve]);
    if (first === "reserve") {
      assert.equal(reservation.state, "starting");
      assert.equal(reservation.grantGeneration, "1");
      assert.equal(placement.reason, "active_broadcast_locked");
      const live = await store.observeStudioActivity(studioId, activeNode, { ...reservation, state: "live" });
      await assert.rejects(store.observeStudioActivity(studioId, activeNode, { ...reservation, state: "stopping" }), { status: 409 });
      assert.deepEqual(await store.readStudioActivity(studioId, activeNode), live);
    } else {
      assert.equal(placement.ok, true);
      assert.equal(placement.node.nodeId, candidateNode);
      assert.equal(reservation.status, 403);
      const moved = await store.readStudioActivity(studioId, candidateNode);
      assert.equal(moved.assignmentRevision, "2");
      assert.equal(moved.grantGeneration, "0");
    }
    orders.push({ operation: mode, first, winner: first, reservationPath: "store_core" });
  } finally {
    await barrier.query("ROLLBACK").catch(() => undefined);
    barrier.release();
    await Promise.all(pending);
  }
}

async function exercisePlacementOrder(first, second) {
  const studioId = await freshAssignedStudio();
  const revision = (await store.readStudioActivity(studioId, activeNode)).assignmentRevision;
  const barrier = await observer.connect();
  const pending = [];
  try {
    await barrier.query("BEGIN");
    const { rows: [{ pid }] } = await barrier.query("SELECT pg_backend_pid() AS pid");
    await barrier.query("SELECT node_id FROM castlink_control.nodes WHERE node_id=$1 FOR UPDATE", [candidateNode]);
    const begin = (mode, target) => {
      const operation = (mode === "transfer"
        ? store.transferStudioAssignment(studioId, activeNode, target, organization, revision)
        : place(mode, studioId, target)).catch(error => error);
      pending.push(operation);
      return operation;
    };
    const winner = begin(first, candidateNode);
    const firstPid = await waitForBlocked(first === "transfer" ? "%FROM castlink_control.nodes%FOR UPDATE%" : lockedNodeQuery, pid);
    const loser = begin(second, thirdNode);
    await waitForBlocked(lockedStudioQuery, firstPid);
    await barrier.query("COMMIT");
    assert.equal((await winner).ok, true);
    const rejected = await loser;
    if (second === "transfer") assert.match(rejected.message, /not assigned/);
    else assert.equal(rejected.reason, "active_broadcast_locked");
    const actual = await store.readStudioActivity(studioId, candidateNode);
    assert.equal(actual.assignmentRevision, "2");
    orders.push({ operation: `${first}/${second}`, first, winner: first });
  } finally {
    await barrier.query("ROLLBACK").catch(() => undefined);
    barrier.release();
    await Promise.all(pending);
  }
}

async function exerciseTargetChange(mode, condition, update) {
  const studioId = await freshAssignedStudio();
  const writer = await observer.connect();
  let pending;
  try {
    await writer.query("BEGIN");
    const { rows: [{ pid }] } = await writer.query("SELECT pg_backend_pid() AS pid");
    await writer.query(update, [candidateNode]);
    pending = place(mode, studioId).catch(error => error);
    await waitForBlocked(lockedNodeQuery, pid);
    await writer.query("COMMIT");
    const result = await pending;
    assert.equal(result.reason, mode === "auto" ? "no_capacity" : "pinned_node_unavailable");
    assert.equal((await store.readStudioActivity(studioId, activeNode)).assignmentRevision, "1");
    orders.push({ operation: mode, first: condition, winner: "unchanged", destinationRechecked: true });
  } finally {
    await writer.query("ROLLBACK").catch(() => undefined);
    writer.release();
    await pending;
    await observer.query("UPDATE castlink_control.nodes SET health='healthy',active_studios=0 WHERE node_id=$1", [candidateNode]);
  }
}

async function exerciseActivity() {
  process.env.CASTLINK_DEFAULT_ORGANIZATION_ID = organization;
  const legacyNull = `studio-cl02-legacy-${suffix}`;
  await observer.query("INSERT INTO castlink_control.studios(studio_id,organization_id,name) VALUES($1,$2,'Legacy unassigned')",
    [legacyNull, organization]);
  assert.equal((await store.pinStudio(legacyNull, activeNode)).ok, false, "a pre-protocol unassigned row is still unknown");
  const { studioId } = await store.createStudio("Activity");
  assert.equal((await store.pinStudio(studioId, activeNode)).ok, true, "unassigned studio can still be placed");
  const initial = await store.readStudioActivity(studioId, activeNode);
  assert.equal(initial.state, "unknown");
  assert.equal(initial.assignmentRevision, "1");
  assert.equal((await store.pinStudio(studioId, candidateNode)).ok, false, "unknown established assignment cannot move");
  assert.equal((await store.pinStudio(studioId, activeNode)).ok, true, "same-node pin does not reassign");
  assert.deepEqual(await store.readStudioActivity(studioId, activeNode), initial);
  // Only test SQL can insert an idle observation. The node endpoint never releases a held grant.
  await observer.query(`UPDATE castlink_control.studio_activity
    SET state='idle',observed_at=clock_timestamp()-interval '1 hour' WHERE studio_id=$1`, [studioId]);
  assert.equal((await store.pinStudio(studioId, candidateNode)).ok, false, "stale idle observation cannot move a studio");
  assert.equal((await store.readStudioActivity(studioId, activeNode)).observation, "stale");

  const grants = await Promise.allSettled([store.reserveStudioGrant(studioId, activeNode, initial),
    store.reserveStudioGrant(studioId, activeNode, initial)]);
  const hold = grants.find(result => result.status === "fulfilled").value;
  assert.equal(grants.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(grants.find(result => result.status === "rejected").reason.status, 409);
  assert.equal(hold.state, "starting");
  assert.equal(hold.grantGeneration, "1");
  assert.deepEqual(await store.listHeldStudioActivity(activeNode), [hold]);
  assert.deepEqual(await store.listHeldStudioActivity(candidateNode), []);
  assert.equal((await store.assignStudioAuto(studioId, { preferredRegion: candidateNode })).ok, false);
  await assert.rejects(store.observeStudioActivity(studioId, activeNode, { ...hold, state: "idle" }), { status: 409 });
  const live = await store.observeStudioActivity(studioId, activeNode, { ...hold, state: "live" });
  await assert.rejects(store.observeStudioActivity(studioId, activeNode, { ...hold, state: "stopping" }), { status: 409 });
  assert.equal((await store.observeStudioActivity(studioId, activeNode, { ...live, state: "stopping" })).state, "stopping");
  assert.equal((await store.pinStudio(studioId, candidateNode)).ok, false);

  await assert.rejects(store.transferStudioAssignment(studioId, activeNode, candidateNode, undefined, "0"), { status: 409 });
  const transfer = await store.transferStudioAssignment(studioId, activeNode, candidateNode, undefined, hold.assignmentRevision);
  assert.equal(transfer.ok, true);
  await assert.rejects(store.reserveStudioGrant(studioId, activeNode, hold), { status: 403 });
  const next = await store.readStudioActivity(studioId, candidateNode);
  assert.equal(next.assignmentRevision, "2");
  assert.equal(next.grantGeneration, "0");
  assert.equal(next.state, "unknown");
}

async function exerciseAssignmentABA() {
  const { studioId } = await store.createStudio("Assignment ABA", organization);
  assert.equal((await store.pinStudio(studioId, activeNode, organization)).ok, true);
  await observer.query("UPDATE castlink_control.studio_activity SET state='idle',observed_at=clock_timestamp() WHERE studio_id=$1", [studioId]);
  const writer = await observer.connect();
  let pending;
  try {
    const { rows: [connection] } = await writer.query("SELECT pg_backend_pid() AS pid");
    await writer.query("BEGIN");
    await writer.query("LOCK TABLE castlink_control.nodes IN ACCESS EXCLUSIVE MODE");
    pending = store.pinStudio(studioId, candidateNode, organization).catch(error => ({ error }));
    await waitForSelection(connection.pid);
    await writer.query("UPDATE castlink_control.studios SET assigned_node_id=$2 WHERE studio_id=$1", [studioId, candidateNode]);
    await writer.query("UPDATE castlink_control.studios SET assigned_node_id=$2 WHERE studio_id=$1", [studioId, activeNode]);
    await writer.query(`UPDATE castlink_control.studio_activity SET assignment_revision=assignment_revision+2,
      activity_revision=activity_revision+2,observed_at=clock_timestamp() WHERE studio_id=$1`, [studioId]);
    await writer.query("COMMIT");
    const result = await pending;
    if (result.error) throw result.error;
    assert.equal(result.ok, false, "matching node IDs do not make an ABA plan current");
    const { rows: [row] } = await observer.query("SELECT assigned_node_id FROM castlink_control.studios WHERE studio_id=$1", [studioId]);
    assert.equal(row.assigned_node_id, activeNode);
  } finally {
    await writer.query("ROLLBACK").catch(() => undefined);
    writer.release();
    await pending;
  }
}

async function exercise(mode) {
  const { studioId } = await store.createStudio(`Race ${mode}`, organization);
  const writer = await observer.connect();
  let pending;
  try {
    const { rows: [connection] } = await writer.query("SELECT pg_backend_pid() AS pid");
    await writer.query("BEGIN");
    await writer.query("LOCK TABLE castlink_control.nodes IN ACCESS EXCLUSIVE MODE");
    pending = (mode === "auto"
      ? store.assignStudioAuto(studioId, { preferredRegion: candidateNode }, organization)
      : store.pinStudio(studioId, candidateNode, organization)).catch(error => ({ error }));
    await waitForSelection(connection.pid);
    await writer.query(
      "UPDATE castlink_control.studios SET assigned_node_id=$2,broadcast_state='live' WHERE studio_id=$1",
      [studioId, activeNode],
    );
    await writer.query("COMMIT");
    const result = await pending;
    if (result.error) throw result.error;
    const { rows: [stored] } = await observer.query(
      "SELECT assigned_node_id,broadcast_state FROM castlink_control.studios WHERE studio_id=$1", [studioId],
    );
    return { mode, moved: result.ok, assigned: stored.assigned_node_id, state: stored.broadcast_state };
  } finally {
    await writer.query("ROLLBACK").catch(() => undefined);
    writer.release();
    await pending;
  }
}

(async () => {
  const migrations = path.join(product, "infrastructure/control-plane");
  for (const file of readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()) {
    await observer.query(readFileSync(path.join(migrations, file), "utf8"));
  }
  await observer.query("INSERT INTO castlink_control.organizations(organization_id,name) VALUES($1,'CL-02 fixture')", [organization]);
  await observer.query(
    `INSERT INTO castlink_control.nodes(node_id,name,region,node_type,endpoint,health,last_seen_at)
     VALUES ($1,'Active',$1,'edge','https://active.test.invalid','healthy',now()),
            ($2,'Candidate',$2,'edge','https://candidate.test.invalid','healthy',now()),
            ($3,'Third',$3,'edge','https://third.test.invalid','healthy',now())`, [activeNode, candidateNode, thirdNode],
  );
  const actual = [await exercise("auto"), await exercise("pin")];
  assert.deepEqual(actual, ["auto", "pin"].map(mode => ({ mode, moved: false, assigned: activeNode, state: "live" })),
    "a live writer that wins between scheduling and persistence owns the assignment");
  await exerciseActivity();
  await exerciseAssignmentABA();
  for (const mode of ["auto", "pin"]) {
    await exerciseReserveOrder(mode, "reserve");
    await exerciseReserveOrder(mode, mode);
    await exerciseTargetChange(mode, "capacity", "UPDATE castlink_control.nodes SET active_studios=max_active_studios WHERE node_id=$1");
    await exerciseTargetChange(mode, "health", "UPDATE castlink_control.nodes SET health='offline' WHERE node_id=$1");
  }
  await exercisePlacementOrder("auto", "pin");
  await exercisePlacementOrder("pin", "auto");
  await exercisePlacementOrder("auto", "transfer");
  await exercisePlacementOrder("transfer", "auto");
  const newer = await exerciseHeartbeat(`UPDATE castlink_control.nodes
    SET last_seen_at=to_timestamp($2::double precision/1000.0)+interval '1 second',active_studios=2 WHERE node_id=$1`);
  assert.equal(newer.active_studios, 2);
  const disabled = await exerciseHeartbeat(`UPDATE castlink_control.nodes
    SET state='force_offline',health='offline' WHERE node_id=$1 AND $2::bigint>0`);
  assert.equal(disabled.state, "force_offline");
  assert.equal(disabled.health, "offline");
  const { rows: [{ server_version: postgres }] } = await observer.query("SHOW server_version");
  console.log(JSON.stringify({ productRevision, postgres, result: "pass", orders,
    additional: ["stale auto and pin", "assignment ABA", "CAS replay", "signed Idle rejection", "stale observation", "stale heartbeat", "Force Offline heartbeat"] }));
  console.log("PASS: PostgreSQL placement, grant and transfer fences and independent stale/Force Offline heartbeat races");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await observer.query("DELETE FROM castlink_control.organizations WHERE organization_id=$1", [organization]).catch(() => undefined);
  await observer.query("DELETE FROM castlink_control.nodes WHERE node_id IN ($1,$2,$3)", [activeNode, candidateNode, thirdNode]).catch(() => undefined);
  await store.closeControlPlanePool();
  await observer.end();
});
