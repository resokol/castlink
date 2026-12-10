const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
process.env.NEXT_PUBLIC_CASTLINK_NODE2_P2P='1';global.location={hostname:'node2.castlink.ru'};
const {hybridOutputRequest,startHybridOutputClient}=require('../lib/hybrid-output-client.ts');
const {retainSessionHttpBearer}=require('../lib/session-http-bearer.ts');
const jwt=exp=>'header.'+Buffer.from(JSON.stringify({iss:'fixture',sub:'guest-one',exp,video:{room:'room'},metadata:JSON.stringify({studioId:'studio-alpha',role:'guest',roomChatAssociation:'fixture-room',transferSessionId:'fixture-session'})})).toString('base64url')+'.signature';
const initial=jwt(100),fresh=jwt(200),scope={studioId:'studio-alpha',room:'room',token:()=>initial};
const room={state:'connected',localParticipant:{sid:'PA_same'},remoteParticipants:new Map()};
const saved={fetch:global.fetch,setTimeout:global.setTimeout,clearTimeout:global.clearTimeout};
const settle=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
(async()=>{const owner=retainSessionHttpBearer(initial);let stop;
 try{
  const calls=[];
  global.fetch=async(_url,options)=>{
    calls.push(options.headers.authorization);
    if(calls.length===1){assert.equal(owner.update(fresh,initial),true);return Response.json({error:'authority'},{status:403})}
    return Response.json({sessions:[]});
  };
  await hybridOutputRequest(room,scope,'guest-one',{action:'poll'});
  assert.equal(calls.length,2,'one stale in-flight denial must retry the same scoped operation with accepted new bearer');
  assert.ok(calls[0]==='Bearer '+initial&&calls[1]==='Bearer '+fresh);
  // No new credential: a genuine rejection is not retried by the request helper.
  calls.length=0;global.fetch=async(_url,options)=>{calls.push(options.headers.authorization);return Response.json({error:'authority'},{status:403})};
  await assert.rejects(()=>hybridOutputRequest(room,scope,'guest-one',{action:'poll'}),e=>e.status===403);assert.equal(calls.length,1);
  // Permanent denial must not poll every second or re-authorize media.
  const timers=new Map();let n=0;global.setTimeout=(fn,ms)=>{const k=++n;timers.set(k,{fn,ms});return k};global.clearTimeout=k=>timers.delete(k);
  stop=startHybridOutputClient(room,scope,'guest',()=> 'guest-one',()=>true);await settle();
  assert.equal(timers.size,1);let [id,next]=[...timers][0];assert.ok(next.ms>=2000,'authority denial must back off');
  timers.delete(id);next.fn();await settle();assert.equal(timers.size,1);next=[...timers.values()][0];assert.ok(next.ms>=4000,'consecutive denial must increase backoff');
  let current=[...timers][0];timers.delete(current[0]);current[1].fn();await settle();
  const requestsAfterThree=calls.length;
  current=[...timers][0];timers.delete(current[0]);current[1].fn();await settle();
  assert.equal(calls.length,requestsAfterThree,'persistent denial must wait locally for a changed credential, not repeat HTTP forever');
  const newer=jwt(300);assert.equal(owner.update(newer,fresh),true);global.fetch=async(_url,options)=>{calls.push(options.headers.authorization);return Response.json({sessions:[]})};
  current=[...timers][0];timers.delete(current[0]);current[1].fn();await settle();
  assert.equal(calls.length,requestsAfterThree+1,'accepted renewed bearer resumes polling without replacing the RTC session');
  assert.ok(calls.at(-1)==='Bearer '+newer);
  stop();stop=undefined;assert.equal(timers.size,0);
  console.log('PASS Hybrid Output same-session refreshed bearer, no retry of genuine denial, bounded denial backoff');
 }finally{stop?.();owner.release();Object.assign(global,saved)}
})().catch(e=>{console.error(e.message);process.exitCode=1});
