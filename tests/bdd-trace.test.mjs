import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFeature, traceFeatures, collectNodeIds } from "../tools/bdd-trace.mjs";
import { relPosix } from "../tools/coverage-core.mjs";

// ------------------------------------------------------------- parsing ----

test("tags on the line above a scenario belong to that scenario, not the previous one", () => {
  const doc = parseFeature("a.feature", `Feature: A
  Scenario: first
    Given x
    @sdd:S2 @test:tests/b.test.mjs::second
  Scenario: second
    Given y
`);
  assert.equal(doc.scenarios.length, 2);
  assert.deepEqual(doc.scenarios[0].tests, []);
  assert.deepEqual(doc.scenarios[1].tags, ["@sdd:S2"]);
  assert.deepEqual(doc.scenarios[1].tests, ["tests/b.test.mjs::second"]);
});

test("feature-level tags and the description are kept apart from scenario tags", () => {
  const doc = parseFeature("a.feature", `@implemented @sdd:R1
Feature: A
  Free text the parser must accept
  even over several lines.

  Background:
    Given a stored score

  @sdd:S1
  Scenario: only one
    When x
    Then y
`);
  assert.deepEqual(doc.tags, ["@implemented", "@sdd:R1"]);
  assert.match(doc.description.join("\n"), /Free text/);
  assert.equal(doc.scenarios.length, 1);
  assert.equal(doc.background.steps.length, 1);
});

test("an outline records its example rows and a plain scenario records none", () => {
  const doc = parseFeature("a.feature", `Feature: A
  @test:t
  Scenario Outline: by meter
    Given <beats> over <denominator>
    Examples:
      | beats | denominator |
      | 6     | 8           |
      | 7     | 8           |
  @test:t
  Scenario: plain
    Given x
`);
  const [outline, plain] = doc.scenarios;
  assert.equal(outline.kind, "outline");
  assert.deepEqual(outline.examples, [
    { beats: "6", denominator: "8" },
    { beats: "7", denominator: "8" },
  ]);
  assert.equal(plain.kind, "scenario");
  assert.deepEqual(plain.examples, []);
});

test("steps are kept with their keyword so a scenario without Then is visible", () => {
  const doc = parseFeature("a.feature", `Feature: A
  @test:t
  Scenario: s
    Given x
    When y
    And z
`);
  assert.deepEqual(doc.scenarios[0].steps.map((s) => s.keyword), ["Given", "When", "And"]);
});

test("comments and blank lines are ignored", () => {
  const doc = parseFeature("a.feature", `Feature: A
  # a section heading
  @test:t
  Scenario: s
    Given x

    # another comment
    Then y
`);
  assert.equal(doc.scenarios[0].steps.length, 2);
});

test("an unrecognised line is reported with its line number instead of being skipped", () => {
  assert.throws(() => parseFeature("a.feature", "Feature: A\n  Scenario: s\n    Given x\n  nonsense line\n"), /a\.feature:4/);
});

test("a scenario whose text mentions a step keyword mid-sentence does not split", () => {
  const doc = parseFeature("a.feature", `Feature: A
  @test:t
  Scenario: Then and there
    Given a sign that reads "Then exit"
`);
  assert.equal(doc.scenarios[0].name, "Then and there");
  assert.equal(doc.scenarios[0].steps.length, 1);
});

test("relPosix strips a root given with backslashes from a path given with forward slashes", () => {
  // vitest reports `C:/repo/web/a.test.ts` while process.cwd() is `C:\repo` on Windows.
  assert.equal(relPosix("C:\\repo", "C:/repo/web/src/a.test.ts"), "web/src/a.test.ts");
  assert.equal(relPosix("C:/repo", "C:\\repo\\web\\src\\a.test.ts"), "web/src/a.test.ts");
});

// --------------------------------------------------------------- rules ----

