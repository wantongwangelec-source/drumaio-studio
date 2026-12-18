import { mkdir, writeFile, readFile, chmod, copyFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import ffmpeg from 'ffmpeg-static';
import { extractRuntimeArchive } from './runtime-archive.mjs';
import ffprobe from '@ffprobe-installer/ffprobe';
const uvVersion = '0.9.7';
const triples = { 'win32-x64': 'x86_64-pc-windows-msvc', 'darwin-arm64': 'aarch64-apple-darwin', 'darwin-x64': 'x86_64-apple-darwin', 'linux-x64': 'x86_64-unknown-linux-gnu', 'linux-arm64': 'aarch64-unknown-linux-gnu' };
const triple = triples[`${process.platform}-${process.arch}`];
if (!triple) throw new Error('Unsupported runtime platform');
const suffix = process.platform === 'win32' ? 'zip' : 'tar.gz';
const name = `uv-${triple}.${suffix}`;
const base = `https://github.com/astral-sh/uv/releases/download/${uvVersion}/`;
await mkdir('runtime', { recursive: true });
await mkdir('assets/tools', { recursive: true });
const download = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} downloading ${url}`); return Buffer.from(await r.arrayBuffer()); };
const bytes = await download(base + name);
const checksum = (await download(base + name + '.sha256')).toString().trim().split(/\s/)[0];
if (!/^[a-f0-9]{64}$/.test(checksum) || createHash('sha256').update(bytes).digest('hex') !== checksum) throw new Error('uv checksum mismatch');
await writeFile('runtime/' + name, bytes);
// Windows 包解到 runtime/uv/，其余平台解到 runtime/ 并保持 uv 自带的目录名
const destination = process.platform === 'win32' ? 'runtime/uv' : 'runtime';
await mkdir(destination, { recursive: true });
extractRuntimeArchive('runtime/' + name, destination);
const source = process.platform === 'win32' ? 'runtime/uv/uv.exe' : `runtime/uv-${triple}/uv`;
await copyFile(source, `assets/tools/${process.platform === 'win32' ? 'uv.exe' : 'uv'}`);
if (process.platform !== 'win32') await chmod('assets/tools/uv', 0o755);
await copyFile(ffmpeg, `assets/tools/${process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'}`);
if (process.platform !== 'win32') await chmod('assets/tools/ffmpeg', 0o755);
await copyFile(ffprobe.path, `assets/tools/${process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'}`);
if (process.platform !== 'win32') await chmod('assets/tools/ffprobe', 0o755);
for(const dependency of ['electron','@coderline/alphatab','vexflow','jszip','@tonejs/midi','ffmpeg-static','@ffprobe-installer/ffprobe']){
  const source='node_modules/'+dependency,target='assets/licenses/'+dependency.replaceAll('/','-');
  await mkdir(target,{recursive:true});
  for(const name of await readdir(source))if(/license|copying|notice|readme/i.test(name))try{await copyFile(source+'/'+name,target+'/'+name);}catch{}
}
console.log('Prepared uv (verified SHA-256) and FFmpeg');
