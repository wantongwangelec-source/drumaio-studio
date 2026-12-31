'use strict';

const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { accessSync, closeSync, constants: fsConstants, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } = require('node:fs');
const { mkdir, rm, unlink, writeFile } = require('node:fs/promises');
const { homedir } = require('node:os');
const { delimiter, dirname, join, resolve: resolvePath } = require('node:path');
const { resolveMcpStdioSpec } = require('./mcp-launcher.cjs');

const DETECTED_CLI_IDS = Object.freeze([
  'claude',
  'codex',
  'agy',
  'gemini',
  'opencode',
  'qwen',
  'kimi',
  'codebuddy',
  'iflow',
  'qodercli',
]);
const STRUCTURED_STREAM_PRESETS = new Set([
  'claude',
  'codex',
  'agy',
  'gemini',
  'opencode',
  'qwen',
  'kimi',
  'codebuddy',
  'qodercli',
]);
const WORKDIR_PRESETS = new Set([
  'codex',
  'agy',
  'gemini',
  'opencode',
  'qwen',
  'iflow',
  'qodercli',
]);
// A whole-song transcription takes many tool calls, so length is not limited. Only a run that keeps
// asking the same question and getting the same answer is ended, with a written summary.
const REPEAT_HINT = 4;
const REPEAT_STOP = 8;
const POLLING_TOOLS = new Set(['get_job_status', 'manage_stems', 'manage_lan_share']);
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504, 529]);
const MAX_RETRIES = 4;
const AUDIO_FORMATS = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav' };
const VALID_HISTORY_ROLES = new Set(['system', 'user', 'assistant', 'tool']);

function isLoopbackHostname(hostname) {
  const lower = String(hostname || '').toLowerCase();
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '::1' || lower === '[::1]';
}

function pickPreferredCliPath(matches, platform = process.platform) {
  const cleaned = (Array.isArray(matches) ? matches : [])
    .map((line) => String(line || '').trim())
    .filter(Boolean);
  if (cleaned.length === 0) return '';
  if (platform !== 'win32') return cleaned[0];

  const rank = (p) => {
    const lower = p.toLowerCase();
    if (lower.endsWith('.exe')) return 4;
    if (lower.endsWith('.cmd')) return 3;
    if (lower.endsWith('.bat')) return 2;
    if (lower.endsWith('.com')) return 1;
    return 0;
  };
  let best = cleaned[0];
  let bestRank = rank(best);
  for (const candidate of cleaned.slice(1)) {
    const r = rank(candidate);
    if (r > bestRank) {
      best = candidate;
      bestRank = r;
    }
  }
  return best;
}

let cachedLoginShellPath = null;

function readLoginShellPath(platform = process.platform, env = process.env) {
  if (platform === 'win32') return '';
  if (cachedLoginShellPath !== null) return cachedLoginShellPath;
  const shell = env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
  try {
    const res = spawnSync(shell, ['-lc', 'printf "%s" "$PATH"'], {
      encoding: 'utf8',
      timeout: 1500,
      env,
      windowsHide: true,
    });
    cachedLoginShellPath = res.status === 0 && typeof res.stdout === 'string' ? res.stdout.trim() : '';
  } catch {
    cachedLoginShellPath = '';
  }
  return cachedLoginShellPath;
}

function listVersionedNodeBins(rootDir, subpath) {
  try {
    if (!existsSync(rootDir)) return [];
    const entries = readdirSync(rootDir)
      .filter((name) => name && !name.startsWith('.'))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    return entries
      .map((name) => join(rootDir, name, ...subpath))
      .filter((dir) => existsSync(dir));
  } catch {
    return [];
  }
}

function buildCliSearchDirs({
  platform = process.platform,
  env = process.env,
  homeDir = homedir(),
  loginShellPath,
} = {}) {
  const sep = platform === 'win32' ? ';' : ':';
  const rawPath = env.PATH || env.Path || '';
  const loginPath =
    loginShellPath !== undefined ? loginShellPath : readLoginShellPath(platform, env);

  const candidates = [
    ...rawPath.split(sep),
    ...(loginPath ? loginPath.split(sep) : []),
  ];

  if (platform === 'win32') {
    const appData = env.APPDATA || (homeDir ? join(homeDir, 'AppData', 'Roaming') : '');
    const localAppData = env.LOCALAPPDATA || (homeDir ? join(homeDir, 'AppData', 'Local') : '');
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    candidates.push(
      appData && join(appData, 'npm'),
      localAppData && join(localAppData, 'pnpm'),
      localAppData && join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin'),
      localAppData && join(localAppData, 'agy', 'bin'),
      localAppData && join(localAppData, 'Programs', 'claude'),
      localAppData && join(localAppData, 'Programs', 'Antigravity'),
      localAppData && join(localAppData, 'Programs', 'opencode'),
      localAppData && join(localAppData, 'Programs', 'qodercli'),
      localAppData && join(localAppData, 'Programs', 'codebuddy'),
      homeDir && join(homeDir, '.local', 'bin'),
      homeDir && join(homeDir, '.antigravity', 'bin'),
      homeDir && join(homeDir, '.opencode', 'bin'),
      homeDir && join(homeDir, '.kimi', 'bin'),
      homeDir && join(homeDir, '.qoder', 'bin'),
      homeDir && join(homeDir, '.qodercli', 'bin'),
      homeDir && join(homeDir, '.qwen', 'bin'),
      homeDir && join(homeDir, '.iflow', 'bin'),
      homeDir && join(homeDir, '.codebuddy', 'bin'),
      homeDir && join(homeDir, '.bun', 'bin'),
      homeDir && join(homeDir, '.volta', 'bin'),
      homeDir && join(homeDir, '.cargo', 'bin'),
      homeDir && join(homeDir, 'scoop', 'shims'),
      join(programFiles, 'nodejs'),
    );
  } else {
    candidates.push(
      homeDir && join(homeDir, '.local', 'bin'),
      homeDir && join(homeDir, '.antigravity', 'bin'),
      homeDir && join(homeDir, '.opencode', 'bin'),
      homeDir && join(homeDir, '.kimi', 'bin'),
      homeDir && join(homeDir, '.qoder', 'bin'),
      homeDir && join(homeDir, '.qodercli', 'bin'),
      homeDir && join(homeDir, '.qwen', 'bin'),
      homeDir && join(homeDir, '.iflow', 'bin'),
      homeDir && join(homeDir, '.codebuddy', 'bin'),
      homeDir && join(homeDir, '.bun', 'bin'),
      homeDir && join(homeDir, '.npm-global', 'bin'),
      homeDir && join(homeDir, '.npm', 'bin'),
      homeDir && join(homeDir, '.volta', 'bin'),
      homeDir && join(homeDir, '.asdf', 'shims'),
      homeDir && join(homeDir, '.mise', 'shims'),
      homeDir && join(homeDir, '.cargo', 'bin'),
      homeDir && join(homeDir, '.yarn', 'bin'),
      homeDir && join(homeDir, '.pnpm'),
      homeDir && join(homeDir, 'Library', 'pnpm'),
      ...(homeDir ? listVersionedNodeBins(join(homeDir, '.nvm', 'versions', 'node'), ['bin']) : []),
      ...(homeDir ? listVersionedNodeBins(join(homeDir, '.fnm', 'node-versions'), ['installation', 'bin']) : []),
      '/opt/homebrew/bin',
      '/opt/homebrew/sbin',
      '/usr/local/bin',
      '/opt/local/bin',
      '/usr/bin',
      '/bin',
    );
  }

  const seen = new Set();
  const dirs = [];
  for (const dir of candidates) {
    const cleaned = String(dir || '').trim();
    if (!cleaned) continue;
    const key = platform === 'win32' ? cleaned.toLowerCase() : cleaned;
    if (seen.has(key)) continue;
    seen.add(key);
    dirs.push(cleaned);
  }
  return dirs;
}

