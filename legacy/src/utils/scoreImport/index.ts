import { buildPatternFromScore, MAX_IMPORT_BARS } from "./patternBuilder";
import { detectScoreFormat } from "./detect";
import { parseMidiScore } from "./midiScoreParser";
import { parseScoreWithAlphaTab } from "./alphaTabScoreParser";
import { formatTemplate } from "../settingsI18n";

export { detectScoreFormat, GUIDED_FORMAT_EXTENSIONS } from "./detect";
export { MAX_IMPORT_BARS } from "./patternBuilder";

export type ScoreImportResult = {
  patternJson: string;
  /** 乐谱实际小节数超出上限被截断（提示文案模板已填充） */
  truncationMessage?: string;
};

export class UnsupportedScoreFormatError extends Error {}

/**
 * 把乐谱文件转换为 Pattern（JSON 字符串，走既有导入链路）。
 * 支持 .zip 鼓谱（调用方自行处理）、MIDI、MusicXML(.mxl)、Guitar Pro；
 * .mscz/.sib 等私有格式抛 UnsupportedScoreFormatError，由调用方提示导出 MusicXML。
 */
export async function importScoreFile(
  file: File,
  copy: {
    truncatedTemplate: string;
  },
): Promise<ScoreImportResult> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer.slice(0));
  const format = detectScoreFormat(file.name, bytes);

  switch (format) {
    case "zip":
      throw new UnsupportedScoreFormatError("ZIP_CHART");
    case "unsupported":
      throw new UnsupportedScoreFormatError("UNSUPPORTED_FORMAT");
    case "midi": {
      const draft = parseMidiScore(buffer);
      return finishImport(draft, copy);
    }
    case "musicxml":
    case "guitarpro": {
      const draft = await parseScoreWithAlphaTab(buffer);
      return finishImport(draft, copy);
    }
  }
}

function finishImport(
  draft: ReturnType<typeof parseMidiScore>,
  copy: { truncatedTemplate: string },
): ScoreImportResult {
  const { pattern, truncated } = buildPatternFromScore(draft);

  const hasEvents = pattern.grid.some((row) => row.some((cell) => cell !== 0));
  if (!hasEvents) {
    throw new Error("NO_PERCUSSION_EVENTS");
  }

  return {
    patternJson: JSON.stringify(pattern),
    truncationMessage: truncated
      ? formatTemplate(copy.truncatedTemplate, { bars: MAX_IMPORT_BARS })
      : undefined,
  };
}
