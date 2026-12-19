'use strict';
const {EventEmitter}=require('node:events');
const {createHash,randomBytes,verify}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {mkdir,open,rename,unlink,stat}=require('node:fs/promises');
const {join}=require('node:path');

const FALLBACK_REPO='wantongwangelec-source/drumaio-studio';
const FALLBACK_RELEASE_PAGE_URL='https://wantongwang-elec.com/drummer/download/studio/';
const DEFAULT_ALLOWED_HOSTS=[
 'dl.wantongwang-elec.com',
 'wantongwang-elec.com',
 'api.github.com',
 'github.com',
 'release-assets.githubusercontent.com',
 'objects.githubusercontent.com',
];
const CN_TIMEZONES=new Set(['Asia/Shanghai','Asia/Chongqing','Asia/Harbin','Asia/Urumqi','PRC']);
const MANIFEST_SCHEMA='drumaio-release-manifest-v1';
const MAX=1024*1024*1024;

function readUpdateConfig(){
 try{
  const pkg=JSON.parse(readFileSync(join(__dirname,'..','package.json'),'utf8'));
  const cfg=pkg?.drumaioUpdate||{};
  const repo=typeof cfg.repo==='string'&&/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cfg.repo.trim())
   ?cfg.repo.trim()
   :FALLBACK_REPO;
  const allowedDownloadHosts=Array.isArray(cfg.allowedDownloadHosts)&&cfg.allowedDownloadHosts.length
   ?[...new Set([...cfg.allowedDownloadHosts.map(h=>String(h||'').trim().toLowerCase()).filter(Boolean),...DEFAULT_ALLOWED_HOSTS])]
   :[...DEFAULT_ALLOWED_HOSTS];
  const manifestUrls=Array.isArray(cfg.manifestUrls)
   ?cfg.manifestUrls.map(u=>String(u||'').trim()).filter(Boolean)
   :[
     'https://dl.wantongwang-elec.com/releases/latest.json',
     'https://wantongwang-elec.com/drummer/download/studio/latest.json',
     `https://github.com/${repo}/releases/latest/download/latest.json`,
    ];
  const manifestPublicKeyPem=typeof cfg.manifestPublicKeyPem==='string'?cfg.manifestPublicKeyPem.trim():'';
  const releasePageUrl=typeof cfg.releasePageUrl==='string'&&/^https:\/\//i.test(cfg.releasePageUrl.trim())
   ?cfg.releasePageUrl.trim()
   :FALLBACK_RELEASE_PAGE_URL;
  return {repo,allowedDownloadHosts,manifestUrls,manifestPublicKeyPem,releasePageUrl};
 }catch{
  return {
   repo:FALLBACK_REPO,
   allowedDownloadHosts:[...DEFAULT_ALLOWED_HOSTS],
   manifestUrls:[
    'https://dl.wantongwang-elec.com/releases/latest.json',
    'https://wantongwang-elec.com/drummer/download/studio/latest.json',
    `https://github.com/${FALLBACK_REPO}/releases/latest/download/latest.json`,
   ],
   manifestPublicKeyPem:'',
   releasePageUrl:FALLBACK_RELEASE_PAGE_URL,
  };
 }
}

const UPDATE_CONFIG=readUpdateConfig();
const DEFAULT_REPO=UPDATE_CONFIG.repo;
const REPO=DEFAULT_REPO;
const RELEASES=UPDATE_CONFIG.releasePageUrl;
function resolveRepo(){return readUpdateConfig().repo;}

const semver=v=>{
 const m=/^(?:v)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(v||'').trim());
 return m&&m.slice(1).map(Number).every(Number.isSafeInteger)?m.slice(1).map(Number):null;
};

function isNewerSemver(candidate,current){
 const next=semver(candidate),old=semver(current);
 if(!next||!old)return false;
 const different=next.findIndex((n,i)=>n!==old[i]);
 return different>=0&&next[different]>old[different];
}

function resolveMirrorRegion(mirror='auto',intlOverride=null){
 if(mirror==='cn')return 'cn';
 if(mirror==='global')return 'global';
 let opts=intlOverride;
 if(!opts){
  try{opts=Intl.DateTimeFormat().resolvedOptions();}
  catch{opts={};}
 }
 const tz=String(opts?.timeZone||'');
 const locale=String(opts?.locale||'');
 if(CN_TIMEZONES.has(tz)||/^zh(?:[-_]hans)?[-_]cn\b/i.test(locale))return 'cn';
 return 'global';
}

