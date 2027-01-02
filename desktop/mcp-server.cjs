'use strict';

const http = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { chmod, mkdir, rename, rm, writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { resolveMcpStdioSpec } = require('./mcp-launcher.cjs');
const { version: APP_VERSION } = require('../package.json');

const PROTOCOL_VERSION = '2025-03-26';
const SERVER_INFO = { name: 'drumaio-studio', version: APP_VERSION || '0.5.0' };
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const ALLOWED_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isValidLoopbackHost(hostHeader) {
  if (typeof hostHeader !== 'string' || !hostHeader || /[@\s\\/]/.test(hostHeader)) {
    return false;
  }
  try {
    const parsed = new URL(`http://${hostHeader}`);
    return ALLOWED_HOSTNAMES.has(parsed.hostname);
  } catch {
    return false;
  }
}

function isAuthorized(authHeader, expectedToken) {
  if (typeof authHeader !== 'string' || !expectedToken) {
    return false;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) {
    return false;
  }
  const provided = Buffer.from(match[1], 'utf8');
  const expected = Buffer.from(expectedToken, 'utf8');
  if (provided.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(provided, expected);
}

function sendJson(res, statusCode, payload, closeConnection = false) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(closeConnection ? { Connection: 'close' } : {}),
  });
  res.end(body);
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message, data) {
  return {
    jsonrpc: '2.0',
    id: id === undefined ? null : id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

function readJsonBody(req, limitBytes) {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limitBytes) {
        settled = true;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolvePromise(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function formatSkillText(skill) {
  if (typeof skill === 'string') return skill;
  if (!skill || typeof skill !== 'object') return '';
  if (typeof skill.raw === 'string') return skill.raw;
  if (typeof skill.content === 'string') return skill.content;
  if (typeof skill.body === 'string') return skill.body;
  return JSON.stringify(skill, null, 2);
}

function createMcpServer({
  dataRoot,
  toolRegistry,
  workspaceUI,
  skillsManager,
  getWorkbenchState,
  getActiveSkills,
  port = 0,
  execPath,
  isPackaged = false,
  codeRoot,
} = {}) {
  let server = null;
  let running = false;
  let token = null;
  let url = null;
  const bridgePath = dataRoot ? join(dataRoot, 'mcp-bridge.json') : null;

  function getClientConfigSnippet() {
    const resolvedRoot = codeRoot || resolve(__dirname, '..');
    const stdioScript = isPackaged
      ? join(resolvedRoot, 'build', 'mcp-stdio.cjs')
      : join(resolvedRoot, 'desktop', 'mcp-stdio.cjs');
    const stdioSpec = resolveMcpStdioSpec({
      execPath: execPath || process.execPath,
      stdioScript,
      dataRoot,
    });
    const env = {
      ...(stdioSpec.needsElectronEnv ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      ...(dataRoot ? { DRUMAIO_DATA_DIR: dataRoot } : {}),
    };
    return {
      mcpServers: {
        drumaio: {
          command: stdioSpec.command,
          args: stdioSpec.args,
          ...(Object.keys(env).length > 0 ? { env } : {}),
        },
      },
    };
  }

  function getStatus() {
    return {
      running,
      url,
      token,
      bridgePath,
      clientConfig: getClientConfigSnippet(),
    };
  }

  async function handleRpcMethod(method, params) {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {
            tools: {},
            resources: {},
            prompts: {},
          },
          serverInfo: SERVER_INFO,
        };

      case 'notifications/initialized':
        return {};

      case 'ping':
        return {};

      case 'tools/list': {
        const activeSkills = typeof getActiveSkills === 'function' ? await getActiveSkills() : undefined;
        const list = toolRegistry
          ? await toolRegistry.listTools(Array.isArray(activeSkills) ? { activeSkills } : undefined)
          : [];
        return {
          tools: list.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        };
      }

      case 'tools/call': {
        const name = params?.name;
        if (typeof name !== 'string' || !name) {
          const err = new Error('Missing tool name');
          err.rpcCode = -32602;
          throw err;
        }
        try {
          const activeSkills = typeof getActiveSkills === 'function' ? await getActiveSkills() : undefined;
          const result = await toolRegistry.callTool(name, params?.arguments || {}, {
            source: 'mcp',
            ...(Array.isArray(activeSkills) ? { activeSkills } : {}),
          });
          if (result && typeof result === 'object' && Array.isArray(result.__mcpContent)) {
            return {
              content: result.__mcpContent,
            };
          }
          const text = typeof result === 'string' ? result : JSON.stringify(result);
          return {
            content: [{ type: 'text', text: text ?? 'null' }],
          };
        } catch (err) {
          return {
            content: [{ type: 'text', text: err?.message || String(err) }],
            isError: true,
          };
        }
      }

      case 'resources/list': {
        const resources = [
          {
            uri: 'drumaio://state/workbench',
            name: 'Workbench State',
            description: 'Live Drumaio Studio workbench state, active score, playback, practice, sound kit, and view settings',
            mimeType: 'application/json',
          },
          {
            uri: 'drumaio://ui/spec',
            name: 'Workspace UI Spec',
            description: 'Current AffrescoUI WorkspaceUISpec state',
            mimeType: 'application/json',
          },
          {
            uri: 'drumaio://library/songs',
            name: 'Song Library',
            description: 'All songs in the local Drumaio Studio library with live background job status',
            mimeType: 'application/json',
          },
          {
            uri: 'drumaio://capabilities',
            name: 'Backend Capabilities',
            description: 'Available local OMR/ADT transcription engines and runtime capabilities',
            mimeType: 'application/json',
          },
          {
            uri: 'drumaio://sounds/catalog',
            name: 'Drum Sound Catalog',
            description: 'Available built-in drum kit presets and custom per-drum sound variants',
            mimeType: 'application/json',
          },
          {
            uri: 'drumaio://rhythm-packs',
            name: 'Built-in Rhythm Packs',
            description: 'Built-in drum groove, rudiment, and exam rhythm packs catalog',
            mimeType: 'application/json',
          },
        ];
        if (skillsManager && typeof skillsManager.listSkills === 'function') {
          const skills = await skillsManager.listSkills();
          for (const skill of skills || []) {
            if (!skill?.id) continue;
            resources.push({
              uri: `drumaio://skills/${encodeURIComponent(skill.id)}`,
              name: skill.name || skill.id,
              description: skill.description || '',
              mimeType: 'text/markdown',
            });
          }
        }
        return { resources };
      }

      case 'resources/read': {
        const uri = params?.uri;
        if (typeof uri !== 'string' || !uri) {
          const err = new Error('Missing resource uri');
          err.rpcCode = -32602;
          throw err;
        }
        if (uri === 'drumaio://state/workbench') {
          const state = typeof getWorkbenchState === 'function'
            ? await getWorkbenchState()
            : await toolRegistry.callTool('get_workbench_state', {}, { source: 'mcp' });
          return {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(state ?? null, null, 2),
              },
            ],
          };
        }
        if (uri === 'drumaio://ui/spec') {
          const spec = workspaceUI && typeof workspaceUI.getState === 'function'
            ? await workspaceUI.getState()
            : await toolRegistry.callTool('get_ui_spec', {}, { source: 'mcp' });
          return {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(spec ?? null, null, 2),
              },
            ],
          };
        }
        if (uri === 'drumaio://library/songs') {
          const songs = await toolRegistry.callTool('list_songs', {}, { source: 'mcp' });
          return {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(songs ?? null, null, 2) }],
          };
        }
        if (uri === 'drumaio://capabilities') {
          const caps = await toolRegistry.callTool('get_capabilities', {}, { source: 'mcp' });
          return {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(caps ?? null, null, 2) }],
          };
        }
        if (uri === 'drumaio://sounds/catalog') {
          const sounds = await toolRegistry.callTool('configure_drum_kit', { listCatalog: true }, { source: 'mcp' });
          return {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(sounds?.catalog ?? sounds ?? null, null, 2) }],
          };
        }
        if (uri === 'drumaio://rhythm-packs') {
          const packs = await toolRegistry.callTool('list_rhythm_packs', {}, { source: 'mcp' });
          return {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(packs ?? null, null, 2) }],
          };
        }
        if (uri.startsWith('drumaio://skills/')) {
          const id = decodeURIComponent(uri.slice('drumaio://skills/'.length));
          if (!skillsManager || typeof skillsManager.readSkill !== 'function') {
            const err = new Error('Skills manager unavailable');
            err.rpcCode = -32603;
            throw err;
          }
          const skill = await skillsManager.readSkill(id);
          return {
            contents: [
              {
                uri,
                mimeType: 'text/markdown',
                text: formatSkillText(skill),
              },
            ],
          };
        }
        const err = new Error(`Unknown resource URI: ${uri}`);
        err.rpcCode = -32002;
        throw err;
      }

      case 'prompts/list': {
        const skills = skillsManager && typeof skillsManager.listSkills === 'function'
          ? await skillsManager.listSkills()
          : [];
        return {
          prompts: (skills || [])
            .filter((s) => s?.id)
            .map((skill) => ({
              name: `skill:${skill.id}`,
              description: skill.description || skill.name || skill.id,
              arguments: [
                {
                  name: 'context',
                  description: 'Optional task context for applying this skill',
                  required: false,
                },
              ],
            })),
        };
      }

      case 'prompts/get': {
        const promptName = params?.name;
        if (typeof promptName !== 'string' || !promptName) {
          const err = new Error('Missing prompt name');
          err.rpcCode = -32602;
          throw err;
        }
        const id = promptName.startsWith('skill:') ? promptName.slice('skill:'.length) : promptName;
        if (!skillsManager || typeof skillsManager.readSkill !== 'function') {
          const err = new Error('Skills manager unavailable');
          err.rpcCode = -32603;
          throw err;
        }
        const skill = await skillsManager.readSkill(id);
        let text = formatSkillText(skill);
        const extra = params?.arguments?.context;
        if (typeof extra === 'string' && extra.trim()) {
          text += `\n\nContext:\n${extra.trim()}`;
        }
        return {
          description: skill?.description || skill?.name || id,
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text,
              },
            },
          ],
        };
      }

      default: {
        const err = new Error(`Method not found: ${method}`);
        err.rpcCode = -32601;
        throw err;
      }
    }
  }

  async function handleRequest(req, res) {
    if (!isValidLoopbackHost(req.headers.host)) {
      sendJson(res, 403, { error: 'Forbidden host' });
      return;
    }
    if (!isAuthorized(req.headers.authorization, token)) {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      sendJson(res, 200, { ok: true, protocolVersion: PROTOCOL_VERSION });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/mcp') {
      const contentLength = Number(req.headers['content-length']);
      if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        sendJson(res, 413, jsonRpcError(null, -32600, 'Request body exceeds 2MB limit'), true);
        req.resume();
        return;
      }

      let rawBody;
      try {
        rawBody = await readJsonBody(req, MAX_BODY_BYTES);
      } catch (err) {
        if (err.statusCode === 413) {
          sendJson(res, 413, jsonRpcError(null, -32600, 'Request body exceeds 2MB limit'), true);
          req.resume();
          return;
        }
        sendJson(res, 400, jsonRpcError(null, -32700, err.message || 'Failed to read body'));
        return;
      }

      let msg;
      try {
        msg = JSON.parse(rawBody);
      } catch {
        sendJson(res, 400, jsonRpcError(null, -32700, 'Parse error'));
        return;
      }

      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
        sendJson(res, 400, jsonRpcError(msg?.id ?? null, -32600, 'Invalid Request'));
        return;
      }

      const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
      if (!hasId) {
        if (msg.method === 'notifications/initialized' || msg.method.startsWith('notifications/')) {
          res.writeHead(202);
          res.end();
          return;
        }
        try {
          await handleRpcMethod(msg.method, msg.params);
        } catch {
          // Notifications do not emit JSON-RPC error responses.
        }
        res.writeHead(202);
        res.end();
        return;
      }

      try {
        const result = await handleRpcMethod(msg.method, msg.params);
        sendJson(res, 200, jsonRpcResult(msg.id, result));
      } catch (err) {
        const code = Number.isInteger(err?.rpcCode) ? err.rpcCode : -32603;
        sendJson(res, 200, jsonRpcError(msg.id, code, err?.message || 'Internal error'));
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  }

  let startPromise = null;

  async function start() {
    if (running) {
      return getStatus();
    }
    if (startPromise) {
      return startPromise;
    }
    startPromise = (async () => {
    token = randomBytes(32).toString('hex');
    server = http.createServer((req, res) => {
      void handleRequest(req, res).catch((err) => {
        if (!res.headersSent) {
          sendJson(res, 500, jsonRpcError(null, -32603, err?.message || 'Internal server error'));
        } else if (!res.writableEnded) {
          res.end();
        }
      });
    });

    await new Promise((resolvePromise, reject) => {
      const onError = (err) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolvePromise();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });

    const addr = server.address();
    url = `http://127.0.0.1:${addr.port}/mcp`;
    running = true;

    if (bridgePath) {
      await mkdir(dataRoot, { recursive: true });
      const payload = JSON.stringify(
        {
          url,
          token,
          pid: process.pid,
          startedAt: new Date().toISOString(),
          protocolVersion: PROTOCOL_VERSION,
        },
        null,
        2
      );
      const pendingPath = bridgePath + '.pending';
      await writeFile(pendingPath, payload, { mode: 0o600 });
      await rename(pendingPath, bridgePath);
      await chmod(bridgePath, 0o600).catch(() => {});
    }

    return getStatus();
    })().finally(() => { startPromise = null; });
    return startPromise;
  }

  async function stop() {
    const activeServer = server;
    server = null;
    running = false;
    token = null;
    url = null;

    if (activeServer) {
      await new Promise((resolvePromise) => {
        activeServer.close(() => resolvePromise());
        activeServer.closeAllConnections?.();
      });
    }

    if (bridgePath) {
      await rm(bridgePath, { force: true }).catch(() => {});
      await rm(bridgePath + '.pending', { force: true }).catch(() => {});
    }
  }

  return {
    start,
    stop,
    getStatus,
    getClientConfigSnippet,
  };
}

module.exports = {
  createMcpServer,
  PROTOCOL_VERSION,
};
