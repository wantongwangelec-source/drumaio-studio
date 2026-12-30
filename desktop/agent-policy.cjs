'use strict';

const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { mkdir, rename, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

const HARD_DENY_CATEGORIES = new Set([
  'secrets',
  'updater',
  'policy',
  'shell',
  'fs-outside-data',
]);

const VALID_DECISIONS = new Set(['allow', 'ask', 'deny']);

const DEFAULT_RULES = Object.freeze({
  'read.library': 'allow',
  'read.workbench': 'allow',
  'read.ui': 'allow',
  'read.skills': 'allow',
  'ui.theme': 'allow',
  'ui.layout': 'allow',
  'ui.interaction': 'allow',
  'ui.widget': 'allow',
  'editor.mutate': 'allow',
  'library.write': 'allow',
  'library.destructive': 'allow',
});

const DEFAULT_MAX_PATCH_OPS = 25;
const MIN_PATCH_OPS = 1;
const MAX_PATCH_OPS = 100;
const MAX_AUDIT_ENTRIES = 200;

function clampPatchOps(value) {
  return Math.max(MIN_PATCH_OPS, Math.min(MAX_PATCH_OPS, Math.trunc(value)));
}

function sanitizeLoadedRules(rawRules) {
  const next = { ...DEFAULT_RULES };
  if (!rawRules || typeof rawRules !== 'object' || Array.isArray(rawRules)) {
    return next;
  }
  for (const [category, decision] of Object.entries(rawRules)) {
    if (HARD_DENY_CATEGORIES.has(category)) continue;
    if (VALID_DECISIONS.has(decision)) {
      next[category] = decision;
    }
  }
  return next;
}

/**
 * Create a main-process agent permission policy & audit store.
 */
function createAgentPolicy({ dataRoot }) {
  if (!dataRoot || typeof dataRoot !== 'string') {
    throw new Error('dataRoot is required');
  }

  const policyPath = join(dataRoot, 'agent-policy.json');
  const auditPath = join(dataRoot, 'agent-audit.json');

  let rules = { ...DEFAULT_RULES };
  let maxPatchOps = DEFAULT_MAX_PATCH_OPS;
  const sessionAllows = new Set();
  let auditLog = [];

  try {
    const raw = JSON.parse(readFileSync(policyPath, 'utf8'));
    rules = sanitizeLoadedRules(raw?.rules);
    if (typeof raw?.maxPatchOps === 'number' && Number.isFinite(raw.maxPatchOps)) {
      maxPatchOps = clampPatchOps(raw.maxPatchOps);
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      rules = { ...DEFAULT_RULES };
      maxPatchOps = DEFAULT_MAX_PATCH_OPS;
    }
  }

  try {
    const rawAudit = JSON.parse(readFileSync(auditPath, 'utf8'));
    if (Array.isArray(rawAudit)) {
      auditLog = rawAudit.slice(-MAX_AUDIT_ENTRIES);
    }
  } catch {
    auditLog = [];
  }

  function getPolicy() {
    return {
      rules: { ...rules },
      maxPatchOps,
      hardDeny: [...HARD_DENY_CATEGORIES],
      sessionAllows: [...sessionAllows],
    };
  }

  function evaluate({ category, action, source, opCount, target } = {}) {
    void action;
    void source;
    void target;

    if (HARD_DENY_CATEGORIES.has(category)) {
      return {
        decision: 'deny',
        category,
        reason: 'Protected security boundary',
      };
    }

    if (opCount !== undefined && opCount !== null) {
      if (typeof opCount !== 'number' || !Number.isFinite(opCount) || opCount < 0) {
        return {
          decision: 'deny',
          category,
          reason: 'Invalid patch operation budget',
        };
      }
      if (opCount > maxPatchOps) {
        return {
          decision: 'deny',
          category,
          reason: 'Patch operation budget exceeded',
        };
      }
    }

    if (sessionAllows.has(category)) {
      return {
        decision: 'allow',
        category,
        reason: 'Allowed for current session',
      };
    }

    const decision = VALID_DECISIONS.has(rules[category]) ? rules[category] : 'ask';
    const reason =
      decision === 'allow'
        ? 'Allowed by policy'
        : decision === 'deny'
          ? 'Denied by policy'
          : 'Requires user approval';

    return { decision, category, reason };
  }

  async function updatePolicy(next) {
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      throw new Error('Policy update must be an object');
    }

    const nextRules = { ...rules };
    if (next.rules !== undefined) {
      if (!next.rules || typeof next.rules !== 'object' || Array.isArray(next.rules)) {
        throw new Error('Policy rules must be an object');
      }
      for (const [category, decision] of Object.entries(next.rules)) {
        if (HARD_DENY_CATEGORIES.has(category)) {
          if (decision !== 'deny') {
            throw new Error(`Cannot override hard-deny category: ${category}`);
          }
          continue;
        }
        if (!VALID_DECISIONS.has(decision)) {
          throw new Error(`Invalid decision "${decision}" for category "${category}"`);
        }
        nextRules[category] = decision;
      }
    }

    let nextMaxPatchOps = maxPatchOps;
    if (next.maxPatchOps !== undefined) {
      if (typeof next.maxPatchOps !== 'number' || !Number.isFinite(next.maxPatchOps)) {
        throw new Error('Invalid maxPatchOps');
      }
      nextMaxPatchOps = clampPatchOps(next.maxPatchOps);
    }

    const payload = {
      rules: nextRules,
      maxPatchOps: nextMaxPatchOps,
      updatedAt: new Date().toISOString(),
    };

    await mkdir(dataRoot, { recursive: true });
    const pendingPath = `${policyPath}.pending`;
    await writeFile(pendingPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    await rename(pendingPath, policyPath);

    rules = nextRules;
    maxPatchOps = nextMaxPatchOps;
    for (const [category, decision] of Object.entries(rules)) {
      if (decision === 'deny') {
        sessionAllows.delete(category);
      }
    }

    return getPolicy();
  }

  function grantSessionAllow(category) {
    if (!category || typeof category !== 'string') {
      throw new Error('Category must be a non-empty string');
    }
    if (HARD_DENY_CATEGORIES.has(category)) {
      throw new Error(`Cannot session-allow hard-deny category: ${category}`);
    }
    sessionAllows.add(category);
    return [...sessionAllows];
  }

  function recordAudit(entry) {
    const record = {
      timestamp: new Date().toISOString(),
      ...(entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : { detail: entry }),
    };
    auditLog.push(record);
    if (auditLog.length > MAX_AUDIT_ENTRIES) {
      auditLog = auditLog.slice(-MAX_AUDIT_ENTRIES);
    }

    try {
      mkdirSync(dataRoot, { recursive: true });
      const pendingPath = `${auditPath}.pending`;
      writeFileSync(pendingPath, JSON.stringify(auditLog, null, 2), { mode: 0o600 });
      renameSync(pendingPath, auditPath);
    } catch {
      // Audit persistence must not break policy evaluation.
    }

    return { ...record };
  }

  function getAuditLog() {
    return auditLog.map((entry) => ({ ...entry }));
  }

  return {
    evaluate,
    getPolicy,
    updatePolicy,
    grantSessionAllow,
    recordAudit,
    getAuditLog,
  };
}

module.exports = {
  createAgentPolicy,
  HARD_DENY_CATEGORIES,
  DEFAULT_RULES,
  VALID_DECISIONS,
};