function assetNamesForMode(version,arch,installMode){
 if(installMode==='win-nsis')return [`Drumaio.Studio-${version}-win-${arch}.exe`,`Drumaio Studio-${version}-win-${arch}.exe`];
 if(installMode==='mac-zip')return [`Drumaio.Studio-${version}-mac-${arch}.zip`,`Drumaio Studio-${version}-mac-${arch}.zip`];
 return [`Drumaio.Studio-${version}-win-${arch}-portable.exe`,`Drumaio Studio-${version}-win-${arch}-portable.exe`];
}

function manifestAssetKeyForMode(arch,installMode){
 if(installMode==='win-nsis')return `win-${arch}-nsis`;
 if(installMode==='mac-zip')return `mac-${arch}-zip`;
 return `win-${arch}-portable`;
}

function filePrefixForMode(installMode){
 if(installMode==='win-nsis')return 'installer';
 if(installMode==='mac-zip')return 'mac';
 return 'portable';
}

function fileExtForMode(installMode){
 return installMode==='mac-zip'?'zip':'exe';
}

function canonicalJson(value){
 if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
 if(value&&typeof value==='object'){
  return '{'+Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')+'}';
 }
 return JSON.stringify(value);
}

function verifyManifestSignature(manifest,publicKeyPem){
 if(!manifest||typeof manifest!=='object'||typeof manifest.signature!=='string'||!manifest.signature)return false;
 if(typeof publicKeyPem!=='string'||!publicKeyPem.trim())return false;
 try{
  const copy={};
  for(const [k,v] of Object.entries(manifest)){
   if(k==='signature')continue;
   copy[k]=v;
  }
  return verify(null,Buffer.from(canonicalJson(copy),'utf8'),publicKeyPem,Buffer.from(manifest.signature,'base64'));
 }catch{
  return false;
 }
}

function isTrustedUrl(rawUrl,allowedHosts=UPDATE_CONFIG.allowedDownloadHosts){
 try{
  const u=new URL(String(rawUrl||''));
  if(u.protocol!=='https:'||u.username||u.password||u.port)return false;
  return allowedHosts.includes(u.hostname.toLowerCase());
 }catch{
  return false;
 }
}

function isCnMirrorUrl(rawUrl){
 try{
  const host=new URL(rawUrl).hostname.toLowerCase();
  return host==='dl.wantongwang-elec.com'||host==='wantongwang-elec.com';
 }catch{
  return false;
 }
}

function selectRelease(release,current,arch,installMode='win-portable',repo=REPO){
 const next=semver(release.tag_name),old=semver(current);
 if(!next||!old||release.draft||release.prerelease)return null;
 const different=next.findIndex((n,i)=>n!==old[i]);if(different<0||next[different]<old[different])return null;
 const version=next.join('.');
 const api=`https://api.github.com/repos/${repo}`;
 const expectedNames=assetNamesForMode(version,arch,installMode);
 const matches=(release.assets||[]).filter(a=>expectedNames.includes(a.name));
 if(matches.length!==1)throw Error(`Update asset missing for ${installMode} (${arch}) / 缺少对应平台安装包 (${installMode})`);
 const a=matches[0];
 if(a.state!=='uploaded'||!Number.isSafeInteger(a.size)||a.size<2||a.size>MAX||!/^sha256:[a-f0-9]{64}$/.test(a.digest||'')||!Number.isSafeInteger(a.id)||a.url!==`${api}/releases/assets/${a.id}`)throw Error('Invalid update asset / 更新包信息无效');
 return {version,url:a.url,urls:[a.url],size:a.size,sha256:a.digest.slice(7),releaseURL:RELEASES,installMode,repo};
}

