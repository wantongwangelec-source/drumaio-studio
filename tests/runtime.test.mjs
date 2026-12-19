import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import runtime from '../desktop/runtime.cjs';
async function fixture(){const root=await mkdtemp(join(tmpdir(),'drumaio-runtime-'));await mkdir(join(root,'code/backend'),{recursive:true});await writeFile(join(root,'code/backend/uv.lock'),'lock-v1');return {root,code:join(root,'code'),data:join(root,'data')};}
test('first boot syncs dependencies and verifies; restart reuses the environment',async()=>{
  const f=await fixture(),calls=[];const execute=async(cmd,args)=>calls.push([cmd,args]);
  const firstEvents=[];
  const first=await runtime.prepareRuntime(f.code,f.data,ev=>firstEvents.push(ev),execute);
  assert.equal(first.reused,false);
  assert.ok(firstEvents.some(e=>e.mode==='setup'&&e.phase==='preparing'));
  assert.equal(calls.length,2);assert.equal(calls[0][1][0],'sync');assert.equal(calls[1][1][0],'-c');
  assert.match(calls[1][1][1], /pretty_midi/);
  if (!(process.platform === 'darwin' && process.arch === 'x64')) {
    assert.match(calls[1][1][1], /torch/);
    assert.match(calls[1][1][1], /demucs/);
    assert.match(calls[1][1][1], /audio_separator/);
    assert.match(calls[1][1][1], /adtof_pytorch/);
    assert.match(calls[1][1][1], /beat_this/);
  }
  calls.length=0;
  const restartEvents=[];
  const reused=await runtime.prepareRuntime(f.code,f.data,ev=>restartEvents.push(ev),execute);
  assert.equal(calls.length,1);
  assert.equal(reused.reused,true);
  assert.equal(restartEvents.some(e=>e.phase==='preparing'),false,'warm restart must not show dependency install phase');
  assert.equal(restartEvents.some(e=>e.overallPct===79),false,'warm restart must not jump to 79%');
  assert.ok(restartEvents.every(e=>e.mode==='launch'),'warm restart stays in launch mode');
  await writeFile(join(f.code,'backend/uv.lock'),'lock-v2');calls.length=0;await runtime.prepareRuntime(f.code,f.data,()=>{},execute);assert.equal(calls.length,2);
});
test('failed installation never writes ready marker and a retry repeats setup',async()=>{
  const f=await fixture();await assert.rejects(runtime.prepareRuntime(f.code,f.data,()=>{},async()=>{throw Error('network');}),/network/);
  await assert.rejects(readFile(join(f.data,'environment.ready')),{code:'ENOENT'});
  const calls=[];await runtime.prepareRuntime(f.code,f.data,()=>{},async(cmd,args)=>calls.push(args));assert.equal(calls.length,2);
});
test('a damaged cached environment is repaired before readiness',async()=>{
  const f=await fixture();await runtime.prepareRuntime(f.code,f.data,()=>{},async()=>{});let attempts=0,calls=[];
  await runtime.prepareRuntime(f.code,f.data,()=>{},async(cmd,args)=>{calls.push(args);if(attempts++===0)throw Error('missing module');});
  assert.equal(calls.length,3);assert.ok(calls[1].includes('--reinstall'));
});

