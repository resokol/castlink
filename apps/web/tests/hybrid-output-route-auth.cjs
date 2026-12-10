// Actual Hybrid Output route + signed local fixture grants, with isolated
// room-service/lease fixtures. This does not target a running CastLink node.
const assert=require('node:assert/strict'),{load}=require('./load-typescript.cjs'),{AccessToken,TokenVerifier,TrackSource}=require('livekit-server-sdk');
const {NextRequest,NextResponse}=require('next/server');
process.env.NEXT_PUBLIC_CASTLINK_NODE2_P2P='1';
const key='fixture-key',secret='fixture-secret-only-for-local-tests',scope={studioId:'studio-alpha',room:'fixture-room'},mediaRoom='fixture-media',guest='guest-one',studio='studio-panel-main',output='output-one';
const roles={[guest]:'guest',[studio]:'studio-panel',[output]:'output'};
const ids={[guest]:'PA_guest',[studio]:'PA_studio',[output]:'PA_output'};
const meta=id=>({role:roles[id],studioId:scope.studioId,roomDisplayName:scope.room,roomChatAssociation:'fixture-association',...(id===studio?{clientId:'client-studio'}:{}),...(id===output?{outputTarget:guest}:{transferSessionId:id+'-session'})});
const people=Object.keys(roles).map(identity=>({identity,sid:ids[identity],metadata:JSON.stringify(meta(identity)),permission:{canPublish:identity!==output,canSubscribe:true},tracks:identity===guest?[{source:TrackSource.CAMERA,sid:'TR_cam',muted:false}]:[]}));
let authority=true,lease=true;
const verifier=new TokenVerifier(key,secret);
const token=async(id,ttl)=>{const t=new AccessToken(key,secret,{identity:id,ttl,metadata:JSON.stringify(meta(id))});t.addGrant({roomJoin:true,room:mediaRoom,canPublish:id!==output,canSubscribe:true});return t.toJwt();};
async function verified(req){try{
 if(!authority)return null;
 const c=await verifier.verify(req.headers.get('authorization')?.replace(/^Bearer /,'')||'');
 if(c.video?.room!==mediaRoom||!roles[c.sub]||c.metadata!==JSON.stringify(meta(c.sub)))return null;
 return c.sub;
}catch{return null;}}
const state=load('../lib/hybrid-output-state.ts');
const route=load('../app/api/hybrid-output/route.ts',{
 'next/server':{NextRequest,NextResponse},
 '@/lib/access':{sameOrigin:req=>req.headers.get('origin')==='https://node2.castlink.ru'},
 '@/lib/studio-scope':{validateStudioId:id=>{assert.equal(id,scope.studioId);return id},mediaRoomName:()=>mediaRoom},
 '@/lib/studio-control':{validStudioRoom:r=>r===scope.room,readStudioState:async()=>({primaryClientId:'client-studio',leaseUntil:lease?Date.now()+60000:0})},
 '@/lib/remote-pc-access':{
  remotePcPrincipal:async req=>{const id=await verified(req);return id&&id!==output?{identity:id,sid:ids[id]}:null},
  remotePcReader:async req=>await verified(req)===output?{principal:{identity:output},target:guest}:null,
  remotePcRoomClient:()=>({listParticipants:async()=>people}),
 },
 '@/lib/hybrid-output-state':state,
 '@/lib/transport-diagnostics-store':{saveOutputDiagnostic(){},readOutputDiagnostics(){return[]}}
});
const post=(id,bearer,body)=>route.POST(new NextRequest('https://node2.castlink.ru/api/hybrid-output',{method:'POST',headers:{host:'node2.castlink.ru',origin:'https://node2.castlink.ru',authorization:'Bearer '+bearer,'content-type':'application/json'},body:JSON.stringify({...scope,guest,sid:ids[id],...body})}));
(async()=>{
 const s=await token(studio,'5m'),g=await token(guest,'2h'),o=await token(output,'2h');
 assert.equal((await post(studio,s,{action:'mode',enabled:true,revision:1,attempt:'11111111-1111-4111-8111-111111111111'})).status,200);
 const a=await (await post(output,o,{action:'poll'})).json();assert.equal(a.sessions.length,1);
 const before=a.sessions[0].id;assert.equal((await (await post(guest,g,{action:'poll'})).json()).sessions.length,2);
 const renewedOutput=await token(output,'3h'),renewedGuest=await token(guest,'3h');
 assert.equal((await (await post(output,renewedOutput,{action:'poll'})).json()).sessions[0].id,before,'output renewal preserves same negotiation and SID');
 assert.equal((await (await post(guest,renewedGuest,{action:'poll'})).json()).sessions.length,2);
 const expired=await token(output,-60);assert.equal((await post(output,expired,{action:'poll'})).status,403,'expired fixture credential remains denied');
 authority=false;assert.equal((await post(output,renewedOutput,{action:'poll'})).status,403,'revocation remains denied');authority=true;
 lease=false;const denied=await(await post(output,renewedOutput,{action:'poll'})).json();assert.equal(denied.state,'lease');assert.deepEqual(denied.sessions,[]);
 console.log('PASS actual Hybrid Output route: signed fixture lifecycle, 2 peers, renewal keeps negotiation, expired/revoked authority and ended lease remain fail-closed');
})().catch(e=>{console.error(e.message);process.exitCode=1});
