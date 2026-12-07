"use client";

import { CasterToolbarSlots } from "./CasterToolbarSlots";
import { CoPresentationNavigationProvider, useCoPresentationNavigation } from './CoPresentationNavigation';
import { presentationImageContains, presentationInputDirection, presentationInteractiveSelector } from '@/lib/co-presentation-navigation';
import { useI18n } from "@/components/I18nProvider";
import { translateWorkspaceMessage } from "@/lib/i18n/workspaces";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { exitCssFullscreen, toggleElementFullscreen } from "@/lib/fullscreen";
import { watchFullscreenChrome } from "@/lib/fullscreen-chrome";
import { ConferenceScene, type ConferenceSceneItem } from "@/components/ConferenceScene";
import { useRemotePc } from '@/lib/use-remote-pc';
import { RemotePcOwnerStatus } from './RemotePcOwnerStatus';
import { RemotePcTileControls } from './RemotePcTileControls';
import { useRemotePcTile } from '@/lib/use-remote-pc-tile';
import { remotePcHumanTracks } from '@/lib/remote-pc-sources';
import { Track } from "livekit-client";
import { HybridVideo, HybridAudio } from "./HybridMediaPlayback";
import type { HybridView } from "@/lib/use-hybrid-media";
import type { MonitorPreference } from "@/lib/personal-monitoring";
import { isVerifiedTalkback } from "@/lib/talkback-policy";
import { useVideoRotation } from "@/lib/video-rotation";
import { ScreenShareButton } from "@/components/ScreenShareButton";
import { GuestCameraButton } from "@/components/GuestCameraButton";
import { RoomReactions } from "@/components/RoomReactions";
import { RoomChat } from "@/components/RoomChat";
import { MonitorVideoPauseBadge } from "./MonitorVideoPauseBadge";
import type { RoomChatSession } from "@/lib/use-persistent-room-chat";
import { useRoomContext, useEnsureTrackRef, type ParticipantTileProps, useTracks, ParticipantTile, AudioTrack, ControlBar, ChatToggle, LayoutContextProvider, useCreateLayoutContext } from "@livekit/components-react";
function RotatedParticipantTile(props: ParticipantTileProps & {displayName?:string;readOnly?:boolean;hybridView?:HybridView;hybridStop?:(identity:string)=>void}) {
  const { t, locale } = useI18n();
  const room = useRoomContext(), track = useEnsureTrackRef(props.trackRef);
  const ref = useRef<HTMLDivElement>(null);
  useVideoRotation(track.source === Track.Source.Camera ? room : undefined, track.participant.identity, ref);
  const shell = useRef<HTMLDivElement>(null);
  const remoteInput = useRemotePcTile(room,shell,track,props.readOnly);
  const navigation = useCoPresentationNavigation();
  const grant = track.source === Track.Source.ScreenShare
    ? navigation?.grants.find(item => item.ownerIdentity === track.participant.identity && item.ownerSid === track.participant.sid && item.trackSid === track.publication?.trackSid) : undefined;
  const input = (event: React.KeyboardEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) => {
    const element = shell.current, target = event.target as Element;
    if (remoteInput.available || remoteInput.sourceAvailable || !element || !grant?.ready || !element.contains(target) || !track.publication?.track || track.publication.isMuted || track.publication.track.mediaStreamTrack.readyState !== 'live') return;
    const video = element.querySelector('video');
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || video.paused || video.ended) return;
    const click = event.type === 'click';
    // A portal, menu, camera or participant decoration is not the presentation.
    const interactive = !!target.closest(presentationInteractiveSelector) || click && target !== video;
    if (click && !interactive) element.focus({preventScroll:true});
    const direction = presentationInputDirection({ focused: document.activeElement === element, visible: document.visibilityState === 'visible', interactive, type: click ? 'click' : 'keydown', altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, key: 'key' in event ? event.key : undefined, repeat: 'repeat' in event ? event.repeat : false, button: 'button' in event ? event.button : undefined, detail: 'detail' in event ? event.detail : undefined });
    if (!direction) return;
    if (click && 'clientX' in event && !presentationImageContains(video.getBoundingClientRect(),video.videoWidth,video.videoHeight,event.clientX,event.clientY,getComputedStyle(video).objectFit)) return;
    event.preventDefault(); event.stopPropagation(); grant.navigate(direction);
  };
  useEffect(() => {
    const element = shell.current;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && element) exitCssFullscreen(element); };
    const stopChrome = element ? watchFullscreenChrome(element) : undefined;
    document.addEventListener("keydown", escape);
    return () => { stopChrome?.(); document.removeEventListener("keydown", escape); if (element) exitCssFullscreen(element); };
  }, []);
  return <div className="castlink-tile-shell" tabIndex={grant || remoteInput.available ? 0 : undefined} aria-label={grant ? (locale === 'ru' ? 'Презентация: стрелки влево/вправо, щелчок — вперёд' : locale === 'en' ? 'Presentation: left/right arrows, click for next' : '演示：左右方向键，点击下一页') : undefined} onKeyDown={input} onClick={input} data-remote-pc-alias={!!props.displayName || undefined} data-presentation-controls={!!grant || undefined} data-local-camera={track.participant.isLocal && track.source === Track.Source.Camera || undefined} ref={shell}>
    <ParticipantTile {...(({hybridView: _hybridView, hybridStop: _hybridStop, ...tile}) => tile)(props)} ref={ref} />
    {track.source === Track.Source.Camera && !track.participant.isLocal && props.hybridView && props.hybridStop && <HybridVideo room={room} identity={track.participant.identity} view={props.hybridView} enabled={!!track.publication?.track && !track.publication?.isMuted} onFailure={props.hybridStop} />}
    {props.readOnly && <MonitorVideoPauseBadge connection={room.state} publication={track.publication} />}
    {props.displayName && <span className="remote-pc-owner-label">{props.displayName}</span>}
    <RemotePcTileControls control={remoteInput} />
    {!props.readOnly && track.participant.isLocal && track.source===Track.Source.ScreenShare && <RemotePcOwnerStatus room={room} />}
    <button type="button" className="castlink-tile-fullscreen" title={t("На весь экран / свернуть")} aria-label={t("На весь экран: {value0}", { value0: track.participant.name || "Участник" })} onClick={event => { event.stopPropagation(); if (shell.current) void toggleElementFullscreen(shell.current); }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
    </button>
  </div>;
}

