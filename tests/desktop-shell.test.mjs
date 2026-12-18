import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import Module, { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);

async function launchShell(t, { setupFailure = false, smoke = false, singleInstance = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'drumaio-shell-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const previousData = process.env.DRUMAIO_DATA_DIR;
  const previousSmoke = process.env.DRUMAIO_SMOKE_EXIT;
  process.env.DRUMAIO_DATA_DIR = root;
  if (smoke) process.env.DRUMAIO_SMOKE_EXIT = '1';
  else delete process.env.DRUMAIO_SMOKE_EXIT;
  t.after(() => {
    if (previousData === undefined) delete process.env.DRUMAIO_DATA_DIR;
    else process.env.DRUMAIO_DATA_DIR = previousData;
    if (previousSmoke === undefined) delete process.env.DRUMAIO_SMOKE_EXIT;
    else process.env.DRUMAIO_SMOKE_EXIT = previousSmoke;
  });
  const events = new EventEmitter();
  const handlers = new Map();
  const ipc = new EventEmitter();
  ipc.handle = (name, handler) => handlers.set(name, handler);
  let window, permissions, auth, serverConfig, tools, agent, backend, spawnOptions;
  let prepares = 0, mcpRunning = false;
  const app = Object.assign(new EventEmitter(), {
    isPackaged: false, getPath: () => root, setPath: t.mock.fn(),
    getPreferredSystemLanguages: () => ['zh-HK'], getLocale: () => 'en-US',
    requestSingleInstanceLock: () => singleInstance, whenReady: async () => {},
    getVersion: () => '0.3.0', quit: t.mock.fn(() => events.emit('quit')),
  });
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      window = this;
      this.options = options;
      const mainFrame = { url: '' };
      this.webContents = Object.assign(new EventEmitter(), {
        id: 7, mainFrame, getURL: () => mainFrame.url,
        send: (channel, payload) => events.emit(channel, payload),
        setWindowOpenHandler: handler => { this.openWindow = handler; },
        executeJavaScript: async () => true,
        session: Object.assign(new EventEmitter(), {
          webRequest: { onBeforeSendHeaders: (filter, handler) => { auth = { filter, handler }; } },
        }),
      });
    }
    setMenuBarVisibility() {}
    removeMenu() {}
    show() { this.shown = true; }
    getTitle() { return this.options.title; }
    isDestroyed() { return false; }
    async loadFile(file) { this.webContents.mainFrame.url = pathToFileURL(file).href; }
    async loadURL(url) { this.webContents.mainFrame.url = url; }
  }
  const storage = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'test',
    encryptString: value => Buffer.from(`sealed:${value}`),
    decryptString: value => value.toString().slice('sealed:'.length),
  };
  const electron = {
    app, BrowserWindow, ipcMain: ipc, safeStorage: storage,
    dialog: { showMessageBox: t.mock.fn(async () => {}) },
    Menu: { setApplicationMenu: t.mock.fn() }, shell: {},
    session: { defaultSession: { setPermissionRequestHandler: value => { permissions = value; } } },
  };
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    switch (new URL(url).pathname) {
      case '/api/songs': return Response.json([]);
      case '/api/import-score': return Response.json({ name: init.body.get('file').name });
      case '/api/echo': return Response.json({ received: JSON.parse(init.body) });
      case '/api/problem': return Response.json({ ok: false, detail: 'Score is unavailable' }, { status: 404 });
      default: throw new Error(`Unexpected request: ${url}`);
    }
  });
  const replacements = {
    electron,
    './runtime.cjs': {
      resolveSharedRuntimeRoot: () => root,
      async prepareRuntime(_code, _data, progress) {
        prepares += 1;
        if (setupFailure && prepares === 1) throw new Error('network unavailable');
        progress({ phase: 'sync' });
        return { python: 'test-python', env: {} };
      },
    },
    './update-manager.cjs': {
      createUpdateManager: () => ({
        ready: async () => events.emit('ready'),
        failed: async () => events.emit('update-failed'),
      }),
    },
    './tool-registry.cjs': { createToolRegistry: options => { tools = options; return {}; } },
    './mcp-server.cjs': {
      createMcpServer: options => {
        serverConfig = options;
        return {
          start: async () => { mcpRunning = true; },
          stop: async () => { mcpRunning = false; },
          getStatus: () => ({ running: mcpRunning }),
        };
      },
    },
    './agent-runtime.cjs': {
      createAgentRuntime: options => {
        agent = options;
        return { sendMessage: payload => ({ payload }), cancelRun: id => ({ id, cancelled: true }) };
      },
      detectLocalClis: () => ['test-agent'],
    },
    'node:child_process': {
      spawn: (_command, _args, options) => {
        spawnOptions = options;
        backend = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: t.mock.fn() });
        return backend;
      },
    },
  };
  const load = Module._load;
  const main = require.resolve('../desktop/main.cjs');
  t.mock.method(Module, '_load', function (specifier, parent, isMain) {
    if (parent?.filename === main && Object.hasOwn(replacements, specifier)) return replacements[specifier];
    return load.call(this, specifier, parent, isMain);
  });
  delete require.cache[main];
  t.after(() => { delete require.cache[main]; });
  const settled = once(events, smoke || !singleInstance ? 'quit' : setupFailure ? 'update-failed' : 'ready');
  require(main);
  await settled;
  const trusted = () => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
  return {
    app, root, events, handlers, ipc, electron, storage, fetch,
    tools, agent, serverConfig, trusted,
    invoke: (name, ...args) => handlers.get(name)(trusted(), ...args),
    get window() { return window; }, get backend() { return backend; },
    get spawnOptions() { return spawnOptions; }, get auth() { return auth; },
    askPermission: (...args) => permissions(...args),
  };
}

