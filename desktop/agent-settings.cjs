'use strict';

const { mkdir, readFile, rename, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

const PROVIDERS = Object.freeze(['openai-compatible', 'local-cli', 'external-mcp']);
const CLI_PRESETS = Object.freeze([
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
  'custom',
]);
const CLI_EFFORT_LEVELS = Object.freeze([
  '',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
]);
const DEFAULT_ACTIVE_SKILLS = Object.freeze(['drum-score-review', 'workbench-customize']);

const DEFAULT_SETTINGS = Object.freeze({
  provider: 'openai-compatible',
  endpoint: '',
  model: '',
  encryptedKey: '',
  cliPreset: 'claude',
  cliCommand: '',
  cliArgs: '',
  cliModel: '',
  cliEffort: '',
  mcpEnabled: true,
  activeSkills: [...DEFAULT_ACTIVE_SKILLS],
});

function validateEndpoint(value) {
  if (typeof value !== 'string') {
    throw new Error('Invalid endpoint: must be a string');
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid endpoint URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('Invalid endpoint: only http/https URLs without credentials are allowed');
  }
  return parsed.href;
}

function assertEncryptionAvailable(safeStorage) {
  const unavailable =
    !safeStorage ||
    typeof safeStorage.isEncryptionAvailable !== 'function' ||
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' &&
      typeof safeStorage.getSelectedStorageBackend === 'function' &&
      safeStorage.getSelectedStorageBackend() === 'basic_text');
  if (unavailable) {
    throw new Error('OS key encryption unavailable / 系统密钥加密不可用');
  }
}

function normalizeLoaded(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let endpoint = '';
  if (typeof src.endpoint === 'string' && src.endpoint.trim()) {
    try {
      endpoint = validateEndpoint(src.endpoint);
    } catch {
      endpoint = '';
    }
  }
  return {
    provider: PROVIDERS.includes(src.provider) ? src.provider : DEFAULT_SETTINGS.provider,
    endpoint,
    model: typeof src.model === 'string' ? src.model.slice(0, 200) : DEFAULT_SETTINGS.model,
    encryptedKey: typeof src.encryptedKey === 'string' ? src.encryptedKey : '',
    cliPreset: CLI_PRESETS.includes(src.cliPreset) ? src.cliPreset : DEFAULT_SETTINGS.cliPreset,
    cliCommand: typeof src.cliCommand === 'string' ? src.cliCommand : '',
    cliArgs: typeof src.cliArgs === 'string' ? src.cliArgs : '',
    cliModel: typeof src.cliModel === 'string' && !/[\r\n\0]/.test(src.cliModel) ? src.cliModel.slice(0, 200) : '',
    cliEffort: typeof src.cliEffort === 'string' && CLI_EFFORT_LEVELS.includes(src.cliEffort.toLowerCase()) ? src.cliEffort.toLowerCase() : '',
    mcpEnabled: typeof src.mcpEnabled === 'boolean' ? src.mcpEnabled : DEFAULT_SETTINGS.mcpEnabled,
    activeSkills: Array.isArray(src.activeSkills)
      ? src.activeSkills.filter((item) => typeof item === 'string' && item.trim().length > 0)
      : [...DEFAULT_ACTIVE_SKILLS],
  };
}

function toPublic(settings) {
  return {
    provider: settings.provider,
    endpoint: settings.endpoint,
    model: settings.model,
    hasKey: Boolean(settings.encryptedKey),
    cliPreset: settings.cliPreset,
    cliCommand: settings.cliCommand,
    cliArgs: settings.cliArgs,
    cliModel: settings.cliModel,
    cliEffort: settings.cliEffort,
    mcpEnabled: settings.mcpEnabled,
    activeSkills: [...settings.activeSkills],
  };
}

