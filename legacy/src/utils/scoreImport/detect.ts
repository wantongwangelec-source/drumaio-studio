/** 支持导入的乐谱格式 */
export type ScoreFormat =
  | "zip"
  | "midi"
  | "musicxml"
  | "guitarpro"
  | "unsupported";

const MIDI_EXTENSIONS = [".mid", ".midi"];
const MUSICXML_EXTENSIONS = [".musicxml", ".xml", ".mxl"];
const GUITAR_PRO_EXTENSIONS = [".gp3", ".gp4", ".gp5", ".gpx", ".gp", ".gp6"];
/** 解析不了但可识别、需要引导用户导出 MusicXML 的格式 */
const GUIDED_EXTENSIONS = [".mscz", ".mscx", ".sib"];
export const GUIDED_FORMAT_EXTENSIONS = GUIDED_EXTENSIONS;

function hasExtension(fileName: string, extensions: string[]): boolean {
  const lower = fileName.toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext));
}

/** ZIP 魔数（.zip/.mxl/.gpx/.mscz 本质都是 zip 容器） */
function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

/** MIDI 魔数 MThd */
function isMidiBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x4d &&
    bytes[1] === 0x54 &&
    bytes[2] === 0x68 &&
    bytes[3] === 0x64
  );
}

/** XML 文本特征 */
function isXmlBytes(bytes: Uint8Array): boolean {
  try {
    const head = new TextDecoder()
      .decode(bytes.slice(0, 256))
      .trimStart()
      .toLowerCase();
    return head.startsWith("<?xml") || head.startsWith("<score");
  } catch {
    return false;
  }
}

/**
 * 识别乐谱格式：优先扩展名，其次内容魔数兜底。
 * 扩展名与内容冲突时以内容为准（zip 容器按扩展名细分）。
 */
export function detectScoreFormat(
  fileName: string,
  bytes: Uint8Array,
): ScoreFormat {
  if (isMidiBytes(bytes)) return "midi";

  if (hasExtension(fileName, [".zip"])) return "zip";
  if (hasExtension(fileName, MIDI_EXTENSIONS)) return "midi";
  if (hasExtension(fileName, GUITAR_PRO_EXTENSIONS)) return "guitarpro";
  if (hasExtension(fileName, GUIDED_EXTENSIONS)) return "unsupported";
  if (hasExtension(fileName, MUSICXML_EXTENSIONS)) return "musicxml";

  // 无扩展名 / 扩展名不符时按魔数兜底
  if (isZipBytes(bytes)) {
    if (hasExtension(fileName, [".mxl"])) return "musicxml";
    if (hasExtension(fileName, [".gpx"])) return "guitarpro";
    // 无扩展名或未知的 zip 容器：交由上层按 zip 鼓谱尝试（与旧行为一致）
    return "zip";
  }
  if (isXmlBytes(bytes)) return "musicxml";
  return "unsupported";
}
