'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {RUST_PILOT_SUFFIX}=require('./package-files.cjs');
function verifyPilotAssets(directory,commit){
  assert.match(commit,/^[a-f0-9]{40}$/);
  const manifest=JSON.parse(fs.readFileSync(path.join(directory,'manifest.json'),'utf8'));
  assert.equal(manifest.sourceCommit,commit);
  assert.equal(manifest.track,'rust-pilot');assert.equal(manifest.rustMedia,true);
  assert.equal(manifest.vmixPilotBuild,true);assert.equal(manifest.updateChecks,true);
  assert.equal(manifest.manualUpdate,true);assert.equal(manifest.protocolRegistration,false);
  assert.equal(manifest.serverSetup,false);assert.ok(typeof manifest.version==='string' && manifest.version.endsWith(RUST_PILOT_SUFFIX) && /^\d+\.\d+\.\d+$/.test(manifest.version.slice(0,-RUST_PILOT_SUFFIX.length)), 'Unexpected Rust pilot version');
  const tag='rust-pilot-v'+manifest.version+'-'+commit.slice(0,12);
  assert.equal(manifest.tag,tag);
  const portable='CastLink-Rust-Media-Pilot-'+manifest.version+'-'+commit.slice(0,12)+'-Windows-x64.exe';
  const installer='CastLink-Rust-Media-Pilot-'+manifest.version+'-'+commit.slice(0,12)+'-setup.exe';
  const entries=fs.readFileSync(path.join(directory,'SHA256SUMS'),'utf8').trim().split(/\r?\n/);
  const names=[portable,installer,'manifest.json'];
  assert.equal(entries.length,names.length,'Unexpected checksum inventory');
  const assets=[...names,'SHA256SUMS'].map(name=>{
    const file=path.join(directory,name),stat=fs.lstatSync(file);
    assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.size>0,'Invalid release asset: '+name);
    const sha256=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if(name!=='SHA256SUMS')assert.equal(entries.filter(line=>line===sha256+'  '+name).length,1,'Missing or invalid checksum: '+name);
    return {name,size:stat.size,digest:'sha256:'+sha256};
  });
  return {version:manifest.version,sourceCommit:commit,tag,portable,installer,assets};
}
function verifyPilot(directory,commit,probe=executable=>JSON.parse(execFileSync(executable,['--worker-info'],{encoding:'utf8',timeout:10000,windowsHide:true}))){
  const verified=verifyPilotAssets(directory,commit);
  const binary=path.join(directory,'win-unpacked','resources','vmix','castlink-media-core.exe');
  assert.ok(fs.statSync(binary).isFile());
  const info=probe(binary);assert.equal(info.protocol,1);assert.deepEqual(info.modes,['ndi','srt','omt']);
  return {...verified,worker:info};
}
module.exports={verifyPilot,verifyPilotAssets};
if(require.main===module){
  try{assert.ok(process.env.PILOT_DIRECTORY,'Missing PILOT_DIRECTORY');console.log(JSON.stringify(verifyPilot(process.env.PILOT_DIRECTORY,process.env.GITHUB_SHA)));}
  catch(error){console.error(error.message);process.exitCode=1;}
}
