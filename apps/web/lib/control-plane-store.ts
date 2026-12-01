import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { nodeScore, selectNode, type NodeCapacity, type PlacementResult, type StudioPlacementRequest } from "./node-scheduler";
import type { NodeHeartbeat } from "./node-heartbeat";
import type { StudioActivity } from "./studio-activity-protocol";

type StudioRow = {
  studio_id: string;
  organization_id: string;
  name: string;
  assignment_mode: "auto" | "pinned";
  assigned_node_id: string | null;
  broadcast_state: "idle" | "starting" | "live" | "stopping";
};

type ControlRoomRow = {
  room_id: string;
  studio_id: string;
  organization_id: string;
  name: string;
  updated_at: Date | string;
};

type NodeRow = {
  operational_revision?: string;
  applied_revision?: string | null;
  applied_at?: Date | string | null;
  node_id: string;
  name: string;
  region: string;
  endpoint: string | null;
  state: "active" | "draining" | "disabled" | "force_offline";
  health: "healthy" | "degraded" | "offline" | "unknown";
  last_seen_at: Date | string | null;
  max_active_studios: number;
  max_participants: number;
  max_video_tracks: number;
  active_studios: number;
  active_participants: number;
  active_video_tracks: number;
  cpu_load: number | null;
  memory_load: number | null;
  network_out_mbps: number | null;
};

let pool: Pool | undefined;

export function controlPlaneDatabaseUrl() {
  return process.env.CASTLINK_CONTROL_PLANE_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
}

export function controlPlanePool() {
  if (pool) return pool;
  const connectionString = controlPlaneDatabaseUrl();
  if (!connectionString) throw new Error("Control plane database is not configured");
  pool = new Pool({
    connectionString,
    max: Number(process.env.CASTLINK_CONTROL_DB_POOL_MAX || 5),
    connectionTimeoutMillis: Number(process.env.CASTLINK_DB_CONNECT_TIMEOUT_MS || 3000),
    idleTimeoutMillis: Number(process.env.CASTLINK_DB_IDLE_TIMEOUT_MS || 30000),
    statement_timeout: Number(process.env.CASTLINK_DB_STATEMENT_TIMEOUT_MS || 5000),
    application_name: "castlink-control-plane",
  });
  return pool;
}

export function defaultOrganizationId() {
  const value = process.env.CASTLINK_DEFAULT_ORGANIZATION_ID?.trim() || "org-default";
  if (!/^[A-Za-z0-9._:-]{6,128}$/.test(value)) throw new Error("Invalid default organization ID");
  return value;
}

function nodeCapacity(row: NodeRow): NodeCapacity {
  return {
    nodeId: row.node_id,
    name: row.name,
    region: row.region,
    endpoint: row.endpoint || undefined,
    state: row.state,
    health: row.health,
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).getTime() : 0,
    maxActiveStudios: row.max_active_studios,
    maxParticipants: row.max_participants,
    maxVideoTracks: row.max_video_tracks,
    activeStudios: row.active_studios,
    activeParticipants: row.active_participants,
    activeVideoTracks: row.active_video_tracks,
    cpuLoad: row.cpu_load,
    memoryLoad: row.memory_load,
    networkOutMbps: row.network_out_mbps,
  };
}

export async function listControlNodes() {
  const result = await controlPlanePool().query<NodeRow>(
    `SELECT node_id,name,region,endpoint,state,health,last_seen_at,
            max_active_studios,max_participants,max_video_tracks,
            active_studios,active_participants,active_video_tracks,
            cpu_load,memory_load,network_out_mbps,operational_revision,applied_revision,applied_at
       FROM castlink_control.nodes
      ORDER BY name,node_id`,
  );
  return result.rows.map(row => ({ ...nodeCapacity(row), operationalRevision:Number(row.operational_revision || 0), appliedRevision:row.applied_revision == null ? null : Number(row.applied_revision), appliedAt:row.applied_at ? new Date(row.applied_at).getTime() : null }));
}

