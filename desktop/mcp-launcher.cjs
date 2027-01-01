'use strict';

const { spawnSync } = require('node:child_process');
const {
  accessSync,
  chmodSync,
  constants: fsConstants,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');

let cachedSystemNodeByPlatform = new Map();

function extractBasename(filePath) {
  const parts = String(filePath || '').trim().split(/[\\/]+/).filter(Boolean);
  return (parts[parts.length - 1] || '').toLowerCase();
}

function isPlainNodeExecutable(filePath) {
  const base = extractBasename(filePath);
  return base === 'node' || base === 'node.exe';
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

function listVersionedNodeBins(rootDir, subpath) {
  try {
    if (!existsSync(rootDir)) return [];
    return readdirSync(rootDir)
      .filter((name) => name && !name.startsWith('.'))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((name) => join(rootDir, name, ...subpath))
      .filter((dir) => existsSync(dir));
  } catch {
    return [];
  }
}

function candidateNodeDirs(platform = process.platform, env = process.env, homeDir = homedir()) {
  const sep = platform === 'win32' ? ';' : ':';
  const rawPath = env.PATH || env.Path || '';
  const dirs = [...rawPath.split(sep)];

  if (platform === 'win32') {
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    const localAppData = env.LOCALAPPDATA || (homeDir ? join(homeDir, 'AppData', 'Local') : '');
    dirs.push(
      join(programFiles, 'nodejs'),
      homeDir && join(homeDir, '.volta', 'bin'),
      homeDir && join(homeDir, 'scoop', 'shims'),
      localAppData && join(localAppData, 'fnm_multishells'),
    );
  } else {
    dirs.push(
      '/opt/homebrew/bin',
      '/usr/local/bin',
      homeDir && join(homeDir, '.volta', 'bin'),
      ...(homeDir ? listVersionedNodeBins(join(homeDir, '.nvm', 'versions', 'node'), ['bin']) : []),
      ...(homeDir ? listVersionedNodeBins(join(homeDir, '.fnm', 'node-versions'), ['installation', 'bin']) : []),
      homeDir && join(homeDir, '.asdf', 'shims'),
      homeDir && join(homeDir, '.mise', 'shims'),
      '/usr/bin',
      '/bin',
    );
  }

  const seen = new Set();
  const unique = [];
  for (const dir of dirs) {
    const cleaned = String(dir || '').trim();
    if (!cleaned) continue;
    const key = platform === 'win32' ? cleaned.toLowerCase() : cleaned;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(cleaned);
  }
  return unique;
}

function findWorkingNodeBinary({ platform = process.platform, env = process.env, homeDir = homedir() } = {}) {
  const useCache = platform === process.platform && env === process.env && homeDir === homedir();
  if (useCache && cachedSystemNodeByPlatform.has(platform)) {
    return cachedSystemNodeByPlatform.get(platform);
  }

  const binaryName = platform === 'win32' ? 'node.exe' : 'node';
  const dirs = candidateNodeDirs(platform, env, homeDir);
  let found = '';

  for (const dir of dirs) {
    const full = join(dir, binaryName);
    if (!isExecutableFile(full, platform)) continue;
    if (platform !== process.platform) {
      found = full;
      break;
    }
    try {
      const res = spawnSync(full, ['-e', 'process.exit(0)'], {
        timeout: 1500,
        windowsHide: true,
        stdio: 'ignore',
      });
      if (res.status === 0) {
        found = full;
        break;
      }
    } catch {
      // Try next candidate
    }
  }

  if (useCache) {
    cachedSystemNodeByPlatform.set(platform, found);
  }
  return found;
}

function shSingleQuote(value) {
  return `'${String(value || '').replace(/'/g, "'\\''")}'`;
}

function escapeWinBatchQuoted(value) {
  return String(value || '').replace(/%/g, '%%').replace(/"/g, '""');
}

function writeFileIfChanged(filePath, content, mode) {
  try {
    if (existsSync(filePath) && readFileSync(filePath, 'utf8') === content) {
      if (mode !== undefined) {
        try {
          chmodSync(filePath, mode);
        } catch {
          // Best-effort chmod on non-POSIX FS
        }
      }
      return;
    }
  } catch {
    // Fall through to rewrite
  }
  writeFileSync(filePath, content, { encoding: 'utf8', ...(mode !== undefined ? { mode } : {}) });
  if (mode !== undefined) {
    try {
      chmodSync(filePath, mode);
    } catch {
      // Best-effort chmod on non-POSIX FS
    }
  }
}

/**
 * Resolve a safe stdio MCP command + args spec that NEVER puts ELECTRON_RUN_AS_NODE
 * into MCP server `env` (strict MCP hosts like Gemini CLI block ELECTRON_RUN_AS_NODE
 * as a dangerous environment variable override).
 */
function resolveMcpStdioSpec({
  execPath,
  stdioScript,
  dataRoot,
  platform = process.platform,
  env = process.env,
  findNodeBinary,
} = {}) {
  const nodeExec = execPath || process.execPath;

  // 1. Already a plain Node binary (unit tests / dev Node runtime)
  if (isPlainNodeExecutable(nodeExec)) {
    return {
      command: nodeExec,
      args: [stdioScript],
      needsElectronEnv: false,
    };
  }

  // 2. Running inside Electron: prefer a verified standalone system Node binary when
  //    stdioScript is a real file on disk (outside .asar) so MCP clients spawn a native
  //    binary with zero ELECTRON_RUN_AS_NODE exposure.
  const insideAsar = /\.asar(?:[\\/]|$)/i.test(String(stdioScript || ''));
  if (!insideAsar) {
    const systemNode =
      typeof findNodeBinary === 'function'
        ? findNodeBinary({ platform, env })
        : findWorkingNodeBinary({ platform, env });
    if (systemNode) {
      return {
        command: systemNode,
        args: [stdioScript],
        needsElectronEnv: false,
      };
    }
  }

  // 3. Fallback when no system Node is installed (or script lives inside .asar):
  //    write a self-contained launcher wrapper inside dataRoot that sets ELECTRON_RUN_AS_NODE=1
  //    internally so the MCP server config `env` stays completely clean.
  if (dataRoot) {
    try {
      mkdirSync(dataRoot, { recursive: true });
      if (platform === 'win32') {
        const launcherPath = join(dataRoot, 'mcp-stdio-launcher.cmd');
        const content = [
          '@echo off',
          'set "ELECTRON_RUN_AS_NODE=1"',
          `"${escapeWinBatchQuoted(nodeExec)}" "${escapeWinBatchQuoted(stdioScript)}" %*`,
          '',
        ].join('\r\n');
        writeFileIfChanged(launcherPath, content);
        return {
          command: env.ComSpec || env.COMSPEC || 'cmd.exe',
          args: ['/d', '/c', launcherPath],
          needsElectronEnv: false,
        };
      }

      const launcherPath = join(dataRoot, 'mcp-stdio-launcher.sh');
      const content = [
        '#!/bin/sh',
        'export ELECTRON_RUN_AS_NODE=1',
        `exec ${shSingleQuote(nodeExec)} ${shSingleQuote(stdioScript)} "$@"`,
        '',
      ].join('\n');
      writeFileIfChanged(launcherPath, content, 0o700);
      return {
        command: launcherPath,
        args: [],
        needsElectronEnv: false,
      };
    } catch {
      // Fall through only if dataRoot is unwritable
    }
  }

  return {
    command: nodeExec,
    args: [stdioScript],
    needsElectronEnv: true,
  };
}

module.exports = {
  isExecutableFile,
  listVersionedNodeBins,
  isPlainNodeExecutable,
  findWorkingNodeBinary,
  resolveMcpStdioSpec,
};
