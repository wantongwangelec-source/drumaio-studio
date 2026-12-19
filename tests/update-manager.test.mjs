import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';import {tmpdir} from 'node:os';
const {createUpdateManager,detectInstallTarget}=createRequire(import.meta.url)('../desktop/update-manager.cjs');
test('trusted IPC persists encrypted token without returning it; save failure blocks install',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'drumaio-settings-'));const calls=new Map(),event={trusted:true};
 const ipcMain={handle:(k,v)=>calls.set(k,v)};
 const safeStorage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'test',encryptString:s=>Buffer.from('encrypted:'+s),decryptString:b=>b.toString().slice(10)};
 const app={isPackaged:false,getVersion:()=> '0.2.0'};
 try{
 createUpdateManager({app,ipcMain,safeStorage,shell:{openExternal:async()=>{}},window:()=>({isDestroyed:()=>false,webContents:{send(){}}}),trusted:e=>e.trusted,dataRoot:dir});
 await assert.rejects(calls.get('update-state-read')({}));
 let s=await calls.get('update-settings-write')(event,{autoCheck:false,autoDownload:true,token:'private-readonly'});
 assert.equal(s.hasToken,true);assert.equal(s.token,undefined);
 const file=JSON.parse(await readFile(join(dir,'update-settings.json'),'utf8'));assert.equal(file.token,undefined);assert.ok(file.encryptedToken);
 s=await calls.get('update-settings-write')(event,{autoCheck:false,autoDownload:false,token:''});assert.equal(s.hasToken,true);
 safeStorage.isEncryptionAvailable=()=>false;
 await assert.rejects(calls.get('update-settings-write')(event,{autoCheck:true,autoDownload:true,token:'new'}));
 await assert.rejects(calls.get('update-settings-write')(event,{autoCheck:true,autoDownload:true,token:'bad\nheader'}));
 await assert.rejects(calls.get('update-install')(event));
 s=await calls.get('update-settings-write')(event,{autoCheck:false,autoDownload:false,token:'',clearToken:true});assert.equal(s.hasToken,false);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('startup respects disabled automatic checks; manual check opens only official releases',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'drumaio-startup-'));const calls=new Map();let opened;
 const originalFetch=globalThis.fetch;
 try{
 globalThis.fetch=async()=>new Response(JSON.stringify({tag_name:'v0.3.0',draft:false,prerelease:false}));
 const manager=createUpdateManager({app:{isPackaged:false,getVersion:()=> '0.2.0'},ipcMain:{handle:(k,v)=>calls.set(k,v)},safeStorage:{},shell:{openExternal:async url=>opened=url},window:()=>({isDestroyed:()=>false,webContents:{send(){},executeJavaScript:async()=>true}}),trusted:()=>true,dataRoot:dir});
 await calls.get('update-settings-write')({}, {autoCheck:false,autoDownload:false,token:''});
 await manager.ready();assert.equal(manager.updater.state.status,'idle');
 const state=await calls.get('update-check')({});assert.equal(state.status,'available');assert.equal(state.availableVersion,'0.3.0');
 await calls.get('update-release-open')({});assert.equal(opened,'https://github.com/wantongwangelec-source/drumaio-studio/releases/latest');
 await calls.get('update-download')({});await manager.failed();
 await assert.rejects(calls.get('update-settings-write')({},{}));
 }finally{globalThis.fetch=originalFetch;await rm(dir,{recursive:true,force:true});}
});

test('portable restart refuses when the editor cannot save', {skip:process.platform!=='win32'}, async()=>{
 const dir=await mkdtemp(join(tmpdir(),'drumaio-save-'));const calls=new Map();const previous=process.env.PORTABLE_EXECUTABLE_FILE;
 try{
 process.env.PORTABLE_EXECUTABLE_FILE=join(dir,'portable.exe');
 const manager=createUpdateManager({app:{isPackaged:true,getVersion:()=> '0.2.0'},ipcMain:{handle:(k,v)=>calls.set(k,v)},safeStorage:{},shell:{},window:()=>({isDestroyed:()=>false,webContents:{send(){},executeJavaScript:async()=>false}}),trusted:()=>true,dataRoot:dir});
 manager.updater.state.status='ready';
 await assert.rejects(calls.get('update-install')({}),/Save failed/);
 await assert.rejects(calls.get('update-install')({}),/Save failed/); // retry remains possible
 }finally{if(previous===undefined)delete process.env.PORTABLE_EXECUTABLE_FILE;else process.env.PORTABLE_EXECUTABLE_FILE=previous;await rm(dir,{recursive:true,force:true});}
});