function applyPatch(current, patch, safeStorage) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Invalid agent settings patch');
  }

  const next = {
    ...current,
    activeSkills: [...current.activeSkills],
  };

  if (patch.provider !== undefined) {
    if (!PROVIDERS.includes(patch.provider)) {
      throw new Error(`Unsupported provider: ${String(patch.provider)}`);
    }
    next.provider = patch.provider;
  }

  if (patch.endpoint !== undefined) {
    next.endpoint = validateEndpoint(patch.endpoint);
  }

  if (patch.model !== undefined) {
    if (typeof patch.model !== 'string' || patch.model.length > 200) {
      throw new Error('Invalid model: must be a string up to 200 characters');
    }
    next.model = patch.model;
  }

  if (patch.cliPreset !== undefined) {
    if (!CLI_PRESETS.includes(patch.cliPreset)) {
      throw new Error(`Unsupported CLI preset: ${String(patch.cliPreset)}`);
    }
    next.cliPreset = patch.cliPreset;
  }

  if (patch.cliCommand !== undefined) {
    if (typeof patch.cliCommand !== 'string' || /[\r\n\0]/.test(patch.cliCommand) || patch.cliCommand.length > 500) {
      throw new Error('Invalid cliCommand');
    }
    next.cliCommand = patch.cliCommand;
  }

  if (patch.cliArgs !== undefined) {
    if (typeof patch.cliArgs !== 'string' || /[\r\n\0]/.test(patch.cliArgs) || patch.cliArgs.length > 2000) {
      throw new Error('Invalid cliArgs');
    }
    next.cliArgs = patch.cliArgs;
  }

  if (patch.cliModel !== undefined) {
    if (typeof patch.cliModel !== 'string' || /[\r\n\0]/.test(patch.cliModel) || patch.cliModel.length > 200) {
      throw new Error('Invalid cliModel');
    }
    next.cliModel = patch.cliModel.trim();
  }

  if (patch.cliEffort !== undefined) {
    if (typeof patch.cliEffort !== 'string') {
      throw new Error('Invalid cliEffort');
    }
    const effort = patch.cliEffort.trim().toLowerCase();
    if (!CLI_EFFORT_LEVELS.includes(effort)) {
      throw new Error(`Unsupported cliEffort: ${effort}`);
    }
    next.cliEffort = effort;
  }

  if (patch.mcpEnabled !== undefined) {
    if (typeof patch.mcpEnabled !== 'boolean') {
      throw new Error('Invalid mcpEnabled: must be a boolean');
    }
    next.mcpEnabled = patch.mcpEnabled;
  }

  if (patch.activeSkills !== undefined) {
    if (!Array.isArray(patch.activeSkills) || patch.activeSkills.some((s) => typeof s !== 'string')) {
      throw new Error('Invalid activeSkills: must be an array of strings');
    }
    next.activeSkills = patch.activeSkills.map((s) => s.trim()).filter(Boolean);
  }

  if (patch.clearKey === true) {
    next.encryptedKey = '';
  }

  if (patch.key !== undefined) {
    if (typeof patch.key !== 'string') {
      throw new Error('Invalid key: must be a string');
    }
    if (patch.key.length > 0) {
      assertEncryptionAvailable(safeStorage);
      next.encryptedKey = safeStorage.encryptString(patch.key).toString('base64');
    }
  }

  return next;
}

/**
 * Create an encrypted Main-Process store for agent provider & CLI settings.
 * @param {{ dataRoot: string, safeStorage?: any }} options
 */
function createAgentSettings({ dataRoot, safeStorage }) {
  if (typeof dataRoot !== 'string' || !dataRoot) {
    throw new Error('dataRoot is required');
  }
  const settingsPath = join(dataRoot, 'agent-settings.json');
  let writeQueue = Promise.resolve();

  async function loadStored() {
    try {
      const content = await readFile(settingsPath, 'utf8');
      return normalizeLoaded(JSON.parse(content));
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        return normalizeLoaded({});
      }
      throw new Error('Cannot read agent settings / 无法读取 Agent 设置');
    }
  }

  async function readPublic() {
    return toPublic(await loadStored());
  }

  async function readInternal() {
    const stored = await loadStored();
    let key = '';
    if (stored.encryptedKey && safeStorage && typeof safeStorage.decryptString === 'function') {
      key = safeStorage.decryptString(Buffer.from(stored.encryptedKey, 'base64'));
    }
    return {
      ...toPublic(stored),
      key,
    };
  }

  function write(patch) {
    const task = writeQueue.then(async () => {
      const current = await loadStored();
      const next = applyPatch(current, patch, safeStorage);
      await mkdir(dataRoot, { recursive: true });
      const pendingPath = `${settingsPath}.pending`;
      await writeFile(pendingPath, JSON.stringify(next, null, 2), { mode: 0o600 });
      await rename(pendingPath, settingsPath);
      return toPublic(next);
    });
    writeQueue = task.catch(() => {});
    return task;
  }

  return {
    readPublic,
    readInternal,
    write,
  };
}

module.exports = {
  PROVIDERS,
  CLI_PRESETS,
  CLI_EFFORT_LEVELS,
  DEFAULT_SETTINGS,
  validateEndpoint,
  assertEncryptionAvailable,
  createAgentSettings,
};