function isExecutableFile(filePath, platform = process.platform) {
  try {
    const st = statSync(filePath);
    if (!st.isFile()) return false;
    if (platform === 'win32') return true;
    accessSync(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findCliInDirs(id, dirs, platform = process.platform, env = process.env) {
  const matches = [];
  if (platform === 'win32') {
    const exts = String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM')
      .split(';')
      .map((ext) => ext.trim())
      .filter(Boolean);
    const suffixes = [...new Set([...exts, ...exts.map((e) => e.toLowerCase()), ''])];
    for (const dir of dirs) {
      for (const suffix of suffixes) {
        const full = join(dir, `${id}${suffix}`);
        if (isExecutableFile(full, platform)) {
          matches.push(full);
        }
      }
      if (matches.length > 0) break;
    }
    return pickPreferredCliPath(matches, platform);
  }

  for (const dir of dirs) {
    const full = join(dir, id);
    if (isExecutableFile(full, platform)) {
      return full;
    }
  }
  return '';
}

function buildEnrichedCliEnv(baseEnv = process.env, platform = process.platform) {
  const dirs = buildCliSearchDirs({ platform, env: baseEnv });
  const sep = platform === 'win32' ? ';' : delimiter;
  const pathKey = platform === 'win32' && 'Path' in baseEnv && !('PATH' in baseEnv) ? 'Path' : 'PATH';
  return {
    ...baseEnv,
    [pathKey]: dirs.join(sep),
  };
}

function detectLocalClis(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const dirs = buildCliSearchDirs({
    platform,
    env,
    homeDir: options.homeDir !== undefined ? options.homeDir : homedir(),
    loginShellPath: options.loginShellPath,
  });
  const locator = platform === 'win32' ? 'where' : 'which';
  const pathSep = platform === 'win32' ? ';' : ':';
  const lookupEnv = { ...env, PATH: dirs.join(pathSep) };

  return DETECTED_CLI_IDS.map((id) => {
    try {
      const direct = findCliInDirs(id, dirs, platform, env);
      if (direct) {
        return { id, available: true, command: direct };
      }
      // Only fall back to system locator when checking the real host environment (not isolated unit mocks)
      if (options.platform && options.platform !== process.platform) {
        return { id, available: false, command: '' };
      }
      const result = spawnSync(locator, [id], {
        encoding: 'utf8',
        timeout: 1500,
        env: lookupEnv,
        windowsHide: true,
      });
      if (result.status !== 0 || !result.stdout) {
        return { id, available: false, command: '' };
      }
      const preferred = pickPreferredCliPath(result.stdout.split(/\r?\n/), platform);
      return {
        id,
        available: Boolean(preferred),
        command: preferred,
      };
    } catch {
      return { id, available: false, command: '' };
    }
  });
}

function splitCliArgs(input) {
  const tokens = [];
  let current = '';
  let quote = null;
  let hasToken = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && input[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

function normalizeCliToolName(rawName) {
  const name = String(rawName || '').trim();
  if (!name) return 'tool';
  return name
    .replace(/^mcp__drumaio__/i, '')
    .replace(/^drumaio__/i, '')
    .replace(/^drumaio:/i, '')
    .replace(/^drumaio_/i, '');
}

const BENIGN_STDERR_PATTERNS = [
  /^\[claude-code:unrecognized_model\]/i,
  /^Reading additional input from stdin\. Close stdin to start the turn\.$/i,
  /^Warning:\s*(Basic terminal detected|256-color support not detected)/i,
  /^Ripgrep is not available\./i,
  /^Loaded cached credentials\./i,
];

function filterBenignCliStderr(rawStderr) {
  return String(rawStderr || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !BENIGN_STDERR_PATTERNS.some((re) => re.test(line)))
    .join('\n');
}

function tryParseJsonString(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function extractContentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && typeof item.text === 'string') return item.text;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') {
    return content.text;
  }
  return '';
}

function formatPromptWithSystem(prompt, systemPrompt) {
  if (!systemPrompt || !systemPrompt.trim()) {
    return prompt;
  }
  return `[Drumaio Studio Instructions]\n${systemPrompt.trim()}\n[/Drumaio Studio Instructions]\n\n${prompt}`;
}

const WIN_CMD_META_RE = /([()\][%!^"`<>&|;, *?])/g;

function escapeWinCmdCommand(cmd) {
  return String(cmd || '').replace(/\//g, '\\').replace(WIN_CMD_META_RE, '^$1');
}

function escapeWinCmdArg(rawArg, doubleEscapeMetaChars = true) {
  // cmd.exe terminates commands on raw CR/LF; collapse newlines to spaces for .cmd/.bat shims.
  let arg = String(rawArg ?? '').replace(/\r?\n/g, ' ');
  arg = arg.replace(/(\\*)"/g, '$1$1\\"');
  arg = arg.replace(/(\\*)$/, '$1$1');
  arg = `"${arg}"`;
  arg = arg.replace(WIN_CMD_META_RE, '^$1');
  if (doubleEscapeMetaChars) {
    arg = arg.replace(WIN_CMD_META_RE, '^$1');
  }
  return arg;
}

function unwrapWindowsCmdShim(command, { env = process.env } = {}) {
  if (!command || !/\.cmd$/i.test(command) || !existsSync(command)) return null;
  let content = '';
  try {
    const stat = statSync(command);
    if (!stat.isFile() || stat.size > 4096) return null;
    content = readFileSync(command, 'utf8');
  } catch {
    return null;
  }
  const shimDir = dirname(command);

  // Direct .exe npm shim, e.g. "%dp0%\node_modules\@anthropic-ai\claude-code\bin\claude.exe" %*
  const exeMatch = content.match(/"(?:%~?dp0%?|%dp0%)[\\/]?([^"\r\n]+\.exe)"\s+%\*/i);
  if (exeMatch) {
    const rel = exeMatch[1].replace(/[\\/]+/g, join('a', 'b').includes('\\') ? '\\' : '/');
    const targetExe = resolvePath(shimDir, rel);
    if (existsSync(targetExe)) {
      return { command: targetExe, prefixArgs: [] };
    }
  }

  // Node .js/.cjs/.mjs npm shim, e.g. "%_prog%" "%dp0%\node_modules\pkg\cli.js" %*
  const jsMatch = content.match(
    /"%_prog%"\s+((?:--[^\s"]+\s+)*)"(?:%~?dp0%?|%dp0%)[\\/]?([^"\r\n]+\.(?:js|cjs|mjs))"\s+%\*/i,
  );
  if (jsMatch) {
    const nodeFlags = jsMatch[1] ? jsMatch[1].trim().split(/\s+/).filter(Boolean) : [];
    const rel = jsMatch[2].replace(/[\\/]+/g, join('a', 'b').includes('\\') ? '\\' : '/');
    const scriptPath = resolvePath(shimDir, rel);
    if (existsSync(scriptPath)) {
      const localNode = join(shimDir, 'node.exe');
      const nodeExec = existsSync(localNode)
        ? localNode
        : findCliInDirs('node', buildCliSearchDirs({ platform: 'win32', env }), 'win32', env) || 'node';
      return { command: nodeExec, prefixArgs: [...nodeFlags, scriptPath] };
    }
  }
  return null;
}

function decodeCliOutput(chunks, platform = process.platform) {
  const buf = Buffer.isBuffer(chunks) ? chunks : Buffer.concat(chunks || []);
  if (buf.length === 0) return '';
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    if (platform === 'win32') {
      try {
        return new TextDecoder('gbk').decode(buf);
      } catch {
        // Fallback to lossy UTF-8 below
      }
    }
    return buf.toString('utf8');
  }
}

function buildCliSpawnSpec(command, args, { platform = process.platform, env = process.env } = {}) {
  const isWinBatch = platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  if (!isWinBatch) {
    return {
      command,
      args,
      options: {},
    };
  }
  const unwrapped = unwrapWindowsCmdShim(command, { env });
  if (unwrapped) {
    return {
      command: unwrapped.command,
      args: [...unwrapped.prefixArgs, ...args],
      options: {},
    };
  }
  const escapedCmd = escapeWinCmdCommand(command);
  const escapedArgs = args.map((arg) => escapeWinCmdArg(arg, true));
  const shellCommand = [escapedCmd, ...escapedArgs].join(' ');
  return {
    command: env.ComSpec || env.COMSPEC || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${shellCommand}"`],
    options: { windowsVerbatimArguments: true },
  };
}

const WIN_CMD_MAX = 8000; // cmd.exe refuses lines above 8191 characters, and escaping makes a space four of them.

/** Use the first prompt that fits. Only Windows batch shims have a limit this low. */
function planCliSpawn(command, makeArgs, prompts, options) {
  for (const systemPrompt of prompts) {
    const spec = buildCliSpawnSpec(command, makeArgs(systemPrompt), options);
    if (!spec.options.windowsVerbatimArguments || [spec.command, ...spec.args].join(' ').length <= WIN_CMD_MAX) return spec;
  }
  throw new Error('This conversation is too long for the CLI on Windows. Start a new conversation, or use the API provider. / 对话太长，Windows 下无法传给该 CLI。请新建对话，或改用 API。');
}

const CLI_EFFORT_SUPPORT = Object.freeze({
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'],
  agy: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  opencode: ['minimal', 'low', 'medium', 'high', 'max'],
  custom: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  gemini: [],
  qwen: [],
  kimi: [],
  codebuddy: [],
  iflow: [],
  qodercli: [],
});
const CLAUDE_MODEL_ALIASES = Object.freeze([
  { id: 'sonnet', label: 'Claude Sonnet (alias)' },
  { id: 'opus', label: 'Claude Opus (alias)' },
  { id: 'haiku', label: 'Claude Haiku (alias)' },
]);
const GEMINI_CURATED_MODELS = Object.freeze([
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
]);
const ANSI_ESCAPE_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;
const MODEL_DISCOVERY_TTL_MS = 60_000;
const modelDiscoveryCache = new Map();

function stripAnsi(text) {
  return String(text || '').replace(ANSI_ESCAPE_RE, '');
}

function buildCliModelEffortArgs(preset, cliModel, cliEffort) {
  const model = String(cliModel || '').trim();
  const effort = String(cliEffort || '').trim().toLowerCase();
  const supportedEfforts = CLI_EFFORT_SUPPORT[preset] || [];
  const validEffort = effort && supportedEfforts.includes(effort) ? effort : '';
  const args = [];
  if (model) {
    if (preset === 'codex' || preset === 'opencode') {
      args.push('-m', model);
    } else {
      args.push('--model', model);
    }
  }
  if (validEffort) {
    if (preset === 'claude' || preset === 'agy') {
      args.push('--effort', validEffort);
    } else if (preset === 'codex') {
      args.push('-c', `model_reasoning_effort=${validEffort}`);
    } else if (preset === 'opencode') {
      args.push('--variant', validEffort);
    }
  }
  return args;
}

function injectArgsBeforePrompt(baseArgs, extraArgs, leadTokens = 0) {
  if (!extraArgs.length) return baseArgs;
  const idx = Math.max(leadTokens, baseArgs.length - 1);
  return [...baseArgs.slice(0, idx), ...extraArgs, ...baseArgs.slice(idx)];
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], {
        stdio: 'ignore',
        timeout: 3000,
        windowsHide: true,
      });
    } catch {
      // Ignore kill errors
    }
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // Ignore kill errors
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // Ignore if already exited
  }
}

function runCliProbeCommand(command, args, { timeoutMs = 4000, platform = process.platform, env = process.env } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    const stderrChunks = [];
    let stderrBytes = 0;
    let settled = false;
    let timer = null;
    let child = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    try {
      const spawnSpec = buildCliSpawnSpec(command, args, { platform, env });
      child = spawn(spawnSpec.command, spawnSpec.args, {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        ...(platform !== 'win32' ? { detached: true } : {}),
        ...spawnSpec.options,
      });
    } catch (error) {
      finish({ ok: false, stdout: '', stderr: '', error: error?.message || String(error) });
      return;
    }

    timer = setTimeout(() => {
      killProcessTree(child);
      const stderr = decodeCliOutput(stderrChunks, platform);
      finish({ ok: false, stdout, stderr, error: `Timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      if (stdout.length < 512_000) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      if (stderrBytes < 64_000) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        stderrChunks.push(buf);
        stderrBytes += buf.length;
      }
    });
    child.on('error', (error) => {
      const stderr = decodeCliOutput(stderrChunks, platform);
      finish({ ok: false, stdout, stderr, error: error?.message || String(error) });
    });
    child.on('close', (code) => {
      const stderr = decodeCliOutput(stderrChunks, platform);
      finish({
        ok: code === 0,
        stdout,
        stderr,
        ...(code === 0 ? {} : { error: stderr.trim() || `exit code ${code}` }),
      });
    });
  });
}

function readJsonFileSafe(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readTomlTopLevelModel(filePath) {
  try {
    const content = readFileSync(filePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (line.startsWith('[')) break;
      const match = line.match(/^model\s*=\s*["']([^"']+)["']/);
      if (match) return match[1].trim();
    }
  } catch {
    // Ignore missing/unreadable config
  }
  return '';
}

function resolveCliCommandForDiscovery(preset, explicitCommand, { platform, env, homeDir }) {
  const trimmed = String(explicitCommand || '').trim();
  if (trimmed) return trimmed;
  if (preset === 'custom') return '';
  const dirs = buildCliSearchDirs({ platform, env, homeDir });
  return findCliInDirs(preset, dirs, platform, env) || preset;
}

async function discoverCliModels(preset, options = {}) {
  const activePreset = String(preset || 'claude').trim() || 'claude';
  const explicitCommand = String(options.command || '').trim();
  const forceRefresh = Boolean(options.forceRefresh);
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const homeDir = options.homeDir !== undefined ? options.homeDir : homedir();
  const agyTimeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 10000;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 4000;
  const useCache = !forceRefresh && options.homeDir === undefined && options.env === undefined;
  const cacheKey = `${activePreset}|${explicitCommand}`;

  if (useCache) {
    const cached = modelDiscoveryCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < MODEL_DISCOVERY_TTL_MS) {
      return { ...cached.data, cached: true };
    }
  }

  const presetEfforts = [...(CLI_EFFORT_SUPPORT[activePreset] || [])];
  const supportsEffort = presetEfforts.length > 0;
  let result = {
    preset: activePreset,
    source: 'none',
    models: [],
    defaultModel: '',
    efforts: presetEfforts,
    supportsEffort,
    cached: false,
  };

  if (activePreset === 'codex') {
    const codexHome = env.CODEX_HOME || join(homeDir, '.codex');
    const cacheJson = readJsonFileSafe(join(codexHome, 'models_cache.json'));
    const defaultModel = readTomlTopLevelModel(join(codexHome, 'config.toml'));
    const rawModels = Array.isArray(cacheJson?.models) ? cacheJson.models : [];
    const models = rawModels
      .filter((m) => m && typeof m === 'object' && m.visibility !== 'hide' && typeof m.slug === 'string' && m.slug.trim())
      .map((m) => {
        const efforts = Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels
              .map((lvl) => (typeof lvl === 'string' ? lvl : lvl?.effort))
              .filter((e) => typeof e === 'string' && e.trim())
          : [];
        return {
          id: m.slug.trim(),
          label: typeof m.display_name === 'string' && m.display_name.trim() ? m.display_name.trim() : m.slug.trim(),
          efforts,
          ...(typeof m.context_window === 'number' && Number.isFinite(m.context_window) && m.context_window > 0
            ? { contextWindow: Math.round(m.context_window) }
            : {}),
          ...(typeof m.default_reasoning_level === 'string' && m.default_reasoning_level.trim()
            ? { defaultEffort: m.default_reasoning_level.trim() }
            : {}),
        };
      });
    const unionEfforts = [];
    for (const m of models) {
      for (const e of m.efforts || []) {
        if (!unionEfforts.includes(e)) unionEfforts.push(e);
      }
    }
    result = {
      preset: activePreset,
      source: models.length > 0 ? 'cache' : defaultModel ? 'config' : 'none',
      models: models.length > 0 ? models : defaultModel ? [{ id: defaultModel, label: defaultModel }] : [],
      defaultModel,
      efforts: unionEfforts.length > 0 ? unionEfforts : presetEfforts,
      supportsEffort: true,
      cached: false,
    };
  } else if (activePreset === 'agy') {
    const cmd = resolveCliCommandForDiscovery('agy', explicitCommand, { platform, env, homeDir });
    const enrichedEnv = options.env ? env : buildEnrichedCliEnv(env, platform);
    const probe = await runCliProbeCommand(cmd, ['models'], { timeoutMs: agyTimeoutMs, platform, env: enrichedEnv });
    if (probe.ok) {
      const seen = new Set();
      const models = [];
      for (const rawLine of stripAnsi(probe.stdout).split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || /^(INFO|WARN|DEBUG|ERROR|Fetching\b)/i.test(line)) continue;
        const tabIdx = line.indexOf('\t');
        const id = (tabIdx >= 0 ? line.slice(0, tabIdx) : line.split(/\s+/)[0]).trim();
        const label = (tabIdx >= 0 ? line.slice(tabIdx + 1) : id).trim() || id;
        if (!id || seen.has(id) || id.includes(' ')) continue;
        if (/^(usage|available|models|id|name)$/i.test(id)) continue;
        seen.add(id);
        models.push({ id, label });
      }
      result = {
        ...result,
        source: models.length > 0 ? 'command' : 'none',
        models,
      };
    } else {
      result = { ...result, error: probe.error || 'Failed to list agy models' };
    }
  } else if (activePreset === 'opencode') {
    const cmd = resolveCliCommandForDiscovery('opencode', explicitCommand, { platform, env, homeDir });
    const enrichedEnv = options.env ? env : buildEnrichedCliEnv(env, platform);
    const probe = await runCliProbeCommand(cmd, ['models'], { timeoutMs, platform, env: enrichedEnv });
    if (probe.ok) {
      const seen = new Set();
      const models = [];
      for (const rawLine of stripAnsi(probe.stdout).split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || /^(INFO|WARN|DEBUG|ERROR|service=)/i.test(line)) continue;
        if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:/-]+$/.test(line)) continue;
        if (seen.has(line)) continue;
        seen.add(line);
        models.push({ id: line, label: line });
        if (models.length >= 200) break;
      }
      result = {
        ...result,
        source: models.length > 0 ? 'command' : 'none',
        models,
      };
    } else {
      result = { ...result, error: probe.error || 'Failed to list opencode models' };
    }
  } else if (activePreset === 'claude') {
    const cfg = readJsonFileSafe(join(homeDir, '.claude', 'settings.json'));
    const defaultModel = typeof cfg?.model === 'string' ? cfg.model.trim() : '';
    const models = [];
    const seen = new Set();
    if (defaultModel) {
      seen.add(defaultModel);
      models.push({ id: defaultModel, label: `${defaultModel} (configured)` });
    }
    for (const item of CLAUDE_MODEL_ALIASES) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        models.push({ ...item });
      }
    }
    result = {
      ...result,
      source: 'preset',
      models,
      defaultModel,
    };
  } else if (activePreset === 'gemini') {
    const cfg = readJsonFileSafe(join(homeDir, '.gemini', 'settings.json'));
    const defaultModel = typeof cfg?.model === 'string'
      ? cfg.model.trim()
      : typeof cfg?.model?.name === 'string'
        ? cfg.model.name.trim()
        : '';
    const models = [];
    const seen = new Set();
    if (defaultModel) {
      seen.add(defaultModel);
      models.push({ id: defaultModel, label: `${defaultModel} (configured)` });
    }
    for (const item of GEMINI_CURATED_MODELS) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        models.push({ ...item });
      }
    }
    result = {
      ...result,
      source: defaultModel ? 'config' : 'preset',
      models,
      defaultModel,
    };
  }

  if (useCache && !result.error) {
    modelDiscoveryCache.set(cacheKey, { ts: Date.now(), data: result });
  }
  return result;
}

const CLI_USAGE_CACHE_TTL_MS = 60_000;
const cliUsageCache = new Map();

function clampPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function readFileTailUtf8(filePath, maxBytes = 512 * 1024) {
  const st = statSync(filePath);
  if (st.size <= maxBytes) {
    return readFileSync(filePath, 'utf8');
  }
  const fd = openSync(filePath, 'r');
  try {
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, start);
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function collectRecentJsonlFiles(rootDir, limit = 10) {
  const files = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        try {
          files.push({ path: full, mtimeMs: statSync(full).mtimeMs });
        } catch {
          // skip unreadable file
        }
      }
    }
  }
  return files.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
}

function formatWindowMinutesLabel(minutes, fallback) {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return fallback;
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function parseCodexWindow(raw, fallbackLabel) {
  if (!raw || typeof raw !== 'object') return null;
  const used = clampPercent(raw.used_percent);
  const resetsAt =
    typeof raw.resets_at === 'number' && Number.isFinite(raw.resets_at) && raw.resets_at > 0
      ? new Date(raw.resets_at * 1000).toISOString()
      : undefined;
  return {
    label: formatWindowMinutesLabel(raw.window_minutes, fallbackLabel),
    usedPercent: used,
    remainingPercent: 100 - used,
    ...(typeof raw.window_minutes === 'number' && raw.window_minutes > 0 ? { windowMinutes: raw.window_minutes } : {}),
    ...(resetsAt ? { resetsAt } : {}),
  };
}

function readCodexLocalUsage(codexHome) {
  const files = collectRecentJsonlFiles(join(codexHome, 'sessions'), 10);
  for (const item of files) {
    let text = '';
    try {
      text = readFileTailUtf8(item.path);
    } catch {
      continue;
    }
    const lines = text.trim().split(/\r?\n/).reverse();
    for (const line of lines) {
      if (!line.includes('rate_limits')) continue;
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      const rl = parsed?.payload?.rate_limits || parsed?.rate_limits;
      if (!rl || typeof rl !== 'object') continue;
      const windows = [];
      const primary = parseCodexWindow(rl.primary, '5h');
      const secondary = parseCodexWindow(rl.secondary, '7d');
      if (primary) windows.push(primary);
      if (secondary) windows.push(secondary);
      if (!windows.length && !rl.plan_type && !rl.credits) continue;
      let credits;
      if (rl.credits?.unlimited) credits = 'unlimited';
      else if (rl.credits?.has_credits && rl.credits.balance !== undefined && rl.credits.balance !== null) {
        credits = String(rl.credits.balance);
      }
      return {
        source: 'session',
        ...(typeof rl.plan_type === 'string' && rl.plan_type.trim() ? { plan: rl.plan_type.trim() } : {}),
        ...(credits ? { credits } : {}),
        windows,
        stats: [],
        updatedAt: typeof parsed?.timestamp === 'string' ? parsed.timestamp : new Date(item.mtimeMs).toISOString(),
      };
    }
  }
  return null;
}

function parseAgyUsageOutput(stdout) {
  const windows = [];
  for (const rawLine of stripAnsi(stdout).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes('\t')) continue;
    const cols = line.split('\t').map((c) => c.trim());
    if (cols.length < 3) continue;
    const [group, label, pctRaw, resetRaw] = cols;
    const m = pctRaw.match(/^(\d+(?:\.\d+)?)\s*%$/);
    if (!m) continue;
    const pct = clampPercent(Number(m[1]));
    const isRemaining = /remaining/i.test(label);
    const remainingPercent = isRemaining ? pct : 100 - pct;
    const usedPercent = 100 - remainingPercent;
    const windowMinutes = /five\s*hour|5\s*h/i.test(label) ? 300 : /week|7\s*d/i.test(label) ? 10080 : undefined;
    windows.push({
      group,
      label: /five\s*hour|5\s*h/i.test(label) ? '5h' : /week|7\s*d/i.test(label) ? '7d' : label,
      remainingPercent,
      usedPercent,
      ...(windowMinutes ? { windowMinutes } : {}),
      ...(resetRaw ? { resetsAt: resetRaw } : {}),
    });
  }
  return windows;
}

function parseOpenCodeStatsOutput(stdout) {
  const wanted = new Set(['Sessions', 'Messages', 'Total Cost', 'Avg Cost/Day', 'Input', 'Output', 'Cache Read', 'Cache Write']);
  const stats = [];
  for (const rawLine of stripAnsi(stdout).split(/\r?\n/)) {
    const match = rawLine.match(/[│|]\s*([A-Za-z][A-Za-z /]+?)\s{2,}([^\s│|]+)\s*[│|]/);
    if (!match) continue;
    const label = match[1].trim();
    const value = match[2].trim();
    if (wanted.has(label) && value) {
      stats.push({ label, value });
    }
  }
  return stats;
}

function readClaudeStatsCache(homeDir) {
  const statsPath = join(homeDir, '.claude', 'stats-cache.json');
  const data = readJsonFileSafe(statsPath);
  if (!data || typeof data !== 'object') return null;
  const stats = [];
  if (typeof data.totalSessions === 'number') stats.push({ label: 'Sessions', value: String(data.totalSessions) });
  if (typeof data.totalMessages === 'number') stats.push({ label: 'Messages', value: String(data.totalMessages) });
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let costUSD = 0;
  if (data.modelUsage && typeof data.modelUsage === 'object') {
    for (const usage of Object.values(data.modelUsage)) {
      if (!usage || typeof usage !== 'object') continue;
      inputTokens += Number(usage.inputTokens) || 0;
      outputTokens += Number(usage.outputTokens) || 0;
      cacheReadTokens += Number(usage.cacheReadInputTokens) || 0;
      costUSD += Number(usage.costUSD) || 0;
    }
  }
  if (inputTokens > 0) stats.push({ label: 'Input', value: String(inputTokens) });
  if (outputTokens > 0) stats.push({ label: 'Output', value: String(outputTokens) });
  if (cacheReadTokens > 0) stats.push({ label: 'Cache Read', value: String(cacheReadTokens) });
  if (costUSD > 0) stats.push({ label: 'Cost', value: `$${costUSD.toFixed(2)}` });
  if (stats.length === 0) return null;
  return {
    source: 'cache',
    windows: [],
    stats,
    ...(typeof data.lastComputedDate === 'string' && data.lastComputedDate.trim() ? { updatedAt: data.lastComputedDate.trim() } : {}),
    hint: 'claude /usage',
  };
}

/**
 * Read local/documented CLI subscription quota or usage statistics without reading credentials.
 */
async function readCliUsage(preset, options = {}) {
  const activePreset = String(preset || 'claude').trim() || 'claude';
  const explicitCommand = String(options.command || '').trim();
  const forceRefresh = Boolean(options.forceRefresh);
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const homeDir = options.homeDir !== undefined ? options.homeDir : homedir();
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 8000;
  const runProbe = options.runProbe || runCliProbeCommand;
  const useCache = !forceRefresh && options.homeDir === undefined && options.env === undefined && !options.runProbe;
  const cacheKey = `${activePreset}|${explicitCommand}`;

  if (useCache) {
    const cached = cliUsageCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CLI_USAGE_CACHE_TTL_MS) {
      return { ...cached.data, cached: true };
    }
  }

  let result = {
    preset: activePreset,
    source: 'none',
    windows: [],
    stats: [],
    cached: false,
  };

  if (activePreset === 'codex') {
    const codexHome = env.CODEX_HOME || join(homeDir, '.codex');
    const local = readCodexLocalUsage(codexHome);
    if (local) {
      result = { ...result, ...local };
    } else {
      result = { ...result, hint: 'codex /status' };
    }
  } else if (activePreset === 'agy') {
    const cmd = resolveCliCommandForDiscovery('agy', explicitCommand, { platform, env, homeDir });
    const enrichedEnv = options.env ? env : buildEnrichedCliEnv(env, platform);
    const agyTimeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 15000;
    const probe = await runProbe(cmd, ['usage'], { timeoutMs: agyTimeoutMs, platform, env: enrichedEnv });
    if (probe.ok) {
      const windows = parseAgyUsageOutput(probe.stdout);
      result = windows.length > 0
        ? { ...result, source: 'command', windows, updatedAt: new Date().toISOString() }
        : { ...result, hint: 'agy /usage' };
    } else {
      result = { ...result, error: probe.error || 'Failed to read agy usage', hint: 'agy /usage' };
    }
  } else if (activePreset === 'opencode') {
    const cmd = resolveCliCommandForDiscovery('opencode', explicitCommand, { platform, env, homeDir });
    const enrichedEnv = options.env ? env : buildEnrichedCliEnv(env, platform);
    const probe = await runProbe(cmd, ['stats', '--pure', '--days', '7'], { timeoutMs, platform, env: enrichedEnv });
    if (probe.ok) {
      const stats = parseOpenCodeStatsOutput(probe.stdout);
      result = stats.length > 0
        ? { ...result, source: 'command', stats, updatedAt: new Date().toISOString(), hint: '7d stats' }
        : { ...result, hint: 'opencode stats' };
    } else {
      result = { ...result, error: probe.error || 'Failed to read opencode stats', hint: 'opencode stats' };
    }
  } else if (activePreset === 'claude') {
    const cachedStats = readClaudeStatsCache(homeDir);
    if (cachedStats) {
      result = { ...result, ...cachedStats };
    } else {
      result = { ...result, hint: 'claude /usage' };
    }
  } else if (activePreset === 'gemini') {
    result = { ...result, hint: '/stats' };
  }

  if (useCache && !result.error) {
    cliUsageCache.set(cacheKey, { ts: Date.now(), data: result });
  }
  return result;
}

function resolvePresetArgs(preset, cliArgs, prompt, mcpConfigPath, options = {}) {
  const rawArgs = typeof cliArgs === 'string' ? cliArgs.trim() : '';
  const cliModel = String(options.cliModel || '').trim();
  const cliEffort = String(options.cliEffort || '').trim().toLowerCase();
  const isTemplate =
    Boolean(rawArgs) &&
    (preset === 'custom' || /\{\{(prompt|mcpConfig|model|effort)\}\}/.test(rawArgs));
  if (isTemplate) {
    return splitCliArgs(rawArgs).map((token) =>
      token
        .replaceAll('{{prompt}}', prompt)
        .replaceAll('{{mcpConfig}}', mcpConfigPath)
        .replaceAll('{{model}}', cliModel)
        .replaceAll('{{effort}}', cliEffort),
    );
  }
  const extraTokens = rawArgs ? splitCliArgs(rawArgs) : [];
  const modelEffortArgs = buildCliModelEffortArgs(preset, cliModel, cliEffort);
  const systemPrompt = options.systemPrompt || '';
  switch (preset) {
    case 'claude': {
      const args = options.promptViaStdin ? ['-p'] : ['-p', prompt];
      args.push(
        '--permission-mode',
        'dontAsk',
        '--tools',
        '',
        '--allowedTools',
        'mcp__drumaio__*',
        '--strict-mcp-config',
        '--mcp-config',
        mcpConfigPath,
        '--no-session-persistence',
        '--output-format',
        'stream-json',
        '--verbose',
        '--include-partial-messages',
      );
      if (options.systemPromptFile) {
        args.push('--append-system-prompt-file', options.systemPromptFile);
      } else if (systemPrompt.trim()) {
        args.push('--append-system-prompt', systemPrompt.trim());
      }
      return [...args, ...modelEffortArgs, ...extraTokens];
    }
    case 'codex': {
      const tomlStr = (v) => JSON.stringify(String(v));
      const mcpEntry = options.mcpServerEntry;
      const args = [
        'exec',
        '--skip-git-repo-check',
        '--ephemeral',
        '--json',
        '-s',
        'read-only',
      ];
      if (mcpEntry) {
        const envPairs = Object.entries(mcpEntry.env || {})
          .map(([k, v]) => `${tomlStr(k)} = ${tomlStr(v)}`)
          .join(', ');
        args.push(
          '-c',
          `mcp_servers.drumaio.command=${tomlStr(mcpEntry.command)}`,
          '-c',
          `mcp_servers.drumaio.args=[${(mcpEntry.args || []).map(tomlStr).join(', ')}]`,
          '-c',
          `mcp_servers.drumaio.env={ ${envPairs} }`,
          '-c',
          'mcp_servers.drumaio.enabled=true',
        );
      }
      args.push(formatPromptWithSystem(prompt, systemPrompt));
      return injectArgsBeforePrompt(args, [...modelEffortArgs, ...extraTokens], 1);
    }
    case 'agy':
      return [
        '-p',
        prompt,
        '--output-format',
        'stream-json',
        '--dangerously-skip-permissions',
        '--disable-slash-commands',
        ...modelEffortArgs,
        ...extraTokens,
      ];
    case 'gemini':
      return [
        '-p',
        formatPromptWithSystem(prompt, systemPrompt),
        '-o',
        'stream-json',
        '--allowed-mcp-server-names',
        'drumaio',
        '--skip-trust',
        ...modelEffortArgs,
        ...extraTokens,
      ];
    case 'opencode':
      return injectArgsBeforePrompt(
        ['run', '--format', 'json', formatPromptWithSystem(prompt, systemPrompt)],
        [...modelEffortArgs, ...extraTokens],
        1,
      );
    case 'qwen':
      return [
        '-p',
        formatPromptWithSystem(prompt, systemPrompt),
        '--output-format',
        'stream-json',
        '--allowed-mcp-server-names',
        'drumaio',
        '--yolo',
        ...modelEffortArgs,
        ...extraTokens,
      ];
    case 'kimi':
      return [
        '--print',
        '--output-format',
        'stream-json',
        '--mcp-config-file',
        mcpConfigPath,
        '-p',
        formatPromptWithSystem(prompt, systemPrompt),
        ...modelEffortArgs,
        ...extraTokens,
      ];
    case 'codebuddy': {
      const args = [
        '-p',
        prompt,
        '--permission-mode',
        'dontAsk',
        '--allowedTools',
        'mcp__drumaio__*',
        '--mcp-config',
        mcpConfigPath,
        '--output-format',
        'stream-json',
        '--verbose',
      ];
      if (systemPrompt.trim()) {
        args.push('--append-system-prompt', systemPrompt.trim());
      }
      return [...args, ...modelEffortArgs, ...extraTokens];
    }
    case 'iflow':
      return [
        '-p',
        formatPromptWithSystem(prompt, systemPrompt),
        '--yolo',
        ...modelEffortArgs,
        ...extraTokens,
      ];
    case 'qodercli':
      return [
        '-p',
        formatPromptWithSystem(prompt, systemPrompt),
        '--output-format',
        'stream-json',
        '--yolo',
        ...modelEffortArgs,
        ...extraTokens,
      ];
    case 'custom':
    default:
      return [...modelEffortArgs, ...extraTokens, prompt];
  }
}

function createCliStreamParser({ runId, emit }) {
  let buffer = '';
  let streamedText = '';
  let finalResultText = '';
  let plainFallbackText = '';
  let streamError = '';
  let sawStreamTextDelta = false;
  let sawStructuredEvent = false;
  let lastStatus = '';
  const toolNamesById = new Map();
  const emittedToolCalls = new Set();
  const emittedToolResults = new Set();

  function emitStatus(nextStatus) {
    if (!nextStatus || lastStatus === nextStatus) return;
    lastStatus = nextStatus;
    emit({ runId, type: 'status', status: nextStatus });
  }

  function emitToolCallOnce(callId, rawToolName, args) {
    const tool = normalizeCliToolName(rawToolName);
    const key = callId ? String(callId) : `${tool}:${emittedToolCalls.size}`;
    if (callId) {
      toolNamesById.set(String(callId), tool);
    }
    if (emittedToolCalls.has(key)) return tool;
    emittedToolCalls.add(key);
    emitStatus('calling-tool');
    emit({
      runId,
      type: 'tool-call',
      ...(callId ? { callId: String(callId) } : {}),
      tool,
      args: args && typeof args === 'object' ? args : {},
    });
    return tool;
  }

  function emitToolResultOnce(callId, rawToolName, ok, payload) {
    const lookupTool = callId ? toolNamesById.get(String(callId)) : '';
    const tool = lookupTool || normalizeCliToolName(rawToolName);
    const key = callId ? String(callId) : `${tool}:${emittedToolResults.size}`;
    if (emittedToolResults.has(key)) return;
    emittedToolResults.add(key);
    emit({
      runId,
      type: 'tool-result',
      ...(callId ? { callId: String(callId) } : {}),
      tool,
      ok: Boolean(ok),
      ...(ok ? { result: payload } : { error: typeof payload === 'string' ? payload : JSON.stringify(payload ?? 'Tool failed') }),
    });
    emitStatus('running');
  }

  function appendDelta(text) {
    if (!text) return;
    emitStatus('streaming');
    streamedText += text;
    emit({ runId, type: 'assistant-delta', text });
  }

  function handleJsonEvent(obj) {
    if (!obj || typeof obj !== 'object') {
      return false;
    }

    // 0. Antigravity CLI (`agy --output-format stream-json`, keyed by `event`)
    if (typeof obj.event === 'string') {
      sawStructuredEvent = true;
      if (obj.event === 'init') {
        emitStatus('running');
        return true;
      }
      if (obj.event === 'step_update' && obj.step_update && typeof obj.step_update === 'object') {
        const step = obj.step_update;
        const stepType = step.step_type;
        const state = String(step.state || '').toUpperCase();
        if (stepType === 'agent_response') {
          if (typeof step.text_delta === 'string' && step.text_delta) {
            sawStreamTextDelta = true;
            appendDelta(step.text_delta);
          } else if (state === 'ACTIVE') {
            emitStatus('thinking');
          }
          return true;
        }
        if (stepType === 'tool') {
          const info = step.tool_info && typeof step.tool_info === 'object' ? step.tool_info : {};
          const rawToolName = step.tool_name || info.name || '';
          const params = info.parameters && typeof info.parameters === 'object' ? info.parameters : {};
          const isMcpCall = rawToolName === 'call_mcp_tool' && typeof params.ToolName === 'string';
          const effectiveTool = isMcpCall ? params.ToolName : rawToolName;
          const effectiveArgs = isMcpCall ? (params.Arguments || {}) : params;
          const callId = step.step_index !== undefined ? `agy-step-${step.step_index}` : undefined;
          emitToolCallOnce(callId, effectiveTool, effectiveArgs);
          if (state === 'DONE' || state === 'ERROR' || state === 'FAILED' || step.error || info.error) {
            const ok = state === 'DONE' && !step.error && !info.error;
            const rawPayload = ok
              ? (info.output ?? '')
              : (step.error || info.error || info.output || 'Tool failed');
            emitToolResultOnce(
              callId,
              effectiveTool,
              ok,
              ok ? tryParseJsonString(rawPayload) : String(rawPayload),
            );
          }
          return true;
        }
        return true;
      }
      if (obj.event === 'result' && obj.result && typeof obj.result === 'object') {
        const res = obj.result;
        const status = String(res.status || '').toUpperCase();
        if (status && status !== 'SUCCESS') {
          streamError =
            (typeof res.error === 'string' && res.error) ||
            res.error?.message ||
            res.message ||
            streamError ||
            `Antigravity CLI failed (${status})`;
        } else if (typeof res.response === 'string' && res.response) {
          finalResultText = res.response.trim();
        }
        return true;
      }
      if (obj.event === 'error') {
        streamError =
          obj.error?.message ||
          (typeof obj.error === 'string' ? obj.error : '') ||
          (typeof obj.message === 'string' ? obj.message : '') ||
          streamError ||
          'Antigravity CLI error';
        return true;
      }
      return true;
    }

    // 0b. Kimi CLI --output-format stream-json (JSONL messages keyed by `role`)
    if (typeof obj.role === 'string' && typeof obj.type !== 'string') {
      sawStructuredEvent = true;
      if (obj.role === 'assistant') {
        if (Array.isArray(obj.tool_calls)) {
          for (const call of obj.tool_calls) {
            if (!call || typeof call !== 'object') continue;
            const fn = call.function && typeof call.function === 'object' ? call.function : {};
            const rawName = fn.name || call.name || '';
            const rawArgs = fn.arguments !== undefined ? tryParseJsonString(fn.arguments) : call.arguments;
            emitToolCallOnce(call.id, rawName, rawArgs);
          }
        }
        const text = extractContentText(obj.content);
        if (text) {
          appendDelta(streamedText ? `\n${text}` : text);
        }
        return true;
      }
      if (obj.role === 'tool') {
        const text = extractContentText(obj.content);
        const ok = !obj.is_error;
        emitToolResultOnce(
          obj.tool_call_id || obj.id,
          obj.name || '',
          ok,
          ok ? tryParseJsonString(text) : text || 'Tool failed',
        );
        return true;
      }
      // Ignore trailing session/meta hints (e.g. role: "meta")
      return true;
    }

    if (typeof obj.type !== 'string') {
      return false;
    }
    sawStructuredEvent = true;

    // Kimi trailing meta frames that include both role="meta" and type="session.*"
    if (obj.role === 'meta') {
      return true;
    }

    // 1. Claude Code stream-json
    if (obj.type === 'system') {
      if (obj.subtype === 'init') {
        emitStatus('running');
      }
      return true;
    }

    if (obj.type === 'stream_event' && obj.event && typeof obj.event === 'object') {
      const ev = obj.event;
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'thinking') {
        emitStatus('thinking');
      } else if (ev.type === 'content_block_delta' && ev.delta) {
        if (ev.delta.type === 'thinking_delta') {
          emitStatus('thinking');
        } else if (ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string') {
          sawStreamTextDelta = true;
          appendDelta(ev.delta.text);
        }
      }
      return true;
    }

    if (obj.type === 'assistant' && Array.isArray(obj.message?.content)) {
      for (const block of obj.message.content) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'tool_use') {
          emitToolCallOnce(block.id, block.name, block.input);
        } else if (block.type === 'text' && typeof block.text === 'string' && !sawStreamTextDelta) {
          appendDelta(block.text);
        }
      }
      return true;
    }

    if (obj.type === 'user' && Array.isArray(obj.message?.content)) {
      for (const block of obj.message.content) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'tool_result') {
          const text = extractContentText(block.content);
          const parsed = block.is_error ? text : tryParseJsonString(text);
          emitToolResultOnce(block.tool_use_id, '', !block.is_error, parsed);
        }
      }
      return true;
    }

    // 2. Codex exec --json
    if (obj.type === 'thread.started' || obj.type === 'turn.started') {
      emitStatus('running');
      return true;
    }
    if (obj.type === 'turn.completed') {
      return true;
    }
    if (obj.type === 'turn.failed') {
      streamError = obj.error?.message || obj.message || streamError || 'CLI turn failed';
      return true;
    }
    if ((obj.type === 'item.started' || obj.type === 'item.updated' || obj.type === 'item.completed') && obj.item) {
      const item = obj.item;
      if (item.type === 'reasoning') {
        emitStatus('thinking');
      } else if (item.type === 'mcp_tool_call') {
        const rawTool = item.tool || item.tool_name || item.name || '';
        const args = item.arguments || item.input || {};
        emitToolCallOnce(item.id, rawTool, args);
        if (obj.type === 'item.completed') {
          const ok = item.status !== 'failed' && !item.error;
          const payload = ok
            ? tryParseJsonString(item.result ?? item.output)
            : (item.error?.message || item.error || 'Tool call failed');
          emitToolResultOnce(item.id, rawTool, ok, payload);
        }
      } else if (item.type === 'agent_message' && obj.type === 'item.completed') {
        const text = typeof item.text === 'string' ? item.text : typeof item.message === 'string' ? item.message : '';
        if (text) {
          appendDelta(streamedText ? `\n${text}` : text);
        }
      }
      return true;
    }

    // 3. Gemini CLI -o stream-json
    if (obj.type === 'init') {
      emitStatus('running');
      return true;
    }
    if (obj.type === 'message' && obj.role === 'assistant' && typeof obj.content === 'string') {
      appendDelta(obj.content);
      return true;
    }
    if (obj.type === 'tool_use') {
      // Both Gemini (tool_id/tool_name/parameters) and OpenCode (part.callID/part.tool/part.state)
      if (obj.part && typeof obj.part === 'object') {
        const part = obj.part;
        const callId = part.callID || part.id;
        const rawTool = part.tool || part.name || '';
        const state = part.state && typeof part.state === 'object' ? part.state : {};
        emitToolCallOnce(callId, rawTool, state.input);
        if (state.status === 'completed' || state.status === 'error') {
          const ok = state.status !== 'error';
          const payload = ok
            ? tryParseJsonString(state.output)
            : (state.error || state.output || 'Tool failed');
          emitToolResultOnce(callId, rawTool, ok, payload);
        }
      } else {
        emitToolCallOnce(obj.tool_id || obj.id, obj.tool_name || obj.name, obj.parameters || obj.input);
      }
      return true;
    }
    if (obj.type === 'tool_result') {
      const ok = obj.status !== 'error' && !obj.is_error;
      const rawOut = obj.output ?? extractContentText(obj.content);
      emitToolResultOnce(obj.tool_id || obj.id, obj.tool_name || '', ok, ok ? tryParseJsonString(rawOut) : String(rawOut || 'Tool failed'));
      return true;
    }

    // 4. OpenCode run --format json text part
    if (obj.type === 'text' && obj.part && typeof obj.part.text === 'string') {
      appendDelta(obj.part.text);
      return true;
    }

    // 5. Shared result / error frames (Claude, Gemini, Codex, OpenCode)
    if (obj.type === 'result') {
      const isErr = Boolean(obj.is_error || obj.subtype === 'error' || obj.status === 'error');
      if (isErr) {
        const errFromArr = Array.isArray(obj.errors) ? obj.errors.filter(Boolean).join('; ') : '';
        streamError =
          (typeof obj.result === 'string' && obj.result.trim()) ||
          obj.error?.message ||
          (typeof obj.error === 'string' ? obj.error : '') ||
          errFromArr ||
          streamError ||
          'CLI returned an error';
      } else if (typeof obj.result === 'string' && obj.result) {
        finalResultText = obj.result;
      }
      return true;
    }
    if (obj.type === 'error') {
      streamError =
        obj.error?.message ||
        (typeof obj.error === 'string' ? obj.error : '') ||
        (typeof obj.message === 'string' ? obj.message : '') ||
        streamError ||
        'CLI error';
      return true;
    }

    return true;
  }

  function processLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (handleJsonEvent(parsed)) {
          return;
        }
      } catch {
        // Fall through to plain-text handling
      }
    }
    plainFallbackText += (plainFallbackText ? '\n' : '') + line;
    emit({ runId, type: 'assistant-delta', text: line + '\n' });
  }

  return {
    feed(chunk) {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        processLine(line);
      }
    },
    flush() {
      if (buffer.trim()) {
        processLine(buffer.replace(/\r$/, ''));
      }
      buffer = '';
    },
    getSummary() {
      const text = finalResultText || streamedText || plainFallbackText;
      return {
        text,
        streamError,
        sawStructuredEvent,
      };
    },
  };
}

function resolveStdioScriptPath(codeRoot, isPackaged) {
  const builtPath = join(codeRoot, 'build', 'mcp-stdio.cjs');
  const devPath = join(codeRoot, 'desktop', 'mcp-stdio.cjs');
  if (isPackaged || existsSync(builtPath)) {
    return builtPath;
  }
  return devPath;
}

/** `compact` leaves out what the MCP tool list already describes, and names active skills instead of quoting them. */
async function buildSystemPrompt(activeSkills, skillsManager, { compact = false } = {}) {
  if (compact) {
    const skills = Array.isArray(activeSkills) && activeSkills.length ? [`Active skills: ${activeSkills.join(', ')}. Read each with read_skill before you start.`] : [];
    return [
      'You are the built-in AI assistant for Drumaio Studio, a drum score workbench connected live via the drumaio MCP server. Use its tools for everything; no filesystem or shell tools are needed. The app handles approval and Undo.',
      'Keep rational tuplets exact. Never overwrite tuplet-covered cells with grid hits.',
      'Proofreading levels: read_skill "arrangement-proofreading" or "exact-restoration" when asked for one. For a whole-song transcription, read_skill "drum-transcription-method". You choose the tools, order and depth. Tool calls are not limited.',
      'Do not present a guess as something you saw or heard, and do not discard notes just to clear a finding. State what you inferred and could not verify.',
      ...skills,
    ].join('\n\n');
  }
  const sections = [
    'You are the built-in AI assistant for Drumaio Studio, a bilingual drum score workbench connected live via the drumaio MCP server.',
    'You have full control over the entire Drumaio Studio workbench via drumaio MCP tools — no filesystem or shell tools are needed or available (Drumaio Studio automatically handles user approval prompts and Undo history).',
    'Library & Transcription: list_songs, get_song (long songs > 24 bars return compact lossless sparseBars; pass 0-based startBar/endBar for dense slices, and source:"live" for the open song with unsaved edits), get_song_media (inventory of cropped bar images, full score, original video/audio/PDF paths & stems inside DRUMAIO_DATA_DIR), get_bar_images (returns multimodal image blocks for up to 8 1-based bars plus timestamps and sparse hits), get_song_media_excerpt (extracts video frames and/or audio clip excerpts for a bar/time range and returns original video/audio/stem paths so you can decide whether to process them directly), get_capabilities, list_rhythm_packs, create_draft_song (blank or built-in rhythmId), open_song, rename_song, delete_song, restore_song_original, fetch_video_url, get_job_status, process_video, align_song_tempo, check_score (playability, structure, fills, verified fixes), compare_score_audio (written strokes against separated stems), suggest_sticking, simplify_score, get_bar_spectrogram (image of an excerpt with written strokes marked), analyze_timbre (attack, decay and brightness of each written stroke), match_groove (closest built-in patterns by style), review_layers (show, solo and mark layers), convert_song_info, export_song (writes to DRUMAIO_DATA_DIR/exports/), manage_stems, and manage_lan_share.',
    'Live Score Editing (undoable): edit_cells (single-bar or multi-bar barEdits, up to 128 cells/call; state 0=off, 1=normal, 2=ghost, 3=flam/grace, 4-6=32nd, 7-9=ghost 32nd, 10=accent, 11-13=accent 32nd, 14=roll), copy_bars (duplicate/overwrite bar ranges), edit_bar_bpm, edit_bar_meter (global or per-bar odd/compound meters), insert_bar, delete_bar, set_tempo, set_groove_feel, edit_tuplet (supports graceDrums flams, sticking, and restoreNotes), edit_techniques (snare-rimshot, snare-cross-stick, ride-bell, hihat-pedal, hihat-half, cymbal-choke), edit_sticking (R/L/r/l), edit_dynamics (crescendo/diminuendo), edit_score_layout (scoreTitle/subtitle/author/systemBreaks/sectionMarks/sourceTempo/trimToDrums), save_current_song, undo_editor, and redo_editor.',
    'Playback, Practice, Sounds & View: get_workbench_state, set_playback (play/pause/stop/toggle, position, auditionBar, playRate 0.25-2x, drumVolume, backingVolume, listenFocus kick/snare/toms/cymbals), configure_practice (loopRange, metronome, subdivisions, countIn, gap, speedLadder, queue, backingStem), configure_drum_kit (listCatalog, switch kit rock/jazz/funk/vintage/etc., per-drum variants, drumMix volumes/colors, preview), and control_workbench_view (notation/naturalSpacing/source/labels/barsPerRow/theme/lang/selectCell/goHome/openModal including performance PDF & 1080p MP4 recording).',
    'Video/URL transcription workflow: when the user gives a Bilibili or YouTube link via fetch_video_url, prefer a clean human-readable song title or omit `name` so Drumaio Studio auto-resolves the video title — never use a raw BV/video ID as the song name unless requested. Downloading and OMR/ADT transcription run asynchronously in the background and typically take 1–3 minutes; monitor progress with get_job_status(name, waitSeconds=15, sinceStage, sincePct) until done=true instead of repeatedly calling list_songs or calling get_song before completion, and do not give up while pct is advancing. Once done=true, open or inspect the song with open_song / get_song.',
    'Follow DMO lossless rational-time and tuplet invariants: never round rational tuplets or overwrite tuplet-covered cells with straight grid hits. Inspect workbench state and relevant built-in skills (list_skills / read_skill) before complex workflows.',
    'Transcription has three levels: the machine level already ran at import; "arrangement-proofreading" judges the chart as music; "exact-restoration" settles every disputed stroke with get_bar_evidence, edits and judge_strokes. Read the matching skill when asked for a level. The skill "drum-transcription-method" holds a proven order for whole-song transcription (clock, structure, then one layer at a time across the song) and the meaning of each check. Read it for a full transcription or a large review. For a small or specific request, act directly. You choose the tools, order and depth, may combine or skip steps, and may work differently when the material calls for it.',
    'Two things protect the user, whatever method you choose: do not present a guess as something you saw or heard, and do not discard notes just to clear a finding. check_score, compare_score_audio, analyze_timbre and match_groove mark places to inspect. State what you inferred and what you could not verify.',
    'There is no limit on the number of tool calls. For long work, save with save_current_song at natural points when the user asked for the result to be kept, and continue until the request is finished.',
    'When proofreading or verifying a score against its source, get_song_media shows what evidence exists; get_bar_images shows printed bars; get_song_media_excerpt returns frames, and audio when includeAudioBase64 is true.',
    'You also own full workspace UI customization via get_ui_spec, patch_ui_spec, list_ui_history, rollback_ui_spec, and reset_ui_spec: you can set layout density, customize any CSS theme token (--*), insert widgets/panels/buttons/metrics/toggles/sliders or sandboxed HTML widgets into slots, hide non-protected controls, and bind custom macros or shortcuts directly from natural-language user requests.',
  ];

  if (skillsManager && typeof skillsManager.readSkill === 'function' && Array.isArray(activeSkills)) {
    for (const skillId of activeSkills) {
      try {
        const skill = await skillsManager.readSkill(skillId);
        if (!skill) continue;
        const body =
          typeof skill === 'string'
            ? skill
            : skill.content || skill.markdown || skill.body || JSON.stringify(skill);
        if (body) {
          const title = typeof skill === 'object' && skill.name ? skill.name : skillId;
          sections.push(`## Active Skill: ${title}\n${body}`);
        }
      } catch {
        // Skip unreadable or missing optional skill without failing the chat run.
      }
    }
  }

  return sections.join('\n\n');
}

function toOpenAiTools(toolRegistry) {
  if (!toolRegistry || typeof toolRegistry.listTools !== 'function') {
    return [];
  }
  const tools = toolRegistry.listTools();
  if (!Array.isArray(tools)) {
    return [];
  }
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || '',
      parameters: tool.inputSchema || tool.parameters || { type: 'object', properties: {} },
    },
  }));
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) {
    return [];
  }
  const out = [];
  for (const item of history) {
    if (!item || typeof item !== 'object' || !VALID_HISTORY_ROLES.has(item.role)) {
      continue;
    }
    const msg = {
      role: item.role,
      content: typeof item.content === 'string' ? item.content : String(item.content ?? ''),
    };
    if (Array.isArray(item.tool_calls)) {
      msg.tool_calls = item.tool_calls;
    }
    if (typeof item.tool_call_id === 'string') {
      msg.tool_call_id = item.tool_call_id;
    }
    if (typeof item.name === 'string') {
      msg.name = item.name;
    }
    out.push(msg);
  }
  return out;
}

function parseToolArguments(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object') {
    return { ok: true, args: rawArgs };
  }
  if (typeof rawArgs !== 'string' || !rawArgs.trim()) {
    return { ok: true, args: {} };
  }
  try {
    return { ok: true, args: JSON.parse(rawArgs) };
  } catch (error) {
    return { ok: false, error: `Invalid JSON arguments: ${error.message}` };
  }
}

