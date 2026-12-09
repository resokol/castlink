'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {stageSetupResources}=require('./setup-resources.cjs');
const {stageUpdaterResources}=require('./updater-resources.cjs');
const {buildProcessAudio}=require('./build-process-audio.cjs');
const {buildWindowSlides}=require('./build-window-slides.cjs');
const {buildRemotePcInput}=require('./build-remote-pc-input.cjs');
const {stagePackage,artifactNames}=require('./package-files.cjs');
async function main(){
  if(process.platform!=='win32')throw Error('Build the Windows client on Windows');
  const root=path.resolve(__dirname,'../../..'),desktop=path.resolve(__dirname,'..');
  const vmixPilotBuild=process.argv?.includes('--vmix-pilot')===true;
  const rustMedia=process.argv?.includes('--rust-media')===true;
  if(rustMedia&&!vmixPilotBuild)throw Error('Rust media must be packaged as an isolated vMix pilot');
  const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
  if(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim())throw Error('Commit the candidate before packaging so source provenance is exact');
  const stage=fs.mkdtempSync(path.join(os.tmpdir(),'castlink-client-package-'));
  try{
    const info=stagePackage(root,stage,commit,{vmixOutputs:true,vmixPilotBuild,rustMedia}),short=commit.slice(0,12),out=path.join(root,rustMedia?'artifacts/vmix-rust-pilot':vmixPilotBuild?'artifacts/vmix-pilot':'artifacts/desktop',short);
    const names=artifactNames(info.version,commit);
    const resources=path.join(stage,'resources');
    const nativeAudio=buildProcessAudio(root,path.join(resources,'process-audio','CastLink.ProcessAudio.exe'));
    const windowSlides=buildWindowSlides(root,path.join(resources,'window-slides','CastLink.WindowSlides.exe'));
    const remoteInput=buildRemotePcInput(root,path.join(resources,'remote-input','CastLink.RemoteInput.exe'));
    const extraResources=[{from:remoteInput,to:'remote-input/CastLink.RemoteInput.exe'},{from:nativeAudio,to:'process-audio/CastLink.ProcessAudio.exe'},{from:windowSlides,to:'window-slides/CastLink.WindowSlides.exe'},{from:path.join(root,'native/windows-powerpoint/Control.ps1'),to:'powerpoint/Control.ps1'}];
    if(!vmixPilotBuild){
      const setup=stageSetupResources(root,resources,commit);
      const updater=stageUpdaterResources(root,resources);
      extraResources.push({from:setup.directory,to:'setup'},{from:updater.file,to:'updater/castlink-updater.ps1'});
    }
    if(info.vmixOutputs){
      const packageManager=process.env.npm_execpath;
      if(!packageManager)throw Error('Run package:win through pnpm');
      const deployment=path.join(stage,'vmix-runtime');
      const deploy=['--config.inject-workspace-packages=true','--config.node-linker=hoisted','--filter','@castlink/desktop','deploy','--prod','--ignore-scripts',deployment];
      if(path.extname(packageManager).toLowerCase()==='.exe')execFileSync(packageManager,deploy,{cwd:root,stdio:'inherit'});
      else execFileSync(process.execPath,[packageManager,...deploy],{cwd:root,stdio:'inherit'});
      const modules=path.join(deployment,'node_modules');
      for(const name of ['@livekit/rtc-ffi-bindings-win32-x64-msvc','@koromix/koffi-win32-x64']){
        if(!fs.existsSync(path.join(modules,name,'package.json')))throw Error(`Missing CastLink Desktop runtime ${name}`);
      }
      extraResources.push({from:modules,to:'vmix/node_modules',filter:['**/*','!.*','!**/.bin/**','!**/.pnpm/**']});
    }
    if(rustMedia){
      const crate=path.join(root,'apps/media-core-rust'),target='x86_64-pc-windows-msvc';
      execFileSync('cargo',['build','--release','--locked','--features','desktop-worker','--target',target,'--target-dir',path.join(crate,'target')],{cwd:crate,stdio:'inherit'});
      const binary=path.join(crate,'target',target,'release','castlink-media-core.exe');
      const info=JSON.parse(execFileSync(binary,['--worker-info'],{encoding:'utf8',timeout:5000,windowsHide:true}));
      if(info.protocol!==1||!['ndi','srt','omt'].every(mode=>info.modes?.includes(mode)))throw Error('Invalid Rust media worker build');
      extraResources.push({from:binary,to:'vmix/castlink-media-core.exe'});
    }
    const {build,Platform,Arch}=require('electron-builder');
    const portableName=vmixPilotBuild?(rustMedia?'CastLink-Rust-Media-Pilot-':'CastLink-vMix-Pilot-')+info.version+'-'+short+'-Windows-x64.exe':names.unified;
    const pilotOptions=vmixPilotBuild?{appId:rustMedia?'ru.castlink.client.vmix-rust-pilot':'ru.castlink.client.vmix-pilot',productName:rustMedia?'CastLink Rust Media Pilot':'CastLink vMix Pilot',protocols:[],publish:null}:{};
    const installerName=rustMedia?'CastLink-Rust-Media-Pilot-'+info.version+'-'+short+'-setup.exe':names.installer;
    const nsis=rustMedia?{artifactName:installerName,include:'build/rust-pilot-installer.nsh',shortcutName:'CastLink Rust Media Pilot',uninstallDisplayName:'CastLink Rust Media Pilot',allowToChangeInstallationDirectory:false,perMachine:false,allowElevation:false,deleteAppDataOnUninstall:false}: {artifactName:installerName};
    const files=await build({projectDir:desktop,config:{extends:path.join(desktop,'electron-builder.yml'),afterPack:path.join(__dirname,'windows-wer.cjs'),directories:{app:stage,output:out},electronVersion:info.electron,extraResources,portable:{artifactName:portableName,requestExecutionLevel:'user'},artifactName:names.portable,nsis,...pilotOptions},targets:Platform.WINDOWS.createTarget(rustMedia?['nsis','portable']:vmixPilotBuild?['portable']:['zip','nsis','portable'],Arch.x64)});
    const hashes=[];
    for(const file of files){if(!/\.(zip|exe)$/.test(file))continue;const bytes=fs.readFileSync(file);hashes.push(`${crypto.createHash('sha256').update(bytes).digest('hex')}  ${path.basename(file)}`);}
    const manifest=JSON.stringify(info,null,2)+'\n';
    fs.writeFileSync(path.join(out,'manifest.json'),manifest);
    hashes.push(`${crypto.createHash('sha256').update(manifest).digest('hex')}  manifest.json`);
    fs.writeFileSync(path.join(out,'SHA256SUMS'),hashes.join('\n')+'\n');
    if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,`artifactDirectory=${out}\n`);
    console.log(JSON.stringify({output:out,artifacts:hashes,sourceCommit:commit}));
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});

