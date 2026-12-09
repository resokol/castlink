'use strict';

const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { sanitizeOutputMetrics } = require('./vmix-output-metrics.cjs');

const MAX_LINE = 32_768;
const states = new Set(['waiting','connecting','source','unavailable','revoked','restarting','error']);
const codes = new Set(['VMIX_RUST_CONFIG','VMIX_RUST_NDI','VMIX_RUST_SRT','VMIX_RUST_OMT','VMIX_RUST_START','VMIX_RUST_RECEIVER','VMIX_RUST_OUTPUT']);
function rustJob(job) {
  const { mode, origin, link, name, width, height, fps } = job;
  if (!['ndi','srt','omt'].includes(mode)) throw Error('VMIX_RUST_CONFIG');
  const result = { mode, origin, link, name, width, height, fps };
  if (job.libraryPath) result.library_path = job.libraryPath;
  if (mode === 'srt') {
    const s = job.config, slot = s?.slots?.find(row => row.id === job.id);
    if (!slot || !job.executable) throw Error('VMIX_RUST_CONFIG');
    result.executable = job.executable;
    if (job.relayExecutable) result.relay_executable = job.relayExecutable;
    result.srt = { mode:s.mode,address:s.address,port:slot.port,latency_ms:s.latencyMs,passphrase:s.passphrase,key_length:s.keyLength,
      stream_id:slot.streamId,bitrate_kbps:job.bitrateKbps,...(s.localAddress && {local_address:s.localAddress}) };
  }
  return result;
}
function lineReader(onLine) {
  let parts = [], bytes = 0, large = false;
  return chunk => {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10,start);
      const end = newline < 0 ? chunk.length : newline;
      const part = chunk.subarray(start,end);
      if (!large && bytes + part.length <= MAX_LINE) { parts.push(part); bytes += part.length; }
      else { large = true; parts = []; bytes = 0; }
      if (newline < 0) break;
      if (!large) {
        let value;
        try { value = JSON.parse(Buffer.concat(parts,bytes).toString('utf8')); } catch { /* Ignore runtime stdout. */ }
        if (value && typeof value === 'object' && !Array.isArray(value)) onLine(value);
      }
      parts = []; bytes = 0; large = false;
      start = newline+1;
    }
  };
}

/**
 * Per-slot Rust process owned by Electron's main process (never a renderer).
 * Private inherited pipes; no TCP control service, no capability in argv.
 * Implements the utilityProcess subset used by the existing panel.
 */
