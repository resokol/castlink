const assert=require('node:assert/strict');
const base=process.env.TEST_BASE_URL||'http://127.0.0.1:3017';
assert.equal(new URL(base).hostname,'127.0.0.1','isolated local server only');
const room='QA_NODE2_17_'+Date.now(),a='node2-qa-studio-a',b='node2-qa-studio-b';let cookie='';
async function req(path,body,authenticated=true){
 const r=await fetch(base+path,{...(body?{method:'POST',body:JSON.stringify(body)}:{}),headers:{'Content-Type':'application/json',origin:base,...(authenticated&&cookie?{cookie}:{})}});
 const c=r.headers.get('set-cookie');if(c&&authenticated)cookie=c.split(';')[0];
 return{status:r.status,data:await r.json()};
}
const control=(action,clientId,epoch)=>req('/api/studio-control',{action,clientId,room,epoch});
(async()=>{
 assert.equal((await req('/api/auth',{kind:'studio',password:'test-studio-password'})).status,200);
 assert.equal((await req('/api/rooms',{action:'create',name:room})).status,200);
 try{
  const joins=await Promise.all([control('join',a),control('join',b)]);
  assert.deepEqual(joins.map(x=>x.status),[200,200]);assert.equal(joins.filter(x=>x.data.role==='primary').length,1);
  const first=joins[0].data.role==='primary'?a:b, second=first===a?b:a, epoch=joins.find(x=>x.data.role==='primary').data.epoch;
  assert.equal((await control('claim',second,epoch)).status,409);
  const started=performance.now();assert.equal((await control('release',first,epoch)).status,200);
  const next=await control('join',second);assert.equal(next.data.role,'primary');assert.ok(next.data.epoch>epoch);assert.ok(performance.now()-started<2000);
  const rejoin=await control('join',second);assert.ok(rejoin.data.epoch>next.data.epoch);
  assert.equal((await control('release',second,next.data.epoch)).status,409);
  assert.equal((await control('heartbeat',first,epoch)).status,409);
  assert.equal((await control('heartbeat',second,rejoin.data.epoch)).status,200);
  const guest=await req('/api/token?role=guest&room='+room+'&name=QA',undefined,false);
  assert.equal(guest.status,200);
  const claims=JSON.parse(Buffer.from(guest.data.token.split('.')[1],'base64url'));
  assert.ok(claims.exp-Math.floor(Date.now()/1000)>=86390);
  const version=await req('/api/version');
  assert.match(version.data.buildId,/node2\.17/);
  console.log('PASS: actual isolated Node2.17 HTTP, one primary, immediate release/rejoin, delayed release and heartbeat rejected, 24h guest JWT retained');
 }finally{await req('/api/rooms',{action:'delete',name:room});}
})().catch(e=>{console.error(e);process.exitCode=1;});
