'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
function verifyPilot(directory,commit,probe=executable=>JSON.parse(execFileSync(executable,['--worker-info'],{encoding:'utf8',timeout:10000,windowsHide:true}))){
  assert.match(commit,/^[a-f0-9]{40}$/);
  const manifest=JSON.parse(fs.readFileSync(path.join(directory,'manifest.json'),'utf8'));
  assert.equal(manifest.sourceCommit,commit);
  assert.equal(manifest.track,'vmix-pilot');assert.equal(manifest.rustMedia,true);
  assert.equal(manifest.vmixPilotBuild,true);assert.equal(manifest.updateChecks,false);
  assert.equal(manifest.manualUpdate,false);assert.equal(manifest.protocolRegistration,false);
  assert.equal(manifest.serverSetup,false);assert.match(manifest.version,/-vmix\.3\.rust\.2$/);
  const portable='CastLink-Rust-Media-Pilot-'+manifest.version+'-'+commit.slice(0,12)+'-Windows-x64.exe';
  const entries=fs.readFileSync(path.join(directory,'SHA256SUMS'),'utf8').trim().split(/\r?\n/);
  for(const name of [portable,'manifest.json']){
    const expected=crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex');
    assert.ok(entries.includes(expected+'  '+name),'Missing or invalid checksum: '+name);
  }
  const binary=path.join(directory,'win-unpacked','resources','vmix','castlink-media-core.exe');
  assert.ok(fs.statSync(binary).isFile());
  const info=probe(binary);assert.equal(info.protocol,1);assert.deepEqual(info.modes,['ndi','srt','omt']);
  return {version:manifest.version,sourceCommit:commit,portable,worker:info};
}
module.exports={verifyPilot};
if(require.main===module){
  try{assert.ok(process.env.PILOT_DIRECTORY,'Missing PILOT_DIRECTORY');console.log(JSON.stringify(verifyPilot(process.env.PILOT_DIRECTORY,process.env.GITHUB_SHA)));}
  catch(error){console.error(error.message);process.exitCode=1;}
}
