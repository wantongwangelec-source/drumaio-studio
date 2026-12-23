const { spawn, execFileSync } = require('node:child_process');
const { mkdir, readFile, writeFile, rename } = require('node:fs/promises');
const fs = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');

const MIN_MACOS_MAJOR = 13;
const GiB = 1024 ** 3;
// 8 GiB Macs report ~8.0 GiB total; allow headroom for firmware/reserved memory on PCs too.
const LOW_TOTAL_MEMORY_BYTES = 8.5 * GiB;
const LOW_AVAILABLE_MEMORY_BYTES = 2.0 * GiB;

function parseDarwinMajorVersion(release = os.release()) {
  const m = String(release || '').trim().match(/^(\d+)(?:\.|$)/);
  if (!m) return null;
  const darwinMajor = Number(m[1]);
  if (!Number.isFinite(darwinMajor) || darwinMajor < 20) return null;
  return darwinMajor - 9;
}

function classifySetupFailure(error, { platform = process.platform, osRelease = os.release() } = {}) {
  if (platform === 'darwin') {
    const macOSMajor = parseDarwinMajorVersion(osRelease);
    if (macOSMajor !== null && macOSMajor < MIN_MACOS_MAJOR) {
      return { kind: 'unsupported-macos', currentMacOS: macOSMajor, minMacOS: MIN_MACOS_MAJOR };
    }
  }
  const message = stripAnsi(error && error.message ? error.message : String(error || ''));
  if (/doesn't have a source distribution or wheel for the current platform|only has wheels for the following platform/i.test(message)) {
    const pkgMatch = message.match(/Distribution `([^`\s@]+)/i) || message.match(/but `([^`]+)`(?:\s*\(v([^)]+)\))?/i);
    const currentMatch = message.match(/You're on [^\n`]*`([^`]+)`/i);
    const requiredMatch = message.match(/only has wheels for the following platform:\s*`([^`]+)`/i);
    let packageName = pkgMatch ? pkgMatch[1] : undefined;
    if (pkgMatch && pkgMatch[2] && !packageName.includes('==')) {
      packageName = `${pkgMatch[1]}==${pkgMatch[2]}`;
    }
    return {
      kind: 'wheel-platform-mismatch',
      packageName,
      currentPlatform: currentMatch ? currentMatch[1] : undefined,
      requiredPlatform: requiredMatch ? requiredMatch[1] : undefined,
    };
  }
  return { kind: 'generic' };
}

function parseDarwinVmStatBytes(vmStatText, pageSize = 4096) {
  const size = Number(pageSize);
  if (!Number.isFinite(size) || size <= 0) return null;
  const counts = {};
  for (const line of String(vmStatText || '').split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const raw = line.slice(idx + 1).trim().replace(/\.$/, '');
    if (/^\d+$/.test(raw)) counts[key] = Number(raw);
  }
  const keys = ['Pages free', 'Pages inactive', 'Pages speculative'];
  if (!keys.some(k => Object.prototype.hasOwnProperty.call(counts, k))) return null;
  return keys.reduce((sum, k) => sum + (counts[k] || 0), 0) * size;
}

function readSystemMemory({
  platform = process.platform,
  totalmem = () => os.totalmem(),
  freemem = () => os.freemem(),
  exec = execFileSync,
  readText = p => fs.readFileSync(p, 'utf8'),
} = {}) {
  let totalMemBytes = null;
  let availableMemBytes = null;
  try {
    totalMemBytes = Number(totalmem());
    if (!Number.isFinite(totalMemBytes) || totalMemBytes <= 0) totalMemBytes = null;
  } catch {
    totalMemBytes = null;
  }
  if (platform === 'darwin') {
    try {
      const pageSize = Number(String(exec('sysctl', ['-n', 'hw.pagesize'], { encoding: 'utf8', timeout: 1500 })).trim());
      const vmStat = String(exec('vm_stat', [], { encoding: 'utf8', timeout: 1500 }));
      availableMemBytes = parseDarwinVmStatBytes(vmStat, pageSize);
    } catch {
      availableMemBytes = null;
    }
  } else if (platform === 'linux') {
    try {
      const text = readText('/proc/meminfo');
      const m = text.match(/^MemAvailable:\s*(\d+)\s*kB/m);
      if (m) availableMemBytes = Number(m[1]) * 1024;
    } catch {
      availableMemBytes = null;
    }
  }
  if (availableMemBytes === null) {
    try {
      const free = Number(freemem());
      if (Number.isFinite(free) && free >= 0) availableMemBytes = free;
    } catch {
      availableMemBytes = null;
    }
  }
  return { totalMemBytes, availableMemBytes };
}

