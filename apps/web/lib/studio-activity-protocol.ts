export const STUDIO_ACTIVITY_PROTOCOL = "castlink-studio-activity-v1";
export type StudioActivity = {
  studioId: string;
  nodeId: string;
  assignmentRevision: string;
  activityRevision: string;
  grantGeneration: string;
  state: "unknown" | "idle" | "starting" | "live" | "stopping";
};

export function activityRevision(value: unknown): value is string {
  return typeof value === "string" && /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= BigInt("9223372036854775807");
}

export function activitySnapshot(value: unknown, studioId: string, nodeId: string): value is StudioActivity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return v.studioId === studioId && v.nodeId === nodeId && activityRevision(v.assignmentRevision) &&
    activityRevision(v.activityRevision) && activityRevision(v.grantGeneration) &&
    ["unknown", "idle", "starting", "live", "stopping"].includes(String(v.state));
}
