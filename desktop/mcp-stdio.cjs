#!/usr/bin/env node
'use strict';

const { readFile } = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const { join } = require('node:path');
const readline = require('node:readline');

function postLoopbackJson(urlStr, token, body) {
  if (typeof globalThis.fetch === 'function') {
    return globalThis
      .fetch(urlStr, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body,
      })
      .then(async (res) => ({
        ok: res.ok,
        status: res.status,
        text: await res.text(),
      }));
  }

  return new Promise((resolvePromise, reject) => {
    const parsed = new URL(urlStr);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body, 'utf8'),
          Authorization: `Bearer ${token}`,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const status = res.statusCode || 0;
          resolvePromise({
            ok: status >= 200 && status < 300,
            status,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function defaultUserDataDirs() {
  const names = ['Drumaio Studio', 'drumaio-desktop'];
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || join(os.homedir(), 'AppData', 'Roaming');
    return names.map((n) => join(base, n));
  }
  if (process.platform === 'darwin') {
    const base = join(os.homedir(), 'Library', 'Application Support');
    return names.map((n) => join(base, n));
  }
  const base = process.env.XDG_CONFIG_HOME || join(os.homedir(), '.config');
  return names.map((n) => join(base, n));
}

async function resolveBridgeConfig(env = process.env) {
  const envUrl = typeof env.DRUMAIO_MCP_URL === 'string' ? env.DRUMAIO_MCP_URL.trim() : '';
  const envToken = typeof env.DRUMAIO_MCP_TOKEN === 'string' ? env.DRUMAIO_MCP_TOKEN.trim() : '';
  if (envUrl && envToken) {
    return { url: envUrl, token: envToken };
  }

  const dirs = env.DRUMAIO_DATA_DIR ? [env.DRUMAIO_DATA_DIR] : defaultUserDataDirs();
  let lastError = null;
  for (const dir of dirs) {
    const bridgePath = join(dir, 'mcp-bridge.json');
    try {
      const raw = await readFile(bridgePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.url === 'string' && typeof parsed.token === 'string') {
        return { url: parsed.url, token: parsed.token };
      }
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    `Drumaio Studio MCP bridge is not running (${lastError?.message || 'mcp-bridge.json not found'})`
  );
}

function writeOut(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function forwardLine(rawLine) {
  const line = rawLine.trim();
  if (!line) return;

  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    writeOut({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    });
    return;
  }

  const hasId = Boolean(
    msg && typeof msg === 'object' && Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined
  );

  let bridge;
  try {
    bridge = await resolveBridgeConfig();
  } catch (err) {
    if (hasId) {
      writeOut({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32000, message: err?.message || 'Drumaio Studio is not running' },
      });
    }
    return;
  }

  try {
    const res = await postLoopbackJson(bridge.url, bridge.token, line);

    if (res.status === 202 || res.status === 204) {
      return;
    }

    const text = String(res.text || '').trim();
    if (!text) {
      if (!res.ok && hasId) {
        writeOut({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32000, message: `MCP bridge HTTP ${res.status}` },
        });
      }
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      if (hasId) {
        writeOut({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32000, message: `Invalid JSON response from MCP server (HTTP ${res.status})` },
        });
      }
      return;
    }

    if (!res.ok && !parsed.error && hasId) {
      writeOut({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32000, message: parsed.error?.message || `MCP bridge HTTP ${res.status}` },
      });
      return;
    }

    if (hasId || parsed.id !== undefined) {
      writeOut(parsed);
    }
  } catch (err) {
    if (hasId) {
      writeOut({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32000, message: err?.message || 'Failed to connect to Drumaio Studio MCP server' },
      });
    }
  }
}

function runStdioBridge() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  let queue = Promise.resolve();
  rl.on('line', (line) => {
    queue = queue.then(() => forwardLine(line));
  });

  rl.on('close', () => {
    void queue.finally(() => {
      process.exitCode = 0;
    });
  });
}

if (require.main === module) {
  runStdioBridge();
}

module.exports = {
  resolveBridgeConfig,
  forwardLine,
  defaultUserDataDirs,
};
