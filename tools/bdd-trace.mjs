// BDD traceability: parse the Gherkin feature files under specs/bdd and check that every
// implemented scenario is linked to an automated test that really ran.
//
// Linking convention
// ------------------
//   @implemented | @planned        on the Feature line: says whether the behaviour exists.
//   @sdd:R9,S18                     on a Scenario: the SDD requirement / scenario ids it comes from.
//   @test:<node id>                 on a Scenario: the automated test that proves it. A pytest id
//                                   matches all of its parametrised variants.
//
// Nothing here starts a process. `tools/bdd.mjs` runs the test suites, collects their ids and
// hands them to `traceFeatures`, so the rules stay pure and unit-testable.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { toPosix, relPosix } from "./coverage-core.mjs";

const STEP_KEYWORDS = new Set(["Given", "When", "Then", "And", "But", "*", "Examples"]);

// Plain tags carry no whitespace. A `@test:` reference names a test, and node:test names are
// sentences, so that one value runs to the end of the line — stopping only where another tag
// begins (whitespace, "@", then a non-space). A name may itself contain "@" without being cut.
const splitTags = (line) => {
  const at = line.indexOf("@test:");
  if (at < 0) return line.match(/@[^\s]+/g) ?? [];
  const before = line.slice(0, at).match(/@[^\s]+/g) ?? [];
  const rest = line.slice(at + "@test:".length);
  const nextTag = /\s+@(?!@|\s)/.exec(rest);
  const reference = (nextTag ? rest.slice(0, nextTag.index) : rest).trim();
  const after = nextTag ? splitTags(rest.slice(nextTag.index)) : [];
  return reference ? [...before, "@test:" + reference, ...after] : [...before, ...after];
};

function tableRows(lines) {
  return lines.map((row) => row.trim().slice(1, -1).split("|").map((cell) => cell.trim()));
}

/** Parse one `.feature` document. Throws on a line that is not valid in our Gherkin subset. */
export function parseFeature(name, text) {
  const file = toPosix(name);
  const doc = { file, tags: [], name: "", description: [], background: { steps: [] }, scenarios: [] };
  const lines = text.split(/\r?\n/);
  let pendingTags = [];
  let current = null; // the scenario being read, or null while in the feature header
  let examplesOf = null; // the outline whose Examples table is being read
  let header = null;

  const addStep = (keyword, text) => {
    const step = { keyword, text };
    if (current) current.steps.push(step);
    else doc.background.steps.push(step);
  };

  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;

    if (line.startsWith("@")) {
      pendingTags.push(...splitTags(line));
      return;
    }
    if (line.startsWith("Feature:")) {
      doc.name = line.slice("Feature:".length).trim();
      doc.tags = pendingTags;
      pendingTags = [];
      header = "feature";
      current = null;
      return;
    }
    if (line.startsWith("Background:")) {
      header = null;
      current = null;
      examplesOf = null;
      return;
    }
    const scenario = /^(Scenario|Scenario Outline):\s*(.*)$/.exec(line);
    if (scenario) {
      header = null;
      examplesOf = null;
      current = {
        kind: scenario[1] === "Scenario Outline" ? "outline" : "scenario",
        name: scenario[2],
        line: lineNo,
        tags: pendingTags.filter((t) => !t.startsWith("@test:")),
        tests: pendingTags.filter((t) => t.startsWith("@test:")).map((t) => t.slice("@test:".length)),
        steps: [],
        examples: [],
      };
      pendingTags = [];
      doc.scenarios.push(current);
      return;
    }
    if (line.startsWith("Examples:")) {
      // Whether this is legal (only an outline may have one) is a rule for `checkDocs`; parsing
      // goes on so that every problem is reported in one pass instead of only the first.
      header = "examples";
      examplesOf = current;
      return;
    }
    if (line.startsWith("|")) {
      if (header !== "examples") throw new Error(`${file}:${lineNo}: a table row outside an Examples block`);
      if (!examplesOf.header) {
        examplesOf.header = tableRows([line])[0];
      } else {
        const cells = tableRows([line])[0];
        examplesOf.examples.push(Object.fromEntries(examplesOf.header.map((h, i) => [h, cells[i] ?? ""])));
      }
      return;
    }
    const step = /^(Given|When|Then|And|But|\*)\s+(.*)$/.exec(line);
    if (step && header !== "examples") {
      addStep(step[1], step[2]);
      return;
    }
    if (header === "feature") {
      doc.description.push(line);
      return;
    }
    throw new Error(`${file}:${lineNo}: unrecognised line: ${line.slice(0, 60)}`);
  });
  return doc;
}

const isPytestId = (id) => /^[^\s]+\.py::/.test(id);

/** Does a collected test id satisfy a `@test` reference? A pytest function covers its variants. */
export function matchesTest(reference, collected) {
  if (collected.has(reference)) return true;
  if (isPytestId(reference)) {
    const prefix = reference + "[";
    for (const id of collected) if (id.startsWith(prefix)) return true;
  }
  return false;
}