function createRustVmixWorker({ executable, env, spawnProcess = spawn, restartDelay = attempt => Math.min(10_000,1000*2**(attempt-1)),
  heartbeatMs=15_000, progressMs=15_000, maxRestarts=5, now=Date.now }={}) {
  if (typeof executable !== 'string' || !path.isAbsolute(executable)) throw Error('VMIX_RUST_START');
  const worker = new EventEmitter();
  let spec, child, stopping=false, ended=false, everStarted=false, attempts=0, retry, guard, forceTimer;
  let startedAt=0,lastSignal=0,lastProgress=0,lastAudioProgress=0,lastAudioCalls=null,childStarted=false;
  const clearGuards = () => { clearInterval(guard); clearTimeout(forceTimer); guard=forceTimer=undefined; };
  const finish = () => {
    if (ended) return;
    ended=true;stopping=true;clearTimeout(retry);clearGuards();spec=undefined;
    worker.emit('exit');
  };
  const force = () => { try { child?.kill('SIGKILL'); } catch { /* Already exited. */ } };
  const halt = (graceful=true) => {
    if (ended) return;
    stopping=true;clearTimeout(retry);clearGuards();
    if (!child) { finish(); return; }
    if (!graceful) { force(); return; }
    try { child.stdin.end('{"action":"stop"}\n'); } catch { force(); }
  };
  function launch() {
    if (stopping || ended) { finish(); return; }
    childStarted=false;lastAudioCalls=null;startedAt=lastSignal=lastProgress=lastAudioProgress=now();
    let owned;
    try { owned=spawnProcess(executable,['--slot-worker'],{stdio:['pipe','pipe','ignore'],windowsHide:true,...(env && {env})}); }
    catch { worker.emit('message',{state:'error',code:'VMIX_RUST_START'});finish();return; }
    child=owned;
    owned.stdin?.on('error',()=>{});
    const close=()=>{
      if(child!==owned)return;
      child=undefined;clearGuards();
      if(stopping||worker.revoked||!everStarted){finish();return;}
      if(++attempts>maxRestarts){worker.emit('message',{state:'error',code:'VMIX_RUST_OUTPUT'});finish();return;}
      worker.emit('message',{state:'restarting'});
      retry=setTimeout(launch,restartDelay(attempts));
    };
    owned.once('close',close);
    owned.once('error',()=>{if(!owned.pid)close();});
    owned.once('spawn',()=>{
      if(child!==owned||stopping){force();return;}
      try {
        const contents=JSON.stringify({action:'start',protocol:1,job:spec});
        if(Buffer.byteLength(contents)>MAX_LINE-1)throw Error('VMIX_RUST_CONFIG');
        owned.stdin.write(contents+'\n');
      } catch { force(); }
    });
    owned.stdout?.on('data',lineReader(value=>{
      if(child!==owned||stopping)return;
      if(value.started===true) {
        childStarted=true;everStarted=true;startedAt=lastSignal=lastProgress=lastAudioProgress=now();
        worker.emit('message',{started:true});return;
      }
      if(value.heartbeat===true){lastSignal=now();if(Number.isSafeInteger(value.audioCalls)&&value.audioCalls>=0){if(lastAudioCalls===null||value.audioCalls>lastAudioCalls)lastAudioProgress=now();lastAudioCalls=value.audioCalls;}return;}
      if(states.has(value.state)){
        lastSignal=now();
        if(value.state==='revoked'){worker.revoked=true;worker.emit('message',{state:'revoked'});if(!forceTimer)forceTimer=setTimeout(force,3000);return;}
        if(value.state==='error'){
          const code=codes.has(value.code)?value.code:'VMIX_RUST_OUTPUT';
          if(everStarted&&!stopping){
            worker.emit('message',{state:'restarting'});
            if(!forceTimer)forceTimer=setTimeout(force,3000);
          }else worker.emit('message',{state:'error',code});
          return;
        }
        worker.emit('message',{state:value.state});return;
      }
      if(Object.hasOwn(value,'assignment')&&(value.assignment===null||typeof value.assignment==='string')){
        lastSignal=now();worker.emit('message',{assignment:value.assignment===null?null:value.assignment.slice(0,120)});return;
      }
      const metrics=sanitizeOutputMetrics(value.metrics);
      if(metrics){
        lastSignal=now();
        if(metrics.outputFps>0)lastProgress=now();
        worker.emit('message',{metrics});
      }
    }));
    guard=setInterval(()=>{
      if(child!==owned||stopping||worker.revoked)return;
      if(childStarted&&now()-startedAt>30_000&&now()-lastSignal<heartbeatMs)attempts=0;
      const stalled=childStarted&&spec?.mode!=='srt'&&(now()-lastProgress>progressMs||(lastAudioCalls!==null&&now()-lastAudioProgress>progressMs));
      if(now()-lastSignal>heartbeatMs||stalled){worker.emit('message',{state:'restarting'});force();}
    },1000);
    guard.unref?.();
  }
  worker.postMessage=message=>{
    if(message?.action==='stop'){halt();return;}
    if(message?.action!=='start'||spec||stopping||ended)return;
    try {spec=rustJob(message.options);launch();}
    catch {worker.emit('message',{state:'error',code:'VMIX_RUST_CONFIG'});finish();}
  };
  worker.kill=()=>halt(false);
  queueMicrotask(()=>{if(!ended&&!stopping)worker.emit('spawn');});
  return worker;
}
module.exports={createRustVmixWorker,rustJob,lineReader};
