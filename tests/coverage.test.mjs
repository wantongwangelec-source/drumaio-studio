import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  codeMask,
  fileUrlToPath,
  innermostCounts,
  lineOf,
  lineStarts,
  mergeCoverageFiles,
  summarizeScript,
} from "../tools/coverage-v8.mjs";
import {
  TARGET,
  formatReport,
  parsePythonSummary,
  parseWebSummary,
  pct,
  relPosix,
  splitGlue,
  verdict,
  weakestFiles,
} from "../tools/coverage-core.mjs";

const range = (source, text, count, length = text.length) => ({ startOffset: source.indexOf(text), endOffset: source.indexOf(text) + length, count });

// ------------------------------------------------------------------ V8 ----

test("an untested one-line function is uncovered even though its line holds executed code", () => {
  // `42` belongs to the enclosing script range (count 1 once the module loads);
  // only `() => ` sits in the function's own range. Line-level "any char ran"
  // would wrongly call line 1 covered.
  const source = "const one = () => 42;\nconst two = () => 2;\nmodule.exports = { one, two };\n";
  const result = summarizeScript(
    {
      functions: [
        { functionName: "", ranges: [range(source, source, 1)] },
        { functionName: "one", ranges: [range(source, "() => 42;", 0)] },
        { functionName: "two", ranges: [range(source, "() => 2;", 1)] },
      ],
    },
    source,
  );
  assert.deepEqual(result, { covered: 2, total: 3, uncovered: [1] });
});

test("blank and comment-only lines are not part of the denominator", () => {
  const source = "// leading\n\n/* block\n   comment */\nconst a = 1; // trailing\n   * looks like a comment\n";
  const result = summarizeScript({ functions: [{ functionName: "", ranges: [range(source, source, 1)] }] }, source);
  assert.equal(result.total, 2, "only the two code lines count");
  assert.equal(result.covered, 2);
});

test("a block V8 never executed is reported uncovered", () => {
  const source = "const a = 1;\nif (false) {\n  dead();\n}\n";
  const result = summarizeScript(
    { functions: [{ functionName: "", ranges: [range(source, source, 1), range(source, "if (false) {\n  dead();\n}", 0)] }] },
    source,
  );
  assert.deepEqual(result.uncovered, [2, 3, 4]);
});

test("string and template contents are not mistaken for comments", () => {
  const source = 'const u = "http://x/*y*/";\nconst t = `a // b\n c /* d */`;\n';
  const mask = codeMask(source);
  const literal = source.slice(source.indexOf('"http'), source.lastIndexOf('`;') + 1);
  const marked = [...literal].filter((_, i) => mask[source.indexOf('"http') + i]);
  assert.ok(!marked.some((ch) => ch === "/"), "no comment marker inside a literal counts as code");
  // Three lines are executable: the template literal spans lines 2-3 and its
  // closing backtick and semicolon on line 3 are code.
  const result = summarizeScript({ functions: [{ functionName: "", ranges: [range(source, source, 1)] }] }, source);
  assert.equal(result.total, 3);
  assert.equal(result.covered, 3);
});

test("a comment-looking line without any real code is skipped", () => {
  // A `*` continuation line only occurs inside a block comment; the scanner is
  // in its block state there and emits no code for it.
  const source = "const a = 1;\n/*\n * first\n * second\n */\nconst b = 2;\n";
  const result = summarizeScript({ functions: [{ functionName: "", ranges: [range(source, source, 1)] }] }, source);
  assert.deepEqual({ covered: result.covered, total: result.total }, { covered: 2, total: 2 });
});

test("a multi-line untested function marks exactly its own lines", () => {
  const source = "function used() {\n  return 1;\n}\nfunction unused() {\n  return 2;\n}\nused();\n";
  const result = summarizeScript(
    {
      functions: [
        { functionName: "", ranges: [range(source, source, 1)] },
        { functionName: "used", ranges: [range(source, "function used() {\n  return 1;\n}", 1)] },
        { functionName: "unused", ranges: [range(source, "function unused() {\n  return 2;\n}", 0)] },
      ],
    },
    source,
  );
  assert.deepEqual(result.uncovered, [4, 5, 6]);
  assert.deepEqual({ covered: result.covered, total: result.total }, { covered: 4, total: 7 });
});

