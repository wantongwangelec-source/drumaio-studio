import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const files = [
  ...readdirSync(join(root, "tests")).filter((n) => n.endsWith(".test.mjs")).map((n) => "tests/" + n),
  ...readdirSync(join(root, "scripts")).filter((n) => n.startsWith("omr_studio_") && n.endsWith(".test.mjs")).map((n) => "scripts/" + n),
];

const nodeTests = spawnSync(process.execPath, ["--test", ...files], { cwd: root, stdio: "inherit" });
if ((nodeTests.status ?? 1) !== 0) {
  process.exit(nodeTests.status ?? 1);
}

const vitest = spawnSync(process.execPath, [join(root, "node_modules/vitest/vitest.mjs"), "run"], {
  cwd: root,
  stdio: "inherit",
});
process.exitCode = vitest.status ?? 1;
