import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,generateKeyPairSync} from 'node:crypto';
const require=createRequire(import.meta.url);
const {
 selectRelease,
 selectManifestRelease,
 verifyManifestSignature,
 resolveMirrorRegion,
 githubRequest,
 downloadUpdate,
 verifyFile,
 Updater,
 REPO,
 DEFAULT_REPO,
}=require('../desktop/updater.cjs');
const bytes=Buffer.from('MZ fake executable for unit test');
const hash=createHash('sha256').update(bytes).digest('hex');
const zipBytes=Buffer.from('PK\x03\x04 fake mac zip update payload');
const zipHash=createHash('sha256').update(zipBytes).digest('hex');
const release=(v='0.2.0')=>({tag_name:'v'+v,draft:false,prerelease:false,html_url:`https://github.com/${REPO}/releases/tag/v`+v,assets:[
 {id:7,name:`Drumaio.Studio-${v}-win-x64-portable.exe`,state:'uploaded',size:bytes.length,digest:'sha256:'+hash,url:`https://api.github.com/repos/${REPO}/releases/assets/7`},
 {id:8,name:`Drumaio.Studio-${v}-win-x64.exe`,state:'uploaded',size:bytes.length,digest:'sha256:'+hash,url:`https://api.github.com/repos/${REPO}/releases/assets/8`},
 {id:9,name:`Drumaio.Studio-${v}-mac-arm64.zip`,state:'uploaded',size:zipBytes.length,digest:'sha256:'+zipHash,url:`https://api.github.com/repos/${REPO}/releases/assets/9`},
 {id:10,name:`Drumaio.Studio-${v}-mac-x64.zip`,state:'uploaded',size:zipBytes.length,digest:'sha256:'+zipHash,url:`https://api.github.com/repos/${REPO}/releases/assets/10`},
]});
test('strict stable version and exact portable architecture asset',()=>{
 assert.equal(selectRelease(release(),'0.1.1','x64').version,'0.2.0');
 for(const v of ['0.2.0','0.3.0'])assert.equal(selectRelease(release(),v,'x64'),null);
 for(const change of [{tag_name:'v0.2.0-beta'},{draft:true},{prerelease:true}])assert.equal(selectRelease({...release(),...change},'0.1.1','x64'),null);
 assert.throws(()=>selectRelease(release(),'0.1.1','arm64'));
 for(const change of [{digest:null},{size:0},{size:2e9},{url:'https://evil.test/7'},{name:'other.exe'}])assert.throws(()=>selectRelease({...release(),assets:[{...release().assets[0],...change}]},'0.1.1','x64'));
});
test('private authorization stays at api.github.com during asset redirect',async()=>{
 const calls=[];
 const fetcher=async(url,options)=>{calls.push([String(url),options]);return calls.length===1?new Response(null,{status:302,headers:{Location:'https://release-assets.githubusercontent.com/download'}}):new Response(bytes);};
 await githubRequest(release().assets[0].url,'secret-token',fetcher,true);
 assert.equal(calls[0][1].headers.Authorization,'Bearer secret-token');
 assert.equal(calls[1][1].headers.Authorization,undefined);
 await assert.rejects(githubRequest(release().assets[0].url,'secret',async()=>new Response(null,{status:302,headers:{Location:'https://evil.test/leak'}}),true));
});
test('stream verifies size, digest, executable header; failed download keeps old program',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'drumaio-update-'));
 try{
 const asset=selectRelease(release(),'0.1.1','x64');
 const path=await downloadUpdate(asset,dir,'',async()=>new Response(bytes));
 assert.deepEqual(await readFile(path),bytes);await verifyFile(path,asset);
 await writeFile(path,'corrupt');await assert.rejects(verifyFile(path,asset));
 for(const candidate of [bytes.subarray(0,5),Buffer.from('XX'+bytes.subarray(2).toString()),Buffer.concat([bytes,bytes])]){
  await assert.rejects(downloadUpdate(asset,dir,'',async()=>new Response(candidate)));
 }
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('check/download is retryable and reports ready; errors never expose credentials',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'drumaio-check-'));let fail=true;
 try{
 const updater=new Updater({root:dir,version:'0.1.1',arch:'x64',canInstall:true,fetcher:async(url)=>{if(fail)return new Response('',{status:401});return new Response(String(url).endsWith('/latest')?JSON.stringify(release()):bytes);}});
 await updater.check('supersecret',true);assert.equal(updater.state.status,'error');assert.ok(!JSON.stringify(updater.state).includes('supersecret'));
 fail=false;await updater.check('supersecret',true);assert.equal(updater.state.status,'ready');assert.equal(updater.state.availableVersion,'0.2.0');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('selects win-nsis and mac-zip assets, enforces magic bytes, and supports public repos without token',async()=>{
 assert.match(DEFAULT_REPO,/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
 assert.equal(REPO,DEFAULT_REPO);

 const nsisAsset=selectRelease(release(),'0.1.1','x64','win-nsis');
 assert.equal(nsisAsset.installMode,'win-nsis');
 assert.equal(nsisAsset.url,`https://api.github.com/repos/${REPO}/releases/assets/8`);

 const macArmAsset=selectRelease(release(),'0.1.1','arm64','mac-zip');
 assert.equal(macArmAsset.installMode,'mac-zip');
 assert.equal(macArmAsset.url,`https://api.github.com/repos/${REPO}/releases/assets/9`);

 const macX64Asset=selectRelease(release(),'0.1.1','x64','mac-zip');
 assert.equal(macX64Asset.url,`https://api.github.com/repos/${REPO}/releases/assets/10`);

 const dir=await mkdtemp(join(tmpdir(),'drumaio-multi-update-'));
 try{
  const nsisPath=await downloadUpdate(nsisAsset,dir,'',async()=>new Response(bytes));
  assert.match(nsisPath,/installer-0\.2\.0-.*\.exe$/);
  await verifyFile(nsisPath,nsisAsset);

  const macPath=await downloadUpdate(macArmAsset,dir,'',async()=>new Response(zipBytes));
  assert.match(macPath,/mac-0\.2\.0-.*\.zip$/);
  await verifyFile(macPath,macArmAsset);

  await assert.rejects(verifyFile(nsisPath,{...macArmAsset,size:bytes.length,sha256:hash}),/zip archive/i);
  await assert.rejects(verifyFile(macPath,{...nsisAsset,size:zipBytes.length,sha256:zipHash}),/executable/i);

  let sentHeaders;
  const pubUpdater=new Updater({
   root:dir,version:'0.1.1',arch:'arm64',installMode:'mac-zip',canInstall:true,
   fetcher:async(url,options)=>{
    if(String(url).endsWith('/latest')){sentHeaders=options.headers;return new Response(JSON.stringify(release()));}
    return new Response(zipBytes);
   },
  });
  await pubUpdater.check('',true);
  assert.equal(sentHeaders.Authorization,undefined);
  assert.equal(pubUpdater.state.status,'ready');
  assert.equal(pubUpdater.state.installMode,'mac-zip');
  assert.equal(pubUpdater.state.repo,REPO);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('selectManifestRelease enforces host allowlist, optional Ed25519 signature, and mirror ordering',()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const publicPem=publicKey.export({type:'spki',format:'pem'}).toString();
 const manifest={
  schema:'drumaio-release-manifest-v1',
  version:'0.5.0',
  tag:'v0.5.0',
  repo:REPO,
  releaseUrl:`https://github.com/${REPO}/releases/tag/v0.5.0`,
  downloadPageUrl:'https://wantongwang-elec.com/drummer/download/studio/',
  assets:{
   'mac-arm64-zip':{
    name:'Drumaio.Studio-0.5.0-mac-arm64.zip',
    size:zipBytes.length,
    sha256:zipHash,
    urls:[
     {region:'cn',url:'https://dl-cn.wantongwang-elec.com/releases/v0.5.0/Drumaio.Studio-0.5.0-mac-arm64.zip'},
     {region:'global',url:`https://github.com/${REPO}/releases/download/v0.5.0/Drumaio.Studio-0.5.0-mac-arm64.zip`},
    ],
   },
  },
 };

 // Sign using Node crypto matching canonical payload
 const {sign}=require('node:crypto');
 const canonical=(v)=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
 const signedManifest={...manifest,signature:sign(null,Buffer.from(canonical(manifest),'utf8'),privateKey).toString('base64')};

 assert.equal(verifyManifestSignature(signedManifest,publicPem),true);
 assert.equal(verifyManifestSignature({...signedManifest,version:'0.5.1'},publicPem),false);

 // CN region puts Aliyun CDN URL first; global puts GitHub first
 const cnAsset=selectManifestRelease(signedManifest,'0.4.0','arm64','mac-zip',{repo:REPO,region:'cn',publicKeyPem:publicPem});
 assert.equal(cnAsset.version,'0.5.0');
 assert.equal(cnAsset.urls[0],'https://dl-cn.wantongwang-elec.com/releases/v0.5.0/Drumaio.Studio-0.5.0-mac-arm64.zip');
 assert.equal(cnAsset.urls[1],`https://github.com/${REPO}/releases/download/v0.5.0/Drumaio.Studio-0.5.0-mac-arm64.zip`);

 const globalAsset=selectManifestRelease(signedManifest,'0.4.0','arm64','mac-zip',{repo:REPO,region:'global',publicKeyPem:publicPem});
 assert.equal(globalAsset.urls[0],`https://github.com/${REPO}/releases/download/v0.5.0/Drumaio.Studio-0.5.0-mac-arm64.zip`);

 // Missing or tampered signature is rejected when publicKeyPem is configured
 assert.throws(()=>selectManifestRelease(manifest,'0.4.0','arm64','mac-zip',{repo:REPO,region:'cn',publicKeyPem:publicPem}),/signature/i);

 // Untrusted host URLs are stripped; if none trusted remain, throws
 const evilManifest={
  ...manifest,
  assets:{
   'mac-arm64-zip':{
    ...manifest.assets['mac-arm64-zip'],
    urls:[{region:'cn',url:'https://evil.example/fake.zip'}],
   },
  },
 };
 assert.throws(()=>selectManifestRelease(evilManifest,'0.4.0','arm64','mac-zip',{repo:REPO,region:'cn',publicKeyPem:''}),/Untrusted|No trusted/i);
});

test('Updater checks regional manifest mirrors and transparently falls back on mirror failure',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'drumaio-mirror-update-'));
 try{
  assert.equal(resolveMirrorRegion('cn'),'cn');
  assert.equal(resolveMirrorRegion('global'),'global');
  assert.equal(resolveMirrorRegion('auto',{timeZone:'Asia/Shanghai',locale:'zh-CN'}),'cn');
  assert.equal(resolveMirrorRegion('auto',{timeZone:'America/Los_Angeles',locale:'en-US'}),'global');

  const manifest={
   schema:'drumaio-release-manifest-v1',
   version:'0.6.0',
   tag:'v0.6.0',
   repo:REPO,
   releaseUrl:`https://github.com/${REPO}/releases/tag/v0.6.0`,
   assets:{
    'mac-arm64-zip':{
     name:'Drumaio.Studio-0.6.0-mac-arm64.zip',
     size:zipBytes.length,
     sha256:zipHash,
     urls:[
      {region:'cn',url:'https://dl-cn.wantongwang-elec.com/releases/v0.6.0/Drumaio.Studio-0.6.0-mac-arm64.zip'},
      {region:'global',url:`https://github.com/${REPO}/releases/download/v0.6.0/Drumaio.Studio-0.6.0-mac-arm64.zip`},
     ],
    },
   },
  };

  const fetchedUrls=[];
  const updater=new Updater({
   root:dir,
   version:'0.5.0',
   arch:'arm64',
   installMode:'mac-zip',
   canInstall:true,
   mirror:'cn',
   manifestPublicKeyPem:'',
   manifestUrls:[
    'https://dl-cn.wantongwang-elec.com/releases/latest.json',
    'https://wantongwang-elec.com/drummer/download/studio/latest.json',
    `https://github.com/${REPO}/releases/latest/download/latest.json`,
   ],
   fetcher:async(url)=>{
    const href=String(url);
    fetchedUrls.push(href);
    // Simulate primary CN CDN manifest 503 -> falls back to official website manifest
    if(href==='https://dl-cn.wantongwang-elec.com/releases/latest.json')return new Response('unavailable',{status:503});
    if(href==='https://wantongwang-elec.com/drummer/download/studio/latest.json')return new Response(JSON.stringify(manifest));
    // Simulate primary CN binary failing -> automatically falls back to GitHub binary
    if(href.startsWith('https://dl-cn.wantongwang-elec.com/releases/v0.6.0/'))return new Response('corrupt-mirror',{status:502});
    if(href.startsWith(`https://github.com/${REPO}/releases/download/v0.6.0/`))return new Response(zipBytes);
    return new Response('not found',{status:404});
   },
  });

  await updater.check('',true);
  assert.equal(updater.state.status,'ready');
  assert.equal(updater.state.availableVersion,'0.6.0');
  assert.equal(fetchedUrls[0],'https://dl-cn.wantongwang-elec.com/releases/latest.json');
  assert.equal(fetchedUrls[1],'https://wantongwang-elec.com/drummer/download/studio/latest.json');
  assert.equal(fetchedUrls[2],'https://dl-cn.wantongwang-elec.com/releases/v0.6.0/Drumaio.Studio-0.6.0-mac-arm64.zip');
  assert.equal(fetchedUrls[3],`https://github.com/${REPO}/releases/download/v0.6.0/Drumaio.Studio-0.6.0-mac-arm64.zip`);
 }finally{await rm(dir,{recursive:true,force:true});}
});
