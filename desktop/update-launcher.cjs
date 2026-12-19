'use strict';
const {spawn}=require('node:child_process');
const {open,readFile,copyFile,chmod}=require('node:fs/promises');
const {join}=require('node:path');

async function waitForHelperWaiting({statusPath,nonce,timeout,onExited}){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){
  try{
   const status=JSON.parse((await readFile(statusPath,'utf8')).replace(/^\uFEFF/,''));
   if(status.nonce===nonce){
    if(status.status==='waiting'&&Number.isSafeInteger(status.helperPid)&&status.helperPid>0){
     return {pid:status.helperPid,kill:()=>{try{process.kill(status.helperPid);}catch{}}};
    }
    if(status.status==='error')throw Error(status.message);
   }
  }catch(error){
   if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;
  }
  const exited=onExited();
  if(exited.done&&exited.code!==0)throw Error(`Update helper exited before readiness (${exited.code})`);
  await new Promise(r=>setTimeout(r,100));
 }
 throw Error('Update helper readiness timed out');
}

async function launchPortableHelper({root,helper,jobPath,job,timeout=15000}){
 const bootstrap=join(root,`start-${job.nonce}.ps1`);await copyFile(join(__dirname,'start-update.ps1'),bootstrap);
 const diagnostic=join(root,`launch-${job.nonce}.log`);const log=await open(diagnostic,'a',0o600);let child,exited=false,code;
 try{
  child=spawn(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',bootstrap,'-Helper',helper,'-Job',jobPath],{cwd:root,windowsHide:true,detached:false,stdio:['ignore',log.fd,log.fd]});
  await new Promise((ready,reject)=>{child.once('spawn',ready);child.once('error',reject);});
  child.once('exit',value=>{exited=true;code=value;});
  return await waitForHelperWaiting({statusPath:job.status,nonce:job.nonce,timeout,onExited:()=>({done:exited,code})});
 }catch(error){child?.kill();const details=await readFile(diagnostic,'utf8').catch(()=>'');throw Error(`${error.message}${details?'\n'+details.slice(-2000):''}`);}
 finally{await log.close();}
}

async function launchMacHelper({root,helper,job,timeout=15000}){
 if(!job||typeof job!=='object'||typeof job.status!=='string'||typeof job.nonce!=='string'){
  throw Error('Invalid macOS update job payload');
 }
 await chmod(helper,0o700);
 const diagnostic=join(root,`launch-${job.nonce}.log`);const log=await open(diagnostic,'a',0o600);let child,exited=false,code;
 try{
  const args=[
   helper,
   '--target',job.target,
   '--candidate',job.candidate,
   '--backup',job.backup,
   '--status',job.status,
   '--nonce',job.nonce,
   '--version',job.version,
   '--size',String(job.size),
   '--sha256',job.sha256,
   '--parent-pid',String(job.parentPid||0),
  ];
  child=spawn('/bin/sh',args,{cwd:root,detached:true,stdio:['ignore',log.fd,log.fd]});
  await new Promise((ready,reject)=>{child.once('spawn',ready);child.once('error',reject);});
  child.unref();
  child.once('exit',value=>{exited=true;code=value;});
  return await waitForHelperWaiting({statusPath:job.status,nonce:job.nonce,timeout,onExited:()=>({done:exited,code})});
 }catch(error){child?.kill();const details=await readFile(diagnostic,'utf8').catch(()=>'');throw Error(`${error.message}${details?'\n'+details.slice(-2000):''}`);}
 finally{await log.close();}
}

module.exports={launchPortableHelper,launchMacHelper};
