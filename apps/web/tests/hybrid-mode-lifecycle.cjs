const assert=require('node:assert/strict'),{load}=require('./load-typescript.cjs');
let cursor=0,hooks=[],effects=[],requests=[],clients=[];
const react={
  useRef(initial){const i=cursor++;return hooks[i]||=( {current:initial} );},
  useState(initial){const i=cursor++;if(!(i in hooks))hooks[i]=initial;return [hooks[i],v=>{hooks[i]=typeof v==='function'?v(hooks[i]):v;}];},
  useCallback(fn,deps){const i=cursor++;const old=hooks[i];if(!old||deps.some((d,j)=>d!==old.deps[j]))hooks[i]={fn,deps};return hooks[i].fn;},
  useEffect(fn,deps){const i=cursor++;const old=hooks[i];if(!old||deps.some((d,j)=>d!==old.deps[j]))effects.push(()=>{old?.cleanup?.();hooks[i]={deps,cleanup:fn()};});}
};
global.window={location:{hostname:'node2.castlink.ru'}};
const {useHybridMedia}=load('../lib/use-hybrid-media.ts',{
  react, './hybrid-feature':{hybridExperimentEnabled:()=>true}, './hybrid-output-client':{
    HybridOutputHttpError:class extends Error{},
    hybridOutputRequest:async(_room,_scope,_guest,body)=>{requests.push(body);return {ok:true};},
    startHybridOutputClient:(_room,_scope,_role,_guest,_allowed,_stream,monitor)=>{
      const item={monitor,closed:false};clients.push(item);return Object.assign(()=>{item.closed=true;},{reject:()=>{}});
    }
  }
});
const room={},scope={studioId:'test',roomName:'test',token:'fake',role:'studio'};
const render=()=>{cursor=0;const v=useHybridMedia(room,true,scope);while(effects.length)effects.shift()();return v;};
const settle=()=>new Promise(r=>setImmediate(r));
(async()=>{
  render();let hybrid=render();hybrid.start('guest-test');await settle();
  assert.equal(clients.length,1);assert.equal(requests[0].enabled,true);
  clients[0].monitor('guest-test','direct',{});clients[0].monitor('guest-test','fallback',undefined,'ice');
  assert.equal(clients[0].closed,true);assert.ok(!requests.some(r=>r.action==='mode'&&r.enabled===false));
  hybrid=render();assert.equal(hybrid.views['guest-test'].reason,'ice');
  hybrid.start('guest-test');await settle();assert.equal(clients.length,2);assert.equal(requests.at(-1).action,'retry-studio');
  hybrid=render();hybrid.stop('guest-test');await settle();assert.equal(requests.at(-1).enabled,false);
  console.log('PASS: actual studio hook fallback keeps requested output mode and explicit retry renews only studio');
})().catch(e=>{console.error(e);process.exitCode=1;});
