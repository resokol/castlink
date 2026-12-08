const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {directSampler,cacheDirectStats,cacheSfuStats,transportSnapshot,sanitizeTransportSnapshot,noteSelectedVideo,selectedVideo,clearDirectStats}=require('../lib/transport-diagnostics.ts');
const {saveOutputDiagnostic,readOutputDiagnostics}=require('../lib/transport-diagnostics-store.ts');
const stats=(t,bytes,frames,type='host')=>new Map([
 ['transport',{type:'transport',selectedCandidatePairId:'p'}],['p',{type:'candidate-pair',state:'succeeded',localCandidateId:'l',remoteCandidateId:'r',currentRoundTripTime:.018}],
 ['l',{candidateType:type,address:'192.0.2.1'}],['r',{candidateType:'srflx',address:'192.0.2.2'}],
 ['video',{id:'video',type:'inbound-rtp',kind:'video',transportId:'transport',timestamp:t,bytesReceived:bytes,framesDecoded:frames,packetsReceived:frames*10,packetsLost:0,framesPerSecond:60,frameWidth:1920,frameHeight:1080,jitter:.003,freezeCount:0}]
]);
const sample=directSampler();assert.equal(sample(stats(1000,1000,10)).video.route,'—');
const good=sample(stats(2000,501000,70));assert.equal(good.video.route,'P2P');assert.equal(good.video.bitrate,4000);assert.equal(good.video.rtt,18);assert.equal(good.audio.route,'—');
assert.equal(sample(stats(3000,501000,70)).video.route,'—','no decode progress');
assert.equal(sample(stats(4000,1001000,130,'relay')).video.route,'—','TURN is not P2P');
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
