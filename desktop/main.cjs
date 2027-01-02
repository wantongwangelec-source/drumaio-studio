const { app, BrowserWindow, Menu, Notification, clipboard, crashReporter, dialog, ipcMain, safeStorage, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { rmSync } = require('node:fs');
const { readFile, writeFile, rename } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { prepareRuntime, resolveSharedRuntimeRoot, readSystemMemory, evaluateMemoryStatus } = require('./runtime.cjs');
const { resolveDevConfig } = require('./dev-origin.cjs');
const { createAgentPolicy } = require('./agent-policy.cjs');
const { createWorkspaceUIStore } = require('./workspace-ui.cjs');
const { createSkillsManager } = require('./skills-manager.cjs');
const { createToolRegistry } = require('./tool-registry.cjs');
const { createMcpServer } = require('./mcp-server.cjs');
const { createAgentSettings, validateEndpoint } = require('./agent-settings.cjs');
const { createAgentRuntime, detectLocalClis, discoverCliModels, readCliUsage } = require('./agent-runtime.cjs');
const { createDiagnostics } = require('./diagnostics.cjs');

let updates;
let window, backend, origin, quitting = false, booting = false, cleanupDone = false;
let pendingFiles = process.argv.filter(x => /\.dmo$/i.test(x)).map(x => resolve(x));
const dataRoot = process.env.DRUMAIO_DATA_DIR || app.getPath('userData');
require('node:fs').mkdirSync(dataRoot, { recursive: true });
if (process.env.DRUMAIO_DATA_DIR) { app.setPath('userData', resolve(dataRoot)); }
const codeRoot = app.isPackaged ? join(process.resourcesPath, 'app') : resolve(__dirname, '..');
const secret = randomBytes(32).toString('hex');
// Every diagnostic artifact lives under <dataRoot>/logs. The bundle built from them never
// contains song media, preferences or key material — see desktop/diagnostics.cjs.
const diagnostics = createDiagnostics({
  dataRoot,
  app,
  secrets: [secret],
  // Both providers are best-effort: if the backend is down (the usual reason someone exports
  // logs) the bundle simply says "unavailable" rather than failing the export.
  library: async () => {
    const data = await callBackend('/api/videos');
    return Array.isArray(data?.videos) ? data.videos : [];
  },
  runtimeInfo: async () => {
    const caps = await callBackend('/api/capabilities');
    const rows = {
      'adt available': Boolean(caps?.adt),
      'adt missing modules': Array.isArray(caps?.missingAdt) ? caps.missingAdt.join(', ') || 'none' : 'unknown',
    };
    // torch / mps / cuda versions: an MPS driver crash and an OOM look identical from the
    // outside, so the report must say what the backend was actually running.
    for (const [key, value] of Object.entries(caps?.runtime || {})) {
      if (value !== null && value !== undefined && value !== '') rows[key] = value === true ? 'yes' : value === false ? 'no' : value;
    }
    return rows;
  },
});
const safeUiMode = process.env.DRUMAIO_SAFE_UI === '1' || process.argv.includes('--safe-ui');
const { devOrigin, backendPort: devBackendPort } = resolveDevConfig({ isPackaged: app.isPackaged, env: process.env });
const uiOrigin = () => devOrigin || origin;
const setupUrl = new URL('setup.html', `file://${__dirname.replaceAll('\\', '/')}/`).href;
const allowedUrl = url => Boolean(
  url === setupUrl ||
  (origin && (url === origin || url.startsWith(origin + '/'))) ||
  (devOrigin && (url === devOrigin || url.startsWith(devOrigin + '/')))
);

const pendingCommands = new Map();
const pendingApprovals = new Map();

const agentPolicy = createAgentPolicy({ dataRoot });
const rawWorkspaceUI = createWorkspaceUIStore({ dataRoot, safeMode: safeUiMode });
const skillsManager = createSkillsManager({ codeRoot, dataRoot });
const agentSettings = createAgentSettings({ dataRoot, safeStorage });

function broadcastWorkspaceUI(state) {
  if (window && !window.isDestroyed()) {
    window.webContents.send('workspace-ui-changed', state);
  }
  return state;
}

const workspaceUI = {
  getState: () => rawWorkspaceUI.getState(),
  previewDiff: ops => rawWorkspaceUI.previewDiff(ops),
  listHistory: () => rawWorkspaceUI.listHistory(),
  applyPatch: async payload => broadcastWorkspaceUI(await rawWorkspaceUI.applyPatch(payload)),
  rollback: async revision => broadcastWorkspaceUI(await rawWorkspaceUI.rollback(revision)),
  reset: async () => broadcastWorkspaceUI(await rawWorkspaceUI.reset()),
};

async function callBackend(path, init = {}) {
  if (!origin) throw new Error('Backend is not ready');
  const headers = {
    'X-Drumaio-Session': secret,
    ...(init.body && typeof init.body !== 'string' ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers || {}),
  };
  const body = init.body && typeof init.body !== 'string' ? JSON.stringify(init.body) : init.body;
  const timeoutMs =
    typeof init.timeoutMs === 'number' && Number.isFinite(init.timeoutMs)
      ? Math.max(3000, Math.min(60000, Math.round(init.timeoutMs)))
      : 15000;
  const res = await fetch(origin + path, {
    method: init.method || 'GET',
    headers,
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok || (data && typeof data === 'object' && data.ok === false)) {
    throw new Error((data && (data.error || data.err || data.detail)) || `Backend HTTP ${res.status}`);
  }
  return data;
}

function dispatchWorkbench(command) {
  if (!window || window.isDestroyed()) {
    return Promise.reject(new Error('Workbench window is not available'));
  }
  const requestId = randomUUID();
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      pendingCommands.delete(requestId);
      rejectPromise(new Error(`Workbench command "${command.type}" timed out`));
    }, command.type === 'score_tool' ? 60000 : 15000); // Reading six stems of a long song takes longer.
    pendingCommands.set(requestId, { resolve: resolvePromise, reject: rejectPromise, timer });
    window.webContents.send('workbench-command', { ...command, requestId });
  });
}

