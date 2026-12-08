const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {createHybridOutputPlayback}=require('../lib/hybrid-output-playback.ts');
class Track extends EventTarget{constructor(kind){super();this.kind=kind;this.readyState='live';this.muted=false;}}
class Stream{constructor(tracks){this.tracks=tracks;}getVideoTracks(){return this.tracks.filter(t=>t.kind==='video')}getAudioTracks(){return this.tracks.filter(t=>t.kind==='audio')}}
global.MediaStream=Stream;
let failPlay=false;const events=[];
global.document={createElement(kind){return{kind,style:{},muted:false,videoWidth:640,async play(){assert.equal(this.muted,true);if(failPlay)throw Error('blocked')},remove(){this.parent.children=this.parent.children.filter(x=>x!==this)}}}};
const box=()=>({style:{},children:[],append(node){this.children.push(node);node.parent=this}});
const v=box(),a=box(),base=box();
let failures=0;const routes=[];
const selection=createHybridOutputPlayback(()=>v,()=>a,()=>base,active=>events.push(active),()=>failures++,route=>routes.push(route));
(async()=>{
  const vt=new Track('video'),at=new Track('audio');
  await selection.select(new Stream([vt,at]));
  assert.equal(base.style.visibility,'hidden');assert.equal(v.children[0].style.visibility,'visible');assert.equal(a.children[0].muted,false);assert.equal(events.at(-1),true);assert.deepEqual(routes.at(-1),{video:'P2P',audio:'P2P'});
  vt.dispatchEvent(new Event('ended'));
  assert.equal(base.style.visibility,'');assert.equal(events.at(-1),false);assert.equal(a.children.length,0);assert.deepEqual(routes.at(-1),{video:'SFU',audio:'SFU'});
  failPlay=true;await selection.select(new Stream([new Track('video'),new Track('audio')]));
  assert.equal(base.style.visibility,'');assert.equal(events.at(-1),false);assert.equal(failures,2);assert.equal(v.children.length,0);
  selection.clear();console.log('PASS: direct playback waits on play, single audible route, fallback clears direct and restores SFU');
})().catch(e=>{console.error(e);process.exitCode=1});
