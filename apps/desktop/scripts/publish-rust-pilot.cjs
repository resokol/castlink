'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {verifyPilotAssets}=require('./verify-rust-pilot.cjs');
const {selectUpdate}=require('../src/updates.cjs');
const REPOSITORY='resokol/castlink';
const REF='refs/heads/desktop/rust-media-resilience-20261210';
function assertReleaseRecord(release,verified,{draft}){
  assert.equal(release.tag_name,verified.tag);
  assert.equal(release.draft,draft);
  assert.equal(release.prerelease,true);
  assert.equal(release.assets.length,verified.assets.length);
  for(const expected of verified.assets){
    const matches=release.assets.filter(asset=>asset.name===expected.name);
    assert.equal(matches.length,1);
    const actual=matches[0];
    assert.equal(actual.state,'uploaded');
    assert.equal(actual.size,expected.size);
    assert.equal(actual.digest,expected.digest);
    if(!draft)assert.equal(actual.browser_download_url,`https://github.com/${REPOSITORY}/releases/download/${verified.tag}/${expected.name}`);
  }
  if(!draft){
    const update=selectUpdate([release],{track:'rust-pilot',version:'1.0.5-vmix.3.rust.4'});
    assert.equal(update?.tag,verified.tag,'Existing Rust .4 client must discover .5');
    assert.equal(selectUpdate([release],{track:'client',version:'1.0.5'}),null,'Stable channel must not discover the pilot');
  }
}
function publish(directory,commit){
  assert.equal(process.env.GITHUB_REPOSITORY,REPOSITORY);
  assert.equal(process.env.GITHUB_REF,REF);
  assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch');
  const verified=verifyPilotAssets(directory,commit);
  assert.equal(verified.version,'1.0.5-vmix.3.rust.5');
  const gh=(args)=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:20*60*1000,maxBuffer:16*1024*1024});
  const api=(...args)=>JSON.parse(gh(['api',...args]));
  // Read all release pages; never replace or overwrite an existing release.
  const releases=()=>gh(['api',`repos/${REPOSITORY}/releases?per_page=100`,'--paginate','--jq',`.[] | select(.tag_name==${JSON.stringify(verified.tag)})`]).trim().split('\n').filter(Boolean).map(JSON.parse);
  assert.ok(!releases().some(r=>r.tag_name===verified.tag),'Release already exists; refusing to modify it');
  const ref='refs/tags/'+verified.tag;
  const exact=api(`repos/${REPOSITORY}/git/matching-refs/tags/${verified.tag}`).filter(r=>r.ref===ref);
  if(exact.length===0){
    const created=api('-X','POST',`repos/${REPOSITORY}/git/refs`,'-f','ref='+ref,'-f','sha='+commit);
    assert.equal(created.object.sha,commit);
  }else{
    assert.equal(exact.length,1);assert.equal(exact[0].object.type,'commit');assert.equal(exact[0].object.sha,commit);
  }
  const tag=verified.tag;
  gh(['release','create',tag,...verified.assets.map(a=>path.join(directory,a.name)),'--repo',REPOSITORY,'--verify-tag','--draft','--prerelease','--latest=false',
    '--title','CastLink Rust Media Pilot '+verified.version,
    '--notes','Rust media recovery: restore subscriptions after temporary signaling reconnects, preserve output routes and media state. Independent Rust pilot channel; no server update. Windows native and desktop tests, checksum checks and isolated installation verified.']);
  const get=()=>{const entries=releases().filter(r=>r.tag_name===tag);assert.equal(entries.length,1);return entries[0];};
  assertReleaseRecord(get(),verified,{draft:true});
  // Only expose the release after all four remote assets match independently.
  gh(['release','edit',tag,'--repo',REPOSITORY,'--draft=false','--prerelease','--latest=false']);
  const release=get();assertReleaseRecord(release,verified,{draft:false});
  const pinned=api(`repos/${REPOSITORY}/git/ref/tags/${tag}`);
  assert.equal(pinned.object.type,'commit');assert.equal(pinned.object.sha,commit);
  console.log(JSON.stringify({releaseUrl:release.html_url,...verified}));
}
module.exports={assertReleaseRecord};
if(require.main===module){try{const original=process.argv[3];
  if(original)assert.equal(original,'d77c56710c4d6e130218c758afaf01182e25b307','Only the original verified .5 artifact may be recovered');
  publish(process.argv[2],original||process.env.GITHUB_SHA);}catch(error){console.error(error.message);process.exitCode=1;}}
