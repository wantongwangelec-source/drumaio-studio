/** Every format the exporter can write. Order is the order shown in the export menu. */
export const EXPORT_FORMATS = [
  { value: "dmo", label: "DMO (.dmo)" },
  { value: "gp", label: "Guitar Pro 7/8 (.gp)" },
  { value: "gpx", label: "Guitar Pro 6 (.gpx)" },
  { value: "gp5", label: "Guitar Pro 5 (.gp5)" },
  { value: "gp4", label: "Guitar Pro 4 (.gp4)" },
  { value: "gp3", label: "Guitar Pro 3 (.gp3)" },
  { value: "gtp", label: "Guitar Pro 2 (.gtp)" },
  { value: "musicxml", label: "MusicXML (.musicxml)" },
  { value: "mxl", label: "MusicXML (.mxl)" },
  { value: "mid", label: "MIDI (.mid)" },
  { value: "json", label: "JSON (.json)" },
  { value: "zip", label: "ZIP (legacy)" },
] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number]["value"];

/** The one-click format of the export split button. Lossless, so it is always safe as the default. */
export const DEFAULT_EXPORT_FORMAT: ExportFormat = "dmo";
