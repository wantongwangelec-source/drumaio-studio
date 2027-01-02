import { tPair, type Lang } from "../i18n";

/** Every format the exporter can write. Order is the order shown in the export menu. */
export const EXPORT_FORMATS = [
  { value: "dmo", label: "DMO (.dmo)", zhHint: "无损", enHint: "lossless" },
  { value: "gp", label: "Guitar Pro 7/8 (.gp)" },
  { value: "gpx", label: "Guitar Pro 6 (.gpx)" },
  { value: "gp5", label: "Guitar Pro 5 (.gp5)" },
  { value: "gp4", label: "Guitar Pro 4 (.gp4)" },
  { value: "gp3", label: "Guitar Pro 3 (.gp3)" },
  { value: "gtp", label: "Guitar Pro 2 (.gtp)" },
  { value: "musicxml", label: "MusicXML (.musicxml)", zhHint: "未压缩", enHint: "uncompressed" },
  { value: "mxl", label: "MusicXML (.mxl)", zhHint: "压缩", enHint: "compressed" },
  { value: "mid", label: "MIDI (.mid)" },
  { value: "json", label: "JSON (.json)" },
  { value: "zip", label: "ZIP (.zip)", zhHint: "旧版单谱", enHint: "legacy single score" },
] as const;

export type ExportFormatOption = (typeof EXPORT_FORMATS)[number];
export type ExportFormat = ExportFormatOption["value"];

export function formatExportLabel(fmt: ExportFormatOption, lang: Lang): string {
  if (!("zhHint" in fmt)) return fmt.label;
  return `${fmt.label} · ${tPair(lang, fmt.zhHint, fmt.enHint)}`;
}

/** The one-click format of the export split button. Lossless, so it is always safe as the default. */
export const DEFAULT_EXPORT_FORMAT: ExportFormat = "dmo";
