"use client";
import { formatBitrate } from "@/lib/bitrate-format";
import { DirectNdiButton } from "./DirectNdiButton";

import { useI18n } from "@/components/I18nProvider";
import { translateWorkspaceMessage } from "@/lib/i18n/workspaces";
import { ParticipantRenameButton } from "./ParticipantRenameButton";
import { MonitoringControls } from "@/components/MonitoringControls";
import { videoBitrateOptions } from "@/lib/video-quality";
import type { MonitorPreference } from "@/lib/personal-monitoring";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { StudioConsoleIcon } from "./StudioConsoleIcon";
import styles from "./GuestVideoCard.module.css";
import { positionStudioConsolePopover } from "./studio-console-popover-position";
import { formatPacketLoss } from "@/lib/guest-network-stats";
import type { OutputRateSnapshot } from "@/lib/guest-receive-bitrate";
import { GuestMiniStats, GuestStatsClock, GuestUplinkDetails, useGuestStatsFreshness, type GuestMiniStatsData } from "./GuestMiniStats";

export type GuestVideoCardData = GuestMiniStatsData & {
  identity: string;
  name: string;
  resolution: string;
  bitrateKbps: number;
  roomSendBitrateKbps?: number | null;
  packetLoss: number;
  jitterMs: number | null;
  rttMs: number | null;
  stability: "Хорошая" | "Средняя" | "Плохая";
  camera: boolean;
  microphone: boolean;
  cameraDevice?: string;
  cpu?: string;
  gpu?: string;
  platform?: string;
  sampleRate?: number;
};

