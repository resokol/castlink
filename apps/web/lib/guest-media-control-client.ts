import { sessionHttpBearer } from "./session-http-bearer";
import { RoomEvent, type Room } from "livekit-client";
import { GUEST_MEDIA_SETTINGS_TOPIC, parseGuestMediaSettingsCommand, type GuestMediaSettingsCommand, type GuestMediaSettingsPatch, type GuestMediaSettingsState } from "./guest-media-control";

export function watchGuestMediaSettings(room: Room, options: { studioId: string; roomName: string; identity: string; token: string; state: () => GuestMediaSettingsState; apply: (patch: GuestMediaSettingsPatch) => Promise<void>; onError: (message: string) => void }) {
  let stopped = false, applying = false;
  const seen = new Map<string, number>();
  const expireSeen = () => { for (const [id, expiresAt] of seen) if (expiresAt <= Date.now()) seen.delete(id); };
  const lifecycle = new AbortController();
  const report = async (body: Record<string, unknown>) => {
    if (stopped) return;
    const request = new AbortController(), cancel = () => request.abort();
    lifecycle.signal.addEventListener("abort", cancel, { once: true });
    const deadline = setTimeout(cancel, 5000);
    try {
      const response = await fetch("/api/guest-media-control", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${sessionHttpBearer(options.token)}` }, signal: request.signal, body: JSON.stringify({ action: "report", studioId: options.studioId, room: options.roomName, identity: options.identity, ...body }) });
      if (!response.ok) throw Object.assign(new Error("Не удалось подтвердить студии настройки гостя"), { status: response.status });
      return typeof response.json === "function" ? await response.json().catch(() => undefined) : undefined;
    } finally { clearTimeout(deadline); lifecycle.signal.removeEventListener("abort", cancel); }
  };
  const pause = (ms: number) => new Promise<void>(resolve => {
    const finish = () => { clearTimeout(timer); lifecycle.signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, ms);
    lifecycle.signal.addEventListener("abort", finish, { once: true });
    if (stopped) finish();
  });
  const acknowledge = async (command: GuestMediaSettingsCommand, error?: string) => {
    const participantSid = error && room.state !== "connected" ? command.participantSid : room.localParticipant.sid || command.participantSid;
    const body = { commandId: command.id, participantSid, state: options.state(), ...(error ? { error } : {}) };
    let lastError: unknown;
    for (let attempt = 0; attempt < 5 && !stopped && Date.now() < command.expiresAt; attempt++) {
      if (!command.patch.connectionRoute && room.localParticipant.sid !== command.participantSid) return;
      try { await report(body); return; }
      catch (cause) {
        lastError = cause;
        const status = (cause as { status?: number })?.status;
        if (status && [400, 403, 404, 409].includes(status)) break;
      }
      if (attempt < 4) await pause(Math.min(1000 * 2 ** attempt, 4000, Math.max(0, command.expiresAt - Date.now())));
    }
    if (!stopped) options.onError(lastError instanceof Error ? lastError.message : "Истекло время подтверждения настроек");
  };
  const onData = (payload: Uint8Array, sender?: unknown, _kind?: unknown, topic?: string) => {
    const command = parseGuestMediaSettingsCommand(payload, sender, topic, room.localParticipant.sid);
    expireSeen();
    if (stopped || !command || seen.has(command.id)) return;
    if (seen.size >= 256) return;
    seen.set(command.id, command.expiresAt);
    if (command.patch.videoCodec) {
      // Receipt telemetry must not prevent the actual media command.
      void Promise.resolve().then(() => report({ commandId: command.id, phase: "received", participantSid: command.participantSid, state: options.state() })).catch(() => undefined);
    }
    void (async () => {
      let error: string | undefined;
      let ownsApply = false;
      try {
        if (applying) throw new Error("Предыдущая команда ещё выполняется");
        applying = ownsApply = true;
        await options.apply(command.patch);
      } catch (cause) { error = cause instanceof Error ? cause.message : "Не удалось изменить настройки"; if (!stopped) options.onError(error); }
      finally { if (ownsApply) applying = false; }
      await acknowledge(command, error);
    })().catch(cause => { if (!stopped) options.onError(cause instanceof Error ? cause.message : "Не удалось ответить студии"); });
  };
  room.on(RoomEvent.DataReceived, onData);
  let reporting = false;
  const publishState = () => { expireSeen(); if (stopped || reporting || applying || room.state !== "connected") return; reporting = true; void Promise.resolve().then(() => report({ participantSid: room.localParticipant.sid, state: options.state() })).then(data => {
    if (!stopped && data?.command) onData(new TextEncoder().encode(JSON.stringify(data.command)), undefined, undefined, GUEST_MEDIA_SETTINGS_TOPIC);
  }).catch(cause => { if (!stopped) options.onError(cause instanceof Error ? cause.message : "Не удалось ответить студии"); }).finally(() => { reporting = false; }); };
  const timer = setInterval(publishState, 15_000);
  return { report: publishState, stop: () => { stopped = true; lifecycle.abort(); clearInterval(timer); room.off(RoomEvent.DataReceived, onData); } };
}
