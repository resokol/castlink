"use client";

import { GuestAudioProfileSelector } from "./GuestAudioProfileSelector";
import { StudioGuestDeviceControls } from "./StudioGuestDeviceControls";
import { GuestCameraCaptureControls } from "./GuestCameraCaptureControls";
import { useI18n } from "@/components/I18nProvider";
import { translateWorkspaceMessage } from "@/lib/i18n/workspaces";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { GuestMediaSettingsCommand, GuestMediaSettingsPatch, GuestMediaSettingsState } from "@/lib/guest-media-control";
import type { GuestConnectionRoutes } from "@/lib/connection-route";
import type { StudioVideoCodec } from "@/lib/video-quality";

type View = { participantSid?: string; offline?: boolean; state?: GuestMediaSettingsState; command?: GuestMediaSettingsCommand; result?: { id: string; ok: boolean; error?: string }; connectionRoutes?: GuestConnectionRoutes };
export type GuestControlActivity = { pending: boolean; error?: string };
export function StudioGuestMediaControls({ studioId, roomName, identity, name, connected = true, allowDeviceControl = false, screenSharePublished = false, onActivity, render }: { studioId: string; roomName: string; identity: string; name: string; connected?: boolean; allowDeviceControl?: boolean; screenSharePublished?: boolean; onActivity?: (activity: GuestControlActivity) => void; render?: (controls: ReactNode, quickControls: ReactNode) => ReactNode }) {
  const { t } = useI18n();
  const [view, setView] = useState<View>();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [gainDraft, setGainDraft] = useState<Partial<Pick<GuestMediaSettingsState, "micGain" | "listenGain">>>({});
  const callback = useRef(onActivity); callback.current = onActivity;
  const latestView = useRef(view); latestView.current = view;
  useEffect(() => {
    let active = true;
    setGainDraft({});
    const refresh = async () => {
      try {
        const response = await fetch(`/api/guest-media-control?studioId=${encodeURIComponent(studioId)}&room=${encodeURIComponent(roomName)}&identity=${encodeURIComponent(identity)}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Не удалось получить настройки гостя");
        if (active) {
          const pending = !!data.command && data.command.expiresAt > Date.now();
          const error = data.result?.error || (data.command?.expiresAt < Date.now() ? data.command.patch?.videoCodec ? data.command.receivedAt ? "Гость получил команду, но не завершил смену кодека или не отправил результат." : "Гость не подтвердил получение команды смены кодека." : "Гость не подтвердил команду. Можно повторить." : undefined);
          setView(data); setError(error || ""); callback.current?.({ pending, ...(error ? { error } : {}) });
        }
      } catch (cause) { if (active) {
        const error = cause instanceof Error ? cause.message : "Не удалось получить настройки";
        setError(error);
        if (latestView.current?.command && latestView.current.command.expiresAt <= Date.now()) callback.current?.({ pending: false, error });
      } }
    };
    void refresh(); const timer = setInterval(() => { void refresh(); }, 2000);
    return () => { active = false; clearInterval(timer); };
  }, [studioId, roomName, identity]);
  const change = async (patch: GuestMediaSettingsPatch) => {
    if (!view?.participantSid || sending) return;
    setSending(true); setError(""); callback.current?.({ pending: true });
    try {
      const response = await fetch("/api/guest-media-control", { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(5000), body: JSON.stringify({ action: "command", studioId, room: roomName, identity, participantSid: view.participantSid, patch }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось отправить команду");
      setView(current => current ? { ...current, command: data.command, result: undefined } : current);
    } catch (cause) { const error = cause instanceof Error ? cause.message : "Не удалось отправить команду"; setError(error); callback.current?.({ pending: false, error }); }
    finally { setSending(false); }
  };
  const pending = sending || !!view?.command && view.command.expiresAt > Date.now();
  const disabled = pending || !view?.state || !connected || !!view?.offline;
  const codecCommand = view?.command?.patch.videoCodec ? view.command : undefined;
  const pendingLabel = !connected ? "Переподключение…" : !codecCommand ? "Ожидаем подтверждение гостя…" :
    codecCommand.receivedAt ? "Гость меняет кодек и проверяет исходящие кадры…" :
      Date.now() - codecCommand.issuedAt >= 12_000 ? "Нет подтверждения доставки. Повторяем через HTTPS…" : "Ожидаем получения команды гостем…";
  const gainControl = (key: "micGain" | "listenGain", label: string, max: number) => {
    const commit = (value: number) => { setGainDraft({}); void change({ [key]: value }); };
    return <label>{label} <input aria-label={label} type="range" min="0" max={max} step="1"
      value={gainDraft[key] ?? view?.state?.[key] ?? 100} disabled={disabled || view?.state?.[key] === undefined}
      onChange={event => setGainDraft(current => ({ ...current, [key]: Number(event.target.value) }))}
      onPointerUp={event => commit(Number(event.currentTarget.value))}
      onKeyUp={event => { if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) commit(Number(event.currentTarget.value)); }}
      onBlur={event => { if (gainDraft[key] !== undefined) commit(Number(event.currentTarget.value)); }}
    /><span>{gainDraft[key] ?? view?.state?.[key] ?? 100}%</span></label>;
  };
  const quickControls = (screenSharePublished || view?.state?.screenShareEnabled) && <button type="button" className="button-secondary" disabled={disabled} onClick={() => void change({ screenShareEnabled: false })}>{t("Остановить показ экрана гостя")}</button>;
  const controls = <div className="studio-guest-media-controls">
    <GuestCameraCaptureControls state={view?.state} disabled={disabled} name={name} onChange={patch => void change(patch)} />
    <fieldset className="guest-media-group"><legend>{t("Звук и передача")}</legend>
    {gainControl("micGain", t("Уровень микрофона гостя"), 200)}
    {gainControl("listenGain", t("Громкость звука у гостя"), 100)}
    <label>{t("Видеокодек гостя")} <select aria-label={t("Видеокодек {name}", { name })} value={view?.state?.videoCodec || "vp8"} disabled={disabled || !view?.state?.videoCodec} onChange={event => void change({ videoCodec: event.target.value as StudioVideoCodec })}>{(["vp9", "h264", "h265", "av1", ...(view?.state?.videoCodec === "vp8" ? ["vp8"] as const : [])] as const).map(codec => <option key={codec} value={codec} disabled={!view?.state?.supportedVideoCodecs?.includes(codec)}>{codec === "h265" ? view?.state?.supportedVideoCodecs?.includes(codec) ? "H.265 (HEVC)" : t("H.265 (HEVC) — недоступен") : codec.toUpperCase()}</option>)}</select></label>
    <GuestAudioProfileSelector value={view?.state?.audioProfile} disabled={disabled} busy={pending && !!view?.command?.patch.audioProfile} onChange={audioProfile => void change({ audioProfile })} />
    <label>{t("Маршрут гостя")} <select aria-label={t("Маршрут подключения {name}", { name: name })} value={view?.state?.connectionRoute || "auto"} disabled={disabled} onChange={event => void change({ connectionRoute: event.target.value as "auto" | "normal" | "relay" })}><option value="auto">{t("Автоматически")}</option><option value="normal">{t("Обычный")}</option><option value="relay" disabled={!view?.connectionRoutes?.relay.configured}>{t("Запасной TURN")}</option></select></label>
    <small role="status">{pending ? t(pendingLabel) : !connected || view?.offline ? t("Гость отключён. Показаны последние подтверждённые настройки.") : view?.state ? t("Настройки подтверждены гостем.") : t("Ожидаем состояние гостя…")}</small>
    {view?.state?.noiseSuppressionState === "pending" && <small role="status">{t("Обработка применится при включении микрофона.")}</small>}
    {view?.state && !["on", "off", "pending"].includes(view.state.noiseSuppressionState || "") && <small role="status">{t("Браузер гостя не подтвердил состояние шумоподавления.")}</small>}
    {view?.state?.videoCodec && (view.state.videoEnabled === false || view.state.actualVideoCodec !== view.state.videoCodec) && <small role="status">{view.state.videoEnabled === false ? t("Кодек применится при включении камеры.") : t("Кодек камеры не подтверждён.")}</small>}
    </fieldset>
    {allowDeviceControl && <fieldset className="guest-media-group"><legend>{t("Устройства гостя")}</legend><StudioGuestDeviceControls studioId={studioId} roomName={roomName} identity={identity} name={name} connected={connected} /></fieldset>}
    <details className="guest-media-help"><summary>{t("Настройки")}</summary>
    {view?.state && <small>{view.state.noiseSuppressionState === "on" ? t("Шумоподавление включено на микрофоне гостя.") : view.state.noiseSuppressionState === "off" ? t("Шумоподавление выключено.") : view.state.noiseSuppressionState === "pending" ? t("Обработка применится при включении микрофона.") : t("Браузер гостя не подтвердил состояние шумоподавления.")}</small>}
    {view?.state?.videoCodec && <small>{view.state.videoEnabled === false ? t("Кодек применится при включении камеры.") : view.state.actualVideoCodec === view.state.videoCodec ? t("Кодек камеры подтверждён: {codec}.", { codec: view.state.actualVideoCodec.toUpperCase() }) : t("Кодек камеры не подтверждён.")}</small>}
    <small>{t("Смена кодека кратко прерывает только видео гостя. AV1 требует поддержки браузера получателя и выхода OBS/vMix; аппаратное ускорение не гарантировано.")}</small>
    {view?.connectionRoutes?.relay.configured && <small>{view.connectionRoutes.relay.transport === "tls443" ? t("TURN через TLS:443.") : t("TURN через UDP; сеть должна пропускать UDP.")} {t("Смена маршрута переподключает гостя.")}</small>}
    </details>
    {error && <small role="alert">{translateWorkspaceMessage(t, error)}</small>}
  </div>;
  return render ? render(controls, quickControls) : <>{quickControls}{controls}</>;
}
