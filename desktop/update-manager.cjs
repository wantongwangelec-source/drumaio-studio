'use strict';
const {join,resolve,dirname,posix,win32}=require('node:path');
const {readFile,writeFile,rename,mkdir,copyFile,chmod}=require('node:fs/promises');
const {launchPortableHelper,launchMacHelper}=require('./update-launcher.cjs');
const {randomBytes}=require('node:crypto');
const {Updater,verifyFile,RELEASES}=require('./updater.cjs');

function detectInstallTarget({platform=process.platform,arch=process.arch,isPackaged=false,execPath=process.execPath,env=process.env}={}){
 if(!isPackaged)return {mode:'manual',canInstall:false,target:null,installDir:null,manualReason:null};
 if(platform==='win32'){
  if(env&&env.PORTABLE_EXECUTABLE_FILE){
   const target=win32.resolve(env.PORTABLE_EXECUTABLE_FILE);
   return {mode:'win-portable',canInstall:true,target,installDir:win32.dirname(target),manualReason:null};
  }
  const target=win32.resolve(execPath);
  return {mode:'win-nsis',canInstall:true,target,installDir:win32.dirname(target),manualReason:null};
 }
 if(platform==='darwin'){
  if(!['arm64','x64'].includes(arch))return {mode:'manual',canInstall:false,target:null,installDir:null,manualReason:null};
  const resolvedExec=posix.resolve(String(execPath||'').replace(/\\/g,'/'));
  const marker='.app/Contents/MacOS/';
  const idx=resolvedExec.indexOf(marker);
  if(idx<0)return {mode:'manual',canInstall:false,target:null,installDir:null,manualReason:null};
  const appBundle=resolvedExec.slice(0,idx+4);
  if(appBundle.startsWith('/Volumes/')||appBundle.includes('/AppTranslocation/')){
   return {mode:'manual',canInstall:false,target:null,installDir:null,manualReason:'move-to-applications'};
  }
  return {mode:'mac-zip',canInstall:true,target:appBundle,installDir:posix.dirname(appBundle),manualReason:null};
 }
 return {mode:'manual',canInstall:false,target:null,installDir:null,manualReason:null};
}

