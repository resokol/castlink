"use client";
import { TransportDiagnosticsPanel } from "@/components/TransportDiagnosticsPanel";
import { StudioConsolePopover } from "./StudioConsolePopover";
import { StudioConsoleIcon } from "./StudioConsoleIcon";
import { sessionHttpBearer } from "../lib/session-http-bearer";

import { useRemotePc } from '@/lib/use-remote-pc';
import { RemotePcSourcePreview } from './RemotePcSourcePreview';
import { connectRemotePc, stopOwnedRemotePc } from '@/lib/remote-pc-client';
import { resolveRemotePcScreen, isRemotePcHelper } from '@/lib/remote-pc-sources';
import { studioDeviceStorage, readStudioDeviceChoices, saveStudioDeviceChoices, replaceStudioPublishedTracks, StudioTrackRollbackError, type StudioDeviceChoices } from "@/lib/studio-device-session";
import { studioCaptureConstraints, createBlackStudioVideo, connectStudioOutputAudio, type StudioVideoSource } from "@/lib/studio-output-source";
import { StudioCasterImageControls } from "./StudioCasterImageControls";
import MultiviewEditor from "./multiview/MultiviewEditor";
import { setRoomScreenShareOutputMuted, stopStudioScreenShare } from "@/lib/screen-share";
import { SourceRoster, type SourceRosterItem } from "@/components/SourceRoster";
import { ParticipantSourceCard, PublishedSourcePreview } from "@/components/ParticipantSourceCard";
import { BrandIcon } from "./BrandIcon";
import { StaffChatPanel, StaffChatTab } from "./StaffChatPanel";
import { useStaffRoomChat } from "@/lib/use-staff-room-chat";
import { useRoomChatBearer } from "@/lib/use-room-chat-bearer";
import { useI18n } from "@/components/I18nProvider";
import { translateWorkspaceMessage } from "@/lib/i18n/workspaces";
import { translateManagementMessage } from "@/lib/i18n/management";
import { AppFooterSlot } from "@/components/AppChrome";
import { guestVideoBitrate } from "@/lib/video-quality";
import { STUDIO_PLAYBACK_TITLE, useStudioPlaybackLayout } from "@/lib/studio-playback-layout";
import { StudioReturnAudioMeter } from "@/components/StudioReturnAudioMeter";
import { GuestAudioMeter } from "@/components/GuestAudioMeter";
import { StudioGuestMediaPanel } from "@/components/StudioGuestMediaPanel";
import { GuestCameraResolutionControl } from "./GuestCameraResolutionControl";
import { StudioGuestRoleControls } from "@/components/StudioGuestRoleControls";
import { createGuestNetworkStatsState, sampleGuestNetworkStats, type GuestNetworkStatsState, type PacketLoss } from "@/lib/guest-network-stats";
import { readTrackStats } from "@/lib/media-stats";
import { createStudioSenderStatsState, sampleStudioSenderStats } from "@/lib/studio-sender-stats";
import { RemoteVideoPreview } from "@/components/RemoteVideoPreview";
import { ScreenShareButton } from "@/components/ScreenShareButton";

import { StudioDeviceControlPanel } from "@/components/StudioDeviceControlPanel";
import { EmergencyReservePanel } from "@/components/EmergencyReservePanel";
import { ServerConnections } from "@/components/ServerConnections";
import { useSessionTransfer, reserveStatusText } from "@/lib/use-session-transfer";
import { ServerTransferPanel, type TransferInfo } from "@/components/ServerTransferPanel";
import { RoomCreationPasswordSettings, RoomCreationPasswordTab, useRoomCreationPasswordAccess } from "@/components/RoomCreationPasswordSettings";
import { RoomManagementPanel } from "@/components/RoomManagementPanel";
import { CasterSlotsPanel } from "./CasterSlotsPanel";
import { StudioReturnStatsPanel } from "@/components/StudioReturnStatsPanel";
import { StudioReturnPublishingControls } from "@/components/StudioReturnPublishingControls";
import { ModeratorStudioMonitoring } from "@/components/ModeratorStudioMonitoring";
import { GuestVideoCard } from "@/components/GuestVideoCard";
import type { StudioDesired } from "@/lib/studio-control";
import { useStudioStreamRelay } from "@/lib/studio-stream-relay";
import { StudioStreamInviteButton } from "@/components/StudioStreamInviteButton";
import { RoomInviteButton } from "@/components/RoomInviteButton";
import { useRoomMode } from "@/lib/room-mode";
import { reportedStudioVideoCodecs, supportedStudioVideoCodecs, DEFAULT_STUDIO_VIDEO_CODEC, DEFAULT_STUDIO_VIDEO_BITRATE_KBPS, STUDIO_FRAME_RATES, applyStudioSenderQuality, assertStudioVideoCodecSupported, assertPublishedStudioVideoCodec, isStudioVideoCodec, isValidStudioVideoBitrateKbps, studioVideoEncodingsMatch, studioVideoConstraints, studioVideoPublishOptions, videoBitrateOptions, type StudioFrameRate, type StudioVideoCodec } from "@/lib/video-quality";
import { getLiveKitUrl } from "@/lib/livekit-url";
import { createAdaptivePreviewRoom } from "@/lib/adaptive-preview-room";
import { usePersonalMonitoring, defaultMonitor, type MonitorPreference } from "@/lib/personal-monitoring";
import { MonitoringControls } from "@/components/MonitoringControls";
import { StatisticsDashboard } from "@/components/StatisticsDashboard";
import { startRoomTelemetry } from "@/lib/rtc-telemetry";
import type { StudioMediaDiagnostic } from "@/lib/telemetry-types";
import { createStudioOutboundSample, selectStudioOutboundView, selectStudioGraphSource, receiveStudioActual, type StudioOutboundSample, type StudioGraphSourceMode } from "@/lib/studio-outbound-stats";
import { readControlResponse } from "@/lib/control-response";
import { RoomContext } from "@livekit/components-react";
import { selectedVideo, transportSnapshot } from "@/lib/transport-diagnostics";
import { useHybridMedia, hybridFailureMessage, type HybridView } from "@/lib/use-hybrid-media";
import { HybridVideo, HybridAudio } from "@/components/HybridMediaPlayback";
import { ConferenceAudioRenderer } from "@/components/RoomConference";
import { clearTransferSnapshot, type TransferSnapshot } from "@/lib/client-transfer";
import { resolveParticipantRole } from "@/lib/participant-role";
import { outputQualityRecipients, parseGuestClientInfo } from "@/lib/guest-media";
import { GUEST_CAMERA_OUTBOUND_TOPIC, parseGuestCameraOutbound, freshGuestCameraOutboundBitrate, freshGuestUplink, type GuestUplink, type ReceivedGuestCameraOutbound } from "@/lib/guest-camera-outbound";
import { bindStudioRoomLifecycle } from "@/lib/studio-room-lifecycle";
import { toggleElementFullscreen } from "@/lib/fullscreen";
import { readGuestReceiveBitrate, type GuestReceiveCounters, type OutputRateSnapshot } from "@/lib/guest-receive-bitrate";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AudioPresets, Room, RoomEvent, Track, type LocalAudioTrack, type LocalVideoTrack, type RemoteAudioTrack, type RemoteVideoTrack, type RemoteTrackPublication } from "livekit-client";

type GuestStat = {
  identity: string;
  participantSid: string;
  cameraSid?: string;
  microphoneSid?: string;
  name: string;
  resolution: string;
  bitrateKbps: number;
  receiveVideoKbps: number | null;
  receiveAudioKbps: number | null;
  statsSampledAtRef: { current: number };
  networkSampledAtRef: { current: number };
  networkMeasured: boolean;
  roomSendBitrateKbps?: number | null;
  packetLoss: number;
  currentLoss: PacketLoss | null;
  totalLoss: PacketLoss | null;
  uplink?: GuestUplink;
  jitterMs: number | null;
  rttMs: number | null;
  stability: "Хорошая" | "Средняя" | "Плохая";
  camera: boolean;
  microphone: boolean;
  microphoneTrack?: RemoteAudioTrack;
  cameraDevice?: string;
  cpu?: string;
  gpu?: string;
  platform?: string;
  sampleRate?: number;
};

const moderatorStudioMonitorDefaults: Record<string, MonitorPreference> = {
  "studio-panel-main": { audio: false, video: true, volume: 100 },
};

const STUDIO_AUDIO_RESUME_ERROR = "Не удалось включить звук Studio Return. Нажмите ON AIR в основной студии ещё раз.";

/** A preview may run muted with a suspended audio context. Publication may not. */
function resumeStudioReturnAudio(context: AudioContext): Promise<void> {
  if (context.state === "running") return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(STUDIO_AUDIO_RESUME_ERROR)), 5000);
    context.resume().then(() => {
      clearTimeout(timer);
      if (context.state === "running") resolve();
      else reject(new Error(STUDIO_AUDIO_RESUME_ERROR));
    }, () => { clearTimeout(timer); reject(new Error(STUDIO_AUDIO_RESUME_ERROR)); });
  });
}

function getStudioClientId(studioId: string) {
  const key = `studiolink-studio-control-client-id:${studioId}`;
  let value = sessionStorage.getItem(key);
  if (!value) { value = crypto.randomUUID(); sessionStorage.setItem(key, value); }
  return value;
}

async function acquireStudioClientId(studioId: string) {
  const holder = window as Window & { __studioClientLease?: Promise<{ clientId: string; release: () => void }> };
  if (holder.__studioClientLease) return holder.__studioClientLease;
  const acquire = (id: string) => new Promise<boolean>(resolve => {
    let settled = false;
    void navigator.locks.request(`studiolink-studio-control:${id}`, { mode: "exclusive", ifAvailable: true }, lock => {
      settled = true;
      resolve(Boolean(lock));
      return lock ? new Promise<void>(() => undefined) : undefined;
    }).catch(() => { if (!settled) resolve(false); });
  });
  holder.__studioClientLease = (async () => {
    const key = `studiolink-studio-control-client-id:${studioId}`;
    let clientId = getStudioClientId(studioId);
    if (navigator.locks && !(await acquire(clientId))) {
      clientId = crypto.randomUUID();
      sessionStorage.setItem(key, clientId);
      await acquire(clientId);
    }
    // The document owns this ID until the browser releases its Web Lock on unload.
    return { clientId, release: () => undefined };
  })();
  return holder.__studioClientLease;
}

function GuestPreview({ room, identity, name, preference = defaultMonitor, onChange, hybridView, hybridStop }: { hybridView?:HybridView;hybridStop?:(identity:string)=>void;
  room: Room; identity: string; name: string; preference?: MonitorPreference; onChange: (patch: Partial<MonitorPreference>) => void;
}) {
  const { t, locale } = useI18n();
  return <div className="guest-preview-cell">
    <div className="studio-guest-video-wrap"><RemoteVideoPreview room={room} identity={identity} screen={false} enabled={preference.video} studioImage />
      {hybridView && hybridStop && <HybridVideo room={room} identity={identity} view={hybridView} enabled={preference.video} studioImage onFailure={hybridStop} />}
      <button className="preview-fullscreen" title={t("Во весь экран")} onClick={(event) => { const target = event.currentTarget.parentElement; if (target) void toggleElementFullscreen(target); }}>⛶</button>
    </div>
  </div>;
}

type StudioScreenSource = { identity: string; name: string; track?: LocalVideoTrack | RemoteVideoTrack; muted: boolean };