test('resolveSharedRuntimeRoot uses fixed per-user cache unless DRUMAIO_DATA_DIR or DRUMAIO_RUNTIME_DIR overrides it',()=>{
  assert.equal(
    runtime.resolveSharedRuntimeRoot({dataRoot:'D:\\data',env:{DRUMAIO_RUNTIME_DIR:'D:\\shared-rt',DRUMAIO_DATA_DIR:'D:\\iso'}}),
    'D:\\shared-rt',
  );
  assert.equal(
    runtime.resolveSharedRuntimeRoot({dataRoot:'D:\\iso',env:{DRUMAIO_DATA_DIR:'D:\\iso'}}),
    'D:\\iso',
  );
  const winDefault = runtime.resolveSharedRuntimeRoot({
    dataRoot:'C:\\Users\\demo\\AppData\\Roaming\\Drumaio Studio',
    env:{LOCALAPPDATA:'C:\\Users\\demo\\AppData\\Local'},
    platform:'win32',
    homeDir:'C:\\Users\\demo',
  });
  assert.match(winDefault, /DrumaioStudio[\\/]runtime$/);
  const macDefault = runtime.resolveSharedRuntimeRoot({
    dataRoot:'/Users/demo/Library/Application Support/Drumaio Studio',
    env:{},
    platform:'darwin',
    homeDir:'/Users/demo',
  });
  assert.equal(macDefault, join('/Users/demo', 'Library', 'Caches', 'DrumaioStudio', 'runtime'));
  const linuxDefault = runtime.resolveSharedRuntimeRoot({
    dataRoot:'/home/demo/.config/Drumaio Studio',
    env:{XDG_CACHE_HOME:'/home/demo/.xdg-cache'},
    platform:'linux',
    homeDir:'/home/demo',
  });
  assert.equal(linuxDefault, join('/home/demo/.xdg-cache', 'drumaio-studio', 'runtime'));
});

test('prepareRuntime stores dependencies and model caches in runtimeRoot so fresh dataRoot reuses them',async()=>{
  const f=await fixture();
  const sharedRoot=join(f.root,'shared-runtime');
  const firstData=join(f.root,'user-data-1');
  const secondData=join(f.root,'user-data-2');
  const calls=[];
  const res1=await runtime.prepareRuntime(f.code,firstData,()=>{},async(cmd,args,opts)=>{calls.push([cmd,args,opts]);},{runtimeRoot:sharedRoot});
  assert.equal(calls.length,2);
  assert.equal(res1.env.UV_PROJECT_ENVIRONMENT, join(sharedRoot,'environment'));
  assert.equal(res1.env.UV_CACHE_DIR, join(sharedRoot,'uv-cache'));
  assert.equal(res1.env.TORCH_HOME, join(sharedRoot,'models','torch'));
  assert.equal(res1.env.AUDIO_SEPARATOR_MODELS_DIR, join(sharedRoot,'models','audio_separator'));

  // Fresh second data directory reuses sharedRoot without re-running uv sync
  const calls2=[];
  await runtime.prepareRuntime(f.code,secondData,()=>{},async(cmd,args)=>{calls2.push(args);},{runtimeRoot:sharedRoot});
  assert.equal(calls2.length,1);
  assert.equal(calls2[0][0],'-c');
});

test('prepareRuntime honors optional DRUMAIO_UV_CACHE_DIR while keeping venv isolated in runtimeRoot',async()=>{
  const f=await fixture();
  const externalCache=join(f.root,'ci-uv-cache');
  const prev=process.env.DRUMAIO_UV_CACHE_DIR;
  process.env.DRUMAIO_UV_CACHE_DIR=externalCache;
  try {
    const res=await runtime.prepareRuntime(f.code,f.data,()=>{},async()=>{});
    assert.equal(res.env.UV_CACHE_DIR, externalCache);
    assert.equal(res.env.UV_PROJECT_ENVIRONMENT, join(f.data,'environment'));
    assert.equal(res.env.UV_PYTHON_INSTALL_DIR, join(f.data,'python'));
  } finally {
    if (prev === undefined) delete process.env.DRUMAIO_UV_CACHE_DIR;
    else process.env.DRUMAIO_UV_CACHE_DIR=prev;
  }
});

