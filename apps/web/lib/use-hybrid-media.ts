"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Room } from "livekit-client";
import { createHybridMediaRoom } from "./hybrid-media-room";
import type { DirectMediaReason, DirectMediaStatus } from "./hybrid-media-peer";

export type HybridView = { state: DirectMediaStatus; stream?: MediaStream; reason?: DirectMediaReason };
export const emptyHybridViews: Record<string, HybridView> = {};
import { hybridExperimentEnabled } from "./hybrid-feature";
export { hybridExperimentEnabled } from "./hybrid-feature";
export function useHybridMedia(room: Room, authorized: boolean) {
  const [enabled, setEnabled] = useState(false);
  const [views, setViews] = useState<Record<string, HybridView>>(emptyHybridViews);
  const [audioReady, setAudioReady] = useState<Record<string,boolean>>({});
  const onAudioSelected = useCallback((identity:string,ready:boolean) => setAudioReady(previous => previous[identity] === ready ? previous : {...previous,[identity]:ready}), []);
  const controller = useRef<ReturnType<typeof createHybridMediaRoom> | null>(null);
  const authority = useRef(authorized); authority.current = authorized;
  useEffect(() => { setEnabled(hybridExperimentEnabled(window.location.hostname)); }, []);
  useEffect(() => {
    if (!enabled || !authorized) { setViews(emptyHybridViews); return; }
    let alive = true;
    const instance = createHybridMediaRoom(room, {
      configuration: { bundlePolicy: "max-bundle", iceServers: [{urls: "stun:turn.node2.castlink.ru:3478"}] },
      authorized: () => alive && authority.current,
      allowSource: () => alive && authority.current,
      onState: (identity, state, stream, reason) => {
        if (alive) {
          if (state !== "direct") setAudioReady(previous => ({...previous,[identity]:false}));
          setViews(previous => ({...previous, [identity]: {state, stream, reason}}));
        }
      },
    });
    controller.current = instance;
    return () => { alive = false; controller.current = null; instance.close(); setViews(emptyHybridViews); setAudioReady({}); };
  }, [room, enabled, authorized]);
  const start = useCallback((identity: string) => {
    void controller.current?.start(identity).catch(() => setViews(previous => ({...previous, [identity]: {state:"fallback", reason:"negotiation"}})));
  }, []);
  const stop = useCallback((identity: string) => { controller.current?.stop(identity); }, []);
  const activeViews = enabled && authorized ? views : emptyHybridViews;
  const selectedAudio = Object.fromEntries(Object.entries(audioReady).filter(([identity,ready])=>ready && activeViews[identity]?.state === "direct"));
  return { enabled: enabled && authorized, views: activeViews, selectedAudio, onAudioSelected, start, stop };
}

export function hybridFailureMessage(reason?:DirectMediaReason):string {
  switch(reason){
    case "gather-timeout": return "ICE: не завершён сбор кандидатов";
    case "answer-timeout": return "Сигналинг: нет ответа второго участника";
    case "connect-timeout": return "ICE/DTLS: прямой маршрут не установился";
    case "media-timeout": return "Соединение есть, нет подтверждённого декодирования";
    case "ice": return "ICE: соединение потеряно";
    case "relay": return "Прямой маршрут недоступен (TURN)";
    case "stalled": return "Остановилось декодирование";
    case "permission": return "Источник или права изменились";
    case "negotiation": return "Не удалось согласовать соединение";
    case "timeout": return "Истекло время подготовки";
    default: return "";
  }
}
