import {enforceStorage} from './workstation-storage.cjs';
import {fileURLToPath as storageFileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import releaseTracks from './release-track.cjs';
import {buildServerBootstrap} from './package-server-bootstrap.mjs';
async function sha256File(file){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}
export const stockReferences = {
 postgres:'docker.io/library/postgres@sha256:9d9e487c1bd6413c52ccb3c02f46c8e37fa1e1d1a32a84519eb4e68d0ad1da30',
 livekit:'docker.io/livekit/livekit-server@sha256:04668840140552c7e5d7faf28959cbf2256fb04ea641c4fd23ea69cbf3d7d105',
 caddy:'docker.io/library/caddy@sha256:fc9cbc100585871d18d4e451cca7021785c90a7006087427ae5ceb3e4efe6424'
};
export const turnTlsBaseReference='docker.io/library/haproxy@sha256:58706d9d772602f369bac3604be2303dce0ebc795d1178ac496eb1d0d2528a91';
export function imageReferences(commit) {
 if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('actual commit required');
 return Object.fromEntries(['web','postgres','livekit','caddy','turntls'].map(name=>[name,`castlink-easy-${name}:${commit}`]));
}
function packageDocumentation(name,text,product){
 if(name.endsWith('/LINUX_MANUAL.md')){
  const historical=text.indexOf('<a id="legacy-1472"></a>');
  if(historical<0)throw Error('Linux manual historical boundary missing');
  const current=text.slice(0,historical),pinned=/^RELEASE_TAG='(linux-v(.+)-([a-f0-9]{12}))'$/m.exec(current);
  if(!pinned)throw Error('Linux manual pinned release missing');
  const sourcePin=new RegExp('`'+pinned[3]+'(?:[a-f0-9]{28})?`','g');
  return current.replaceAll(pinned[1],product.tag).replace(sourcePin,'`'+product.sourceCommit.slice(0,12)+'`').replaceAll('**'+pinned[2]+'**','**'+product.version+'**')+text.slice(historical);
 }
 if(name.endsWith('/PRODUCTS.md')){
  const label=product.track==='linux'?'Linux':'Server Setup',row=product.track==='linux'?'| Linux Ubuntu |':'| Windows Server |';
  return text.replace(new RegExp(product.track+'-v[0-9A-Za-z.-]+-[a-f0-9]{12}','g'),product.tag).split('\n').map(line=>{
   if(line.startsWith(label+' build:'))return label+' build: `'+product.buildNumber+'` · source: `'+product.sourceCommit+'`';
   if(line.startsWith(row))return line.replace(/\[[0-9][^\]]*\]\(/,'['+product.version+'](');
   return line;
  }).join('\n');
 }
 return text;
}
export async function assemble({root=process.cwd(),output,image,commit,imageId,officialImageIds,launcher,track='server-setup'}) {
  enforceStorage(path.resolve(path.dirname(storageFileURLToPath(import.meta.url)), '..'), output);
 if(!['server-setup','linux'].includes(track))throw new Error('Select server-setup or linux');
 const product=releaseTracks.resolveTrack(track,commit,root);
 if (!/^[a-f0-9]{40}$/.test(commit)||!/^sha256:[a-f0-9]{64}$/.test(imageId)) throw new Error('actual commit and Docker image ID required');
 for(const key of Object.keys(stockReferences)) if(!/^sha256:[a-f0-9]{64}$/.test(officialImageIds?.[key]??'')) throw new Error('actual official Docker image IDs required');
 if(!/^sha256:[a-f0-9]{64}$/.test(officialImageIds?.turntls??'')) throw new Error('actual TURN TLS Docker image ID required');
 if(track==='server-setup' && (!launcher || (await fs.readFile(launcher)).subarray(0,2).toString()!=='MZ')) throw new Error('compiled Windows launcher required');
 const images=imageReferences(commit);
 const manifest=JSON.parse(execFileSync('tar',['-xOzf',image,'manifest.json'],{encoding:'utf8'}));
 const archiveTags=new Set(manifest.flatMap(entry=>entry.RepoTags??[]));
 if(Object.values(images).some(tag=>!archiveTags.has(tag))) throw new Error('image archive is missing current release tags');
 await fs.mkdir(output,{recursive:true});
 const stage=path.join(output,'stage'); await fs.mkdir(path.join(stage,'scripts'),{recursive:true}); await fs.mkdir(path.join(stage,'payload'),{recursive:true});
 const scripts=['windows-simple-easy-setup.ps1','simple-easy-setup-deploy.ps1','simple-easy-setup-network.ps1','linux-compose-setup.py','simple-easy-setup-runtime.ps1','simple-easy-setup-ssh.ps1','simple-easy-setup-cleanup.ps1','simple-easy-setup-trust.ps1','simple-easy-setup-download.ps1','simple-easy-setup-gui.ps1','simple-easy-setup-control.ps1','simple-easy-setup-language.ps1','simple-easy-setup-control.ico','simple-easy-setup-window.xaml','simple-easy-setup-release.json','simple-easy-setup-reserves.ps1','server-ssh-authorize-key.py','ubuntu-easy-setup-bootstrap.sh','simple-easy-setup-retention.py'];
 if(track==='linux')scripts.push('castlink-updater.py');
 for(const name of scripts){let bytes=await fs.readFile(path.join(root,'scripts',...(name==='castlink-updater.py'?['updater',name]:[name])));if(name.endsWith('.ps1'))bytes=Buffer.from('\ufeff'+bytes.toString('utf8').replace(/^\ufeff/,'').replace(/\r?\n/g,'\r\n'));await fs.writeFile(path.join(stage,'scripts',name),bytes);}
 await fs.copyFile(image,path.join(stage,'payload','images.tar.gz'));
 const distribution=JSON.parse(await fs.readFile(path.join(root,'scripts','simple-easy-setup-release.json'),'utf8'));
 if(!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(distribution.repository??'')) throw new Error('valid distribution repository required');
 await fs.copyFile(path.join(root,'LICENSE'),path.join(stage,'LICENSE'));
 const sourceName='CastLink-ThirdParty-Sources.tar.gz';
 await fs.copyFile(path.join(path.dirname(image),sourceName),path.join(output,sourceName));
 const officeSourceName='CastLink-ThirdParty-Office-Sources.tar.gz';
 await fs.copyFile(path.join(path.dirname(image),officeSourceName),path.join(output,officeSourceName));
 const thirdPartySources={asset:sourceName,sha256:await sha256File(path.join(output,sourceName)),supplements:[{asset:officeSourceName,sha256:await sha256File(path.join(output,officeSourceName))}]};
 const documentationFiles={};
 const userDocumentation=['THIRD_PARTY_NOTICES','distribution/SUPPORTED_INSTALLERS.md','distribution/README.md','distribution/INSTALL.md','distribution/docs/en/INSTALL.md','distribution/docs/zh-CN/INSTALL.md','distribution/SERVER_INSTALL.md','distribution/docs/en/SERVER_INSTALL.md','distribution/docs/zh-CN/SERVER_INSTALL.md','distribution/LINUX_MANUAL.md','distribution/docs/en/LINUX_MANUAL.md','distribution/docs/zh-CN/LINUX_MANUAL.md','distribution/PRODUCTS.md','distribution/docs/en/PRODUCTS.md','distribution/docs/zh-CN/PRODUCTS.md'];
 for(const name of userDocumentation){await fs.mkdir(path.dirname(path.join(stage,name)),{recursive:true});const text=await fs.readFile(path.join(root,name),'utf8');await fs.writeFile(path.join(stage,name),packageDocumentation(name,text,product));}
 await fs.cp(path.join(path.dirname(image),'third_party'),path.join(stage,'third_party'),{recursive:true});
 async function hashDocumentation(directory){for(const entry of await fs.readdir(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isDirectory())await hashDocumentation(file);else if(entry.isFile()){const name=path.relative(stage,file).split(path.sep).join('/');documentationFiles[name]=createHash('sha256').update(await fs.readFile(file)).digest('hex');}else throw Error('Unexpected documentation link');}}
 await hashDocumentation(path.join(stage,'third_party'));
 for(const name of userDocumentation)documentationFiles[name]=createHash('sha256').update(await fs.readFile(path.join(stage,name))).digest('hex');

 const bundleFiles={};for(const name of scripts)bundleFiles['scripts/'+name]=createHash('sha256').update(await fs.readFile(path.join(stage,'scripts',name))).digest('hex');
 bundleFiles.LICENSE=createHash('sha256').update(await fs.readFile(path.join(stage,'LICENSE'))).digest('hex');
 const capabilities=['peer-profile-v1','root-ssh-v1','vps-update-maintenance-v1','network-modes-v1','linux-compose-v1','public-updates-v1','production-retention-v1','two-release-retention-v1','periodic-retention-v1'];
 const release={thirdPartySources,documentationFiles,imageArchiveSha256:createHash('sha256').update(await fs.readFile(image)).digest('hex'),bundleFiles,distributionRepository:distribution.repository,...product,commit,imageArchive:'images.tar.gz',images,imageIdentities:{web:imageId,...officialImageIds},sourceReferences:{...stockReferences,turntls:turnTlsBaseReference},capabilities};
 await fs.writeFile(path.join(stage,'payload','release.json'),JSON.stringify(release,null,2)+'\n');
 if(track==='server-setup'){
 await fs.copyFile(launcher,path.join(stage,'EasySetup.exe'));
 await fs.writeFile(path.join(stage,'EasySetup.cmd'),'@echo off\r\nstart "" "%~dp0EasySetup.exe"\r\n');
 await fs.writeFile(path.join(stage,'EasySetup-Console.cmd'),'@echo off\r\nchcp 65001 >nul\r\n"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\\windows-simple-easy-setup.ps1"\r\npause\r\n');
 await fs.writeFile(path.join(stage,'README.txt'),'CastLink Easy Setup\nРаспакуй всю папку и открой EasySetup.exe (или EasySetup.cmd). Графический мастер использует штатные PowerShell5 и WPF; консольный вариант — EasySetup-Console.cmd. Загрузки показывают реальные байты и скорость; неизвестная длительность операции показана ожиданием. Один мастер установит текущую версию с GitHub на ПК или Linux VPS. Для удаления выбери «Удалить»: внешний сервер мастер найдёт сам после SSH-подключения, Windows-папку знать не нужно; данные сохраняются по умолчанию; полное удаление комнат и настроек требует отдельного выбора и ввода DELETE. Мастер очищает собственные файлы/образы и доказанно неиспользуемые зависимости; прежние и общие компоненты сохраняются с пояснением. После успешной локальной установки панель CastLink открывается автоматически и принимает уже работающие службы. В дальнейшем открой ярлык CastLink на рабочем столе: панель запускает собственные службы, показывает статус и открывает сайт. Крестик и скрытие в трей сохраняют работу. Кнопка «Остановить службы» останавливает только эту установку, оставляя панель открытой; пункт трея «Остановить и выйти» также закрывает панель. Данные сохраняются. Автозапуск при входе в Windows не включается. Ярлыки установщика удаляются в обоих режимах удаления, данные сохраняются по выбранному режиму. SSH пароль не сохраняется. Локальному HTTPS требуется доверие собственному сертификату. VPS: Ubuntu22.04/24.04 amd64, root; домен необязателен, можно использовать публичный IPv4. Домен можно добавить позже к той же установке.\n');
 }
 execFileSync('tar',['-czf',path.join(output,'CastLink-Linux.tar.gz'),'-C',stage,'LICENSE','THIRD_PARTY_NOTICES','distribution','third_party','payload','scripts']);
 if(track==='server-setup'){
 if(process.platform==='win32'){
  execFileSync(process.env.CASTLINK_PYTHON??'python',['-c',`import os,sys,zipfile
with zipfile.ZipFile(sys.argv[2], 'w', compression=zipfile.ZIP_STORED) as z:
 for base,dirs,files in os.walk(sys.argv[1]):
  for name in sorted(files):
   file=os.path.join(base,name);z.write(file,os.path.relpath(file,sys.argv[1]).replace(os.sep,'/'))`,stage,path.join(output,'CastLink-Windows.zip')]);
 }else{execFileSync('zip',['-q','-0','-r',path.join(output,'CastLink-Windows.zip'),'.'],{cwd:stage});}
 }
 await fs.writeFile(path.join(output,'CastLink-Provisioning.json'),JSON.stringify({schemaVersion:1,commit,capabilities})+'\n');
 await fs.writeFile(path.join(output,'manifest.json'),JSON.stringify(product,null,2)+'\n');
 const bootstrap=track==='linux'?await buildServerBootstrap({root,output,product}):null;
 const sums=[];for(const name of [...(track==='server-setup'?['CastLink-Windows.zip']:[]),'CastLink-Linux.tar.gz','CastLink-Provisioning.json',sourceName,officeSourceName,'manifest.json',...(bootstrap?[bootstrap.name]:[])])sums.push((await sha256File(path.join(output,name)))+'  '+name);
 await fs.writeFile(path.join(output,'SHA256SUMS'),sums.join('\n')+'\n'); return release;
}
if(import.meta.url===new URL('file://'+process.argv[1]).href){ const [output,image,commit,imageId,idsFile,launcher,track='server-setup']=process.argv.slice(2); await assemble({output:path.resolve(output),image:path.resolve(image),commit,imageId,officialImageIds:JSON.parse(await fs.readFile(idsFile,'utf8')),launcher:launcher||undefined,track}); }
