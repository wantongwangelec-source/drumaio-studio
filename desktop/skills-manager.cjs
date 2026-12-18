'use strict';

const { existsSync, readdirSync, readFileSync } = require('node:fs');
const { mkdir, rename, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

const SKILL_ID_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/;

function assertValidSkillId(id) {
  if (typeof id !== 'string' || !SKILL_ID_RE.test(id)) {
    throw new Error(`Invalid skill id "${id}"`);
  }
}

function unquoteYamlString(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseInlineArray(raw) {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return null;
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((item) => unquoteYamlString(item))
    .filter((item) => item.length > 0);
}

function parseSkillMarkdown(raw, fallbackId) {
  const normalized = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let frontmatterBlock = '';
  let body = normalized;

  if (normalized.startsWith('---\n')) {
    const emptyMatch = /^---\n---\n?([\s\S]*)$/.exec(normalized);
    if (emptyMatch) {
      body = emptyMatch[1];
    } else {
      const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(normalized);
      if (match) {
        frontmatterBlock = match[1];
        body = match[2];
      }
    }
  }

  const meta = {
    name: fallbackId,
    description: '',
    tags: [],
    recommendedTools: [],
  };

  if (frontmatterBlock) {
    const lines = frontmatterBlock.split('\n');
    let activeListKey = null;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      if (activeListKey && /^\s*-\s+/.test(line)) {
        const itemVal = unquoteYamlString(line.replace(/^\s*-\s+/, ''));
        if (itemVal) meta[activeListKey].push(itemVal);
        continue;
      }

      activeListKey = null;
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;

      const key = line.slice(0, colonIdx).trim();
      const rawVal = line.slice(colonIdx + 1).trim();

      if (key === 'name') {
        const parsed = unquoteYamlString(rawVal);
        if (parsed) meta.name = parsed;
      } else if (key === 'description') {
        meta.description = unquoteYamlString(rawVal);
      } else if (key === 'tags' || key === 'recommendedTools') {
        if (!rawVal) {
          meta[key] = [];
          activeListKey = key;
        } else {
          const arr = parseInlineArray(rawVal);
          meta[key] = arr !== null ? arr : [unquoteYamlString(rawVal)].filter(Boolean);
        }
      }
    }
  }

  return {
    name: meta.name,
    description: meta.description,
    tags: meta.tags,
    recommendedTools: meta.recommendedTools,
    body: body.replace(/^\n+/, '').trimEnd(),
    raw: normalized,
  };
}

function serializeYamlString(value) {
  const str = String(value ?? '');
  if (/[\r\n]/.test(str)) {
    throw new Error('Frontmatter string fields must be single-line');
  }
  return str;
}

function serializeYamlArray(values, label) {
  if (values === undefined) return '[]';
  if (!Array.isArray(values)) {
    throw new Error(`${label} must be an array`);
  }
  const items = values.map((v) => {
    if (typeof v !== 'string' || !v.trim() || /[\r\n,\[\]]/.test(v)) {
      throw new Error(`Invalid item in ${label}`);
    }
    return v.trim();
  });
  return `[${items.join(', ')}]`;
}

function serializeSkillMarkdown({ id, name, description, tags, recommendedTools, body }) {
  const safeName = serializeYamlString(name && String(name).trim() ? String(name).trim() : id);
  const safeDesc = serializeYamlString(description ?? '');
  const safeTags = serializeYamlArray(tags, 'tags');
  const safeTools = serializeYamlArray(recommendedTools, 'recommendedTools');
  const safeBody = typeof body === 'string' ? body.replace(/\r\n/g, '\n').trim() : '';

  return [
    '---',
    `name: ${safeName}`,
    `description: ${safeDesc}`,
    `tags: ${safeTags}`,
    `recommendedTools: ${safeTools}`,
    '---',
    '',
    safeBody,
    '',
  ].join('\n');
}

function scanSkillsDir(dir) {
  const map = new Map();
  if (!existsSync(dir)) return map;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !SKILL_ID_RE.test(entry.name)) continue;
    const filePath = join(dir, entry.name, 'SKILL.md');
    if (!existsSync(filePath)) continue;
    try {
      const raw = readFileSync(filePath, 'utf8');
      map.set(entry.name, parseSkillMarkdown(raw, entry.name));
    } catch {
      // Skip unreadable skill files during listing.
    }
  }
  return map;
}