/** Filter before AudioTrack creates any playback element; monitoring owns subscriptions. */
export function ConferenceAudioRenderer({ studioOnly, noGuestAudio = false, directAudio }: { studioOnly: boolean; noGuestAudio?: boolean; directAudio?:Record<string,boolean> }) {
  const tracks = useTracks([Track.Source.Microphone, Track.Source.ScreenShareAudio, Track.Source.Unknown], { onlySubscribed: true });
  const room=useRoomContext(),remotePc=useRemotePc(room);
  const audible = remotePcHumanTracks(room,tracks,remotePc.sources).filter(({trackRef:track,owner}) => !owner.isLocal && track.publication?.kind === Track.Kind.Audio &&
    (!studioOnly || owner.identity.startsWith("studio-panel-") || isVerifiedTalkback(track.participant)) &&
    (!noGuestAudio || !owner.identity.startsWith("guest-")) && !(track.source === Track.Source.Microphone && directAudio?.[owner.identity]));
  return <div style={{ display: "none" }}>{audible.map(({trackRef}) => <AudioTrack key={`${trackRef.participant.identity}:${trackRef.publication.trackSid}`} trackRef={trackRef} />)}</div>;
}

function RoomConferenceContent({ chatSession, studioOnly, onLeave, readOnly = false, microphoneControl, cameraControl, controlsDisabled = false, noGuestAudio = false, showLeaveButton = true, workspaceLayout = false, extraControls, settingsControl, transportControl, selfPreviewVisible = true, onToggleSelfPreview, sceneControlsTarget, hybrid }: { hybrid?: {views:Record<string,HybridView>;selectedAudio:Record<string,boolean>;onAudioSelected:(identity:string,ready:boolean)=>void;stop:(identity:string)=>void;preferences:Record<string,MonitorPreference>;output?:string;listenGain?:number}; sceneControlsTarget?: HTMLElement | null; selfPreviewVisible?: boolean; onToggleSelfPreview?: () => void; workspaceLayout?: boolean; transportControl?: ReactNode; extraControls?: ReactNode; settingsControl?: ReactNode; chatSession?: RoomChatSession; showLeaveButton?: boolean; noGuestAudio?: boolean; studioOnly: boolean; onLeave: () => void; readOnly?: boolean; microphoneControl?: ReactNode; cameraControl?: ReactNode; controlsDisabled?: boolean }) {
  const { t, locale } = useI18n();
  const room = useRoomContext();
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }, { source: Track.Source.ScreenShare, withPlaceholder: false }], { onlySubscribed: false });
  const remotePc=useRemotePc(room);
  const visible = remotePcHumanTracks(room,tracks,remotePc.sources).filter(({trackRef:t,owner}) => studioOnly ? owner.identity.startsWith("studio-panel-") || workspaceLayout && owner.isLocal && t.source === Track.Source.Camera : owner.isLocal || owner.identity.startsWith("guest-") || owner.identity.startsWith("studio-panel-") || owner.identity.startsWith("studio-moderator-"));
  const layout = useCreateLayoutContext();
  const [showChat, setShowChat] = useState(false);
  const [deviceError, setDeviceError] = useState("");
  const moreId = useId();
  const [uploadTarget, setUploadTarget] = useState<HTMLDivElement | null>(null);
  const [compactControls,setCompactControls] = useState(false), [moreOpen,setMoreOpen] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width:700px), (max-height:600px) and (orientation:landscape)');
    const update = () => setCompactControls(query.matches); update();
    query.addEventListener('change',update); return () => query.removeEventListener('change',update);
  }, []);
  const displayTracks = visible;
  const items: ConferenceSceneItem[] = displayTracks.map(({trackRef:track,owner}) => ({
    id: `${owner.identity}:${owner.sid}:${track.source}`,
    identity: owner.identity,
    kind: track.source === Track.Source.ScreenShare ? 'screen' : 'camera',
    node: <RotatedParticipantTile readOnly={readOnly} trackRef={track} displayName={owner!==track.participant ? owner.name||owner.identity : undefined} hybridView={hybrid?.views[owner.identity]} hybridStop={hybrid?.stop} />,
    primaryVideo: workspaceLayout && !readOnly && !track.participant.isLocal ? track.publication : undefined,
    secondaryOnly: workspaceLayout && studioOnly && track.participant.isLocal && track.source === Track.Source.Camera,
    hidden: workspaceLayout && track.participant.isLocal && track.source === Track.Source.Camera && !selfPreviewVisible,
  }));
  const galleryCount = items.filter(item => !item.hidden && !item.secondaryOnly).length;
  const shareActions = <div className="conference-more-actions" data-open={moreOpen} onKeyDown={event => { if (event.key === "Escape" && moreOpen) { setMoreOpen(false); event.currentTarget.querySelector<HTMLButtonElement>(".conference-more-toggle")?.focus(); } }}><button type="button" className="conference-more-toggle" aria-expanded={compactControls && moreOpen} aria-label={t("Дополнительные действия")} title={t("Дополнительные действия")} onClick={() => setMoreOpen(value => !value)}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></button><div>
    {!readOnly && <ScreenShareButton room={room} toolbar />}{!readOnly && transportControl}
  </div></div>;
  const legacyTransport = <div className="guest-control-row">
    {!readOnly && microphoneControl}{!readOnly && (cameraControl || <GuestCameraButton onError={setDeviceError} disabled={controlsDisabled} />)}
    {!readOnly && !microphoneControl && <ControlBar controls={{ leave:false,camera:false,microphone:true,chat:false,screenShare:false }} />}
    {!studioOnly && <ChatToggle className="castlink-chat-toggle" title={t("Открыть чат")} aria-label={t("Чат")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v12H9l-5 4V4Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg><span>{t("Чат")}</span></ChatToggle>}
    {!readOnly && <RoomReactions room={room} />}
    {shareActions}
  </div>;

  const action = (control: ReactNode, caption: string, kind: string) => <div className={`caster-toolbar-item caster-toolbar-${kind}`}>
    {control}<span className="caster-toolbar-caption" aria-hidden="true">{caption}</span>
  </div>;
  const transport = workspaceLayout ? <div className="guest-control-row caster-action-toolbar">
    {!readOnly && action(microphoneControl || <ControlBar controls={{ leave:false,camera:false,microphone:true,chat:false,screenShare:false }} />, t("Микрофон"), "microphone")}
    {!readOnly && action(cameraControl || <GuestCameraButton onError={setDeviceError} disabled={controlsDisabled} />, t("Камера"), "camera")}
    {!studioOnly && action(<ChatToggle className="castlink-chat-toggle" title={t("Открыть чат")} aria-label={t("Чат")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v12H9l-5 4V4Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg></ChatToggle>, t("Чат"), "chat")}
    {!readOnly && action(<RoomReactions room={room} />, t("Реакции"), "reactions")}
    {!readOnly && action(<ScreenShareButton room={room} toolbar />, t("Демонстрация"), "share")}
    {settingsControl && action(settingsControl, t("Настройки"), "settings")}
    {!readOnly && <button type="button" className="caster-more-toggle" hidden={!compactControls} aria-label={t("Дополнительные действия")} title={t("Дополнительные действия")} popoverTarget={moreId} aria-haspopup="dialog" aria-controls={moreId} aria-expanded={compactControls && moreOpen}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>}
    <div id={moreId} className="caster-secondary-actions" popover={compactControls ? "auto" : undefined} role={compactControls ? "dialog" : undefined} aria-label={t("Дополнительные действия")} onToggle={event => setMoreOpen(event.newState === "open")}>
      <header className="caster-more-heading"><h2>{t("Дополнительные действия")}</h2><button type="button" popoverTarget={moreId} popoverTargetAction="hide" aria-label={t("Закрыть")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button></header>
      <div className="caster-upload-slot" ref={setUploadTarget} />
    </div>
    {!readOnly && action(<button type="button" className="caster-toolbar-exit" aria-label={t("Выйти из комнаты")} title={t("Выйти из комнаты")} onClick={onLeave}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15c5-6 13-6 18 0l-2 4-5-2v-3h-4v3l-5 2Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg></button>, t("Выйти"), "leave")}
  </div> : legacyTransport;
  const footer = <footer className="castlink-conference-footer">
    {workspaceLayout ? <div className="caster-toolbar-main">{transport}{!readOnly && transportControl}{extraControls && <div className="caster-extra-controls">{extraControls}</div>}</div> : transport}
    {!workspaceLayout && settingsControl && <div className="caster-settings-slot">{settingsControl}</div>}
    {deviceError && <p className="media-device-error" role="alert">{translateWorkspaceMessage(t, deviceError)}</p>}
    {!readOnly && !workspaceLayout && <p className="screen-share-hint">{t("Кнопка показа экрана позволяет выбрать экран или окно приложения. Чтобы передать звук, включите его в диалоге браузера, если такая настройка доступна.")}</p>}
  </footer>;
  return <CasterToolbarSlots.Provider value={{upload: uploadTarget, cameraEffects: null}}><div className={workspaceLayout ? "lk-video-conference caster-conference" : "lk-video-conference"} data-workspace-chat={workspaceLayout ? !studioOnly && showChat : undefined} data-lk-theme="default" data-studio-only={studioOnly || undefined} data-self-preview={selfPreviewVisible} data-single-participant={galleryCount === 1} data-track-count={galleryCount}>
    <LayoutContextProvider value={layout} onWidgetChange={state => setShowChat(state.showChat)}>
      <div className="lk-video-conference-inner">
        {studioOnly && <div className="studio-only-notice" role="status">{t("Студия включила только свой просмотр")}</div>}
        {workspaceLayout && studioOnly && galleryCount === 0 && visible.length > 0 && <p className="conference-waiting" role="status">{t("Ожидание эфира студии…")}</p>}
        <ConferenceScene items={items} room={room} controlsTarget={workspaceLayout ? sceneControlsTarget : undefined} mobileDefaultTiles={workspaceLayout} />
        {!workspaceLayout && footer}
        {showLeaveButton && !workspaceLayout && <button className="room-leave-button" onClick={onLeave}>{t("Выйти из комнаты")}</button>}
      </div>
      {!studioOnly && <RoomChat visible={showChat} persistent={false} session={chatSession} />}
      {workspaceLayout && footer}
    </LayoutContextProvider>
    <ConferenceAudioRenderer studioOnly={studioOnly} noGuestAudio={noGuestAudio} directAudio={hybrid?.selectedAudio} />
    {hybrid && <HybridAudio views={hybrid.views} preferences={hybrid.preferences} output={hybrid.output} listenGain={hybrid.listenGain} selected={hybrid.selectedAudio} onSelected={hybrid.onAudioSelected} onFailure={hybrid.stop} />}
  </div></CasterToolbarSlots.Provider>;
}

/** The provider changes control authority without remounting any media tile. */
export function RoomConference(props: React.ComponentProps<typeof RoomConferenceContent>) {
  return <CoPresentationNavigationProvider><RoomConferenceContent {...props} /></CoPresentationNavigationProvider>;
}