export type NodeOperationalState = "active" | "draining" | "disabled" | "force_offline";

export async function setNodeOperationalState(nodeId: string, state: NodeOperationalState) {
  const current = await controlPlanePool().query<NodeRow>(
    `SELECT node_id,name,region,endpoint,state,health,last_seen_at,
            max_active_studios,max_participants,max_video_tracks,
            active_studios,active_participants,active_video_tracks,
            cpu_load,memory_load,network_out_mbps,operational_revision,applied_revision,applied_at
       FROM castlink_control.nodes
      WHERE node_id=$1`,
    [nodeId],
  );
  if (!current.rowCount) return { ok: false as const, reason: "node_not_found" as const };
  const node = current.rows[0];
  if (state === "disabled" && (node.active_studios > 0 || node.active_participants > 0 || node.active_video_tracks > 0)) {
    return {
      ok: false as const,
      reason: "node_not_drained" as const,
      activeStudios: node.active_studios,
      activeParticipants: node.active_participants,
      activeVideoTracks: node.active_video_tracks,
    };
  }
  const updated = await controlPlanePool().query<NodeRow>(
    `UPDATE castlink_control.nodes
        SET state=$2,operational_revision=operational_revision+1,
            health=CASE WHEN $2='force_offline' THEN 'offline' ELSE health END,
            updated_at=now()
      WHERE node_id=$1
      RETURNING node_id,name,region,endpoint,state,health,last_seen_at,
                max_active_studios,max_participants,max_video_tracks,
                active_studios,active_participants,active_video_tracks,
                cpu_load,memory_load,network_out_mbps,operational_revision,applied_revision,applied_at`,
    [nodeId, state],
  );
  return { ok: true as const, node: { ...nodeCapacity(updated.rows[0]), operationalRevision:Number(updated.rows[0].operational_revision || 0) } };
}

export async function listStudios(organizationId = defaultOrganizationId()) {
  const result = await controlPlanePool().query<StudioRow>(
    `SELECT studio_id,organization_id,name,assignment_mode,assigned_node_id,broadcast_state
       FROM castlink_control.studios
      WHERE organization_id=$1
      ORDER BY created_at,studio_id`,
    [organizationId],
  );
  return result.rows.map(row => ({
    studioId: row.studio_id,
    organizationId: row.organization_id,
    name: row.name,
    assignmentMode: row.assignment_mode,
    assignedNodeId: row.assigned_node_id,
    broadcastState: row.broadcast_state,
  }));
}

export async function listAllStudios() {
  const result = await controlPlanePool().query<StudioRow>(
    `SELECT studio_id,organization_id,name,assignment_mode,assigned_node_id,broadcast_state
       FROM castlink_control.studios
      ORDER BY organization_id,created_at,studio_id`,
  );
  return result.rows.map(row => ({
    studioId: row.studio_id,
    organizationId: row.organization_id,
    name: row.name,
    assignmentMode: row.assignment_mode,
    assignedNodeId: row.assigned_node_id,
    broadcastState: row.broadcast_state,
  }));
}

export async function listControlRooms() {
  const result = await controlPlanePool().query<ControlRoomRow>(
    `SELECT r.room_id,r.studio_id,s.organization_id,r.name,r.updated_at
       FROM castlink_control.rooms r
       JOIN castlink_control.studios s ON s.studio_id=r.studio_id
      ORDER BY s.organization_id,r.studio_id,r.name`,
  );
  return result.rows.map(row => ({
    roomId: row.room_id,
    studioId: row.studio_id,
    organizationId: row.organization_id,
    name: row.name,
    updatedAt: new Date(row.updated_at).getTime(),
  }));
}

