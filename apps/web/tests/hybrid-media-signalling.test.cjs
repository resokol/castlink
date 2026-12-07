const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {HYBRID_MEDIA_TOPIC, parseHybridSignal, encodeHybridSignal}=require('../lib/hybrid-media-signalling.ts');
const studio={identity:'studio-panel-main',sid:'PA_studio',metadata:JSON.stringify({role:'studio-panel',accessRole:'admin'})};
const guest={identity:'guest-one',sid:'PA_guest',metadata:JSON.stringify({role:'guest'})};
const offer={version:1,session:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',senderSid:studio.sid,receiverSid:guest.sid,kind:'offer',sdp:'v=0\r\n'};
const parse=(value,from=studio,to=guest,topic=HYBRID_MEDIA_TOPIC)=>parseHybridSignal(encodeHybridSignal(value),from,to,topic);
test('addressed offer and answer accepted only for the exact current pair',()=>{
  assert.deepEqual(parse(offer),offer);
  const answer={...offer,senderSid:guest.sid,receiverSid:studio.sid,kind:'answer'};
  assert.deepEqual(parse(answer,guest,studio),answer);
  assert.equal(parse(offer,studio,{...guest,sid:'PA_new'}),null);
  assert.equal(parse(offer,{...studio,sid:'PA_new'},guest),null);
});
test('malformed, stale, moderator, non-admin and guest-initiated offers rejected',()=>{
  assert.equal(parse({...offer,session:'invalid'}),null);
  assert.equal(parse({...offer,kind:'answer'}),null);
  assert.equal(parse({...offer,sdp:'bad'}),null);
  assert.equal(parse(offer,studio,guest,'unrelated'),null);
  assert.equal(parse(offer,{...studio,metadata:JSON.stringify({role:'studio-panel'})}),null);
  assert.equal(parse(offer,{...studio,identity:'studio-moderator-admin'}),null);
  assert.equal(parse({...offer,senderSid:guest.sid,receiverSid:studio.sid},guest,studio),null);
});
test('stop contains no SDP; malformed and excessive payload rejected without negotiation',()=>{
  const {sdp,...rest}=offer;
  assert.deepEqual(parse({...rest,kind:'stop'}),{...rest,kind:'stop'});
  assert.equal(parse({...offer,kind:'stop'}),null);
  assert.equal(parseHybridSignal(new Uint8Array(15000),studio,guest,HYBRID_MEDIA_TOPIC),null);
  assert.throws(()=>encodeHybridSignal({...offer,sdp:'v=0'+'x'.repeat(15000)}),/exceeds/);
});