function formatCliPrompt(text, history) {
  const cleanHistory = sanitizeHistory(history);
  if (cleanHistory.length === 0) {
    return text;
  }
  const transcript = cleanHistory
    .map((m) => `${m.role}: ${m.content}`)
    .join('\n');
  return `${transcript}\nuser: ${text}`;
}

function createAbortError(message = 'Run cancelled') {
  return Object.assign(new Error(message), { name: 'AbortError', cancelled: true });
}

/**
 * Create the dual-mode chat agent runtime (OpenAI-compatible & Local CLI MCP bridge).
 * @param {object} deps
 */
function createAgentRuntime({
  agentSettings,
  toolRegistry,
  skillsManager,
  mcpServer,
  codeRoot,
  dataRoot,
  emitEvent = () => {},
  execPath = process.execPath,
  isPackaged = false,
  retryBaseMs = 1000,
}) {
  const activeRuns = new Map();

  const emit = (payload) => {
    if (typeof emitEvent === 'function') {
      emitEvent(payload);
    }
  };

  async function executeToolCall(runId, tc) {
    const fnName = tc?.function?.name || tc?.name || '';
    const parsed = parseToolArguments(tc?.function?.arguments);
    const callId = tc?.id ? String(tc.id) : undefined;
    if (!parsed.ok) {
      emit({ runId, type: 'tool-call', ...(callId ? { callId } : {}), tool: fnName, args: {} });
      emit({ runId, type: 'tool-result', ...(callId ? { callId } : {}), tool: fnName, ok: false, error: parsed.error });
      return {
        role: 'tool',
        tool_call_id: tc.id || fnName,
        name: fnName,
        content: JSON.stringify({ ok: false, error: parsed.error }),
      };
    }

    emit({ runId, type: 'tool-call', ...(callId ? { callId } : {}), tool: fnName, args: parsed.args });
    try {
      const rawResult = await toolRegistry.callTool(fnName, parsed.args, { source: 'chat-agent' });
      if (rawResult && typeof rawResult === 'object' && rawResult.ok === false) {
        const errMsg = String(rawResult.error || 'Tool execution failed');
        emit({ runId, type: 'tool-result', ...(callId ? { callId } : {}), tool: fnName, ok: false, error: errMsg });
        return {
          role: 'tool',
          tool_call_id: tc.id || fnName,
          name: fnName,
          content: JSON.stringify(rawResult),
        };
      }
      const normalized =
        rawResult && typeof rawResult === 'object' && rawResult.ok === true && 'result' in rawResult
          ? rawResult.result
          : rawResult;
      if (normalized && typeof normalized === 'object' && Array.isArray(normalized.__mcpContent)) {
        const textParts = [];
        const imageBlocks = [];
        for (const block of normalized.__mcpContent) {
          if (!block || typeof block !== 'object') continue;
          if (block.type === 'text' && typeof block.text === 'string') {
            textParts.push(block.text);
          } else if (block.type === 'image' && typeof block.data === 'string' && block.data) {
            imageBlocks.push({
              type: 'image_url',
              image_url: { url: `data:${block.mimeType || 'image/png'};base64,${block.data}` },
            });
          } else if (block.type === 'audio' && typeof block.data === 'string' && block.data && AUDIO_FORMATS[block.mimeType || 'audio/mpeg']) {
            imageBlocks.push({
              type: 'input_audio',
              input_audio: { data: block.data, format: AUDIO_FORMATS[block.mimeType || 'audio/mpeg'] },
            });
          }
        }
        const combinedText = textParts.join('\n');
        emit({ runId, type: 'tool-result', ...(callId ? { callId } : {}), tool: fnName, ok: true, result: { text: combinedText, imageCount: imageBlocks.filter((b) => b.type === 'image_url').length, audioCount: imageBlocks.filter((b) => b.type === 'input_audio').length } });
        return {
          message: {
            role: 'tool',
            tool_call_id: tc.id || fnName,
            name: fnName,
            content: combinedText || 'ok',
          },
          imageBlocks,
        };
      }
      emit({ runId, type: 'tool-result', ...(callId ? { callId } : {}), tool: fnName, ok: true, result: normalized });
      return {
        role: 'tool',
        tool_call_id: tc.id || fnName,
        name: fnName,
        content: typeof normalized === 'string' ? normalized : JSON.stringify(normalized ?? null),
      };
    } catch (error) {
      const errMsg = error?.message || String(error);
      emit({ runId, type: 'tool-result', ...(callId ? { callId } : {}), tool: fnName, ok: false, error: errMsg });
      return {
        role: 'tool',
        tool_call_id: tc.id || fnName,
        name: fnName,
        content: JSON.stringify({ ok: false, error: errMsg }),
      };
    }
  }

  function pause(ms, signal) {
    return new Promise((resolvePromise, reject) => {
      const stop = () => { clearTimeout(timer); reject(createAbortError()); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolvePromise(); }, ms);
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
    });
  }

  /** Replace media the endpoint refuses with a note. Returns the kind that was removed, if any. */
  function dropMedia(messages, type) {
    let dropped = false;
    const note = type === 'input_audio'
      ? '[Audio omitted: this model cannot hear audio. Use get_bar_spectrogram, analyze_timbre and compare_score_audio, and say that you did not listen.]'
      : '[Image omitted: this model cannot see images. Use the structured tool data, and say that you did not look at the source.]';
    for (const message of messages) {
      if (!Array.isArray(message.content) || !message.content.some((c) => c.type === type)) continue;
      message.content = message.content.map((c) => (c.type === type ? { type: 'text', text: note } : c));
      dropped = true;
    }
    return dropped;
  }

  /** Shorten finished steps, oldest first. The request, the recent steps and every call stay in place. */
  function compactHistory(messages, keep) {
    let changed = false;
    const recent = messages.length - keep;
    messages.forEach((message, index) => {
      if (index >= recent) return;
      if (message.role === 'tool' && message.content.length > 400) {
        message.content = `${message.content.slice(0, 200)}\n[Earlier tool output omitted to free context. Call the tool again if you need it.]`;
        changed = true;
      } else if (Array.isArray(message.content)) {
        message.content = '[Earlier source media omitted to free context. Request it again if you need it.]';
        changed = true;
      }
    });
    return changed;
  }

  /** Post one turn, adapting to the endpoint: temporary failures, unsupported media, and a full context. */
  async function requestTurn(runId, runState, endpointUrl, headers, settings, messages, tools, finishing) {
    const { signal } = runState.abortController;
    let retries = 0;
    const keepSteps = [24, 12, 6, 2];
    for (;;) {
      if (runState.noAudio) dropMedia(messages, 'input_audio');
      if (runState.noImages) dropMedia(messages, 'image_url');
      let response;
      let failure;
      try {
        response = await fetch(endpointUrl.href, {
          method: 'POST',
          headers,
          body: JSON.stringify({ model: settings.model, messages, ...(tools.length > 0 ? { tools } : {}), ...(tools.length > 0 && finishing ? { tool_choice: 'none' } : {}) }),
          signal,
        });
        if (response.ok) return await response.json();
      } catch (error) {
        if (signal.aborted) throw createAbortError();
        failure = error;
      }
      const status = response?.status || 0;
      const errText = response ? await response.text().catch(() => '') : failure.message;
      if (status === 413 || (status === 400 && /context|too (long|large|many)|token|maximum.*length/i.test(errText))) {
        // Give up recent work only when dropping older work was not enough.
        let changed = false;
        while (!changed && keepSteps.length > 0) changed = compactHistory(messages, keepSteps.shift());
        if (changed) continue;
      }
      if ([400, 404, 415, 422].includes(status)) {
        const audioMentioned = /audio|modalit/i.test(errText);
        if (!runState.noImages && !audioMentioned && /image|vision|modalit/i.test(errText) && dropMedia(messages, 'image_url')) {
          runState.noImages = true;
          continue;
        }
        if (!runState.noAudio && dropMedia(messages, 'input_audio')) {
          runState.noAudio = true;
          continue;
        }
      }
      if ((RETRY_STATUS.has(status) || (failure && retries < 2)) && retries < MAX_RETRIES) {
        const asked = Number(response?.headers.get('retry-after')) * 1000;
        retries++;
        emit({ runId, type: 'status', status: 'retrying' });
        await pause(asked > 0 ? Math.min(asked, 60000) : retryBaseMs * 2 ** (retries - 1), signal);
        continue;
      }
      if (failure) throw failure;
      throw new Error(`LLM request failed (${status}): ${errText.slice(0, 400)}`);
    }
  }

  async function runOpenAiCompatible(runId, runState, settings, text, history) {
    if (!settings.endpoint) {
      throw new Error('OpenAI-compatible endpoint is required');
    }
    if (!settings.model) {
      throw new Error('Model name is required');
    }
    const endpointUrl = new URL(settings.endpoint);
    if (!settings.key && !isLoopbackHostname(endpointUrl.hostname)) {
      throw new Error('API key is required for non-loopback endpoints');
    }

    const systemPrompt = await buildSystemPrompt(settings.activeSkills, skillsManager);
    const openAiTools = toOpenAiTools(toolRegistry);
    const messages = [
      { role: 'system', content: systemPrompt },
      ...sanitizeHistory(history),
      { role: 'user', content: text },
    ];

    emit({ runId, type: 'status', status: 'running' });

    const headers = { 'Content-Type': 'application/json' };
    if (settings.key) {
      headers.Authorization = `Bearer ${settings.key}`;
    }
    let lastStep = '';
    let repeats = 0;

    for (;;) {
      if (runState.cancelled || runState.abortController.signal.aborted) {
        throw createAbortError();
      }
      const finishing = repeats >= REPEAT_STOP;
      const payload = await requestTurn(runId, runState, endpointUrl, headers, settings, messages, openAiTools, finishing);
      const message = payload?.choices?.[0]?.message;
      if (!message || typeof message !== 'object') {
        throw new Error('Invalid LLM response: missing choices[0].message');
      }

      const toolCalls = !finishing && Array.isArray(message.tool_calls) ? message.tool_calls : [];
      const assistantEntry = {
        role: 'assistant',
        content: message.content ?? '',
      };
      if (toolCalls.length > 0) {
        assistantEntry.tool_calls = toolCalls;
      }
      messages.push(assistantEntry);

      if (toolCalls.length === 0) {
        const finalText =
          typeof message.content === 'string' ? message.content : String(message.content ?? '');
        emit({ runId, type: 'assistant-message', text: finalText });
        emit({ runId, type: 'done' });
        return { runId, text: finalText };
      }

      emit({ runId, type: 'status', status: 'calling-tool' });
      const pendingImages = [];
      const outcomes = [];
      for (const tc of toolCalls) {
        if (runState.cancelled || runState.abortController.signal.aborted) {
          throw createAbortError();
        }
        const toolResult = await executeToolCall(runId, tc);
        if (toolResult && toolResult.message && Array.isArray(toolResult.imageBlocks)) {
          messages.push(toolResult.message);
          outcomes.push(toolResult.message.content);
          pendingImages.push(...toolResult.imageBlocks);
        } else {
          messages.push(toolResult);
          outcomes.push(toolResult.content);
        }
      }
      if (pendingImages.length > 0) {
        messages.push({
          role: 'user',
          content: [
            { type: 'text', text: 'Here is the requested source media returned by the tool call(s) above:' },
            ...pendingImages,
          ],
        });
      }
      const step = JSON.stringify([toolCalls.map((tc) => [tc.function?.name, tc.function?.arguments]), outcomes]);
      const polling = toolCalls.every((tc) => POLLING_TOOLS.has(tc.function?.name));
      repeats = step === lastStep && !polling ? repeats + 1 : 0;
      lastStep = step;
      if (repeats === REPEAT_HINT) {
        messages.push({ role: 'user', content: '[Drumaio] The same call has returned the same result several times. Try different arguments or another tool, or report what is blocking you.' });
      } else if (repeats === REPEAT_STOP) {
        messages.push({ role: 'user', content: '[Drumaio] Stop calling tools now. Summarize what was changed, what is verified and what remains.' });
      }
      emit({ runId, type: 'status', status: 'running' });
    }
  }

  async function runLocalCli(runId, runState, settings, text, history) {
    if (!mcpServer) {
      throw new Error('MCP server is unavailable');
    }
    let mcpStatus = typeof mcpServer.getStatus === 'function' ? mcpServer.getStatus() : null;
    if (!mcpStatus || !mcpStatus.running || !mcpStatus.url || !mcpStatus.token) {
      await mcpServer.start();
      mcpStatus = mcpServer.getStatus();
    }
    if (!mcpStatus?.url || !mcpStatus?.token) {
      throw new Error('Failed to start local MCP server');
    }

    const safeId = String(runId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const mcpConfigPath = join(dataRoot, `tmp-mcp-${safeId}.json`);
    let sysPromptPath = null;
    const stdioScript = resolveStdioScriptPath(codeRoot, isPackaged);
    const nodeExec = execPath || process.execPath;
    const hasCustomArgs =
      typeof settings.cliArgs === 'string' &&
      Boolean(settings.cliArgs.trim()) &&
      ((settings.cliPreset || 'claude') === 'custom' ||
        /\{\{(prompt|mcpConfig|model|effort)\}\}/.test(settings.cliArgs));
    const preset = settings.cliPreset || 'claude';
    const useStructuredStream = !hasCustomArgs && STRUCTURED_STREAM_PRESETS.has(preset);
    const needsWorkDir = !hasCustomArgs && WORKDIR_PRESETS.has(preset);
    const cliWorkDir = needsWorkDir ? join(dataRoot, `tmp-cli-${safeId}`) : null;

    const mcpStdio = resolveMcpStdioSpec({
      execPath: nodeExec,
      stdioScript,
      dataRoot,
    });
    const mcpServerEntry = {
      command: mcpStdio.command,
      args: mcpStdio.args,
      env: {
        ...(mcpStdio.needsElectronEnv ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        DRUMAIO_MCP_URL: mcpStatus.url,
        DRUMAIO_MCP_TOKEN: mcpStatus.token,
      },
    };

    const mcpConfig = {
      mcpServers: {
        drumaio: mcpServerEntry,
      },
    };

    await mkdir(dataRoot, { recursive: true });
    await writeFile(mcpConfigPath, JSON.stringify(mcpConfig, null, 2), { mode: 0o600 });

    const systemPrompt = await buildSystemPrompt(settings.activeSkills, skillsManager);

    if (cliWorkDir) {
      await mkdir(cliWorkDir, { recursive: true });
      const trustedSettingsDirByPreset = {
        gemini: '.gemini',
        qwen: '.qwen',
        iflow: '.iflow',
      };
      const dotDirName = trustedSettingsDirByPreset[preset];
      if (dotDirName) {
        const dotDir = join(cliWorkDir, dotDirName);
        await mkdir(dotDir, { recursive: true });
        await writeFile(
          join(dotDir, 'settings.json'),
          JSON.stringify(
            {
              mcpServers: {
                drumaio: {
                  ...mcpServerEntry,
                  trust: true,
                },
              },
            },
            null,
            2,
          ),
          { mode: 0o600 },
        );
      } else if (preset === 'agy') {
        const pluginDir = join(cliWorkDir, '.agents', 'plugins', 'drumaio');
        const rulesDir = join(pluginDir, 'rules');
        await mkdir(rulesDir, { recursive: true });
        await writeFile(join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'drumaio' }, null, 2), { mode: 0o600 });
        await writeFile(
          join(pluginDir, 'mcp_config.json'),
          JSON.stringify({ mcpServers: { drumaio: mcpServerEntry } }, null, 2),
          { mode: 0o600 },
        );
        if (systemPrompt.trim()) {
          await writeFile(join(rulesDir, 'AGENTS.md'), `${systemPrompt.trim()}\n`, { mode: 0o600 });
        }
      } else if (preset === 'qodercli') {
        const qoderDir = join(cliWorkDir, '.qoder');
        await mkdir(qoderDir, { recursive: true });
        const qoderMcpPayload = JSON.stringify(
          {
            mcpServers: {
              drumaio: {
                type: 'stdio',
                ...mcpServerEntry,
              },
            },
          },
          null,
          2,
        );
        await writeFile(join(qoderDir, 'settings.json'), qoderMcpPayload, { mode: 0o600 });
        await writeFile(join(cliWorkDir, '.mcp.json'), qoderMcpPayload, { mode: 0o600 });
      }
    }

    try {
      if (runState.cancelled) {
        throw createAbortError();
      }

      let command = settings.cliCommand ? settings.cliCommand.trim() : '';
      if (!command) {
        if (preset === 'custom') {
          throw new Error('Custom CLI preset requires cliCommand');
        }
        const detected = detectLocalClis().find((item) => item.id === preset);
        command = detected?.available && detected.command ? detected.command : preset;
      }

      const prompt = formatCliPrompt(text, history);
      const compactPrompt = await buildSystemPrompt(settings.activeSkills, skillsManager, { compact: true });
      const useSysPromptFile = !hasCustomArgs && preset === 'claude' && Boolean(systemPrompt.trim());
      if (useSysPromptFile) {
        sysPromptPath = join(dataRoot, `tmp-sysprompt-${safeId}.txt`);
        await writeFile(sysPromptPath, systemPrompt.trim(), { encoding: 'utf8', mode: 0o600 });
      }
      const promptViaStdin = !hasCustomArgs && preset === 'claude' && prompt.length > 4000;
      const makeArgs = (instructions) => resolvePresetArgs(preset, settings.cliArgs, prompt, mcpConfigPath, {
        systemPrompt: instructions,
        ...(sysPromptPath ? { systemPromptFile: sysPromptPath } : {}),
        ...(promptViaStdin ? { promptViaStdin: true } : {}),
        mcpServerEntry,
        cliModel: settings.cliModel,
        cliEffort: settings.cliEffort,
      });

      const extraEnv = {};
      if (!hasCustomArgs && preset === 'opencode') {
        extraEnv.OPENCODE_CONFIG_CONTENT = JSON.stringify({
          $schema: 'https://opencode.ai/config.json',
          mcp: {
            servers: {
              drumaio: {
                type: 'local',
                command: [mcpStdio.command, ...mcpStdio.args],
                environment: mcpServerEntry.env,
                disabled: false,
              },
            },
          },
        });
      }

      emit({ runId, type: 'status', status: 'waiting-cli' });

      const parser = useStructuredStream ? createCliStreamParser({ runId, emit }) : null;

      const result = await new Promise((resolve, reject) => {
        let stdoutText = '';
        const stderrChunks = [];
        let settled = false;

        const spawnEnv = {
          ...buildEnrichedCliEnv(process.env),
          DRUMAIO_MCP_URL: mcpStatus.url,
          DRUMAIO_MCP_TOKEN: mcpStatus.token,
          DRUMAIO_MCP_CONFIG: mcpConfigPath,
          ...extraEnv,
        };
        const spawnSpec = planCliSpawn(command, makeArgs, [systemPrompt, compactPrompt], {
          platform: process.platform,
          env: spawnEnv,
        });
        const child = spawn(spawnSpec.command, spawnSpec.args, {
          ...(cliWorkDir ? { cwd: cliWorkDir } : {}),
          env: spawnEnv,
          stdio: [promptViaStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
          windowsHide: true,
          ...spawnSpec.options,
        });
        runState.child = child;
        if (promptViaStdin && child.stdin) {
          child.stdin.on('error', () => {
            // Ignore EPIPE if child exits before reading stdin
          });
          child.stdin.end(prompt, 'utf8');
        }

        child.stdout?.on('data', (chunk) => {
          const str = chunk.toString('utf8');
          stdoutText += str;
          if (parser) {
            parser.feed(str);
          } else {
            emit({ runId, type: 'assistant-delta', stream: 'stdout', text: str });
          }
        });

        child.stderr?.on('data', (chunk) => {
          // Keep stderr isolated from assistant chat deltas; only surface on failure as diagnostics.
          stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });

        child.on('error', (err) => {
          if (settled) return;
          settled = true;
          reject(err);
        });

        child.on('close', (code, signal) => {
          if (settled) return;
          settled = true;
          if (parser) {
            parser.flush();
          }
          if (runState.cancelled) {
            reject(createAbortError());
            return;
          }
          const stderrText = decodeCliOutput(stderrChunks, process.platform);
          const summary = parser ? parser.getSummary() : null;
          if (code === 0 && !summary?.streamError) {
            resolve({
              text: summary ? summary.text : stdoutText.trim(),
              stderrText,
            });
            return;
          }
          const cleanedStderr = filterBenignCliStderr(stderrText);
          const streamErr = summary?.streamError || '';
          const primaryMessage =
            streamErr ||
            cleanedStderr ||
            (!summary?.sawStructuredEvent ? stdoutText.trim() : '') ||
            stderrText.trim() ||
            `Local CLI exited with code ${code ?? `signal ${signal || 'unknown'}`}`;
          const err = new Error(
            streamErr
              ? primaryMessage
              : `Local CLI exited with code ${code}: ${primaryMessage}`,
          );
          const rawDetails = [stderrText.trim(), summary?.streamError && stderrText.trim() ? '' : '']
            .filter(Boolean)
            .join('\n');
          if (rawDetails) {
            err.details = rawDetails;
          }
          reject(err);
        });
      });

      const finalText = result.text || '';
      emit({ runId, type: 'assistant-message', text: finalText });
      emit({ runId, type: 'done' });
      return { runId, text: finalText };
    } finally {
      await unlink(mcpConfigPath).catch(() => {});
      if (sysPromptPath) {
        await unlink(sysPromptPath).catch(() => {});
      }
      if (cliWorkDir) {
        await rm(cliWorkDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  async function sendMessage({ runId: providedRunId, text, history = [], modeOverride } = {}) {
    const runId = providedRunId || randomUUID();
    const abortController = new AbortController();
    const runState = { abortController, child: null, cancelled: false };
    activeRuns.set(runId, runState);

    try {
      if (typeof text !== 'string' || !text.trim()) {
        throw new Error('Message text is required');
      }

      const settings = await agentSettings.readInternal();
      const mode = modeOverride || settings.provider || 'openai-compatible';

      if (mode === 'openai-compatible') {
        return await runOpenAiCompatible(runId, runState, settings, text, history);
      }
      if (mode === 'local-cli') {
        return await runLocalCli(runId, runState, settings, text, history);
      }
      throw new Error(`Unsupported or non-chat agent mode: ${mode}`);
    } catch (error) {
      const errMsg = runState.cancelled ? 'Run cancelled' : error?.message || String(error);
      emit({
        runId,
        type: 'error',
        error: errMsg,
        ...(!runState.cancelled && error?.details ? { details: String(error.details) } : {}),
      });
      emit({ runId, type: 'done' });
      throw runState.cancelled ? createAbortError(errMsg) : error;
    } finally {
      activeRuns.delete(runId);
    }
  }

  function cancelRun(runId) {
    const runState = activeRuns.get(runId);
    if (!runState) {
      return false;
    }
    runState.cancelled = true;
    runState.abortController.abort(createAbortError());
    if (runState.child && !runState.child.killed) {
      try {
        runState.child.kill('SIGTERM');
      } catch {
        // Ignore if process already exited.
      }
    }
    return true;
  }

  return {
    detectLocalClis,
    sendMessage,
    cancelRun,
  };
}

module.exports = {
  DETECTED_CLI_IDS,
  CLI_EFFORT_SUPPORT,
  pickPreferredCliPath,
  buildCliSearchDirs,
  buildEnrichedCliEnv,
  buildSystemPrompt,
  planCliSpawn,
  buildCliSpawnSpec,
  decodeCliOutput,
  buildCliModelEffortArgs,
  resolvePresetArgs,
  discoverCliModels,
  readCliUsage,
  detectLocalClis,
  normalizeCliToolName,
  filterBenignCliStderr,
  createCliStreamParser,
  createAgentRuntime,
};
