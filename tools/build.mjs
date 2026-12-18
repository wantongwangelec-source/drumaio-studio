import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const parsersOnly = process.argv.includes("--parsers-only");

await mkdir(join(root, "build"), { recursive: true });
await build({
  entryPoints: [join(root, "tools/score-parser.mjs")],
  outfile: join(root, "build/score-parser.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
});
await build({
  entryPoints: [join(root, "tools/modern-gp.mjs")],
  outfile: join(root, "build/modern-gp.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
});
await build({
  entryPoints: [join(root, "desktop/mcp-stdio.cjs")],
  outfile: join(root, "build/mcp-stdio.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
});
await copyFile(join(root, "node_modules/vexflow/build/cjs/vexflow.js"), join(root, "build/vexflow.js"));
await copyFile(join(root, "node_modules/vexflow/build/esm/src/fonts/bravura.js"), join(root, "build/bravura.js"));

if (!parsersOnly) {
  const tsc = spawnSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "--noEmit"], {
    cwd: root,
    stdio: "inherit",
  });
  if (tsc.status !== 0) process.exit(tsc.status ?? 1);

  const vite = spawnSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build"], {
    cwd: root,
    stdio: "inherit",
  });
  if (vite.status !== 0) process.exit(vite.status ?? 1);
}