test("offsets that do not match the file on disk are refused, not guessed", () => {
  const source = "const a = 1;\n";
  assert.throws(
    () => summarizeScript({ functions: [{ functionName: "", ranges: [{ startOffset: 0, endOffset: source.length + 5, count: 1 }] }] }, source),
    /exceeds source length/,
  );
});

test("lineStarts and lineOf map offsets to 1-based lines", () => {
  const source = "ab\ncde\nf";
  const starts = lineStarts(source);
  assert.deepEqual([...starts], [0, 3, 7]);
  assert.equal(lineOf(starts, 0), 1);
  assert.equal(lineOf(starts, 2), 1);
  assert.equal(lineOf(starts, 3), 2);
  assert.equal(lineOf(starts, 7), 3);
});

test("innermostCounts prefers the smallest enclosing range at every offset", () => {
  const source = "0123456789";
  const counts = innermostCounts(
    [
      { startOffset: 0, endOffset: 10, count: 1 },
      { startOffset: 2, endOffset: 6, count: 0 },
      { startOffset: 3, endOffset: 4, count: 7 },
    ],
    source.length,
  );
  assert.deepEqual([...counts], [1, 1, 0, 7, 0, 0, 1, 1, 1, 1, -1]);
  const outside = innermostCounts([], 2);
  assert.deepEqual([...outside], [-1, -1, -1]);
});

