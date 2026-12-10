import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {verifyBuildSource} from '../build-server-wsl.mjs';

test('WSL installs the atomic runtime required by the copied Node binary',async()=>{
 const dockerfile=await fs.readFile(new URL('../../infrastructure/server-wsl/Dockerfile',import.meta.url),'utf8');
 const instructions=dockerfile.replace(/\\\r?\n/g,' ');
 assert.match(instructions,/apt-get install -y --no-install-recommends [^&]*\blibatomic1\b/);
 assert.match(instructions,/\/usr\/local\/bin\/node --version/);
});

test('release builds refuse a claimed commit that differs from code or has dirty inputs',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'castlink-build-source-'));
 const git=args=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
 try{
  git(['init','-q']);git(['config','user.name','Fixture']);git(['config','user.email','fixture@example.invalid']);
  await fs.writeFile(path.join(root,'source.txt'),'original');git(['add','.']);git(['commit','-qm','fixture']);
  const commit=git(['rev-parse','HEAD']);
  assert.doesNotThrow(()=>verifyBuildSource(root,commit));
  assert.throws(()=>verifyBuildSource(root,'f'.repeat(40)),/commit|HEAD/i);
  await fs.appendFile(path.join(root,'source.txt'),'changed');
  assert.throws(()=>verifyBuildSource(root,commit),/clean|dirty|input/i);
  git(['checkout','--','source.txt']);await fs.writeFile(path.join(root,'untracked.txt'),'new build input');
  assert.throws(()=>verifyBuildSource(root,commit),/clean|dirty|input/i);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('Node2.18 explicitly supports the exact installed .17 release and builds P2P only on the Node2 track',async()=>{
 const exact='server-wsl-v1.0.14-node2.17-p2p-5981b8089586';
 for(const file of ['../../infrastructure/server-wsl/Dockerfile','../package-server-wsl.mjs','../server-wsl-maintenance.py']){
   assert.ok((await fs.readFile(new URL(file,import.meta.url),'utf8')).includes(exact),file+' must allow the verified .17 source');
 }
 const web=await fs.readFile(new URL('../../Dockerfile.web',import.meta.url),'utf8');
 assert.match(web,/ARG NEXT_PUBLIC_CASTLINK_NODE2_P2P=0/);
 assert.match(web,/ENV NEXT_PUBLIC_CASTLINK_NODE2_P2P=\$\{NEXT_PUBLIC_CASTLINK_NODE2_P2P\}/);
 const builder=await fs.readFile(new URL('../build-server-wsl.mjs',import.meta.url),'utf8');
 assert.match(builder,/NEXT_PUBLIC_CASTLINK_NODE2_P2P=/);
});