/**
 * Apply the traceability rules to parsed documents.
 * `collected` is a Set of test ids that actually ran.
 */
export function checkDocs(docs, collectedIds) {
  // Accept a Set (what `collectNodeIds` returns) or a plain object keyed by id.
  const collected = collectedIds instanceof Set ? collectedIds : new Set(Object.keys(collectedIds ?? {}));
  const errors = [];
  let implemented = 0;
  let planned = 0;
  let linked = 0;
  const sdd = new Map();

  for (const doc of docs) {
    const status = doc.tags.includes("@implemented") ? "implemented" : doc.tags.includes("@planned") ? "planned" : null;
    if (!status) errors.push(`${doc.file}:1: feature "${doc.name}" has no @implemented or @planned tag`);
    for (const scenario of doc.scenarios) {
      const where = `${doc.file}:${scenario.line}`;
      if (status === "implemented") {
        implemented += 1;
        if (scenario.tests.length && scenario.tests.every((reference) => matchesTest(reference, collected))) linked += 1;
        if (!scenario.tests.length) errors.push(`${where}: scenario "${scenario.name}" has no @test tag`);
        if (!scenario.tags.some((t) => t.startsWith("@sdd:"))) errors.push(`${where}: scenario "${scenario.name}" has no @sdd tag`);
        for (const reference of scenario.tests) {
          if (!matchesTest(reference, collected)) errors.push(`${where}: scenario "${scenario.name}" links an unknown test ${reference}`);
        }
      } else if (status === "planned") {
        planned += 1;
        if (scenario.tests.length) errors.push(`${where}: planned scenario "${scenario.name}" links a test; move the feature to @implemented`);
      }
      if (scenario.kind === "outline" && !scenario.examples.length) {
        errors.push(`${where}: scenario "${scenario.name}" is an outline without Examples`);
      }
      if (scenario.kind === "scenario" && scenario.examples.length) {
        errors.push(`${where}: scenario "${scenario.name}" is a plain Scenario with an Examples table`);
      }
      if (!scenario.steps.length) errors.push(`${where}: scenario "${scenario.name}" has no steps`);
      for (const tag of scenario.tags) {
        if (!tag.startsWith("@sdd:")) continue;
        for (const id of tag.slice("@sdd:".length).split(",").map((s) => s.trim()).filter(Boolean)) {
          if (!sdd.has(id)) sdd.set(id, []);
          sdd.get(id).push(`${doc.file}:${scenario.line}`);
        }
      }
    }
  }
  return { errors, implemented, planned, linked, sdd };
}

/** Read every `.feature` under `specsDir` (recursively) and apply the rules. */
export function traceFeatures(rootDir, collected, specsDir = join(rootDir, "specs", "bdd")) {
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries.sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".feature")) files.push(full);
    }
  };
  walk(specsDir);
  const docs = files.map((full) => parseFeature(relative(rootDir, full), readFileSync(full, "utf8")));
  const result = checkDocs(docs, collected);
  return { ...result, files: files.map((f) => toPosix(relative(rootDir, f))) };
}

traceFeatures.fromDocs = (docs, collected) => ({ ...checkDocs(docs, collected), files: docs.map((d) => d.file) });

/**
 * Gather the test ids a run reported, from the three runners' outputs.
 *  - pytest `-q` lines: `path::test[param] PASSED`
 *  - vitest `--reporter=json`: testResults[].assertionResults[].fullName
 *  - node:test TAP: `ok N - name`
 */
export function collectNodeIds({ pytest = "", vitest = "", node = "", rootDir = "" } = {}) {
  const ids = new Set();
  for (const line of pytest.split(/\r?\n/)) {
    // `pytest -rA` prints `PASSED path::test[param]`: the status comes first.
    const id = /^PASSED\s+([\w./\\\[\]-]+\.py::[^\s]+)/.exec(line.trim());
    if (id) ids.add(id[1].split("\\").join("/"));
  }
  if (vitest.trim()) {
    try {
      const report = JSON.parse(vitest);
      for (const file of report.testResults ?? []) {
        const name = relPosix(rootDir, file.name ?? "");
        for (const assertion of file.assertionResults ?? []) {
          if (assertion.status === "passed") ids.add(`${name}::${assertion.fullName}`);
        }
      }
    } catch {
      // not JSON: no vitest ids
    }
  }
  // node:test TAP names a test but never the file it came from, so one run per file is handed in
  // and the file becomes the prefix — otherwise two files with a same-named test are ambiguous.
  for (const { file = "", tap = "" } of Array.isArray(node) ? node : []) {
    const prefix = relPosix(rootDir, file) + "::";
    for (const line of tap.split(/\r?\n/)) {
      const id = /^ok\s+\d+\s+-\s+(.*)$/.exec(line);
      if (id && !/\s+#\s+(?:SKIP|TODO)\b/i.test(id[1])) ids.add(prefix + id[1].trim());
    }
  }
  return ids;
}