export async function createStudio(name: string, organizationId = defaultOrganizationId()) {
  const clean = name.trim();
  if (!clean || clean.length > 120) throw new Error("Invalid studio name");
  const studioId = `studio-${randomUUID().replaceAll("-", "")}`;
  await studioTransaction(async client => {
    const cluster = await activitySchema(client);
    if (!cluster && clusterActivityRequired()) throw new StudioActivityError("Cluster studio activity schema is unavailable", 503);
    const result = await client.query(
      `INSERT INTO castlink_control.studios(studio_id,organization_id,name,owner_access_version)
       SELECT $1,$2,$3,$4
        WHERE EXISTS (SELECT 1 FROM castlink_control.organizations WHERE organization_id=$2)`,
      [studioId, organizationId, clean, randomUUID()],
    );
    if (!result.rowCount) throw new Error("Organization is not initialized");
    if (cluster) await client.query(
      "INSERT INTO castlink_control.studio_activity(studio_id,state,observed_at) VALUES ($1,'idle',clock_timestamp())", [studioId],
    );
  });
  return {
    studioId,
    organizationId,
    name: clean,
    assignmentMode: "auto" as const,
    assignedNodeId: null,
    broadcastState: "idle" as const,
  };
}

async function plannedStudio(studioId: string, organizationId: string, cluster: boolean) {
  const result = await controlPlanePool().query<StudioRow & { assignment_revision: string }>(
    cluster
      ? `SELECT s.studio_id,s.organization_id,s.name,s.assignment_mode,s.assigned_node_id,s.broadcast_state,
                coalesce(a.assignment_revision::text,'0') AS assignment_revision
           FROM castlink_control.studios s LEFT JOIN castlink_control.studio_activity a ON a.studio_id=s.studio_id
          WHERE s.studio_id=$1 AND s.organization_id=$2`
      : `SELECT studio_id,organization_id,name,assignment_mode,assigned_node_id,broadcast_state,'0' AS assignment_revision
           FROM castlink_control.studios WHERE studio_id=$1 AND organization_id=$2`,
    [studioId, organizationId],
  );
  if (!result.rowCount) throw new Error("Studio not found");
  return result.rows[0];
}

type ActivityState = StudioActivity["state"];
type ActivityRevision = Pick<StudioActivity, "assignmentRevision" | "activityRevision">;
type ActivityRow = {
  assignment_revision: string;
  activity_revision: string;
  grant_generation: string;
  state: ActivityState;
  observation_fresh: boolean | null;
};
type StudioActivitySnapshot = StudioActivity & { observation: "fresh" | "stale" | "unknown" };

class StudioActivityError extends Error {
  constructor(message: string, readonly status: 403 | 409 | 503) { super(message); }
}

const unknownActivity: ActivityRow = {
  assignment_revision: "0", activity_revision: "0", grant_generation: "0", state: "unknown", observation_fresh: null,
};

function clusterActivityRequired() {
  return process.env.CASTLINK_CLUSTER_ACTIVITY_ENFORCE === "1" || !!process.env.CASTLINK_NODE_SECRETS_JSON?.trim();
}

async function activitySchema(client: Pick<PoolClient, "query">) {
  const { rows } = await client.query<{ available: boolean }>(
    "SELECT to_regclass('castlink_control.studio_activity') IS NOT NULL AS available",
  );
  return rows[0].available;
}

async function activityRow(client: PoolClient, studioId: string): Promise<ActivityRow> {
  const { rows } = await client.query<ActivityRow>(
    `SELECT assignment_revision,activity_revision,grant_generation,state,
            observed_at > clock_timestamp() - interval '45 seconds' AS observation_fresh
       FROM castlink_control.studio_activity WHERE studio_id=$1`, [studioId],
  );
  return rows[0] ?? unknownActivity;
}

function activityResult(studioId: string, nodeId: string, row: ActivityRow): StudioActivitySnapshot {
  return { studioId, nodeId, assignmentRevision: row.assignment_revision, activityRevision: row.activity_revision,
    grantGeneration: row.grant_generation, state: row.state,
    observation: row.observation_fresh == null ? "unknown" : row.observation_fresh ? "fresh" : "stale" };
}