function selectManifestRelease(manifest,current,arch,installMode='win-portable',options={}){
 const repo=options.repo||REPO;
 const allowedHosts=options.allowedHosts||UPDATE_CONFIG.allowedDownloadHosts;
 const region=resolveMirrorRegion(options.region||'auto');
 const publicKeyPem=options.publicKeyPem!==undefined?options.publicKeyPem:UPDATE_CONFIG.manifestPublicKeyPem;

 if(!manifest||typeof manifest!=='object'||manifest.schema!==MANIFEST_SCHEMA){
  throw Error('Invalid release manifest / 更新清单格式无效');
 }
 if(publicKeyPem&&!verifyManifestSignature(manifest,publicKeyPem)){
  throw Error('Invalid manifest signature / 更新清单签名校验失败');
 }
 const next=semver(manifest.version||manifest.tag);
 const old=semver(current);
 if(!next||!old)return null;
 const different=next.findIndex((n,i)=>n!==old[i]);
 if(different<0||next[different]<old[different])return null;
 const version=next.join('.');

 const key=manifestAssetKeyForMode(arch,installMode);
 const entry=manifest.assets?.[key];
 if(!entry||typeof entry!=='object'){
  throw Error(`Update asset missing for ${installMode} (${arch}) / 缺少对应平台安装包 (${installMode})`);
 }
 if(!Number.isSafeInteger(entry.size)||entry.size<2||entry.size>MAX||!/^[a-f0-9]{64}$/.test(String(entry.sha256||''))){
  throw Error('Invalid update asset / 更新包信息无效');
 }

 const rawEntries=Array.isArray(entry.urls)?entry.urls:(entry.url?[entry.url]:[]);
 const valid=[];
 for(const item of rawEntries){
  const url=typeof item==='string'?item:item?.url;
  const itemRegion=typeof item==='string'?(isCnMirrorUrl(url)?'cn':'global'):(item?.region||(isCnMirrorUrl(url)?'cn':'global'));
  if(isTrustedUrl(url,allowedHosts)){
   valid.push({url,region:itemRegion});
  }
 }
 if(valid.length===0){
  throw Error('No trusted download URLs in update manifest / 更新清单缺少可信下载地址');
 }

 valid.sort((a,b)=>{
  const aPref=region==='cn'?(a.region==='cn'?0:1):(a.region==='global'?0:1);
  const bPref=region==='cn'?(b.region==='cn'?0:1):(b.region==='global'?0:1);
  return aPref-bPref;
 });
 const orderedUrls=[...new Set(valid.map(v=>v.url))];
 const releaseURL=isTrustedUrl(manifest.downloadPageUrl,allowedHosts)
  ?manifest.downloadPageUrl
  :RELEASES;
 return {
  version,
  url:orderedUrls[0],
  urls:orderedUrls,
  size:entry.size,
  sha256:entry.sha256,
  releaseURL,
  installMode,
  repo,
 };
}

