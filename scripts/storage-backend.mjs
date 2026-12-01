// Preserve the room store's defaults, including its rejection of whitespace-only values.
export function storageBackend(value = process.env.CASTLINK_STORAGE_BACKEND) {
  const backend = (value || "json").trim().toLowerCase();
  if (backend === "json" || backend === "postgres") return backend;
  throw new Error("Unsupported CASTLINK_STORAGE_BACKEND (expected json or postgres)");
}
