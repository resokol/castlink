'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {assertReleaseRecord}=require('../scripts/publish-rust-pilot.cjs');
const version='1.0.5-vmix.3.rust.5',sourceCommit='a'.repeat(40),tag='rust-pilot-v'+version+'-'+sourceCommit.slice(0,12);
const names=['CastLink-Rust-Media-Pilot-'+version+'-'+sourceCommit.slice(0,12)+'-setup.exe','CastLink-Rust-Media-Pilot-'+version+'-'+sourceCommit.slice(0,12)+'-Windows-x64.exe','manifest.json','SHA256SUMS'];
const verified={tag,version,sourceCommit,assets:names.map((name,i)=>({name,size:123+i,digest:'sha256:'+String(i+1).repeat(64)}))};
const release={tag_name:tag,draft:true,prerelease:true,published_at:'2026-12-10T00:00:00Z',assets:verified.assets.map(a=>({...a,state:'uploaded',browser_download_url:'https://github.com/resokol/castlink/releases/download/'+tag+'/'+a.name}))};
test('Rust publication requires complete draft, matching digests and recognizes .5 only in Rust channel',()=>{
 assert.doesNotThrow(()=>assertReleaseRecord(release,verified,{draft:true}));
 assert.doesNotThrow(()=>assertReleaseRecord({...release,draft:false},verified,{draft:false}));
 for(const bad of [{...release,prerelease:false},{...release,assets:release.assets.slice(1)},{...release,assets:release.assets.map(a=>({...a,digest:'sha256:'+'0'.repeat(64)}))},{...release,assets:release.assets.map(a=>({...a,state:'new'}))}])assert.throws(()=>assertReleaseRecord(bad,verified,{draft:true}));
});