async function trustedRequest(url,token,fetcher=fetch,binary=false,repo=REPO,options={}){
 const allowed=options.allowedHosts||UPDATE_CONFIG.allowedDownloadHosts;
 const timeoutMs=options.timeoutMs||(binary?900000:30000);
 const accept=options.accept||(binary?'application/octet-stream':'application/vnd.github+json');
 for(let redirects=0;redirects<5;redirects++){
  const u=new URL(url);
  if(u.protocol!=='https:'||u.username||u.password||!allowed.includes(u.hostname.toLowerCase())||u.port){
   throw Error('Untrusted update URL / 更新地址无效');
  }
  if(u.hostname.toLowerCase()==='api.github.com'&&!u.pathname.startsWith(`/repos/${repo}/`)){
   throw Error('Invalid repository');
  }
  const headers={Accept:accept,'User-Agent':'Drumaio-Studio-Updater'};
  if(u.hostname.toLowerCase()==='api.github.com'){
   headers['X-GitHub-Api-Version']='2022-11-28';
   if(token)headers.Authorization='Bearer '+token;
  }
  const response=await fetcher(u.href,{headers,redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
  if([301,302,303,307,308].includes(response.status)){
   await response.body?.cancel();
   const loc=response.headers.get('location');
   if(!loc)throw Error('Redirect missing location');
   url=new URL(loc,u).href;
   continue;
  }
  if(!response.ok){
   await response.body?.cancel();
   throw Error(response.status===401||response.status===404
    ?'GitHub access denied; configure a read-only token if this repository is private / 无法访问更新源，若仓库为私有请配置只读 Token'
    :`Update request failed (${response.status})`);
  }
  return response;
 }
 throw Error('Too many update redirects');
}

async function githubRequest(url,token,fetcher=fetch,binary=false,repo=REPO){
 return trustedRequest(url,token,fetcher,binary,repo,{
  allowedHosts:['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'],
 });
}

async function verifyFile(path,asset){
 if((await stat(path)).size!==asset.size)throw Error('Update size mismatch / 更新包长度校验失败');
 const expectZip=asset.installMode==='mac-zip';
 const file=await open(path,'r');const hash=createHash('sha256');let first=true;
 try{for await(const chunk of file.createReadStream({autoClose:false})){
  if(first){
   first=false;
   if(chunk.length<2)throw Error('Invalid update package');
   if(expectZip&&(chunk[0]!==80||chunk[1]!==75))throw Error('Invalid zip archive / 无效的 macOS 更新压缩包');
   if(!expectZip&&(chunk[0]!==77||chunk[1]!==90))throw Error('Invalid Windows executable / 无效的 Windows 更新程序');
  }
  hash.update(chunk);
 }}finally{await file.close();}
 if(first||hash.digest('hex')!==asset.sha256)throw Error('Update SHA-256 mismatch / 更新包哈希校验失败');
}

async function downloadFromSingleUrl(url,asset,root,token,fetcher,progress,repo,allowedHosts){
 await mkdir(root,{recursive:true});
 const pending=join(root,randomBytes(12).toString('hex')+'.pending');
 const mode=asset.installMode||'win-portable';
 const final=join(root,`${filePrefixForMode(mode)}-${asset.version}-${asset.sha256.slice(0,12)}.${fileExtForMode(mode)}`);
 let file;
 try{
  const response=await trustedRequest(url,token,fetcher,true,repo,{allowedHosts});
  file=await open(pending,'wx',0o600);let length=0,first=true;const hash=createHash('sha256');
  if(!response.body)throw Error('Empty update body');
  for await(const chunk of response.body){
   length+=chunk.length;if(length>asset.size)throw Error('Update size mismatch');
   // Header is checked after download too, including split first chunks.
   first=false;hash.update(chunk);await file.writeFile(chunk);progress(Math.floor(length*100/asset.size));
  }
  if(first||length!==asset.size||hash.digest('hex')!==asset.sha256)throw Error('Update checksum or size mismatch / 更新包校验失败');
  await file.sync();await file.close();file=null;await verifyFile(pending,asset);await rename(pending,final);return final;
 }finally{await file?.close();await unlink(pending).catch(()=>{});}
}

async function downloadUpdate(asset,root,token,fetcher=fetch,progress=()=>{},repo=asset.repo||REPO,allowedHosts=UPDATE_CONFIG.allowedDownloadHosts){
 const candidates=Array.isArray(asset.urls)&&asset.urls.length?asset.urls:[asset.url];
 let lastError=null;
 for(const candidateUrl of candidates){
  try{
   return await downloadFromSingleUrl(candidateUrl,asset,root,token,fetcher,progress,repo,allowedHosts);
  }catch(error){
   lastError=error;
  }
 }
 throw lastError||Error('Update download failed / 更新包下载失败');
}

class Updater extends EventEmitter{
 constructor({
  root,
  version,
  arch,
  installMode='win-portable',
  canInstall,
  manualReason=null,
  repo=REPO,
  mirror='auto',
  manifestUrls=UPDATE_CONFIG.manifestUrls,
  allowedHosts=UPDATE_CONFIG.allowedDownloadHosts,
  manifestPublicKeyPem=UPDATE_CONFIG.manifestPublicKeyPem,
  fetcher=fetch,
 }){
  super();
  Object.assign(this,{root,version,arch,installMode,repo,mirror,manifestUrls,allowedHosts,manifestPublicKeyPem,fetcher});
  this.state={
   status:'idle',
   currentVersion:version,
   installMode,
   canInstall,
   manualReason,
   repo,
   mirror,
   releaseURL:RELEASES,
  };
  this.busy=false;
 }
 setMirror(mirror='auto'){
  this.mirror=['auto','cn','global'].includes(mirror)?mirror:'auto';
  this.publish({mirror:this.mirror});
 }
 publish(value){Object.assign(this.state,value);this.emit('state',{...this.state});}
 orderedManifestUrls(region){
  const list=Array.isArray(this.manifestUrls)?this.manifestUrls.filter(u=>isTrustedUrl(u,this.allowedHosts)):[];
  const cn=list.filter(isCnMirrorUrl);
  const global=list.filter(u=>!isCnMirrorUrl(u));
  return region==='cn'?[...cn,...global]:[...global,...cn];
 }
 async checkManifestUrl(url,region){
  const response=await trustedRequest(url,'',this.fetcher,false,this.repo,{
   allowedHosts:this.allowedHosts,
   accept:'application/json',
   timeoutMs:8000,
  });
  const text=await response.text();
  if(text.length>2*1024*1024)throw Error('Release manifest too large');
  const manifest=JSON.parse(text);
  if(!manifest||manifest.schema!==MANIFEST_SCHEMA){
   throw Error('Not a release manifest');
  }
  if(this.manifestPublicKeyPem&&!verifyManifestSignature(manifest,this.manifestPublicKeyPem)){
   throw Error('Invalid manifest signature / 更新清单签名校验失败');
  }
  if(!this.state.canInstall){
   const newer=isNewerSemver(manifest.version||manifest.tag,this.version);
   const ver=semver(manifest.version||manifest.tag)?.join('.')||null;
   return {kind:'manual',newer,version:ver,releaseURL:isTrustedUrl(manifest.downloadPageUrl,this.allowedHosts)?manifest.downloadPageUrl:RELEASES};
  }
  const asset=selectManifestRelease(manifest,this.version,this.arch,this.installMode,{
   repo:this.repo,
   region,
   allowedHosts:this.allowedHosts,
   publicKeyPem:this.manifestPublicKeyPem,
  });
  return {kind:'asset',asset};
 }
 async checkGithubApi(token){
  const api=`https://api.github.com/repos/${this.repo}`;
  const response=await githubRequest(`${api}/releases/latest`,token,this.fetcher,false,this.repo);
  const text=await response.text();if(text.length>2*1024*1024)throw Error('Release metadata too large');
  const release=JSON.parse(text);
  const version=semver(release.tag_name);const old=semver(this.version);
  const different=version&&old?version.findIndex((n,i)=>n!==old[i]):-1;
  if(!this.state.canInstall){
   const newer=version&&old&&different>=0&&version[different]>old[different]&&!release.draft&&!release.prerelease;
   return {kind:'manual',newer,version:version?version.join('.'):null,releaseURL:RELEASES};
  }
  const asset=selectRelease(release,this.version,this.arch,this.installMode,this.repo);
  return {kind:'asset',asset};
 }
 async check(token='',autoDownload=true){
  if(this.busy||this.state.status==='ready')return this.state;
  this.busy=true;this.publish({status:'checking',error:null});
  try{
   const region=resolveMirrorRegion(this.mirror);
   let result=null;
   let lastError=null;
   if(token){
    result=await this.checkGithubApi(token);
   }else{
    const urls=this.orderedManifestUrls(region);
    if(region==='cn'){
     for(const url of urls){
      try{result=await this.checkManifestUrl(url,region);break;}
      catch(err){lastError=err;}
     }
     if(!result){
      result=await this.checkGithubApi('');
     }
    }else{
     // Global: try static GitHub manifest first (avoids API rate limit), then GitHub API, then CN mirrors.
     const globalUrls=urls.filter(u=>!isCnMirrorUrl(u));
     const cnFallbackUrls=urls.filter(isCnMirrorUrl);
     for(const url of globalUrls){
      try{result=await this.checkManifestUrl(url,region);break;}
      catch(err){lastError=err;}
     }
     if(!result){
      try{result=await this.checkGithubApi('');}
      catch(err){lastError=err;}
     }
     if(!result){
      for(const url of cnFallbackUrls){
       try{result=await this.checkManifestUrl(url,region);break;}
       catch(err){lastError=err;}
      }
     }
     if(!result)throw lastError||Error('Update check failed / 检查更新失败');
    }
   }

   if(result.kind==='manual'){
    this.publish({
     status:result.newer?'available':'current',
     availableVersion:result.newer?result.version:null,
     releaseURL:result.releaseURL||this.state.releaseURL,
    });
    return this.state;
   }
   this.asset=result.asset;
   if(!this.asset){this.publish({status:'current',availableVersion:null});return this.state;}
   this.publish({status:'available',availableVersion:this.asset.version,releaseURL:this.asset.releaseURL});
  }catch(error){this.publish({status:'error',error:error.message});return this.state;}
  finally{this.busy=false;}
  if(autoDownload)await this.download(token);return this.state;
 }
 async download(token=''){
  if(this.busy||!this.asset||this.state.status==='ready')return this.state;
  this.busy=true;this.publish({status:'downloading',error:null,progress:0});
  try{
   this.pending=await downloadUpdate(
    this.asset,
    this.root,
    token,
    this.fetcher,
    n=>{if(n!==this.state.progress)this.publish({progress:n});},
    this.repo,
    this.allowedHosts,
   );
   this.publish({status:'ready',progress:100});
  }
  catch(error){this.publish({status:'error',error:error.message});}
  finally{this.busy=false;}return this.state;
 }
}

module.exports={
 selectRelease,
 selectManifestRelease,
 verifyManifestSignature,
 resolveMirrorRegion,
 trustedRequest,
 githubRequest,
 downloadUpdate,
 verifyFile,
 Updater,
 RELEASES,
 REPO,
 DEFAULT_REPO,
 resolveRepo,
};
