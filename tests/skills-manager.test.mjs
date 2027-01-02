import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createSkillsManager } = require('../desktop/skills-manager.cjs');

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'drumaio-skills-test-'));
}

test('listSkills and readSkill load built-in skills and parse YAML frontmatter accurately', () => {
  const dataRoot = makeTempDir();
  try {
    const manager = createSkillsManager({ codeRoot: repoRoot, dataRoot });
    const list = manager.listSkills();
    const ids = list.map((s) => s.id).sort();
    assert.deepEqual(ids, [
      'arrangement-proofreading',
      'audio-stem-analysis',
      'drum-groove-arrange',
      'drum-notation-articulation',
      'drum-score-review',
      'drum-transcription-method',
      'exact-restoration',
      'practice-coach-setup',
      'score-format-export',
      'sound-mix-and-recording',
      'video-transcription-workflow',
      'workbench-customize',
    ]);

    const customize = list.find((s) => s.id === 'workbench-customize');
    assert.equal(customize.origin, 'builtin');
    assert.ok(customize.tags.includes('affrescoui'));
    assert.ok(customize.recommendedTools.includes('patch_ui_spec'));

    const full = manager.readSkill('drum-score-review');
    assert.equal(full.id, 'drum-score-review');
    assert.equal(full.origin, 'builtin');
    assert.match(full.body, /Drum Score Review Workflow/);
    assert.match(full.raw, /^---/);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('readSkill, saveUserSkill, and deleteUserSkill validate skill IDs against path traversal', async () => {
  const dataRoot = makeTempDir();
  try {
    const manager = createSkillsManager({ codeRoot: repoRoot, dataRoot });
    for (const badId of ['../escape', 'BadCaps', '.hidden', 'has spaces', 'a/b', '']) {
      assert.throws(() => manager.readSkill(badId), /invalid skill id/i);
      await assert.rejects(() => manager.saveUserSkill({ id: badId, name: 'x', body: 'y' }), /invalid skill id/i);
      await assert.rejects(() => manager.deleteUserSkill(badId), /invalid skill id/i);
    }
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('saveUserSkill writes only to dataRoot, shadows built-in skills cleanly, and deleteUserSkill restores built-in', async () => {
  const codeRoot = makeTempDir();
  const dataRoot = makeTempDir();
  try {
    // Prepare isolated built-in skill in temp codeRoot
    const builtinDir = join(codeRoot, 'assets', 'skills', 'demo-skill');
    mkdirSync(builtinDir, { recursive: true });
    const builtinContent = [
      '---',
      'name: demo-skill',
      'description: Built-in description',
      'tags: [builtin, drums]',
      'recommendedTools: [get_song]',
      '---',
      '',
      '# Built-in Body',
      '',
    ].join('\n');
    writeFileSync(join(builtinDir, 'SKILL.md'), builtinContent, 'utf8');

    const manager = createSkillsManager({ codeRoot, dataRoot });

    // Create custom user skill
    const created = await manager.saveUserSkill({
      id: 'my-jazz-fills',
      name: 'Jazz Fills',
      description: 'Triplet jazz fill vocabulary',
      tags: ['jazz', 'fills'],
      recommendedTools: ['edit_cells', 'get_workbench_state'],
      body: '# Jazz Fills\nUse triplet phrasing.',
    });
    assert.equal(created.origin, 'user');
    assert.equal(created.shadowsBuiltin, undefined);
    assert.ok(existsSync(join(dataRoot, 'skills', 'my-jazz-fills', 'SKILL.md')));

    // Shadow built-in skill
    const shadowed = await manager.saveUserSkill({
      id: 'demo-skill',
      name: 'Custom Demo Skill',
      description: 'User override',
      tags: ['custom'],
      recommendedTools: ['edit_cells'],
      body: '# User Override Body',
    });
    assert.equal(shadowed.origin, 'user');
    assert.equal(shadowed.shadowsBuiltin, true);

    // Built-in file on disk must remain untouched
    assert.equal(readFileSync(join(builtinDir, 'SKILL.md'), 'utf8'), builtinContent);

    const listed = manager.listSkills();
    const demoInList = listed.find((s) => s.id === 'demo-skill');
    assert.equal(demoInList.origin, 'user');
    assert.equal(demoInList.shadowsBuiltin, true);
    assert.equal(demoInList.description, 'User override');

    // Delete user override restores built-in
    const delResult = await manager.deleteUserSkill('demo-skill');
    assert.equal(delResult.deleted, true);
    assert.equal(delResult.restoredBuiltin, true);
    assert.equal(manager.readSkill('demo-skill').origin, 'builtin');
    assert.equal(readFileSync(join(builtinDir, 'SKILL.md'), 'utf8'), builtinContent);

    // Deleting a pure built-in skill must throw
    await assert.rejects(() => manager.deleteUserSkill('demo-skill'), /built-in/i);

    // Delete user-only skill
    const delUser = await manager.deleteUserSkill('my-jazz-fills');
    assert.equal(delUser.deleted, true);
    assert.equal(delUser.restoredBuiltin, false);
    assert.throws(() => manager.readSkill('my-jazz-fills'), /not found/i);
  } finally {
    rmSync(codeRoot, { recursive: true, force: true });
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('built-in skills only recommend tools that exist', () => {
  const { createToolRegistry } = require('../desktop/tool-registry.cjs');
  const dataRoot = makeTempDir();
  try {
    const known = new Set(createToolRegistry({}).listTools().map((t) => t.name));
    const manager = createSkillsManager({ codeRoot: repoRoot, dataRoot });
    for (const { id, recommendedTools } of manager.listSkills()) {
      const body = manager.readSkill(id).body;
      const called = [...body.matchAll(/`([a-z]+(?:_[a-z]+)+)\(/g)].map((m) => m[1]);
      for (const name of [...recommendedTools, ...called]) assert.ok(known.has(name), `${id} mentions unknown tool ${name}`);
    }
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('skill-catalog covers every tool with zero drift and matches web skillCatalog.ts', () => {
  const { createToolRegistry } = require('../desktop/tool-registry.cjs');
  const catalog = require('../desktop/skill-catalog.cjs');
  const allNames = createToolRegistry({}).listTools().map((t) => t.name);
  assert.equal(allNames.length, 48);
  assert.equal(catalog.CORE_TOOL_NAMES.length, 17);

  const coreSet = new Set(catalog.CORE_TOOL_NAMES);
  const allUnlocked = new Set();
  for (const meta of Object.values(catalog.SKILL_META)) {
    for (const t of meta.unlocksTools) allUnlocked.add(t);
  }
  assert.deepEqual(allNames.filter((t) => !coreSet.has(t) && !allUnlocked.has(t)), []);
  assert.deepEqual([...coreSet].filter((t) => !allNames.includes(t)), []);
  assert.deepEqual([...allUnlocked].filter((t) => !allNames.includes(t)), []);

  // Exact tool counts per tier preset
  const presetMap = Object.fromEntries(catalog.SKILL_PRESETS.map((p) => [p.id, p.skills]));
  assert.equal(catalog.resolveAllowedTools(presetMap.minimal, allNames).size, 17);
  assert.equal(catalog.resolveAllowedTools(presetMap.standard, allNames).size, 24);
  assert.equal(catalog.resolveAllowedTools(presetMap.full, allNames).size, 32);

  // Unknown skill IDs are ignored and allToolNames filters out nonexistent tools
  assert.equal(catalog.resolveAllowedTools(['nonexistent-skill'], [...catalog.CORE_TOOL_NAMES, 'ghost']).size, 17);
  assert.deepEqual(catalog.requiredSkillsForTool('get_bar_spectrogram'), []);
  assert.deepEqual(catalog.requiredSkillsForTool('align_song_tempo'), []);
  assert.ok(catalog.requiredSkillsForTool('manage_stems').includes('audio-stem-analysis'));
  assert.ok(catalog.requiredSkillsForTool('manage_stems').includes('practice-coach-setup'));

  // Built-in skill directories match SKILL_META keys exactly
  const dataRoot = makeTempDir();
  try {
    const builtinIds = createSkillsManager({ codeRoot: repoRoot, dataRoot })
      .listSkills()
      .map((s) => s.id)
      .sort();
    assert.deepEqual(builtinIds, Object.keys(catalog.SKILL_META).sort());
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }

  // Parity check against web/src/workbench/components/agent/skillCatalog.ts
  const tsSource = readFileSync(join(repoRoot, 'web', 'src', 'workbench', 'components', 'agent', 'skillCatalog.ts'), 'utf8');
  assert.match(tsSource, new RegExp(`CORE_TOOL_COUNT\\s*=\\s*${catalog.CORE_TOOL_NAMES.length}\\b`));
  for (const cat of catalog.SKILL_CATEGORIES) {
    assert.ok(tsSource.includes(`id: "${cat.id}"`), `skillCatalog.ts missing category ${cat.id}`);
  }
  for (const [skillId, meta] of Object.entries(catalog.SKILL_META)) {
    assert.ok(tsSource.includes(`"${skillId}"`), `skillCatalog.ts missing skill ${skillId}`);
    for (const tool of meta.unlocksTools) {
      assert.ok(tsSource.includes(`"${tool}"`), `skillCatalog.ts missing tool ${tool} for ${skillId}`);
    }
  }
  for (const preset of catalog.SKILL_PRESETS) {
    assert.ok(tsSource.includes(`id: "${preset.id}"`), `skillCatalog.ts missing preset ${preset.id}`);
  }
});
