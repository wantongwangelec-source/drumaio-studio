import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
const run=(job,noLaunch=true)=>new Promise((resolveRun,reject)=>{const p=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('desktop/portable-update.ps1'),'-Job',job,...(noLaunch?['-NoLaunch']:[])],{windowsHide:true});let text='';p.stdout.on('data',b=>text+=b);p.stderr.on('data',b=>text+=b);p.on('error',reject);p.on('exit',code=>resolveRun({code,text}));});
test('Windows helper replaces atomically; failed verification leaves original intact',{skip:process.platform!=='win32'},async()=>{
 const root=await mkdtemp(join(tmpdir(),"Drumaio 更新 'space'-"));
 try{
 const target=join(root,'portable app.exe'),candidate=join(root,'candidate.exe'),job=join(root,'job.json');
 const old=Buffer.from('MZ previous program'),next=Buffer.from('MZ next program');const digest=createHash('sha256').update(next).digest('hex');
 await writeFile(target,old);await writeFile(candidate,next);
 const value={target,candidate,sha256:digest,size:next.length,parentPid:0,status:join(root,'status.json'),backup:join(root,'previous.exe'),nonce:'testnonce',version:'0.2.0'};
 await writeFile(job,JSON.stringify({...value,sha256:'0'.repeat(64)}));assert.equal((await run(job)).code,1);assert.deepEqual(await readFile(target),old);
 await writeFile(job,JSON.stringify(value));const r=await run(job);assert.equal(r.code,0,r.text+await readFile(value.status,"utf8"));assert.deepEqual(await readFile(target),next);assert.deepEqual(await readFile(value.backup),old);
 assert.equal(JSON.parse((await readFile(value.status,'utf8')).replace(/^\uFEFF/,'')).status,'installed');
 // Exercise the post-replacement rollback with a PE-like but unlaunchable test binary.
 await rm(value.backup);await writeFile(target,old);await writeFile(job,JSON.stringify(value));
 const failed=await run(job,false);assert.equal(failed.code,1);assert.deepEqual(await readFile(target),old);
 }finally{await rm(root,{recursive:true,force:true});}
});
