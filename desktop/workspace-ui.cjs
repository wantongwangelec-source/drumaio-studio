'use strict';

const { existsSync, readdirSync, readFileSync } = require('node:fs');
const { mkdir, rename, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

const PROTECTED_CONTROLS = Object.freeze([
  '#desktopLanguage',
  '#desktopUpdates',
  '#agentToggle',
]);

const VALID_SLOTS = Object.freeze([
  'topbar.extra',
  'toolbar.extra',
  'workspace.top',
  'rightDock.widgets',
]);

const VALID_DENSITIES = Object.freeze(['default', 'compact', 'spacious']);

const VALID_NODE_TYPES = Object.freeze([
  'panel',
  'row',
  'column',
  'text',
  'button',
  'badge',
  'metric',
  'toggle',
  'slider',
]);

const MAX_PATCH_OPS = 25;
const MAX_WIDGET_HTML_BYTES = 32 * 1024;
const CSS_VAR_RE = /^--[a-zA-Z0-9-]+$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const DEFAULT_UI_SPEC = Object.freeze({
  schemaVersion: 1,
  density: 'default',
  themeTokens: {},
  slots: {
    'topbar.extra': { nodeIds: [], hiddenControls: [] },
    'toolbar.extra': { nodeIds: [], hiddenControls: [] },
    'workspace.top': { nodeIds: [], hiddenControls: [] },
    'rightDock.widgets': { nodeIds: [], hiddenControls: [] },
  },
  nodes: {},
  state: {},
  computed: {},
  shortcuts: {},
  macros: {},
  widgets: {},
});

function clone(value) {
  return structuredClone(value);
}

function normalizeSpec(raw) {
  const base = clone(DEFAULT_UI_SPEC);
  if (!raw || typeof raw !== 'object') return base;
  if (VALID_DENSITIES.includes(raw.density)) base.density = raw.density;
  if (raw.themeTokens && typeof raw.themeTokens === 'object') base.themeTokens = clone(raw.themeTokens);
  if (raw.slots && typeof raw.slots === 'object') {
    for (const slotName of VALID_SLOTS) {
      const slot = raw.slots[slotName];
      if (slot && typeof slot === 'object') {
        base.slots[slotName] = {
          nodeIds: Array.isArray(slot.nodeIds) ? [...slot.nodeIds] : [],
          hiddenControls: Array.isArray(slot.hiddenControls) ? [...slot.hiddenControls] : [],
        };
      }
    }
  }
  if (raw.nodes && typeof raw.nodes === 'object') base.nodes = clone(raw.nodes);
  if (raw.state && typeof raw.state === 'object') base.state = clone(raw.state);
  if (raw.computed && typeof raw.computed === 'object') base.computed = clone(raw.computed);
  if (raw.shortcuts && typeof raw.shortcuts === 'object') base.shortcuts = clone(raw.shortcuts);
  if (raw.macros && typeof raw.macros === 'object') base.macros = clone(raw.macros);
  if (raw.widgets && typeof raw.widgets === 'object') base.widgets = clone(raw.widgets);
  return base;
}

function assertPlainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a plain object`);
  }
  for (const key of Object.keys(value)) {
    if (RESERVED_KEYS.has(key)) {
      throw new Error(`Forbidden key "${key}" in ${label}`);
    }
  }
}

function assertSafeKey(key, label) {
  if (typeof key !== 'string' || !key.trim() || key.length > 64) {
    throw new Error(`Invalid ${label}`);
  }
  for (const part of key.split('.')) {
    if (RESERVED_KEYS.has(part)) {
      throw new Error(`Forbidden reserved key "${key}" in ${label}`);
    }
  }
}

function assertSafeId(id, label) {
  if (typeof id !== 'string' || !SAFE_ID_RE.test(id)) {
    throw new Error(`Invalid ${label} id "${id}"`);
  }
}

function assertNotProtectedControl(selector) {
  if (typeof selector !== 'string' || !selector.trim()) {
    throw new Error('hiddenControls entries must be non-empty strings');
  }
  const trimmed = selector.trim();
  const normalized = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (PROTECTED_CONTROLS.includes(trimmed) || PROTECTED_CONTROLS.includes(normalized)) {
    throw new Error(`Cannot hide protected control "${trimmed}"`);
  }
}

function validateThemeValue(name, value) {
  if (value === null) return;
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
    throw new Error(`Invalid CSS value for token "${name}"`);
  }
  if (/[;{}<>]|expression\s*\(|javascript:|url\s*\(/i.test(value)) {
    throw new Error(`Unsafe CSS value for token "${name}"`);
  }
}

function isJsonSerializable(value) {
  if (value === null) return true;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return true;
  if (t === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonSerializable);
  if (t === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (RESERVED_KEYS.has(k) || !isJsonSerializable(v)) return false;
    }
    return true;
  }
  return false;
}

const OP_HANDLERS = {
  setThemeTokens(op) {
    assertPlainObject(op.tokens, 'tokens');
    const entries = Object.entries(op.tokens);
    if (entries.length === 0) {
      throw new Error('setThemeTokens requires at least one token');
    }
    let updates = 0;
    let removals = 0;
    for (const [name, value] of entries) {
      if (!CSS_VAR_RE.test(name)) {
        throw new Error(`Invalid CSS var name "${name}"`);
      }
      validateThemeValue(name, value);
      if (value === null) removals += 1;
      else updates += 1;
    }
    return {
      category: 'ui.theme',
      summary: `Theme tokens: ${updates} updated, ${removals} removed`,
      apply(spec) {
        for (const [name, value] of entries) {
          if (value === null) delete spec.themeTokens[name];
          else spec.themeTokens[name] = value;
        }
      },
    };
  },

  setDensity(op) {
    if (!VALID_DENSITIES.includes(op.density)) {
      throw new Error(`Invalid density "${op.density}"`);
    }
    return {
      category: 'ui.theme',
      summary: `Set density to "${op.density}"`,
      apply(spec) {
        spec.density = op.density;
      },
    };
  },

  setSlot(op) {
    if (!VALID_SLOTS.includes(op.slot)) {
      throw new Error(`Invalid slot "${op.slot}"`);
    }
    if (op.nodeIds !== undefined) {
      if (!Array.isArray(op.nodeIds)) throw new Error('slot nodeIds must be an array');
      for (const id of op.nodeIds) assertSafeId(id, 'node');
    }
    if (op.hiddenControls !== undefined) {
      if (!Array.isArray(op.hiddenControls)) throw new Error('slot hiddenControls must be an array');
      for (const ctrl of op.hiddenControls) assertNotProtectedControl(ctrl);
    }
    return {
      category: 'ui.layout',
      summary: `Update slot "${op.slot}"`,
      apply(spec) {
        const target = spec.slots[op.slot];
        if (op.nodeIds !== undefined) target.nodeIds = [...op.nodeIds];
        if (op.hiddenControls !== undefined) target.hiddenControls = [...op.hiddenControls];
      },
    };
  },

  upsertNode(op) {
    assertPlainObject(op.node, 'node');
    const { node } = op;
    assertSafeId(node.id, 'node');
    if (!VALID_NODE_TYPES.includes(node.type)) {
      throw new Error(`Invalid node type "${node.type}"`);
    }
    if (node.slot !== undefined && !VALID_SLOTS.includes(node.slot)) {
      throw new Error(`Invalid slot "${node.slot}" on node "${node.id}"`);
    }
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) throw new Error('node.children must be an array');
      for (const childId of node.children) assertSafeId(childId, 'child node');
    }
    if (node.props !== undefined) {
      assertPlainObject(node.props, 'node.props');
    }
    return {
      category: 'ui.layout',
      summary: `Upsert ${node.type} node "${node.id}"`,
      apply(spec) {
        spec.nodes[node.id] = clone(node);
        if (node.slot) {
          const ids = spec.slots[node.slot].nodeIds;
          if (!ids.includes(node.id)) ids.push(node.id);
        }
      },
    };
  },

  removeNode(op) {
    assertSafeId(op.id, 'node');
    return {
      category: 'ui.layout',
      summary: `Remove node "${op.id}"`,
      apply(spec) {
        delete spec.nodes[op.id];
        for (const slotName of VALID_SLOTS) {
          spec.slots[slotName].nodeIds = spec.slots[slotName].nodeIds.filter((id) => id !== op.id);
        }
        for (const node of Object.values(spec.nodes)) {
          if (Array.isArray(node.children)) {
            node.children = node.children.filter((id) => id !== op.id);
          }
        }
      },
    };
  },

  setState(op) {
    assertSafeKey(op.key, 'state key');
    if (!isJsonSerializable(op.value)) {
      throw new Error(`State value for "${op.key}" must be JSON-serializable`);
    }
    return {
      category: 'ui.interaction',
      summary: `Set state "${op.key}"`,
      apply(spec) {
        spec.state[op.key] = clone(op.value);
      },
    };
  },

  upsertComputed(op) {
    assertSafeKey(op.key, 'computed key');
    if (typeof op.expr !== 'string' || !op.expr.trim() || op.expr.length > 1000) {
      throw new Error(`Invalid computed expression for "${op.key}"`);
    }
    if (/\b(__proto__|constructor|prototype)\b/.test(op.expr)) {
      throw new Error(`Forbidden identifier in computed expression "${op.key}"`);
    }
    return {
      category: 'ui.interaction',
      summary: `Upsert computed "${op.key}"`,
      apply(spec) {
        spec.computed[op.key] = op.expr;
      },
    };
  },

  setShortcut(op) {
    if (typeof op.key !== 'string' || !op.key.trim() || op.key.length > 64 || RESERVED_KEYS.has(op.key.trim())) {
      throw new Error('Invalid shortcut key');
    }
    const hasAction = typeof op.action === 'string' && op.action.trim().length > 0;
    const hasMacro = op.macroId !== undefined;
    if (!hasAction && !hasMacro) {
      throw new Error(`Shortcut "${op.key}" requires action or macroId`);
    }
    if (hasMacro) assertSafeId(op.macroId, 'macro');
    return {
      category: 'ui.interaction',
      summary: `Set shortcut "${op.key}"`,
      apply(spec) {
        const entry = { key: op.key };
        if (hasAction) entry.action = op.action;
        if (hasMacro) entry.macroId = op.macroId;
        if (typeof op.label === 'string' && op.label.trim()) entry.label = op.label;
        spec.shortcuts[op.key] = entry;
      },
    };
  },

  removeShortcut(op) {
    if (typeof op.key !== 'string' || !op.key.trim() || RESERVED_KEYS.has(op.key.trim())) {
      throw new Error('Invalid shortcut key');
    }
    return {
      category: 'ui.interaction',
      summary: `Remove shortcut "${op.key}"`,
      apply(spec) {
        delete spec.shortcuts[op.key];
      },
    };
  },

  upsertMacro(op) {
    assertPlainObject(op.macro, 'macro');
    const { macro } = op;
    assertSafeId(macro.id, 'macro');
    if (!Array.isArray(macro.steps) || macro.steps.length === 0 || macro.steps.length > 50) {
      throw new Error(`Macro "${macro.id}" steps must contain 1..50 items`);
    }
    for (const step of macro.steps) {
      assertPlainObject(step, 'macro step');
      if (typeof step.command !== 'string' || !step.command.trim()) {
        throw new Error(`Macro "${macro.id}" step requires a command`);
      }
      if (step.args !== undefined) {
        assertPlainObject(step.args, 'macro step args');
      }
    }
    return {
      category: 'ui.interaction',
      summary: `Upsert macro "${macro.id}" (${macro.steps.length} steps)`,
      apply(spec) {
        spec.macros[macro.id] = clone(macro);
      },
    };
  },

  removeMacro(op) {
    assertSafeId(op.id, 'macro');
    return {
      category: 'ui.interaction',
      summary: `Remove macro "${op.id}"`,
      apply(spec) {
        delete spec.macros[op.id];
      },
    };
  },

  upsertWidget(op) {
    assertPlainObject(op.widget, 'widget');
    const { widget } = op;
    assertSafeId(widget.id, 'widget');
    if (typeof widget.title !== 'string' || !widget.title.trim() || widget.title.length > 120) {
      throw new Error(`Widget "${widget.id}" requires a valid title`);
    }
    if (widget.slot !== undefined && !VALID_SLOTS.includes(widget.slot)) {
      throw new Error(`Invalid widget slot "${widget.slot}"`);
    }
    if (typeof widget.html !== 'string') {
      throw new Error(`Widget "${widget.id}" requires html string`);
    }
    if (Buffer.byteLength(widget.html, 'utf8') > MAX_WIDGET_HTML_BYTES) {
      throw new Error(`Widget "${widget.id}" HTML exceeds 32KB limit`);
    }
    if (widget.height !== undefined && (typeof widget.height !== 'number' || !Number.isFinite(widget.height) || widget.height <= 0)) {
      throw new Error(`Widget "${widget.id}" height must be a positive number`);
    }
    return {
      category: 'ui.widget',
      summary: `Upsert widget "${widget.id}"`,
      apply(spec) {
        spec.widgets[widget.id] = clone(widget);
      },
    };
  },

  removeWidget(op) {
    assertSafeId(op.id, 'widget');
    return {
      category: 'ui.widget',
      summary: `Remove widget "${op.id}"`,
      apply(spec) {
        delete spec.widgets[op.id];
      },
    };
  },
};

function compileOps(ops) {
  if (!Array.isArray(ops) || ops.length === 0) {
    throw new Error('Patch ops must be a non-empty array');
  }
  if (ops.length > MAX_PATCH_OPS) {
    throw new Error(`Patch operation count ${ops.length} exceeds limit of ${MAX_PATCH_OPS}`);
  }

  const planned = [];
  const categories = new Set();
  const summaryLines = [];

  for (const op of ops) {
    if (!op || typeof op !== 'object' || Array.isArray(op)) {
      throw new Error('Each patch operation must be an object');
    }
    const handler = typeof op.op === 'string' && Object.hasOwn(OP_HANDLERS, op.op) ? OP_HANDLERS[op.op] : null;
    if (!handler) {
      throw new Error(`Unknown op "${op.op}"`);
    }
    const result = handler(op);
    categories.add(result.category);
    summaryLines.push(result.summary);
    planned.push(result);
  }

  return {
    valid: true,
    summaryLines,
    categories: [...categories],
    planned,
  };
}

/**
 * Create a persisted, versioned Workspace UI overlay store.
 */
function createWorkspaceUIStore({ dataRoot, safeMode = false }) {
  if (!dataRoot || typeof dataRoot !== 'string') {
    throw new Error('dataRoot is required');
  }

  const uiDir = join(dataRoot, 'workspace-ui');
  const historyDir = join(uiDir, 'history');
  const currentPath = join(uiDir, 'current.json');

  let current = {
    revision: 0,
    spec: clone(DEFAULT_UI_SPEC),
    updatedAt: null,
    summary: 'Default UI',
    source: 'default',
  };

  try {
    const raw = JSON.parse(readFileSync(currentPath, 'utf8'));
    if (raw && typeof raw === 'object' && Number.isInteger(raw.revision) && raw.revision >= 0) {
      current = {
        revision: raw.revision,
        spec: normalizeSpec(raw.spec),
        updatedAt: raw.updatedAt || null,
        summary: typeof raw.summary === 'string' ? raw.summary : '',
        source: typeof raw.source === 'string' ? raw.source : 'unknown',
      };
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      current = {
        revision: 0,
        spec: clone(DEFAULT_UI_SPEC),
        updatedAt: null,
        summary: 'Default UI',
        source: 'default',
      };
    }
  }

  function listHistory() {
    if (!existsSync(historyDir)) return [];
    const items = [];
    for (const name of readdirSync(historyDir)) {
      const match = /^rev-(\d+)\.json$/.exec(name);
      if (!match) continue;
      try {
        const entry = JSON.parse(readFileSync(join(historyDir, name), 'utf8'));
        items.push({
          revision: Number.isInteger(entry.revision) ? entry.revision : Number(match[1]),
          updatedAt: entry.updatedAt || null,
          summary: entry.summary || '',
          source: entry.source || 'unknown',
        });
      } catch {
        // Ignore unreadable/corrupt snapshot entries when listing history.
      }
    }
    items.sort((a, b) => b.revision - a.revision);
    return items;
  }

  function getState() {
    if (safeMode) {
      return {
        spec: clone(DEFAULT_UI_SPEC),
        revision: 0,
        safeMode: true,
        history: listHistory(),
      };
    }
    return {
      spec: clone(current.spec),
      revision: current.revision,
      safeMode: false,
      history: listHistory(),
    };
  }

  function previewDiff(ops) {
    const { valid, summaryLines, categories } = compileOps(ops);
    return { valid, summaryLines, categories };
  }

  let writeQueue = Promise.resolve();

  function commitSpec({ nextSpec, summary, source, diff }) {
    const task = writeQueue.then(async () => {
      const nextRevision = current.revision + 1;
      const updatedAt = new Date().toISOString();
      const record = {
        revision: nextRevision,
        spec: nextSpec,
        updatedAt,
        summary,
        source,
      };
      const historyRecord = { ...record, diff: diff || null };

      await mkdir(historyDir, { recursive: true });
      const historyPath = join(historyDir, `rev-${nextRevision}.json`);
      const historyPending = `${historyPath}.pending`;
      await writeFile(historyPending, JSON.stringify(historyRecord, null, 2), { mode: 0o600 });
      await rename(historyPending, historyPath);

      const currentPending = `${currentPath}.pending`;
      await writeFile(currentPending, JSON.stringify(record, null, 2), { mode: 0o600 });
      await rename(currentPending, currentPath);

      current = record;
      return getState();
    });
    writeQueue = task.catch(() => {});
    return task;
  }

  async function applyPatch({ ops, summary, source = 'unknown' } = {}) {
    const compiled = compileOps(ops);
    const nextSpec = clone(current.spec);
    for (const item of compiled.planned) {
      item.apply(nextSpec);
    }

    const patchSummary =
      typeof summary === 'string' && summary.trim()
        ? summary.trim()
        : compiled.summaryLines.join('; ');

    return commitSpec({
      nextSpec,
      summary: patchSummary,
      source: typeof source === 'string' && source.trim() ? source.trim() : 'unknown',
      diff: {
        summaryLines: compiled.summaryLines,
        categories: compiled.categories,
      },
    });
  }

  async function rollback(revision) {
    if (!Number.isInteger(revision) || revision < 1) {
      throw new Error(`Invalid revision "${revision}"`);
    }
    const targetPath = join(historyDir, `rev-${revision}.json`);
    let target;
    try {
      target = JSON.parse(readFileSync(targetPath, 'utf8'));
    } catch {
      throw new Error(`History revision ${revision} not found`);
    }
    return commitSpec({
      nextSpec: normalizeSpec(target.spec),
      summary: `Rollback to rev ${revision}`,
      source: 'rollback',
      diff: { summaryLines: [`Rollback to rev ${revision}`], categories: ['ui.layout'] },
    });
  }

  async function reset() {
    return commitSpec({
      nextSpec: clone(DEFAULT_UI_SPEC),
      summary: 'Reset to default UI',
      source: 'reset',
      diff: { summaryLines: ['Reset to default UI'], categories: ['ui.theme', 'ui.layout'] },
    });
  }

  return {
    getState,
    previewDiff,
    applyPatch,
    rollback,
    reset,
    listHistory,
  };
}

module.exports = {
  createWorkspaceUIStore,
  DEFAULT_UI_SPEC,
  PROTECTED_CONTROLS,
  VALID_SLOTS,
  VALID_DENSITIES,
};
