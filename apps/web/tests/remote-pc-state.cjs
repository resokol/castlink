const assert=require('node:assert/strict'),fs=require('node:fs'),{load}=require('./load-typescript.cjs');
assert.ok(fs.existsSync(require('node:path').join(__dirname,'../lib/remote-pc-state.ts')),'purpose-bound remote-PC grant state exists separately from slides');
const {createRemotePcStore}=load('../lib/remote-pc-state.ts');
const scope={studioId:'studio',room:'room'},owner={identity:'guest-owner',sid:'SID-owner',association:'room-generation'},controller={identity:'guest-controller',sid:'SID-controller',association:'room-generation'};
function fixture(overrides={}){let clock=1700000000000;const people=new Map([[owner.identity,{...owner}],[controller.identity,{...controller}]]),helpers=new Map(),removed=[];const store=createRemotePcStore({now:()=>clock,liveOwner:async(_s,id)=>people.get(id)||null,liveController:async(_s,id)=>people.get(id)||null,liveHelper:async(_s,id)=>helpers.get(id)||null,issuePublisher:async(_s,_o,identity,audio)=>({identity,token:audio?'video-audio-token':'video-only-token',url:'wss://offline.invalid'}),setPublisherPermissions:async()=>{},removePublisher:async(_s,id,sid)=>removed.push({id,sid}),...overrides});return{store,people,helpers,removed,now:()=>clock,advance:ms=>clock+=ms};}
async function sharing(f){const started=await f.store.begin(scope,owner);await assert.rejects(f.store.pair('cp2_'+'a'.repeat(43)),'slides ticket never enables OS input');const pair=await f.store.pair(started.ticket);const common={purpose:'remote-pc-v1',nativeId:pair.nativeId,sessionId:started.session.id,generation:started.session.generation};const native=body=>f.store.native(pair.nativeToken,{...common,...body});await native({action:'native-source',captureId:'capture-a',sourceKind:'screen',name:'Screen',geometry:{width:1920,height:1080,revision:1},audio:false});f.helpers.set(pair.publisher.identity,{identity:pair.publisher.identity,sid:'SID-helper',tracks:[{sid:'TR-screen',source:'screen_share'}]});await assert.rejects(native({action:'native-published',captureId:'capture-a',helperSid:'forged',videoTrackSid:'TR-screen'}),'publication SID is actual SFU identity');const published=await native({action:'native-published',captureId:'capture-a',helperSid:'SID-helper',videoTrackSid:'TR-screen'});return{started,pair,native,session:published.session};}
(async()=>{
 let f=fixture(),s=await sharing(f),session=s.session;
 assert.equal(JSON.stringify(await f.store.read(scope,controller)).includes('inputKey'),false,'room mapping never exposes input secret');
 let delegated=await f.store.browser(scope,owner,{action:'delegate',sessionId:session.id,generation:session.generation,revision:session.revision,controllerIdentity:controller.identity,controllerSid:controller.sid});session=delegated.session;assert.equal(session.grant.phase,'activating');
 assert.equal((await f.store.browser(scope,controller,{action:'controller',sessionId:session.id,generation:session.generation})).controller,undefined,'no key before native ACK');
 let lease=await s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000001',requestSeq:1});assert.ok(lease.grant.inputKey);assert.equal(lease.validForMs,750);
 await s.native({action:'native-activated',grantId:lease.grant.grantId,revision:lease.grant.revision,activationNonce:lease.grant.activationNonce,leaseSerial:lease.leaseSerial});
 const material=await f.store.browser(scope,controller,{action:'controller',sessionId:session.id,generation:session.generation});assert.ok(material.controller.inputKey);assert.equal(material.controller.expiresAt,f.now()+750);
 await assert.rejects(f.store.browser(scope,owner,{action:'controller',sessionId:session.id,generation:session.generation}),'owner HTTP read never impersonates selected controller');
 await assert.rejects(s.native({action:'native-lease',requestId:lease.requestId,requestSeq:1}),'replayed renew cannot extend input');
 f.advance(751);assert.equal((await f.store.browser(scope,controller,{action:'controller',sessionId:session.id,generation:session.generation})).controller,undefined,'API outage withholds expired controller material');
 const renewed=await s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000002',requestSeq:2});assert.equal(renewed.grant.grantId,lease.grant.grantId,'same current grant rearmed only by fresh server proof');assert.ok(renewed.leaseSerial>lease.leaseSerial);assert.ok((await f.store.browser(scope,controller,{action:'controller',sessionId:session.id,generation:session.generation})).controller);
 // Hand the same live share to the other caster in a trio.
 const replacement={identity:'guest-next',sid:'SID-next',association:owner.association};
 f.people.set(replacement.identity,replacement);
 const handed=(await f.store.browser(scope,owner,{action:'delegate',sessionId:session.id,generation:session.generation,revision:session.revision,controllerIdentity:replacement.identity,controllerSid:replacement.sid})).session;
 assert.deepEqual(handed.source,session.source);
 const nextLease=await s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000003',requestSeq:3});
 await s.native({action:'native-activated',grantId:handed.grant.id,revision:handed.revision,activationNonce:nextLease.grant.activationNonce,leaseSerial:nextLease.leaseSerial});
 const credentials={action:'controller',sessionId:session.id,generation:session.generation};
 await assert.rejects(f.store.browser(scope,controller,credentials),{code:'REMOTE_PC_CONTROLLER_REQUIRED'});
 assert.equal((await f.store.browser(scope,replacement,credentials)).controller.grantId,handed.grant.id);
 f=fixture();s=await sharing(f);session=s.session;session=(await f.store.browser(scope,owner,{action:'delegate',sessionId:session.id,generation:session.generation,revision:session.revision,controllerIdentity:controller.identity,controllerSid:controller.sid})).session;
 lease=await s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000001',requestSeq:1});
 const revoking=await f.store.browser(scope,owner,{action:'revoke',sessionId:session.id,generation:session.generation,revision:session.revision});assert.equal(revoking.session.pending.action,'revoke');assert.equal(revoking.session.grant.phase,'revoking');assert.equal(revoking.session.completedAt,undefined,'no optimistic revoke completion');
 await assert.rejects(s.native({action:'native-activated',grantId:lease.grant.grantId,revision:lease.grant.revision,activationNonce:lease.grant.activationNonce,leaseSerial:lease.leaseSerial}),'late activation cannot resurrect revoked grant');
 const closed=await s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000002',requestSeq:2});assert.equal(closed.grant,undefined);await s.native({action:'native-revoked',revision:closed.session.pending.revision,leaseSerial:closed.leaseSerial});assert.equal((await f.store.read(scope,owner)).sessions[0].pending,undefined);
 f.people.get(owner.identity).sid='replaced-owner';await assert.rejects(s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000003',requestSeq:3}));assert.equal(f.removed.length,1,'owner replacement cascades helper removal');
 f=fixture();s=await sharing(f);session=s.session;session=(await f.store.browser(scope,owner,{action:'delegate',sessionId:session.id,generation:session.generation,revision:session.revision,controllerIdentity:controller.identity,controllerSid:controller.sid})).session;await s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000001',requestSeq:1});const stopping=await f.store.browser(scope,owner,{action:'stop',sessionId:session.id,generation:session.generation,revision:session.revision});f.helpers.clear();assert.equal(stopping.session.phase,'stopping');assert.equal((await f.store.read(scope,owner)).sessions[0].completedAt,undefined,'removed media helper cannot prematurely complete input stop');f.advance(751);assert.equal((await f.store.read(scope,owner)).sessions[0].phase,'stopped');
 let releaseController,controllerEntered;const entered=new Promise(resolve=>controllerEntered=resolve),blocked=new Promise(resolve=>releaseController=resolve);f=fixture({liveController:async()=>{controllerEntered();await blocked;return controller;}});s=await sharing(f);session=s.session;const racingDelegate=f.store.browser(scope,owner,{action:'delegate',sessionId:session.id,generation:session.generation,revision:session.revision,controllerIdentity:controller.identity,controllerSid:controller.sid});await entered;await f.store.browser(scope,owner,{action:'stop',sessionId:session.id,generation:session.generation,revision:session.revision});releaseController();await assert.rejects(racingDelegate,'awaited target lookup cannot restore grant after Stop');
 let blockedLookup=false,releaseHelper,helperEntered;const helperBlocked=new Promise(resolve=>releaseHelper=resolve),helperReady=new Promise(resolve=>helperEntered=resolve);f=fixture({liveHelper:async(_scope,id)=>{if(blockedLookup){blockedLookup=false;helperEntered();await helperBlocked;}return f.helpers.get(id)||null;}});s=await sharing(f);blockedLookup=true;const oldRenew=s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000001',requestSeq:1});await helperReady;const newestRenew=await s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000002',requestSeq:2});releaseHelper();await assert.rejects(oldRenew,'late earlier nonce cannot extend a newer authority response');assert.equal(newestRenew.requestSeq,2);
 for(const change of ['delegate','revoke','replace','owner-sid','expiry']){
  let blockRead=false,unblock,lookupEntered;const waiting=new Promise(resolve=>lookupEntered=resolve),gate=new Promise(resolve=>unblock=resolve);
  f=fixture({liveController:async(_scope,id)=>{if(blockRead&&id===controller.identity){blockRead=false;lookupEntered();await gate;}return f.people.get(id)||null;}});s=await sharing(f);session=s.session;
  session=(await f.store.browser(scope,owner,{action:'delegate',sessionId:session.id,generation:session.generation,revision:session.revision,controllerIdentity:controller.identity,controllerSid:controller.sid})).session;
  lease=await s.native({action:'native-lease',requestId:'10000000-0000-4000-8000-000000000001',requestSeq:1});await s.native({action:'native-activated',grantId:lease.grant.grantId,revision:lease.grant.revision,activationNonce:lease.grant.activationNonce,leaseSerial:lease.leaseSerial});
  blockRead=true;const pendingRead=f.store.browser(scope,controller,{action:'controller',sessionId:session.id,generation:session.generation});await waiting;
  if(change==='delegate'){const other={identity:'guest-other',sid:'SID-other',association:owner.association};f.people.set(other.identity,other);await f.store.browser(scope,owner,{action:'delegate',sessionId:session.id,generation:session.generation,revision:session.revision,controllerIdentity:other.identity,controllerSid:other.sid});}
  else if(change==='revoke')await f.store.browser(scope,owner,{action:'revoke',sessionId:session.id,generation:session.generation,revision:session.revision});
  else if(change==='replace')await f.store.begin(scope,owner);
  else if(change==='owner-sid')f.people.get(owner.identity).sid='SID-new-owner';
  else f.advance(751);
  unblock();await assert.rejects(pendingRead,'delayed controller read returns no secret after '+change);
 }
 // Client-owned publication uses the owner's existing media connection and never grants media powers.
 let issued=0,permissions=0;f=fixture({issuePublisher:async()=>{issued++;return{identity:'unused',token:'unused',url:'unused'}},setPublisherPermissions:async()=>{permissions++;}});
 const owned=await f.store.browser(scope,owner,{action:'begin',mode:'client-owned'}),ownedPair=await f.store.pair(owned.ticket);
 assert.equal(ownedPair.publisher,undefined,'client-owned pairing never issues a publisher JWT');assert.equal(issued,0);
 const ownedCommon={purpose:'remote-pc-v1',nativeId:ownedPair.nativeId,sessionId:owned.session.id,generation:owned.session.generation},ownedNative=body=>f.store.native(ownedPair.nativeToken,{...ownedCommon,...body});
 await ownedNative({action:'native-source',captureId:'owned-cap',sourceKind:'screen',name:'Existing screen',geometry:{width:1920,height:1080,revision:1},audio:true});assert.equal(issued,0);assert.equal(permissions,0);
 f.helpers.set(owner.identity,{...owner,tracks:[{sid:'OWN-VIDEO',source:'screen_share'},{sid:'OWN-AUDIO',source:'screen_share_audio'}]});
 await assert.rejects(ownedNative({action:'native-published',captureId:'owned-cap',helperSid:'OTHER',videoTrackSid:'OWN-VIDEO'}));
 let ownedSession=(await ownedNative({action:'native-published',captureId:'owned-cap',helperSid:owner.sid,videoTrackSid:'OWN-VIDEO',audioTrackSid:'OWN-AUDIO'})).session;
 assert.equal(ownedSession.source.helper.identity,owner.identity);assert.equal(ownedSession.source.helper.sid,owner.sid);assert.equal(ownedSession.mode,'client-owned');
 const ownedScope={sessionId:ownedSession.id,generation:ownedSession.generation};
 const command={...ownedScope,revision:ownedSession.revision};
 const delegate={action:'delegate',...command,controllerIdentity:controller.identity,controllerSid:controller.sid};
 const outsider={identity:'guest-outsider',sid:'SID-outsider',association:owner.association};f.people.set(outsider.identity,outsider);
 await assert.rejects(f.store.browser(scope,controller,{action:'request-control',...command}));
 await assert.rejects(f.store.browser(scope,owner,{action:'decide-request',...command,requestId:'old',decision:'approve'}));
 await assert.rejects(f.store.browser(scope,controller,delegate),{code:'REMOTE_PC_OWNER_REQUIRED'});
 assert.equal((await f.store.read(scope,owner)).sessions[0].grant,undefined);
 ownedSession=(await f.store.browser(scope,owner,delegate)).session;
 const ownedLease=await ownedNative({action:'native-lease',requestId:'20000000-0000-4000-8000-000000000001',requestSeq:1});
 await ownedNative({action:'native-activated',grantId:ownedLease.grant.grantId,revision:ownedLease.grant.revision,activationNonce:ownedLease.grant.activationNonce,leaseSerial:ownedLease.leaseSerial});
 await assert.rejects(f.store.browser(scope,outsider,{action:'finish-control',...ownedScope,revision:ownedSession.revision,grantId:ownedSession.grant.id}));
 await assert.rejects(f.store.browser(scope,{...controller,sid:'stale'},{action:'finish-control',...ownedScope,revision:ownedSession.revision,grantId:ownedSession.grant.id}));
 const finished=await f.store.browser(scope,controller,{action:'finish-control',...ownedScope,revision:ownedSession.revision,grantId:ownedSession.grant.id});assert.equal(finished.session.phase,'sharing');assert.equal(finished.session.source.audioTrackSid,'OWN-AUDIO');assert.equal(finished.session.pending.action,'revoke');assert.equal(f.removed.length,0);
 f.advance(751);ownedSession=(await f.store.read(scope,owner)).sessions[0];
 f.people.get(controller.identity).sid='replaced-controller';
 await assert.rejects(f.store.browser(scope,owner,{...delegate,revision:ownedSession.revision}),'replaced SID cannot receive control');
 f.people.get(owner.identity).sid='replaced-owner';await assert.rejects(ownedNative({action:'native-lease',requestId:'20000000-0000-4000-8000-000000000002',requestSeq:2}));assert.equal(f.removed.length,0,'owner never removed on authority loss');
 console.log('PASS remote-PC actual source SID, separate purpose, native ACK, private controller keys, bounded/replayed lease and revoke/SID cascade');
})().catch(error=>{console.error(error);process.exitCode=1});
