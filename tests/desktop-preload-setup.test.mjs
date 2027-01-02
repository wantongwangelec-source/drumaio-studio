import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { JSDOM } from 'jsdom';
import Module, { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);

test('preload exposes only the named IPC operations and supports unsubscribing listeners', async t => {
  const ipc = Object.assign(new EventEmitter(), {
    invoke: async (channel, ...args) => ({ channel, args }),
    send: t.mock.fn(),
  });
  let bridge;
  const preload = require.resolve('../desktop/preload.cjs');
  const load = Module._load;
  t.mock.method(Module, '_load', function (name, parent, isMain) {
    if (name === 'electron' && parent?.filename === preload) {
      return { ipcRenderer: ipc, contextBridge: { exposeInMainWorld: (key, api) => {
        assert.equal(key, 'drumaio');
        bridge = api;
      } } };
    }
    return load.call(this, name, parent, isMain);
  });
  t.after(() => { delete require.cache[preload]; });
  require(preload);
  const payload = { value: 'fixture' };
  const commands = [
    ['getSystemLanguage', 'system-language'], ['readPreferences', 'preferences-read'],
    ['writePreferences', 'preferences-write', payload], ['readUpdateState', 'update-state-read'],
    ['writeUpdateSettings', 'update-settings-write', payload], ['checkUpdates', 'update-check'],
    ['downloadUpdate', 'update-download'], ['installUpdate', 'update-install'],
    ['openUpdateRelease', 'update-release-open'], ['retrySetup', 'retry-setup'],
    ['readAISettings', 'ai-settings-read'], ['writeAISettings', 'ai-settings-write', payload],
    ['readWorkspaceUI', 'ui-overlay-read'], ['rollbackWorkspaceUI', 'ui-overlay-rollback', 2],
    ['resetWorkspaceUI', 'ui-overlay-reset'], ['listSkills', 'skills-list'],
    ['readSkill', 'skills-read', 'groove'], ['saveUserSkill', 'skills-save', payload],
    ['deleteUserSkill', 'skills-delete', 'groove'], ['readAgentPolicy', 'agent-policy-read'],
    ['writeAgentPolicy', 'agent-policy-write', payload], ['readAgentAudit', 'agent-audit-read'],
    ['readMcpStatus', 'mcp-status-read'], ['toggleMcp', 'mcp-toggle', false],
    ['readAgentSettings', 'agent-settings-read'], ['writeAgentSettings', 'agent-settings-write', payload],
    ['detectLocalClis', 'agent-detect-clis'], ['discoverCliModels', 'agent-discover-cli-models', payload],
    ['sendAgentMessage', 'agent-send', payload],
    ['cancelAgentRun', 'agent-cancel', 'r1'],
    ['writeClipboardText', 'clipboard-write', 'hello clipboard'],
    ['showNotification', 'show-notification', { title: 'Drumaio', body: 'Done' }],
    ['readDiagnosticsInfo', 'diagnostics-info'],
    ['exportDiagnostics', 'diagnostics-export', { destination: 'C:/tmp/x.md' }],
    ['readSystemStatus', 'system-status-read'],
  ];
  for (const [name, channel, ...args] of commands) {
    assert.deepEqual(await bridge[name](...args), { channel, args });
  }
  // Renderer errors are fire-and-forget: no invoke round-trip while the page is crashing.
  bridge.reportRendererError({ message: 'boom' });
  assert.equal(ipc.send.mock.calls.at(-1).arguments[0], 'renderer-error');
  assert.deepEqual(ipc.send.mock.calls.at(-1).arguments[1], { message: 'boom' });
  // Without a payload the renderer asks main to show the native save dialog.
  assert.deepEqual(await bridge.exportDiagnostics(), { channel: 'diagnostics-export', args: [{}] });
  const ops = [{ op: 'setDensity', density: 'compact' }];
  for (const [args, expected] of [
    [[ops], { ops, source: 'ui-studio', summary: undefined }],
    [[ops, 'Summary'], { ops, source: 'ui-studio', summary: 'Summary' }],
    [[ops, { source: 'toolbar' }, 'Fallback'], { ops, source: 'toolbar', summary: 'Fallback' }],
    [[{ ops, source: 'fixture' }], { ops, source: 'fixture' }],
  ]) {
    assert.deepEqual(await bridge.patchWorkspaceUI(...args), { channel: 'ui-overlay-patch', args: [expected] });
  }
  for (const [name, channel] of [
    ['onUpdateState', 'update-state'], ['onLibraryChanged', 'library-changed'],
    ['onWorkspaceUIChanged', 'workspace-ui-changed'], ['onAgentEvent', 'agent-event'],
    ['onWorkbenchCommand', 'workbench-command'], ['onAgentApprovalRequest', 'agent-approval-request'],
  ]) {
    const received = [];
    const unsubscribe = bridge[name](value => received.push(value));
    ipc.emit(channel, { internal: true }, payload);
    unsubscribe();
    ipc.emit(channel, {}, {});
    assert.deepEqual(received, [payload]);
  }
  bridge.onSetupStatus(value => assert.equal(value, payload));
  ipc.emit('setup-status', {}, payload);
  bridge.sendWorkbenchCommandResult(payload);
  bridge.sendAgentApprovalResponse(payload);
  assert.deepEqual(ipc.send.mock.calls.map(call => call.arguments), [
    ['renderer-error', { message: 'boom' }],
    ['workbench-command-result', payload], ['agent-approval-response', payload],
  ]);
  assert.equal(bridge.invoke, undefined);
});