/**
 * Create a manager for read-only built-in skills and writable user skills.
 */
function createSkillsManager({ codeRoot, dataRoot }) {
  if (!codeRoot || typeof codeRoot !== 'string') {
    throw new Error('codeRoot is required');
  }
  if (!dataRoot || typeof dataRoot !== 'string') {
    throw new Error('dataRoot is required');
  }

  const builtinRoot = join(codeRoot, 'assets', 'skills');
  const userRoot = join(dataRoot, 'skills');

  function listSkills() {
    const builtins = scanSkillsDir(builtinRoot);
    const users = scanSkillsDir(userRoot);
    const allIds = new Set([...builtins.keys(), ...users.keys()]);

    return [...allIds]
      .sort((a, b) => a.localeCompare(b))
      .map((id) => {
        const userSkill = users.get(id);
        if (userSkill) {
          const item = {
            id,
            name: userSkill.name,
            description: userSkill.description,
            tags: userSkill.tags,
            recommendedTools: userSkill.recommendedTools,
            origin: 'user',
          };
          if (builtins.has(id)) {
            item.shadowsBuiltin = true;
          }
          return item;
        }
        const builtinSkill = builtins.get(id);
        return {
          id,
          name: builtinSkill.name,
          description: builtinSkill.description,
          tags: builtinSkill.tags,
          recommendedTools: builtinSkill.recommendedTools,
          origin: 'builtin',
        };
      });
  }

  function readSkill(id) {
    assertValidSkillId(id);
    const userPath = join(userRoot, id, 'SKILL.md');
    const builtinPath = join(builtinRoot, id, 'SKILL.md');

    const hasUser = existsSync(userPath);
    const hasBuiltin = existsSync(builtinPath);

    if (hasUser) {
      const parsed = parseSkillMarkdown(readFileSync(userPath, 'utf8'), id);
      const record = {
        id,
        ...parsed,
        origin: 'user',
      };
      if (hasBuiltin) {
        record.shadowsBuiltin = true;
      }
      return record;
    }

    if (hasBuiltin) {
      const parsed = parseSkillMarkdown(readFileSync(builtinPath, 'utf8'), id);
      return {
        id,
        ...parsed,
        origin: 'builtin',
      };
    }

    throw new Error(`Skill "${id}" not found`);
  }

  async function saveUserSkill({ id, name, description, tags, recommendedTools, body }) {
    assertValidSkillId(id);
    const content = serializeSkillMarkdown({
      id,
      name,
      description,
      tags,
      recommendedTools,
      body,
    });

    const skillDir = join(userRoot, id);
    const targetPath = join(skillDir, 'SKILL.md');
    const pendingPath = `${targetPath}.pending`;

    await mkdir(skillDir, { recursive: true });
    await writeFile(pendingPath, content, { encoding: 'utf8', mode: 0o600 });
    await rename(pendingPath, targetPath);

    return readSkill(id);
  }

  async function deleteUserSkill(id) {
    assertValidSkillId(id);
    const skillDir = join(userRoot, id);
    const userPath = join(skillDir, 'SKILL.md');
    const builtinPath = join(builtinRoot, id, 'SKILL.md');
    const hasBuiltin = existsSync(builtinPath);

    if (!existsSync(userPath) && !existsSync(skillDir)) {
      if (hasBuiltin) {
        throw new Error(`Cannot delete built-in skill "${id}"`);
      }
      throw new Error(`User skill "${id}" not found`);
    }

    await rm(skillDir, { recursive: true, force: false });
    return {
      deleted: true,
      id,
      restoredBuiltin: hasBuiltin,
    };
  }

  return {
    listSkills,
    readSkill,
    saveUserSkill,
    deleteUserSkill,
  };
}

module.exports = {
  createSkillsManager,
};