test('createSetupProgressTracker and parseUvProgressLine compute monotonic overall and per-step percentages',()=>{
  const tracker=runtime.createSetupProgressTracker(100);
  const s1=runtime.parseUvProgressLine('Downloading cpython-3.11.12-windows-x86_64-none (21.5MiB)',tracker);
  assert.ok(s1.overallPct>=1 && s1.overallPct<=15);
  assert.equal(s1.currentItem,'cpython-3.11.12-windows-x86_64-none (21.5MiB)');

  const s2=runtime.parseUvProgressLine('Resolved 100 packages in 1.2s',tracker);
  assert.equal(s2.steps.find(x=>x.id==='python').pct, 100);
  assert.ok(s2.overallPct>=15);

  const s3=runtime.parseUvProgressLine('Downloading torch (214.2MiB)',tracker);
  assert.equal(s3.currentItem,'torch (214.2MiB)');
  const s4=runtime.parseUvProgressLine('Prepared 50 packages in 12.4s',tracker);
  const dlStep=s4.steps.find(x=>x.id==='download');
  assert.equal(dlStep.pct, 50);
  assert.ok(s4.overallPct>s2.overallPct);

  const s5=runtime.parseUvProgressLine('Installed 100 packages in 3.1s',tracker);
  assert.equal(s5.steps.find(x=>x.id==='download').pct, 100);
  assert.ok(s5.steps.find(x=>x.id==='install').pct >= 80);
  assert.ok(s5.overallPct>=80 && s5.overallPct<100);
});

test('runtime mirror detection injects CN acceleration env vars without clobbering user overrides and falls back to official upstream on failure', async () => {
  assert.equal(runtime.resolveRuntimeMirrorMode({ env: { DRUMAIO_RUNTIME_MIRROR: 'cn' } }), 'cn');
  assert.equal(runtime.resolveRuntimeMirrorMode({ env: { DRUMAIO_RUNTIME_MIRROR: 'official' } }), 'official');
  assert.equal(runtime.resolveRuntimeMirrorMode({ env: {}, intl: { timeZone: 'Asia/Shanghai', locale: 'zh-CN' } }), 'cn');
  assert.equal(runtime.resolveRuntimeMirrorMode({ env: {}, intl: { timeZone: 'America/New_York', locale: 'en-US' } }), 'official');

  const cnEnv = runtime.buildRuntimeMirrorEnv({ PATH: '/usr/bin' }, 'cn');
  assert.match(cnEnv.UV_DEFAULT_INDEX, /mirrors\.aliyun\.com|tsinghua/);
  assert.match(cnEnv.UV_PYTHON_INSTALL_MIRROR, /^https:\/\//);
  assert.equal(cnEnv.HF_ENDPOINT, 'https://hf-mirror.com');

  const customEnv = runtime.buildRuntimeMirrorEnv(
    { UV_DEFAULT_INDEX: 'https://custom.pypi.internal/simple', HF_ENDPOINT: 'https://custom.hf.internal' },
    'cn',
  );
  assert.equal(customEnv.UV_DEFAULT_INDEX, 'https://custom.pypi.internal/simple');
  assert.equal(customEnv.HF_ENDPOINT, 'https://custom.hf.internal');

  const officialEnv = runtime.buildRuntimeMirrorEnv({ PATH: '/usr/bin' }, 'official');
  assert.equal(officialEnv.UV_DEFAULT_INDEX, undefined);
  assert.equal(officialEnv.UV_PYTHON_INSTALL_MIRROR, undefined);

  // CN mirror fails on first uv sync -> automatically falls back to official upstream and succeeds
  const f = await fixture();
  const seenEnvs = [];
  let syncCalls = 0;
  const execute = async (cmd, args, opts = {}) => {
    if (args[0] === 'sync') {
      syncCalls += 1;
      seenEnvs.push({ ...opts.env });
      if (syncCalls === 1) throw new Error('mirror timeout');
    }
  };
  const res = await runtime.prepareRuntime(f.code, f.data, () => {}, execute, { mirrorMode: 'cn' });
  assert.equal(syncCalls, 2);
  assert.ok(seenEnvs[0].UV_DEFAULT_INDEX);
  assert.equal(seenEnvs[1].UV_DEFAULT_INDEX, undefined);
  assert.equal(res.env.UV_DEFAULT_INDEX, undefined);
});