test('desktop boot scopes backend authentication to the workbench and opens selected documents', async t => {
  const shell = await launchShell(t);
  const { window, events, app } = shell;
  const prefs = window.options.webPreferences;
  assert.deepEqual([prefs.nodeIntegration, prefs.contextIsolation, prefs.sandbox], [false, true, true]);
  assert.deepEqual(window.openWindow(), { action: 'deny' });
  assert.match(window.webContents.getURL(), /^http:\/\/127\.0\.0\.1:\d+$/);
  const token = shell.spawnOptions.env.DRUMAIO_SESSION;
  assert.equal(token.length, 64);
  assert.equal(shell.fetch.mock.calls[0].arguments[1].headers['X-Drumaio-Session'], token);
  assert.deepEqual(shell.auth.filter.urls, [`${window.webContents.getURL()}/*`]);
  for (const id of [window.webContents.id, 9]) {
    shell.auth.handler({ webContentsId: id, requestHeaders: { Accept: '*/*' } }, ({ requestHeaders }) => {
      assert.equal(requestHeaders['X-Drumaio-Session'], id === window.webContents.id ? token : undefined);
      assert.equal(requestHeaders.Accept, '*/*');
    });
  }
  for (const [protocolEvent, url, denied] of [
    ['will-navigate', window.webContents.getURL(), false],
    ['will-redirect', 'https://example.invalid/', true],
  ]) {
    const preventDefault = t.mock.fn();
    window.webContents.emit(protocolEvent, { preventDefault }, url);
    assert.equal(preventDefault.mock.callCount(), Number(denied));
  }
  shell.askPermission(window.webContents, 'media', allowed => assert.equal(allowed, true));
  shell.askPermission(window.webContents, 'notifications', allowed => assert.equal(allowed, false));
  const file = join(shell.root, 'drum lesson.dmo');
  await writeFile(file, 'synthetic document fixture');
  const imported = once(events, 'library-changed');
  const preventDefault = t.mock.fn();
  app.emit('open-file', { preventDefault }, file);
  assert.equal(preventDefault.mock.callCount(), 1);
  assert.deepEqual(await imported, [{ importedName: basename(file) }]);
  assert.equal(shell.fetch.mock.calls.at(-1).arguments[1].headers['X-Drumaio-Session'], token);

  app.emit('second-instance', {}, [join(shell.root, 'missing.dmo')]);
  const [, importError] = await new Promise(resolve => {
    const show = shell.electron.dialog.showMessageBox;
    shell.electron.dialog.showMessageBox = (...args) => { resolve(args); return show(...args); };
  });
  assert.equal(window.shown, true);
  assert.equal(importError.type, 'error');
  assert.match(importError.detail, /missing\.dmo/);
  const quit = once(events, 'quit');
  app.emit('before-quit', { preventDefault: () => {} });
  await quit;
  assert.equal(shell.backend.kill.mock.callCount(), 1);
  assert.equal(shell.invoke('mcp-status-read').running, false);
});

