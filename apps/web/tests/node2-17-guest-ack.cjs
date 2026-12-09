const assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),{load}=require('./load-typescript.cjs'),{RoomEvent}=require('livekit-client');
const {watchGuestMediaSettings}=load('../lib/guest-media-control-client.ts');
const {GUEST_MEDIA_SETTINGS_TOPIC}=load('../lib/guest-media-control.ts');
(async()=>{
 const room=new EventEmitter();room.state='connected';room.localParticipant={sid:'PA-test'};
 const requests=[];let applied=0,failures=1,pending;
 const oldFetch=global.fetch,errors=[];
 global.fetch=async(_,options)=>{const body=JSON.parse(options.body);requests.push(body);if(body.commandId&&!body.phase&&failures-- >0)throw Error('lost HTTP response');return{ok:true,status:200,json:async()=>body.commandId?{ok:true}:{ok:true,command:pending}};};
 const watcher=watchGuestMediaSettings(room,{studioId:'tenant-test',roomName:'test',identity:'guest-test',token:'fixture',state:()=>({videoCodec:'h264',actualVideoCodec:'h264',videoEnabled:true}),apply:async()=>{applied++;},onError:m=>errors.push(m)});
 try{
 const now=Date.now(),msg=new TextEncoder().encode(JSON.stringify({id:'codec-retry',participantSid:'PA-test',issuedAt:now,expiresAt:now+60000,patch:{videoCodec:'h264'}}));
 room.emit(RoomEvent.DataReceived,msg,undefined,undefined,GUEST_MEDIA_SETTINGS_TOPIC);
 await new Promise(r=>setTimeout(r,1800));
 assert.equal(applied,1);assert.equal(requests.filter(r=>r.commandId==='codec-retry'&&!r.phase).length,2,'lost ACK must retry');
 room.emit(RoomEvent.DataReceived,msg,undefined,undefined,GUEST_MEDIA_SETTINGS_TOPIC);
 await new Promise(setImmediate);assert.equal(applied,1);assert.deepEqual(errors,[]);
 pending={id:'codec-http',participantSid:'PA-test',issuedAt:Date.now(),expiresAt:Date.now()+60000,patch:{videoCodec:'h264'}};
 watcher.report();await new Promise(r=>setTimeout(r,30));
 assert.equal(applied,2,'existing HTTP status poll delivers a missed data command');
 room.emit(RoomEvent.DataReceived,new TextEncoder().encode(JSON.stringify(pending)),undefined,undefined,GUEST_MEDIA_SETTINGS_TOPIC);
 await new Promise(setImmediate);assert.equal(applied,2,'late duplicate RTC packet cannot reapply the HTTP-delivered command');
 console.log('PASS lost ACK retried, codec applied exactly once');
 }finally{watcher.stop();global.fetch=oldFetch;}
})().catch(e=>{console.error(e);process.exitCode=1;});
