'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {inspectContext,inventoryScript,microphoneScript}=require('../src/device-diagnostics.cjs');
const {createPermissionPolicy}=require('../src/permissions.cjs');
function fixture(allow=true){
 const trustedOrigins=new Set(['https://example.test']),calls=[],prompts=[];
 const frame={url:'https://example.test/studio#private',executeJavaScript:async script=>{calls.push(script);return script===inventoryScript?{audioinput:1,audiooutput:2,videoinput:3,unnamed:0,speakerSelection:true,error:null,deviceId:'private'}:{ok:true,error:null}}};
 const window={webContents:{mainFrame:frame},isDestroyed:()=>false};
 const policy=createPermissionPolicy({trustedOrigins,ask:async request=>{prompts.push(request.mediaTypes);return allow}});
 const context=inspectContext(window,policy,trustedOrigins,{getMediaAccessStatus:()=> 'granted'});
 return {frame,context,policy,calls,prompts,window};
}
test('inventory is passive and contains only sanitized counts; microphone permission is independent',async()=>{
 const f=fixture();assert.equal(f.context.consent().audio,false);
 assert.deepEqual(await f.context.inventory(),{audioinput:1,audiooutput:2,videoinput:3,unnamed:0,speakerSelection:true,error:null});
 assert.equal(f.prompts.length,0);
 assert.deepEqual(await f.context.microphone(),{ok:true,error:null});
 assert.deepEqual(f.prompts,[['audio']]);assert.equal(f.context.consent().audio,true);assert.equal(f.context.consent().video,false);assert.equal(f.context.consent().speaker,true);
 assert.deepEqual(f.calls,[inventoryScript,microphoneScript]);assert.match(microphoneScript,/finally\{s\?\.getTracks\(\)\.forEach\(t=>t\.stop\(\)\)/);
});
test('denied permission does not capture or grant another device',async()=>{
 const f=fixture(false);assert.deepEqual(await f.context.microphone(),{ok:false,error:'NotAllowedError'});assert.equal(f.calls.length,0);assert.equal(f.context.consent().audio,false);
});
test('navigation rejects stale diagnostics',async()=>{
 const f=fixture();f.frame.url='https://other.test/';await assert.rejects(f.context.inventory(),/DEVICE_CONTEXT/);await assert.rejects(f.context.microphone(),/DEVICE_CONTEXT/);assert.equal(f.calls.length,0);assert.equal(f.prompts.length,0);
});
