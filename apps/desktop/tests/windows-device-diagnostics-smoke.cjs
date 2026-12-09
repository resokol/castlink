'use strict';
// Real Electron permission and recovery smoke test on an isolated Windows PC.
// Test opens the chosen default microphone briefly; no samples are read or saved.
const {app,BrowserWindow,session,systemPreferences}=require('electron');
const {createPermissionPolicy}=require('../src/permissions.cjs');
const {canNavigate}=require('../src/server-policy.cjs');
const {inspectContext}=require('../src/device-diagnostics.cjs');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'castlink-device-qa-'));
app.setName('CastLink Device QA');app.setPath('userData',root);fs.mkdirSync(path.join(root,'session'));app.setPath('sessionData',path.join(root,'session'));
if(process.argv.includes('--synthetic'))app.commandLine.appendSwitch('use-fake-device-for-media-stream');
const server=http.createServer((_req,res)=>res.end('<title>CastLink Device QA</title>'));let window;
const timeout=setTimeout(()=>{console.error('Device QA timed out');app.exit(1)},30000);
app.whenReady().then(async()=>{
 try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port,trustedOrigins=new Set([origin]);
  const ses=session.fromPartition('persist:castlink-client'),policy=createPermissionPolicy({trustedOrigins,ask:async()=>true});
  ses.setPermissionCheckHandler((contents,permission,requestedOrigin,details)=>contents===window?.webContents&&details.isMainFrame===true&&canNavigate(requestedOrigin,trustedOrigins)&&policy.check({permission,frameUrl:details.requestingUrl||requestedOrigin,isMainFrame:details.isMainFrame,mediaTypes:details.mediaType?[details.mediaType]:undefined}));
  ses.setPermissionRequestHandler((contents,permission,callback,details)=>{
   if(contents!==window?.webContents){callback(false);return;}
   policy.request({permission,frameUrl:details.requestingUrl,isMainFrame:details.isMainFrame,mediaTypes:details.mediaTypes}).then(callback,()=>callback(false));
  });
  window=new BrowserWindow({show:false,webPreferences:{session:ses,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,backgroundThrottling:false}});
  await policy.request({permission:'media',frameUrl:origin,isMainFrame:true,mediaTypes:['video']});
  await window.loadURL(origin);
  const diagnostic=inspectContext(window,policy,trustedOrigins,systemPreferences);
  const before=await diagnostic.inventory(),consentBefore=diagnostic.consent();
  assert.equal(before.audioinput,0);assert.equal(before.audiooutput,0);assert.equal(consentBefore.audio,false);assert.equal(consentBefore.video,true);
  const microphone=await diagnostic.microphone(),after=await diagnostic.inventory(),consentAfter=diagnostic.consent();
  assert.equal(microphone.ok,true,JSON.stringify(microphone));assert.ok(after.audioinput>0,JSON.stringify(after));assert.equal(consentAfter.audio,true);assert.equal(consentAfter.speaker,true);
  if(!process.argv.includes('--synthetic'))assert.ok(after.audiooutput>0,'physical Windows audio outputs missing');
  console.log(JSON.stringify({electron:process.versions.electron,before,after,consentBefore,consentAfter,microphone}));
  window.destroy();server.close();clearTimeout(timeout);app.exit(0);
 }catch(error){console.error(error);clearTimeout(timeout);app.exit(1);}
});