export function GuestVideoCard({
  guest,
  outputSnapshot,
  previewRoom,previewAudio,
  focused = true,
  onSelect,
  roomName,
  studioId = "studio-default",
  outputUrl,
  screenShareUrl,
  screenShareActive = false,
  copied,
  screenShareCopied = false,
  receiveBitrate,
  preference,
  preview,
  meter,
  mediaControls,
  quickControls,
  feedback,
  compact = false,
  primaryAction,
  onCopy,
  onCopyScreenShare,
  onQualityChange,
  onMonitoringChange,
}: {
  guest: GuestVideoCardData;
  outputSnapshot?: OutputRateSnapshot;
  previewRoom?:object;previewAudio?:boolean;
  focused?: boolean;
  onSelect?: () => void;
  roomName: string;
  studioId?: string;
  outputUrl: string;
  screenShareUrl?: string;
  screenShareActive?: boolean;
  copied: boolean;
  screenShareCopied?: boolean;
  receiveBitrate: number;
  preference: MonitorPreference;
  preview: ReactNode;
  meter: ReactNode;
  mediaControls?: ReactNode;
  quickControls?: ReactNode;
  feedback?: ReactNode;
  compact?: boolean;
  primaryAction?: ReactNode;
  onCopy: () => void;
  onCopyScreenShare?: () => void;
  onQualityChange: (bitrateKbps: number) => void;
  onMonitoringChange: (patch: Partial<MonitorPreference>) => void;
}) {
  const { t, locale } = useI18n();
  const menuId = useId(), popup = useRef<HTMLDivElement>(null), menuTrigger = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const positionMenu = (trigger: HTMLButtonElement) => {
    const target = popup.current;
    if (!target) return;
    positionStudioConsolePopover(target, trigger);
  };
  useEffect(() => {
    if (!compact || !menuOpen) return;
    const reposition = () => { if (menuTrigger.current) positionMenu(menuTrigger.current); };
    window.addEventListener("resize", reposition);
    return () => window.removeEventListener("resize", reposition);
  }, [compact, menuOpen]);
  return <GuestStatsClock><div className={`panel studio-video-card studio-caster-card source-card${compact ? ` ${styles.compact}` : ""}`} data-console-compact={compact || undefined} data-source-focused={focused} data-source-selected={focused} data-source-identity={guest.identity} tabIndex={onSelect ? -1 : undefined}>
    <div className="guest-card-heading" tabIndex={onSelect ? -1 : undefined}>
      <h2 title={guest.name}>{guest.name}</h2>
      <span className="guest-media-state">
        <span title={guest.camera ? t("Камера включена") : t("Камера выключена")}>{guest.camera ? "◉" : "○"} {t("Видео")}</span>
        <span title={guest.microphone ? t("Микрофон включён") : t("Микрофон выключен")}>{guest.microphone ? "◖" : "◌"} {t("Аудио")}</span>
      </span>
      {compact && <div className={styles.headerActions}>{primaryAction}<button ref={menuTrigger} type="button" className={styles.menuToggle} popoverTarget={menuId} aria-label={`${t("Настройки")}: ${guest.name}`} title={`${t("Настройки")}: ${guest.name}`} aria-haspopup="dialog" aria-controls={menuId} aria-expanded={menuOpen} onClick={event => positionMenu(event.currentTarget)}><StudioConsoleIcon kind="more" /></button></div>}
    </div>
    {onSelect && <button type="button" className="studio-source-select" style={{ display: "none" }} aria-pressed={focused} aria-label={`${t("Выбрать")}: ${guest.name}`} onClick={event => { const card = event.currentTarget.closest<HTMLElement>(".studio-caster-card"); onSelect(); requestAnimationFrame(() => card?.querySelector<HTMLElement>(".guest-card-heading")?.focus()); }}>{t("Выбрать")} <span>{guest.name}</span></button>}
    {preview}
    <div className="guest-card-meter">{meter}{compact && <button type="button" data-guest-output-shortcut="true" className={styles.copyShortcut} onClick={onCopy}
      aria-label={`${t(copied ? "Скопировано" : "Копировать URL")}: ${guest.name}`} title={`${t(copied ? "Скопировано" : "Копировать URL")}: ${guest.name}`} data-copied={copied || undefined}>
      <StudioConsoleIcon kind={copied ? "check" : "copy"} width={16} height={16}/><span className={styles.copyStatus} role="status">{copied ? t("Скопировано") : ""}</span>
    </button>}{compact && <DirectNdiButton url={outputUrl} name={guest.name} className={styles.ndiShortcut}/>}</div>
    <GuestMiniStats guest={guest} outputSnapshot={outputSnapshot} previewRoom={previewRoom} previewAudio={previewAudio} />
    <div className={styles.feedback}>{feedback}</div>
    <div ref={popup} id={menuId} className={styles.advancedSurface} popover={compact ? "auto" : undefined} role={compact ? "dialog" : undefined} aria-labelledby={compact ? `${menuId}-title` : undefined} onToggle={event => {
      if (event.target !== event.currentTarget) return;
      const opened = event.newState === "open";
      setMenuOpen(opened);
      if (!opened && document.activeElement === document.body) menuTrigger.current?.focus({preventScroll: true});
      if (opened && popup.current && menuTrigger.current) {
        positionMenu(menuTrigger.current);
        popup.current.scrollTop = 0;
        popup.current.querySelector<HTMLButtonElement>(`[data-console-popover-close]`)?.focus({preventScroll: true});
      }
    }}>
    <header className={styles.menuHeading}><h2 id={`${menuId}-title`}>{guest.name}</h2><button data-console-popover-close type="button" popoverTarget={menuId} popoverTargetAction="hide" aria-label={t("Закрыть")}><StudioConsoleIcon kind="close" /></button></header>
    <div className="guest-preview-actions">
      <a className="button-link guest-output-open" href={outputUrl} target="_blank" rel="noreferrer">{t("Открыть выход")}</a>
      <button className="guest-output-copy" title={t("Индивидуальная ссылка на видео и аудио участника")} onClick={onCopy}>{copied ? t("Скопировано") : t("Копировать URL")}</button>
      {!compact && <DirectNdiButton url={outputUrl} name={guest.name} className={styles.ndiShortcut}/>}
      <ParticipantRenameButton studioId={studioId} roomName={roomName} identity={guest.identity} name={guest.name} />
    </div>
    <div className="source-card-monitor">
    <div className={`guest-card-bitrate ${styles.bitrateRow}`}>
      <label className={styles.limit} title={t("Лимит кодировщика камеры для всей комнаты; не постоянный CBR и не полный сетевой трафик")}>{t("Лимит камеры")}<select aria-label={t("Битрейт участника {name}", { name: guest.name })} value={receiveBitrate} onChange={event => onQualityChange(Number(event.target.value))}>
        {videoBitrateOptions(receiveBitrate).map(value => <option key={value} value={value}>{formatBitrate(value,locale,{kbps:t("кбит/с"),mbps:t("Мбит/с")})}</option>)}
      </select></label>
      <div className={styles.actual} title={t("Измеренная отправка камеры в комнату, включая все видеослои; без аудио")}><span>{t("В комнату · факт")}</span><output>{guest.camera && guest.roomSendBitrateKbps != null ? formatBitrate(guest.roomSendBitrateKbps,locale,{kbps:t("кбит/с"),mbps:t("Мбит/с")}) : "—"}</output></div>
    </div>
    <details>
      <summary>{t("Если у кастера пропадает видео")}</summary>
      <p>{t("При нехватке полосы уменьшите лимит камеры. При потере пакетов оператор сервера может включить приём FlexFEC. Для восстановления видео браузер кастера должен отправлять защитные пакеты.")}</p>
    </details>
    <MonitoringControls name={guest.name} value={preference} onChange={onMonitoringChange} />
    </div>
    {(quickControls || (!compact && primaryAction)) && <div className="source-card-actions">{!compact && primaryAction}{quickControls}</div>}
    <details className="source-card-advanced" open={compact || undefined}><summary>{t("Настройки")}</summary><div className="source-card-advanced-content">
      <details className={`guest-card-settings ${styles.settingsSection}`} open={!compact || undefined}>
        <summary className={styles.sectionSummary}>{t("Камеры и звук")}</summary><div className={styles.sectionContent}>
        {mediaControls}
        {screenShareActive && screenShareUrl && <div className="guest-screen-share-output">
          <div><strong>{t("Экран участника")}</strong><small>{t("Отдельный input для vMix / Browser Source")}</small></div>
          <div className="guest-screen-share-actions">
            <a className="button-link" href={screenShareUrl} target="_blank" rel="noreferrer">{t("Открыть экран")}</a>
            <button type="button" onClick={onCopyScreenShare}>{screenShareCopied ? t("Скопировано") : t("Копировать URL экрана")}</button>
          </div>
        </div>}
      </div></details>
      <details className={`guest-card-statistics ${styles.settingsSection}`} open={!compact || undefined} aria-label={t("Сведения об участнике {name}", { name: guest.name })}>
        <summary className={styles.sectionSummary}>{t("Устройства и качество соединения")}</summary><div className={styles.sectionContent}>
        <GuestConnectionDetails guest={guest} />
        <details className={`guest-diagnostics ${styles.hardwareDetails}`} open={compact || undefined}><summary>{t("Устройства и качество соединения")}</summary><div className="guest-card-details">
          <div><b>{t("Камера")}</b><span>{guest.cameraDevice === "Неизвестная камера" ? t("Неизвестная камера") : guest.cameraDevice || "—"}</span></div>
          <div><b>CPU</b><span>{guest.cpu ? translateWorkspaceMessage(t, guest.cpu) : "—"}</span></div>
          <div><b>GPU</b><span>{guest.gpu === "Недоступно браузеру" ? t("Недоступно браузеру") : guest.gpu || "—"}</span></div>
          <div><b>{t("ОС")}</b><span>{guest.platform || "—"}</span></div>
        </div></details>
      </div></details>
    </div></details>
    </div>
  </div></GuestStatsClock>;
}

