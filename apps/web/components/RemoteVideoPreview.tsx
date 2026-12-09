"use client";


import { useRemotePc } from '@/lib/use-remote-pc';
import { resolveRemotePcScreen } from '@/lib/remote-pc-sources';
import { useI18n } from "@/components/I18nProvider";
import { useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track, type RemoteVideoTrack } from "livekit-client";
import { useVideoRotation } from "@/lib/video-rotation";

function VideoSourcePreview({ room, identity, source, title, rotate, enabled, studioImage = false, showUnavailable = true }: {
  room: Room; identity: string; source: Track.Source.Camera | Track.Source.ScreenShare; title: string; rotate: boolean; enabled: boolean; studioImage?: boolean; showUnavailable?: boolean;
}) {
  const { t, locale } = useI18n();
  const remotePc=useRemotePc(room);
  const ref = useRef<HTMLVideoElement>(null);
  useVideoRotation(rotate ? room : undefined, identity, ref, studioImage);
  const [available, setAvailable] = useState(false);
  const [published, setPublished] = useState(false);
  const sourcesRef = useRef(remotePc.sources);
  sourcesRef.current = remotePc.sources;
  const updateRef = useRef<() => void>(() => {});
  useEffect(() => {
    const element = ref.current;
    let attached: RemoteVideoTrack | undefined;
    let nativeTrack: MediaStreamTrack | undefined;
    const detach = () => {
      if (element && attached) attached.detach(element);
      attached = undefined; nativeTrack = undefined;
      if (element) element.srcObject = null;
    };
    const update = () => {
      const publication = source===Track.Source.ScreenShare ? resolveRemotePcScreen(room,identity,sourcesRef.current)?.publication : room.remoteParticipants.get(identity)?.getTrackPublication(source);
      const track = publication?.track as RemoteVideoTrack | undefined;
      setPublished(!!publication);
      const ready = enabled && !!track && !publication?.isMuted;
      setAvailable(ready);
      if (element && ready && track) {
        if (attached !== track || nativeTrack !== track.mediaStreamTrack || !element.srcObject) { detach(); track.attach(element); attached = track; nativeTrack = track.mediaStreamTrack; }
      } else detach();
    };
    const events = [RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished,
      RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.ParticipantDisconnected, RoomEvent.Reconnected];
    events.forEach(event => room.on(event, update));
    updateRef.current = update;
    update();
    return () => { events.forEach(event => room.off(event, update)); updateRef.current = () => {}; detach(); };
  }, [room, identity, source, enabled]);
  useEffect(() => { if (source === Track.Source.ScreenShare) updateRef.current(); }, [source, remotePc.sources]);
  return <div className="remote-video-source" data-video-source={source} hidden={!showUnavailable && !published}>
    <video ref={ref} autoPlay playsInline muted hidden={!available} aria-label={`${title}: ${identity}`} />
    {!available && <span>{enabled ? t("{title} не включено", { title: title }) : t("Видео скрыто у вас")}</span>}
  </div>;
}

export function RemoteVideoPreview({ room, identity, camera = true, screen = true, enabled = true, studioImage = false }: {
  room: Room; identity: string; camera?: boolean; screen?: boolean; enabled?: boolean; studioImage?: boolean;
}) {
  const { t, locale } = useI18n();
  return <div className="remote-video-preview">
    {camera && <VideoSourcePreview room={room} identity={identity} source={Track.Source.Camera} title={t("Камера")} rotate enabled={enabled} studioImage={studioImage} />}
    {screen && <VideoSourcePreview room={room} identity={identity} source={Track.Source.ScreenShare} title={t("Экран / приложение")} rotate={false} enabled={enabled} showUnavailable={false} />}
  </div>;
}