function requestApproval(request) {
  if (!window || window.isDestroyed()) {
    return Promise.resolve('deny');
  }
  const requestId = randomUUID();
  return new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      pendingApprovals.delete(requestId);
      resolvePromise('deny');
    }, 120000);
    pendingApprovals.set(requestId, { resolve: resolvePromise, timer });
    window.webContents.send('agent-approval-request', { ...request, requestId });
  });
}

function notifyLibraryChanged(info = {}) {
  if (window && !window.isDestroyed()) {
    window.webContents.send('library-changed', info);
  }
}

const toolRegistry = createToolRegistry({
  policy: agentPolicy,
  requestApproval,
  workspaceUI,
  skillsManager,
  dispatchWorkbench,
  callBackend,
  notifyLibraryChanged,
});

const mcpServer = createMcpServer({
  dataRoot,
  toolRegistry,
  workspaceUI,
  skillsManager,
  getWorkbenchState: () => dispatchWorkbench({ type: 'get_workbench_state' }),
  getActiveSkills: async () => (await agentSettings.read()).activeSkills,
  execPath: process.execPath,
  isPackaged: app.isPackaged,
  codeRoot,
});

const agentRuntime = createAgentRuntime({
  agentSettings,
  toolRegistry,
  skillsManager,
  mcpServer,
  codeRoot,
  dataRoot,
  execPath: process.execPath,
  isPackaged: app.isPackaged,
  emitEvent: event => {
    if (window && !window.isDestroyed()) {
      window.webContents.send('agent-event', event);
    }
  },
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // Native crash dumps (GPU / renderer / main-process hard crashes) go next to our logs. The
  // uploader is never used — the bundle in Settings → Diagnostics is the only way they leave.
  try {
    if (typeof crashReporter !== 'undefined' && typeof crashReporter.start === 'function') {
      crashReporter.start({
        productName: 'Drumaio Studio',
        companyName: 'Dongtai Wantongwang Electronic Trading Co., Ltd',
        submitURL: '',
        uploadToServer: false,
        compress: true,
        extra: { version: app.getVersion(), platform: process.platform, arch: process.arch },
      });
    }
  } catch {
    // Crash reporting is best-effort; never block startup on it.
  }
  process.on('uncaughtException', error => {
    try { diagnostics.record('uncaught-exception', { message: error?.message, stack: String(error?.stack || '').slice(0, 4000) }); } catch {}
  });
  app.on('second-instance', (_, argv) => { pendingFiles.push(...argv.filter(x => /\.dmo$/i.test(x)).map(x => resolve(x))); window?.show(); void importPending(); });
  app.on('open-file', (event, path) => { event.preventDefault(); pendingFiles.push(path); void importPending(); });
  app.whenReady().then(() => {
    if (process.platform === 'darwin' && typeof Menu.buildFromTemplate === 'function') {
      // Preserve native macOS clipboard/edit shortcuts (Cmd+C/V/X/A/Z) in inputs while keeping a minimal menu.
      Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]));
    } else {
      Menu.setApplicationMenu(null);
    }
    return createWindow();
  });
}

// Restrict privileged IPC to the workbench main frame at trusted origins only.
function trusted(event) {
  return Boolean(
    window &&
    event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame &&
    allowedUrl(event.senderFrame.url)
  );
}

