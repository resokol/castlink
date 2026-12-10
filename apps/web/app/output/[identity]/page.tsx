"use client";
import { remotePcOutputMatches } from '@/lib/remote-pc-sources';
import { REMOTE_PC_ENDPOINT, REMOTE_PC_PURPOSE, type RemotePcSource } from '@/lib/remote-pc-protocol';
import { useI18n } from "@/components/I18nProvider";
import { useVideoRotation } from "@/lib/video-rotation";
import { transportSnapshot } from "@/lib/transport-diagnostics";
import { hybridExperimentEnabled } from "@/lib/hybrid-feature";
import { startHybridOutputClient, type HybridOutputController } from "@/lib/hybrid-output-client";
import { createHybridOutputPlayback } from "@/lib/hybrid-output-playback";
import { reportBrowserError } from "@/lib/browser-errors";
import { createOutputTrackBindings } from "@/lib/output-track-bindings";

import { getLiveKitUrl } from "@/lib/livekit-url";
import { startRoomTelemetry } from "@/lib/rtc-telemetry";
import { sessionHttpBearer } from "@/lib/session-http-bearer";

import { useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { ConnectionState, DisconnectReason, Room, RoomEvent, Track, VideoQuality, type RemoteTrack, type RemoteTrackPublication } from "livekit-client";

export default function OutputPage() {
  const { t, locale } = useI18n();
  const { identity: rawIdentity } = useParams<{ identity: string }>();
  const identity = decodeURIComponent(rawIdentity);
  const search = useSearchParams();
  const roomName = search.get("room") || "demo-room";
  const studioId = search.get("studioId") || "studio-default";
  const sourceMode = search.get("source") === "screen" ? "screen" : "camera";
  const legacyAccess = search.get("access") || "";
  const [accessState, setAccessState] = useState({ ready: false, value: "" });
  useEffect(() => {
    const url = new URL(window.location.href);
    const fragmentAccess = new URLSearchParams(url.hash.slice(1)).get("access") || "";
    const storageKey = `castlink-output-access:${studioId}:${roomName}:${identity}:${sourceMode}`;
    let storedAccess = "";
    try { storedAccess = sessionStorage.getItem(storageKey) || ""; } catch {}
    const nextAccess = fragmentAccess || legacyAccess || storedAccess;
    if (fragmentAccess || legacyAccess) {
      try { sessionStorage.setItem(storageKey, nextAccess); } catch {}
      url.hash = "";
      url.searchParams.delete("access");
      window.history.replaceState(null, "", url.pathname + url.search);
    }
    setAccessState({ ready: true, value: nextAccess });
  }, [identity, studioId, roomName, sourceMode, legacyAccess]);
  const access = accessState.value;
  const videoRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLDivElement>(null);
  const directVideoRef=useRef<HTMLDivElement>(null),directAudioRef=useRef<HTMLDivElement>(null);
  const [rotationRoom, setRotationRoom] = useState<Room>();
  useVideoRotation(sourceMode === "camera" ? rotationRoom : undefined, identity, videoRef, true);
  useVideoRotation(sourceMode === "camera" && hybridExperimentEnabled(typeof window==="undefined"?"":window.location.hostname) ? rotationRoom : undefined, identity, directVideoRef, true);
  const [status, setStatus] = useState("");
  const [audioStatus, setAudioStatus] = useState("");
  const [transport,setTransport]=useState<{video:"SFU"|"P2P";audio:"SFU"|"P2P"}>({video:"SFU",audio:"SFU"});
  const transportDebug=search.get("transportDebug")==="1";
  const retryAudio = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (!accessState.ready) return;
    // vMix output is a production feed: do not let element visibility/size select a low simulcast layer.
    const room = new Room({ adaptiveStream: false, dynacast: false });
    setRotationRoom(room);
    let disposed = false;
    let stopped = false;
    let joining = false;
    let retryDelay = 500;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let sourceTimer: ReturnType<typeof setTimeout> | undefined;
    let sourceAbort: AbortController | undefined;
    let remotePcSources: RemotePcSource[] = [];
    const tokenAbort = new AbortController();
    const canPlay = () => !disposed && !stopped && room.state === ConnectionState.Connected;
    let stopTelemetry: (() => void) | undefined;
    const bindings = createOutputTrackBindings(() => videoRef.current, () => audioRef.current, () => reportBrowserError("error", new Error("Output video renderer stalled while RTP decoder advanced; local rebind")));
    let stopDirect:HybridOutputController|undefined;let selectedRoute={video:false,audio:false};
    const direct=sourceMode==="camera"&&hybridExperimentEnabled(window.location?.hostname)?createHybridOutputPlayback(()=>directVideoRef.current,()=>directAudioRef.current,()=>videoRef.current,active=>bindings.setDirectAudio(active),()=>{stopDirect?.reject(undefined,"playback");},route=>{selectedRoute={video:route.video==="P2P",audio:route.audio==="P2P"};if(!disposed)setTransport(route);}):undefined;
    const clearFeed = () => { direct?.clear();bindings.clear(); setStatus(""); setAudioStatus(""); };
    const resumePlayback = (reset = false, reason: "paused" | "manual" | "room-reconnected" = "paused") => {
      if (!canPlay()) return;
      void bindings.resumeAudio(reset, reason).then(result => {
        if (!canPlay() || result === "idle") return;
        setAudioStatus(result === "playing" ? "" : result === "blocked"
          ? "Браузер заблокировал звук. Нажмите «Включить звук»."
          : "Воспроизведение звука остановлено. Нажмите «Включить звук».");
      });
    };
    const retryPlayback = () => {
      if (!canPlay()) return;
      // Call the SDK synchronously inside the click gesture for browser permission.
      resumePlayback(true, "manual");
      void room.startAudio().catch(() => undefined);
    };
    retryAudio.current = retryPlayback;
    const playbackChanged = () => resumePlayback();
    const visible = () => { if (!document.hidden) resumePlayback(); };
    const playbackTimer = window.setInterval(() => { resumePlayback(); if (canPlay()) void bindings.inspectVideoPlayback(!selectedRoute.video); }, 2000);
    room.on(RoomEvent.AudioPlaybackStatusChanged, playbackChanged);
    document.addEventListener("visibilitychange", visible);

    const matchesSource = (publication: RemoteTrackPublication) => sourceMode === "screen"
      ? publication.source === Track.Source.ScreenShare || publication.source === Track.Source.ScreenShareAudio
      : publication.source === Track.Source.Camera || publication.source === Track.Source.Microphone;
    const applyQuality = (publication: RemoteTrackPublication) => {
      if (!matchesSource(publication) || publication.kind !== Track.Kind.Video) return;
      // The camera sender owns the bitrate cap; outputs preserve its full resolution.
      publication.setVideoQuality(VideoQuality.HIGH);
    };
    const restoreTarget = () => {
      if (!canPlay()) return;
      let targetFound = false;
      const selected = new Set<RemoteTrack>();
      for (const participant of room.remoteParticipants.values()) for (const publication of participant.trackPublications.values()) {
        const wanted = remotePcOutputMatches(room, identity, sourceMode, publication, participant, remotePcSources);
        if (publication.isDesired !== wanted) publication.setSubscribed(wanted);
        if (wanted) {
          targetFound = true;
          applyQuality(publication);
          if (publication.track && !publication.isMuted) { selected.add(publication.track); bindings.attach(publication.track); }
        } else if (publication.track) {
          bindings.detach(publication.track);
        }
      }
      bindings.retain(selected);
      if (!targetFound) clearFeed();
      resumePlayback();
    };

    const stopJoinServices = () => {
      sourceAbort?.abort();
      sourceAbort = undefined;
      clearTimeout(sourceTimer);
      remotePcSources = [];
      stopDirect?.();stopDirect=undefined;direct?.clear();
      stopTelemetry?.();
      stopTelemetry = undefined;
    };
    const pollSources = async (token: string, signal: AbortSignal) => {
      try {
        const response = await fetch(REMOTE_PC_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + sessionHttpBearer(token) },
          body: JSON.stringify({ purpose: REMOTE_PC_PURPOSE, action: "read", studioId, room: roomName }),
          cache: "no-store",
          credentials: "omit",
          signal,
        });
        if (!response.ok) throw new Error("Source unavailable");
        const data = await response.json();
        if (!signal.aborted) remotePcSources = data.sources || [];
      } catch {
        if (!signal.aborted) remotePcSources = [];
      }
      if (signal.aborted) return;
      restoreTarget();
      sourceTimer = setTimeout(() => void pollSources(token, signal), 1000);
    };

    const scheduleJoin = () => {
      if (disposed || stopped || joining || retryTimer !== undefined || room.state !== ConnectionState.Disconnected) return;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void join();
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 5000);
    };
    const join = async () => {
      if (disposed || stopped || joining || room.state !== ConnectionState.Disconnected) return;
      joining = true;
      const request = new AbortController();
      const cancelRequest = () => request.abort();
      tokenAbort.signal.addEventListener("abort", cancelRequest, { once: true });
      const timeout = setTimeout(cancelRequest, 8000);
      try {
        let token: string;
        try {
          const params = new URLSearchParams({ studioId, room: roomName, identity: `output-${crypto.randomUUID()}`, targetIdentity: identity, role: "output" });
          const response = await fetch(`/api/token?${params}`, {
            cache: "no-store",
            headers: access ? { "x-castlink-view-access": access } : undefined,
            signal: request.signal,
          });
          if (disposed || stopped || request.signal.aborted) return;
          if (!response.ok) {
            if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
              stopped = true;
              setStatus("Ссылка выхода недействительна");
            } else {
              setStatus("Выход временно недоступен");
            }
            return;
          }
          const data = await response.json();
          if (disposed || stopped || request.signal.aborted) return;
          token = data.token;
          remotePcSources = data.remotePcSources || [];
        } finally {
          clearTimeout(timeout);
          tokenAbort.signal.removeEventListener("abort", cancelRequest);
        }

        await room.connect(getLiveKitUrl(), token, { autoSubscribe: false, subscriberAllowPause: false });
        if (!canPlay()) return;
        retryDelay = 500;
        setStatus("");
        stopTelemetry = startRoomTelemetry(room, roomName, token, undefined, access, () => bindings.inspectAudio(), undefined, () => sourceMode === "camera" ? [{guest:identity,sample:transportSnapshot(room,identity,selectedRoute)}] : []);
        void room.startAudio().catch(() => undefined);
        restoreTarget();
        if(direct)stopDirect=startHybridOutputClient(room,{studioId,room:roomName,token:()=>token},"output",()=>identity,canPlay,stream=>{void direct?.select(stream);},undefined,()=>transportSnapshot(room,identity,selectedRoute));
        if (sourceMode === "screen") {
          sourceAbort = new AbortController();
          void pollSources(token, sourceAbort.signal);
        }
      } catch {
        if (!disposed && !stopped) setStatus("Выход временно недоступен");
      } finally {
        joining = false;
        scheduleJoin();
      }
    };
    const reconnecting = () => {
      clearFeed();
      if (!disposed && !stopped) setStatus("Переподключение…");
    };
    const reconnected = () => {
      if (!canPlay()) return;
      setStatus("");
      restoreTarget();
      resumePlayback(true, "room-reconnected");
    };
    const disconnected = (reason?: DisconnectReason) => {
      stopJoinServices();
      clearFeed();
      if (disposed || stopped) return;
      if (reason === DisconnectReason.CLIENT_INITIATED || reason === DisconnectReason.PARTICIPANT_REMOVED ||
          reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.DUPLICATE_IDENTITY) {
        stopped = true;
        tokenAbort.abort();
        clearTimeout(retryTimer);
        setStatus("Ссылка выхода недействительна");
        return;
      }
      setStatus("Переподключение…");
      scheduleJoin();
    };
    room.on(RoomEvent.TrackSubscribed, restoreTarget);
    room.on(RoomEvent.TrackPublished, restoreTarget);
    room.on(RoomEvent.TrackUnpublished, restoreTarget);
    room.on(RoomEvent.TrackMuted, restoreTarget);
    room.on(RoomEvent.TrackUnmuted, restoreTarget);
    room.on(RoomEvent.ParticipantConnected, restoreTarget);
    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      if (participant.identity === identity || remotePcSources.some(source => source.helper.identity === participant.identity)) {
        clearFeed();
        restoreTarget();
      }
    });
    room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => bindings.detach(track));
    room.on(RoomEvent.Reconnecting, reconnecting);
    room.on(RoomEvent.Reconnected, reconnected);
    room.on(RoomEvent.Disconnected, disconnected);
    document.documentElement.classList.add("studiolink-output-document");
    void join();

    return () => {
      disposed = true;
      tokenAbort.abort();
      clearTimeout(retryTimer);
      stopJoinServices();
      window.clearInterval(playbackTimer);
      document.removeEventListener("visibilitychange", visible);
      if (retryAudio.current === retryPlayback) retryAudio.current = undefined;
      room.removeAllListeners();
      clearFeed();
      void room.disconnect();
      document.documentElement.classList.remove("studiolink-output-document");
    };
  }, [identity, studioId, roomName, sourceMode, access, accessState.ready]);

  return (
    <main className="output-page" data-castlink-clean-output="source" data-castlink-video-transport={transport.video} data-castlink-audio-transport={transport.audio}>
      <div ref={videoRef} className="output-video" />
      <div ref={audioRef} className="output-audio" />
      <div ref={directVideoRef} className="output-video" style={{position:"absolute",inset:0,pointerEvents:"none",visibility:"hidden"}} />
      <div ref={directAudioRef} className="output-audio" />
      {transportDebug && <div role="status" style={{position:"absolute",top:8,left:8,zIndex:50,padding:"6px 10px",background:"rgba(0,0,0,.8)",color:"white",font:"14px monospace",pointerEvents:"none"}}>Browser Source · video: {transport.video} · audio: {transport.audio}</div>}
      {status && <div className="output-status">{t(status)}</div>}
      {audioStatus && !status && <div className="output-status output-audio-status" role="status">{t(audioStatus)} <button type="button" onClick={() => retryAudio.current?.()}>{t("Включить звук")}</button></div>}
    </main>
  );
}
