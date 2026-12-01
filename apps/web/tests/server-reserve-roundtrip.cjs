// Extend the real API/JWT/store fixture with a returned installed generation.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.join(__dirname,'server-reserve-api.cjs');let fixtureSource=fs.readFileSync(filename,'utf8');
const marker="Object.assign(process.env,B);const crashId=";
const roundtrip=`
await new Promise(resolve=>setTimeout(resolve,20));Object.assign(process.env,A);
const originalSource=(await reserve.readReserveStateSnapshot()).sources.mine;
const oldAControl=await control.readStudioState('mine');await control.releaseStudio('mine',oldAControl.primaryClientId,oldAControl.epoch);participants=[];
Object.assign(process.env,B);const oldBControl=await control.readStudioState('mine');await control.releaseStudio('mine',oldBControl.primaryClientId,oldBControl.epoch);Object.assign(process.env,A);
const receiptTransport=global.fetch;let releaseLateReceipt,enteredLateReceipt;const waitingLateReceipt=new Promise(resolve=>enteredLateReceipt=resolve),lateReceiptBarrier=new Promise(resolve=>releaseLateReceipt=resolve);global.fetch=async(url,options)=>{const response=await receiptTransport(url,options);if(JSON.parse(options.body).action==='receipt'){enteredLateReceipt();await lateReceiptBarrier;}return response;};const lateReceipt=require('../lib/reserve-source.ts').reconcileSourceReserve('studio-default','mine');await waitingLateReceipt;
const returnCohortId=crypto.randomUUID(),returnSnapshot={peerId:pairId,peerSecretVersion:crypto.createHash('sha256').update(secret).digest('hex'),sourceOrigin:B.STUDIOLINK_TRANSFER_ORIGIN,sourceInstallationId:B.STUDIOLINK_INSTALLATION_ID,studioId:'studio-default',roomId:id,cohortId:returnCohortId,armGeneration:1,revision:1,...reserveWindow(),roomRecord:target,guestPassword:'guest',sessions:[{sessionId:oldBControl.primaryClientId,identity:'studio-panel-main',clientId:oldBControl.primaryClientId,role:'studio',canActivate:true,authorization:humans[0].authorization}]};
const returnStaged=await reserve.stageReserve(returnSnapshot);await reserve.activateReserve(returnStaged.grants[oldBControl.primaryClientId],pairId,returnCohortId,1,1,crypto.randomUUID(),c=>require('../lib/transfer-room.ts').installTransferredRoom(c.studioId,c.roomRecord,c.primaryClientId,c.guestPassword));
const returnedClientId=(await control.readStudioState('mine')).primaryClientId;assert.notEqual(returnedClientId,clientId);
assert.equal((await reserve.readReserveStateSnapshot()).sources.mine.status,'disarmed');releaseLateReceipt();await lateReceipt;global.fetch=receiptTransport;assert.equal((await reserve.readReserveStateSnapshot()).sources.mine.status,'disarmed','late historical receipt must not resurrect retired source');

const confirmedReturn=(await reserve.readReserveStateSnapshot()).installations.mine;
await reserve.recordPlannedInstallation({id:'delayed-old-planned',studioId:'studio-default',room:'mine',roomId:id,primaryClientId:clientId,installedAt:Date.now()+100000,peerId:pairId});assert.equal((await reserve.readReserveStateSnapshot()).installations.mine.id,confirmedReturn.id,'late planned completion cannot overwrite the current installed generation');assert.equal((await reserve.readReserveStateSnapshot()).cohorts[returnCohortId].supersededBy,undefined,'late receipt cannot revoke current incoming grants');

// Restore the legacy stale state to exercise automatic recovery of an already affected installation.
await reserve.reserveTransaction(s=>{s.sources.mine=originalSource;});
const returnJwt=new sdk.AccessToken(A.LIVEKIT_API_KEY,A.LIVEKIT_API_SECRET,{identity:'studio-panel-main',metadata:JSON.stringify({...humans[0].metadata,clientId:returnedClientId})});returnJwt.addGrant({roomJoin:true,room:'mine'});const returnedToken=await returnJwt.toJwt();
participants=[{identity:'studio-panel-main',name:'creator',metadata:JSON.stringify({...humans[0].metadata,clientId:returnedClientId})}];
await reserve.reserveTransaction(s=>{s.sources.mine={...originalSource,roomRecord:{...originalSource.roomRecord,adminAccessVersion:undefined}};});await require('../lib/reserve-source.ts').disarmSourceReserve('studio-default','mine');assert.equal((await reserve.readReserveStateSnapshot()).sources.mine.status,'disarmed','first-ever room without prior admin version is recovered using confirmed new primary');
await reserve.reserveTransaction(s=>{s.sources.mine=originalSource;});await require('../lib/reserve-source.ts').disarmSourceReserve('studio-default','mine');const recovered=(await reserve.readReserveStateSnapshot()).sources.mine;assert.equal(recovered.status,'disarmed','planned disarm directly recovers an affected historical record');assert.equal(recovered.retiredBy,returnCohortId);
assert.equal(await require('../lib/reserve-source.ts').sourceSessionMoved('studio-default','mine','guest-one'),false,'returned participant identity is not redirected by old cohort');
const clearHistorical=await api.POST(request(A.STUDIOLINK_TRANSFER_ORIGIN,{action:'disarm',studioId:'studio-default',room:'mine',clientId:returnedClientId},creatorCookie,returnedToken));assert.equal(clearHistorical.status,200,JSON.stringify(await clearHistorical.clone().json()));assert.deepEqual(await clearHistorical.json(),{armed:false},'None after retirement does not attempt to undo old committed target');
const idleRefresh=await api.POST(request(A.STUDIOLINK_TRANSFER_ORIGIN,{action:'refresh',studioId:'studio-default',room:'mine',clientId:returnedClientId},creatorCookie,returnedToken));assert.equal(idleRefresh.status,200);assert.deepEqual(await idleRefresh.json(),{armed:false},'retirement never implicitly rearms old target');
const freshArm=await api.POST(request(A.STUDIOLINK_TRANSFER_ORIGIN,{action:'arm',studioId:'studio-default',room:'mine',targetId:pairId,clientId:returnedClientId},creatorCookie,returnedToken));assert.equal(freshArm.status,200,JSON.stringify(await freshArm.clone().json()));const newPrepared=(await freshArm.json()).prepared;assert.ok(newPrepared?.grant,'returned Studio can prepare a fresh reserve instead of receiving armed:false');assert.notEqual(newPrepared.cohortId,originalSource.cohortId);assert.equal(newPrepared.autoEnabled,false);
await require('../lib/reserve-source.ts').disarmSourceReserve('studio-default','mine');assert.equal((await reserve.readReserveStateSnapshot()).sources.mine.status,'disarmed','fresh planned transfer can disarm the new reserve');
await reserve.reserveTransaction(s=>{s.sources.mine={...originalSource,status:'armed'};});const realReturnedInstallation=reserve.returnedInstallation;let releasePreflight,enteredPreflight,blockPreflight=true;const preflightEntered=new Promise(resolve=>enteredPreflight=resolve),preflightBarrier=new Promise(resolve=>releasePreflight=resolve);reserve.returnedInstallation=async(...args)=>{const proof=await realReturnedInstallation(...args);if(blockPreflight&&proof){blockPreflight=false;enteredPreflight();await preflightBarrier;}return proof;};
const staleRefresh=api.POST(request(A.STUDIOLINK_TRANSFER_ORIGIN,{action:'refresh',studioId:'studio-default',room:'mine',clientId:returnedClientId},creatorCookie,returnedToken));await preflightEntered;const concurrentArm=await api.POST(request(A.STUDIOLINK_TRANSFER_ORIGIN,{action:'arm',studioId:'studio-default',room:'mine',targetId:pairId,clientId:returnedClientId},creatorCookie,returnedToken));assert.equal(concurrentArm.status,200);const concurrentPrepared=(await concurrentArm.json()).prepared;assert.ok(concurrentPrepared?.grant);releasePreflight();const staleResult=await staleRefresh;reserve.returnedInstallation=realReturnedInstallation;assert.equal(staleResult.status,200);Object.assign(process.env,B);assert.equal((await reserve.observeReserve(concurrentPrepared.grant,pairId,concurrentPrepared.cohortId,concurrentPrepared.armGeneration)).status,'armed','stale recovery preflight must not disarm concurrently created fresh cohort');Object.assign(process.env,A);await require('../lib/reserve-source.ts').disarmSourceReserve('studio-default','mine');
await reserve.reserveTransaction(s=>{s.sources.mine={...originalSource,status:'armed'};});const lostReceiptArm=await api.POST(request(A.STUDIOLINK_TRANSFER_ORIGIN,{action:'arm',studioId:'studio-default',room:'mine',targetId:pairId,clientId:returnedClientId},creatorCookie,returnedToken));assert.equal(lostReceiptArm.status,200,JSON.stringify(await lostReceiptArm.clone().json()));assert.ok((await lostReceiptArm.json()).prepared?.grant,'legacy armed source is recovered only after target confirms historical commit');await require('../lib/reserve-source.ts').disarmSourceReserve('studio-default','mine');
Object.assign(process.env,B);const genuinelyArmedId=crypto.randomUUID(),genuine=await reserve.stageReserve({...originalSource,cohortId:genuinelyArmedId,armGeneration:99,revision:1,...reserveWindow(),peerSecretVersion:crypto.createHash('sha256').update(secret).digest('hex')});Object.assign(process.env,A);await reserve.reserveTransaction(s=>{s.sources.mine={...originalSource,cohortId:genuinelyArmedId,armGeneration:99,status:'armed'};});
const safeTransport=global.fetch;global.fetch=async(url,options)=>{if(JSON.parse(options.body).action==='disarm')throw Error('disarm acknowledgement unavailable');return safeTransport(url,options);};const noAckArm=await api.POST(request(A.STUDIOLINK_TRANSFER_ORIGIN,{action:'arm',studioId:'studio-default',room:'mine',targetId:pairId,clientId:returnedClientId},creatorCookie,returnedToken));assert.equal(noAckArm.status,503,'unconfirmed genuinely armed remote reserve cannot be discarded');assert.equal((await reserve.readReserveStateSnapshot()).sources.mine.status,'armed');global.fetch=safeTransport;
const ackRefresh=await api.POST(request(A.STUDIOLINK_TRANSFER_ORIGIN,{action:'refresh',studioId:'studio-default',room:'mine',clientId:returnedClientId},creatorCookie,returnedToken));assert.equal(ackRefresh.status,200);assert.deepEqual(await ackRefresh.json(),{armed:false},'confirmed remote disarm permits retirement without automatic rearm');Object.assign(process.env,B);let obsoleteEffects=0;await assert.rejects(()=>reserve.activateReserve(genuine.grants[clientId],pairId,genuinelyArmedId,99,1,crypto.randomUUID(),async()=>{obsoleteEffects++;}),/снят/);assert.equal(obsoleteEffects,0);Object.assign(process.env,A);
const disarmedRefresh=await api.POST(request(A.STUDIOLINK_TRANSFER_ORIGIN,{action:'refresh',studioId:'studio-default',room:'mine',clientId:returnedClientId},creatorCookie,returnedToken));assert.deepEqual(await disarmedRefresh.json(),{armed:false},'explicitly disarmed reserve stays unprepared until an explicit arm');
// A signed planned return records a bounded installation checkpoint independent of expiring tickets.
const returnControl=await control.readStudioState('mine');await control.releaseStudio('mine',returnControl.primaryClientId,returnControl.epoch);participants=[];
await reserve.reserveTransaction(s=>{s.sources.mine=originalSource;});
const originRoom=(await rooms.readRooms('studio-default')).find(room=>room.name==='mine');
const {transferRoomId:priorRoomId,...nativeOriginRoom}=originRoom;
const roomCore=require('../lib/transfer-room.ts');
const changeOriginRoom=replacement=>rooms.updateRooms(list=>list.map(room=>room.name==='mine'?replacement:room),'studio-default');
for(const collision of [
 {...nativeOriginRoom,creatorAccessId:crypto.randomUUID()},
 {...nativeOriginRoom,transferRoomId:crypto.randomUUID()},
 {...nativeOriginRoom,studioPasswordHash:access.hashPassword('different fixture creator password')},
 {name:nativeOriginRoom.name}
]){
 await changeOriginRoom(collision);
 await assert.rejects(()=>roomCore.transferredRoomStageReady('studio-default',target),/другая комната/);
 await assert.rejects(()=>roomCore.installTransferredRoom('studio-default',target,crypto.randomUUID()),/другая комната/);
 assert.equal((await control.readStudioState('mine')).primaryClientId,null,'collision does not reserve the target');
}
await changeOriginRoom(nativeOriginRoom);
const {verifyPeerBridge}=require('../lib/transfer-peer.ts');
const peerBinding={peerId:pairId,sourceOrigin:B.STUDIOLINK_TRANSFER_ORIGIN,sourceInstallationId:B.STUDIOLINK_INSTALLATION_ID};
const sameLineage={roomRecord:target,authorization:humans[0].authorization};
async function verifyRoomBinding(data){
 const raw=JSON.stringify({...peerBinding,...data}),stamp=String(Date.now()),nonce=crypto.randomUUID().replaceAll('-','');
 const signature=require('../lib/server-transfer.ts').signBridge(stamp,nonce,raw,secret);
 return verifyPeerBridge(JSON.parse(raw),raw,new Headers({'x-studiolink-transfer-time':stamp,'x-studiolink-transfer-nonce':nonce,'x-studiolink-transfer-signature':signature}));
}
for(const fields of [
 {...sameLineage,roomId:crypto.randomUUID()},
 {...sameLineage,roomId:id,roomRecord:{...target,transferRoomId:crypto.randomUUID()}},
 {...sameLineage,roomId:id,authorization:{...sameLineage.authorization,roomId:crypto.randomUUID()}},
 {...sameLineage,roomId:id,roomRecord:{...target,creatorAccessId:crypto.randomUUID()}},
 {...sameLineage,roomId:id,authorization:{...sameLineage.authorization,creatorAccessId:crypto.randomUUID()}},
 {...sameLineage,roomId:null}
]) assert.ok(!await verifyRoomBinding(fields),'room-scoped bridge denies disagreement before transfer state is touched');
assert.ok(await verifyRoomBinding(sameLineage),'legacy absent envelope ID uses the agreed nested room scope');
assert.ok(await verifyRoomBinding({...sameLineage,roomId:id}),'explicit agreeing room IDs remain supported');
assert.ok(await verifyRoomBinding({roomId:id}),'existing health and receipt envelope-only room IDs remain supported');
assert.equal(nativeOriginRoom.creatorAccessId,target.transferRoomId,'native source identity matches the transferred lineage');
assert.equal((await rooms.readRooms('studio-default')).find(room=>room.name==='mine').transferRoomId,undefined);
await roomCore.transferredRoomStageReady('studio-default',target);
const plannedId=crypto.randomUUID().replaceAll('-',''),plannedBody=JSON.stringify({action:'prepare',peerId:pairId,sourceOrigin:B.STUDIOLINK_TRANSFER_ORIGIN,sourceInstallationId:B.STUDIOLINK_INSTALLATION_ID,roomId:id,studioId:'studio-default',transferId:plannedId,roomRecord:target,authorization:humans[0].authorization,guestPassword:'guest'}),plannedStamp=String(Date.now()),plannedNonce=crypto.randomUUID().replaceAll('-','');
const planned=await transferApi.POST(new NextRequest(A.STUDIOLINK_TRANSFER_ORIGIN+'/api/server-transfer?action=bridge',{method:'POST',headers:{'content-type':'application/json','x-studiolink-transfer-time':plannedStamp,'x-studiolink-transfer-nonce':plannedNonce,'x-studiolink-transfer-signature':require('../lib/server-transfer.ts').signBridge(plannedStamp,plannedNonce,plannedBody,secret)},body:plannedBody}));assert.equal(planned.status,200,JSON.stringify(await planned.clone().json()));
const returnedRoom=(await rooms.readRooms('studio-default')).find(room=>room.name==='mine');
assert.equal(returnedRoom.transferRoomId,priorRoomId);
assert.equal(returnedRoom.creatorAccessId,originRoom.creatorAccessId);
assert.notEqual(returnedRoom.viewerAccessVersion,originRoom.viewerAccessVersion,'normal install rotates viewer permission version');
const checkpoint=(await reserve.readReserveStateSnapshot()).installations.mine;assert.equal(checkpoint.id,plannedId);assert.equal((await reserve.readReserveStateSnapshot()).sources.mine.status,'disarmed');
await require('../lib/server-transfer.ts').updateTransferState(s=>{s.transfers[plannedId].exp=Date.now()-1;});
await reserve.reserveTransaction(s=>{s.sources.mine=originalSource;});await require('../lib/reserve-source.ts').disarmSourceReserve('studio-default','mine');assert.equal((await reserve.readReserveStateSnapshot()).sources.mine.status,'disarmed','planned generation proof survives expired transfer-state ticket record');
let oldEffects=0;await assert.rejects(()=>reserve.activateReserve(returnStaged.grants[oldBControl.primaryClientId],pairId,returnCohortId,1,1,crypto.randomUUID(),async()=>{oldEffects++;}),/заменено/);assert.equal(oldEffects,0,'old incoming grant cannot install over or redirect a later installed generation');
await assert.rejects(()=>reserve.redeemReserve(returnStaged.grants[oldBControl.primaryClientId],pairId,returnCohortId,1,async()=>{throw Error('must not issue ticket');}),/заменено/);
await reserve.reserveTransaction(s=>{s.sources.mine={...originalSource,snapshotAt:checkpoint.installedAt+1,roomRecord:{...originalSource.roomRecord,adminAccessVersion:checkpoint.primaryClientId}};});await assert.rejects(()=>require('../lib/reserve-source.ts').disarmSourceReserve('studio-default','mine'),/Аварийный перенос уже запущен/,'fresh committed source retains conflict protection');
await reserve.reserveTransaction(s=>{s.sources.mine=originalSource;s.installations={};});await assert.rejects(()=>require('../lib/reserve-source.ts').disarmSourceReserve('studio-default','mine'),/Аварийный перенос уже запущен/,'unknown current generation is never silently retired');
console.log('returned installed generation recovers historical source and permits a fresh reserve/planned disarm: PASS');
`;
if(!fixtureSource.includes(marker))throw Error('reserve API fixture marker changed');fixtureSource=fixtureSource.replace(marker,roundtrip+marker);
const fixture=new Module(filename,module);fixture.filename=filename;fixture.paths=Module._nodeModulePaths(__dirname);fixture._compile(fixtureSource,filename);