const VALID_LANGUAGE_CODES = new Set([
  'system', 'zh', 'en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'fr', 'de', 'es', 'pt',
  'it', 'ru', 'ar', 'hi', 'th', 'vi', 'id', 'ms', 'tr', 'pl', 'nl', 'sv', 'da', 'fi', 'no',
]);

ipcMain.handle('system-language', event => {
  if (!trusted(event)) throw Error('Forbidden');
  return app.getPreferredSystemLanguages()[0] || app.getLocale();
});
ipcMain.handle('clipboard-write', (event, text) => {
  if (!trusted(event)) throw new Error('Forbidden');
  clipboard.writeText(String(text ?? ''));
  return true;
});
ipcMain.handle('show-notification', (event, payload) => {
  if (!trusted(event)) throw new Error('Forbidden');
  if (typeof Notification?.isSupported !== 'function' || !Notification.isSupported()) return false;
  const title = String(payload?.title ?? 'Drumaio Studio').replace(/[\r\n]+/g, ' ').trim().slice(0, 120) || 'Drumaio Studio';
  const body = String(payload?.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 280);
  try {
    const note = new Notification({ title, body });
    note.on('click', () => {
      if (!window || window.isDestroyed()) return;
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    });
    note.show();
    return true;
  } catch {
    return false;
  }
});
ipcMain.handle('retry-setup', event => { if (trusted(event)) void boot(); });

