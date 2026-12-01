import {AccessToken,TrackSource} from 'livekit-server-sdk';
import {createRemotePcStore,remotePcFailure,type RemotePcScope,type RemotePcPrincipal} from './remote-pc-state';
import {liveRemotePcOwner,liveRemotePcHuman,remotePcRoomClient,reservedRemotePcIdentity} from './remote-pc-access';
import {presentationAssociation} from './co-presentation-access';
import {mediaRoomName} from './studio-scope';
import {REMOTE_PC_PURPOSE} from './remote-pc-protocol';
import {reserveLocalStudioGrant} from './studio-activity-client';
export {reservedRemotePcIdentity};
const sources=(audio:boolean)=>[TrackSource.SCREEN_SHARE,...(audio?[TrackSource.SCREEN_SHARE_AUDIO]:[])];
async function audioAllowed(scope:RemotePcScope,owner:RemotePcPrincipal,audio:boolean){if(!audio)return;const participant=await remotePcRoomClient().getParticipant(mediaRoomName(scope.studioId,scope.room),owner.identity);if(participant.sid!==owner.sid||participant.permission?.canPublish===false||participant.permission?.canPublishSources?.length&&!participant.permission.canPublishSources.includes(TrackSource.SCREEN_SHARE_AUDIO))remotePcFailure(403,'REMOTE_PC_AUDIO_FORBIDDEN');}
function makeStore(){return createRemotePcStore({
 liveOwner:liveRemotePcOwner,
 liveController:liveRemotePcHuman,
 async liveHelper(scope,identity){try{if(!reservedRemotePcIdentity(identity)){const owner=await liveRemotePcOwner(scope,identity);if(!owner)return null;const actual=await remotePcRoomClient().getParticipant(mediaRoomName(scope.studioId,scope.room),identity);if(actual.sid!==owner.sid)return null;return{identity:owner.identity,sid:owner.sid,tracks:actual.tracks.map(track=>({sid:track.sid,source:track.source===TrackSource.SCREEN_SHARE?'screen_share':track.source===TrackSource.SCREEN_SHARE_AUDIO?'screen_share_audio':'forbidden'}))};}const actual=await remotePcRoomClient().getParticipant(mediaRoomName(scope.studioId,scope.room),identity),metadata=JSON.parse(actual.metadata||'{}');if(metadata.role!=='remote-pc-helper'||metadata.purpose!==REMOTE_PC_PURPOSE||metadata.studioId!==scope.studioId||metadata.roomDisplayName!==scope.room||actual.permission?.canSubscribe!==false||actual.permission?.canUpdateMetadata===true)return null;return{identity:actual.identity,sid:actual.sid,tracks:actual.tracks.map(track=>({sid:track.sid,source:track.source===TrackSource.SCREEN_SHARE?'screen_share':track.source===TrackSource.SCREEN_SHARE_AUDIO?'screen_share_audio':'forbidden'}))};}catch{return null;}},
 async issuePublisher(scope, owner, identity, audio) {
  await audioAllowed(scope, owner, audio);
  const grant = await reserveLocalStudioGrant(scope.studioId);
  const token = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
   identity, name: '', ttl: '2m', metadata: JSON.stringify({
    role: 'remote-pc-helper', purpose: REMOTE_PC_PURPOSE, studioId: scope.studioId, roomDisplayName: scope.room,
    roomChatAssociation: owner.association, ownerIdentity: owner.identity, ownerSid: owner.sid,
    ...(grant ? { studioAssignmentRevision: grant.assignmentRevision } : {}),
   }),
  });
  token.addGrant({roomJoin:true,room:mediaRoomName(scope.studioId,scope.room),canPublish:true,canPublishSources:sources(audio),canPublishData:true,canSubscribe:false,canUpdateOwnMetadata:false});
  return {identity,token:await token.toJwt(),url:process.env.NEXT_PUBLIC_LIVEKIT_URL||process.env.LIVEKIT_URL||'ws://127.0.0.1:7880'};
 },
 async setPublisherPermissions(scope, identity, audio) {
  try {
   const client = remotePcRoomClient(), room = mediaRoomName(scope.studioId, scope.room);
   const participant = await client.getParticipant(room, identity);
   const metadata = JSON.parse(participant.metadata || '{}');
   if (metadata.role !== 'remote-pc-helper' || metadata.purpose !== REMOTE_PC_PURPOSE || metadata.studioId !== scope.studioId) remotePcFailure(403);
   const owner = await liveRemotePcOwner(scope, metadata.ownerIdentity);
   if (!owner || owner.sid !== metadata.ownerSid) remotePcFailure(401);
   await audioAllowed(scope, owner, audio);
   const existing = participant.permission?.canPublishSources;
   if (audio || participant.permission?.canPublish !== true || existing?.length && !existing.includes(TrackSource.SCREEN_SHARE)) {
    await reserveLocalStudioGrant(scope.studioId);
   }
   await client.updateParticipant(room, identity, {permission:{canPublish:true,canPublishSources:sources(audio),canPublishData:true,canSubscribe:false,canUpdateMetadata:false,hidden:false,recorder:false,agent:false}});
  } catch (error) {
   if ((error as {code?:string}).code === 'not_found' || (error as {status?:number}).status === 404) return;
   throw error;
  }
 },
 async removePublisher(scope,identity,sid){if(!reservedRemotePcIdentity(identity))return;try{const client=remotePcRoomClient(),actual=await client.getParticipant(mediaRoomName(scope.studioId,scope.room),identity);const metadata=JSON.parse(actual.metadata||'{}');if(metadata.role!=='remote-pc-helper'||metadata.purpose!==REMOTE_PC_PURPOSE)return;if(!sid||actual.sid===sid)await client.removeParticipant(mediaRoomName(scope.studioId,scope.room),identity);}catch{/* Already disconnected. */}}
});}
const storeKey=Symbol.for("castlink.remote-pc.store.v1");
const shared=globalThis as typeof globalThis & {[storeKey]?:ReturnType<typeof makeStore>};
export const remotePcStore=shared[storeKey]??(shared[storeKey]=makeStore());
export async function remotePcSources(scope:RemotePcScope,target?:string){const association=await presentationAssociation(scope.studioId,scope.room);if(!association)return[];const result=await remotePcStore.read(scope,{identity:'read-only',sid:'read-only',association});return result.sources.filter(source=>!target||source.owner.identity===target);}
export async function remotePcSourceForOwner(scope:RemotePcScope,identity:string,sid?:string){return(await remotePcSources(scope,identity)).find(source=>!sid||source.owner.sid===sid);}
export const invalidateRemotePcOwner=(scope:RemotePcScope,identity:string,sid?:string)=>remotePcStore.invalidateOwner(scope,identity,sid);
