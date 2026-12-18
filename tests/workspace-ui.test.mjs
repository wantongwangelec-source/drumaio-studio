import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const require = createRequire(import.meta.url);
const {
  createWorkspaceUIStore,
  DEFAULT_UI_SPEC,
  PROTECTED_CONTROLS,
  VALID_SLOTS,
  VALID_DENSITIES,
} = require('../desktop/workspace-ui.cjs');

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'drumaio-ui-test-'));
}

test('exports expected constants and starts at default revision 0', () => {
  assert.deepEqual(PROTECTED_CONTROLS, ['#desktopLanguage', '#desktopUpdates', '#agentToggle']);
  assert.deepEqual(VALID_SLOTS, ['topbar.extra', 'toolbar.extra', 'workspace.top', 'rightDock.widgets']);
  assert.deepEqual(VALID_DENSITIES, ['default', 'compact', 'spacious']);
  assert.equal(DEFAULT_UI_SPEC.schemaVersion, 1);

  const dataRoot = makeTempDir();
  try {
    const store = createWorkspaceUIStore({ dataRoot });
    const state = store.getState();
    assert.equal(state.revision, 0);
    assert.equal(state.safeMode, false);
    assert.deepEqual(state.spec, DEFAULT_UI_SPEC);
    assert.deepEqual(state.history, []);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('previewDiff validates ops thoroughly and rejects dangerous or malformed inputs', () => {
  const dataRoot = makeTempDir();
  try {
    const store = createWorkspaceUIStore({ dataRoot });

    assert.throws(() => store.previewDiff([{ op: 'unknownOp' }]), /unknown op/i);
    assert.throws(
      () => store.previewDiff([{ op: 'setThemeTokens', tokens: { 'not-a-css-var': '#fff' } }]),
      /css var|token/i
    );
    assert.throws(
      () => store.previewDiff([{ op: 'setDensity', density: 'ultra' }]),
      /density/i
    );
    assert.throws(
      () => store.previewDiff([{ op: 'setSlot', slot: 'bad.slot' }]),
      /slot/i
    );
    for (const protectedCtrl of PROTECTED_CONTROLS) {
      assert.throws(
        () => store.previewDiff([{ op: 'setSlot', slot: 'topbar.extra', hiddenControls: [protectedCtrl] }]),
        /protected/i
      );
    }
    assert.throws(
      () => store.previewDiff([{ op: 'upsertNode', node: { id: 'n1', type: 'script' } }]),
      /node type/i
    );
    assert.throws(
      () => store.previewDiff([{ op: 'upsertNode', node: { id: '../bad', type: 'text' } }]),
      /id/i
    );
    assert.throws(
      () => store.previewDiff([{ op: 'setState', key: '__proto__', value: 'x' }]),
      /reserved|forbidden|key/i
    );
    assert.throws(
      () => store.previewDiff([{ op: 'setState', key: 'constructor', value: 'x' }]),
      /reserved|forbidden|key/i
    );
    assert.throws(
      () => store.previewDiff([{ op: 'setState', key: 'prototype', value: 'x' }]),
      /reserved|forbidden|key/i
    );
    assert.throws(
      () => store.previewDiff(Array.from({ length: 26 }, () => ({ op: 'setDensity', density: 'compact' }))),
      /25|budget|too many/i
    );
    assert.throws(
      () =>
        store.previewDiff([
          {
            op: 'upsertWidget',
            widget: { id: 'big', title: 'Big Widget', html: 'x'.repeat(32 * 1024 + 1) },
          },
        ]),
      /32kb|size|html/i
    );

    const preview = store.previewDiff([
      { op: 'setThemeTokens', tokens: { '--bg-color': '#111111' } },
      { op: 'upsertNode', node: { id: 'tempo-badge', type: 'badge', slot: 'topbar.extra', text: '120 BPM' } },
      { op: 'setState', key: 'tempoLabel', value: 'Steady' },
      { op: 'upsertWidget', widget: { id: 'metro', title: 'Metronome', html: '<div>Hi</div>' } },
    ]);
    assert.equal(preview.valid, true);
    assert.equal(preview.summaryLines.length, 4);
    assert.deepEqual(preview.categories.sort(), ['ui.interaction', 'ui.layout', 'ui.theme', 'ui.widget']);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('applyPatch applies atomically, supports all ops, persists history, and leaves state untouched on error', async () => {
  const dataRoot = makeTempDir();
  try {
    const store = createWorkspaceUIStore({ dataRoot });

    // Apply rev 1
    const rev1 = await store.applyPatch({
      summary: 'Theme and layout customization',
      source: 'built-in-agent',
      ops: [
        { op: 'setThemeTokens', tokens: { '--bg-color': '#1e1e2e', '--accent': '#ff79c6' } },
        { op: 'setDensity', density: 'compact' },
        {
          op: 'upsertNode',
          node: { id: 'practice-btn', type: 'button', label: 'Loop Bar', slot: 'toolbar.extra', macroId: 'loop_bar' },
        },
        { op: 'setSlot', slot: 'toolbar.extra', nodeIds: ['practice-btn'], hiddenControls: ['#someOptionalHint'] },
        { op: 'setState', key: 'practiceCount', value: 1 },
        { op: 'upsertComputed', key: 'doubleCount', expr: 'state.practiceCount * 2' },
        { op: 'setShortcut', key: 'ctrl+shift+l', macroId: 'loop_bar', label: 'Loop' },
        { op: 'upsertMacro', macro: { id: 'loop_bar', label: 'Loop', steps: [{ command: 'toggle_loop' }] } },
        {
          op: 'upsertWidget',
          widget: { id: 'pad-widget', title: 'Pad', slot: 'rightDock.widgets', html: '<p>Pad</p>', height: 180 },
        },
      ],
    });

    assert.equal(rev1.revision, 1);
    assert.equal(rev1.spec.density, 'compact');
    assert.equal(rev1.spec.themeTokens['--bg-color'], '#1e1e2e');
    assert.ok(rev1.spec.nodes['practice-btn']);
    assert.deepEqual(rev1.spec.slots['toolbar.extra'].nodeIds, ['practice-btn']);
    assert.equal(rev1.spec.state.practiceCount, 1);
    assert.equal(rev1.spec.computed.doubleCount, 'state.practiceCount * 2');
    assert.equal(rev1.spec.shortcuts['ctrl+shift+l'].macroId, 'loop_bar');
    assert.equal(rev1.spec.macros.loop_bar.steps[0].command, 'toggle_loop');
    assert.equal(rev1.spec.widgets['pad-widget'].title, 'Pad');
    assert.ok(existsSync(join(dataRoot, 'workspace-ui', 'current.json')));
    assert.ok(existsSync(join(dataRoot, 'workspace-ui', 'history', 'rev-1.json')));

    // Failed patch must not mutate state or disk
    await assert.rejects(
      () =>
        store.applyPatch({
          summary: 'Bad patch',
          source: 'test',
          ops: [
            { op: 'setDensity', density: 'spacious' },
            { op: 'setSlot', slot: 'topbar.extra', hiddenControls: ['#desktopUpdates'] },
          ],
        }),
      /protected/i
    );
    assert.equal(store.getState().revision, 1);
    assert.equal(store.getState().spec.density, 'compact');

    // Apply rev 2: token deletion + removals
    const rev2 = await store.applyPatch({
      summary: 'Cleanup controls',
      source: 'user',
      ops: [
        { op: 'setThemeTokens', tokens: { '--accent': null } },
        { op: 'removeNode', id: 'practice-btn' },
        { op: 'removeShortcut', key: 'ctrl+shift+l' },
        { op: 'removeMacro', id: 'loop_bar' },
        { op: 'removeWidget', id: 'pad-widget' },
      ],
    });
    assert.equal(rev2.revision, 2);
    assert.equal(rev2.spec.themeTokens['--accent'], undefined);
    assert.equal(rev2.spec.nodes['practice-btn'], undefined);
    assert.deepEqual(rev2.spec.slots['toolbar.extra'].nodeIds, []);
    assert.equal(rev2.spec.shortcuts['ctrl+shift+l'], undefined);
    assert.equal(rev2.spec.macros.loop_bar, undefined);
    assert.equal(rev2.spec.widgets['pad-widget'], undefined);

    // History sorted descending
    const hist = store.listHistory();
    assert.deepEqual(
      hist.map((h) => h.revision),
      [2, 1]
    );
    assert.equal(hist[0].summary, 'Cleanup controls');
    assert.equal(hist[1].source, 'built-in-agent');

    // Rollback to rev 1 creates rev 3
    const rolled = await store.rollback(1);
    assert.equal(rolled.revision, 3);
    assert.ok(rolled.spec.nodes['practice-btn']);
    assert.equal(rolled.spec.themeTokens['--accent'], '#ff79c6');

    const rev3Disk = JSON.parse(readFileSync(join(dataRoot, 'workspace-ui', 'history', 'rev-3.json'), 'utf8'));
    assert.equal(rev3Disk.summary, 'Rollback to rev 1');

    // Reset creates rev 4 matching DEFAULT_UI_SPEC
    const resetState = await store.reset();
    assert.equal(resetState.revision, 4);
    assert.deepEqual(resetState.spec, DEFAULT_UI_SPEC);

    // Reload in a fresh store
    const reloaded = createWorkspaceUIStore({ dataRoot });
    assert.equal(reloaded.getState().revision, 4);
    assert.equal(reloaded.listHistory().length, 4);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('safeMode returns default spec at revision 0 without erasing persisted history', async () => {
  const dataRoot = makeTempDir();
  try {
    const store = createWorkspaceUIStore({ dataRoot });
    await store.applyPatch({
      summary: 'Custom theme',
      source: 'test',
      ops: [{ op: 'setDensity', density: 'spacious' }],
    });

    const safeStore = createWorkspaceUIStore({ dataRoot, safeMode: true });
    const safeState = safeStore.getState();
    assert.equal(safeState.safeMode, true);
    assert.equal(safeState.revision, 0);
    assert.deepEqual(safeState.spec, DEFAULT_UI_SPEC);
    assert.equal(safeState.history.length, 1);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});
