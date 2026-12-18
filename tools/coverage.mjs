// Coverage gate: runs the three test suites with coverage on, derives every
// number from the raw reports and fails when a measured bucket is below target.
// The parsing and pass/fail rules live in tools/coverage-core.mjs and
// tools/coverage-v8.mjs and are unit-tested in tests/coverage.test.mjs.
//
//   web      web/src                      vitest + @vitest/coverage-v8   lines
//   python   scripts/ + sidecar/src/      pytest-cov / coverage.py       statements
//            drummer_adt
//   desktop  desktop/                     node --test + NODE_V8_COVERAGE lines
//
// Usage: node tools/coverage.mjs [web|python|desktop]... [--no-gate]
// Exit 1 when a test command fails or (without --no-gate) a measured bucket is
// below target.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { formatReport, parsePythonSummary, parseWebSummary, splitGlue, verdict, weakestFiles } from "./coverage-core.mjs";
import { mergeCoverageFiles, summarizeScript } from "./coverage-v8.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = Number(process.env.DRUMAIO_COVERAGE_TARGET || 85);

// Files that can only run against the OS or an external binary. Each is taken
// out of the denominator and printed with its reason, never dropped silently.
export const OS_GLUE = {
  python: {
    "scripts/omr_video.py": "developer CLI driving ffprobe/ffmpeg and a hard-coded Audiveris.exe path",
    "scripts/omr_crops_check.py": "developer CLI reading music/<song>/ crops relative to the working directory",
  },
  desktop: {
    // Nothing yet. main.cjs stays measured on purpose: almost all of it runs
    // under an electron stub. desktop/setup.js is the setup page's renderer
    // script; its logic lives in setup-view.mjs, which is measured.
  },
};

// Files under web/src that are not product logic.
const WEB_SKIP = new Set(["web/src/main.tsx"]); // 11-line React mount, nothing to assert on

function run(cmd, args, env = {}) {
  const result = spawnSync(cmd, args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd),
  });
  return { code: result.status ?? 1, output: (result.stdout ?? "") + (result.stderr ?? "") };
}

const pythonTests = ["tests", "scripts"];

export function desktopSourceFiles(rootDir = root) {
  return readdirSync(join(rootDir, "desktop"))
    .filter((n) => /\.(cjs|mjs|js)$/.test(n) && !/\.test\./.test(n))
    .sort()
    .map((n) => join("desktop", n));
}

/** Lines the gate counts for a file no test ever loaded: all of them, uncovered. */
export function unloadedFileCount(source) {
  const wholeFile = { startOffset: 0, endOffset: source.length, count: 0 };
  return summarizeScript({ functions: [{ functionName: "", ranges: [wholeFile] }] }, source).total;
}

/**
 * Merge NODE_V8_COVERAGE output over the desktop sources.
 * Exported so the merge rules can be tested against a fixture directory.
 */
export function desktopCoverage(covDir, rootDir = root) {
  const sources = new Map(
    desktopSourceFiles(rootDir).map((rel) => {
      const abs = join(rootDir, rel);
      return [pathToFileURL(abs).href.toLowerCase(), { rel: rel.split("\\").join("/"), abs }];
    }),
  );
  const reports = existsSync(covDir) ? readdirSync(covDir).filter((n) => n.endsWith(".json")).map((n) => join(covDir, n)) : [];
  const merged = mergeCoverageFiles(reports, (url) => {
    const hit = sources.get(url.toLowerCase());
    return hit ? readFileSync(hit.abs, "utf8") : null;
  });
  const files = {};
  for (const { rel, abs } of sources.values()) {
    const entry = Object.entries(merged).find(([url]) => sources.get(url.toLowerCase())?.rel === rel);
    // A file no test ever loads has no entry. It must still count as fully
    // uncovered, or adding an untested file would not lower the number.
    files[rel] = entry ? { covered: entry[1].covered, total: entry[1].total } : { covered: 0, total: unloadedFileCount(readFileSync(abs, "utf8")) };
  }
  return files;
}

