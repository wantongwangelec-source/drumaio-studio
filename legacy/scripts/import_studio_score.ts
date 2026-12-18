/** Server-side adapter: reuse App parsers without browser/IndexedDB writes. */
import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import { importScoreFile, detectScoreFormat } from "../src/utils/scoreImport";
import { normalizePatternGrid, validatePattern } from "../src/utils/storage";

async function main() {
  const [path, filename] = process.argv.slice(2);
  if (!path || !filename) throw new Error("缺少鼓谱文件");
  const bytes = await readFile(path);
  const format = detectScoreFormat(filename, bytes);
  if (format === "zip") {
    const zip = await JSZip.loadAsync(bytes);
    const entry = zip.file("pattern.json");
    if (!entry) throw new Error("ZIP 中缺少 pattern.json");
    const text = await entry.async("string");
    if (text.length > 64 * 1024 * 1024) throw new Error("ZIP 解压内容过大");
    const backup = JSON.parse(text);
    if (
      backup.version !== "1.0.0" ||
      !validatePattern(backup.pattern) ||
      !Number.isInteger(backup.pattern.timeSignature[0]) ||
      backup.pattern.timeSignature[0] < 1 ||
      backup.pattern.timeSignature[0] > 12 ||
      backup.pattern.timeSignature[1] !== 4 ||
      !Number.isInteger(backup.pattern.bars)
    ) {
      throw new Error("无效的 Drumaio 鼓谱备份");
    }
    const pattern = normalizePatternGrid(backup.pattern);
    if (!validatePattern(pattern)) throw new Error("ZIP 鼓谱结构不合法");
    process.stdout.write(
      JSON.stringify({
        pattern,
        format,
        bgmFile: backup.bgmFile,
        offsetMs: backup.bgmConfig?.offsetMs ?? 0,
      }),
    );
    return;
  }
  if (format === "unsupported") {
    throw new Error("不支持该格式，请先导出为 MusicXML 后再导入");
  }
  const result = await importScoreFile(new File([bytes], filename), {
    truncatedTemplate: "鼓谱超过上限，已导入前 {bars} 小节",
  });
  process.stdout.write(
    JSON.stringify({
      pattern: JSON.parse(result.patternJson),
      format,
      warnings: result.truncationMessage ? [result.truncationMessage] : [],
    }),
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const friendly =
    message === "NO_PERCUSSION_EVENTS" ? "文件中没有可导入的鼓轨" : message;
  process.stderr.write(friendly);
  process.exitCode = 1;
});
