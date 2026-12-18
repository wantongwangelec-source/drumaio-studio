// Pure helpers for the coverage gate: report parsing, bucket splitting and the
// pass/fail rule. No processes are started here; tools/coverage.mjs drives the
// test runners and hands the reports to these functions.
export const TARGET = 85;

export const toPosix = (p) => String(p).split("\\").join("/");

/** Relative, forward-slashed path of `file` inside `rootDir`. Either side may use either slash. */
export function relPosix(rootDir, file) {
  const root = toPosix(rootDir);
  const target = toPosix(file);
  return target.startsWith(root) ? target.slice(root.length).replace(/^[/\\]+/, "") : target;
}

export const pct = (covered, total) => (total ? (100 * covered) / total : 100);

const sum = (files) =>
  Object.values(files).reduce((acc, v) => ({ covered: acc.covered + v.covered, total: acc.total + v.total }), { covered: 0, total: 0 });

/**
 * Split per-file counts into the measured bucket and the OS-glue bucket.
 * `glue` maps a repo-relative posix path to a human reason. Matching is exact on
 * the repo-relative path so a pattern can never quietly swallow a new file.
 */
export function splitGlue(files, glue = {}) {
  const measured = {};
  const osGlue = {};
  for (const [name, value] of Object.entries(files)) {
    const key = toPosix(name);
    if (Object.prototype.hasOwnProperty.call(glue, key)) osGlue[key] = { ...value, reason: glue[key] };
    else measured[key] = value;
  }
  const glueRows = Object.entries(osGlue).map(([name, v]) => ({ name, covered: v.covered, total: v.total, pct: pct(v.covered, v.total), reason: v.reason }));
  return { measured, osGlue, glueRows, measuredTotals: sum(measured), glueTotals: sum(osGlue) };
}

/** vitest json-summary: { "<abs path>": { lines: { covered, total }, ... }, total: {...} } */
export function parseWebSummary(json, rootDir = "") {
  const files = {};
  for (const [name, metrics] of Object.entries(json)) {
    if (name === "total") continue;
    files[relPosix(rootDir, name)] = { covered: metrics.lines.covered, total: metrics.lines.total };
  }
  return files;
}

/** coverage.py JSON: { files: { "<path>": { summary: { num_statements, missing_lines } } } } */
export function parsePythonSummary(json, rootDir = "") {
  const files = {};
  for (const [name, data] of Object.entries(json.files ?? {})) {
    const s = data.summary;
    files[relPosix(rootDir, name)] = { covered: s.num_statements - s.missing_lines, total: s.num_statements };
  }
  return files;
}

/**
 * Apply a target to a measured bucket.
 * `exit` is the test command's exit status; failing tests always fail the gate
 * even when the numbers happen to be high, because a report from a crashed run
 * is not evidence.
 */
export function verdict(name, measuredTotals, { target = TARGET, exit = 0 } = {}) {
  const p = pct(measuredTotals.covered, measuredTotals.total);
  const missing = Math.max(0, Math.ceil((target / 100) * measuredTotals.total - measuredTotals.covered));
  return { name, ...measuredTotals, pct: p, missing, target, testsFailed: exit !== 0, pass: exit === 0 && p >= target };
}

/** One line per file whose coverage is below `target`, worst first. */
export function weakestFiles(files, target = TARGET, limit = 12) {
  return Object.entries(files)
    .map(([name, v]) => ({ name, ...v, pct: pct(v.covered, v.total) }))
    .filter((f) => f.pct < target)
    .sort((a, b) => (a.covered / a.total) - (b.covered / b.total) || b.total - a.total)
    .slice(0, limit);
}

const fixed = (n, w = 6) => n.toFixed(2).padStart(w);

/** The human report. Plain text so it reads the same in a terminal and in CI logs. */
export function formatReport(verdicts, glueRows, weakest = {}, { target = TARGET, enforce = true } = {}) {
  const out = [];
  out.push("");
  out.push(`Coverage (target ${target}% per measured bucket${enforce ? "" : ", report only"})`);
  out.push("bucket".padEnd(10) + "covered".padStart(12) + "total".padStart(10) + "pct".padStart(10) + "  result");
  for (const v of verdicts) {
    const status = v.testsFailed
      ? "TESTS FAILED"
      : v.pass
        ? "ok"
        : enforce
          ? `FAIL (${v.missing} more needed)`
          : `below target (${v.missing} more needed)`;
    out.push(v.name.padEnd(10) + String(v.covered).padStart(12) + String(v.total).padStart(10) + fixed(v.pct) + "%  " + status);
  }
  const glue = glueRows.filter((g) => g.total > 0);
  if (glue.length) {
    out.push("");
    out.push("Not counted against the target (needs Electron, the OS or an external binary):");
    for (const g of glue) {
      out.push(`  ${g.pct.toFixed(2).padStart(6)}%  ${String(g.covered).padStart(5)}/${String(g.total).padEnd(5)} ${g.name}`);
      out.push(`          ${g.reason}`);
    }
  }
  for (const [bucket, files] of Object.entries(weakest)) {
    if (!files.length) continue;
    out.push("");
    out.push(`${bucket}: files below ${target}% (worst first)`);
    for (const f of files) out.push(`  ${f.pct.toFixed(1).padStart(6)}%  ${String(f.covered).padStart(5)}/${String(f.total).padEnd(5)} ${f.name}`);
  }
  out.push("");
  return out.join("\n");
}