function evaluateMemoryStatus({ totalMemBytes, availableMemBytes } = {}) {
  const total = typeof totalMemBytes === 'number' && Number.isFinite(totalMemBytes) && totalMemBytes > 0 ? totalMemBytes : null;
  const avail = typeof availableMemBytes === 'number' && Number.isFinite(availableMemBytes) && availableMemBytes >= 0 ? availableMemBytes : null;
  let lowMemoryReason = null;
  if (total !== null && total <= LOW_TOTAL_MEMORY_BYTES) {
    lowMemoryReason = 'low-total';
  } else if (avail !== null && avail < LOW_AVAILABLE_MEMORY_BYTES) {
    lowMemoryReason = 'low-available';
  }
  return {
    totalMemBytes: total,
    availableMemBytes: avail,
    totalMemGiB: total !== null ? Math.round((total / GiB) * 10) / 10 : null,
    availableMemGiB: avail !== null ? Math.round((avail / GiB) * 10) / 10 : null,
    lowMemory: Boolean(lowMemoryReason),
    lowMemoryReason,
  };
}

const STAGE_WEIGHTS = {
  python: 0.15,
  download: 0.55,
  install: 0.18,
  backend: 0.12,
};

const CN_TIMEZONES = new Set(['Asia/Shanghai', 'Asia/Chongqing', 'Asia/Harbin', 'Asia/Urumqi', 'PRC']);
const CN_PYPI_MIRROR = 'https://mirrors.aliyun.com/pypi/simple/';
const CN_PYTHON_MIRROR = 'https://registry.npmmirror.com/-/binary/python-build-standalone';
const CN_HF_MIRROR = 'https://hf-mirror.com';

function resolveRuntimeMirrorMode({ env = process.env, intl = null } = {}) {
  const raw = String(env?.DRUMAIO_RUNTIME_MIRROR || 'auto').trim().toLowerCase();
  if (raw === 'cn') return 'cn';
  if (raw === 'official' || raw === 'global') return 'official';
  let opts = intl;
  if (!opts) {
    try {
      opts = Intl.DateTimeFormat().resolvedOptions();
    } catch {
      opts = {};
    }
  }
  const tz = String(opts?.timeZone || '');
  const locale = String(opts?.locale || '');
  if (CN_TIMEZONES.has(tz) || /^zh(?:[-_]hans)?[-_]cn\b/i.test(locale)) {
    return 'cn';
  }
  return 'official';
}

function buildRuntimeMirrorEnv(baseEnv, mode) {
  const out = { ...baseEnv };
  if (mode !== 'cn') return out;
  if (!String(out.UV_DEFAULT_INDEX || '').trim()) {
    out.UV_DEFAULT_INDEX = CN_PYPI_MIRROR;
  }
  if (!String(out.UV_PYTHON_INSTALL_MIRROR || '').trim()) {
    out.UV_PYTHON_INSTALL_MIRROR = CN_PYTHON_MIRROR;
  }
  if (!String(out.HF_ENDPOINT || '').trim()) {
    out.HF_ENDPOINT = CN_HF_MIRROR;
  }
  if (!String(out.UV_HTTP_TIMEOUT || '').trim()) {
    out.UV_HTTP_TIMEOUT = '120';
  }
  if (!String(out.UV_HTTP_RETRIES || '').trim()) {
    out.UV_HTTP_RETRIES = '5';
  }
  return out;
}

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

