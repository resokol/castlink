// Manual real-media test. Run only with an isolated loopback LiveKit --dev instance.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {AccessToken,TokenVerifier}=require('livekit-server-sdk');
const esbuild=require(process.env.CASTLINK_TEST_ESBUILD||'esbuild');
const {chromium}=require('playwright');
const endpoint='ws://127.0.0.1:32120',roomName='local-session-auth-fixture',key='devkey',secret='secret';
const metadata=identity=>JSON.stringify({studioId:'studio-alpha',roomDisplayName:roomName,role:identity.startsWith('output-')?'output':'guest',roomChatAssociation:'fixture-association',...(identity.startsWith('output-')?{outputTarget:'guest-one'}:{transferSessionId:'fixture-guest-session'})});
const issue=async(identity,ttl)=>{const t=new AccessToken(key,secret,{identity,ttl,metadata:metadata(identity)});t.addGrant({roomJoin:true,room:roomName,canPublish:identity.startsWith('guest-'),canSubscribe:true});return t.toJwt();};
const verifier=new TokenVerifier(key,secret);const renewals={'guest-one':[],'output-one':[]};
(async()=>{let browser,server,tmp;
 try{
  tmp=fs.mkdtempSync(path.join(os.tmpdir(),'castlink-session-auth-live-'));
  const bundle=path.join(tmp,'bundle.js');await esbuild.build({entryPoints:[path.join(__dirname,'fixtures/session-auth-live-browser.mjs')],bundle:true,platform:'browser',format:'iife',outfile:bundle});
  const code=fs.readFileSync(bundle);const initial=await issue('guest-one','25s'),receiver=await issue('output-one','25s');
  server=http.createServer(async(req,res)=>{
   const url=new URL(req.url,'http://127.0.0.1:32118');
   if(url.pathname==='/'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><body><script src="/bundle.js"></script></body>');}
   if(url.pathname==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(code);}
   if(url.pathname==='/api/token'||url.pathname==='/probe'){
    try{const bearer=req.headers.authorization?.replace(/^Bearer /,'');const claims=await verifier.verify(bearer);assert.ok(Object.hasOwn(renewals,claims.sub));assert.equal(claims.video.room,roomName);assert.equal(claims.metadata,metadata(claims.sub));
     if(url.pathname==='/probe')return res.end('ok');
     assert.equal(url.searchParams.get('room'),roomName);assert.equal(url.searchParams.get('identity'),claims.sub);assert.equal(url.searchParams.get('studioId'),'studio-alpha');assert.equal(url.searchParams.get('role'),claims.sub.startsWith('output-')?'output':'guest');if(claims.sub.startsWith('output-'))assert.equal(req.headers['x-castlink-view-access'],'fixture-view-access');const token=await issue(claims.sub,'130s');renewals[claims.sub].push(token);res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({token}));
    }catch{res.statusCode=403;return res.end();}
   }res.statusCode=404;res.end();
  });await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(32118,'127.0.0.1',resolve);});
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
  const consumer=await browser.newPage(),publisher=await browser.newPage();
  for(const page of [consumer,publisher]){page.on('pageerror',e=>console.error('browser error:',e.message));await page.goto('http://127.0.0.1:32118');await page.waitForFunction(()=>!!window.sessionAuthTest);}
  const before=await publisher.evaluate(({endpoint,initial})=>window.sessionAuthTest.connect(endpoint,initial,true),{endpoint,initial});
  const outputBefore=await consumer.evaluate(({endpoint,receiver})=>window.sessionAuthTest.connect(endpoint,receiver,false,'fixture-view-access'),{endpoint,receiver});
  assert.equal(before.state,'connected');assert.ok(renewals['guest-one'].length>=1);assert.ok(renewals['output-one'].length>=1);await consumer.waitForFunction(()=>window.sessionAuthTest.snapshot().frames>=10,{},{timeout:20000});
  const framesBefore=(await consumer.evaluate(()=>window.sessionAuthTest.snapshot())).frames;
  const firstRenewed=[renewals['guest-one'][0],renewals['output-one'][0]];const expiry=Math.max(...firstRenewed.map(token=>JSON.parse(Buffer.from(token.split('.')[1],'base64url')).exp*1000));
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,expiry-Date.now()+12000)));
  for(const old of [initial,receiver,...firstRenewed])await assert.rejects(()=>verifier.verify(old),'old credentials must be expired beyond tolerance');
  const expiredProbe=await fetch('http://127.0.0.1:32118/probe',{headers:{authorization:`Bearer ${initial}`}});assert.equal(expiredProbe.status,403,'fixture rejects the expired credential');
  const after=await publisher.evaluate(()=>window.sessionAuthTest.snapshot()),received=await consumer.evaluate(()=>window.sessionAuthTest.snapshot());
  assert.equal(await publisher.evaluate(()=>window.sessionAuthTest.probe()),200,'guest bearer remains authorized after multiple old JWT expiries');assert.equal(await consumer.evaluate(()=>window.sessionAuthTest.probe()),200,'output bearer remains authorized after multiple old JWT expiries');assert.equal(received.sid,outputBefore.sid);assert.equal(received.disconnects,0);assert.ok(renewals['guest-one'].length>=2&&renewals['output-one'].length>=2);
  assert.equal(after.sid,before.sid);assert.equal(after.state,'connected');assert.equal(after.reconnects,0);assert.equal(after.disconnects,0);assert.equal(after.auth,'active');assert.equal(after.renewed,true);assert.equal(received.state,'connected');assert.equal(received.reconnects,0);assert.ok(received.frames>framesBefore+20,'actual video remained active through initial token expiry');
  console.log('PASS real LiveKit RTC across JWT expiry',JSON.stringify({renewals:Object.fromEntries(Object.entries(renewals).map(([k,v])=>[k,v.length])),publisherSidUnchanged:true,outputSidUnchanged:true,reconnects:after.reconnects,framesBefore,framesAfter:received.frames,http:200}));
  await publisher.evaluate(()=>window.sessionAuthTest.close());await consumer.evaluate(()=>window.sessionAuthTest.close());
 }finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));if(tmp)fs.rmSync(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