async function lockedStudio(client: PoolClient, studioId: string, organizationId: string) {
  const { rows } = await client.query<StudioRow>(
    `SELECT studio_id,organization_id,name,assignment_mode,assigned_node_id,broadcast_state
       FROM castlink_control.studios WHERE studio_id=$1 AND organization_id=$2 FOR UPDATE`,
    [studioId, organizationId],
  );
  return rows[0];
}

async function studioTransaction<T>(operation: (client: PoolClient) => Promise<T>) {
  const client = await controlPlanePool().connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function requireActivityScope(client: PoolClient, studioId: string, nodeId: string) {
  const studio = await lockedStudio(client, studioId, defaultOrganizationId());
  if (studio?.assigned_node_id !== nodeId) throw new StudioActivityError("Studio is not assigned to this node", 403);
  if (!await activitySchema(client)) throw new StudioActivityError("Cluster studio activity schema is unavailable", 503);
  return activityRow(client, studioId);
}

export function readStudioActivity(studioId: string, nodeId: string) {
  return studioTransaction(async client => activityResult(studioId, nodeId, await requireActivityScope(client, studioId, nodeId)));
}

export async function listHeldStudioActivity(nodeId: string): Promise<StudioActivitySnapshot[]> {
  const { rows } = await controlPlanePool().query<ActivityRow & { studio_id: string }>(
    `SELECT s.studio_id,a.assignment_revision,a.activity_revision,a.grant_generation,a.state,
            a.observed_at > clock_timestamp() - interval '45 seconds' AS observation_fresh
       FROM castlink_control.studios s JOIN castlink_control.studio_activity a ON a.studio_id=s.studio_id
      WHERE s.assigned_node_id=$1 AND s.organization_id=$2 AND a.grant_generation>0
      ORDER BY s.studio_id LIMIT 257`,
    [nodeId, defaultOrganizationId()],
  );
  if (rows.length > 256) throw new StudioActivityError("Studio activity inventory exceeds its supported bound", 503);
  return rows.map(row => activityResult(row.studio_id, nodeId, row));
}

export function reserveStudioGrant(studioId: string, nodeId: string, expected: ActivityRevision) {
  return studioTransaction(async client => {
    const current = await requireActivityScope(client, studioId, nodeId);
    if (current.assignment_revision !== expected.assignmentRevision || current.activity_revision !== expected.activityRevision) {
      throw new StudioActivityError("Studio activity revision is stale", 409);
    }
    const node = await client.query<{ state: NodeOperationalState }>(
      "SELECT state FROM castlink_control.nodes WHERE node_id=$1 FOR SHARE", [nodeId],
    );
    if (!node.rows[0] || !["active", "draining"].includes(node.rows[0].state)) {
      throw new StudioActivityError("Node is not accepting publishing grants", 403);
    }
    const { rows } = await client.query<ActivityRow>(
      `INSERT INTO castlink_control.studio_activity AS a(studio_id,activity_revision,grant_generation,state)
       VALUES ($1,1,1,'starting')
       ON CONFLICT(studio_id) DO UPDATE SET
         activity_revision=a.activity_revision+1,grant_generation=a.grant_generation+1,
         state=CASE WHEN a.state='live' THEN a.state ELSE 'starting' END,observed_at=NULL
       RETURNING assignment_revision,activity_revision,grant_generation,state`, [studioId],
    );
    await client.query(
      "UPDATE castlink_control.studios SET broadcast_state=$2,updated_at=now() WHERE studio_id=$1",
      [studioId, rows[0].state],
    );
    return activityResult(studioId, nodeId, rows[0]);
  });
}

export function observeStudioActivity(studioId: string, nodeId: string,
  expected: ActivityRevision & { grantGeneration: string; state: "live" | "stopping" }) {
  return studioTransaction(async client => {
    const current = await requireActivityScope(client, studioId, nodeId);
    if (current.assignment_revision !== expected.assignmentRevision || current.activity_revision !== expected.activityRevision ||
        current.grant_generation !== expected.grantGeneration || current.grant_generation === "0") {
      throw new StudioActivityError("Studio activity revision is stale", 409);
    }
    if (expected.state !== "live" && expected.state !== "stopping") throw new StudioActivityError("Invalid observation state", 409);
    const { rows } = await client.query<ActivityRow>(
      `UPDATE castlink_control.studio_activity
          SET activity_revision=activity_revision+1,state=$2,observed_at=clock_timestamp()
        WHERE studio_id=$1
        RETURNING assignment_revision,activity_revision,grant_generation,state,true AS observation_fresh`, [studioId, expected.state],
    );
    await client.query(
      "UPDATE castlink_control.studios SET broadcast_state=$2,updated_at=now() WHERE studio_id=$1",
      [studioId, expected.state],
    );
    return activityResult(studioId, nodeId, rows[0]);
  });
}

async function advanceAssignment(client: PoolClient, studioId: string) {
  await client.query(
    `INSERT INTO castlink_control.studio_activity AS a(studio_id,assignment_revision,activity_revision)
     VALUES ($1,1,1)
     ON CONFLICT(studio_id) DO UPDATE SET assignment_revision=a.assignment_revision+1,
       activity_revision=a.activity_revision+1,grant_generation=0,state='unknown',observed_at=NULL`, [studioId],
  );
}

const placementLocked = { ok: false, reason: "active_broadcast_locked" } as const;

async function scheduleStudio(
  request: StudioPlacementRequest,
  organizationId: string,
  mode: "auto" | "pinned",
): Promise<PlacementResult> {
  const plannedCluster = await activitySchema(controlPlanePool());
  const scheduled = await plannedStudio(request.studioId, organizationId, plannedCluster);
  if (scheduled.broadcast_state !== "idle" && scheduled.assigned_node_id !== request.pinnedNodeId) return placementLocked;

  const nodes = await listControlNodes();
  const proposed = selectNode(nodes, request);
  return studioTransaction(async client => {
    const studio = await lockedStudio(client, request.studioId, organizationId);
    if (!studio) throw new Error("Studio not found");
    const currentNode = studio.assigned_node_id;
    const changedSincePlanning = currentNode !== scheduled.assigned_node_id;
    if (changedSincePlanning && currentNode !== request.pinnedNodeId) return placementLocked;

    // A same-node mode change cannot reassign the studio or retire any existing grants.
    const destination = request.pinnedNodeId || (proposed.ok ? proposed.node.nodeId : null);
    const sameNode = !!currentNode && currentNode === destination;
    if (sameNode) {
      const node = nodes.find(candidate => candidate.nodeId === currentNode);
      if (node) {
        if (studio.assignment_mode !== mode) {
          await client.query("UPDATE castlink_control.studios SET assignment_mode=$2,updated_at=now() WHERE studio_id=$1",
            [request.studioId, mode]);
        }
        return { ok: true as const, node, reason: mode, score: nodeScore(node, request) };
      }
    }

    if (studio.broadcast_state !== "idle") return placementLocked;
    const cluster = await activitySchema(client);
    if (cluster !== plannedCluster || !cluster && clusterActivityRequired()) return placementLocked;
    if (cluster) {
      const activity = await activityRow(client, request.studioId);
      if (activity.assignment_revision !== scheduled.assignment_revision || activity.state !== "idle" ||
          activity.grant_generation !== "0" || (currentNode ? !activity.observation_fresh : activity.assignment_revision !== "0")) {
        return placementLocked;
      }
    }
    if (!proposed.ok) return proposed;

    const verified = await client.query<NodeRow>(
      `SELECT node_id,name,region,endpoint,state,health,last_seen_at,max_active_studios,max_participants,max_video_tracks,
              active_studios,active_participants,active_video_tracks,cpu_load,memory_load,network_out_mbps
         FROM castlink_control.nodes WHERE node_id=$1 FOR SHARE`, [proposed.node.nodeId],
    );
    const placement = selectNode(verified.rows.map(nodeCapacity), request);
    if (!placement.ok) return placement;
    await client.query(
      `UPDATE castlink_control.studios SET assignment_mode=$2,assigned_node_id=$3,updated_at=now() WHERE studio_id=$1`,
      [request.studioId, mode, placement.node.nodeId],
    );
    if (cluster) await advanceAssignment(client, request.studioId);
    return placement;
  });
}

export function assignStudioAuto(
  studioId: string,
  options: { preferredRegion?: string; expectedParticipants?: number; expectedVideoTracks?: number } = {},
  organizationId = defaultOrganizationId(),
) {
  return scheduleStudio({ ...options, studioId }, organizationId, "auto");
}

export function pinStudio(
  studioId: string,
  nodeId: string,
  organizationId = defaultOrganizationId(),
) {
  return scheduleStudio({ studioId, pinnedNodeId: nodeId, expectedParticipants: 0, expectedVideoTracks: 0 }, organizationId, "pinned");
}

export async function closeControlPlanePool() {
  if (!pool) return;
  const current = pool;
  pool = undefined;
  await current.end();
}


export async function resolveStudioRoute(studioId: string, organizationId = defaultOrganizationId()) {
  const result = await controlPlanePool().query<{
    studio_id: string;
    organization_id: string;
    assigned_node_id: string | null;
    broadcast_state: "idle" | "starting" | "live" | "stopping";
    node_id: string | null;
    node_name: string | null;
    region: string | null;
    endpoint: string | null;
    state: "active" | "draining" | "disabled" | "force_offline" | null;
    health: "healthy" | "degraded" | "offline" | "unknown" | null;
    last_seen_at: Date | string | null;
  }>(
    `SELECT s.studio_id,s.organization_id,s.assigned_node_id,s.broadcast_state,
            n.node_id,n.name AS node_name,n.region,n.endpoint,n.state,n.health,n.last_seen_at
       FROM castlink_control.studios s
       LEFT JOIN castlink_control.nodes n ON n.node_id=s.assigned_node_id
      WHERE s.studio_id=$1 AND s.organization_id=$2`,
    [studioId, organizationId],
  );
  if (!result.rowCount) throw new Error("Studio not found");
  const row = result.rows[0];
  if (!row.assigned_node_id || !row.node_id || !row.endpoint) {
    return { ok: false as const, reason: "unassigned" as const, studioId, broadcastState: row.broadcast_state };
  }
  const lastSeenAt = row.last_seen_at ? new Date(row.last_seen_at).getTime() : 0;
  const healthy = row.state === "active" && row.health === "healthy" && Date.now() - lastSeenAt <= 45_000;
  if (!healthy) {
    return {
      ok: false as const,
      reason: "assigned_node_unavailable" as const,
      studioId,
      nodeId: row.node_id,
      broadcastState: row.broadcast_state,
    };
  }
  let endpoint: string;
  try {
    const url = new URL(row.endpoint);
    if (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && ["http:", "https:"].includes(url.protocol))) {
      throw new Error("Node endpoint must use HTTPS");
    }
    endpoint = url.origin;
  } catch {
    throw new Error("Assigned node endpoint is invalid");
  }
  return {
    ok: true as const,
    studioId,
    nodeId: row.node_id,
    nodeName: row.node_name || row.node_id,
    region: row.region || "",
    endpoint,
    broadcastState: row.broadcast_state,
  };
}