test('portable restart stops the waiting helper when the editor becomes busy during preparation', {skip:process.platform!=='win32'}, async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),'drumaio-restart-race-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const require=createRequire(import.meta.url);
 const launcher=require('../desktop/update-launcher.cjs');
 const managerPath=require.resolve('../desktop/update-manager.cjs');
 const cached=require.cache[managerPath];
 let killed=false,quit=false,checks=0;
 t.mock.method(launcher,'launchPortableHelper',async()=>({kill:()=>{killed=true;}}));
 const previous=process.env.PORTABLE_EXECUTABLE_FILE;
 process.env.PORTABLE_EXECUTABLE_FILE=join(dir,'portable.exe');
 try {
  delete require.cache[managerPath];
  const calls=new Map();
  const manager=require(managerPath).createUpdateManager({
   app:{isPackaged:true,getVersion:()=> '0.2.0',quit:()=>{quit=true;}},
   ipcMain:{handle:(k,v)=>calls.set(k,v)},safeStorage:{},shell:{},
   window:()=>({isDestroyed:()=>false,webContents:{send(){},executeJavaScript:async()=>++checks===1}}),
   trusted:()=>true,dataRoot:dir,
  });
  const bytes=Buffer.from('MZ candidate');
  const root=join(dir,'updates');
  await mkdir(root);
  manager.updater.pending=join(root,'candidate.exe');
  await writeFile(manager.updater.pending,bytes);
  manager.updater.asset={sha256:createHash('sha256').update(bytes).digest('hex'),size:bytes.length,version:'0.3.0'};
  manager.updater.state.status='ready';
  await assert.rejects(calls.get('update-install')({}),/Save failed/);
  assert.equal(checks,2);
  assert.equal(killed,true);
  assert.equal(quit,false);
 } finally {
  if(previous===undefined)delete process.env.PORTABLE_EXECUTABLE_FILE;else process.env.PORTABLE_EXECUTABLE_FILE=previous;
  if(cached)require.cache[managerPath]=cached;else delete require.cache[managerPath];
 }
});

