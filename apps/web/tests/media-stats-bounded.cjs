const assert=require('node:assert/strict');
const {load}=require('./load-typescript.cjs');
const {readTrackStats}=load('../lib/media-stats.ts');
(async()=>{
  let calls=0,release;
  const track={getRTCStatsReport(){calls++;return new Promise(resolve=>{release=resolve;});}};
  await assert.rejects(readTrackStats(track,'getRTCStatsReport',1),/ожидания/);
  // Model >3h of failed two-second polling at once, without native requests.
  for(let i=0;i<7000;i++) await assert.rejects(readTrackStats(track,'getRTCStatsReport',1),/выполняется/);
  assert.equal(calls,1,'timed-out native request never multiplies');
  release(new Map()); await new Promise(setImmediate);
  track.getRTCStatsReport=async()=>{calls++;return new Map([['ok',1]]);};
  assert.equal((await readTrackStats(track,'getRTCStatsReport')).get('ok'),1);
  assert.equal(calls,2,'real completion allows fresh stats again');
  track.getRTCStatsReport=async()=>{throw Error('native failure');};
  await assert.rejects(readTrackStats(track,'getRTCStatsReport'),/native failure/);
  track.getRTCStatsReport=async()=>new Map();
  assert.ok(await readTrackStats(track,'getRTCStatsReport') instanceof Map);
  console.log('PASS 7000 timed-out polling cycles: one unresolved native operation, recovery after completion/rejection');
})().catch(error=>{console.error(error);process.exitCode=1;});
