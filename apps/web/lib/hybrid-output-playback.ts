/** Own a second set of output elements, leaving the subscribed SFU decoding. */
export function createHybridOutputPlayback(video:()=>HTMLElement|null,audio:()=>HTMLElement|null,sfuVideo:()=>HTMLElement|null,setSfuAudio:(active:boolean)=>void,onFailure:()=>void,onRoute?:(route:{video:"SFU"|"P2P";audio:"SFU"|"P2P"})=>void){
  let version=0,cleanup:(()=>void)|undefined;
  function clear(){
    version++;cleanup?.();cleanup=undefined;
    const base=sfuVideo();if(base)base.style.visibility="";
    const direct=video();if(direct)direct.style.visibility="hidden";
    setSfuAudio(false);onRoute?.({video:"SFU",audio:"SFU"});
  }
  async function select(stream?:MediaStream){
    clear();if(!stream)return;
    const ticket=version,vc=video(),ac=audio(),base=sfuVideo();
    if(!vc||!ac||!base)return;
    const vt=stream.getVideoTracks().find(t=>t.readyState==="live"&&!t.muted),at=stream.getAudioTracks().find(t=>t.readyState==="live"&&!t.muted);
    const v=vt?document.createElement("video"):undefined,a=at?document.createElement("audio"):undefined;
    const listeners:{track:MediaStreamTrack;fn:()=>void}[]=[];
    const fail=()=>{if(ticket===version){clear();onFailure();}};
    if(v&&vt){v.muted=true;v.autoplay=true;v.playsInline=true;v.srcObject=new MediaStream([vt]);v.style.visibility="hidden";vc.append(v);}
    if(a&&at){a.muted=true;a.autoplay=true;a.srcObject=new MediaStream([at]);ac.append(a);}
    cleanup=()=>{if(a){a.muted=true;a.srcObject=null;a.remove();}if(v){v.srcObject=null;v.remove();}for(const {track,fn} of listeners){track.removeEventListener("ended",fn);track.removeEventListener("mute",fn);}};
    for(const track of [vt,at])if(track){track.addEventListener("ended",fail);track.addEventListener("mute",fail);listeners.push({track,fn:fail});}
    try{
      await Promise.all([v?.play(),a?.play()]);if(ticket!==version)return;
      if(v&&!v.videoWidth)throw Error("No decoded frame");
      if(v){base.style.visibility="hidden";vc.style.visibility="visible";v.style.visibility="visible";}
      if(a){setSfuAudio(true);a.muted=false;}
      onRoute?.({video:v?"P2P":"SFU",audio:a?"P2P":"SFU"});
    }catch{fail();}
  }
  return{select,clear};
}
