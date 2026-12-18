import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
const data=await mkdtemp(join(tmpdir(),'drumaio-package-smoke-'));
const exe=resolve(process.platform==='win32'?'dist/win-unpacked/Drumaio Studio.exe':process.platform==='darwin'?`dist/${process.arch==='arm64'?'mac-arm64':'mac'}/Drumaio Studio.app/Contents/MacOS/Drumaio Studio`:'dist/linux-unpacked/drumaio-studio');
const code=await new Promise((resolve,reject)=>{
  const child=spawn(exe,[],{windowsHide:true,env:{...process.env,DRUMAIO_DATA_DIR:data,DRUMAIO_SMOKE_EXIT:'1'},stdio:'inherit'});
  const timer=setTimeout(()=>{child.kill();reject(Error('Packaged startup timed out after 10 minutes'));},600000);
  child.on('error',error=>{clearTimeout(timer);reject(error);});child.on('exit',code=>{clearTimeout(timer);resolve(code);});
});
if(code!==0){let error='';try{error=await readFile(join(data,'smoke-failed.txt'),'utf8');}catch{}throw Error(`Packaged app failed (${code}): ${error}`);}
const result=JSON.parse(await readFile(join(data,'smoke-passed.json'),'utf8'));
if(!result.packaged)throw Error('Did not test a packaged app');
console.log('Installed app prepared dependencies and rendered its workbench:',result);
