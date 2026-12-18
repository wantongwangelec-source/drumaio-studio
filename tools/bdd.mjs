// BDD traceability gate.
//
//   node tools/bdd.mjs            run the three test suites, collect their test ids, check specs/bdd
//   node tools/bdd.mjs --no-run   only check specs/bdd against the ids saved by the last run
//
// Exit status 1 when any rule in tools/bdd-trace.mjs is broken, so `npm test` can enforce it.
// The test runs write nothing to the source tree; the collected ids go under coverage/.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectNodeIds, traceFeatures } from "./bdd-trace.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "coverage");
const idsFile = join(outDir, "bdd-test-ids.json");

function run(cmd, args) {
  const result = spawnSync(cmd, args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function collectAll() {
  mkdirSync(outDir, { recursive: true });
  const pythonTests = ["tests", "scripts"];
  const py = run("uv", [
    "run", "--frozen", "--project", "backend", "--group", "dev", "python", "-m", "pytest", ...pythonTests,
    "-q", "-p", "no:cacheprovider", "-rA", `--basetemp=${join(outDir, "pytest-tmp")}`,
  ]);
  if (py.status !== 0) {
    process.stderr.write("bdd: pytest failed, so its test ids cannot be trusted\n" + tail(py.stdout + py.stderr));
    process.exit(py.status);
  }
  const vitest = run(process.execPath, [join(root, "node_modules/vitest/vitest.mjs"), "run", "--reporter=json"]);
  if (vitest.status !== 0) {
    process.stderr.write("bdd: vitest failed, so its test ids cannot be trusted\n" + tail(vitest.stdout + vitest.stderr));
    process.exit(vitest.status);
  }
  const nodeFiles = [
    ...readdirSync(join(root, "tests")).filter((n) => n.endsWith(".test.mjs")).map((n) => join("tests", n)),
    ...readdirSync(join(root, "scripts")).filter((n) => n.startsWith("omr_studio_") && n.endsWith(".test.mjs")).map((n) => join("scripts", n)),
  ];
  // node:test's TAP output names each test but never the file it came from, and a name may repeat
  // across files, so the files are run one at a time and each result is tagged with its file.
  const node = [];
  for (const file of nodeFiles) {
    const one = run(process.execPath, ["--test", "--test-reporter=tap", file]);
    if (one.status !== 0) {
      process.stderr.write(`bdd: node tests in ${file} failed, so their ids cannot be trusted\n` + tail(one.stdout + one.stderr));
      process.exit(one.status);
    }
    node.push({ file: join(root, file), tap: one.stdout });
  }
  const ids = collectNodeIds({ pytest: py.stdout, vitest: vitest.stdout, node, rootDir: root });
  writeFileSync(idsFile, JSON.stringify([...ids].sort(), null, 1));
  return ids;
}

const tail = (text) => text.split(/\r?\n/).slice(-25).join("\n") + "\n";

const ids = process.argv.includes("--no-run") ? new Set(JSON.parse(readFileSync(idsFile, "utf8"))) : collectAll();
const report = traceFeatures(root, ids);
console.log(`bdd: ${report.files.length} feature file(s), ${report.implemented} implemented scenario(s), ` +
  `${report.linked} linked to a test that ran, ${report.planned} planned`);
if (report.errors.length) {
  console.error(`bdd: ${report.errors.length} traceability problem(s):`);
  for (const error of report.errors) console.error("  " + error);
  process.exit(1);
}
console.log("bdd: every implemented scenario is linked to an automated test");