function StudioContent({ studioId, initialRoom, transferSnapshot, entryPath = "/studio", simpleRoom = false, onLeave }: { studioId: string; initialRoom: string; transferSnapshot?: TransferSnapshot; entryPath?: string; simpleRoom?: boolean; onLeave?: () => void }) {
  const { t, locale } = useI18n();
  const [roomName, setRoomName] = useState(initialRoom);
  const [rooms, setRooms] = useState<string[]>([initialRoom]);
  const [newRoomName, setNewRoomName] = useState("");
  const [newRoomPassword, setNewRoomPassword] = useState("");
  const [roomBusy, setRoomBusy] = useState(false);
  const [roomEditOpen, setRoomEditOpen] = useState(false);
  const [editRoomName, setEditRoomName] = useState(initialRoom);
  const [editRoomPassword, setEditRoomPassword] = useState("");
  const [currentRoomPassword, setCurrentRoomPassword] = useState("");
  const [showEditRoomPassword, setShowEditRoomPassword] = useState(false);
  const [removeRoomPassword, setRemoveRoomPassword] = useState(false);
  const [roomPasswordSet, setRoomPasswordSet] = useState(false);
  const [roomAccessVersion, setRoomAccessVersion] = useState(0);
  const [viewAccess, setViewAccess] = useState("");
  const room = useMemo(createAdaptivePreviewRoom, [studioId, roomName]);
  const connectedStudioRoomRef = useRef<Room | null>(null);
  const { studioOnly, setStudioOnly } = useRoomMode(roomName, studioId);
  const [modeBusy, setModeBusy] = useState(false);
  const monitoring = usePersonalMonitoring(room, roomName, false, moderatorStudioMonitorDefaults, studioOnly);
  const [participantMetadataRevision, setParticipantMetadataRevision] = useState(0);
  useEffect(() => {
    const refreshParticipantRoles = () => setParticipantMetadataRevision((revision) => revision + 1);
    room.on(RoomEvent.ParticipantMetadataChanged, refreshParticipantRoles);
    room.on(RoomEvent.ParticipantNameChanged, refreshParticipantRoles);
    return () => { room.off(RoomEvent.ParticipantMetadataChanged, refreshParticipantRoles); room.off(RoomEvent.ParticipantNameChanged, refreshParticipantRoles); };
  }, [room]);
  const [activeTab, setActiveTab] = useState<"studio" | "participants" | "statistics" | "multiview" | "servers" | "chat" | "creation-password">("studio");
  const playbackSectionRef = useRef<HTMLElement>(null);
  useStudioPlaybackLayout(playbackSectionRef, activeTab === "studio");
  const creationPasswordAccess = useRoomCreationPasswordAccess(studioId, roomName);
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [studioSettingsOpen, setStudioSettingsOpen] = useState(false);
  const roomManagementPopover = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = roomManagementPopover.current;
    if (!element) return;
    if (roomMenuOpen && activeTab === "studio") {
      const source = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      try { (element.showPopover as (options?: {source?: HTMLElement}) => void)({source}); } catch { element.showPopover(); }
    } else if (element.matches(":popover-open")) element.hidePopover();
  }, [roomMenuOpen, activeTab]);
  const [focusedGuestIdentity, setFocusedGuestIdentity] = useState("");
  const [guestMediaRequests, setGuestMediaRequests] = useState<Record<string, { busy: boolean; message?: string; error?: boolean }>>({});
  const guestMediaFlightsRef = useRef(new WeakMap<Room, Set<string>>());
  useEffect(() => { setGuestMediaRequests({}); }, [room]);
  const remotePc=useRemotePc(room);
  const [studioScreenSources, setStudioScreenSources] = useState<StudioScreenSource[]>([]);
  useEffect(() => {
    const update = () => setStudioScreenSources(room.state !== "disconnected" ? [room.localParticipant, ...room.remoteParticipants.values()].flatMap(participant => {
      if (isRemotePcHelper(participant.identity)) return [];
      if (!participant.identity.startsWith("guest-") && !participant.identity.startsWith("studio-panel-") && !participant.identity.startsWith("studio-moderator-") && !resolveParticipantRole(participant)) return [];
      const publication = resolveRemotePcScreen(room,participant.identity,remotePc.sources)?.publication;
      return publication ? [{ identity: participant.identity, name: participant.name || (participant.identity === "studio-panel-main" ? "Studio Return" : participant.identity), track: publication.track as LocalVideoTrack | RemoteVideoTrack | undefined, muted: publication.isMuted }] : [];
    }) : []);
    const events = [RoomEvent.Connected, RoomEvent.Reconnected, RoomEvent.Disconnected, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished,
      RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted,
      RoomEvent.ParticipantDisconnected, RoomEvent.ParticipantNameChanged];
    events.forEach(event => room.on(event, update));
    update();
    return () => { events.forEach(event => room.off(event, update)); };
  }, [room,remotePc.sources]);
  const [sessionToken, setSessionToken] = useState<string>();
  useEffect(() => { if(sessionToken)return connectRemotePc(room,{token:sessionToken,studioId,room:roomName}); },[room,sessionToken,studioId,roomName]);
  const [transferInfo, setTransferInfo] = useState<TransferInfo>({ targets: [], loading: true });
  const [transferRefresh, setTransferRefresh] = useState(0);
  const [transferTargetId, setTransferTargetId] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState("");
  const [restoreMessage, setRestoreMessage] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreAutoOnAir, setRestoreAutoOnAir] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const previewReadyRef = useRef(false);
  previewReadyRef.current = previewReady;
  const [pendingStudioLabels, setPendingStudioLabels] = useState<{ video?: string; audio?: string; output?: string }>(() => ({ video: String(transferSnapshot?.settings?.videoLabel || "") || undefined, audio: String(transferSnapshot?.settings?.audioLabel || "") || undefined, output: String(transferSnapshot?.settings?.outputLabel || "") || undefined }));
  const restoreAttemptedRef = useRef(false);
  const [previewRestoreReady, setPreviewRestoreReady] = useState(transferSnapshot?.role !== "studio");
  const explicitRestoreDevicesRef = useRef({ video: false, audio: false });

  useEffect(() => {
    let active = true;
    fetch(`/api/rooms?studioId=${encodeURIComponent(studioId)}`, { cache: "no-store" }).then(async r => {
      if (!r.ok) throw Error("Не удалось загрузить комнаты");
      const data = await r.json();
      if (active) { setRooms(data.rooms); if (!data.rooms.includes(initialRoom)) setRoomName(data.rooms[0]); }
    }).catch(e => { if (active) setStatus(e.message); });
    return () => { active = false; };
  }, [initialRoom, studioId]);
  useEffect(() => {
    let active = true; setViewAccess("");
    fetch(`/api/rooms?studioId=${encodeURIComponent(studioId)}&name=${encodeURIComponent(roomName)}`, { cache: "no-store" }).then(r => r.json()).then(data => { if (active) { setViewAccess(data.viewAccess || ""); setRoomPasswordSet(data.passwordSet === true); setCurrentRoomPassword(data.guestPassword || ""); } });
    return () => { active = false; };
  }, [roomName, roomAccessVersion, studioId]);
  useEffect(() => {
    let active = true;
    setTransferInfo(current => ({ ...current, loading: true, error: undefined }));
    fetch(`/api/server-transfer?studioId=${encodeURIComponent(studioId)}&room=${encodeURIComponent(roomName)}`, { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Не удалось получить список серверов.");
        if (active) setTransferInfo({ current: data.current, targets: Array.isArray(data.targets) ? data.targets : [], loading: false });
      })
      .catch(error => { if (active) setTransferInfo(current => ({ ...current, loading: false, error: error instanceof Error ? error.message : "Список серверов временно недоступен." })); });
    return () => { active = false; };
  }, [roomName, transferRefresh, studioId, simpleRoom]);
  useEffect(() => {
    if (!transferSnapshot || transferSnapshot.role !== "studio" || (transferSnapshot.studioId && transferSnapshot.studioId !== studioId)) return;
    setRestoreMessage("Комната перенесена. Устройства браузера нужно подтвердить на этом сервере; публикация пока выключена.");
    queueMicrotask(clearTransferSnapshot);
  }, [transferSnapshot]);
  const startServerTransfer = async () => {
    if (!transferTargetId || transferBusy) return;
    if (!sessionToken || !studioClientId) {
      setTransferError("Дождитесь подтверждения подключения основной студии, затем повторите перенос.");
      return;
    }
    setTransferBusy(true); setTransferError("");
    try {
      const response = await fetch("/api/server-transfer", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${sessionHttpBearer(sessionToken)}` },
        body: JSON.stringify({ action: "start", studioId, room: roomName, targetId: transferTargetId, clientId: studioClientId }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok || !data.ticket || !data.targetUrl) throw new Error(data.error || "Не удалось начать перенос комнаты.");
      setRestoreMessage("Подготовлен перенос комнаты. Участники переподключатся на целевом сервере.");
      await sessionTransfer.handoff(data);
    } catch (error) {
      setTransferError(error instanceof Error ? error.message : "Не удалось перенести комнату. Текущая сессия продолжает работать.");
    } finally { setTransferBusy(false); }
  };
  const editRoom = async (data: Record<string, string>) => {
    const response = await fetch("/api/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...data, studioId }) });
    const result = await response.json(); if (!response.ok) throw Error(result.error || "Ошибка изменения комнаты");
    // Room creators receive a mutation acknowledgement; reload their own scoped catalog.
    let nextRooms: string[];
    if (Array.isArray(result.rooms)) nextRooms = result.rooms;
    else {
      const catalogResponse = await fetch(`/api/rooms?studioId=${encodeURIComponent(studioId)}`, { cache: "no-store" });
      const catalog = await catalogResponse.json();
      if (!catalogResponse.ok || !Array.isArray(catalog.rooms)) throw Error("Не удалось обновить список комнат");
      nextRooms = catalog.rooms;
    }
    setRooms(nextRooms); return nextRooms;
  };
  const switchRoom = (next: string) => {
    if (!next || next === roomName) return;
    connectedStudioRoomRef.current = null;
    setSessionToken(undefined); setRoomName(next);
    window.history.replaceState(null, "", `${entryPath}?studioId=${encodeURIComponent(studioId)}&${simpleRoom ? "name" : "room"}=${encodeURIComponent(next)}${simpleRoom ? "&mode=studio" : ""}`);
  };
  const createRoom = async () => {
    const next = newRoomName.trim(); if (!next || roomBusy) return;
    setRoomBusy(true);
    try { await editRoom({ action: "create", name: next, password: newRoomPassword }); setNewRoomName(""); setNewRoomPassword(""); switchRoom(next); }
    catch (e) { alert(translateWorkspaceMessage(t, e instanceof Error ? e.message : "Ошибка создания")); } finally { setRoomBusy(false); }
  };
  const openRoomEditor = () => {
    setEditRoomName(roomName); setEditRoomPassword(currentRoomPassword); setRemoveRoomPassword(false); setShowEditRoomPassword(false); setRoomEditOpen(true);
  };
  const saveRoomSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = editRoomName.trim();
    if (!next || roomBusy) return;
    setRoomBusy(true);
    let targetRoom = roomName;
    const passwordChanged = removeRoomPassword || editRoomPassword !== currentRoomPassword;
    try {
      if (next !== roomName) {
        await editRoom({ action: "rename", name: roomName, newName: next });
        if (!simpleRoom) await Promise.all(guests.map(g => fetch("/api/move-guest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ studioId, room: roomName, identity: g.identity, targetRoom: next }) })));
        targetRoom = next;
      }
      if (passwordChanged) {
        await editRoom({ action: "password", name: targetRoom, password: removeRoomPassword ? "" : editRoomPassword });
      }
      setRoomEditOpen(false);
      if (targetRoom !== roomName) switchRoom(targetRoom);
      else if (passwordChanged) {
        setRoomPasswordSet(!removeRoomPassword && !!editRoomPassword);
        setCurrentRoomPassword(removeRoomPassword ? "" : editRoomPassword);
        setViewAccess("");
        setRoomAccessVersion(version => version + 1);
      }
    } catch (e) {
      if (targetRoom !== roomName) switchRoom(targetRoom);
      alert(translateWorkspaceMessage(t, e instanceof Error ? e.message : "Не удалось изменить настройки комнаты"));
    } finally { setRoomBusy(false); }
  };
  const deleteRoom = async () => {
    if (!window.confirm(t("Удалить комнату «{roomName}» из списка Studio?", { roomName }))) return;
    try { const remaining = await editRoom({ action: "delete", name: roomName }); if (simpleRoom && !remaining.length) onLeave?.(); else switchRoom(remaining[0]); }
    catch (e) { alert(translateWorkspaceMessage(t, e instanceof Error ? e.message : "Ошибка удаления")); }
  };
  const kick = async (identity: string, name: string, participantSid?: string) => {
    if (!window.confirm(t("Отключить «{name}» от комнаты? Участник сможет войти снова.", { name }))) return;
    try {
      const response = await fetch("/api/participants", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ studioId, room: roomName, identity, ...(participantSid ? { participantSid } : {}) }) });
      if (!response.ok) throw Error((await response.json()).error || "Не удалось отключить участника");
    } catch (e) { alert(translateWorkspaceMessage(t, e instanceof Error ? e.message : "Ошибка отключения")); }
  };
  const [status, setStatus] = useState("Подключение…");
  const [outputSnapshot, setOutputSnapshot] = useState<OutputRateSnapshot>();
  useEffect(() => setOutputSnapshot(undefined), [room, roomName, studioId]);
  const [guests, setGuests] = useState<GuestStat[]>([]);
  const [copied, setCopied] = useState<string>();
  const [receiveSettings, setReceiveSettings] = useState<Record<string, number>>({});
  const [moveTargets, setMoveTargets] = useState<Record<string, string>>({});
  const returnBitrateHistoryRef = useRef<number[]>([]);
  const localOutboundRef = useRef<StudioOutboundSample | null>(null);
  const [localOutboundSample, setLocalOutboundSample] = useState<StudioOutboundSample | null>(null);
  const [graphSourceMode, setGraphSourceMode] = useState<StudioGraphSourceMode>("auto");
  const remoteActualRef = useRef<unknown>(null);
  const [remoteActual, setRemoteActual] = useState<unknown>(null);
  const bitrateSampleAtRef = useRef(0);
  const recordReturnBitrate = (value: number) => {
    const now = Date.now();
    if (now - bitrateSampleAtRef.current < 1900) return returnBitrateHistoryRef.current;
    bitrateSampleAtRef.current = now;
    const history = [...returnBitrateHistoryRef.current, value].slice(-60);
    returnBitrateHistoryRef.current = history;
    return history;
  };
  const returnSenderStatsRef = useRef(createStudioSenderStatsState());
  const clientInfoRef = useRef<Record<string, { camera?: string; cpu?: string; gpu?: string; platform?: string; sampleRate?: number }>>({});
  const guestCameraOutboundRef = useRef<Record<string, ReceivedGuestCameraOutbound & { sid: string }>>({});
  const [savedDevices] = useState(() => readStudioDeviceChoices(studioDeviceStorage(), studioId));
  const [returnVideoDevice, setReturnVideoDevice] = useState(savedDevices.videoDeviceId);
  const [returnAudioDevice, setReturnAudioDevice] = useState(savedDevices.audioDeviceId);
  const [returnOutputDevice, setReturnOutputDevice] = useState(savedDevices.outputDeviceId);
  const [outputRequestKey, setOutputRequestKey] = useState(0);
  const confirmedOutputRef = useRef("default");
  const [returnFps, setReturnFps] = useState<StudioFrameRate>(() => STUDIO_FRAME_RATES.includes(Number(transferSnapshot?.settings?.fps) as StudioFrameRate) ? Number(transferSnapshot?.settings?.fps) as StudioFrameRate : 60);
  const returnFpsRef = useRef(returnFps);
  returnFpsRef.current = returnFps;
  const [previewFps, setPreviewFps] = useState(returnFps);
  const [returnBitrate, setReturnBitrate] = useState(() => isValidStudioVideoBitrateKbps(Number(transferSnapshot?.settings?.bitrate)) ? Number(transferSnapshot?.settings?.bitrate) : DEFAULT_STUDIO_VIDEO_BITRATE_KBPS);
  const returnBitrateRef = useRef(returnBitrate);
  returnBitrateRef.current = returnBitrate;
  const [returnVideoCodec, setReturnVideoCodec] = useState<StudioVideoCodec>(() => isStudioVideoCodec(transferSnapshot?.settings?.videoCodec) ? transferSnapshot.settings.videoCodec : DEFAULT_STUDIO_VIDEO_CODEC);
  const returnVideoCodecRef = useRef(returnVideoCodec); returnVideoCodecRef.current = returnVideoCodec;
  const [returnSimulcast, setReturnSimulcast] = useState(() => typeof transferSnapshot?.settings?.simulcast === "boolean" ? transferSnapshot.settings.simulcast : true);
  const returnSimulcastRef = useRef(returnSimulcast); returnSimulcastRef.current = returnSimulcast;
  const [videoModeBusy, setVideoModeBusy] = useState(false);
  const videoModeBusyRef = useRef(false);
  const [returnDevices, setReturnDevices] = useState<MediaDeviceInfo[]>([]);
  const returnDevicesRef = useRef(returnDevices);
  returnDevicesRef.current = returnDevices;
  const selectedDevicesRef = useRef({ videoDeviceId: returnVideoDevice, audioDeviceId: returnAudioDevice, outputDeviceId: returnOutputDevice });
  selectedDevicesRef.current = { videoDeviceId: returnVideoDevice, audioDeviceId: returnAudioDevice, outputDeviceId: returnOutputDevice };
  const [remoteDesired, setRemoteDesired] = useState<StudioDesired>();
  const deviceRevisionRef = useRef(0);
  const deviceErrorRef = useRef("");
  const previewDeviceErrorRef = useRef("");
  const deviceBusyRef = useRef(false);
  const [returnGain, setReturnGain] = useState(() => typeof transferSnapshot?.settings?.gain === "number" ? transferSnapshot.settings.gain : 100);
  const returnGainRef = useRef(returnGain);
  returnGainRef.current = returnGain;
  const returnGainNodeRef = useRef<GainNode | undefined>(undefined);
  const [outputMuted, setOutputMuted] = useState(transferSnapshot?.settings?.outputMuted === true);
  const outputMutedRef = useRef(outputMuted); outputMutedRef.current = outputMuted;
  const outputMuteGainRef = useRef<GainNode | undefined>(undefined);
  const [videoSource, setVideoSource] = useState<StudioVideoSource>(transferSnapshot?.settings?.videoSource === "black" ? "black" : "camera");
  const videoSourceRef = useRef(videoSource); videoSourceRef.current = videoSource;

  const [returnActive, setReturnActive] = useState(false);
  const [previewCaptureError, setPreviewCaptureError] = useState("");
  const [previewRetry, setPreviewRetry] = useState(0);
  const returnActiveRef = useRef(returnActive);
  returnActiveRef.current = returnActive;
  const [returnMonitor, setReturnMonitor] = useState<MonitorPreference>({ audio: false, video: true, volume: 100 });
  const [studioRole, setStudioRole] = useState<"connecting" | "primary" | "moderator">("connecting");
  const studioRoleRef = useRef(studioRole);
  studioRoleRef.current = studioRole;
  const transferLeavingRef = useRef(false);
  const hybrid = useHybridMedia(room, studioRole === "primary" && !studioOnly,{studioId,roomName,token:sessionToken,role:"studio"});
  const hybridAudioRef = useRef(hybrid.selectedAudio); hybridAudioRef.current = hybrid.selectedAudio;
  const [transportOpen,setTransportOpen]=useState(false);
  const toggleTransport=useCallback(()=>setTransportOpen(v=>!v),[]);
  const closeTransport=useCallback(()=>setTransportOpen(false),[]);
  const [studioClientId, setStudioClientId] = useState("");
  const [studioEpoch, setStudioEpoch] = useState(0);
  const chatRefreshParams = new URLSearchParams({ studioId, room: roomName, role: studioRole === "primary" ? "studio-panel" : "studio-moderator", clientId: studioClientId });
  if (studioRole === "primary") chatRefreshParams.set("epoch", String(studioEpoch));
  const chatToken = useRoomChatBearer({ token: sessionToken, scope: JSON.stringify([studioId, roomName]), refreshUrl: `/api/token?${chatRefreshParams}`, enabled: !!sessionToken && !!studioClientId && studioRole !== "connecting" });
  const staffChat = useStaffRoomChat({ room, scope: JSON.stringify([studioId, roomName]), visible: activeTab === "chat", session: { token: chatToken, studioId, roomName } });
  const [studioPrimaryOnline, setStudioPrimaryOnline] = useState(false);
  const [canClaimStudio, setCanClaimStudio] = useState(false);
  const [claimBusy, setClaimBusy] = useState(false);
  const studioPrimaryOnlineRef = useRef(false);
  studioPrimaryOnlineRef.current = studioPrimaryOnline;
  const [studioControlError, setStudioControlError] = useState("");
  const studioControlErrorRef = useRef(studioControlError);
  studioControlErrorRef.current = studioControlError;
  const [controlPollError, setControlPollError] = useState("");
  const [controlHeartbeatError, setControlHeartbeatError] = useState("");
  const controlRevisionRef = useRef(0);
  const appliedRevisionRef = useRef(0);
  const applyingControlRef = useRef(false);
  const controlRequestRef = useRef<Promise<unknown>>(Promise.resolve());
  const airRequestQueueRef = useRef<Promise<void>>(Promise.resolve());
  const qualityApplyQueueRef = useRef<Promise<void>>(Promise.resolve());
  const applyQualityRef = useRef<(fps: StudioFrameRate, bitrate: number) => Promise<void>>(async () => {});
  const onAirActionRef = useRef<(next: boolean) => Promise<void>>(async () => {});
  const [onAir, setOnAir] = useState(false);
  const [airBusy, setAirBusy] = useState(false);
  const airBusyRef = useRef(airBusy);
  airBusyRef.current = airBusy;
  const onAirRef = useRef(false);
  const returnMonitorVisible = returnActive || (studioRole === "moderator" && (onAir || Boolean(room.remoteParticipants.get("studio-panel-main")?.getTrackPublication(Track.Source.Camera)?.track)));
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const [onAirStatus, setOnAirStatus] = useState("OFF AIR");
  const returnVideoRef = useRef<HTMLVideoElement>(null);
  const returnStreamRef = useRef<MediaStream | undefined>(undefined);
  const returnPreviewStreamRef = useRef<MediaStream | undefined>(undefined);
  const returnRawStreamRef = useRef<MediaStream | undefined>(undefined);
  const captureInputsRef = useRef<{ videoDeviceId: string; audioDeviceId: string; source: StudioVideoSource; fps: number } | undefined>(undefined);
  const captureDisposeRef = useRef<(() => void) | undefined>(undefined);
  const returnAudioContextRef = useRef<AudioContext | undefined>(undefined);
  const returnAnalyserRef = useRef<AnalyserNode | undefined>(undefined);
  const captureGenerationRef = useRef(0);
  const captureKeyRef = useRef("");
  const outputMuteGainsRef = useRef(new Set<GainNode>());
  const returnSourceDeviceIdsRef = useRef<{ video: string; audio: string }>({ video: "", audio: "" });
  const returnPublishedRef = useRef<{ video?: any; audio?: any }>({});
  const returnPublicationRef = useRef<{ video?: any; audio?: any }>({});
  const streamRelay = useStudioStreamRelay({ roomName, clientId: studioClientId, epoch: studioEpoch, enabled: studioRole === "primary" && onAir, audioTrack: returnPublishedRef.current.audio?.mediaStreamTrack, videoTrack: returnPublishedRef.current.video?.mediaStreamTrack, fps: returnFps, bitrateKbps: returnBitrate, videoCodec: returnVideoCodec });
  const streamRelayRef = useRef(streamRelay);
  streamRelayRef.current = streamRelay;
  const sessionTransfer = useSessionTransfer({
    studioId, room: roomName, token: sessionToken, clientId: studioClientId, canActivate: studioRole === "primary",
    snapshot: async () => {
      const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => [] as MediaDeviceInfo[]) || [];
      const labelFor = (kind: MediaDeviceKind, id: string) => devices.find(device => device.kind === kind && device.deviceId === id)?.label;
      return { role: "studio", studioId, room: roomName, sourceOrigin: window.location.origin, settings: {
        fps: returnFps, bitrate: returnBitrate, videoCodec: returnVideoCodec, simulcast: returnSimulcast, gain: returnGain, outputMuted, videoSource, onAir, returnActive,
        videoLabel: labelFor("videoinput", returnVideoDevice || returnSourceDeviceIdsRef.current.video),
        audioLabel: labelFor("audioinput", returnAudioDevice || returnSourceDeviceIdsRef.current.audio),
        outputLabel: returnOutputDevice === "default" ? undefined : labelFor("audiooutput", returnOutputDevice),
      } };
    },
    beforeHandoff: async () => {
      // This callback runs only after the target ticket and origin are validated.
      transferLeavingRef.current = true;
      if (studioRoleRef.current === "primary" && studioClientId) {
        try {
          await fetch("/api/studio-control", {
            method: "POST",
            headers: { "content-type": "application/json", ...(sessionToken ? { authorization: `Bearer ${sessionHttpBearer(sessionToken)}` } : {}) },
            body: JSON.stringify({ action: "release", studioId, room: roomName, clientId: studioClientId, epoch: studioEpoch }),
            signal: AbortSignal.timeout(1000),
          });
        } catch { /* An unavailable source must not prevent emergency handoff. */ }
      }
      await room.disconnect();
    },
  });


  useEffect(() => {
    returnBitrateHistoryRef.current = [];
    bitrateSampleAtRef.current = 0;
    returnSenderStatsRef.current = createStudioSenderStatsState();
    localOutboundRef.current = null;
    remoteActualRef.current = null;
    setLocalOutboundSample(null);
    setRemoteActual(null);
  }, [roomName, studioEpoch, studioRole]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopTelemetry: (() => void) | undefined;
    let releaseClientLock: (() => void) | undefined;
    let ownedLease: { clientId: string; epoch: number } | undefined;
    const releaseLease = async () => {
      if (!ownedLease) return;
      const lease = ownedLease; ownedLease = undefined;
      // keepalive lets the authenticated same-origin request finish on window close.
      await fetch("/api/studio-control", { method: "POST", keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "release", studioId, room: roomName, ...lease }) }).catch(() => undefined);
    };
    const pageHide = (event: PageTransitionEvent) => { if (!event.persisted) void releaseLease(); };
    const desktopWindow = window as Window & { __castlinkReleaseStudioControl?: () => Promise<void> };
    desktopWindow.__castlinkReleaseStudioControl = releaseLease;
    window.addEventListener("pagehide", pageHide);
    setSessionToken(undefined);
    onAirRef.current = false;
    setOnAir(false);
    setReturnActive(false);
    previewReadyRef.current = false;
    setPreviewReady(false);
    setOnAirStatus("OFF AIR");
    returnPublishedRef.current = {};
    returnPublicationRef.current = {};
    setGuests([]);
    guestCameraOutboundRef.current = {};
    const previous = new Map<string, { bytes: number; ts: number }>();
    const guestReceiveCounters: GuestReceiveCounters = new WeakMap();
    const guestNetworkStats = new WeakMap<object, { sid: string; state: GuestNetworkStatsState; sampledAt: { current: number } }>();
    const guestStatsTimes = new WeakMap<object, { current: number }>();
    const guestUplinkSequences = new Map<string, { sid: string; sequence: number }>();

    let refreshBusy = false;
    const refresh = async () => {
      if (cancelled || refreshBusy) return;
      refreshBusy = true;
      try {
      const stillPrimaryOnAir = () => !cancelled && studioRoleRef.current === "primary" && onAirRef.current;
      if (studioRoleRef.current === "primary" && onAirRef.current) {
        const localPubs = Array.from(room.localParticipant.trackPublications.values()) as any[];
        const videoPubNow = returnPublicationRef.current.video || localPubs.find((p:any) => p.kind === Track.Kind.Video);
        const audioPubNow = returnPublicationRef.current.audio || localPubs.find((p:any) => p.kind === Track.Kind.Audio);
        const videoTrack = returnPublishedRef.current.video || videoPubNow?.track;
        const audioTrack = returnPublishedRef.current.audio || audioPubNow?.track;
        if (videoTrack) returnPublishedRef.current.video = videoTrack;
        if (audioTrack) returnPublishedRef.current.audio = audioTrack;
        const state = returnSenderStatsRef.current;
        const measured = await sampleStudioSenderStats(state, videoTrack, audioTrack);
        if (!stillPrimaryOnAir() || returnSenderStatsRef.current !== state) return;
        if (measured) {
          const history = recordReturnBitrate(measured.metrics.videoKbps) || returnBitrateHistoryRef.current;
          const sample = createStudioOutboundSample(measured.metrics, history, Date.now());
          localOutboundRef.current = sample;
          setLocalOutboundSample(sample);
        }
      } else if (!cancelled && studioRoleRef.current === "primary") {
        const history = recordReturnBitrate(0) || returnBitrateHistoryRef.current;
        const sample = createStudioOutboundSample({ resolution: "—", videoKbps: 0, audioKbps: 0, fps: 0 }, history, Date.now());
        localOutboundRef.current = sample;
        setLocalOutboundSample(sample);
      }
      const rows: GuestStat[] = [];
      for (const participant of room.remoteParticipants.values()) {
        if (!participant.identity.startsWith("guest-")) continue;
        const cameraPub = participant.getTrackPublication(Track.Source.Camera) as RemoteTrackPublication | undefined;
        const micPub = participant.getTrackPublication(Track.Source.Microphone) as RemoteTrackPublication | undefined;
        let resolution = "—";
        let bitrateKbps = 0;
        let receiveVideoKbps: number | null = null;
        let receiveAudioKbps: number | null = null;
        let networkOwner = guestNetworkStats.get(participant);
        if (!networkOwner || networkOwner.sid !== participant.sid) {
          networkOwner = { sid: participant.sid, state: createGuestNetworkStatsState(), sampledAt: { current: 0 } };
          guestNetworkStats.set(participant, networkOwner);
        }
        // Keep camera diagnostics authoritative; use audio only without an active camera track.
        const networkKind = cameraPub?.track && !cameraPub.isMuted ? "video" : "audio";
        const networkPub = networkKind === "video" ? cameraPub : micPub;
        const networkSource = networkKind === "video" ? Track.Source.Camera : Track.Source.Microphone;
        let networkTrack: object | undefined;
        let networkReport: RTCStatsReport | undefined;

        if (cameraPub?.track) {
          const cameraTrack = cameraPub.track;
          const report = await readTrackStats(cameraTrack, "getRTCStatsReport").catch(() => undefined);
          const cameraCurrent = cameraPub.track === cameraTrack && !cameraPub.isMuted && participant.getTrackPublication(Track.Source.Camera) === cameraPub;
          if (cameraCurrent) {
            receiveVideoKbps = readGuestReceiveBitrate(guestReceiveCounters, cameraTrack, report, "video");
            if (networkKind === "video" && room.state === "connected") { networkTrack = cameraTrack; networkReport = report; }
          }
          else guestReceiveCounters.delete(cameraTrack);
          report?.forEach((stat: any) => {
            if (stat.type === "inbound-rtp" && stat.kind === "video") {
              if (stat.frameWidth && stat.frameHeight) resolution = `${stat.frameWidth}×${stat.frameHeight}`;
              const prev = previous.get(participant.identity);
              if (prev && stat.timestamp > prev.ts) {
                bitrateKbps = Math.max(0, Math.round(((stat.bytesReceived - prev.bytes) * 8) / (stat.timestamp - prev.ts)));
              }
              previous.set(participant.identity, { bytes: stat.bytesReceived || 0, ts: stat.timestamp });
            }
          });
        }

        if (micPub?.track) {
          const micTrack = micPub.track;
          if (!micPub.isMuted) {
            const report = await readTrackStats(micTrack, "getRTCStatsReport").catch(() => undefined);
            if (micPub.track === micTrack && !micPub.isMuted && participant.getTrackPublication(Track.Source.Microphone) === micPub) {
              receiveAudioKbps = readGuestReceiveBitrate(guestReceiveCounters, micTrack, report, "audio");
              if (networkKind === "audio" && room.state === "connected") { networkTrack = micTrack; networkReport = report; }
            } else guestReceiveCounters.delete(micTrack);
          } else guestReceiveCounters.delete(micTrack);
        }

        // Media reports can finish after a departure, rejoin or publication change.
        if (participant.sid !== networkOwner.sid || room.remoteParticipants.get(participant.identity) !== participant) return;
        const activeCamera = participant.getTrackPublication(Track.Source.Camera);
        if (networkPub?.isMuted || networkPub?.track !== networkTrack || participant.getTrackPublication(networkSource) !== networkPub ||
            room.state !== "connected" || (networkKind === "audio" && activeCamera?.track && !activeCamera.isMuted)) {
          networkTrack = undefined;
          networkReport = undefined;
        }
        const network = sampleGuestNetworkStats(networkOwner.state, networkTrack, networkReport, Date.now(), networkKind);
        networkOwner.sampledAt.current = networkOwner.state.freshAt ?? 0;
        const networkMeasured = network.stability !== null;
        const stability = network.stability ?? "Хорошая";

        // Refresh expiry without replacing an otherwise unchanged guest row.
        const statsSampledAtRef = guestStatsTimes.get(participant) || { current: 0 };
        guestStatsTimes.set(participant, statsSampledAtRef);
        if (receiveVideoKbps !== null || receiveAudioKbps !== null) statsSampledAtRef.current = Date.now();

        rows.push({
          identity: participant.identity,
          participantSid: participant.sid,
          cameraSid: cameraPub?.trackSid,
          microphoneSid: micPub?.trackSid,
          name: participant.name || participant.identity.replace(/^guest-/, ""),
          resolution,
          bitrateKbps,
          receiveVideoKbps,
          receiveAudioKbps,
          statsSampledAtRef,
          networkSampledAtRef: networkOwner.sampledAt,
          networkMeasured,
          roomSendBitrateKbps: freshGuestCameraOutboundBitrate(guestCameraOutboundRef.current[participant.identity]?.sid === participant.sid ? guestCameraOutboundRef.current[participant.identity] : undefined),
          packetLoss: network.currentLoss?.packets ?? 0,
          currentLoss: network.currentLoss,
          totalLoss: network.totalLoss,
          uplink: freshGuestUplink(guestCameraOutboundRef.current[participant.identity]?.sid === participant.sid ? guestCameraOutboundRef.current[participant.identity] : undefined),
          jitterMs: network.jitterMs,
          rttMs: network.rttMs,
          stability,
          camera: !!cameraPub && !cameraPub.isMuted,
          microphone: !!micPub && !micPub.isMuted,
          microphoneTrack: micPub?.track as RemoteAudioTrack | undefined,
          cameraDevice: clientInfoRef.current[participant.identity]?.camera,
          cpu: clientInfoRef.current[participant.identity]?.cpu,
          gpu: clientInfoRef.current[participant.identity]?.gpu,
          platform: clientInfoRef.current[participant.identity]?.platform,
          sampleRate: clientInfoRef.current[participant.identity]?.sampleRate,
        });
      }
      if (!cancelled) {
        const unique = Array.from(
          new Map(
            rows
              .filter(row => room.remoteParticipants.has(row.identity))
              .map(row => [row.identity, row])
          ).values()
        );
        setGuests(current => {
          const unchanged = current.length === unique.length && unique.every((guest, index) =>
            Object.entries(guest).every(([key, value]) => {
              if (key === "currentLoss" || key === "totalLoss") {
                const before = current[index][key], next = value as PacketLoss | null;
                return before?.packets === next?.packets && before?.percent === next?.percent;
              }
              return current[index][key as keyof GuestStat] === value;
            }));
          return unchanged ? current : unique;
        });
      }
      } catch {
        // Leave the last real sample to age out; telemetry must not interrupt media.
      } finally { refreshBusy = false; }
    };
    refreshRef.current = refresh;

    (async () => {
      try {
        const client = await acquireStudioClientId(studioId);
        releaseClientLock = client.release;
        if (cancelled) { releaseClientLock(); return; }
        const clientId = client.clientId;
        setStudioClientId(clientId);
        const joinResponse = await fetch("/api/studio-control", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "join", studioId, room: roomName, clientId }) });
        const joined = await readControlResponse(joinResponse, "Не удалось определить роль Studio Panel");
        if (joined.role === "primary") ownedLease = { clientId, epoch: Number(joined.epoch) };
        if (cancelled) { void releaseLease(); return; }
        const joinedRole = joined.role === "moderator" ? "moderator" : "primary";
        studioRoleRef.current = joinedRole;
        setStudioRole(joinedRole);
        setStudioEpoch(Number(joined.epoch || 0));
        controlRevisionRef.current = Number(joined.revision || 0);
        appliedRevisionRef.current = Number(joined.revision || 0);
        deviceRevisionRef.current = Number(joined.desired?.deviceRevision || 0);
        setRemoteDesired(joined.desired);
        studioPrimaryOnlineRef.current = Boolean(joined.primaryOnline);
        setStudioPrimaryOnline(Boolean(joined.primaryOnline));
        setCanClaimStudio(joined.canClaim === true);
        if (!transferSnapshot && joined.desired && typeof joined.desired === "object") {
          if (Number.isFinite(Number(joined.desired.fps)) && STUDIO_FRAME_RATES.includes(Number(joined.desired.fps) as StudioFrameRate)) { setReturnFps(Number(joined.desired.fps) as StudioFrameRate); setPreviewFps(Number(joined.desired.fps) as StudioFrameRate); }
          if (isValidStudioVideoBitrateKbps(Number(joined.desired.bitrate))) setReturnBitrate(Number(joined.desired.bitrate));
          if (isStudioVideoCodec(joined.desired.videoCodec)) { returnVideoCodecRef.current = joined.desired.videoCodec; setReturnVideoCodec(joined.desired.videoCodec); }
          if (typeof joined.desired.simulcast === "boolean") { returnSimulcastRef.current = joined.desired.simulcast; setReturnSimulcast(joined.desired.simulcast); }
          if (Number.isFinite(Number(joined.desired.gain))) setReturnGain(Number(joined.desired.gain));
          setOutputMuted(joined.desired.outputMuted === true); setVideoSource(joined.desired.videoSource === "black" ? "black" : "camera");
          if (joined.role === "moderator" && typeof joined.desired.preview === "boolean") setReturnActive(joined.desired.preview);
          if (joined.role === "moderator" && typeof joined.actual?.onAir === "boolean") { setOnAir(Boolean(joined.actual.onAir)); onAirRef.current = Boolean(joined.actual.onAir); }
          else if (joined.role === "moderator" && typeof joined.desired.onAir === "boolean") setOnAir(Boolean(joined.desired.onAir));
          if (joined.role === "primary") { setReturnActive(false); setOnAir(false); onAirRef.current = false; }
        }
        const response = await fetch(`/api/token?studioId=${encodeURIComponent(studioId)}&room=${encodeURIComponent(roomName)}&role=${joined.role === "moderator" ? "studio-moderator" : "studio-panel"}&clientId=${encodeURIComponent(clientId)}${joined.role === "primary" ? `&epoch=${encodeURIComponent(String(joined.epoch || 0))}` : ""}`);
        if (!response.ok) throw new Error(await response.text());
        const { token } = await response.json();
        if (cancelled) return;
        await room.connect(getLiveKitUrl(), token);
        if (cancelled) { room.disconnect(); return; }
        connectedStudioRoomRef.current = room;
        setSessionToken(token);
        if (transferSnapshot?.role === "studio" && joined.role === "primary") {
          const restoreResponse = await fetch("/api/studio-control", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "command", studioId, room: roomName, clientId, epoch: Number(joined.epoch || 0), patch: { fps: returnFpsRef.current, bitrate: returnBitrateRef.current, videoCodec: returnVideoCodecRef.current, simulcast: returnSimulcastRef.current, gain: returnGainRef.current, outputMuted: outputMutedRef.current, videoSource: videoSourceRef.current, preview: false, onAir: false } }) });
          try { await readControlResponse(restoreResponse, "Не удалось передать настройки переноса основной студии"); }
          catch (error) { if (!cancelled) setStudioControlError(error instanceof Error ? error.message : "Не удалось передать настройки переноса основной студии"); }
        }
        stopTelemetry = startRoomTelemetry(room, roomName, token, { clientId, epoch: Number(joined.epoch || 0), role: joined.role === "moderator" ? "studio-moderator" : "studio-panel" }, "", undefined, (): StudioMediaDiagnostic => {
          const describe = (track?: MediaStreamTrack) => ({ present: Boolean(track), readyState: track?.readyState ?? null, muted: track?.muted ?? null, enabled: track?.enabled ?? null });
          const contextState = returnAudioContextRef.current?.state as string | undefined;
          return { onAir: onAirRef.current, preview: returnActiveRef.current, source: captureInputsRef.current?.source ?? videoSourceRef.current,
            audioContextState: contextState === "running" || contextState === "suspended" || contextState === "closed" || contextState === "interrupted" ? contextState : "unknown",
            video: describe(returnRawStreamRef.current?.getVideoTracks()[0]), audio: describe(returnRawStreamRef.current?.getAudioTracks()[0]),
            videoPublished: Boolean(room.localParticipant.getTrackPublication(Track.Source.Camera)?.track),
            audioPublished: Boolean(room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track) };
        }, () => [...room.remoteParticipants.values()].filter(p => p.identity.startsWith("guest-")).slice(0,32).map(p => ({guest:p.identity,sample:transportSnapshot(room,p.identity,{video:selectedVideo(room,p.identity),audio:!!hybridAudioRef.current[p.identity]})})));
        if (!cancelled) setStatus("Онлайн");
        timer = setInterval(() => void refresh(), 2000);
        void refresh();
      } catch (error) {
        if (!cancelled) setStatus(error instanceof Error ? error.message : "Ошибка подключения");
      }
    })();

    const update = () => void refresh();
    const onData = (payload: Uint8Array, participant?: { identity: string; metadata?: string; sid?: string }, _kind?: unknown, topic?: string) => {
      if (topic === GUEST_CAMERA_OUTBOUND_TOPIC && participant) {
        const sample = parseGuestCameraOutbound(payload, participant);
        if (sample && participant.sid && room.remoteParticipants.get(participant.identity)?.sid === participant.sid) {
          const previous = guestCameraOutboundRef.current[participant.identity];
          const sameSession = previous?.sid === participant.sid;
          const watermark = guestUplinkSequences.get(participant.identity);
          if (sample.uplink && watermark?.sid === participant.sid && sample.uplinkSequence! <= watermark.sequence) return;
          if (sample.uplink) guestUplinkSequences.set(participant.identity, { sid: participant.sid, sequence: sample.uplinkSequence! });
          guestCameraOutboundRef.current[participant.identity] = { ...sample, receivedAt: Date.now(), sid: participant.sid,
            uplinkSequence: sample.uplink ? sample.uplinkSequence : sameSession ? previous.uplinkSequence : undefined,
            uplink: sample.uplink ?? (sameSession ? previous.uplink : undefined),
            uplinkReceivedAt: sample.uplink ? Date.now() : sameSession ? previous.uplinkReceivedAt ?? previous.receivedAt : undefined };
        }
        return;
      }
      if (topic !== "studiolink-client-info" || !participant) return;
      const info = parseGuestClientInfo(payload, participant.identity, participant.metadata);
      if (!info) return;
      clientInfoRef.current[participant.identity] = info; void refresh();
    };
    const unbindRoomLifecycle = bindStudioRoomLifecycle(room, {
      onUpdate: update,
      onParticipantDeparted: (identity: string) => {
        setGuests(current => current.some(g => g.identity === identity) ? current.filter(g => g.identity !== identity) : current);
        delete clientInfoRef.current[identity];
        delete guestCameraOutboundRef.current[identity];
        update();
      },
      onDataReceived: onData,
    });
    const clearGuestCameraOutbound = () => {
      guestCameraOutboundRef.current = {};
      setGuests(current => current.some(guest => guest.roomSendBitrateKbps != null || guest.uplink !== undefined)
        ? current.map(guest => guest.roomSendBitrateKbps == null && guest.uplink === undefined ? guest : { ...guest, roomSendBitrateKbps: null, uplink: undefined })
        : current);
    };
    const outboundResetEvents = [RoomEvent.Reconnecting, RoomEvent.SignalReconnecting, RoomEvent.Reconnected, RoomEvent.Disconnected];
    outboundResetEvents.forEach(event => room.on(event, clearGuestCameraOutbound));

    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", pageHide);
      if (desktopWindow.__castlinkReleaseStudioControl === releaseLease) delete desktopWindow.__castlinkReleaseStudioControl;
      void releaseLease();
      outboundResetEvents.forEach(event => room.off(event, clearGuestCameraOutbound));
      guestCameraOutboundRef.current = {};
      if (connectedStudioRoomRef.current === room) connectedStudioRoomRef.current = null;
      releaseClientLock?.();
      if (timer) clearInterval(timer);
      stopTelemetry?.();
      unbindRoomLifecycle();
    };
  }, [room, roomName]);

  // Preparing a replacement never disposes the capture currently feeding LiveKit.
  // All capture and publication changes share the ON AIR queue.
  const prepareReturnCapture = async (choices = selectedDevicesRef.current) => {
    if (studioRoleRef.current !== "primary" || connectedStudioRoomRef.current !== room || transferLeavingRef.current) throw new Error("Основная студия не подключена.");
    const fps = returnFpsRef.current;
    const key = JSON.stringify([choices.videoDeviceId, choices.audioDeviceId, videoSourceRef.current, fps]);
    if (captureKeyRef.current === key && returnStreamRef.current?.getTracks().every(track => track.readyState === "live")) return;
    const generation = captureGenerationRef.current;
    let ctx: AudioContext | undefined;
    let analyser: AnalyserNode | undefined;
    let captured: MediaStream | undefined;
    let processed: MediaStream | undefined;
    let monitorStream: MediaStream | undefined;
    let black: ReturnType<typeof createBlackStudioVideo> | undefined;
    let outputGain: GainNode | undefined;
    const dispose = () => {
      if (outputGain) outputMuteGainsRef.current.delete(outputGain);
      if (returnAnalyserRef.current === analyser) returnAnalyserRef.current = undefined;
      captured?.getTracks().forEach(track => track.stop());
      processed?.getTracks().forEach(track => track.stop());
      monitorStream?.getTracks().forEach(track => track.stop());
      black?.stop();
      void ctx?.close().catch(() => undefined);
    };
    try {
      previewDeviceErrorRef.current = "";
      const previousInputs = captureInputsRef.current;
      const oldVideo = returnRawStreamRef.current?.getVideoTracks()[0];
      const oldAudio = returnRawStreamRef.current?.getAudioTracks()[0];
      const reuseVideo = videoSourceRef.current === "camera" && previousInputs?.source === "camera" && previousInputs.videoDeviceId === choices.videoDeviceId && previousInputs.fps === fps && oldVideo?.readyState === "live";
      const reuseAudio = previousInputs?.audioDeviceId === choices.audioDeviceId && oldAudio?.readyState === "live";
      const constraints = studioCaptureConstraints(videoSourceRef.current, choices.videoDeviceId, choices.audioDeviceId, fps);
      if (reuseVideo) constraints.video = false;
      if (reuseAudio) constraints.audio = false;
      const stream = constraints.video || constraints.audio ? await navigator.mediaDevices.getUserMedia(constraints) : new MediaStream();
      captured = new MediaStream(stream.getTracks());
      if (reuseVideo && oldVideo) { const clone = oldVideo.clone(); stream.addTrack(clone); captured.addTrack(clone); }
      if (reuseAudio && oldAudio) { const clone = oldAudio.clone(); stream.addTrack(clone); captured.addTrack(clone); }
      if (videoSourceRef.current === "black") { black = createBlackStudioVideo(fps); stream.addTrack(black.track); captured.addTrack(black.track); }
      const sourceDevices = { video: stream.getVideoTracks()[0]?.getSettings().deviceId || "", audio: stream.getAudioTracks()[0]?.getSettings().deviceId || "" };
      const devices = await navigator.mediaDevices.enumerateDevices();
      ctx = new AudioContext();
      // Camera preview is muted and must not wait for browser audio unlock.
      void ctx.resume().catch(() => undefined);
      analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
      const source = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      const gain = ctx.createGain(); gain.gain.value = returnGainRef.current / 100;
      source.connect(gain);
      const monitor = ctx.createMediaStreamDestination(); monitorStream = monitor.stream;
      const output = connectStudioOutputAudio(ctx, gain, analyser, monitor, outputMutedRef.current);
      outputGain = output.gain;
      outputMuteGainsRef.current.add(output.gain);
      processed = output.stream;
      stream.removeTrack(stream.getAudioTracks()[0]); stream.addTrack(output.stream.getAudioTracks()[0]);
      if (generation !== captureGenerationRef.current || studioRoleRef.current !== "primary") throw new Error("Основная студия не подключена.");
      if (onAirRef.current) {
        await resumeStudioReturnAudio(ctx);
        if (generation !== captureGenerationRef.current || studioRoleRef.current !== "primary") throw new Error("Основная студия не подключена.");
        await replaceStudioPublishedTracks(returnPublishedRef.current, stream);
      }
      if (generation !== captureGenerationRef.current || studioRoleRef.current !== "primary") throw new Error("Основная студия не подключена.");
      const previousDispose = captureDisposeRef.current;
      captureDisposeRef.current = dispose;
      returnAudioContextRef.current = ctx;
      returnAnalyserRef.current = analyser;
      captureKeyRef.current = key;
      returnStreamRef.current = stream;
      returnRawStreamRef.current = captured;
      captureInputsRef.current = { videoDeviceId: choices.videoDeviceId, audioDeviceId: choices.audioDeviceId, source: videoSourceRef.current, fps };
      returnSourceDeviceIdsRef.current = sourceDevices;
      gain.gain.value = returnGainRef.current / 100;
      output.gain.gain.value = outputMutedRef.current ? 0 : 1;
      returnGainNodeRef.current = gain;
      outputMuteGainRef.current = output.gain;
      returnPreviewStreamRef.current = new MediaStream([...stream.getVideoTracks(), ...monitor.stream.getAudioTracks()]);
      if (returnVideoRef.current) {
        returnVideoRef.current.srcObject = returnPreviewStreamRef.current;
        void returnVideoRef.current.play().catch(() => undefined);
      }
      setReturnDevices(devices);
      previewReadyRef.current = true; setPreviewReady(true);
      setPreviewCaptureError("");
      previousDispose?.();
    } catch (error) {
      if (error instanceof StudioTrackRollbackError) {
        // A failed rollback can leave either sender on the replacement. Stop the
        // uncertain publications explicitly before disposing their capture graph.
        onAirRef.current = false; setOnAir(false); setOnAirStatus("OFF AIR");
        const published = Object.values(returnPublishedRef.current).filter(Boolean) as Array<LocalVideoTrack | LocalAudioTrack>;
        returnPublishedRef.current = {}; returnPublicationRef.current = {};
        for (const track of published) { track.mediaStreamTrack.enabled = false; track.stop(); }
        await Promise.all(published.map(track => room.localParticipant.unpublishTrack(track, false).catch(() => undefined)));
        await persistControlPatch({ onAir: false }).catch(() => undefined);
      }
      dispose();
      previewDeviceErrorRef.current = error instanceof DOMException && error.name === "OverconstrainedError" ? "Источник не поддерживает 1920×1080. Выберите Full HD камеру или настройте выход источника на 1920×1080." : error instanceof Error ? error.message : "Не удалось открыть устройства Studio Return";
      if (generation === captureGenerationRef.current && studioRoleRef.current === "primary" && connectedStudioRoomRef.current === room) setPreviewCaptureError(previewDeviceErrorRef.current);
      throw error;
    }
  };
  const stopReturnCapture = () => {
    captureGenerationRef.current += 1;
    captureDisposeRef.current?.(); captureDisposeRef.current = undefined;
    returnAudioContextRef.current = undefined;
    captureKeyRef.current = "";
    outputMuteGainRef.current = undefined; returnGainNodeRef.current = undefined;
    returnStreamRef.current = undefined; returnPreviewStreamRef.current = undefined; returnRawStreamRef.current = undefined; captureInputsRef.current = undefined;
    if (returnVideoRef.current) returnVideoRef.current.srcObject = null;
    previewReadyRef.current = false; setPreviewReady(false);
  };
  useEffect(() => {
    const disconnected = () => {
      if (connectedStudioRoomRef.current === room) connectedStudioRoomRef.current = null;
      returnActiveRef.current = false; setReturnActive(false);
      onAirRef.current = false; setOnAir(false);
      stopReturnCapture();
    };
    room.on(RoomEvent.Disconnected, disconnected);
    return () => { room.off(RoomEvent.Disconnected, disconnected); stopReturnCapture(); };
  }, [room, studioRole]);
  useEffect(() => {
    if (studioRole !== "primary" || !sessionToken || !studioClientId || connectedStudioRoomRef.current !== room || !previewRestoreReady || transferLeavingRef.current) {
      if (!onAirRef.current) stopReturnCapture();
      return;
    }
    // One automatic attempt per session/source choice. Failure does not change
    // these dependencies; only an explicit retry or device change retries it.
    returnActiveRef.current = true;
    setReturnActive(true);
    let cancelled = false;
    const run = async () => {
      if (cancelled || studioRoleRef.current !== "primary" || connectedStudioRoomRef.current !== room || transferLeavingRef.current) return;
      setPreviewCaptureError("");
      try {
        await prepareReturnCapture();
        if (!cancelled) setPreviewCaptureError("");
      } catch (error) {
        if (!cancelled) {
          const message = previewDeviceErrorRef.current || (error instanceof Error ? error.message : "Не удалось открыть устройства Studio Return");
          setPreviewCaptureError(message);
          setOnAirStatus(message);
        }
      }
    };
    const next = airRequestQueueRef.current.catch(() => undefined).then(run);
    airRequestQueueRef.current = next;
    return () => { cancelled = true; };
  }, [room, studioRole, sessionToken, studioClientId, studioEpoch, previewRestoreReady, returnVideoDevice, returnAudioDevice, previewFps, videoSource, previewRetry]);
  useEffect(() => {
    if (studioRole === "primary") saveStudioDeviceChoices(studioDeviceStorage(), studioId, selectedDevicesRef.current);
  }, [studioId, studioRole, returnVideoDevice, returnAudioDevice, returnOutputDevice]);
  const changeInputDevices = (patch: Partial<StudioDeviceChoices>, explicitSelection = false) => {
    const run = async () => {
      if (studioRoleRef.current !== "primary") throw new Error("Основная студия не подключена.");
      const choices = { ...selectedDevicesRef.current, ...patch };
      if (explicitSelection && !previewRestoreReady) {
        if (patch.videoDeviceId !== undefined) explicitRestoreDevicesRef.current.video = true;
        if (patch.audioDeviceId !== undefined) explicitRestoreDevicesRef.current.audio = true;
      }
      deviceBusyRef.current = true;
      try {
        if (returnActiveRef.current || onAirRef.current) await prepareReturnCapture(choices);
        selectedDevicesRef.current = choices;
        setReturnVideoDevice(choices.videoDeviceId); setReturnAudioDevice(choices.audioDeviceId);
        const explicitSystemVideo = explicitRestoreDevicesRef.current.video && (!choices.videoDeviceId || choices.videoDeviceId === "default");
        const explicitSystemAudio = explicitRestoreDevicesRef.current.audio && (!choices.audioDeviceId || choices.audioDeviceId === "default");
        const videoReady = videoSourceRef.current === "black" || explicitSystemVideo || returnDevicesRef.current.some(device => device.kind === "videoinput" && device.deviceId === choices.videoDeviceId);
        const audioReady = explicitSystemAudio || returnDevicesRef.current.some(device => device.kind === "audioinput" && device.deviceId === choices.audioDeviceId);
        if (!previewRestoreReady && videoReady && audioReady) setPreviewRestoreReady(true);
        deviceErrorRef.current = "";
      } catch (error) {
        deviceErrorRef.current = error instanceof Error ? error.message : "Не удалось выбрать устройство основной студии";
        throw error;
      } finally { deviceBusyRef.current = false; }
    };
    const next = airRequestQueueRef.current.catch(() => undefined).then(run);
    airRequestQueueRef.current = next.catch(() => undefined);
    return next;
  };

  useEffect(() => { if (returnGainNodeRef.current) returnGainNodeRef.current.gain.value = returnGain / 100; }, [returnGain]);
  useEffect(() => {
    let active = true;
    navigator.mediaDevices?.enumerateDevices().then(devices => { if (active) setReturnDevices(devices); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const video = returnVideoRef.current;
    if (video) {
      video.muted = studioRole === "moderator" || !returnMonitor.audio; video.volume = returnMonitor.volume / 100;
      if (studioRole === "primary" && returnPreviewStreamRef.current) { video.srcObject = returnPreviewStreamRef.current; void video.play().catch(() => undefined); }
    }
  }, [returnMonitor, returnActive, studioRole]);
  useEffect(() => {
    if (studioRole !== "moderator") return;
    const attach = () => {
      const element = returnVideoRef.current;
      const track = room.remoteParticipants.get("studio-panel-main")?.getTrackPublication(Track.Source.Camera)?.track;
      if (element && track) { track.detach(element); track.attach(element); }
      else if (element) element.srcObject = null;
    };
    const events = [RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackUnpublished, RoomEvent.ParticipantDisconnected];
    events.forEach(event => room.on(event, attach)); attach();
    return () => { const element = returnVideoRef.current; if (element) { room.remoteParticipants.get("studio-panel-main")?.getTrackPublication(Track.Source.Camera)?.track?.detach(element); element.srcObject = null; } events.forEach(event => room.off(event, attach)); };
  }, [room, studioRole, returnActive, onAir, returnMonitorVisible]);

  const toggleOnAir = (nextOnAir = !onAirRef.current) => {
    const run = async () => {
    if (nextOnAir && studioRoleRef.current !== "primary") return;
    if (nextOnAir && videoModeBusyRef.current) { setOnAirStatus("Дождитесь сохранения видеокодека и режима потока"); return; }
    airBusyRef.current = true;
    setAirBusy(true);
    try {
      if (!nextOnAir) {
        for (const publication of room.localParticipant.trackPublications.values()) {
          if (publication.track && (publication.source === Track.Source.Camera || publication.source === Track.Source.Microphone)) await room.localParticipant.unpublishTrack(publication.track, false);
        }
        returnPublishedRef.current = {};
        returnPublicationRef.current = {};
        returnSenderStatsRef.current = createStudioSenderStatsState();
        onAirRef.current = false;
        setOnAir(false);
        setOnAirStatus("OFF AIR");
        return;
      }
      if (!previewRestoreReady) throw new Error("Параметры комнаты восстановлены. Проверьте источники перед эфиром.");
      if (!previewReadyRef.current || !returnStreamRef.current) await prepareReturnCapture();
      if (returnAudioContextRef.current) await resumeStudioReturnAudio(returnAudioContextRef.current);
      if (studioRoleRef.current !== "primary" || connectedStudioRoomRef.current !== room || transferLeavingRef.current) throw new Error("Основная студия не подключена.");
      returnActiveRef.current = true; setReturnActive(true);
      const stream = returnStreamRef.current;
      if (!stream) throw Error("Дождитесь готовности предпросмотра Studio Return");
      const video = stream.getVideoTracks()[0];
      const audio = stream.getAudioTracks()[0];
      if (!video || !audio || video.readyState !== "live" || audio.readyState !== "live") throw new Error("Нет видео или аудио Studio Return");
      assertStudioVideoCodecSupported(returnVideoCodecRef.current);
      // Lock the saved mode before publication; a concurrent OFF AIR mode change must win or reject this request.
      await persistControlPatch({ onAir: true, preview: true, videoCodec: returnVideoCodecRef.current, simulcast: returnSimulcastRef.current });
      if (studioRoleRef.current !== "primary" || connectedStudioRoomRef.current !== room || transferLeavingRef.current || video.readyState !== "live" || audio.readyState !== "live") throw new Error("Основная студия не подключена.");
      const videoPub = await room.localParticipant.publishTrack(video, studioVideoPublishOptions(returnBitrateRef.current, returnFpsRef.current, returnVideoCodecRef.current, returnSimulcastRef.current));
      assertPublishedStudioVideoCodec(videoPub.videoTrack, returnVideoCodecRef.current);
      const audioPub = await room.localParticipant.publishTrack(audio, { source: Track.Source.Microphone, name: "Studio Return Audio", audioPreset: AudioPresets.musicHighQualityStereo, dtx: false, red: true });
      returnPublicationRef.current = { video: videoPub, audio: audioPub };
      returnPublishedRef.current = { video: videoPub.track, audio: audioPub.track };
      onAirRef.current = true;
      returnSenderStatsRef.current = createStudioSenderStatsState();
      setOnAir(true);
      void refreshRef.current();
      setOnAirStatus("ON AIR");
      studioControlErrorRef.current = "";
      setStudioControlError("");
    } catch (e) {
      console.error("Studio Return publish failed", e);
      for (const publication of room.localParticipant.trackPublications.values()) {
        if (publication.track && (publication.source === Track.Source.Camera || publication.source === Track.Source.Microphone)) await room.localParticipant.unpublishTrack(publication.track, false);
      }
      onAirRef.current = false; setOnAir(false);
      if (nextOnAir) await persistControlPatch({ onAir: false }).catch(() => undefined);
      const message = e instanceof Error ? e.message : "Ошибка публикации";
      setOnAirStatus(message);
      studioControlErrorRef.current = message;
      setStudioControlError(message);
    } finally { airBusyRef.current = false; setAirBusy(false); }
    };
    const next = airRequestQueueRef.current.catch(() => undefined).then(run);
    airRequestQueueRef.current = next;
    return next;
  };
  onAirActionRef.current = toggleOnAir;

  applyQualityRef.current = (fps, bitrate) => {
    const run = async () => {
    const captureTrack = returnStreamRef.current?.getVideoTracks()[0];
    const localTrack = (returnPublicationRef.current.video as any)?.track as LocalVideoTrack | undefined;
    if (studioRole === "primary" && onAirRef.current && (!captureTrack || !localTrack)) throw new Error("Не найден опубликованный видеопоток Studio Return");
    if (studioRole === "primary" && onAirRef.current && localTrack && !localTrack.sender && !localTrack.simulcastCodecs.size) throw new Error("LiveKit не предоставил RTCRtpSender для Studio Return");
    if (studioRole === "primary" && !onAirRef.current) {
      setPreviewFps(fps);
      setReturnFps(fps);
      setReturnBitrate(bitrate);
      return;
    }
    const senders = new Set<RTCRtpSender>();
    if (localTrack?.sender) senders.add(localTrack.sender);
    localTrack?.simulcastCodecs.forEach(info => { if (info.sender) senders.add(info.sender); });
    const previousConstraints = captureTrack?.getConstraints();
    const previousEncodings = new Map<RTCRtpSender, RTCRtpSendParameters>();
    const updated: RTCRtpSender[] = [];
    const previousVideoEncoding = localTrack?.publishOptions?.videoEncoding;
    try {
      if (captureTrack) await captureTrack.applyConstraints({ ...previousConstraints, frameRate: { ideal: fps, max: fps } });
      if (localTrack) {
        if (localTrack.publishOptions) localTrack.publishOptions.videoEncoding = { ...previousVideoEncoding, maxBitrate: bitrate * 1000, maxFramerate: fps };
      }
      for (const sender of senders) {
        const params = sender.getParameters();
        previousEncodings.set(sender, params);
        await applyStudioSenderQuality(sender, bitrate, fps);
        updated.push(sender);
      }
    } catch (error) {
      for (const sender of updated.reverse()) {
        const old = previousEncodings.get(sender);
        if (old) {
          try {
            const fresh = sender.getParameters();
            await sender.setParameters({ ...fresh, encodings: old.encodings, degradationPreference: old.degradationPreference });
          } catch {}
        }
      }
      if (localTrack?.publishOptions) localTrack.publishOptions.videoEncoding = previousVideoEncoding;
      if (captureTrack && previousConstraints) { try { await captureTrack.applyConstraints(previousConstraints); } catch {} }
      throw error;
    }
    setReturnFps(fps);
    setReturnBitrate(bitrate);
    };
    const next = airRequestQueueRef.current.catch(() => undefined).then(run);
    airRequestQueueRef.current = next.catch(() => undefined);
    qualityApplyQueueRef.current = next.catch(() => undefined);
    return next;
  };

  useEffect(() => {
    if (!onAir || studioRole !== "primary") return;
    const timer = setInterval(() => {
      const track = (returnPublicationRef.current.video as any)?.track as LocalVideoTrack | undefined;
      const senders = new Set<RTCRtpSender>();
      if (track?.sender) senders.add(track.sender);
      track?.simulcastCodecs.forEach(info => { if (info.sender) senders.add(info.sender); });
      if (!track || !senders.size) return;
      const next = airRequestQueueRef.current.catch(() => undefined).then(async () => {
        for (const sender of senders) {
          const params = sender.getParameters();
          if (!studioVideoEncodingsMatch(params.encodings || [], returnBitrateRef.current, returnFpsRef.current)) {
            await applyStudioSenderQuality(sender, returnBitrateRef.current, returnFpsRef.current);
          }
        }
      }).catch(error => setStudioControlError(error instanceof Error ? error.message : "Не удалось повторно применить лимиты видеокодировщика"));
      airRequestQueueRef.current = next;
      qualityApplyQueueRef.current = next;
    }, 2000);
    return () => clearInterval(timer);
  }, [onAir, studioRole]);

  const persistControlPatch = (patch: Record<string, unknown>) => {
    if (!studioClientId) return Promise.reject(new Error("Studio Panel ещё подключается"));
    const request = controlRequestRef.current.catch(() => undefined).then(async () => {
      const response = await fetch("/api/studio-control", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "command", studioId, room: roomName, clientId: studioClientId, epoch: studioEpoch, patch }) });
      const data = await readControlResponse(response, "Не удалось отправить команду Studio Panel");
      controlRevisionRef.current = Number(data.revision || controlRevisionRef.current);
    });
    controlRequestRef.current = request.catch(() => undefined);
    return request.catch(error => { setStudioControlError(error instanceof Error ? error.message : "Ошибка общего управления"); throw error; });
  };
  const changeVideoMode = async (patch: { videoCodec?: StudioVideoCodec; simulcast?: boolean }, fromRemote = false) => {
    const codec = patch.videoCodec ?? returnVideoCodecRef.current;
    const simulcast = patch.simulcast ?? returnSimulcastRef.current;
    const changing = codec !== returnVideoCodecRef.current || simulcast !== returnSimulcastRef.current;
    if (changing && (onAirRef.current || airBusyRef.current)) throw new Error("Кодек и режим видеопотока меняются только в OFF AIR.");
    if (!fromRemote && videoModeBusyRef.current) return;
    if (!fromRemote) { videoModeBusyRef.current = true; setVideoModeBusy(true); }
    try {
      if (fromRemote) {
        // Keep the server-selected value visible even when this browser cannot publish it.
        returnVideoCodecRef.current = codec; setReturnVideoCodec(codec);
        returnSimulcastRef.current = simulcast; setReturnSimulcast(simulcast);
      }
      if (studioRoleRef.current === "primary") assertStudioVideoCodecSupported(codec);
      if (!fromRemote) await persistControlPatch(patch);
      returnVideoCodecRef.current = codec; setReturnVideoCodec(codec);
      returnSimulcastRef.current = simulcast; setReturnSimulcast(simulcast);
      if (!fromRemote) setStudioControlError("");
    } finally { if (!fromRemote) { videoModeBusyRef.current = false; setVideoModeBusy(false); } }
  };
  const changeQuality = async (fps: StudioFrameRate, bitrate: number, fromRemote = false) => {
    if (studioRole === "moderator" && !fromRemote) {
      const previous = { fps: returnFpsRef.current, bitrate: returnBitrateRef.current };
      returnFpsRef.current = fps; returnBitrateRef.current = bitrate;
      setReturnFps(fps); setReturnBitrate(bitrate);
      try {
        await persistControlPatch({ fps, bitrate });
        setStudioControlError("");
      } catch {
        if (returnFpsRef.current === fps && returnBitrateRef.current === bitrate) {
          setReturnFps(previous.fps); setReturnBitrate(previous.bitrate);
        }
      }
      return;
    }
    try {
      await applyQualityRef.current(fps, bitrate);
      setStudioControlError("");
      if (!fromRemote) await persistControlPatch({ fps, bitrate });
    } catch (error) {
      setStudioControlError(error instanceof Error ? error.message : "Не удалось изменить качество эфира");
      if (fromRemote) throw error;
    }
  };
  const changeGain = (gain: number, fromRemote = false) => {
    setReturnGain(gain);
    if (studioRole === "primary" || fromRemote) {
      if (returnGainNodeRef.current) returnGainNodeRef.current.gain.value = gain / 100;
    }
    if (!fromRemote) void persistControlPatch({ gain }).catch(() => undefined);
  };
  const changeOutputMuted = async (muted: boolean, fromRemote = false) => {
    if (!fromRemote) await persistControlPatch({ outputMuted: muted });
    outputMutedRef.current = muted; setOutputMuted(muted);
    const gated = muted;
    setRoomScreenShareOutputMuted(room, gated);
    for (const gain of outputMuteGainsRef.current) gain.gain.value = gated ? 0 : 1;
  };
  const changeVideoSource = async (source: StudioVideoSource, fromRemote = false) => {
    if (onAirRef.current || airBusyRef.current) throw new Error("Для смены источника выключите эфир основной студии.");
    if (!fromRemote && videoModeBusyRef.current) return;
    if (!fromRemote) { videoModeBusyRef.current = true; setVideoModeBusy(true); }
    try {
      if (!fromRemote) await persistControlPatch({ videoSource: source });
      if (studioRoleRef.current === "primary" && source !== videoSourceRef.current) { previewReadyRef.current = false; setPreviewReady(false); }
      videoSourceRef.current = source; setVideoSource(source);
    } finally { if (!fromRemote) { videoModeBusyRef.current = false; setVideoModeBusy(false); } }
  };
  const changePreview = (preview: boolean, fromRemote = false) => {
    if (!preview) { previewReadyRef.current = false; setPreviewReady(false); }
    if (studioRole === "primary" || fromRemote) setReturnActive(preview);
    else setReturnActive(preview);
    if (!fromRemote) void persistControlPatch({ preview }).catch(() => undefined);
  };
  const requestOnAir = (next: boolean, fromRemote = false) => {
    // Start browser audio unlock while the ON AIR click still owns activation.
    if (next && !fromRemote && studioRoleRef.current === "primary" && returnAudioContextRef.current) void resumeStudioReturnAudio(returnAudioContextRef.current).catch(error => setStudioControlError(error.message));
    if (studioRole === "moderator" && !fromRemote) {
      void persistControlPatch({ onAir: next }).catch(() => undefined);
      return;
    }
    void toggleOnAir(next).then(() => {
      if (!fromRemote && !next && !onAirRef.current) void persistControlPatch({ onAir: false }).catch(() => undefined);
    });
  };

  useEffect(() => {
    if (!studioClientId || !sessionToken) return;
    setControlPollError("");
    setControlHeartbeatError("");
    let stopped = false;
    let pollTimer: ReturnType<typeof setInterval>;
    let heartbeatTimer: ReturnType<typeof setInterval>;
    let pollInFlight = false;
    let heartbeatInFlight = false;
    const applyDesired = async (desired: Record<string, unknown>, revision: number) => {
      if (videoModeBusyRef.current) return;
      applyingControlRef.current = true;
      try {
        // Apply OFF AIR before a saved mode or device change, including commands accepted during publication.
        if (desired.onAir === false && onAirRef.current) await toggleOnAir(false);
        const deviceRevision = Number(desired.deviceRevision || 0);
        if (deviceRevision > deviceRevisionRef.current) {
          // Consume each device command once; unrelated settings must never replay it.
          deviceRevisionRef.current = deviceRevision;
          deviceErrorRef.current = "";
          try {
            const changesInputs = typeof desired.videoDeviceId === "string" || typeof desired.audioDeviceId === "string";
            if (changesInputs && airBusyRef.current) throw new Error("Дождитесь завершения включения или выключения эфира.");
            const devices = await navigator.mediaDevices.enumerateDevices();
            if (stopped || studioRoleRef.current !== "primary") return;
            setReturnDevices(devices);
            for (const [key, kind] of [["videoDeviceId", "videoinput"], ["audioDeviceId", "audioinput"], ["outputDeviceId", "audiooutput"]] as const) {
              const id = desired[key];
              if (typeof id !== "string") continue;
              const systemOutput = kind === "audiooutput" && id === "default" && "setSinkId" in HTMLMediaElement.prototype;
              if (!systemOutput && !devices.some(device => device.kind === kind && device.deviceId === id)) throw new Error("Выбранное устройство отключено от основной студии. Обновите список и повторите выбор.");
            }
            // Recheck after enumeration: an ON AIR click may have happened while awaiting it.
            if (changesInputs && airBusyRef.current) throw new Error("Дождитесь завершения включения или выключения эфира.");
            const inputsChanged = (typeof desired.videoDeviceId === "string" && desired.videoDeviceId !== selectedDevicesRef.current.videoDeviceId) || (typeof desired.audioDeviceId === "string" && desired.audioDeviceId !== selectedDevicesRef.current.audioDeviceId);
            if (inputsChanged) await changeInputDevices({
              ...(typeof desired.videoDeviceId === "string" ? { videoDeviceId: desired.videoDeviceId } : {}),
              ...(typeof desired.audioDeviceId === "string" ? { audioDeviceId: desired.audioDeviceId } : {}),
            });
            if (typeof desired.outputDeviceId === "string") {
              if (!("setSinkId" in HTMLMediaElement.prototype)) throw new Error("Браузер основной студии не поддерживает выбор динамиков.");
              deviceBusyRef.current = true;
              setReturnOutputDevice(desired.outputDeviceId);
              setOutputRequestKey(key => key + 1);
            }
          } catch (error) { deviceErrorRef.current = error instanceof Error ? error.message : "Не удалось выбрать устройство основной студии"; }
        }
        await changeVideoMode({ videoCodec: isStudioVideoCodec(desired.videoCodec) ? desired.videoCodec : DEFAULT_STUDIO_VIDEO_CODEC, simulcast: typeof desired.simulcast === "boolean" ? desired.simulcast : true }, true);
        const nextFps = STUDIO_FRAME_RATES.includes(Number(desired.fps) as StudioFrameRate) ? Number(desired.fps) as StudioFrameRate : returnFpsRef.current;
        const nextBitrate = isValidStudioVideoBitrateKbps(Number(desired.bitrate)) ? Number(desired.bitrate) : returnBitrateRef.current;
        if (nextFps !== returnFpsRef.current || nextBitrate !== returnBitrateRef.current) await changeQuality(nextFps, nextBitrate, true);
        if (Number.isFinite(Number(desired.gain)) && Number(desired.gain) !== returnGainRef.current) changeGain(Number(desired.gain), true);
        if (typeof desired.outputMuted === "boolean" && desired.outputMuted !== outputMutedRef.current) await changeOutputMuted(desired.outputMuted, true);
        if ((desired.videoSource === "camera" || desired.videoSource === "black") && desired.videoSource !== videoSourceRef.current) await changeVideoSource(desired.videoSource, true);
        // Primary preview is automatic; a stale saved preview=false must not stop it.
        if (typeof desired.onAir === "boolean" && desired.onAir !== onAirRef.current) {
          if (studioRoleRef.current === "primary") {
            await toggleOnAir(desired.onAir);
            if (onAirRef.current !== desired.onAir) throw new Error(studioControlErrorRef.current || "Не удалось применить команду ON AIR. Проверьте устройства и повторите действие.");
          }
          else setOnAir(desired.onAir);
        }
        appliedRevisionRef.current = Math.max(appliedRevisionRef.current, revision);
        setStudioControlError("");
      } catch (error) {
        setStudioControlError(error instanceof Error ? error.message : "Не удалось применить команду эфира");
      } finally { applyingControlRef.current = false; }
    };
    const poll = async () => {
      if (stopped || transferLeavingRef.current || applyingControlRef.current || pollInFlight) return;
      pollInFlight = true;
      try {
        const requestedAt = Date.now();
        const response = await fetch(`/api/studio-control?studioId=${encodeURIComponent(studioId)}&room=${encodeURIComponent(roomName)}&clientId=${encodeURIComponent(studioClientId)}&outputRates=1`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
        const data = await readControlResponse(response, "Не удалось проверить управление Studio Panel");
        if (stopped || transferLeavingRef.current) return;
        setOutputSnapshot({ requestedAt, rates: Array.isArray(data.outputRates) ? data.outputRates : [] });
        setControlPollError("");
        const primaryOnline = Boolean(data.primaryOnline);
        studioPrimaryOnlineRef.current = primaryOnline;
        setStudioPrimaryOnline(primaryOnline);
        setCanClaimStudio(data.canClaim === true);
        const snapshotRole = data.role === "primary" ? "primary" : data.role === "moderator" ? "moderator" : studioRoleRef.current;
        if (snapshotRole !== studioRoleRef.current) {
          if (studioRoleRef.current === "primary" && snapshotRole === "moderator") { void toggleOnAir(false); changePreview(false, true); }
          studioRoleRef.current = snapshotRole;
          setStudioRole(snapshotRole);
        }
        const nextEpoch = Number(data.epoch || 0);
        if (Number.isSafeInteger(nextEpoch) && nextEpoch !== studioEpoch) { deviceRevisionRef.current = 0; deviceErrorRef.current = ""; setStudioEpoch(nextEpoch); }
        if (studioRoleRef.current === "moderator") {
          data.actual = receiveStudioActual(data.actual);
          remoteActualRef.current = data.actual ?? null;
          setRemoteActual(data.actual ?? null);
          const view = selectStudioOutboundView("moderator", null, data.actual, primaryOnline, Date.now());
          if (view.sample) {
            returnBitrateHistoryRef.current = view.sample.videoHistory;
          } else {
            returnBitrateHistoryRef.current = [];
          }
        }
        const revision = Number(data.revision || 0);
        setRemoteDesired(data.desired);
        controlRevisionRef.current = Math.max(controlRevisionRef.current, revision);
        if (data.actual && studioRoleRef.current === "moderator") {
          if (data.actual.error) setStudioControlError(String(data.actual.error));
          else setStudioControlError("");
          if (typeof data.actual.onAir === "boolean") { onAirRef.current = data.actual.onAir; setOnAir(data.actual.onAir); }
        }
        if (studioRoleRef.current === "primary" && revision > appliedRevisionRef.current && data.desired) await applyDesired(data.desired, revision);
        else if (studioRoleRef.current === "moderator" && data.desired) {
          if (STUDIO_FRAME_RATES.includes(Number(data.desired.fps) as StudioFrameRate)) setReturnFps(Number(data.desired.fps) as StudioFrameRate);
          if (isValidStudioVideoBitrateKbps(Number(data.desired.bitrate))) setReturnBitrate(Number(data.desired.bitrate));
          if (isStudioVideoCodec(data.desired.videoCodec)) { returnVideoCodecRef.current = data.desired.videoCodec; setReturnVideoCodec(data.desired.videoCodec); }
          if (typeof data.desired.simulcast === "boolean") { returnSimulcastRef.current = data.desired.simulcast; setReturnSimulcast(data.desired.simulcast); }
          if (typeof data.desired.gain === "number") setReturnGain(data.desired.gain);
          setOutputMuted(data.desired.outputMuted === true); setVideoSource(data.desired.videoSource === "black" ? "black" : "camera");
          setReturnActive(data.actual?.preview === true || data.actual?.onAir === true || data.desired.preview === true || data.desired.onAir === true);
        }
      } catch (error) {
        if (!stopped) {
          if (studioRoleRef.current === "moderator") {
            if (remoteActualRef.current && typeof remoteActualRef.current === "object") {
              // Re-evaluate each publication's freshness independently; a stale main sample must not erase fresh /watch telemetry.
              setRemoteActual({ ...(remoteActualRef.current as Record<string, unknown>) });
            }
          }
          setControlPollError(error instanceof Error ? error.message : "Ошибка связи с Studio Panel");
        }
      } finally {
        pollInFlight = false;
      }
    };
    const heartbeat = async () => {
      if (stopped || transferLeavingRef.current || studioRoleRef.current !== "primary" || heartbeatInFlight) return;
      heartbeatInFlight = true;
      try {
        const outputSupported = "setSinkId" in HTMLMediaElement.prototype;
        const devices = returnDevicesRef.current.filter(device => device.deviceId && (outputSupported || device.kind !== "audiooutput"))
          .slice(0, 40).map(({ deviceId, label, kind }) => ({ deviceId, label: label.slice(0, 120), kind }));
        if (outputSupported && !devices.some(device => device.kind === "audiooutput" && device.deviceId === "default")) devices.push({ deviceId: "default", label: "Системный выход", kind: "audiooutput" });
        const response = await fetch("/api/studio-control", { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(5000), body: JSON.stringify({ action: "heartbeat", studioId, room: roomName, clientId: studioClientId, epoch: studioEpoch, actual: { fps: returnFpsRef.current, bitrate: returnBitrateRef.current, gain: returnGainRef.current, outputMuted: outputMutedRef.current, videoSource: videoSourceRef.current, onAir: onAirRef.current, airBusy: airBusyRef.current, preview: returnActiveRef.current,
          supportedVideoCodecs: supportedStudioVideoCodecs(),
          devices, ...selectedDevicesRef.current,
          videoDeviceId: selectedDevicesRef.current.videoDeviceId || returnSourceDeviceIdsRef.current.video,
          audioDeviceId: selectedDevicesRef.current.audioDeviceId || returnSourceDeviceIdsRef.current.audio,
          outputDeviceId: confirmedOutputRef.current,
          deviceRevisionApplied: deviceRevisionRef.current, deviceBusy: deviceBusyRef.current || (returnActiveRef.current && !previewReadyRef.current && !previewDeviceErrorRef.current), deviceError: deviceErrorRef.current || previewDeviceErrorRef.current,
          outbound: localOutboundRef.current, outboundAgeMs: localOutboundRef.current ? Math.max(0, Date.now() - localOutboundRef.current.measuredAt) : undefined,
          watchOutbound: streamRelayRef.current.outbound, watchOutboundAgeMs: streamRelayRef.current.outbound ? Math.max(0, Date.now() - streamRelayRef.current.outbound.measuredAt) : undefined,
          error: studioControlErrorRef.current || undefined } }) });
        const data = await readControlResponse(response, "Основная студия потеряла управление");
        if (stopped || transferLeavingRef.current) return;
        setControlHeartbeatError("");
        studioPrimaryOnlineRef.current = true;
        setStudioPrimaryOnline(true);
        if (data.role === "moderator" || Number(data.epoch) !== studioEpoch) {
          studioRoleRef.current = "moderator";
          setStudioRole("moderator");
          setStudioEpoch(Number(data.epoch || 0));
        }
      } catch (error) { if (!stopped) setControlHeartbeatError(error instanceof Error ? error.message : "Не удалось продлить управление"); }
      finally { heartbeatInFlight = false; }
    };
    void poll();
    pollTimer = setInterval(() => void poll(), 2000);
    void heartbeat();
    heartbeatTimer = setInterval(() => void heartbeat(), 2000);
    return () => { stopped = true; clearInterval(pollTimer); clearInterval(heartbeatTimer); };
  }, [roomName, sessionToken, studioClientId, studioEpoch, studioRole]);


  const restoreStudioInputs = async () => {
    if (!transferSnapshot || restoreBusy || studioRole !== "primary") return;
    setRestoreBusy(true); setRestoreMessage(""); setRestoreAutoOnAir(false);
    let permission: MediaStream | undefined;
    try {
      permission = await navigator.mediaDevices.getUserMedia({ audio: true, video: videoSourceRef.current !== "black" });
      const devices = await navigator.mediaDevices.enumerateDevices();
      setReturnDevices(devices);
      const match = (kind: MediaDeviceKind, label?: string) => label ? devices.filter(device => device.kind === kind && device.label === label) : [];
      const videoMatches = match("videoinput", pendingStudioLabels.video);
      const audioMatches = match("audioinput", pendingStudioLabels.audio);
      const outputMatches = match("audiooutput", pendingStudioLabels.output);
      const videoOk = videoSourceRef.current === "black" || videoMatches.length === 1;
      const audioOk = audioMatches.length === 1;
      if (videoSourceRef.current !== "black" && videoMatches.length === 1) setReturnVideoDevice(videoMatches[0].deviceId);
      if (audioOk) setReturnAudioDevice(audioMatches[0].deviceId);
      if (outputMatches.length === 1) setReturnOutputDevice(outputMatches[0].deviceId);
      else if (pendingStudioLabels.output) setReturnOutputDevice("default");
      if (videoOk && audioOk) {
        setPreviewRestoreReady(true);
        const shouldPreview = transferSnapshot.settings?.returnActive === true || transferSnapshot.settings?.onAir === true;
        if (shouldPreview) setReturnActive(true);
        if (transferSnapshot.settings?.onAir === true) setRestoreAutoOnAir(true);
        const outputMessage = pendingStudioLabels.output && outputMatches.length !== 1 ? " Выход звука выбран системный; при необходимости измените его вручную." : "";
        setRestoreMessage(transferSnapshot.settings?.onAir === true ? `Камера и микрофон найдены по точным названиям. Проверяем предпросмотр перед восстановлением эфира.${outputMessage}` : shouldPreview ? `Камера и микрофон найдены по точным названиям. Предпросмотр восстановлен; публикация выключена.${outputMessage}` : `Камера и микрофон найдены по точным названиям. Предпросмотр запускается автоматически; публикация выключена.${outputMessage}`);
      } else {
        const missing = [!videoOk ? "камеру" : "", !audioOk ? "микрофон" : ""].filter(Boolean).join(" и ");
        setRestoreMessage(`Не удалось однозначно сопоставить ${missing || "источники"}. Проверьте и выберите устройства вручную; эфир останется выключенным.`);
      }
    } catch (error) {
      setRestoreMessage(error instanceof Error ? `Разрешите доступ к камере и микрофону, затем повторите: ${error.message}` : "Нужен доступ к камере и микрофону для сопоставления устройств.");
    } finally { permission?.getTracks().forEach(track => track.stop()); setRestoreBusy(false); }
  };

  useEffect(() => {
    if (studioRole !== "primary" || !restoreAutoOnAir || !returnActive || !previewReady || !sessionToken || onAir || airBusy) return;
    setRestoreAutoOnAir(false);
    requestOnAir(true);
  }, [studioRole, restoreAutoOnAir, returnActive, previewReady, sessionToken, onAir, airBusy]);

  useEffect(() => {
    if (studioRole !== "primary" || !transferSnapshot || transferSnapshot.role !== "studio" || restoreAttemptedRef.current) return;
    restoreAttemptedRef.current = true;
    if (pendingStudioLabels.video || pendingStudioLabels.audio) void restoreStudioInputs();
  }, [studioRole, transferSnapshot, pendingStudioLabels]);

  const base = typeof window === "undefined" ? "" : window.location.origin;
  const outputUrl = (identity: string, source: "camera" | "screen" = "camera") => `${base}/output/${encodeURIComponent(identity)}?studioId=${encodeURIComponent(studioId)}&room=${encodeURIComponent(roomName)}&bitrate=${receiveFor(identity)}${source === "screen" ? "&source=screen" : ""}${viewAccess ? `#access=${encodeURIComponent(viewAccess)}` : ""}`;
  const receiveFor = (identity: string) => guestVideoBitrate(room.remoteParticipants.get(identity)?.metadata);
  const mainStudioMonitor = monitoring.preferences["studio-panel-main"] ?? moderatorStudioMonitorDefaults["studio-panel-main"];
  const applyReceiveQuality = async (identity: string, bitrateKbps: number) => {
    try {
      const response = await fetch("/api/participants", {
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({ action:"video-bitrate",studioId,room:roomName,identity,bitrateKbps }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Не удалось задать лимит камеры");
      // Metadata is the source of truth; no optimistic substitution of measured bitrate.
      setReceiveSettings(current => ({ ...current,[identity]:bitrateKbps }));
    } catch (error) { window.alert(translateWorkspaceMessage(t, error instanceof Error ? error.message : "Лимит камеры не применён")); }
  };
  const moveGuest = async (identity: string, targetRoom: string) => {
    if (simpleRoom || !targetRoom || !rooms.includes(targetRoom)) return;
    const response = await fetch("/api/move-guest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ studioId, room: roomName, identity, targetRoom }),
    });
    if (!response.ok) alert(t("Не удалось перевести гостя"));
  };
  const refreshGuest = async (identity: string) => {
    const participant = room.remoteParticipants.get(identity);
    if (!participant) return;
    for (const publication of participant.trackPublications.values()) {
      if (publication.kind === Track.Kind.Video || publication.kind === Track.Kind.Audio) publication.setSubscribed(false);
    }
    await new Promise(resolve => setTimeout(resolve, 250));
    for (const publication of participant.trackPublications.values()) {
      if (publication.kind === Track.Kind.Video || publication.kind === Track.Kind.Audio) {
        publication.setSubscribed(true);
      }
    }
    monitoring.apply();
    setTimeout(() => void refreshRef.current(), 500);
  };
  const copyGuestOutput = async (identity: string, url: string) => {
    await navigator.clipboard.writeText(url);
    setCopied(identity);
    setTimeout(() => setCopied(undefined), 1200);
  };
  const changeGuestMedia = async (identity: string, kind: "audio" | "video", enabled: boolean) => {
    if (connectedStudioRoomRef.current !== room || !room.remoteParticipants.has(identity) || transferLeavingRef.current) return;
    const flights = guestMediaFlightsRef.current.get(room) || new Set<string>();
    guestMediaFlightsRef.current.set(room, flights);
    if (flights.has(identity)) return;
    flights.add(identity);
    const current = () => connectedStudioRoomRef.current === room && !transferLeavingRef.current;
    setGuestMediaRequests(current => ({ ...current, [identity]: { busy: true } }));
    try {
      await readControlResponse(await fetch("/api/participants", { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(5000), body: JSON.stringify({ studioId, room: roomName, identity, action: "media", kind, enabled }) }), "Не удалось выполнить действие с гостем");
      if (!current()) return;
      setGuestMediaRequests(current => ({ ...current, [identity]: { busy: false, message: enabled ? "Запрос включения отправлен участнику. Состояние обновится после подтверждения устройства." : `${kind === "video" ? "Камера" : "Микрофон"} выключен для комнаты.` } }));
      void refreshRef.current();
    } catch (error) {
      if (!current()) return;
      setGuestMediaRequests(current => ({ ...current, [identity]: { busy: false, error: true, message: error instanceof Error ? error.message : "Не удалось выполнить действие с гостем" } }));
    } finally { flights.delete(identity); }
  };
  const mainOutboundView = selectStudioOutboundView(studioRole, localOutboundSample, remoteActual, studioPrimaryOnline, Date.now());
  const watchOutboundView = selectStudioOutboundView(studioRole, streamRelay.outbound, remoteActual, studioPrimaryOnline, Date.now(), "watch");
  const graphSource = selectStudioGraphSource(graphSourceMode, mainOutboundView, watchOutboundView);
  const outboundView = graphSource === "watch" ? watchOutboundView : mainOutboundView;
  const displayedOutbound = outboundView.sample ?? { resolution: "—", videoKbps: 0, audioKbps: 0, fps: 0, measuredAt: 0, videoHistory: [] };
  const displayedHistory = outboundView.sample?.videoHistory ?? [];
  const returnBitratePoints = useMemo(() => displayedHistory.map((value, index) => `${40 + index / Math.max(displayedHistory.length - 1, 1) * 258},${198 - Math.min(value, 25000) / 25000 * 192}`).join(" "), [displayedHistory]);
  const outboundStatusText = outboundView.status === "live" ? "Свежие измерения" : outboundView.status === "offline" ? "Основная студия офлайн. Ожидаем повторное подключение." : outboundView.status === "stale" ? "Измерения устарели. Ожидаем новый замер." : "Ожидание первого замера…";
  const localRole = studioRole === "connecting" ? resolveParticipantRole(room.localParticipant) : "admin";
  const staffParticipants = [
    ...(localRole ? [{ identity: room.localParticipant.identity, name: room.localParticipant.name || (room.localParticipant.identity === "studio-panel-main" ? t("Основная студия") : room.localParticipant.identity), role: localRole, self: true }] : []),
    ...monitoring.participants.flatMap((participant) => {
      const role = resolveParticipantRole(participant);
      return role === "admin" || role === "moderator"
        ? [{ identity: participant.identity, name: participant.name || (participant.identity === "studio-panel-main" ? t("Основная студия") : participant.identity), role, self: false }]
        : [];
    }),
  ].sort((left, right) => (left.role === right.role ? 0 : left.role === "admin" ? -1 : 1));
  void participantMetadataRevision;
  const auxiliaryCameras = staffParticipants.filter(participant => participant.identity !== "studio-panel-main" && (!participant.self || studioRole === "primary")).map(participant => ({
    ...participant, key: `camera:${participant.identity}`,
    track: participant.self ? undefined : room.remoteParticipants.get(participant.identity)?.getTrackPublication(Track.Source.Camera)?.track as RemoteVideoTrack | undefined,
    stream: participant.self && previewReady ? returnPreviewStreamRef.current : undefined,
  }));
  const sourceRoster: SourceRosterItem[] = [
    ...guests.map(guest => ({ key: guest.identity, identity: guest.identity, name: guest.name, kind: "camera" as const, role: t("Гость") })),
    ...auxiliaryCameras.map(participant => ({ key: participant.key, identity: participant.identity, name: participant.name, kind: "camera" as const, self: participant.self, role: participant.role === "admin" ? t("Администратор") : t("Модератор") })),
    ...studioScreenSources.map(source => ({ key: `screen:${source.identity}`, identity: source.identity, name: source.name, kind: "screen" as const, self: source.identity === room.localParticipant.identity })),
  ];
  // Source arrival never takes an existing selection; selection changes only layout.
  const focusedSourceIdentity = sourceRoster.some(source => source.key === focusedGuestIdentity) ? focusedGuestIdentity : sourceRoster[0]?.key || "";

  const renderScreenSource = (source: StudioScreenSource, stopControl?: React.ReactNode) => <ParticipantSourceCard key={`screen:${source.identity}`} sourceKey={`screen:${source.identity}`} name={source.name} kind="screen" selected={focusedSourceIdentity === `screen:${source.identity}`}
    preview={<RemotePcSourcePreview room={room} resolved={resolveRemotePcScreen(room,source.identity,remotePc.sources)} track={source.track} enabled={!source.muted && (source.identity === room.localParticipant.identity || (monitoring.preferences[source.identity]?.video ?? true))} title={`${t("Экран / приложение")} · ${source.name}`} />}
    monitoring={source.identity === room.localParticipant.identity ? undefined : <MonitoringControls name={source.name} value={monitoring.preferences[source.identity]} onChange={patch => monitoring.change(source.identity, patch)} />}
    actions={<><a className="button-link" href={outputUrl(source.identity, "screen")} target="_blank" rel="noreferrer">{t("Открыть экран")}</a><button type="button" onClick={() => void copyGuestOutput(`${source.identity}:screen`, outputUrl(source.identity, "screen"))}>{copied === `${source.identity}:screen` ? t("Скопировано") : t("Копировать URL экрана")}</button>{stopControl}{source.identity === room.localParticipant.identity && <button type="button" onClick={() => void Promise.all([stopOwnedRemotePc(room), stopStudioScreenShare(room)]).catch(error => setStudioControlError(error instanceof Error ? error.message : String(error)))}>{t("Остановить показ экрана")}</button>}</>} />;

  return (
    <main className="media-page studio-page studio-app-shell graphite-workspace studio-console" data-workspace-tab={activeTab}>
      <aside className="studio-sidebar">
        <div className="studio-brand"> <BrandIcon className="studio-brand-mark" /><span><strong>CastLink</strong><small>LIVE PRODUCTION</small></span></div>
        <nav className="studio-tabs" aria-label={t("Раздел студии")}>
          <button aria-pressed={activeTab === "studio"} onClick={() => setActiveTab("studio")}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></svg>{t("Студия")}</button>
          <button aria-pressed={activeTab === "participants"} onClick={() => setActiveTab("participants")}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3" /><path d="M3 21v-4a6 6 0 0112 0v4M17 5a3 3 0 010 6m1 3a5 5 0 013 5v2" /></svg>{t("Участники")}</button>
          <StaffChatTab chat={staffChat} active={activeTab === "chat"} onOpen={() => setActiveTab("chat")} />
          <button className="studio-design-navigation" style={{ display: "none" }} aria-pressed={activeTab === "multiview"} onClick={() => setActiveTab("multiview")}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>{t("Мультивью")}</button>
          <button aria-pressed={activeTab === "statistics"} onClick={() => setActiveTab("statistics")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3v18h17M7 16l4-6 4 3 5-8" /></svg>{t("Статистика")}</button>
          {studioRole === "primary" && <button aria-pressed={activeTab === "servers"} aria-controls="studio-reserve-servers" onClick={() => setActiveTab("servers")}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="7" rx="2" /><rect x="3" y="14" width="18" height="7" rx="2" /><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6" /></svg>{t("Резервные сервера")}</button>}
          <button className="studio-design-navigation studio-settings-navigation" style={{ display: "none" }} aria-expanded={activeTab === "studio" && roomMenuOpen} aria-controls="studio-room-management-panel" onClick={() => { setActiveTab("studio"); setRoomMenuOpen(open => activeTab !== "studio" || !open); }}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" /></svg>{t("Настройки комнаты")}</button>
        </nav>
        <div className="sidebar-room-card"><small>{t("АКТИВНАЯ КОМНАТА")}</small><strong>{roomName}</strong><span className="sidebar-live-status"><i />{translateWorkspaceMessage(t, status)}</span></div>
        <div className="sidebar-footer"><BrandIcon className="studio-brand-mark" /><span><strong>Studio Panel</strong><small>{guests.length} {t("гостей в комнате")}</small></span></div>
        <RoomCreationPasswordTab access={creationPasswordAccess} active={activeTab === "creation-password"} onOpen={() => { creationPasswordAccess.refresh(); setActiveTab("creation-password"); }} />
        <button className="sidebar-leave-button" onClick={() => { if (onLeave) onLeave(); else window.location.assign(entryPath); }}>{t("Выйти из комнаты")}</button>
      </aside>
      <div className="studio-main-column" data-studio-role={studioRole}>
      <div className="studio-header">
        <div>
          <p className="muted studio-workspace-eyebrow">{activeTab === "creation-password" ? t("Создание комнат") : activeTab === "chat" ? t("Чат") : activeTab === "servers" ? t("Резервные сервера") : activeTab === "participants" ? t("Участники") : activeTab === "statistics" ? t("Статистика") : t("РАБОЧАЯ СТУДИЯ")}</p>
          <h1>{roomName}</h1>

        </div>
        <div className="status-pill"><button type="button" className="button-secondary studio-console-invite" hidden={activeTab !== "studio"} popoverTarget="studio-access" aria-haspopup="dialog" aria-controls="studio-access"><StudioConsoleIcon kind="people"/>{t("Пригласить")}</button><button type="button" className="button-secondary studio-header-multiview" aria-pressed={activeTab === "multiview"} onClick={() => setActiveTab(activeTab === "multiview" ? "studio" : "multiview")}>{t("Мультивью")}</button><button type="button" className="studio-room-menu-toggle" hidden={activeTab !== "studio"} aria-label={t("Настройки комнаты")} aria-expanded={roomMenuOpen} aria-controls="studio-room-management-panel" onClick={() => setRoomMenuOpen(open => !open)}>
          <span aria-hidden="true" className="studio-room-menu-icon">☰</span><span>{t("Комната")}</span><span className="studio-room-menu-count">{rooms.length}</span>
        </button><span className={`studio-role-badge studio-role-${studioRole}`}>{studioRole === "primary" ? t("Основная студия") : studioRole === "moderator" ? t("Администратор") : t("Подключение")}</span>{studioRole === "moderator" && canClaimStudio && <button type="button" className="button-secondary studio-take-control" disabled={studioPrimaryOnline || claimBusy} title={studioPrimaryOnline ? t("Управление занято основной студией") : undefined} onClick={async () => {
          if (claimBusy || studioPrimaryOnline) return;
          setClaimBusy(true);
          try {
            const response = await fetch("/api/studio-control", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "claim", studioId, room: roomName, clientId: studioClientId, epoch: studioEpoch }) });
            await readControlResponse(response, "Не удалось принять управление");
            window.location.reload();
          } catch (error) { setStudioControlError(error instanceof Error ? error.message : "Не удалось принять управление"); }
          finally { setClaimBusy(false); }
        }}>{t("Принять управление")}</button>}{translateWorkspaceMessage(t, status)}</div>
      </div>
      <RoomContext.Provider value={room}><ConferenceAudioRenderer studioOnly={false} noGuestAudio={studioOnly} directAudio={hybrid.selectedAudio} />{hybrid.enabled && <HybridAudio views={hybrid.views} preferences={monitoring.preferences} output={returnOutputDevice} selected={hybrid.selectedAudio} onSelected={hybrid.onAudioSelected} onFailure={hybrid.playbackFailed} />}</RoomContext.Provider>
      <StaffChatPanel chat={staffChat} visible={activeTab === "chat"} onClose={() => setActiveTab("studio")} />
      {activeTab === "multiview" && <MultiviewEditor key={`${studioId}:${roomName}`} room={room} studioId={studioId} roomName={roomName} viewAccess={viewAccess} onClose={() => setActiveTab("studio")} />}
      {activeTab === "creation-password" && <RoomCreationPasswordSettings key={`${studioId}:${roomName}`} studioId={studioId} roomName={roomName} access={creationPasswordAccess} onConfigured={creationPasswordAccess.markConfigured} />}
      <CasterSlotsPanel studioId={studioId} roomName={roomName} active={activeTab === "participants"}/>
      <StudioConsolePopover id="studio-access" title={t("Приглашения и доступы")}>
          <section className="studio-invite-compact" aria-label={t("Приглашения и доступы")}>
            <div className="guest-invite-slot"><RoomInviteButton studioId={studioId} roomName={roomName} entryPath={simpleRoom ? entryPath : undefined} key={`${roomName}:${roomAccessVersion}`} /></div>
            <div className="stream-invite-slot"><StudioStreamInviteButton studioId={studioId} roomName={roomName} key={`stream:${roomName}`} /></div>
            {studioRole === "primary" && <small className="invite-extra" role="status">{t("Зрителей отдельного потока:")} {streamRelay.viewerCount}{streamRelay.error ? ` · ${streamRelay.error}` : ""}</small>}
          </section>
      </StudioConsolePopover>
      <StudioConsolePopover ref={roomManagementPopover} id="studio-room-settings" title={t("Настройки комнаты")} onOpenChange={open => { if(!open) setRoomMenuOpen(false); }}>
      <RoomManagementPanel
        studioId={studioId}
        hidden={activeTab !== "studio" || !roomMenuOpen}
        simpleRoom={simpleRoom}
        entryPath={entryPath}
        rooms={rooms}
        roomName={roomName}
        newRoomName={newRoomName}
        newRoomPassword={newRoomPassword}
        roomBusy={roomBusy}
        editOpen={activeTab === "studio" && roomEditOpen}
        editRoomName={editRoomName}
        editRoomPassword={editRoomPassword}
        currentRoomPassword={currentRoomPassword}
        roomPasswordSet={roomPasswordSet}
        showEditRoomPassword={showEditRoomPassword}
        removeRoomPassword={removeRoomPassword}
        onSwitchRoom={switchRoom}
        onNewRoomNameChange={setNewRoomName}
        onNewRoomPasswordChange={setNewRoomPassword}
        onCreateRoom={() => void createRoom()}
        onOpenEditor={openRoomEditor}
        onDeleteRoom={() => void deleteRoom()}
        onCloseEditor={() => setRoomEditOpen(false)}
        onEditRoomNameChange={setEditRoomName}
        onEditRoomPasswordChange={setEditRoomPassword}
        onTogglePasswordVisibility={() => setShowEditRoomPassword(value => !value)}
        onRemovePasswordChange={setRemoveRoomPassword}
        onSaveSettings={saveRoomSettings}
      />
      </StudioConsolePopover>
      {studioOnly && <p className="studio-only-notice room-mode-notice" role="status">{t("Студия включила только свой просмотр")}</p>}
      <div className="studio-return-layout studio-console-layout" data-view={activeTab}>
      <section ref={playbackSectionRef} className="studio-video-section studio-return-section" hidden={activeTab !== "studio"} aria-label={STUDIO_PLAYBACK_TITLE}>
      <div className="studio-return-hero">
        <h2 className="studio-return-heading">{STUDIO_PLAYBACK_TITLE} <span className={`air-state ${onAir ? "air-live" : ""}`}><i className="air-dot" />{onAir ? "ON AIR" : "OFF AIR"}</span></h2>
        <div className="panel studio-video-card studio-return-preview-card studio-console-program">
          <div className="studio-playback-monitor">
          <div className="studio-playback-stage">{returnMonitorVisible ? <video ref={returnVideoRef} muted={studioRole === "moderator" || !returnMonitor.audio} playsInline className="return-preview" style={{ opacity: (studioRole === "moderator" ? mainStudioMonitor.video : returnMonitor.video) ? 1 : 0 }} /> : <div className="studio-preview-placeholder">{t("Ожидание источника STUDIO PLAYBACK")}</div>}</div>
          {studioRole === "primary" && previewCaptureError && <div className="studio-preview-error" role="alert"><p>{translateWorkspaceMessage(t, previewCaptureError)}</p><button type="button" className="button-secondary" onClick={() => setPreviewRetry(value => value + 1)}>{t("Повторить")}</button></div>}
          {returnMonitorVisible && <div className="return-audio-meter studio-preview-meter">
            <StudioReturnAudioMeter vertical analyserRef={returnAnalyserRef} muted={outputMuted} label={STUDIO_PLAYBACK_TITLE} />
          </div>}
          </div>
          <div className="studio-playback-controls">
          <div className="studio-transport-bar" hidden={activeTab !== "studio"}>
            <StudioReturnPublishingControls
              presentation="console"
              settingsTarget="studio-settings"
              settingsOpen={studioSettingsOpen}
              outputMuted={outputMuted}
              onToggleOutputMuted={() => void changeOutputMuted(!outputMuted).catch(error => setStudioControlError(error.message))}
              studioOnly={studioOnly}
              modeBusy={modeBusy}
              role={studioRole}
              hasSession={Boolean(sessionToken)}
              onAir={onAir}
              airBusy={airBusy || videoModeBusy}
              screenShare={<ScreenShareButton room={room} compact outputMuted={outputMuted} getOutputMuted={() => outputMutedRef.current} />}
              onToggleStudioOnly={() => {
                const next = !studioOnly;
                setModeBusy(true);
                void fetch("/api/rooms", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ action: "mode", studioId, name: roomName, studioOnly: next }),
                }).then(response => {
                  if (!response.ok) throw Error("Не удалось изменить режим комнаты");
                  setStudioOnly(next);
                }).catch(error => {
                  setStatus(error instanceof Error ? error.message : "Ошибка режима комнаты");
                }).finally(() => setModeBusy(false));
              }}
              onToggleOnAir={() => requestOnAir(!onAir)}
            />
          </div>
          <StudioConsolePopover id="studio-settings" title={t("Устройства студии")} className="studio-console-devices" onOpenChange={setStudioSettingsOpen}>
          <div className="studio-settings studio-device-settings">
            <div className="panel studio-device-panel">
              <h2 className="studio-design-section-title" style={{ display: "none" }}>{t("Устройства основной студии")}</h2>
              <label>{t("Источник видео студии")}<select value={videoSource} disabled={onAir || airBusy || videoModeBusy || studioRole === "connecting"} onChange={event => void changeVideoSource(event.target.value as StudioVideoSource).catch(error => setStudioControlError(error.message))}>
                <option value="camera">{t("Камера / видеоустройство")}</option><option value="black">{t("Чёрный фон")}</option>
              </select></label>
              <StudioDeviceControlPanel
                videoSource={videoSource}
                role={studioRole}
                room={room}
                disabledInputs={airBusy || videoModeBusy}
                cameraId={returnVideoDevice}
                microphoneId={returnAudioDevice}
                headphonesId={returnOutputDevice}
                outputRequestKey={outputRequestKey}
                remoteActual={remoteActual as Record<string, unknown> | null}
                remoteDesired={remoteDesired}
                remoteOnline={studioPrimaryOnline}
                remoteDisabled={studioRole === "connecting"}
                onDevicesChanged={setReturnDevices}
                onOutputStatus={(deviceId, error) => {
                  if (deviceId !== selectedDevicesRef.current.outputDeviceId) return;
                  deviceBusyRef.current = false;
                  if (error) deviceErrorRef.current = `Не удалось переключить вывод: ${error}`;
                  else {
                    deviceErrorRef.current = "";
                    confirmedOutputRef.current = deviceId;
                  }
                }}
                onLocalChange={change => {
                  deviceErrorRef.current = "";
                  if (change.cameraId !== undefined || change.microphoneId !== undefined) void changeInputDevices({
                    ...(change.cameraId !== undefined ? { videoDeviceId: change.cameraId } : {}),
                    ...(change.microphoneId !== undefined ? { audioDeviceId: change.microphoneId } : {}),
                  }, true).catch(error => setStudioControlError(error instanceof Error ? error.message : "Не удалось выбрать устройство основной студии"));
                  if (change.headphonesId !== undefined) setReturnOutputDevice(change.headphonesId);
                }}
                onRemoteChange={patch => { void persistControlPatch(patch).catch(() => undefined); }}
              />
              {transferSnapshot?.role === "studio" && restoreMessage && <p className="transfer-notice" role="status">{restoreMessage}</p>}
            </div>
            <p className="muted studio-note">{t("Лимит камеры задаёт общий бюджет кодировщика гостя и выбор слоя для предпросмотра. Это не CBR; фактический битрейт зависит от кадра и сети.")}</p>
          </div>
          </StudioConsolePopover>
          </div>

        </div>
        <div className="studio-return-rail studio-console-stats">
          <StudioReturnStatsPanel
            role={studioRole}
            statusText={outboundStatusText}
            hasSample={Boolean(outboundView.sample)}
            stats={displayedOutbound}
            bitratePoints={returnBitratePoints}
            historyLength={displayedHistory.length}
            mainView={mainOutboundView}
            watchView={watchOutboundView}
            graphSourceMode={graphSourceMode}
            graphSource={graphSource}
            onGraphSourceChange={setGraphSourceMode}
            clientReady={Boolean(studioClientId)}
            airBusy={airBusy || videoModeBusy}
            fps={returnFps}
            bitrate={returnBitrate}
            h265Supported={studioRole === "primary" ? Boolean(studioClientId) && supportedStudioVideoCodecs().includes("h265") : reportedStudioVideoCodecs(remoteActual).includes("h265")}
            videoCodec={returnVideoCodec}
            simulcast={returnSimulcast}
            onAir={onAir}
            onVideoModeChange={patch => void changeVideoMode(patch).catch(error => setStudioControlError(error instanceof Error ? error.message : "Не удалось изменить режим видео."))}
            studioControlError={studioControlError}
            controlPollError={controlPollError}
            controlHeartbeatError={controlHeartbeatError}
            monitoringControls={studioRole === "moderator" ? <ModeratorStudioMonitoring
              value={mainStudioMonitor}
              onChange={patch => monitoring.change("studio-panel-main", patch)}
            /> : undefined}
            onQualityChange={(fps, bitrate) => void changeQuality(fps, bitrate)}
          />

        </div>
      </div>
      </section>
      {activeTab === "studio" && transferSnapshot?.role === "studio" && <div className="transfer-notice studio-transfer-notice" role="status">
        <p>{translateWorkspaceMessage(t, restoreMessage) || t("Параметры комнаты восстановлены. Проверьте источники перед эфиром.")}</p>
        {!previewRestoreReady && <p>{t("Выберите устройства вручную и подтвердите выбор. Эфир останется выключенным.")}</p>}
        {!previewRestoreReady && <button type="button" className="button-secondary" disabled={restoreBusy || studioRole !== "primary"} onClick={() => setPreviewRestoreReady(true)}>{t("Использовать выбранные устройства")}</button>}
        <button type="button" className="button-secondary" disabled={restoreBusy} onClick={() => void restoreStudioInputs()}>{restoreBusy ? t("Проверяем устройства…") : t("Сопоставить прежние устройства")}</button>
      </div>}
      <section className="studio-video-section studio-sources-section studio-console-guests" data-source-count={sourceRoster.length} data-view={activeTab} hidden={activeTab !== "studio" && activeTab !== "participants"} aria-label={t("Видео гостей")}>
      <div className="workspace-section-heading"><h2>{t("Источники")} <span>{sourceRoster.length}</span></h2><span>{t("Индивидуальные выходы · видео + аудио")}</span></div>
      <div className="source-browser" data-view={activeTab}>
      {sourceRoster.length === 0 && <p className="studio-console-empty muted">{t("Подключённых гостей пока нет.")}</p>}
      <SourceRoster sources={sourceRoster} selected={focusedSourceIdentity} onSelect={setFocusedGuestIdentity} />
        <StudioGuestMediaPanel key={`${studioId}:${roomName}`} studioId={studioId} roomName={roomName} guests={guests} allowDeviceControl={studioRole !== "moderator"} screenShareIdentities={studioScreenSources.map(source => source.identity)} renderGuest={(g, controls, quickControls, activity) => <GuestVideoCard
          compact={activeTab === "studio"}
          focused={g.identity === focusedSourceIdentity}
          onSelect={() => setFocusedGuestIdentity(g.identity)}
          primaryAction={<button type="button" disabled={guestMediaRequests[g.identity]?.busy} aria-label={`${g.microphone ? t("Выключить микрофон гостя") : t("Включить микрофон гостя")}: ${g.name}`} aria-pressed={g.microphone} onClick={() => void changeGuestMedia(g.identity, "audio", !g.microphone)}><StudioConsoleIcon kind="mic" width={16} height={16}/><span>{g.microphone ? t("Выключить микрофон гостя") : t("Включить микрофон гостя")}</span></button>}
          quickControls={<><button type="button" disabled={guestMediaRequests[g.identity]?.busy} aria-pressed={g.camera} onClick={() => void changeGuestMedia(g.identity, "video", !g.camera)}>{g.camera ? t("Выключить камеру гостя") : t("Включить камеру гостя")}</button>{quickControls}</>}
          feedback={<>{activity?.pending && <small role="status">{t("Ожидаем подтверждение гостя…")}</small>}{activity?.error && <small role="alert">{translateWorkspaceMessage(t, activity.error)}</small>}{guestMediaRequests[g.identity]?.message && <small role={guestMediaRequests[g.identity]?.error ? "alert" : "status"}>{translateManagementMessage(guestMediaRequests[g.identity].message || "", t)}</small>}</>}
          mediaControls={<>{hybrid.enabled && <fieldset><legend>Медиатранспорт (эксперимент)</legend><button type="button" aria-pressed={!hybrid.views[g.identity] || hybrid.views[g.identity].state === "fallback"} onClick={()=>hybrid.stop(g.identity)}>SFU</button><button type="button" aria-pressed={hybrid.views[g.identity]?.state === "direct" || hybrid.views[g.identity]?.state === "preparing"} disabled={hybrid.views[g.identity]?.state === "preparing" || hybrid.views[g.identity]?.state === "direct"} onClick={()=>hybrid.start(g.identity)}>P2P</button><small role="status">{hybrid.views[g.identity]?.state === "direct" ? "P2P · транспорт готов" : hybrid.views[g.identity]?.state === "preparing" ? "SFU · проверка P2P" : "SFU"}{hybrid.views[g.identity]?.reason && <> · {hybridFailureMessage(hybrid.views[g.identity].reason)}</>} · Browser Source: эксперимент · NDI/OMT/SRT: SFU</small></fieldset>}<GuestCameraResolutionControl room={room} studioId={studioId} roomName={roomName} identity={g.identity} />{studioRole !== "moderator" && <StudioCasterImageControls room={room} studioId={studioId} roomName={roomName} identity={g.identity} />}{controls}{studioRole === "primary" && <StudioGuestRoleControls studioId={studioId} roomName={roomName} identity={g.identity} participantSid={room.remoteParticipants.get(g.identity)?.sid || ""} />}<div className="source-card-actions">{!simpleRoom && <><select aria-label={t("Комната для {name}", { name: g.name })} value={moveTargets[g.identity] || ""} onChange={event => setMoveTargets(value => ({ ...value, [g.identity]: event.target.value }))}><option value="">{t("Перевести в комнату…")}</option>{rooms.filter(name => name !== roomName).map(name => <option key={name}>{name}</option>)}</select><button disabled={!moveTargets[g.identity]} onClick={() => void moveGuest(g.identity, moveTargets[g.identity])}>{t("Перевести")}</button></>}<button onClick={() => void kick(g.identity, g.name)}>{t("Отключить гостя")}</button><button onClick={() => void refreshGuest(g.identity)}>{t("↻ Обновить")}</button></div></>}
          guest={g}
          outputSnapshot={outputSnapshot}
          previewRoom={hybrid.enabled?room:undefined} previewAudio={!!hybrid.selectedAudio[g.identity]}
          studioId={studioId}
          roomName={roomName}
          outputUrl={outputUrl(g.identity)}
          screenShareUrl={outputUrl(g.identity, "screen")}
          screenShareActive={Boolean(resolveRemotePcScreen(room,g.identity,remotePc.sources)?.publication && !resolveRemotePcScreen(room,g.identity,remotePc.sources)?.publication.isMuted)}
          copied={copied === g.identity}
          screenShareCopied={copied === `${g.identity}:screen`}
          receiveBitrate={receiveFor(g.identity)}
          preference={monitoring.preferences[g.identity]}
          preview={<GuestPreview hybridView={hybrid.views[g.identity]} hybridStop={hybrid.playbackFailed} room={room} identity={g.identity} name={g.name} preference={monitoring.preferences[g.identity]} onChange={patch => monitoring.change(g.identity, patch)} />}
          meter={<GuestAudioMeter compact={activeTab === "studio"} track={g.microphoneTrack} />}
          onCopy={() => { void navigator.clipboard.writeText(outputUrl(g.identity)).then(() => { setCopied(g.identity); setTimeout(() => setCopied(undefined), 1200); }); }}
          onCopyScreenShare={() => { void navigator.clipboard.writeText(outputUrl(g.identity, "screen")).then(() => { setCopied(`${g.identity}:screen`); setTimeout(() => setCopied(undefined), 1200); }); }}
          onQualityChange={bitrateKbps => applyReceiveQuality(g.identity, bitrateKbps)}
          onMonitoringChange={patch => monitoring.change(g.identity, patch)}
        />} renderItems={items => <section className="studio-video-wall studio-production-wall source-deck" aria-label={t("Видео гостей")}>
          {items.map(({ node }) => node)}
          {auxiliaryCameras.map(participant => <ParticipantSourceCard key={participant.key} sourceKey={participant.key} name={participant.name} kind="camera" selected={focusedSourceIdentity === participant.key}
            preview={participant.self ? <PublishedSourcePreview stream={participant.stream} enabled={returnMonitor.video} title={participant.name} /> : <GuestPreview room={room} identity={participant.identity} name={participant.name} preference={monitoring.preferences[participant.identity]} onChange={patch => monitoring.change(participant.identity, patch)} />}
            monitoring={participant.self ? undefined : <MonitoringControls name={participant.name} value={monitoring.preferences[participant.identity]} onChange={patch => monitoring.change(participant.identity, patch)} />}
            actions={!participant.self && studioRole === "primary" ? <button type="button" onClick={() => void kick(participant.identity, participant.name, room.remoteParticipants.get(participant.identity)?.sid)}>{t("Отключить")}</button> : undefined} />)}
          {studioScreenSources.map(source => renderScreenSource(source))}
        </section>} />
      </div>
      </section>
      </div>
      {activeTab === "statistics" && <StatisticsDashboard studioId={studioId} roomName={roomName} token={sessionToken} identity={room.localParticipant.identity} studioRole={studioRole === "moderator" ? "moderator" : "primary"} studioClientId={studioClientId} studioEpoch={studioEpoch} />}
      {studioRole === "primary" && <section id="studio-reserve-servers" className="studio-reserve-servers" hidden={activeTab !== "servers"} aria-label={t("Резервные сервера")}>
      <div className="workspace-section-heading studio-reserve-heading"><h2>{t("Резервные сервера")}</h2><span>{transferInfo.current?.label || t("Текущий сервер")}</span></div>
      <ServerTransferPanel
        info={transferInfo}
        targetId={transferTargetId}
        busy={transferBusy}
        error={transferError}
        onTargetChange={setTransferTargetId}
        onStart={() => void startServerTransfer()}
        onRefresh={() => setTransferRefresh(v => v + 1)}
      />
        <EmergencyReservePanel view={sessionTransfer.view} targets={transferInfo.targets} onSelect={targetId => void sessionTransfer.select(targetId)} onAutomatic={enabled => void sessionTransfer.setAutomatic(enabled)?.catch(error => setTransferError(error instanceof Error ? error.message : "Не удалось изменить автоматику."))} onActivate={() => void sessionTransfer.activate()?.catch(error => setTransferError(error instanceof Error ? error.message : "Не удалось активировать резерв."))} />
        <ServerConnections room={roomName} studioId={studioId} onChange={() => setTransferRefresh(value => value + 1)} />
      </section>}
      {studioRole === "moderator" && activeTab === "studio" && <p className="transfer-notice" role="status">{translateWorkspaceMessage(t, reserveStatusText(sessionTransfer.view))}</p>}
      {activeTab==="studio"&&hybrid.enabled&&transportOpen&&sessionToken&&<TransportDiagnosticsPanel room={room} studioId={studioId} roomName={roomName} token={sessionToken} guests={guests} audio={hybrid.selectedAudio} onClose={closeTransport}/>}
      <AppFooterSlot transportAction={activeTab==="studio"&&hybrid.enabled?{open:transportOpen,toggle:toggleTransport}:undefined} />
      </div>


    </main>
  );
}

export { StudioContent as StudioWorkspace };
