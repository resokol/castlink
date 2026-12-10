import { Room, RoomEvent, Track } from 'livekit-client';
import { startRoomSessionAuthorization } from '../../lib/room-session-authorization.ts';
import { sessionHttpBearer } from '../../lib/session-http-bearer.ts';

const room = new Room({ adaptiveStream:false, dynacast:false });
let source, authorization, animation, video, reconnects=0, disconnects=0;
room.on(RoomEvent.Reconnecting,()=>reconnects++);
room.on(RoomEvent.SignalReconnecting,()=>reconnects++);
room.on(RoomEvent.Disconnected,()=>disconnects++);
room.on(RoomEvent.TrackSubscribed, track=>{
  if(track.kind===Track.Kind.Video){ video=track.attach(); video.muted=true;video.autoplay=true;document.body.append(video);void video.play(); }
});
window.sessionAuthTest = {
  async connect(url,token,publish,viewAccess=""){
    source=token;await room.connect(url,token);
    if(publish){
      const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;document.body.append(canvas);
      const context=canvas.getContext('2d');let frame=0;
      const draw=()=>{context.fillStyle=frame++%2?'#537d9a':'#c5652d';context.fillRect(0,0,320,180);context.fillStyle='#fff';context.fillText(String(frame),20,25);animation=requestAnimationFrame(draw);};draw();
      const track=canvas.captureStream(20).getVideoTracks()[0];await room.localParticipant.publishTrack(track,{source:Track.Source.Camera});
    }
    authorization=startRoomSessionAuthorization(room,room.name,token,undefined,viewAccess);await authorization.ready;
    return {sid:room.localParticipant.sid,state:room.state};
  },
  snapshot(){return {sid:room.localParticipant.sid,state:room.state,reconnects,disconnects,frames:video?.getVideoPlaybackQuality().totalVideoFrames??0,width:video?.videoWidth??0,auth:authorization?.status(),renewed:source!==sessionHttpBearer(source)};},
  async probe(){const response=await fetch('/probe',{headers:{authorization:`Bearer ${sessionHttpBearer(source)}`}});return response.status;},
  async close(){authorization?.stop();if(animation)cancelAnimationFrame(animation);await room.disconnect();}
};
