const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {directSampler,cacheDirectStats,cacheSfuStats,transportSnapshot,sanitizeTransportSnapshot,noteSelectedVideo,selectedVideo,clearDirectStats}=require('../lib/transport-diagnostics.ts');
const {saveOutputDiagnostic,readOutputDiagnostics}=require('../lib/transport-diagnostics-store.ts');
const stats=(t,bytes,frames,type='host')=>new Map([
 ['transport',{type:'transport',selectedCandidatePairId:'p'}],['p',{type:'candidate-pair',state:'succeeded',localCandidateId:'l',remoteCandidateId:'r',currentRoundTripTime:.018}],
 ['l',{candidateType:type,address:'192.0.2.1'}],['r',{candidateType:'srflx',address:'192.0.2.2'}],
 ['video',{id:'video',type:'inbound-rtp',kind:'video',transportId:'transport',timestamp:t,bytesReceived:bytes,framesDecoded:frames,packetsReceived:frames*10,packetsLost:0,framesPerSecond:60,frameWidth:1920,frameHeight:1080,jitter:.003,freezeCount:0}]
]);
const epoch=Date.UTC(2026,11,8),sample=directSampler();
assert.equal(sample(stats(epoch+1000,1000,10)).video.route,'—');
const good=sample(stats(epoch+2000,501000,70));assert.equal(good.video.route,'P2P');assert.equal(good.video.bitrate,4000);assert.equal(good.video.rtt,18);assert.equal(good.audio.route,'—');
assert.equal(sample(stats(epoch+3000,501000,70)).video.route,'—','no decode progress');
assert.equal(sample(stats(epoch+4000,1001000,130,'relay')).video.route,'—','TURN is not P2P');
assert.equal(sanitizeTransportSnapshot({...good,video:{...good.video,local:'relay'}}).video.route,'—');
assert.ok(!JSON.stringify(sanitizeTransportSnapshot(good)).includes('192.0.2.'));
const room={},guest='guest-a';cacheSfuStats(room,[{direction:'in',participant:guest,kind:'video',source:'camera',bitrateKbps:3000,width:1280,height:720,fps:30}]);cacheDirectStats(room,guest,good);
assert.equal(transportSnapshot(room,guest,{video:false,audio:false}).video.route,'SFU');
noteSelectedVideo(room,guest,true);assert.equal(selectedVideo(room,guest),true);
assert.equal(transportSnapshot(room,guest,{video:true,audio:false}).video.route,'P2P');
clearDirectStats(room,guest);assert.equal(transportSnapshot(room,guest,{video:true,audio:false}).video.route,'—');
saveOutputDiagnostic('room-a',guest,'sid-a',good,100);
const outputs=[{identity:'output-a',sid:'sid-a'},{identity:'output-b',sid:'sid-b'}];
assert.equal(readOutputDiagnostics('room-a',guest,outputs,101)[0].sample.video.route,'P2P');
assert.equal(readOutputDiagnostics('room-a',guest,outputs,101)[1].sample,null);
assert.equal(readOutputDiagnostics('room-b',guest,outputs,101)[0].sample,null);
assert.equal(readOutputDiagnostics('room-a','guest-b',outputs,101)[0].sample,null);
assert.equal(readOutputDiagnostics('room-a',guest,[{identity:'output-a',sid:'sid-new'}],101)[0].sample,null);
assert.equal(readOutputDiagnostics('room-a',guest,outputs,7000)[0].sample,null);
console.log('PASS: real candidate pair and decoder progress, rates, no relay/false P2P, independent actual selection and stale scoped output samples');

const av=directSampler(),audioReport=(time,bytes,samples,packets,lost)=>{const r=stats(time,bytes*10,samples/800);r.set('audio',{id:'audio',type:'inbound-rtp',kind:'audio',transportId:'transport',timestamp:time,bytesReceived:bytes,totalSamplesReceived:samples,packetsReceived:packets,packetsLost:lost,jitter:.005});return r;};
av(audioReport(epoch,1000,48000,100,1));
const real=av(audioReport(epoch+1000,17000,96000,150,2));assert.equal(real.audio.route,'P2P');assert.equal(real.audio.bitrate,128);assert.equal(real.audio.loss,100/51);
assert.equal(av(audioReport(epoch+1000,18000,100000,160,2)).audio.route,'—','duplicate timestamp invalid');
console.log('PASS: epoch-based Chromium timestamp, audio bitrate and loss calculation');
const {selectedOutputRates}=require('../lib/transport-diagnostics-store.ts');
const legacy=[{receiver:'output-1',participant:'guest-a',trackSid:'TR_v',kbps:2646,ttlMs:8000},{receiver:'output-2',participant:'guest-a',trackSid:'TR_v',kbps:2500,ttlMs:8000}];
saveOutputDiagnostic('actual-room','guest-a','sid-1',good,8000,{receiver:'output-1',videoSid:'TR_v',audioSid:'TR_a'});
const selected=selectedOutputRates('actual-room',legacy,()=>true,8001);
assert.deepEqual(selected.map(x=>[x.receiver,x.trackSid,x.kbps,x.route]),[['output-1','TR_v',4000,'P2P']]);
assert.equal(selectedOutputRates('other-room',[],()=>true,8001).length,0);
assert.equal(selectedOutputRates('actual-room',legacy,()=>true,15000).length,0,'no stale SFU reserve substitution during P2P');
assert.equal(selectedOutputRates('actual-room',legacy,()=>false,15000).length,2,'SFU legacy allowed when P2P not requested');
const {formatBitrate,formatBitrateRange}=require('../lib/bitrate-format.ts');
assert.equal(formatBitrate(4500),'4,50 Мбит/с');
assert.equal(formatBitrate(124),'124 кбит/с');
assert.equal(formatBitrateRange(3330,4500),'3,33–4,50 Мбит/с');
assert.equal(formatBitrateRange(800,1500),'800 кбит/с – 1,50 Мбит/с');
console.log('PASS: actual selected receiver rates across shared route store, freshness, Russian bitrate formatting');

const {sanitizeTransportHistory}=require('../lib/transport-diagnostics.ts');
const record=sanitizeTransportHistory([{guest:'guest-a',sample:{...good,video:{...good.video,codec:'video/H264',freezeDuration:2,address:'192.0.2.5'}}},{guest:'guest-a',sample:good},{guest:'bad',sample:good}]);
assert.equal(record.length,1);assert.equal(record[0].sample.video.codec,'video/H264');assert.equal(record[0].sample.video.freezeDuration,2);assert.ok(!JSON.stringify(record).includes('192.0.2.'));
console.log('PASS: bounded selected route history preserves actual codec and freeze duration, excludes addresses');
