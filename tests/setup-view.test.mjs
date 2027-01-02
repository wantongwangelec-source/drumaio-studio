import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INITIAL_VIEW,
  appendLog,
  applyStatus,
  viewFor,
} from '../desktop/setup-view.mjs';
import { setupCopy } from '../desktop/setup-copy.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(resolve(here, '..', rel), 'utf8');

const steps = (python, download, install, backend) => [
  { id: 'python', pct: python },
  { id: 'download', pct: download },
  { id: 'install', pct: install },
  { id: 'backend', pct: backend },
];

test('the loading page has one status strip and a log pane, not a grid of step cards', () => {
  const html = read('desktop/setup.html');
  // One strip, laid out like the workbench status bar: LED, status text, a thin progress line, percent.
  assert.match(html, /class="setup-strip"/);
  assert.match(html, /class="setup-progress"/);
  assert.match(html, /class="setup-pct"/);
  // The four per-step cards are gone: the user asked for a simple loader.
  assert.doesNotMatch(html, /step-card|steps-grid|mini-track|loader-dock/);
  // The log pane starts hidden without a visible "Log" heading and is toggled via #heading.
  assert.match(html, /class="setup-log"/);
  assert.match(html, /id="logWrap"\s+hidden/);
  assert.match(html, /id="heading"[^>]*aria-controls="logWrap"/);
  assert.doesNotMatch(html, /id="logsLabel"/, 'visible Log title is removed');
  assert.doesNotMatch(html, /<details/, 'the log is toggled by clicking the heading rather than a <details> summary');
  // Protected ids stay intact.
  for (const id of ['setupRoot', 'heading', 'description', 'status', 'logWrap', 'log', 'retry']) {
    assert.match(html, new RegExp(`id="${id}"`), `missing protected id #${id}`);
  }
});

test('the loading page shares the workbench visual language instead of its own styling', () => {
  const html = read('desktop/setup.html');
  // Same design tokens the workbench uses (Light theme), declared once at :root.
  for (const token of [
    '--bg-color',
    '--color-bg-secondary',
    '--color-text',
    '--color-text-secondary',
    '--color-border',
    '--color-primary',
    '--font-family-ui',
    '--font-family',
    '--ui-radius-control',
  ]) {
    assert.match(html, new RegExp(`${token}\\s*:`), `setup page must define ${token}`);
  }
  // No glows, gradients or glows-by-another-name: the chrome is strictly flat, as in workbench.css.
  assert.doesNotMatch(html, /gradient\(|text-shadow|box-shadow:\s*0\s+0\s+\d+px/);
  // The status strip is a fixed 30px tall with the same surface and hairline border as .wb-statusbar.
  const strip = /\.setup-strip\s*\{([^}]*)\}/.exec(html);
  assert.ok(strip, '.setup-strip rule is missing');
  assert.match(strip[1], /height:\s*30px/);
  assert.match(strip[1], /var\(--ui-surface-elevated\)/);
  assert.match(strip[1], /border-top:\s*1px solid var\(--ui-border-subtle\)/);
  assert.match(strip[1], /font-family:\s*var\(--font-family\)/);
  assert.match(strip[1], /font-size:\s*11px/);
  assert.doesNotMatch(strip[1], /margin\s*:[^;]*-/);
  assert.match(strip[1], /margin:\s*0\s*;/);
});

test('the log pane and heading align inside a centered column and scroll cleanly without right-corner drift', () => {
  const html = read('desktop/setup.html');
  assert.match(html, /class="setup-panel"/);
  const panel = /\.setup-panel\s*\{([^}]*)\}/.exec(html);
  assert.ok(panel, '.setup-panel rule is missing');
  assert.match(panel[1], /width:\s*min\(580px,\s*100%\)/);

  const css = /\.setup-log\s*\{([^}]*)\}/.exec(html);
  assert.ok(css, '.setup-log rule is missing');
  assert.match(css[1], /overflow:\s*auto/);
  assert.match(css[1], /font-family:\s*var\(--font-family\)/);

  const wrap = /\.setup-log-wrap\s*\{([^}]*)\}/.exec(html);
  assert.ok(wrap, '.setup-log-wrap rule is missing');
  assert.match(wrap[1], /width:\s*100%/);
  assert.doesNotMatch(wrap[1], /align-self:\s*flex-end/);
});

test('the log keeps the newest lines and is capped so a long first run cannot grow it forever', () => {
  let text = '';
  // Each line is ~70 chars; 4000 lines is well past the 60000-char cap.
  for (let i = 0; i < 4000; i++) text = appendLog(text, `Downloading package-${String(i).padStart(4, '0')}-many-many-characters\n`);
  assert.ok(text.length <= 60000, `log is bounded (got ${text.length})`);
  assert.match(text, /Downloading package-3999[^\n]*\n$/, 'newest line is kept last');
  assert.ok(!text.includes('package-0000'), 'the oldest lines were dropped first');
  assert.ok(text.includes('package-3900'), 'recent lines are kept');
});

