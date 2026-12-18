// Development-only snapshot generator. The packaged workbench reads the snapshot.
import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const drummer = resolve(process.argv[2] ?? resolve(root, "../drummer"));
const output = await build({
  entryPoints: [resolve(drummer, "shared/domain/rhythmPacks.ts")],
  bundle: true, write: false, platform: "node", format: "cjs",
});
const core = { exports: {} };
new Function("module", "exports", output.outputFiles[0].text)(core, core.exports);
const { listRhythmPacks, buildRhythmPackPattern } = core.exports;
const catalog = {};
const patterns = {};
for (const locale of ["en", "zh-CN", "zh-TW", "ja", "ko"]) {
  catalog[locale] = listRhythmPacks(locale).map((pack) => ({
    ...pack,
    chapters: pack.chapters.map((chapter) => ({
      ...chapter,
      items: chapter.items.map((item) => {
        const id = `${pack.id}:${item.id}`;
        const pattern = buildRhythmPackPattern(pack.id, item.id, { id, locale });
        if (locale === "en") {
          const { grid, ...metadata } = pattern;
          patterns[id] = { ...metadata, grid: grid.map((row) => row.map((state) => state.toString(16)).join("")) };
        }
        return { ...item, id, name: pattern.name };
      }),
    })),
  }));
}
const json = JSON.stringify({ catalog, patterns }).replaceAll('},"', '},\n"');
await writeFile(resolve(root, "scripts/studio/rhythm_packs.json"), json + "\n");