test('detectInstallTarget identifies portable, NSIS, mac Applications bundle, translocated mac, and Linux',async()=>{
 assert.deepEqual(detectInstallTarget({platform:'win32',arch:'x64',isPackaged:false,execPath:'C:\\app\\electron.exe',env:{}}),{mode:'manual',canInstall:false,target:null,installDir:null,manualReason:null});
 assert.deepEqual(detectInstallTarget({platform:'linux',arch:'x64',isPackaged:true,execPath:'/opt/drumaio/drumaio-studio',env:{}}),{mode:'manual',canInstall:false,target:null,installDir:null,manualReason:null});

 const winPortable=detectInstallTarget({platform:'win32',arch:'x64',isPackaged:true,execPath:'C:\\Temp\\runner.exe',env:{PORTABLE_EXECUTABLE_FILE:'C:\\Users\\demo\\Drumaio.exe'}});
 assert.equal(winPortable.mode,'win-portable');assert.equal(winPortable.canInstall,true);assert.ok(winPortable.target.endsWith('Drumaio.exe'));

 const winNsis=detectInstallTarget({platform:'win32',arch:'x64',isPackaged:true,execPath:'C:\\Program Files\\Drumaio Studio\\Drumaio Studio.exe',env:{}});
 assert.equal(winNsis.mode,'win-nsis');assert.equal(winNsis.canInstall,true);assert.ok(winNsis.installDir.endsWith('Drumaio Studio'));

 const macApp=detectInstallTarget({platform:'darwin',arch:'arm64',isPackaged:true,execPath:'/Applications/Drumaio Studio.app/Contents/MacOS/Drumaio Studio',env:{}});
 assert.equal(macApp.mode,'mac-zip');assert.equal(macApp.canInstall,true);assert.equal(macApp.target,'/Applications/Drumaio Studio.app');assert.equal(macApp.manualReason,null);

 const macDmg=detectInstallTarget({platform:'darwin',arch:'arm64',isPackaged:true,execPath:'/Volumes/Drumaio Studio/Drumaio Studio.app/Contents/MacOS/Drumaio Studio',env:{}});
 assert.equal(macDmg.mode,'manual');assert.equal(macDmg.canInstall,false);assert.equal(macDmg.manualReason,'move-to-applications');

 const macTranslocated=detectInstallTarget({platform:'darwin',arch:'arm64',isPackaged:true,execPath:'/private/var/folders/xx/yy/T/AppTranslocation/123/d/Drumaio Studio.app/Contents/MacOS/Drumaio Studio',env:{}});
 assert.equal(macTranslocated.mode,'manual');assert.equal(macTranslocated.canInstall,false);assert.equal(macTranslocated.manualReason,'move-to-applications');

 const dir=await mkdtemp(join(tmpdir(),'drumaio-state-fields-'));const calls=new Map();
 try{
  createUpdateManager({app:{isPackaged:false,getVersion:()=> '0.3.0',getPath:()=>''},ipcMain:{handle:(k,v)=>calls.set(k,v)},safeStorage:{},shell:{},window:()=>({isDestroyed:()=>false,webContents:{send(){}}}),trusted:()=>true,dataRoot:dir});
  const state=await calls.get('update-state-read')({});
  assert.equal(state.installMode,'manual');assert.ok(state.repo);assert.equal(state.manualReason,null);
  assert.equal(state.mirror,'auto');
  const cnState=await calls.get('update-settings-write')({},{autoCheck:true,autoDownload:true,token:'',mirror:'cn'});
  assert.equal(cnState.mirror,'cn');
  const persisted=JSON.parse(await readFile(join(dir,'update-settings.json'),'utf8'));
  assert.equal(persisted.mirror,'cn');
  await assert.rejects(calls.get('update-settings-write')({},{autoCheck:true,autoDownload:true,token:'',mirror:'mars'}));
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('macOS update-install passes the structured job object to launchMacHelper and quits once ready', {skip:process.platform!=='darwin'}, async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),'drumaio-mac-install-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const require=createRequire(import.meta.url);
 const launcher=require('../desktop/update-launcher.cjs');
 const managerPath=require.resolve('../desktop/update-manager.cjs');
 const cached=require.cache[managerPath];
 let capturedArgs=null,quitCalled=false;
 t.mock.method(launcher,'launchMacHelper',async(args)=>{
  capturedArgs=args;
  return {pid:12345,kill:()=>{}};
 });
 try{
  delete require.cache[managerPath];
  const calls=new Map();
  const appDir=join(dir,'Drumaio Studio.app');
  const execPath=join(appDir,'Contents','MacOS','Drumaio Studio');
  const manager=require(managerPath).createUpdateManager({
   app:{isPackaged:true,getVersion:()=> '0.4.1',getPath:()=>execPath,quit:()=>{quitCalled=true;}},
   ipcMain:{handle:(k,v)=>calls.set(k,v)},
   safeStorage:{},
   shell:{},
   window:()=>({isDestroyed:()=>false,webContents:{send(){},executeJavaScript:async()=>true}}),
   trusted:()=>true,
   dataRoot:dir,
  });
  const bytes=Buffer.from([0x50,0x4b,0x03,0x04,0x14,0x00,0x00,0x00]); // valid PK zip header
  const root=join(dir,'updates');
  await mkdir(root,{recursive:true});
  manager.updater.pending=join(root,'mac-0.4.2.zip');
  await writeFile(manager.updater.pending,bytes);
  manager.updater.asset={
   installMode:'mac-zip',
   sha256:createHash('sha256').update(bytes).digest('hex'),
   size:bytes.length,
   version:'0.4.2',
  };
  manager.updater.state.status='ready';

  const ok=await calls.get('update-install')({});
  assert.equal(ok,true);
  assert.equal(quitCalled,true);
  assert.ok(capturedArgs,'launchMacHelper must be called');
  assert.equal(typeof capturedArgs.job,'object','launchMacHelper must receive structured job object, not path string');
  assert.equal(capturedArgs.job.target,appDir);
  assert.equal(capturedArgs.job.candidate,manager.updater.pending);
  assert.equal(capturedArgs.job.version,'0.4.2');
  assert.equal(capturedArgs.job.size,bytes.length);
  assert.equal(typeof capturedArgs.job.status,'string');
  assert.match(capturedArgs.job.nonce,/^[a-f0-9]{32}$/);
 }finally{
  if(cached)require.cache[managerPath]=cached;else delete require.cache[managerPath];
 }
});