test('main.cjs allows clipboard write permissions and registers trusted clipboard-write IPC handler', async () => {
  const fs = await import('node:fs/promises');
  const mainSrc = await fs.readFile(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  assert.match(mainSrc, /clipboard-sanitized-write/);
  assert.match(mainSrc, /clipboard-write/);
  assert.match(mainSrc, /ipcMain\.handle\('clipboard-write'/);
  assert.match(mainSrc, /clipboard\.writeText/);
  assert.match(mainSrc, /ipcMain\.handle\('show-notification'/);
  assert.match(mainSrc, /Notification\.isSupported/);
});

test('setup DOM localizes, reports incoming progress and lets the user retry a failed setup', async t => {
  const fs = await import('node:fs/promises');
  const { window } = new JSDOM(await fs.readFile(new URL('../desktop/setup.html', import.meta.url), 'utf8'));
  const original = Object.fromEntries(['window', 'document', 'navigator'].map(key => [
    key, Object.getOwnPropertyDescriptor(globalThis, key),
  ]));
  for (const key of ['window', 'document', 'navigator']) {
    Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true });
  }
  t.after(() => {
    window.close();
    for (const [key, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  let receive;
  window.drumaio = {
    onSetupStatus: cb => { receive = cb; },
    getSystemLanguage: async () => 'zh-Hans-CN',
    retrySetup: t.mock.fn(),
    exportDiagnostics: t.mock.fn(async () => ({ canceled: false, path: '/tmp/drumaio-logs.md', bytes: 10 })),
  };
  await import('../desktop/setup.js');
  const element = id => window.document.getElementById(id);
  assert.equal(window.document.documentElement.lang, 'zh-CN');
  assert.equal(element('setupRoot').hidden, false);
  // Starts in clean launch mode with Chinese localized status (never English fallback for zh-Hans-CN)
  assert.equal(element('setupRoot').dataset.mode, 'launch');
  assert.match(element('launchStatus').textContent, /[\u3400-\u9fff]/);
  // Log area starts hidden without a visible Log label and toggles when clicking #heading
  assert.equal(element('logsLabel'), null);
  assert.equal(element('logWrap').hidden, true);
  assert.equal(element('heading').getAttribute('aria-expanded'), 'false');
  element('heading').click();
  assert.equal(element('logWrap').hidden, false);
  assert.equal(element('heading').getAttribute('aria-expanded'), 'true');
  element('heading').click();
  assert.equal(element('logWrap').hidden, true);
  assert.equal(element('heading').getAttribute('aria-expanded'), 'false');
  receive({ phase: 'opening', mode: 'launch', overallPct: 55, currentItem: 'backend', log: 'opening log\n' });
  assert.equal(element('setupRoot').dataset.mode, 'launch');
  assert.equal(element('totalBar').getAttribute('aria-valuenow'), '55');
  assert.equal(element('launchFill').style.width, '55%');
  assert.match(element('status').textContent, /backend/);
  assert.equal(element('retry').hidden, true);
  receive({ phase: 'preparing', mode: 'setup', overallPct: 30 });
  assert.equal(element('setupRoot').dataset.mode, 'setup');
  assert.match(element('heading').textContent, /正在初始化运行环境/);
  receive({ phase: 'failed', error: 'offline' });
  assert.equal(element('setupRoot').dataset.mode, 'setup');
  assert.equal(element('setupStrip').dataset.kind, 'error');
  assert.match(element('log').textContent, /opening log\n\noffline/);
  assert.equal(element('retry').hidden, false);
  element('retry').click();
  assert.equal(window.drumaio.retrySetup.mock.callCount(), 1);
  receive({ phase: 'retrying' });
  assert.equal(element('log').textContent, '');
  assert.equal(element('retry').hidden, true);
  // An out-of-memory recovery is not a setup retry: the analysis continues in the background,
  // so the status must say so and must never blame the user's machine or mention memory.
  receive({ phase: 'retrying', reason: 'recovering' });
  assert.match(element('status').textContent, /正在恢复/);
  assert.doesNotMatch(element('status').textContent, /内存|memory/i);
  assert.equal(element('retry').hidden, true);
  assert.equal(element('exportLogs').hidden, true);
  // "Backend stopped unexpectedly" is the moment a user most needs to send us something: the
  // export button appears with Retry, and reports the saved bundle without leaving the page.
  assert.equal(element('exportLogs').hidden, true);
  receive({ phase: 'stopped' });
  assert.equal(element('exportLogs').hidden, false);
  assert.match(element('exportLogs').textContent, /导出日志/);
  await element('exportLogs').onclick();
  assert.equal(window.drumaio.exportDiagnostics.mock.callCount(), 1);
  assert.match(element('exportLogsStatus').textContent, /日志已导出/);
  window.drumaio.exportDiagnostics.mock.mockImplementationOnce(async () => { throw new Error('disk full'); });
  await element('exportLogs').onclick();
  assert.match(element('exportLogsStatus').textContent, /disk full/);
});

test('setup view preserves recovering reason across localization refresh', async () => {
  const { INITIAL_VIEW, applyStatus, viewFor } = await import('../desktop/setup-view.mjs');
  const { setupCopy } = await import('../desktop/setup-copy.mjs');
  const zh = setupCopy('zh');
  const recovering = applyStatus(INITIAL_VIEW, { phase: 'retrying', reason: 'recovering' }, zh);
  assert.equal(recovering.reason, 'recovering');
  assert.match(recovering.status, /正在恢复/);
  const refreshed = viewFor(
    { phase: recovering.phase, mode: recovering.mode, reason: recovering.reason, overallPct: recovering.pct },
    zh,
    recovering.mode,
  );
  assert.match(refreshed.status, /正在恢复/);
  const plainRetry = applyStatus(recovering, { phase: 'retrying' }, zh);
  assert.equal(plainRetry.reason, undefined);
  assert.match(plainRetry.status, /正在重新尝试初始化/);

  const unsupportedMac = applyStatus(
    INITIAL_VIEW,
    { phase: 'failed', reason: 'unsupported-macos', meta: { currentMacOS: 12, minMacOS: 13 } },
    zh,
  );
  assert.equal(unsupportedMac.reason, 'unsupported-macos');
  assert.match(unsupportedMac.status, /macOS 12/);
  assert.match(unsupportedMac.status, /macOS 13/);

  const wheelMismatch = applyStatus(
    INITIAL_VIEW,
    {
      phase: 'failed',
      reason: 'wheel-platform-mismatch',
      meta: { packageName: 'torch==2.15.0', currentPlatform: 'macosx_13_0_arm64', requiredPlatform: 'macosx_14_0_arm64' },
    },
    zh,
  );
  assert.equal(wheelMismatch.reason, 'wheel-platform-mismatch');
  assert.match(wheelMismatch.status, /torch==2\.15\.0/);
  assert.match(wheelMismatch.status, /macosx_14_0_arm64/);

  const lowMem = applyStatus(
    INITIAL_VIEW,
    { phase: 'preparing', mode: 'setup', overallPct: 10, memoryWarning: { lowMemory: true, lowMemoryReason: 'low-total', totalMemGiB: 8, availableMemGiB: 1.5 } },
    zh,
  );
  assert.equal(lowMem.memoryWarning?.lowMemoryReason, 'low-total');
});

test('setup DOM keeps recovering copy when status arrives before language lookup finishes', async t => {
  const fs = await import('node:fs/promises');
  const { window } = new JSDOM(await fs.readFile(new URL('../desktop/setup.html', import.meta.url), 'utf8'));
  const original = Object.fromEntries(['window', 'document', 'navigator'].map(key => [
    key, Object.getOwnPropertyDescriptor(globalThis, key),
  ]));
  for (const key of ['window', 'document', 'navigator']) {
    Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true });
  }
  t.after(() => {
    window.close();
    for (const [key, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  let receive;
  let resolveLang;
  const langReady = new Promise(resolve => { resolveLang = resolve; });
  window.drumaio = {
    onSetupStatus: cb => { receive = cb; },
    getSystemLanguage: () => langReady,
    retrySetup: t.mock.fn(),
  };
  const loaded = import('../desktop/setup.js?recovering-race');
  await new Promise(resolve => setImmediate(resolve));
  receive({ phase: 'retrying', reason: 'recovering' });
  resolveLang('zh-Hans-CN');
  await loaded;
  assert.match(window.document.getElementById('status').textContent, /正在恢复/);
});