test("an implemented scenario must link a test; a planned one must not", () => {
  const root = mkdtempSync(join(tmpdir(), "bdd-"));
  try {
    mkdirSync(join(root, "specs", "bdd"), { recursive: true });
    writeFileSync(join(root, "specs", "bdd", "a.feature"), `@implemented
Feature: A
  @sdd:S1 @test:tests/a.test.mjs::works
  Scenario: linked
    Given x
  Scenario: orphan
    Given y
`);
    writeFileSync(join(root, "specs", "bdd", "b.feature"), `@planned
Feature: B
  Scenario: someday
    Given z
`);
    const report = traceFeatures(root, { "tests/a.test.mjs::works": 1 });
    // The orphan carries no tags at all, so it is reported for each missing thing; the one this
    // test is about is the missing link.
    const unlinked = report.errors.filter((e) => /orphan/.test(e) && /no @test/.test(e));
    assert.equal(unlinked.length, 1, report.errors.join("\n"));
    assert.match(unlinked[0], /a\.feature:\d+/);
    assert.equal(report.linked, 1);
    assert.equal(report.implemented, 2);
    assert.equal(report.planned, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a planned scenario that links a test is flagged, because it is not planned any more", () => {
  const root = mkdtempSync(join(tmpdir(), "bdd-"));
  try {
    mkdirSync(join(root, "specs", "bdd"), { recursive: true });
    writeFileSync(join(root, "specs", "bdd", "p.feature"), `@planned
Feature: P
  @test:tests/p.test.mjs::already
  Scenario: someday
    Given z
`);
    const report = traceFeatures(root, { "tests/p.test.mjs::already": 1 });
    assert.equal(report.errors.length, 1);
    assert.match(report.errors[0], /planned scenario "someday" links a test/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a linked test id must exist in the collected test run", () => {
  const root = mkdtempSync(join(tmpdir(), "bdd-"));
  try {
    mkdirSync(join(root, "specs", "bdd"), { recursive: true });
    writeFileSync(join(root, "specs", "bdd", "a.feature"), `@implemented
Feature: A
  @sdd:S1 @test:tests/a.test.mjs::works
  @test:tests/a.test.mjs::missing
  Scenario: half linked
    Given x
`);
    const report = traceFeatures(root, { "tests/a.test.mjs::works": 1 });
    assert.equal(report.errors.length, 1);
    assert.match(report.errors[0], /unknown test/);
    assert.match(report.errors[0], /missing/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a parametrised pytest id matches its unparametrised @test tag", () => {
  const root = mkdtempSync(join(tmpdir(), "bdd-"));
  try {
    mkdirSync(join(root, "specs", "bdd"), { recursive: true });
    writeFileSync(join(root, "specs", "bdd", "a.feature"), `@implemented
Feature: A
  @sdd:S1 @test:scripts/test_a.py::test_by_meter
  Scenario: by meter
    Given x
`);
    const report = traceFeatures(root, { "scripts/test_a.py::test_by_meter[6-8]": 1, "scripts/test_a.py::test_by_meter[7-8]": 1 });
    assert.deepEqual(report.errors, []);
    assert.equal(report.linked, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a feature without @implemented or @planned is an error: its status must be stated", () => {
  const root = mkdtempSync(join(tmpdir(), "bdd-"));
  try {
    mkdirSync(join(root, "specs", "bdd"), { recursive: true });
    writeFileSync(join(root, "specs", "bdd", "a.feature"), `Feature: A
  @sdd:S1 @test:t
  Scenario: s
    Given x
`);
    const report = traceFeatures(root, { t: 1 });
    assert.equal(report.errors.length, 1);
    assert.match(report.errors[0], /@implemented or @planned/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("every implemented scenario carries an @sdd tag so it traces back to the SDD", () => {
  const root = mkdtempSync(join(tmpdir(), "bdd-"));
  try {
    mkdirSync(join(root, "specs", "bdd"), { recursive: true });
    writeFileSync(join(root, "specs", "bdd", "a.feature"), `@implemented
Feature: A
  @test:t
  Scenario: untraceable
    Given x
`);
    const report = traceFeatures(root, { t: 1 });
    assert.equal(report.errors.length, 1);
    assert.match(report.errors[0], /no @sdd tag/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a @test reference keeps the whole node:test name, spaces and all, and leaves other tags alone", () => {
  // node:test names are sentences. The reference runs to the end of the line; the plain tags
  // in front of it are still split on whitespace.
  const doc = parseFeature("a.feature", `@implemented
Feature: A
  @sdd:R4.S1 @test:tests/update-launcher-mac.test.mjs::a helper that dies before readiness fails loudly with its exit code
  Scenario: dies
    Given x
  @test:tests/b.test.mjs::plain   @sdd:S9
  Scenario: tags after the reference
    Given y
`);
  assert.deepEqual(doc.scenarios[0].tags, ["@sdd:R4.S1"]);
  assert.deepEqual(doc.scenarios[0].tests, [
    "tests/update-launcher-mac.test.mjs::a helper that dies before readiness fails loudly with its exit code",
  ]);
  // The reference never swallows a later tag: it stops at "  @" that begins another one.
  assert.deepEqual(doc.scenarios[1].tests, ["tests/b.test.mjs::plain"]);
  assert.deepEqual(doc.scenarios[1].tags, ["@sdd:S9"]);
});

test("a test id with spaces is matched against the ids that actually ran", () => {
  const root = mkdtempSync(join(tmpdir(), "bdd-"));
  try {
    mkdirSync(join(root, "specs", "bdd"), { recursive: true });
    writeFileSync(join(root, "specs", "bdd", "a.feature"), `@implemented
Feature: A
  @sdd:R1 @test:tests/x.test.mjs::detects the target, even with commas
  Scenario: detects
    Given x
`);
    const id = "tests/x.test.mjs::detects the target, even with commas";
    const report = traceFeatures(root, { [id]: 1 });
    assert.deepEqual(report.errors, []);
    assert.equal(report.linked, 1);
    assert.match(traceFeatures(root, {}).errors[0] ?? "", /unknown test/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an outline must have an Examples table and a plain scenario must not", () => {
  const feature = parseFeature("a.feature", `@implemented
Feature: A
  @sdd:S1 @test:t
  Scenario Outline: no rows
    Given x
  @sdd:S2 @test:t
  Scenario: with rows
    Given y
    Examples:
      | a |
      | 1 |
`);
  const report = traceFeatures.fromDocs([feature], { t: 1 });
  assert.equal(report.errors.length, 2);
  assert.match(report.errors[0], /a\.feature:4/);
  assert.match(report.errors[0], /outline without Examples/);
  assert.match(report.errors[1], /a\.feature:7/);
  assert.match(report.errors[1], /plain Scenario with an Examples table/);
});

// ------------------------------------------------------- node id parsing ----

test("collectNodeIds understands pytest -rA, vitest json and node:test TAP output", () => {
  // Real shapes: pytest -rA puts the status FIRST; vitest json carries absolute file names that
  // may use the other slash direction than rootDir; node:test TAP is `ok N - name` and, however
  // many files it is given, prints no file names at all — so each file's TAP is handed in with
  // its own path and the id is built as `<file>::<name>`, the same shape vitest and pytest use.
  const pytest = `PASSED scripts/test_a.py::test_one
PASSED scripts/test_a.py::test_two[3-4]
FAILED scripts/test_b.py::TestX::test_three
SKIPPED scripts/test_c.py::test_four
`;
  const vitest = JSON.stringify({ testResults: [{ assertionResults: [{ fullName: "suite works", status: "passed" }], name: "C:/repo/web/src/a.test.ts" }] });
  const node = [
    { file: "C:\\repo\\tests\\a.test.mjs", tap: `TAP version 13
# Subtest: a group > nested name
ok 1 - a group > nested name
    ---
    duration_ms: 1.46
    type: 'test'
    ...
not ok 2 - a failing one # SKIP
# tests 2
# pass 1
` },
    // A test name may repeat across files; the file is what keeps the two ids apart.
    { file: "C:\\repo\\tests\\b.test.mjs", tap: `TAP version 13
ok 1 - a group > nested name
` },
  ];
  const ids = collectNodeIds({ pytest, vitest, node, rootDir: "C:\\repo" });
  assert.ok(ids.has("scripts/test_a.py::test_one"));
  assert.ok(ids.has("scripts/test_a.py::test_two[3-4]"));
  assert.ok(!ids.has("scripts/test_b.py::TestX::test_three"));
  assert.ok(!ids.has("scripts/test_c.py::test_four"));
  assert.ok(ids.has("web/src/a.test.ts::suite works"));
  assert.ok(ids.has("tests/a.test.mjs::a group > nested name"));
  assert.ok(!ids.has("tests/a.test.mjs::a failing one"));
  assert.ok(ids.has("tests/b.test.mjs::a group > nested name"));
  assert.equal(ids.has("a group > nested name"), false, "a bare name cannot be told apart between files");
});

test("BDD evidence excludes skipped and todo test cases", () => {
  const vitest = JSON.stringify({ testResults: [{
    name: "/repo/web/a.test.ts",
    assertionResults: [
      { fullName: "pass", status: "passed" },
      { fullName: "skip", status: "pending" },
      { fullName: "todo", status: "todo" },
    ],
  }] });
  const node = [{ file: "/repo/tests/a.test.mjs", tap: [
    "ok 1 - pass",
    "ok 2 - skip # SKIP Linux only",
    "not ok 3 - todo # TODO yet to implement",
  ].join("\n") }];
  const ids = collectNodeIds({ vitest, node, rootDir: "/repo" });
  assert.deepEqual([...ids], ["web/a.test.ts::pass", "tests/a.test.mjs::pass"]);
});