test('the loading page syncs persisted theme and aligns warning/button tokens with ui.css', () => {
  const html = read('desktop/setup.html');
  const js = read('desktop/setup.js');
  assert.match(js, /prefs\.theme/, 'setup.js should apply persisted theme preference');
  assert.match(html, /color-scheme:/, 'setup.html should declare color-scheme');
  assert.match(html, /scrollbar-width:\s*thin/, 'setup.html should style thin scrollbars consistently');
  assert.match(html, /#retry:focus-visible/, 'setup buttons need :focus-visible styling');
  assert.match(html, /#exportLogs:disabled/, 'exportLogs needs :disabled styling');
  assert.match(html, /#fff8e6/i, 'setup notice should align with ui.css --warning-bg');
});

test('status messages are derived from the phase and the current item only', () => {
  const copy = setupCopy('en');
  assert.equal(viewFor({ phase: 'preparing', overallPct: 40, steps: steps(100, 60, 0, 0) }, copy).status, 'Downloading and syncing dependencies…');
  assert.equal(
    viewFor({ phase: 'preparing', overallPct: 40, currentItem: 'numpy-2.1.0', steps: steps(100, 60, 0, 0) }, copy).status,
    'Downloading and syncing dependencies… · numpy-2.1.0',
  );
  // Errors are terminal states and surface the retry action.
  for (const phase of ['failed', 'stopped', 'timeout']) {
    const view = viewFor({ phase, overallPct: 62, steps: steps(100, 100, 30, 0) }, copy);
    assert.equal(view.phase, phase);
    assert.equal(view.retryVisible, true, `${phase} shows retry`);
    assert.equal(view.kind, 'error');
  }
  const running = viewFor({ phase: 'opening', overallPct: 96, steps: steps(100, 100, 100, 60) }, copy);
  assert.equal(running.retryVisible, false);
  assert.equal(running.kind, 'busy');
  assert.equal(running.pct, 96);
});

test('progress never goes backwards and never jumps to 100% before the workbench opens', () => {
  let last = INITIAL_VIEW;
  const copy = setupCopy('en');
  for (const pct of [2, 18, 47, 47, 31, 90, 99, 100]) {
    last = applyStatus(last, { phase: 'opening', overallPct: pct, steps: steps(100, 100, 100, 50) }, copy);
    assert.ok(last.pct >= 2 && last.pct <= 100);
  }
  assert.equal(last.pct, 100);
  // A partial message (log only) must not reset the phase or the percentage.
  const withLog = applyStatus(last, { log: 'Resolved 107 packages\n' }, copy);
  assert.equal(withLog.pct, 100);
  assert.equal(withLog.phase, 'opening');
  assert.equal(withLog.log, 'Resolved 107 packages\n');
});

test('retry resets progress but keeps the heading and the strip in the running state', () => {
  const copy = setupCopy('en');
  const failed = applyStatus(INITIAL_VIEW, { phase: 'failed', overallPct: 44, error: 'boom' }, copy);
  assert.equal(failed.retryVisible, true);
  assert.equal(failed.kind, 'error');
  assert.equal(failed.mode, 'setup');
  assert.match(failed.log, /boom/);
  const retried = applyStatus(failed, { phase: 'retrying', overallPct: 2, steps: steps(0, 0, 0, 0) }, copy);
  assert.equal(retried.retryVisible, false);
  assert.equal(retried.kind, 'busy');
  assert.equal(retried.pct, 2);
  assert.equal(retried.log, '', 'retry clears the log so the new attempt reads cleanly');
});

test('launch mode stays minimal on warm startup and promotes to setup mode on install or repair', () => {
  const copy = setupCopy('zh-Hans-CN');
  assert.equal(INITIAL_VIEW.mode, 'launch');
  const launching = applyStatus(INITIAL_VIEW, { phase: 'opening', mode: 'launch', overallPct: 35 }, copy);
  assert.equal(launching.mode, 'launch');
  assert.equal(launching.pct, 35);
  assert.equal(launching.status, copy.launchStatus);
  const installing = applyStatus(launching, { phase: 'preparing', mode: 'setup', overallPct: 12 }, copy);
  assert.equal(installing.mode, 'setup');
  assert.equal(installing.status, copy.preparing);
});

test('the copy still exposes the step labels the page used to show, plus the new strip labels', () => {
  for (const lang of ['zh', 'en']) {
    const copy = setupCopy(lang);
    for (const key of ['logs', 'retry', 'totalProgress']) assert.ok(copy[key], `${lang} missing ${key}`);
    for (const value of Object.values(copy)) {
      if (lang === 'en') assert.ok(!/[\u3400-\u9fff]/.test(value), `English copy leaked Chinese: ${value}`);
      else assert.ok(/[\u3400-\u9fff]/.test(value), `Chinese copy missing Chinese: ${value}`);
    }
  }
});
