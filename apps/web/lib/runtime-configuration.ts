import { storageBackend } from "../../../scripts/storage-backend.mjs";
import { remoteControlPlaneConfig } from "./control-plane-client";
import { controlPlaneDatabaseUrl } from "./control-plane-store";
import { deploymentModel } from "./deployment-model";
import { ownNodeId } from "./node-request";
import { validateFeatureBackendChange } from "./server-feature-store";

export async function validateRuntimeConfiguration() {
  deploymentModel();
  if (storageBackend() === "postgres" && !process.env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL is required when CASTLINK_STORAGE_BACKEND=postgres");
  }

  const remote = remoteControlPlaneConfig();
  const admission = process.env.CASTLINK_ENFORCE_NODE_ADMISSION;
  if (admission && admission !== "0" && admission !== "1") {
    throw new Error("CASTLINK_ENFORCE_NODE_ADMISSION must be 0 or 1");
  }
  if (admission === "1" && !remote) {
    if (!ownNodeId()) throw new Error("Local admission requires a node identity");
    if (!controlPlaneDatabaseUrl()) throw new Error("Local admission requires a control plane database");
  }

  await validateFeatureBackendChange();
}