test('desktop IPC accepts only the workbench frame and keeps preferences, skills and edits scoped to it', async t => {
  const shell = await launchShell(t);
  const { handlers, window, invoke, ipc, events } = shell;
  const subframe = { sender: window.webContents, senderFrame: { url: window.webContents.getURL() } };
  assert.throws(() => handlers.get('ui-overlay-read')(subframe), /Forbidden/);
  await assert.rejects(handlers.get('preferences-write')(subframe, { language: 'zh' }), /Forbidden/);
  assert.equal(await invoke('system-language'), 'zh-HK');
  assert.deepEqual(await invoke('preferences-read'), {});
  const values = {
    language: 'en', theme: 'Light', naturalSpacing: true, defaultRoute: 'adt',
    showDrumLabels: false, barsPerRow: '3', cursorStep: 'beat', onboardingCompleted: true,
    pdfImportMode: 'ai-vision', videoImportMode: 'local-omr',
  };
  await invoke('preferences-write', values);
  await invoke('preferences-write', {
    language: 'invalid', theme: '', barsPerRow: '0', cursorStep: 'quarter', onboardingCompleted: 'yes',
    pdfImportMode: 'local-adt', videoImportMode: 'magic',
  });
  assert.deepEqual(await invoke('preferences-read'), values);
  await assert.rejects(invoke('preferences-write', null), /Invalid preferences/);
  assert.equal((await invoke('ai-settings-read')).key, '');
  const ai = { endpoint: 'https://example.invalid/v1/chat', model: 'vision', key: 'fixture-secret' };
  await assert.rejects(invoke('ai-settings-write', { ...ai, endpoint: 'file:///local' }), /Invalid endpoint/);
  shell.storage.isEncryptionAvailable = () => false;
  await assert.rejects(invoke('ai-settings-write', ai), /storage unavailable/);
  shell.storage.isEncryptionAvailable = () => true;
  await invoke('ai-settings-write', ai);
  assert.doesNotMatch(await readFile(join(shell.root, 'ai-settings.json'), 'utf8'), /fixture-secret/);
  assert.equal((await invoke('ai-settings-read')).key, ai.key);
  assert.equal((await invoke('ui-overlay-read')).revision, 0);
  let changed = once(events, 'workspace-ui-changed');
  await invoke('ui-overlay-patch', [{ op: 'setDensity', density: 'compact' }]);
  assert.equal((await changed)[0].spec.density, 'compact');
  await invoke('ui-overlay-patch', { ops: [{ op: 'setDensity', density: 'spacious' }] });
  assert.equal((await invoke('ui-overlay-rollback', 1)).spec.density, 'compact');
  assert.equal((await invoke('ui-overlay-reset')).spec.density, 'default');
  const skill = { id: 'fixture-skill', name: 'Fixture', description: 'A test skill', body: 'Review the score.' };
  await invoke('skills-save', skill);
  assert.ok(invoke('skills-list').some(value => value.id === skill.id));
  assert.match(invoke('skills-read', skill.id).body, /Review the score/);
  await invoke('skills-delete', skill.id);
  assert.equal(invoke('skills-list').some(value => value.id === skill.id), false);
  assert.ok(invoke('agent-policy-read'));
  assert.ok(await invoke('agent-policy-write', invoke('agent-policy-read')));
  assert.ok(Array.isArray(invoke('agent-audit-read')));
  assert.equal((await invoke('mcp-toggle', false)).running, false);
  assert.equal((await invoke('agent-settings-read')).mcpEnabled, false);
  await invoke('agent-settings-write', { mcpEnabled: true });
  assert.equal((await invoke('mcp-toggle', true)).running, true);
  assert.deepEqual(invoke('agent-detect-clis'), ['test-agent']);
  assert.deepEqual(invoke('agent-send', { text: 'Review' }), { payload: { text: 'Review' } });
  assert.deepEqual(invoke('agent-cancel', 'p1'), { id: 'p1', cancelled: true });
  changed = once(events, 'agent-event');
  shell.agent.emitEvent({ type: 'test' });
  assert.deepEqual(await changed, [{ type: 'test' }]);

  let sent = once(events, 'workbench-command');
  const requested = shell.serverConfig.getWorkbenchState();
  const [{ requestId }] = await sent;
  ipc.emit('workbench-command-result', subframe, { requestId, ok: true, result: 'ignored' });
  ipc.emit('workbench-command-result', shell.trusted(), { requestId, ok: true, result: { song: 'Drums' } });
  assert.deepEqual(await requested, { song: 'Drums' });
  sent = once(events, 'agent-approval-request');
  const approval = shell.tools.requestApproval({ category: 'edit' });
  ipc.emit('agent-approval-response', shell.trusted(), { requestId: (await sent)[0].requestId, decision: 'allow' });
  assert.equal(await approval, 'allow');
  assert.deepEqual(await shell.tools.callBackend('/api/echo', { method: 'POST', body: { note: 36 } }), { received: { note: 36 } });
  await assert.rejects(shell.tools.callBackend('/api/problem'), /Score is unavailable/);
  const pending = shell.serverConfig.getWorkbenchState();
  const pendingApproval = shell.tools.requestApproval({ category: 'edit' });
  window.emit('closed');
  await assert.rejects(pending, /window closed/);
  assert.equal(await pendingApproval, 'deny');
});

test('desktop setup can retry after runtime provisioning fails', async t => {
  const shell = await launchShell(t, { setupFailure: true });
  assert.match(shell.window.webContents.getURL(), /setup\.html$/);
  await assert.rejects(shell.tools.callBackend('/api/songs'), /not ready/);
  const ready = once(shell.events, 'ready');
  shell.invoke('retry-setup');
  await ready;
  const stopped = once(shell.events, 'setup-status');
  shell.backend.emit('exit', 1);
  assert.deepEqual(await stopped, [{ phase: 'stopped' }]);
});

test('a duplicate desktop instance exits without creating a window', async t => {
  const shell = await launchShell(t, { singleInstance: false });
  assert.equal(shell.app.quit.mock.callCount(), 1);
  assert.equal(shell.window, undefined);
});

test('desktop smoke mode waits for workbench readiness and writes its result to user data', async t => {
  const shell = await launchShell(t, { smoke: true });
  const report = JSON.parse(await readFile(join(shell.root, 'smoke-passed.json'), 'utf8'));
  assert.equal(shell.window.options.show, false);
  assert.equal(report.spa, true);
  assert.equal(report.mcpRunning, true);
  assert.equal(report.uiOrigin, shell.window.webContents.getURL());
});
