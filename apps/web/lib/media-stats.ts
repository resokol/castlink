// WebRTC getStats cannot be cancelled. A timed-out query may still retain its
// native peer and callbacks. Never issue another query for this track/method
// until the original settles, even after the caller's timeout.
type StatsMethod = "getRTCStatsReport" | "getSenderStats";
const pending = new WeakMap<object, Set<StatsMethod>>();

export async function readTrackStats(track: any, method: StatsMethod, timeoutMs = 1500): Promise<any> {
  let active = pending.get(track);
  if (!active) { active = new Set(); pending.set(track, active); }
  if (active.has(method)) throw new Error("Предыдущий запрос статистики WebRTC ещё выполняется");
  active.add(method);
  const release = () => { active.delete(method); if (!active.size) pending.delete(track); };
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Release on actual native completion, not on expiration of Promise.race.
  const query = Promise.resolve().then(() => track[method]()).then(
    value => { release(); return value; },
    error => { release(); throw error; },
  );
  try {
    return await Promise.race([
      query,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Превышено время ожидания статистики WebRTC")), timeoutMs); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}
