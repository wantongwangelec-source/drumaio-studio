import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,copyFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';
const {launchPortableHelper}=createRequire(import.meta.url)('../desktop/update-launcher.cjs');
test('portable helper confirms readiness outside disposable extraction cwd before quitting', {skip:process.platform!=='win32'},async()=>{
 const root=await mkdtemp(join(tmpdir(),"Drumaio launcher 验证 '-")),original=process.cwd();let child;
 try{
 const transient=join(root,'disposable');await mkdir(transient);const helper=join(root,'helper.ps1'),jobPath=join(root,'job.json');await copyFile(resolve('desktop/portable-update.ps1'),helper);
 const bytes=Buffer.from('MZ candidate');const job={target:join(root,'target.exe'),candidate:join(root,'candidate.exe'),backup:join(root,'backup.exe'),status:join(root,'status.json'),nonce:'testnonce',version:'0.2.2',parentPid:process.pid,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};await writeFile(job.target,'MZ original');await writeFile(job.candidate,bytes);await writeFile(jobPath,JSON.stringify(job));
 process.chdir(transient);child=await launchPortableHelper({root,helper,jobPath,job});process.chdir(original);await rm(transient,{recursive:true});
 assert.equal(JSON.parse((await readFile(job.status,'utf8')).replace(/^\uFEFF/,'')).status,'waiting');assert.equal(await readFile(job.target,'utf8'),'MZ original');
 child.kill();await new Promise(r=>setTimeout(r,100));child=null;
 await rm(job.status);await writeFile(jobPath,JSON.stringify({...job,sha256:'0'.repeat(64)}));await assert.rejects(launchPortableHelper({root,helper,jobPath,job}),/verification|helper|Update/i);
 }finally{process.chdir(original);child?.kill();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('helper without readiness times out and leaves the current executable intact',{skip:process.platform!=='win32'},async()=>{
 const root=await mkdtemp(join(tmpdir(),'drumaio-helper-timeout-'));
 try{
  const helper=join(root,'helper.ps1'),jobPath=join(root,'job.json');await writeFile(helper,'param([string]$Job)\nexit 0\n');const job={nonce:'timeoutcase',status:join(root,'status.json')};await writeFile(jobPath,JSON.stringify(job));await writeFile(join(root,'current.exe'),'MZ original');
  await assert.rejects(launchPortableHelper({root,helper,jobPath,job,timeout:3000}),/readiness timed out/);assert.equal(await readFile(join(root,'current.exe'),'utf8'),'MZ original');
 }finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('nsis helper validates candidate digest before signalling waiting status',{skip:process.platform!=='win32'},async()=>{
 const root=await mkdtemp(join(tmpdir(),'drumaio-nsis-helper-'));let child;
 try{
  const installDir=join(root,'install');await mkdir(installDir);
  const helper=join(root,'nsis-helper.ps1'),jobPath=join(root,'job.json');await copyFile(resolve('desktop/nsis-update.ps1'),helper);
  const bytes=Buffer.from('MZ nsis installer test');const job={target:join(installDir,'Drumaio Studio.exe'),installDir,candidate:join(root,'installer.exe'),status:join(root,'status.json'),nonce:'nsistestnonce',version:'0.3.1',parentPid:process.pid,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  await writeFile(job.target,'MZ installed');await writeFile(job.candidate,bytes);await writeFile(jobPath,JSON.stringify(job));
  child=await launchPortableHelper({root,helper,jobPath,job});
  assert.equal(JSON.parse((await readFile(job.status,'utf8')).replace(/^\uFEFF/,'')).status,'waiting');
  child.kill();await new Promise(r=>setTimeout(r,100));child=null;
  await rm(job.status);await writeFile(jobPath,JSON.stringify({...job,sha256:'f'.repeat(64)}));
  await assert.rejects(launchPortableHelper({root,helper,jobPath,job}),/verification|helper|Update/i);
 }finally{child?.kill();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('nsis helper passes --updated and skips recreating deleted desktop shortcut while keeping /D= last', async () => {
 const script = await readFile(resolve('desktop/nsis-update.ps1'), 'utf8');
 assert.match(script, /GetFolderPath\('Desktop'\)/);
 assert.match(script, /CommonDesktopDirectory/);
 assert.match(script, /\$installerArgs\s*=\s*@\(\s*'\/S'\s*,\s*'--updated'\s*\)/);
 assert.match(script, /--no-desktop-shortcut/);
 const noDeskIdx = script.indexOf("'--no-desktop-shortcut'");
 const dirArgIdx = script.indexOf('$installerArgs += $dirArg');
 assert.ok(noDeskIdx > 0 && dirArgIdx > noDeskIdx, '/D= must remain the final installer argument');
});