export async function transferStudioAssignment(
  studioId: string,
  sourceNodeId: string,
  targetNodeId: string,
  organizationId = defaultOrganizationId(),
  expectedAssignmentRevision?: string,
) {
  const client = await controlPlanePool().connect();
  try {
    await client.query("BEGIN");
    const studioResult = await client.query<{
      assigned_node_id: string | null;
      broadcast_state: "idle" | "starting" | "live" | "stopping";
    }>(
      `SELECT assigned_node_id,broadcast_state
         FROM castlink_control.studios
        WHERE studio_id=$1 AND organization_id=$2
        FOR UPDATE`,
      [studioId, organizationId],
    );
    if (!studioResult.rowCount) throw new Error("Studio not found");
    const studio = studioResult.rows[0];
    if (studio.assigned_node_id !== sourceNodeId) throw new Error("Studio is not assigned to source node");
    if (sourceNodeId === targetNodeId) throw new Error("Target node must differ from source node");
    const cluster = await activitySchema(client);
    if (cluster) {
      const activity = await activityRow(client, studioId);
      if (activity.assignment_revision !== expectedAssignmentRevision) {
        throw new StudioActivityError("Studio assignment revision is stale", 409);
      }
    } else if (expectedAssignmentRevision !== undefined || clusterActivityRequired()) {
      throw new StudioActivityError("Cluster studio activity schema is unavailable", 503);
    }

    const targetResult = await client.query<NodeRow>(
      `SELECT node_id,name,region,endpoint,state,health,last_seen_at,
              max_active_studios,max_participants,max_video_tracks,
              active_studios,active_participants,active_video_tracks,
              cpu_load,memory_load,network_out_mbps
         FROM castlink_control.nodes
        WHERE node_id=$1
        FOR UPDATE`,
      [targetNodeId],
    );
    if (!targetResult.rowCount) throw new Error("Target node not found");
    const target = nodeCapacity(targetResult.rows[0]);
    const placement = selectNode([target], {
      studioId,
      pinnedNodeId: targetNodeId,
      activeBroadcast: true,
    });
    if (!placement.ok) throw new Error("Target node is unavailable");

    await client.query(
      `UPDATE castlink_control.studios
          SET assigned_node_id=$1,updated_at=now()
        WHERE studio_id=$2 AND organization_id=$3`,
      [targetNodeId, studioId, organizationId],
    );
    if (cluster) await advanceAssignment(client, studioId);
    await client.query("COMMIT");
    return {
      ok: true as const,
      studioId,
      sourceNodeId,
      targetNodeId,
      broadcastState: studio.broadcast_state,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function applyNodeHeartbeat(heartbeat: NodeHeartbeat) {
  const result = await controlPlanePool().query<{
    node_id: string;
    region: string;
    node_type: "cloud" | "self-hosted" | "edge";
    state: "active" | "draining" | "disabled" | "force_offline";
    last_seen_at: Date | string | null;
  }>(
    `SELECT node_id,region,node_type,state,last_seen_at
       FROM castlink_control.nodes
      WHERE node_id=$1`,
    [heartbeat.nodeId],
  );
  if (!result.rowCount) throw new Error("Unknown node");
  const node = result.rows[0];
  if (node.state === "disabled" || node.state === "force_offline") throw new Error("Node is disabled");
  if (node.region !== heartbeat.region) throw new Error("Node region mismatch");
  if (node.node_type !== heartbeat.nodeType) throw new Error("Node type mismatch");
  const previousSeen = node.last_seen_at ? new Date(node.last_seen_at).getTime() : 0;
  if (previousSeen && heartbeat.sentAt <= previousSeen) throw new Error("Heartbeat replay or stale timestamp");

  const updated = await controlPlanePool().query(
    `UPDATE castlink_control.nodes
        SET health='healthy',
            last_seen_at=to_timestamp($2::double precision / 1000.0),
            active_studios=$3,
            active_participants=$4,
            active_video_tracks=$5,
            cpu_load=$6,
            memory_load=$7,
            network_out_mbps=$8,
            updated_at=now()
      WHERE node_id=$1 AND state IN ('active','draining')
        AND region=$9 AND node_type=$10
        AND (last_seen_at IS NULL OR last_seen_at < to_timestamp($2::double precision / 1000.0))`,
    [
      heartbeat.nodeId,
      heartbeat.sentAt,
      heartbeat.activeStudios,
      heartbeat.activeParticipants,
      heartbeat.activeVideoTracks,
      heartbeat.cpuLoad ?? null,
      heartbeat.memoryLoad ?? null,
      heartbeat.networkOutMbps ?? null,
      heartbeat.region,
      heartbeat.nodeType,
    ],
  );
  if (!updated.rowCount) {
    const { rows: [current] } = await controlPlanePool().query<Pick<NodeRow, "state" | "region"> & { node_type: NodeHeartbeat["nodeType"] }>(
      "SELECT state,region,node_type FROM castlink_control.nodes WHERE node_id=$1", [heartbeat.nodeId],
    );
    if (!current) throw new Error("Unknown node");
    if (current.state === "disabled" || current.state === "force_offline") throw new Error("Node is disabled");
    if (current.region !== heartbeat.region) throw new Error("Node region mismatch");
    if (current.node_type !== heartbeat.nodeType) throw new Error("Node type mismatch");
    throw new Error("Heartbeat replay or stale timestamp");
  }

  return {
    nodeId: heartbeat.nodeId,
    lastSeenAt: heartbeat.sentAt,
    activeStudios: heartbeat.activeStudios,
    activeParticipants: heartbeat.activeParticipants,
    activeVideoTracks: heartbeat.activeVideoTracks,
  };
}


export async function studioOwnerAccessVersion(
  studioId: string,
  organizationId = defaultOrganizationId(),
) {
  const candidate = randomUUID();
  const result = await controlPlanePool().query<{ owner_access_version: string }>(
    `UPDATE castlink_control.studios
        SET owner_access_version=CASE
          WHEN owner_access_version='' THEN $3
          ELSE owner_access_version
        END,
        updated_at=now()
      WHERE studio_id=$1 AND organization_id=$2
      RETURNING owner_access_version`,
    [studioId, organizationId, candidate],
  );
  if (!result.rowCount) throw new Error("Studio not found");
  return result.rows[0].owner_access_version;
}

export async function rotateStudioOwnerAccessVersion(
  studioId: string,
  organizationId = defaultOrganizationId(),
) {
  const version = randomUUID();
  const result = await controlPlanePool().query(
    `UPDATE castlink_control.studios
        SET owner_access_version=$3,updated_at=now()
      WHERE studio_id=$1 AND organization_id=$2`,
    [studioId, organizationId, version],
  );
  if (!result.rowCount) throw new Error("Studio not found");
  return version;
}

export async function superAdminAccessVersion() {
  const current = await controlPlanePool().query<{ access_version: string }>(
    `SELECT access_version
       FROM castlink_control.platform_access
      WHERE access_key=$1`,
    ["super_admin_v2"],
  );
  if (!current.rowCount) throw new Error("Super Admin access state is not initialized");
  if (current.rows[0].access_version) return current.rows[0].access_version;
  const candidate = randomUUID();
  const initialized = await controlPlanePool().query<{ access_version: string }>(
    `UPDATE castlink_control.platform_access
        SET access_version=$2,updated_at=now()
      WHERE access_key=$1 AND access_version=''
      RETURNING access_version`,
    ["super_admin_v2", candidate],
  );
  return initialized.rows[0]?.access_version || (await controlPlanePool().query<{ access_version: string }>(
    `SELECT access_version FROM castlink_control.platform_access WHERE access_key=$1`,
    ["super_admin_v2"],
  )).rows[0]?.access_version || candidate;
}

export async function rotateSuperAdminAccessVersion() {
  const version = randomUUID();
  const result = await controlPlanePool().query(
    `UPDATE castlink_control.platform_access
        SET access_version=$2,updated_at=now()
      WHERE access_key=$1`,
    ["super_admin_v2", version],
  );
  if (!result.rowCount) throw new Error("Super Admin access state is not initialized");
  return version;
}