test("mergeCoverageFiles takes the max count per range across processes and keeps function names", () => {
  const dir = mkdtempSync(join(tmpdir(), "drumaio-cov-"));
  try {
    const target = join(dir, "m.cjs");
    writeFileSync(target, "const f = () => 1;\n");
    const url = pathToFileURL(target).href;
    const write = (name, count) =>
      writeFileSync(
        join(dir, name),
        JSON.stringify({ result: [{ url, functions: [{ functionName: "f", ranges: [{ startOffset: 8, endOffset: 15, count }] }] }] }),
      );
    write("coverage-a.json", 0);
    write("coverage-b.json", 1);
    write("coverage-node.json", JSON.stringify({ result: [{ url: "node:internal/x", functions: [] }] }));
    const merged = mergeCoverageFiles(
      ["coverage-a.json", "coverage-b.json", "coverage-node.json"].map((n) => join(dir, n)),
      (u) => (u === url ? readFileSync(target, "utf8") : null),
    );
    assert.deepEqual(Object.keys(merged), [url]);
    assert.equal(merged[url].covered, 1, "executed in one process is covered");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fileUrlToPath decodes a file URL into a native path", () => {
  if (process.platform === "win32") {
    assert.equal(fileUrlToPath("file:///C:/a%20b/c.cjs"), "C:\\a b\\c.cjs");
  } else {
    assert.equal(fileUrlToPath("file:///a%20b/c.cjs"), "/a b/c.cjs");
  }
});

test("coverage-v8 and coverage-core are themselves loaded by these tests", () => {
  // Guards against a future edit that makes either module un-loadable in a way
  // `node --check` would not catch (e.g. a circular import).
  assert.ok(typeof summarizeScript === "function" && typeof verdict === "function");
});

// ----------------------------------------------------------------- core ----

test("relPosix strips the root and normalises separators", () => {
  assert.equal(relPosix("C:\\repo", "C:\\repo\\web\\src\\a.ts"), "web/src/a.ts");
  assert.equal(relPosix("/repo", "/repo/scripts/x.py"), "scripts/x.py");
  assert.equal(relPosix("C:\\repo", "already/relative.ts"), "already/relative.ts");
});

test("report parsers read covered/total from each tool's own JSON shape", () => {
  const web = parseWebSummary({ "C:\\repo\\web\\a.ts": { lines: { covered: 8, total: 10 } }, total: { lines: { covered: 8, total: 10 } } }, "C:\\repo");
  assert.deepEqual(web, { "web/a.ts": { covered: 8, total: 10 } });
  const py = parsePythonSummary({ files: { "C:/repo/scripts/x.py": { summary: { num_statements: 20, missing_lines: 5 } } } }, "C:/repo");
  assert.deepEqual(py, { "scripts/x.py": { covered: 15, total: 20 } });
  assert.deepEqual(parsePythonSummary({}), {});
});

test("splitGlue moves only exactly-listed files out of the measured bucket", () => {
  const files = { "scripts/core.py": { covered: 85, total: 100 }, "scripts/tool.py": { covered: 0, total: 40 }, "scripts/tool.py.bak": { covered: 1, total: 1 } };
  const split = splitGlue(files, { "scripts/tool.py": "needs ffmpeg" });
  assert.deepEqual(split.measuredTotals, { covered: 86, total: 101 });
  assert.deepEqual(split.glueTotals, { covered: 0, total: 40 });
  assert.deepEqual(split.glueRows, [{ name: "scripts/tool.py", covered: 0, total: 40, pct: 0, reason: "needs ffmpeg" }]);
  assert.ok(!("scripts/tool.py.bak" in split.osGlue), "a similarly named file is not swallowed");
});

test("verdict passes at exactly the target and counts how much is missing", () => {
  assert.equal(TARGET, 85);
  assert.equal(verdict("web", { covered: 85, total: 100 }).pass, true);
  assert.equal(verdict("web", { covered: 8499, total: 10000 }).pass, false);
  assert.equal(verdict("web", { covered: 0, total: 0 }).pass, true, "an empty bucket cannot fail");
  const v = verdict("python", { covered: 840, total: 1000 });
  assert.equal(v.missing, 10);
  assert.equal(v.pct, 84);
});

test("verdict never passes when the test command itself failed", () => {
  const v = verdict("desktop", { covered: 100, total: 100 }, { exit: 1 });
  assert.equal(v.testsFailed, true);
  assert.equal(v.pass, false, "a report from a crashed run is not evidence");
});

test("weakestFiles lists files under the target, worst first, bounded", () => {
  const files = {
    "a.ts": { covered: 50, total: 100 },
    "b.ts": { covered: 90, total: 100 },
    "c.ts": { covered: 0, total: 2 },
    "d.ts": { covered: 100, total: 100 },
  };
  // b.ts (90%) is above the 85% target and must not be listed.
  assert.deepEqual(
    weakestFiles(files, 85).map((f) => f.name),
    ["c.ts", "a.ts"],
  );
  assert.deepEqual(weakestFiles({ "d.ts": { covered: 100, total: 100 } }, 85), []);
  assert.deepEqual(weakestFiles(files, 95, 1).map((f) => f.name), ["c.ts"], "limit bounds the list");
});

test("pct treats an empty total as 100 so an empty bucket is not a division error", () => {
  assert.equal(pct(0, 0), 100);
  assert.equal(pct(1, 4), 25);
});

test("formatReport names failing buckets, lists glue with its reason and the weakest files", () => {
  const text = formatReport(
    [verdict("python", { covered: 840, total: 1000 }), verdict("web", { covered: 900, total: 1000 })],
    [{ name: "scripts/tool.py", covered: 0, total: 40, pct: 0, reason: "needs ffmpeg" }],
    { python: weakestFiles({ "scripts/x.py": { covered: 10, total: 100 } }) },
  );
  assert.match(text, /python\s+840\s+1000\s+84\.00%  FAIL \(10 more needed\)/);
  assert.match(text, /web\s+900\s+1000\s+90\.00%  ok/);
  assert.match(text, /needs Electron, the OS or an external binary/);
  assert.match(text, /scripts\/tool\.py/);
  assert.match(text, /needs ffmpeg/);
  assert.match(text, /10\.0%\s+10\/100\s+scripts\/x\.py/);
});

test("formatReport flags a bucket whose tests failed even at full coverage", () => {
  const text = formatReport([verdict("desktop", { covered: 10, total: 10 }, { exit: 1 })], []);
  assert.match(text, /TESTS FAILED/);
});

test("formatReport in report-only mode says 'below target' instead of FAIL", () => {
  const text = formatReport([verdict("web", { covered: 700, total: 1000 })], [], {}, { enforce: false });
  assert.match(text, /report only/);
  assert.match(text, /below target \(150 more needed\)/);
  assert.doesNotMatch(text, /FAIL/);
  // A crashed test run is never softened.
  const crashed = formatReport([verdict("web", { covered: 1000, total: 1000 }, { exit: 1 })], [], {}, { enforce: false });
  assert.match(crashed, /TESTS FAILED/);
});