function GuestConnectionDetails({ guest }: { guest: GuestVideoCardData }) {
  const { t, locale } = useI18n();
  const { measured, uplink, stability } = useGuestStatsFreshness(guest);
  const lossText = (value: typeof guest.currentLoss) => {
    const formatted = formatPacketLoss(value, locale);
    return formatted == null ? "—" : t("{loss} пак.", { loss: formatted });
  };
  return <div className="guest-card-details guest-card-connection">
    <div><b>{t("Разрешение")}</b><span>{guest.resolution}</span></div>
    <div><b>{t("Приём камеры · факт")}</b><span>{guest.bitrateKbps ? formatBitrate(guest.bitrateKbps,locale,{kbps:t("кбит/с"),mbps:t("Мбит/с")}) : "—"}</span></div>
    <div><b>{t("Сеть")}</b><span className={`net net-${!stability ? "unknown" : stability === "Хорошая" ? "good" : stability === "Средняя" ? "mid" : "bad"}`}>{t(stability ?? "Нет данных")}</span></div>
    <div><b>{t("Сервер → студия")} · RTT / Jitter</b><span>{measured ? guest.rttMs ?? "—" : "—"} / {measured ? guest.jitterMs ?? "—" : "—"} {t("мс")}</span></div>
    <div><b>{t("Потери за 10 секунд")}</b><span>{lossText(measured ? guest.currentLoss : null)}</span></div>
    <div><b>{t("За сессию участника")}</b><span>{lossText(guest.totalLoss)}</span></div>
    <GuestUplinkDetails uplink={uplink} />
    <div><b>{t("Аудио")}</b><span>{guest.sampleRate ? `${guest.sampleRate} Hz` : "—"}</span></div>
  </div>;
}