/**
 * Resolve the shared per-user runtime & model cache directory.
 * Honors DRUMAIO_RUNTIME_DIR explicitly and preserves DRUMAIO_DATA_DIR isolation.
 */
function resolveSharedRuntimeRoot({
  dataRoot,
  env = process.env,
  platform = process.platform,
  homeDir = os.homedir(),
} = {}) {
  const explicit = String(env.DRUMAIO_RUNTIME_DIR || '').trim();
  if (explicit) return explicit;
  if (String(env.DRUMAIO_DATA_DIR || '').trim()) return dataRoot;
  if (platform === 'win32') {
    return join(env.LOCALAPPDATA || join(homeDir, 'AppData', 'Local'), 'DrumaioStudio', 'runtime');
  }
  if (platform === 'darwin') {
    return join(homeDir, 'Library', 'Caches', 'DrumaioStudio', 'runtime');
  }
  return join(env.XDG_CACHE_HOME || join(homeDir, '.cache'), 'drumaio-studio', 'runtime');
}

function createSetupProgressTracker(totalPackages = 107) {
  const state = {
    totalPackages: Math.max(1, Number(totalPackages) || 107),
    downloadedCount: 0,
    preparedCount: 0,
    maxOverall: 0,
    currentItem: '',
    pct: { python: 0, download: 0, install: 0, backend: 0 },
  };
  return {
    state,
    snapshot() {
      const raw =
        state.pct.python * STAGE_WEIGHTS.python +
        state.pct.download * STAGE_WEIGHTS.download +
        state.pct.install * STAGE_WEIGHTS.install +
        state.pct.backend * STAGE_WEIGHTS.backend;
      state.maxOverall = Math.max(state.maxOverall, Math.min(100, Math.round(raw)));
      return {
        overallPct: state.maxOverall,
        currentItem: state.currentItem,
        steps: [
          { id: 'python', pct: Math.min(100, Math.round(state.pct.python)) },
          { id: 'download', pct: Math.min(100, Math.round(state.pct.download)) },
          { id: 'install', pct: Math.min(100, Math.round(state.pct.install)) },
          { id: 'backend', pct: Math.min(100, Math.round(state.pct.backend)) },
        ],
      };
    },
  };
}

function parseUvProgressLine(chunk, tracker) {
  const { state } = tracker;
  const lines = stripAnsi(chunk).split(/[\r\n]+/).map(s => s.trim()).filter(Boolean);
  for (const line of lines) {
    const dlMatch = line.match(/^Downloading\s+(.+)$/i);
    if (dlMatch) {
      const target = dlMatch[1].trim();
      state.currentItem = target;
      if (/^cpython|^python/i.test(target)) {
        state.pct.python = Math.max(state.pct.python, 45);
      } else {
        state.pct.python = 100;
        state.downloadedCount += 1;
        const est = Math.min(92, Math.max(8, Math.round((state.downloadedCount / state.totalPackages) * 90)));
        state.pct.download = Math.max(state.pct.download, est);
      }
      continue;
    }

    if (/^Using\s+(?:CPython|Python)/i.test(line) || /^Creating virtual environment/i.test(line)) {
      state.pct.python = 100;
      state.currentItem = line;
      continue;
    }

    const resMatch = line.match(/^Resolved\s+(\d+)\s+packages?/i);
    if (resMatch) {
      state.pct.python = 100;
      state.totalPackages = Math.max(state.totalPackages, Number(resMatch[1]) || 1);
      state.pct.download = Math.max(state.pct.download, 5);
      state.currentItem = line;
      continue;
    }

    const dlsMatch = line.match(/^Downloaded\s+(\d+)\s+packages?/i);
    if (dlsMatch) {
      state.pct.python = 100;
      state.downloadedCount = Math.max(state.downloadedCount, Number(dlsMatch[1]) || 0);
      const est = Math.min(95, Math.round((state.downloadedCount / state.totalPackages) * 95));
      state.pct.download = Math.max(state.pct.download, est);
      state.currentItem = line;
      continue;
    }

    const prepMatch = line.match(/^Prepared\s+(\d+)\s+packages?/i);
    if (prepMatch) {
      state.pct.python = 100;
      state.preparedCount = Math.max(state.preparedCount, Number(prepMatch[1]) || 0);
      const est = Math.min(100, Math.round((state.preparedCount / state.totalPackages) * 100));
      state.pct.download = Math.max(state.pct.download, est);
      state.currentItem = line;
      continue;
    }

    if (/^(?:Installed|Audited)\s+(\d+)\s+packages?/i.test(line)) {
      state.pct.python = 100;
      state.pct.download = 100;
      state.pct.install = Math.max(state.pct.install, 85);
      state.currentItem = line;
      continue;
    }

    if (/^Building\s+/i.test(line)) {
      state.pct.python = 100;
      state.pct.download = Math.max(state.pct.download, 60);
      state.currentItem = line;
    }
  }
  return tracker.snapshot();
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', data => {
        tail = (tail + data).slice(-5000);
        options.onProgress?.({ log: String(data) });
      });
    }
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve(tail) : reject(new Error(`Environment preparation failed (${code}): ${tail}`)));
  });
}

