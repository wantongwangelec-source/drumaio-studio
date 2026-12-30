import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const require = createRequire(import.meta.url);
const {
  createAgentPolicy,
  HARD_DENY_CATEGORIES,
  DEFAULT_RULES,
  VALID_DECISIONS,
} = require('../desktop/agent-policy.cjs');

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'drumaio-policy-test-'));
}

test('exports expected constants and default policy configuration', () => {
  assert.ok(HARD_DENY_CATEGORIES instanceof Set);
  assert.deepEqual(
    [...HARD_DENY_CATEGORIES].sort(),
    ['fs-outside-data', 'policy', 'secrets', 'shell', 'updater']
  );

  assert.ok(VALID_DECISIONS instanceof Set);
  assert.deepEqual([...VALID_DECISIONS].sort(), ['allow', 'ask', 'deny']);

  assert.equal(DEFAULT_RULES['read.library'], 'allow');
  assert.equal(DEFAULT_RULES['read.workbench'], 'allow');
  assert.equal(DEFAULT_RULES['read.ui'], 'allow');
  assert.equal(DEFAULT_RULES['read.skills'], 'allow');
  assert.equal(DEFAULT_RULES['ui.theme'], 'allow');
  assert.equal(DEFAULT_RULES['ui.layout'], 'allow');
  assert.equal(DEFAULT_RULES['ui.interaction'], 'allow');
  assert.equal(DEFAULT_RULES['ui.widget'], 'allow');
  assert.equal(DEFAULT_RULES['editor.mutate'], 'allow');
  assert.equal(DEFAULT_RULES['library.write'], 'allow');
  assert.equal(DEFAULT_RULES['library.destructive'], 'allow');
});

test('evaluate enforces hard-deny categories, budget limit, session allows, and default fallback', () => {
  const dataRoot = makeTempDir();
  try {
    const policy = createAgentPolicy({ dataRoot });
    const initial = policy.getPolicy();
    assert.equal(initial.maxPatchOps, 25);
    assert.deepEqual(initial.sessionAllows, []);

    for (const category of HARD_DENY_CATEGORIES) {
      const res = policy.evaluate({ category, action: 'test', source: 'mcp' });
      assert.equal(res.decision, 'deny');
      assert.equal(res.category, category);
      assert.match(res.reason, /security boundary/i);
    }

    assert.equal(policy.evaluate({ category: 'read.workbench' }).decision, 'allow');
    assert.equal(policy.evaluate({ category: 'editor.mutate' }).decision, 'allow');
    assert.equal(policy.evaluate({ category: 'library.write' }).decision, 'allow');
    assert.equal(policy.evaluate({ category: 'library.destructive' }).decision, 'allow');
    assert.equal(policy.evaluate({ category: 'ui.interaction' }).decision, 'allow');
    assert.equal(policy.evaluate({ category: 'ui.widget' }).decision, 'allow');
    assert.equal(policy.evaluate({ category: 'unknown.category' }).decision, 'ask');

    const overBudget = policy.evaluate({ category: 'ui.theme', opCount: 26 });
    assert.equal(overBudget.decision, 'deny');
    assert.match(overBudget.reason, /budget/i);

    const atBudget = policy.evaluate({ category: 'ui.theme', opCount: 25 });
    assert.equal(atBudget.decision, 'allow');
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('updatePolicy validates hard-deny protection, clamps maxPatchOps, and persists atomically', async () => {
  const dataRoot = makeTempDir();
  try {
    const policy = createAgentPolicy({ dataRoot });

    await assert.rejects(
      () => policy.updatePolicy({ rules: { secrets: 'allow' } }),
      /hard-deny|protected|secrets/i
    );
    await assert.rejects(
      () => policy.updatePolicy({ rules: { shell: 'ask' } }),
      /hard-deny|protected|shell/i
    );
    await assert.rejects(
      () => policy.updatePolicy({ rules: { 'ui.theme': 'invalid-decision' } }),
      /invalid/i
    );

    const updated = await policy.updatePolicy({
      rules: { 'editor.mutate': 'allow', 'ui.widget': 'deny' },
      maxPatchOps: 500,
    });
    assert.equal(updated.rules['editor.mutate'], 'allow');
    assert.equal(updated.rules['ui.widget'], 'deny');
    assert.equal(updated.maxPatchOps, 100);

    await policy.updatePolicy({ maxPatchOps: 0 });
    assert.equal(policy.getPolicy().maxPatchOps, 1);

    const persistedRaw = JSON.parse(readFileSync(join(dataRoot, 'agent-policy.json'), 'utf8'));
    assert.equal(persistedRaw.rules['editor.mutate'], 'allow');
    assert.equal(persistedRaw.maxPatchOps, 1);

    // Reload from disk in a new policy instance
    const reloaded = createAgentPolicy({ dataRoot });
    assert.equal(reloaded.evaluate({ category: 'editor.mutate' }).decision, 'allow');
    assert.equal(reloaded.evaluate({ category: 'ui.widget' }).decision, 'deny');
    assert.equal(reloaded.getPolicy().maxPatchOps, 1);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('grantSessionAllow permits non-hard-deny categories in memory only and rejects hard-deny', () => {
  const dataRoot = makeTempDir();
  try {
    const policy = createAgentPolicy({ dataRoot });

    assert.throws(
      () => policy.grantSessionAllow('updater'),
      /hard-deny|protected|updater/i
    );

    policy.grantSessionAllow('editor.mutate');
    const res = policy.evaluate({ category: 'editor.mutate' });
    assert.equal(res.decision, 'allow');
    assert.match(res.reason, /session/i);
    assert.ok(policy.getPolicy().sessionAllows.includes('editor.mutate'));

    // Session allows do not persist across fresh policy instances
    const fresh = createAgentPolicy({ dataRoot });
    assert.equal(fresh.evaluate({ category: 'editor.mutate' }).decision, 'allow');
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('explicit ask override persists and session allow temporarily bypasses it', async () => {
  const dataRoot = makeTempDir();
  try {
    const policy = createAgentPolicy({ dataRoot });
    await policy.updatePolicy({ rules: { 'editor.mutate': 'ask' } });
    assert.equal(policy.evaluate({ category: 'editor.mutate' }).decision, 'ask');
    policy.grantSessionAllow('editor.mutate');
    assert.equal(policy.evaluate({ category: 'editor.mutate' }).decision, 'allow');
    const fresh = createAgentPolicy({ dataRoot });
    assert.equal(fresh.evaluate({ category: 'editor.mutate' }).decision, 'ask');
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('recordAudit and getAuditLog retain latest 200 entries safely', () => {
  const dataRoot = makeTempDir();
  try {
    const policy = createAgentPolicy({ dataRoot });
    for (let i = 0; i < 250; i += 1) {
      policy.recordAudit({ index: i, category: 'read.workbench', decision: 'allow' });
    }
    const log = policy.getAuditLog();
    assert.equal(log.length, 200);
    assert.equal(log[0].index, 50);
    assert.equal(log[199].index, 249);
    assert.ok(typeof log[0].timestamp === 'string');
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});