// Diagnostics: everything below is read-only on the user's data and writes only into
// <dataRoot>/logs or a file the user picked in a native save dialog.
ipcMain.handle('diagnostics-info', async event => {
  if (!trusted(event)) throw new Error('Forbidden');
  return { logsDir: diagnostics.logsDir, system: await diagnostics.systemInfo() };
});
ipcMain.handle('diagnostics-export', async (event) => {
  if (!trusted(event)) throw new Error('Forbidden');
  // Never accept an arbitrary destination from the renderer: the native dialog is the consent step.
  const stamp = new Date().toISOString().slice(0, 10);
  const picked = await dialog.showSaveDialog(window, {
    title: 'Export logs / 导出日志',
    defaultPath: join(app.getPath('documents'), `drumaio-logs-${stamp}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'All files', extensions: ['*'] }],
  });
  if (picked.canceled || !picked.filePath) return { canceled: true };
  const destination = picked.filePath;
  diagnostics.record('diagnostics-export', { destination });
  const result = await diagnostics.exportBundle({ destination });
  diagnostics.record('diagnostics-exported', { bytes: result.bytes });
  return { ...result, canceled: false };
});
ipcMain.handle('system-status-read', event => {
  if (!trusted(event)) throw new Error('Forbidden');
  const mem = evaluateMemoryStatus(readSystemMemory());
  return {
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    ...mem,
    safeModeRecovered: safeModeRelaunches > 0,
  };
});
// The renderer has no Node access (sandbox + contextIsolation), so uncaught errors there can
// only reach disk through this channel. Rate limited inside diagnostics.cjs.
ipcMain.on('renderer-error', (event, error) => {
  if (!trusted(event) || !error || typeof error !== 'object') return;
  diagnostics.logRendererError(error);
});
const VALID_DRUM_MIX_NAMES = new Set([
  'China', 'Crash 1', 'Crash 2', 'Hi-Hat Open', 'Hi-Hat Closed',
  'Ride', 'Tom 1', 'Tom 2', 'Snare', 'Tom 3', 'Kick',
]);
function sanitizeDrumMixPref(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = {};
  for (const [drum, entry] of Object.entries(raw)) {
    if (!VALID_DRUM_MIX_NAMES.has(drum) || !entry || typeof entry !== 'object') continue;
    const v = entry.volume;
    const c = entry.color;
    const volume = typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 200 && v % 5 === 0 ? v : 100;
    const color = typeof c === 'number' && Number.isInteger(c) && c >= 0 && c < 7 ? c : -1;
    if (volume !== 100 || color !== -1) out[drum] = { volume, color };
  }
  return out;
}

ipcMain.handle('preferences-read', async event => {
  if (!trusted(event)) throw new Error('Forbidden');
  try {
    const raw = JSON.parse(await readFile(join(dataRoot, 'preferences.json'), 'utf8'));
    const drumMix = sanitizeDrumMixPref(raw.drumMix);
    return {
      language: typeof raw.language === 'string' && VALID_LANGUAGE_CODES.has(raw.language) ? raw.language : undefined,
      theme: typeof raw.theme === 'string' && raw.theme.length <= 40 ? raw.theme : undefined,
      naturalSpacing: typeof raw.naturalSpacing === 'boolean' ? raw.naturalSpacing : undefined,
      defaultRoute: ['auto', 'omr', 'adt', 'ai'].includes(raw.defaultRoute) ? raw.defaultRoute : undefined,
      showDrumLabels: typeof raw.showDrumLabels === 'boolean' ? raw.showDrumLabels : undefined,
      barsPerRow: ['auto', '1', '2', '3', '4'].includes(raw.barsPerRow) ? raw.barsPerRow : undefined,
      cursorStep: ['sixteenth', 'beat', 'note'].includes(raw.cursorStep) ? raw.cursorStep : undefined,
      ...(['paren-gray', 'paren', 'small'].includes(raw.ghostNoteStyle) ? { ghostNoteStyle: raw.ghostNoteStyle } : {}),
      ...(drumMix ? { drumMix } : {}),
      onboardingCompleted: typeof raw.onboardingCompleted === 'boolean' ? raw.onboardingCompleted : undefined,
      pdfImportMode: ['ask', 'ai-vision', 'local-omr'].includes(raw.pdfImportMode) ? raw.pdfImportMode : undefined,
      videoImportMode: ['ask', 'ai-vision', 'local-omr', 'local-adt', 'local-auto'].includes(raw.videoImportMode) ? raw.videoImportMode : undefined,
    };
  } catch {
    return {};
  }
});
ipcMain.handle('preferences-write', async (event, prefs) => {
  if (!trusted(event)) throw new Error('Forbidden');
  if (!prefs || typeof prefs !== 'object') throw new Error('Invalid preferences');
  let prev = {};
  try { prev = JSON.parse(await readFile(join(dataRoot, 'preferences.json'), 'utf8')); } catch {}
  const next = { ...prev };
  if (typeof prefs.language === 'string' && VALID_LANGUAGE_CODES.has(prefs.language)) next.language = prefs.language;
  if (typeof prefs.theme === 'string' && prefs.theme.length > 0 && prefs.theme.length <= 40) next.theme = prefs.theme;
  if (typeof prefs.naturalSpacing === 'boolean') next.naturalSpacing = prefs.naturalSpacing;
  if (['auto', 'omr', 'adt', 'ai'].includes(prefs.defaultRoute)) next.defaultRoute = prefs.defaultRoute;
  if (typeof prefs.showDrumLabels === 'boolean') next.showDrumLabels = prefs.showDrumLabels;
  if (['auto', '1', '2', '3', '4'].includes(prefs.barsPerRow)) next.barsPerRow = prefs.barsPerRow;
  if (['sixteenth', 'beat', 'note'].includes(prefs.cursorStep)) next.cursorStep = prefs.cursorStep;
  if (['paren-gray', 'paren', 'small'].includes(prefs.ghostNoteStyle)) next.ghostNoteStyle = prefs.ghostNoteStyle;
  if (prefs.drumMix !== undefined) {
    const cleanMix = sanitizeDrumMixPref(prefs.drumMix);
    if (cleanMix !== undefined) next.drumMix = cleanMix;
  }
  if (typeof prefs.onboardingCompleted === 'boolean') next.onboardingCompleted = prefs.onboardingCompleted;
  if (['ask', 'ai-vision', 'local-omr'].includes(prefs.pdfImportMode)) next.pdfImportMode = prefs.pdfImportMode;
  if (['ask', 'ai-vision', 'local-omr', 'local-adt', 'local-auto'].includes(prefs.videoImportMode)) next.videoImportMode = prefs.videoImportMode;
  const path = join(dataRoot, 'preferences.json');
  await writeFile(path + '.pending', JSON.stringify(next), { mode: 0o600 });
  await rename(path + '.pending', path);
  return next;
});
ipcMain.handle('ai-settings-read', async event => {
  if (!trusted(event)) throw new Error('Forbidden');
  try {
    const v = JSON.parse(await readFile(join(dataRoot, 'ai-settings.json'), 'utf8'));
    const out = {
      ...v,
      key: v.encryptedKey ? safeStorage.decryptString(Buffer.from(v.encryptedKey, 'base64')) : '',
      encryptedKey: undefined,
    };
    if (out.endpoint || out.model || out.key) return out;
  } catch {
    // Fall through to shared agent-settings.json if legacy ai-settings.json is absent.
  }
  try {
    const agent = await agentSettings.readInternal();
    if (agent.endpoint || agent.model || agent.key) {
      return { endpoint: agent.endpoint || '', model: agent.model || '', key: agent.key || '' };
    }
  } catch {
    // Ignore decryption/read failures and return empty defaults.
  }
  return { endpoint: '', model: '', key: '' };
});
ipcMain.handle('ai-settings-write', async (event, settings) => {
  if (!trusted(event)) throw new Error('Forbidden');
  if (!settings || typeof settings.key !== 'string' || typeof settings.endpoint !== 'string' || typeof settings.model !== 'string') throw new Error('Invalid settings');
  const href = validateEndpoint(settings.endpoint);
  if (!href) throw new Error('Invalid endpoint');
  if (settings.key && (!safeStorage.isEncryptionAvailable() || process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) throw new Error('OS key storage unavailable; use a session-only key. / 系统密钥存储不可用，请使用本次会话密钥。');
  const value = { endpoint: href, model: settings.model.slice(0, 200), encryptedKey: settings.key ? safeStorage.encryptString(settings.key).toString('base64') : '' };
  const path = join(dataRoot, 'ai-settings.json');
  await writeFile(path + '.pending', JSON.stringify(value), { mode: 0o600 });
  await rename(path + '.pending', path);
  return true;
});

// Workspace Live UI Overlay IPC
ipcMain.handle('ui-overlay-read', event => {
  if (!trusted(event)) throw new Error('Forbidden');
  return workspaceUI.getState();
});
ipcMain.handle('ui-overlay-patch', async (event, payload) => {
  if (!trusted(event)) throw new Error('Forbidden');
  if (Array.isArray(payload)) {
    return workspaceUI.applyPatch({ ops: payload, source: 'ui-studio' });
  }
  return workspaceUI.applyPatch({
    ops: payload?.ops,
    summary: payload?.summary,
    source: payload?.source || 'ui-studio',
  });
});
ipcMain.handle('ui-overlay-rollback', async (event, revision) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return workspaceUI.rollback(revision);
});
ipcMain.handle('ui-overlay-reset', async event => {
  if (!trusted(event)) throw new Error('Forbidden');
  return workspaceUI.reset();
});

// Skills IPC
ipcMain.handle('skills-list', event => {
  if (!trusted(event)) throw new Error('Forbidden');
  return skillsManager.listSkills();
});
ipcMain.handle('skills-read', (event, id) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return skillsManager.readSkill(id);
});
ipcMain.handle('skills-save', async (event, payload) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return skillsManager.saveUserSkill(payload);
});
ipcMain.handle('skills-delete', async (event, id) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return skillsManager.deleteUserSkill(id);
});

// Agent Policy & Audit IPC
ipcMain.handle('agent-policy-read', event => {
  if (!trusted(event)) throw new Error('Forbidden');
  return agentPolicy.getPolicy();
});
ipcMain.handle('agent-policy-write', async (event, payload) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return agentPolicy.updatePolicy(payload);
});
ipcMain.handle('agent-audit-read', event => {
  if (!trusted(event)) throw new Error('Forbidden');
  return agentPolicy.getAuditLog();
});

// MCP Server IPC
ipcMain.handle('mcp-status-read', event => {
  if (!trusted(event)) throw new Error('Forbidden');
  return mcpServer.getStatus();
});
ipcMain.handle('mcp-toggle', async (event, enabled) => {
  if (!trusted(event)) throw new Error('Forbidden');
  const want = Boolean(enabled);
  await agentSettings.write({ mcpEnabled: want });
  if (want) await mcpServer.start();
  else await mcpServer.stop();
  return mcpServer.getStatus();
});

// Built-in Chat Agent IPC
ipcMain.handle('agent-settings-read', event => {
  if (!trusted(event)) throw new Error('Forbidden');
  return agentSettings.readPublic();
});
ipcMain.handle('agent-settings-write', async (event, patch) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return agentSettings.write(patch);
});
ipcMain.handle('agent-detect-clis', event => {
  if (!trusted(event)) throw new Error('Forbidden');
  return detectLocalClis();
});
ipcMain.handle('agent-discover-cli-models', (event, payload) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return discoverCliModels(payload?.preset, {
    command: payload?.command,
    forceRefresh: Boolean(payload?.refresh),
  });
});
ipcMain.handle('agent-read-cli-usage', (event, payload) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return readCliUsage(payload?.preset, {
    command: payload?.command,
    forceRefresh: Boolean(payload?.refresh),
  });
});
ipcMain.handle('agent-send', (event, payload) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return agentRuntime.sendMessage(payload || {});
});
ipcMain.handle('agent-cancel', (event, runId) => {
  if (!trusted(event)) throw new Error('Forbidden');
  return agentRuntime.cancelRun(runId);
});

// Workbench Command Bus & Approval IPC replies
ipcMain.on('workbench-command-result', (event, result) => {
  if (!trusted(event) || !result || typeof result.requestId !== 'string') return;
  const entry = pendingCommands.get(result.requestId);
  if (!entry) return;
  clearTimeout(entry.timer);
  pendingCommands.delete(result.requestId);
  if (result.ok) entry.resolve(result.result);
  else entry.reject(new Error(result.error || 'Workbench command failed'));
});

ipcMain.on('agent-approval-response', (event, response) => {
  if (!trusted(event) || !response || typeof response.requestId !== 'string') return;
  const entry = pendingApprovals.get(response.requestId);
  if (!entry) return;
  clearTimeout(entry.timer);
  pendingApprovals.delete(response.requestId);
  entry.resolve(response.decision || 'deny');
});

const STARTUP_THEME_BG = {
  Light: '#F7F7F7',
  Paper: '#F6F1E7',
  Sage: '#F1F6F3',
  Mist: '#F3F3F8',
  Peach: '#F9F2F0',
  Dracula: '#282a36',
  One: '#282c34',
  Gruvbox: '#282828',
  Monokai: '#272822',
  Campbell: '#000000',
  Solarized: '#002b36',
  Nord: '#2e3440',
  Night: '#1a1b26',
  Rose: '#191724',
  Yellow: '#2b2620',
};

async function createWindow() {
  let startupBg = '#F7F7F7';
  try {
    const raw = JSON.parse(await readFile(join(dataRoot, 'preferences.json'), 'utf8'));
    if (typeof raw?.theme === 'string' && STARTUP_THEME_BG[raw.theme]) startupBg = STARTUP_THEME_BG[raw.theme];
  } catch {}
  const iconPath = join(codeRoot, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  window = new BrowserWindow({ show: !process.env.DRUMAIO_SMOKE_EXIT, width: 1480, height: 960, minWidth: 960, minHeight: 640, autoHideMenuBar: true, icon: iconPath, backgroundColor: startupBg, title: 'Drumaio Studio', webPreferences: { preload: join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
  window.setMenuBarVisibility(false);
  window.removeMenu?.();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (!allowedUrl(url)) event.preventDefault(); });
  window.webContents.on('will-redirect', (event, url) => { if (!allowedUrl(url)) event.preventDefault(); });
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const reqUrl = details?.requestingUrl || contents.getURL();
    callback(contents === window.webContents && ['media', 'clipboard-sanitized-write', 'clipboard-write'].includes(permission) && allowedUrl(reqUrl));
  });
  window.webContents.session.on('will-download', (_, item) => { item.setSaveDialogOptions({ defaultPath: join(app.getPath('documents'), item.getFilename()) }); });
  window.on('closed', () => {
    for (const [id, entry] of pendingCommands.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Workbench window closed'));
      pendingCommands.delete(id);
    }
    for (const [id, entry] of pendingApprovals.entries()) {
      clearTimeout(entry.timer);
      entry.resolve('deny');
      pendingApprovals.delete(id);
    }
  });
  updates = require('./update-manager.cjs').createUpdateManager({ app, ipcMain, safeStorage, shell, window: () => window, trusted, dataRoot });
  window.webContents.on('render-process-gone', (_event, details) => {
    diagnostics.record('render-process-gone', { reason: details?.reason, exitCode: details?.exitCode });
  });
  // Auto-start MCP server eagerly unless the user explicitly disabled it.
  try {
    const agentCfg = await agentSettings.readPublic();
    if (agentCfg.mcpEnabled !== false) {
      await mcpServer.start().catch(() => {});
    }
  } catch {
    // Non-fatal: boot() retries MCP startup after backend comes up.
  }
  await window.loadFile(join(__dirname, 'setup.html'));
  void boot();
}

async function freePort() { return new Promise((resolvePromise, reject) => { const server = net.createServer(); server.on('error', reject); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolvePromise(port)); }); }); }

let bootAttempts = 0;
// How many times the backend has been relaunched in memory-safe mode after an OOM kill.
// Capped at one: if safe mode is killed too, the user is shown the "stopped" page instead.
let safeModeRelaunches = 0;
// True once the backend answered its first request, i.e. when the workbench may be showing it.
// `booting` alone cannot tell: it flips back only after `ready`, so a kill in between would
// otherwise neither recover nor show the "stopped" page.
let backendReady = false;
async function boot() {
  if (booting) return;
  booting = true;
  bootAttempts += 1;
  diagnostics.record('boot', { attempt: bootAttempts });
  const runtimeRoot = resolveSharedRuntimeRoot({ dataRoot, env: process.env });
  const memoryStatus = evaluateMemoryStatus(readSystemMemory());
  const progress = value => window?.webContents.send('setup-status', memoryStatus.lowMemory ? { memoryWarning: memoryStatus, ...value } : value);
  try {
    const runtime = await prepareRuntime(codeRoot, dataRoot, progress, undefined, { runtimeRoot });
    const launchMode = runtime.reused ? 'launch' : 'setup';
    const port = devBackendPort || await freePort();
    origin = `http://127.0.0.1:${port}`;
    // Scope session header injection to this workbench webContents and backend/dev-proxy routes only.
    const authUrls = devOrigin ? [origin + '/*', devOrigin + '/api/*'] : [origin + '/*'];
    const targetWebContentsId = window.webContents.id;
    window.webContents.session.webRequest.onBeforeSendHeaders({ urls: authUrls }, (details, callback) => {
      if (details.webContentsId === targetWebContentsId) {
        callback({ requestHeaders: { ...details.requestHeaders, 'X-Drumaio-Session': secret } });
      } else {
        callback({ requestHeaders: details.requestHeaders });
      }
    });
    backend = spawn(runtime.python, ['scripts/omr_studio.py'], { cwd: codeRoot, windowsHide: true, env: { ...runtime.env, PORT: String(port), DRUMAIO_DATA_DIR: dataRoot, DRUMAIO_SESSION: secret, DRUMAIO_REQUIRE_SPA: app.isPackaged ? '1' : '', DRUMAIO_NODE: process.execPath, ELECTRON_RUN_AS_NODE: '1', PYTHONUNBUFFERED: '1', ...(safeModeRelaunches ? { DRUMAIO_ADT_SAFE: '1' } : {}), PATH: join(codeRoot, 'assets', 'tools') + require('node:path').delimiter + process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] });
    // Tee everything the backend prints to <dataRoot>/logs/backend.log. The in-memory `failure`
    // tail only feeds the setup page; the file is what survives a crash and what the user can
    // send us via Settings → Diagnostics → Export logs.
    const backendLog = diagnostics.log('backend');
    // Separate Writables sharing one serialized writer so stdout closing early cannot end stderr.
    backend.stdout.pipe(backendLog.stream());
    backend.stderr.pipe(backendLog.stream());
    let failure = '';
    backend.stderr.on('data', data => { failure = (failure + data.toString()).slice(-4000); });
    let exited = false;
    backend.on('exit', (code, signal) => {
      exited = true;
      // `code` above 128 means the process was terminated by signal N = code - 128; Node
      // reports that as `code` on Windows and as `signal` on POSIX. Normalise so the log reads
      // the same everywhere, and snapshot memory: an OOM kill is the crash we most need to see.
      const signum = signal ? os.constants.signals[signal] : code > 128 ? code - 128 : null;
      diagnostics.record('backend-exit', {
        code, signal: signum ?? undefined, booting, quitting,
        ...(signum ? { meaning: `killed by signal ${signum}${signum === 9 ? ' (SIGKILL: OS out-of-memory killer or user force-quit)' : ''}` } : {}),
        freemem: os.freemem(), totalmem: os.totalmem(),
        stderrTail: failure.trim().slice(-2000) || undefined,
      });
      // SIGKILL while the backend was up to speed is the OS reclaiming memory (the Demucs
      // peak on a long song). No Python `except` can catch that, so the shell does: relaunch
      // once in memory-safe mode and let the backend resume the interrupted job itself. The
      // user sees "recovering", not "backend exited". A second kill means that did not help.
      const oomKilled = signum === 9 && backendReady && !quitting && safeModeRelaunches === 0;
      if (oomKilled) {
        safeModeRelaunches += 1;
        backendReady = false;
        diagnostics.record('oom-recovery', { attempt: safeModeRelaunches, freemem: os.freemem() });
        void window.loadFile(join(__dirname, 'setup.html')).then(() => {
          window.webContents.send('setup-status', { phase: 'retrying', reason: 'recovering' });
          void boot();
        });
        return;
      }
      if (!quitting && (backendReady || !booting)) {
        backendReady = false;
        void window.loadFile(join(__dirname, 'setup.html')).then(() => window.webContents.send('setup-status', { phase: 'stopped' }));
      }
    });
    diagnostics.record('backend-spawn', { port, python: runtime.python, launchMode });
    progress({
      phase: 'opening',
      mode: launchMode,
      overallPct: launchMode === 'launch' ? 60 : 90,
      steps: [
        { id: 'python', pct: 100 },
        { id: 'download', pct: 100 },
        { id: 'install', pct: 100 },
        { id: 'backend', pct: 35 },
      ],
    });
    const deadline = Date.now() + 60000;
    let pollTick = 0;
    while (Date.now() < deadline) {
      if (exited) throw new Error(failure || 'Backend failed');
      try {
        const r = await fetch(origin + '/api/songs', { headers: { 'X-Drumaio-Session': secret }, signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          backendReady = true;
          progress({
            phase: 'opening',
            mode: launchMode,
            overallPct: 100,
            steps: [
              { id: 'python', pct: 100 },
              { id: 'download', pct: 100 },
              { id: 'install', pct: 100 },
              { id: 'backend', pct: 100 },
            ],
          });
          const currentAgentSettings = await agentSettings.readPublic();
          if (currentAgentSettings.mcpEnabled !== false && !mcpServer.getStatus().running) {
            await mcpServer.start().catch(() => {});
          }
          await window.loadURL(uiOrigin());
          await importPending();
          if (!process.env.DRUMAIO_SMOKE_EXIT) void updates.ready();
          if (process.env.DRUMAIO_SMOKE_EXIT) {
            for (let i = 0; i < 100; i++) {
              const ready = await window.webContents.executeJavaScript('Boolean(document.querySelector("#drumaio-spa-ready") && document.querySelector("#desktopLanguage") && document.querySelector("#desktopUpdates") && document.querySelector("#agentToggle") && typeof window.drumaioPrepareRestart === "function")');
              if (ready) {
                await writeFile(join(dataRoot, 'smoke-passed.json'), JSON.stringify({ version: app.getVersion(), title: window.getTitle(), origin, uiOrigin: uiOrigin(), packaged: app.isPackaged, spa: true, mcpRunning: mcpServer.getStatus().running }));
                app.quit();
                return;
              }
              await new Promise(resolvePromise => setTimeout(resolvePromise, 100));
            }
            throw Error('React SPA workbench UI did not become ready');
          }
          return;
        }
      } catch (error) {
        if (process.env.DRUMAIO_SMOKE_EXIT && error.message?.includes('UI did not')) throw error;
      }
      await new Promise(r => setTimeout(r, 250));
      pollTick += 1;
      if (pollTick % 2 === 0) {
        const bPct = Math.min(92, 35 + pollTick * 3);
        progress({
          phase: 'opening',
          mode: launchMode,
          overallPct:
            launchMode === 'launch'
              ? Math.min(96, 60 + pollTick * 3)
              : Math.min(99, Math.round(88 + bPct * 0.12)),
          steps: [
            { id: 'python', pct: 100 },
            { id: 'download', pct: 100 },
            { id: 'install', pct: 100 },
            { id: 'backend', pct: bPct },
          ],
        });
      }
    }
    throw Object.assign(new Error('Backend startup timed out'), { setupPhase: 'timeout' });
  } catch (error) {
    const setupReason = error && typeof error.setupReason === 'string' ? error.setupReason : undefined;
    const setupMeta = error && error.setupMeta && typeof error.setupMeta === 'object' ? error.setupMeta : undefined;
    diagnostics.record('boot-failed', { message: error.message, phase: error.setupPhase || 'failed', ...(setupReason ? { reason: setupReason } : {}) });
    await updates?.failed();
    backend?.kill(); backend = undefined; origin = undefined;
    window?.webContents.send('setup-status', {
      phase: error.setupPhase || 'failed',
      ...(setupReason ? { reason: setupReason } : {}),
      ...(setupMeta ? { meta: setupMeta } : {}),
      ...(memoryStatus.lowMemory ? { memoryWarning: memoryStatus } : {}),
      error: String(error.message),
    });
    if (process.env.DRUMAIO_SMOKE_EXIT) {
      rmSync(join(dataRoot, 'mcp-bridge.json'), { force: true });
      await writeFile(join(dataRoot, 'smoke-failed.txt'), error.stack || String(error));
      app.exit(1);
    }
  } finally { booting = false; }
}

async function importPending() {
  if (!origin || !backend) return;
  let importedName = null;
  while (pendingFiles.length) {
    const path = pendingFiles.shift();
    try {
      const data = await readFile(path);
      if (data.length > 256 * 1024 * 1024) throw new Error('Document too large');
      const form = new FormData();
      form.append('file', new Blob([data]), require('node:path').basename(path));
      const r = await fetch(origin + '/api/import-score', { method: 'POST', headers: { 'X-Drumaio-Session': secret }, body: form });
      const body = await r.json();
      if (!r.ok || body.ok === false) throw new Error(body.error || 'Import failed');
      importedName = body.name || null;
    } catch (error) {
      await dialog.showMessageBox(window, { type: 'error', message: 'Could not open document / 无法打开文档', detail: error.message });
    }
  }
  // Notify renderer without hard-reloading over unsaved edits.
  if (importedName && window && !window.isDestroyed()) {
    window.webContents.send('library-changed', { importedName });
  }
}

app.on('before-quit', (event) => {
  quitting = true;
  backend?.kill();
  if (!cleanupDone) {
    event.preventDefault();
    cleanupDone = true;
    void Promise.resolve(mcpServer.stop()).then(() => diagnostics.flush()).catch(() => {}).finally(() => {
      rmSync(join(dataRoot, 'mcp-bridge.json'), { force: true });
      app.quit();
    });
  }
});

app.on('window-all-closed', () => app.quit());
