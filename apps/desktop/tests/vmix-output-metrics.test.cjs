'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {sanitizeOutputMetrics}=require('../src/vmix-output-metrics.cjs');
test('only bounded operational numeric output diagnostics leave worker',()=>{
  const sample={inputFps:29.987,outputFps:60,width:1920,height:1080,videoAgeMs:12,repeated:60,black:0,superseded:0,videoRejected:0,audioRejected:0,missedTicks:1,audioDroppedMs:0,audioSilenceMs:10,token:'test-only'};
  const safe=sanitizeOutputMetrics(sample);assert.equal(safe.inputFps,30);assert.equal(safe.outputFps,60);assert.equal('token' in safe,false);
  assert.equal(sanitizeOutputMetrics({...sample,videoAgeMs:NaN}),undefined);
  assert.equal(sanitizeOutputMetrics({...sample,width:null,height:null,videoAgeMs:null}).videoAgeMs,null);
});