async function prepareRuntime(codeRoot, dataRoot, onProgress, execute = run, options = {}) {
  const platform = options.platform || process.platform;
  const osRelease = options.osRelease || os.release();
  if (platform === 'darwin') {
    const macOSMajor = parseDarwinMajorVersion(osRelease);
    if (macOSMajor !== null && macOSMajor < MIN_MACOS_MAJOR) {
      const err = new Error(
        `macOS ${macOSMajor} is not supported. Drumaio Studio requires macOS ${MIN_MACOS_MAJOR} (Ventura) or newer.`,
      );
      err.setupReason = 'unsupported-macos';
      err.setupMeta = { currentMacOS: macOSMajor, minMacOS: MIN_MACOS_MAJOR };
      throw err;
    }
  }
  const runtimeRoot = options.runtimeRoot || dataRoot;
  const modelsRoot = join(runtimeRoot, 'models');
  const uvCacheDir = String(process.env.DRUMAIO_UV_CACHE_DIR || '').trim() || join(runtimeRoot, 'uv-cache');
  const baseEnv = {
    ...process.env,
    UV_PYTHON_INSTALL_DIR: join(runtimeRoot, 'python'),
    UV_CACHE_DIR: uvCacheDir,
    UV_PROJECT_ENVIRONMENT: join(runtimeRoot, 'environment'),
    TORCH_HOME: process.env.TORCH_HOME || join(modelsRoot, 'torch'),
    AUDIO_SEPARATOR_MODELS_DIR: process.env.AUDIO_SEPARATOR_MODELS_DIR || join(modelsRoot, 'audio_separator'),
    ADTOF_MODELS_DIR: process.env.ADTOF_MODELS_DIR || join(modelsRoot, 'adtof'),
    HF_HOME: process.env.HF_HOME || join(modelsRoot, 'huggingface'),
    PYTHONUTF8: '1',
    PYTHONDONTWRITEBYTECODE: '1',
  };
  const mirrorMode = options.mirrorMode || resolveRuntimeMirrorMode({ env: process.env });
  const officialEnv = buildRuntimeMirrorEnv(baseEnv, 'official');
  let env = buildRuntimeMirrorEnv(baseEnv, mirrorMode);
  await mkdir(dataRoot, { recursive: true });
  await mkdir(runtimeRoot, { recursive: true });

  const lock = await readFile(join(codeRoot, 'backend', 'uv.lock'));
  const lockText = lock.toString('utf8');
  const totalPackages = (lockText.match(/^\[\[package\]\]/gm) || []).length || 107;
  const fingerprint = createHash('sha256').update(lock).digest('hex');
  const marker = join(runtimeRoot, 'environment.ready');
  const python = join(env.UV_PROJECT_ENVIRONMENT, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const tracker = createSetupProgressTracker(totalPackages);

  let ready = false;
  try { ready = await readFile(marker, 'utf8') === fingerprint; } catch {}
  const uv = join(codeRoot, 'assets', 'tools', process.platform === 'win32' ? 'uv.exe' : 'uv');

  let currentPhase = 'preparing';
  let currentMode = ready ? 'launch' : 'setup';
  let repaired = false;
  const forwardLog = payload => {
    if (!payload) return;
    if (payload.log) {
      const snap = parseUvProgressLine(payload.log, tracker);
      onProgress?.({ phase: currentPhase, mode: currentMode, ...snap, log: payload.log });
    }
  };

  async function runUvSync(extraArgs = []) {
    const args = ['sync', '--frozen', '--no-dev', ...extraArgs, '--project', join(codeRoot, 'backend'), '--python', '3.11', '--managed-python', '--color', 'never'];
    try {
      await execute(uv, args, { env, onProgress: forwardLog });
    } catch (error) {
      if (mirrorMode === 'cn' && env !== officialEnv) {
        onProgress?.({
          phase: currentPhase,
          mode: currentMode,
          ...tracker.snapshot(),
          log: '[drumaio] CN mirror sync failed, retrying with official upstream endpoints...\n',
        });
        env = officialEnv;
        try {
          await execute(uv, args, { env, onProgress: forwardLog });
        } catch (retryError) {
          const classified = classifySetupFailure(retryError, { platform, osRelease });
          if (classified.kind !== 'generic' && retryError && typeof retryError === 'object') {
            retryError.setupReason = classified.kind;
            retryError.setupMeta = classified;
          }
          throw retryError;
        }
      } else {
        const classified = classifySetupFailure(error, { platform, osRelease });
        if (classified.kind !== 'generic' && error && typeof error === 'object') {
          error.setupReason = classified.kind;
          error.setupMeta = classified;
        }
        throw error;
      }
    }
  }

  if (!ready) {
    tracker.state.pct.python = 5;
    onProgress?.({ phase: 'preparing', mode: 'setup', ...tracker.snapshot() });
    await runUvSync();
  } else {
    onProgress?.({ phase: 'opening', mode: 'launch', overallPct: 20 });
  }

  // A marker never substitutes for checking the environment actually works.
  const verifyModules = (process.platform === 'darwin' && process.arch === 'x64')
    ? 'fastapi,uvicorn,cv2,numpy,pypdfium2,guitarpro,mido,pretty_midi'
    : 'fastapi,uvicorn,cv2,numpy,pypdfium2,guitarpro,mido,pretty_midi,torch,torchaudio,demucs,audio_separator,adtof_pytorch,beat_this';
  try {
    await execute(python, ['-c', `import ${verifyModules}`], { env });
  } catch (error) {
    if (!ready) throw error;
    repaired = true;
    currentMode = 'setup';
    currentPhase = 'repairing';
    tracker.state.pct.python = 100;
    tracker.state.pct.download = 100;
    tracker.state.pct.install = 15;
    onProgress?.({ phase: 'repairing', mode: 'setup', ...tracker.snapshot() });
    await runUvSync(['--reinstall']);
    await execute(python, ['-c', `import ${verifyModules}`], { env });
  }

  const reused = ready && !repaired;
  if (reused) {
    onProgress?.({ phase: 'opening', mode: 'launch', overallPct: 50, runtimeRoot });
  } else {
    tracker.state.pct.python = 100;
    tracker.state.pct.download = 100;
    tracker.state.pct.install = 100;
    onProgress?.({ phase: 'opening', mode: 'setup', ...tracker.snapshot(), runtimeRoot });
  }

  await writeFile(marker + '.pending', fingerprint);
  await rename(marker + '.pending', marker);
  return { python, env, runtimeRoot, reused };
}

module.exports = {
  prepareRuntime,
  run,
  resolveSharedRuntimeRoot,
  resolveRuntimeMirrorMode,
  buildRuntimeMirrorEnv,
  createSetupProgressTracker,
  parseUvProgressLine,
  parseDarwinMajorVersion,
  classifySetupFailure,
  parseDarwinVmStatBytes,
  readSystemMemory,
  evaluateMemoryStatus,
  MIN_MACOS_MAJOR,
};
