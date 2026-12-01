export type TurnInspection = {
  configured: boolean;
  transport: "udp" | "tls443" | null;
  endpoint: { host: string; port: number } | null;
  measuredEndpoint: { host: string; port: number } | null;
  scope: "local" | "external" | null;
  method: "tls-handshake" | "stun-binding-udp" | null;
  source: "override" | "configured-endpoint" | "livekit-companion" | null;
  status: "not-configured" | "invalid-config" | "probe-unavailable" | "transport-ok" | "transport-failed";
  relaySession: "not-tested";
  check?: { ok: boolean; endpointReachable: boolean; latencyMs: number; error?: string };
};
export function inspectTurn(env?: NodeJS.ProcessEnv, requestedTimeout?: number): Promise<TurnInspection>;
