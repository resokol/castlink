const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createOutputHealthLog}=require('../src/vmix-output-health-log.cjs');
test('native NDI diagnostic records are bounded, sanitized, and nonblocking',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'castlink-health-'));
 const log=createOutputHealthLog(dir,{maxBytes:1100,now:()=>123}),id='a'.repeat(24);
 const metrics=Object.fromEntries(['inputFps','outputFps','width','height','videoAgeMs','repeated','black','superseded','videoRejected','audioRejected','missedTicks','audioDroppedMs','audioSilenceMs'].map(k=>[k,60]));
 try{
  const p=log(id,'source',{...metrics,access:'secret',name:'caster'});assert.equal(await log(id,'source',metrics),false,'busy writer drops sample instead of building backlog');assert.equal(await p,true);
  for(let i=0;i<20;i++)assert.equal(await log(id,'source',metrics),true);
  const names=fs.readdirSync(dir);assert.equal(names.length,2);
  for(const name of names){const content=fs.readFileSync(path.join(dir,name),'utf8');assert.ok(Buffer.byteLength(content)<=1100);assert.doesNotMatch(content,/secret|access|caster/);for(const line of content.trim().split('\n'))assert.equal(JSON.parse(line).outputFps,60);}
  assert.equal(await log('https://bad','source',metrics),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