async function main() {
  const args = process.argv.slice(2);
  const selected = args.filter((a) => !a.startsWith("--"));
  // `--no-gate` reports the numbers and always exits 0, for looking at progress
  // while writing tests. `npm run coverage` (the gate) is what CI runs.
  const noGate = args.includes("--no-gate");
  const want = (name) => selected.length === 0 || selected.includes(name);
  const outDir = join(root, ".coverage-probe");
  mkdirSync(outDir, { recursive: true });

  const verdicts = [];
  const glueRows = [];
  const weakest = {};
  const detail = {};
  let failed = false;

  // ---------------------------------------------------------------- web ----
  if (want("web")) {
    const reportDir = join(outDir, "web");
    const r = run(process.execPath, [
      join(root, "node_modules/vitest/vitest.mjs"), "run", "--coverage",
      "--coverage.provider=v8", "--coverage.reporter=text-summary", "--coverage.reporter=json-summary",
      `--coverage.reportsDirectory=${reportDir}`,
      "--coverage.include=web/src/**", "--coverage.exclude=web/src/**/*.test.*", "--coverage.exclude=web/src/test/**",
    ]);
    process.stdout.write(r.output);
    const summary = join(reportDir, "coverage-summary.json");
    if (!existsSync(summary)) {
      process.stderr.write("coverage: no vitest summary. Is @vitest/coverage-v8 installed? (npm install)\n");
      failed = true;
    } else {
      const all = parseWebSummary(JSON.parse(readFileSync(summary, "utf8")), root);
      const files = Object.fromEntries(Object.entries(all).filter(([name]) => !WEB_SKIP.has(name)));
      const split = splitGlue(files, OS_GLUE.web);
      const v = verdict("web", split.measuredTotals, { target, exit: r.code });
      verdicts.push(v);
      glueRows.push(...split.glueRows);
      weakest.web = weakestFiles(split.measured, target);
      detail.web = split.measured;
      failed = failed || !v.pass;
    }
  }

  // ------------------------------------------------------------- python ----
  if (want("python")) {
    const report = join(outDir, "python.json");
    rmSync(report, { force: true });
    const r = run("uv", [
      "run", "--frozen", "--project", "backend", "--group", "dev", "python", "-m", "pytest", ...pythonTests,
      "-q", "-p", "no:cacheprovider", `--basetemp=${join(outDir, "pytest-tmp")}`,
      "--cov=scripts", "--cov=sidecar/src/drummer_adt", `--cov-report=json:${report}`,
    ]);
    process.stdout.write(r.output);
    if (!existsSync(report)) {
      process.stderr.write("coverage: pytest produced no JSON report\n");
      failed = true;
    } else {
      const all = parsePythonSummary(JSON.parse(readFileSync(report, "utf8")), root);
      const split = splitGlue(all, OS_GLUE.python);
      const v = verdict("python", split.measuredTotals, { target, exit: r.code });
      verdicts.push(v);
      glueRows.push(...split.glueRows);
      weakest.python = weakestFiles(split.measured, target);
      detail.python = split.measured;
      failed = failed || !v.pass;
    }
  }

  // ------------------------------------------------------------- desktop ----
  if (want("desktop")) {
    const covDir = join(outDir, "desktop-v8");
    rmSync(covDir, { recursive: true, force: true });
    mkdirSync(covDir, { recursive: true });
    const tests = readdirSync(join(root, "tests")).filter((n) => n.endsWith(".test.mjs")).map((n) => join("tests", n));
    const r = run(process.execPath, ["--test", ...tests], { NODE_V8_COVERAGE: covDir });
    process.stdout.write(r.output);
    const split = splitGlue(desktopCoverage(covDir), OS_GLUE.desktop);
    const v = verdict("desktop", split.measuredTotals, { target, exit: r.code });
    verdicts.push(v);
    glueRows.push(...split.glueRows);
    weakest.desktop = weakestFiles(split.measured, target);
    detail.desktop = split.measured;
    failed = failed || !v.pass;
  }

  writeFileSync(join(outDir, "summary.json"), JSON.stringify({ target, verdicts, glue: glueRows, files: detail }, null, 2));
  process.stdout.write(formatReport(verdicts, glueRows, weakest, { target, enforce: !noGate }));
  process.stdout.write(`Per-file numbers: ${relative(process.cwd(), join(outDir, "summary.json"))}\n`);
  // A crashed test command is a real failure even in report-only mode: its
  // numbers are not trustworthy. Only a low percentage is downgraded there.
  const testsFailed = verdicts.some((v) => v.testsFailed);
  process.exitCode = testsFailed || (!noGate && failed) ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`coverage: ${error?.stack ?? error}\n`);
    process.exitCode = 1;
  });
}

export { main, run };
