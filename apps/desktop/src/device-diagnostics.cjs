'use strict';
const {isTrustedFrame}=require('./server-policy.cjs');
// No device names/IDs, samples, room credentials or URLs leave the renderer.
const inventoryScript=`(async()=>{
  const result={audioinput:0,audiooutput:0,videoinput:0,unnamed:0,speakerSelection:false,error:null};
  try{
    result.speakerSelection='setSinkId' in HTMLMediaElement.prototype;
    for(const d of await navigator.mediaDevices.enumerateDevices()){
      if(!['audioinput','audiooutput','videoinput'].includes(d.kind))continue;
      if(d.deviceId&&d.label)result[d.kind]++;else result.unnamed++;
    }
  }catch(e){result.error=e?.name||'Error'}
  return result;
})()`;
const microphoneScript=`(async()=>{
  let s;
  try{s=await navigator.mediaDevices.getUserMedia({audio:true,video:false});return {ok:s.getAudioTracks().some(t=>t.readyState==='live'),error:null}}
  catch(e){return {ok:false,error:e?.name||'Error'}}
  finally{s?.getTracks().forEach(t=>t.stop())}
})()`;
const errors=new Set(['NotFoundError','NotAllowedError','NotReadableError','OverconstrainedError','AbortError','SecurityError','InvalidStateError','TypeError','Error']);
const safeError=value=>value===null?null:errors.has(value)?value:'Error';
const count=value=>Number.isSafeInteger(value)&&value>=0&&value<=1000?value:0;
function inspectContext(window,policy,trustedOrigins,systemPreferences){
  const frame=window.webContents.mainFrame,frameUrl=frame.url;
  const current=()=>!window.isDestroyed()&&window.webContents.mainFrame===frame&&frame.url===frameUrl&&isTrustedFrame({frameUrl,isMainFrame:true,trustedOrigins});
  if(!current())throw Error('DEVICE_CONTEXT');
  const request=(permission,mediaTypes)=>({permission,frameUrl,isMainFrame:true,mediaTypes});
  const osStatus=kind=>{try{const value=systemPreferences?.getMediaAccessStatus(kind);return ['not-determined','granted','denied','restricted','unknown'].includes(value)?value:'unknown'}catch{return 'unknown'}};
  return {current,request,consent:()=>({audio:policy.check(request('media',['audio'])),video:policy.check(request('media',['video'])),speaker:policy.check(request('speaker-selection')),osMicrophone:osStatus('microphone'),osCamera:osStatus('camera')}),
    async inventory(){
      if(!current())throw Error('DEVICE_CONTEXT');
      const v=await frame.executeJavaScript(inventoryScript,false);
      if(!current())throw Error('DEVICE_CONTEXT');
      return {audioinput:count(v?.audioinput),audiooutput:count(v?.audiooutput),videoinput:count(v?.videoinput),unnamed:count(v?.unnamed),speakerSelection:v?.speakerSelection===true,error:safeError(v?.error)};
    },
    async microphone(){
      if(!current())throw Error('DEVICE_CONTEXT');
      if(!await policy.request(request('media',['audio']))||!current())return {ok:false,error:'NotAllowedError'};
      // The native menu explicitly asks for a short local-only test. Never
      // substitute a fake microphone or alter existing published tracks.
      const v=await frame.executeJavaScript(microphoneScript,false);
      if(!current())throw Error('DEVICE_CONTEXT');
      return {ok:v?.ok===true,error:safeError(v?.error)};
    }};
}
module.exports={inspectContext,inventoryScript,microphoneScript};
