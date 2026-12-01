"use client";
import { BrandIcon } from "@/components/BrandIcon";
import { useI18n } from "@/components/I18nProvider";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { PlatformAccessGate } from "../../components/PlatformAccessGate";
import styles from "../../components/StudioEntry.module.css";

type Studio = {
  studioId: string;
  organizationId: string;
  name: string;
  assignmentMode: "auto" | "pinned";
  assignedNodeId: string | null;
  broadcastState: "idle" | "starting" | "live" | "stopping";
};

type Node = {
  nodeId: string;
  name: string;
  region: string;
  endpoint?: string;
  health: string;
  state: string;
  activeStudios: number;
  maxActiveStudios: number;
  activeParticipants: number;
  maxParticipants: number;
  activeVideoTracks: number;
  maxVideoTracks: number;
};

function StudiosPanel() {
  const { t, locale } = useI18n();
  const [studios, setStudios] = useState<Studio[]>([]);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ownerLinks, setOwnerLinks] = useState<Record<string, string>>({});
  const [ownerMessage, setOwnerMessage] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/studios", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Не удалось получить студии");
      setStudios(Array.isArray(data.studios) ? data.studios : []);
      setNodes(Array.isArray(data.nodes) ? data.nodes : []);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось получить студии");
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function action(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/studios", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok === false) {
        const reason = data.reason === "no_capacity"
          ? "На доступных CastLink nodes сейчас нет свободной мощности."
          : data.reason === "active_broadcast_locked"
            ? "Назначение защищено. Для смены сервера используйте ручной перенос."
            : data.reason === "pinned_node_unavailable"
              ? "Выбранный сервер сейчас недоступен или заполнен."
              : data.error || "Операция не выполнена";
        throw new Error(reason);
      }
      await refresh();
      return data;
    } finally {
      setBusy(false);
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      await action({ action: "create", name: name.trim() });
      setName("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось создать студию");
    }
  }

  async function assignAuto(studioId: string) {
    try { await action({ action: "auto", studioId }); }
    catch (error) { setError(error instanceof Error ? error.message : "Не удалось выбрать сервер"); }
  }

  async function pin(studioId: string, nodeId: string) {
    try { await action({ action: "pin", studioId, nodeId }); }
    catch (error) { setError(error instanceof Error ? error.message : "Не удалось закрепить сервер"); }
  }

  async function issueOwnerLink(studioId: string) {
    const response = await fetch("/api/studio-access", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "create-invite", studioId }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || typeof data.path !== "string") throw new Error(data.error || "Не удалось создать owner-link");
    return new URL(data.path, window.location.origin).toString();
  }

  async function openStudio(studioId: string) {
    setBusy(true); setError(""); setOwnerMessage("");
    try {
      window.location.assign(await issueOwnerLink(studioId));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось открыть Studio");
      setBusy(false);
    }
  }

  async function createOwnerLink(studioId: string) {
    setBusy(true); setError(""); setOwnerMessage("");
    try {
      const url = await issueOwnerLink(studioId);
      setOwnerLinks(current => ({ ...current, [studioId]: url }));
      try {
        await navigator.clipboard.writeText(url);
        setOwnerMessage("Owner-link скопирована.");
      } catch {
        setOwnerMessage("Owner-link создана. Скопируйте её из поля.");
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось создать owner-link");
    } finally { setBusy(false); }
  }

  async function revokeOwnerAccess(studioId: string) {
    if (!window.confirm(t("Отозвать owner-доступ к этой Studio? Все ранее выданные owner-link и owner-cookie перестанут работать."))) return;
    setBusy(true); setError(""); setOwnerMessage("");
    try {
      const response = await fetch("/api/studio-access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "revoke", studioId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Не удалось отозвать owner-доступ");
      setOwnerLinks(current => {
        const next = { ...current };
        delete next[studioId];
        return next;
      });
      setOwnerMessage("Owner-доступ отозван.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Не удалось отозвать owner-доступ");
    } finally { setBusy(false); }
  }

  const nodeById = new Map(nodes.map(node => [node.nodeId, node]));

  return (
    <main className={`${styles.entryPage} ops-entry ops-registry graphite-entry`}>
      <section className={`${styles.entryCard} ops-card studios-registry-card`}>
        <div className={`${styles.brand} ops-brand`}><BrandIcon className={styles.brandMark} /><span>CASTLINK</span></div>
        <div className={`${styles.stack} ops-stack`}>
          <p className={`${styles.kicker} ops-kicker`}>{t("MULTI-STUDIO CLOUD")}</p>
          <h1>{t("Студии и серверы")}</h1>
          <p className={`${styles.muted} ops-muted`}>{t("Auto выбирает сервер при первом назначении. Студия сохраняет назначенный сервер между эфирами.")}</p>

          <form className={`${styles.roomActions} ops-actions`} onSubmit={create}>
            <input className={`${styles.field} ops-field`} value={name} onChange={event => setName(event.target.value)} maxLength={120} placeholder={t("Новая студия")} />
            <button className={`${styles.primaryButton} ops-primary`} disabled={busy || !name.trim()}>{t("Создать")}</button>
          </form>

          <div className={`${styles.savedList} ops-saved-list`}>
            {studios.map(studio => {
              const assigned = studio.assignedNodeId ? nodeById.get(studio.assignedNodeId) : undefined;
              return (
                <div key={studio.studioId} className="studio-registry-row">
                  <span>
                    {studio.name}
                    <small>{t(studio.broadcastState)} · {t(studio.assignmentMode)} · {assigned ? `${assigned.name} / ${assigned.region}` : t("server не назначен")}</small>
                  </span>
                  <div className="studio-registry-actions">
                    <button className={`${styles.secondaryButton} ops-secondary`} disabled={busy || studio.broadcastState === "live"} onClick={() => void assignAuto(studio.studioId)}>{t("Auto")}</button>
                    {assigned?.endpoint && <button
                      className={`${styles.secondaryButton} ops-secondary`}
                      disabled={busy}
                      onClick={() => void openStudio(studio.studioId)}
                    >{t("Открыть студию")}</button>}
                    <button className={`${styles.secondaryButton} ops-secondary`} disabled={busy} onClick={() => void createOwnerLink(studio.studioId)}>{t("Owner-link")}</button>
                    <button className={`${styles.removeButton} ops-remove`} disabled={busy} onClick={() => void revokeOwnerAccess(studio.studioId)}>{t("Отозвать owner")}</button>
                    {ownerLinks[studio.studioId] && <input
                      aria-label={t("Owner-link {name}", {name: studio.name})}
                      readOnly
                      value={ownerLinks[studio.studioId]}
                      onFocus={event => event.target.select()}
                    />}
                    <select
                      value={studio.assignmentMode === "pinned" ? studio.assignedNodeId || "" : ""}
                      disabled={busy || studio.broadcastState === "live"}
                      onChange={event => { if (event.target.value) void pin(studio.studioId, event.target.value); }}
                    >
                      <option value="">{t("Закрепить сервер…")}</option>
                      {nodes.map(node => (
                        <option key={node.nodeId} value={node.nodeId} disabled={node.health !== "healthy" || node.state !== "active"}>
                          {node.name} · {node.region} · {node.activeStudios}/{node.maxActiveStudios} {t("studios")}</option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
            {!studios.length && <p className={`${styles.muted} ops-muted`}>{t("Студий пока нет.")}</p>}
          </div>

          <p className={`${styles.kicker} ops-kicker`}>{t("NODES")}</p>
          <div className={`${styles.savedList} ops-saved-list`}>
            {nodes.map(node => (
              <div key={node.nodeId}>
                <span>
                  {node.name}
                  <small>{node.region} · {t(node.health)} {" "}{t("· studios")}{" "}{node.activeStudios}/{node.maxActiveStudios} {" "}{t("· participants")}{" "}{node.activeParticipants}/{node.maxParticipants} {" "}{t("· video")}{" "}{node.activeVideoTracks}/{node.maxVideoTracks}</small>
                </span>
              </div>
            ))}
          </div>

          {ownerMessage && <p className={`${styles.muted} ops-muted`} role="status">{t(ownerMessage)}</p>}
          {error && <p className={`${styles.error} ops-error`} role="alert">{t(error)}</p>}
        </div>
      </section>
    </main>
  );
}

export default function StudiosPage() {
  const { t, locale } = useI18n();
  return <PlatformAccessGate><StudiosPanel /></PlatformAccessGate>;
}