function createUpdateManager({app,ipcMain,safeStorage,shell,window,trusted,dataRoot}){
 const root=join(dataRoot,'updates');
 const execPath=typeof app.getPath==='function'?app.getPath('exe')||process.execPath:process.execPath;
 const detected=detectInstallTarget({platform:process.platform,arch:process.arch,isPackaged:Boolean(app.isPackaged),execPath,env:process.env});
 const target=detected.target;
 const updater=new Updater({
  root,
  version:app.getVersion(),
  arch:process.arch,
  installMode:detected.mode,
  canInstall:detected.canInstall,
  manualReason:detected.manualReason,
 });
 const settingsPath=join(dataRoot,'update-settings.json');
 const VALID_MIRRORS=new Set(['auto','cn','global']);
 let settings={autoCheck:true,autoDownload:true,encryptedToken:'',mirror:'auto'},loaded=false,installing=false;
 async function load(){if(loaded)return;try{const s=JSON.parse(await readFile(settingsPath,'utf8'));settings={autoCheck:s.autoCheck!==false,autoDownload:s.autoDownload!==false,encryptedToken:typeof s.encryptedToken==='string'?s.encryptedToken:'',mirror:VALID_MIRRORS.has(s.mirror)?s.mirror:'auto'};updater.setMirror(settings.mirror);}catch(error){if(error.code!=='ENOENT')throw Error('Cannot read update settings / 无法读取更新设置');}loaded=true;}
 function token(){return settings.encryptedToken?safeStorage.decryptString(Buffer.from(settings.encryptedToken,'base64')):'';}
 const state=()=>({...updater.state,autoCheck:settings.autoCheck,autoDownload:settings.autoDownload,mirror:settings.mirror,hasToken:!!settings.encryptedToken});
 updater.on('state',()=>{if(!window().isDestroyed())window().webContents.send('update-state',state());});
 const handle=(name,fn)=>ipcMain.handle(name,async(event,value)=>{if(!trusted(event))throw Error('Forbidden');await load();return fn(value);});
 handle('update-state-read',()=>state());
 handle('update-settings-write',async value=>{
  if(!value||typeof value.autoCheck!=='boolean'||typeof value.autoDownload!=='boolean'||typeof value.token!=='string'||value.token.length>1024||/[\r\n]/.test(value.token))throw Error('Invalid update settings');
  if(value.mirror!==undefined&&!VALID_MIRRORS.has(value.mirror))throw Error('Invalid update mirror');
  let encryptedToken=settings.encryptedToken;
  if(value.clearToken)encryptedToken='';
  if(value.token){if(!safeStorage.isEncryptionAvailable()||process.platform==='linux'&&safeStorage.getSelectedStorageBackend()==='basic_text')throw Error('OS key encryption unavailable / 系统密钥加密不可用');encryptedToken=safeStorage.encryptString(value.token.trim()).toString('base64');}
  const mirror=value.mirror!==undefined?value.mirror:settings.mirror;
  const next={autoCheck:value.autoCheck,autoDownload:value.autoDownload,encryptedToken,mirror};
  await mkdir(dataRoot,{recursive:true});await writeFile(settingsPath+'.pending',JSON.stringify(next),{mode:0o600});await rename(settingsPath+'.pending',settingsPath);settings=next;updater.setMirror(mirror);return state();
 });
 handle('update-check',async()=>{await updater.check(token(),settings.autoDownload);return state();});
 handle('update-download',async()=>{await updater.download(token());return state();});
 handle('update-release-open',()=>shell.openExternal(updater.state.releaseURL||RELEASES));
 handle('update-install',async()=>{
  if(installing||!detected.canInstall||!target||updater.state.status!=='ready')throw Error('No update ready / 暂无可安装的更新');
  installing=true;
  let waitingHelper;
  async function prepareRestart(){
   const safe=await window().webContents.executeJavaScript(`(async()=>{if(typeof window.drumaioPrepareRestart!=='function')return false;return await window.drumaioPrepareRestart();})()`);
   if(!safe)throw Error('Save failed or an import/analysis is still running; finish it before restarting / 保存失败或仍在分析导入，请完成后重试');
  }
  try{
   await prepareRestart();
   await verifyFile(updater.pending,updater.asset);
   const nonce=randomBytes(16).toString('hex'),status=join(root,`status-${nonce}.json`),job=join(root,`job-${nonce}.json`);
   await writeFile(join(root,'last-job.json'),JSON.stringify({status}),{mode:0o600});
   if(detected.mode==='win-portable'){
    const helper=join(root,`helper-${nonce}.ps1`);
    await copyFile(join(__dirname,'portable-update.ps1'),helper);
    const value={target,candidate:updater.pending,sha256:updater.asset.sha256,size:updater.asset.size,parentPid:process.pid,status,backup:join(dirname(target),`.drumaio-previous-${nonce}.exe`),nonce,version:updater.asset.version};
    await writeFile(job,JSON.stringify(value),{mode:0o600});
    // The fixed helper is copied out of NSIS's disposable extraction directory.
    waitingHelper=await launchPortableHelper({root,helper,jobPath:job,job:value});
   }else if(detected.mode==='win-nsis'){
    const helper=join(root,`helper-${nonce}.ps1`);
    await copyFile(join(__dirname,'nsis-update.ps1'),helper);
    const value={target,installDir:detected.installDir,candidate:updater.pending,sha256:updater.asset.sha256,size:updater.asset.size,parentPid:process.pid,status,nonce,version:updater.asset.version};
    await writeFile(job,JSON.stringify(value),{mode:0o600});
    waitingHelper=await launchPortableHelper({root,helper,jobPath:job,job:value});
   }else if(detected.mode==='mac-zip'){
    const helper=join(root,`helper-${nonce}.sh`);
    await copyFile(join(__dirname,'mac-update.sh'),helper);
    await chmod(helper,0o700);
    const value={target,candidate:updater.pending,sha256:updater.asset.sha256,size:updater.asset.size,parentPid:process.pid,status,backup:join(dirname(target),`.drumaio-previous-${nonce}.app`),nonce,version:updater.asset.version};
    await writeFile(job,JSON.stringify(value),{mode:0o600});
    waitingHelper=await launchMacHelper({root,helper,job:value});
   }else{
    throw Error('Unsupported automatic install mode');
   }
   // Verification and helper startup can take time. Recheck after the helper is waiting.
   await prepareRestart();
   app.quit();return true;
  }catch(error){waitingHelper?.kill();installing=false;throw error;}
 });
 async function handoff(status){
  const path=process.env.DRUMAIO_UPDATE_HANDOFF,nonce=process.env.DRUMAIO_UPDATE_NONCE;
  if(path&&/^[a-f0-9]{32}$/.test(nonce||'')&&resolve(path)===resolve(root,`status-${nonce}.json`))await writeFile(path,JSON.stringify({status,nonce,version:app.getVersion()}),{mode:0o600});
 }
 async function ready(){
  for(let i=0;i<100;i++){if(await window().webContents.executeJavaScript('!!document.querySelector("#desktopUpdates")'))break;if(i===99){await handoff('failed');return;}await new Promise(r=>setTimeout(r,100));}
  await handoff('ready');
  try{await load();try{const last=JSON.parse(await readFile(join(root,'last-job.json'),'utf8'));if(dirname(resolve(last.status))===resolve(root)){const s=JSON.parse((await readFile(last.status,'utf8')).replace(/^\uFEFF/,''));if(s.status==='error')updater.publish({status:'error',error:s.message});}}catch{}if(settings.autoCheck)void updater.check(token(),settings.autoDownload);}
  catch(error){updater.publish({status:'error',error:error.message});}
  const timer=setInterval(()=>{if(settings.autoCheck)void updater.check(token(),settings.autoDownload);},6*60*60*1000);timer.unref();
 }
 return {ready,failed:()=>handoff('failed'),updater};
}
module.exports={createUpdateManager,detectInstallTarget};
