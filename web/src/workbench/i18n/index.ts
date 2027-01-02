const LOCALE_LOADERS: Record<string, () => Promise<{ default: Record<string, string> }>> = {
  "zh-TW": () => import("./locales/zh-TW.json"),
  ja: () => import("./locales/ja.json"),
  ko: () => import("./locales/ko.json"),
  fr: () => import("./locales/fr.json"),
  de: () => import("./locales/de.json"),
  es: () => import("./locales/es.json"),
  pt: () => import("./locales/pt.json"),
  it: () => import("./locales/it.json"),
  ru: () => import("./locales/ru.json"),
  ar: () => import("./locales/ar.json"),
  hi: () => import("./locales/hi.json"),
  th: () => import("./locales/th.json"),
  vi: () => import("./locales/vi.json"),
  id: () => import("./locales/id.json"),
  ms: () => import("./locales/ms.json"),
  tr: () => import("./locales/tr.json"),
  pl: () => import("./locales/pl.json"),
  nl: () => import("./locales/nl.json"),
  sv: () => import("./locales/sv.json"),
  da: () => import("./locales/da.json"),
  fi: () => import("./locales/fi.json"),
  no: () => import("./locales/no.json"),
};
const LOADED_LOCALES = new Map<string, Record<string, string>>();
const LOADING_LOCALES = new Map<string, Promise<void>>();

/** Load an extra UI locale chunk on demand; zh and en are built into MESSAGES. */
export async function ensureLocaleLoaded(lang: Lang): Promise<void> {
  if (lang === "en" || lang === "zh" || lang === "zh-CN") return;
  if (LOADED_LOCALES.has(lang)) return;
  const inflight = LOADING_LOCALES.get(lang);
  if (inflight) return inflight;
  const loader = LOCALE_LOADERS[lang];
  if (!loader) return;
  const promise = loader()
    .then((mod) => {
      const dict = mod?.default;
      if (dict && typeof dict === "object") LOADED_LOCALES.set(lang, dict);
    })
    .finally(() => {
      LOADING_LOCALES.delete(lang);
    });
  LOADING_LOCALES.set(lang, promise);
  return promise;
}

export const DRUMMER_LANGUAGE_OPTIONS = [
  { code: "en", label: "English" },
  { code: "zh-CN", label: "简体中文" },
  { code: "zh-TW", label: "繁體中文" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "es", label: "Español" },
  { code: "pt", label: "Português" },
  { code: "it", label: "Italiano" },
  { code: "ru", label: "Русский" },
  { code: "ar", label: "العربية" },
  { code: "hi", label: "हिन्दी" },
  { code: "th", label: "ไทย" },
  { code: "vi", label: "Tiếng Việt" },
  { code: "id", label: "Bahasa Indonesia" },
  { code: "ms", label: "Bahasa Melayu" },
  { code: "tr", label: "Türkçe" },
  { code: "pl", label: "Polski" },
  { code: "nl", label: "Nederlands" },
  { code: "sv", label: "Svenska" },
  { code: "da", label: "Dansk" },
  { code: "fi", label: "Suomi" },
  { code: "no", label: "Norsk" },
] as const;

export type DrummerLanguageCode = (typeof DRUMMER_LANGUAGE_OPTIONS)[number]["code"];
export type Lang = DrummerLanguageCode | "zh";
export type LanguagePreference = "system" | DrummerLanguageCode | "zh";

const VALID_LANGUAGE_SET = new Set<string>([
  "system",
  "zh",
  ...DRUMMER_LANGUAGE_OPTIONS.map((o) => o.code),
]);

export function isValidLanguagePreference(value: unknown): value is LanguagePreference {
  return typeof value === "string" && VALID_LANGUAGE_SET.has(value);
}

export function normalizeLanguagePreference(value: unknown): LanguagePreference {
  if (!isValidLanguagePreference(value)) return "system";
  return value === "zh" ? "zh-CN" : value;
}

export function isChinese(lang: Lang): boolean {
  return lang === "zh" || lang === "zh-CN" || lang === "zh-TW";
}

export function languageTag(lang: Lang): DrummerLanguageCode {
  return lang === "zh" ? "zh-CN" : lang;
}

export function resolveUiLang(pref: LanguagePreference, systemLang?: string): Lang {
  if (pref !== "system") return pref === "zh-CN" ? "zh" : pref;
  const locale = (systemLang || (typeof navigator !== "undefined" ? navigator.language : "en"))
    .toLowerCase().replaceAll("_", "-");
  const base = locale.split("-")[0];
  if (base === "zh") {
    return /-(hant|tw|hk|mo)(-|$)/.test(locale) ? "zh-TW" : "zh";
  }
  if (base === "nb" || base === "nn") return "no";
  return isValidLanguagePreference(base) && base !== "system" ? base : "en";
}

const MESSAGES = {
  brandTitle: { zh: "Drumaio 鼓谱工作台", en: "Drumaio Studio" },
  brandSub: { zh: "动态鼓谱 OMR · 音频 ADT · 人工标注", en: "OMR · ADT · Score Workbench" },
  toggleLibrary: { zh: "折叠/展开曲库", en: "Toggle Library" },
  library: { zh: "曲库", en: "Library" },
  pasteUrl: { zh: "粘贴视频或音乐链接 URL", en: "Paste video or music URL" },
  scoreName: { zh: "名称", en: "Name" },
  scoreNameOptional: { zh: "名称（选填）", en: "Name (optional)" },
  fetch: { zh: "下载", en: "Fetch" },
  uploadFile: { zh: "上传鼓谱 / 音视频", en: "Upload score / media" },
  routeAuto: { zh: "自动", en: "Auto" },
  saveExport: { zh: "保存", en: "Save" },
  saving: { zh: "保存中…", en: "Saving…" },
  saved: { zh: "已保存", en: "Saved" },
  unsaved: { zh: "未保存修改", en: "Unsaved changes" },
  statusReady: { zh: "就绪 — 从曲库选择鼓谱，或导入文件", en: "Ready — pick a score from the library or import a file" },
  settings: { zh: "设置", en: "Settings" },
  aiSettings: { zh: "AI 设置", en: "AI Settings" },
  aiImport: { zh: "AI 扒谱", en: "AI Transcribe" },
  convertExport: { zh: "导出", en: "Export" },
  updates: { zh: "更新", en: "Updates" },
  agentDock: { zh: "Agent 工作台", en: "Agent" },
  restartUpdate: { zh: "重启更新", en: "Restart to update" },
  theme: { zh: "主题", en: "Theme" },
  play: { zh: "播放", en: "Play" },
  pause: { zh: "暂停", en: "Pause" },
  stop: { zh: "停止", en: "Stop" },
  undo: { zh: "撤销", en: "Undo" },
  redo: { zh: "重做", en: "Redo" },
  applyBpmAll: { zh: "应用到全部小节", en: "Apply BPM to all bars" },
  detectTempo: { zh: "自动测速", en: "Detect BPM" },
  notationToggle: { zh: "对齐", en: "Aligned" },
  naturalSpacingToggle: { zh: "自然", en: "Natural" },
  gridSpacingLabel: { zh: "16分均分", en: "16th Grid" },
  naturalSpacingLabel: { zh: "自然间距", en: "Natural Spacing" },
  sourceToggle: { zh: "原图/视频", en: "Source" },
  fullScore: { zh: "原谱", en: "Original score" },
  performancePrint: { zh: "演奏", en: "Perform" },
  scoreInfo: { zh: "谱面信息", en: "Score Info" },
  drumSounds: { zh: "鼓件音色", en: "Drum Sounds" },
  attachAudio: { zh: "加伴奏", en: "Audio" },
  replaceScore: { zh: "换谱", en: "Replace" },
  separateStems: { zh: "分离鼓轨", en: "Separate stems" },
  tupletAction: { zh: "连音 (T)", en: "Tuplet (T)" },
  dynamicsAction: { zh: "渐强弱 (D)", en: "Dynamics (D)" },
  grooveFeelLabel: { zh: "律动", en: "Feel" },
  feelStraight: { zh: "直拍", en: "Straight" },
  feelShuffle8: { zh: "Shuffle", en: "Shuffle" },
  offsetMs: { zh: "鼓件偏移(ms)", en: "Drum offset (ms)" },
  emptyLibrary: { zh: "暂无曲目，粘贴链接、上传文件或使用 AI 扒谱开始。", en: "No scores yet. Paste a URL, upload a file, or use AI transcribe." },
  selectSongHint: { zh: "在左侧曲库选择一首鼓谱开始编辑，或上传新文件。", en: "Select a score from the library or upload a file to start editing." },
  barPrefix: { zh: "小节", en: "Bar" },
  copyBar: { zh: "复制", en: "Copy" },
  pasteBar: { zh: "粘贴", en: "Paste" },
  insertBar: { zh: "+小节", en: "+Bar" },
  deleteBar: { zh: "删小节", en: "Del" },
  auditionBar: { zh: "试听本小节", en: "Audition bar" },
  rename: { zh: "重命名", en: "Rename" },
  delete: { zh: "删除", en: "Delete" },
  restoreOriginal: { zh: "恢复原始版", en: "Restore original" },
  close: { zh: "关闭", en: "Close" },
  cancel: { zh: "取消", en: "Cancel" },
  save: { zh: "保存", en: "Save" },
  analyze: { zh: "分析", en: "Analyze" },
  importCandidate: { zh: "导入待审核候选", en: "Import candidate" },
  printPdf: { zh: "打印 / 导出 PDF", en: "Print / PDF" },
  recordVideo: { zh: "录制视频", en: "Record Video" },
  stopRecord: { zh: "停止录制", en: "Stop Recording" },
  candidateWarning: { zh: "AI 识别候选：请逐小节人工复核音符与连音。", en: "AI candidate: please review every bar and tuplet manually." },
  commandPalette: { zh: "命令面板", en: "Command Palette" },
  commandPalettePlaceholder: {
    zh: "搜索命令、曲目名、作者或输入 #小节号 快速跳转…",
    en: "Search commands, songs, authors, or type #bar to jump…",
  },
  shortcutsTitle: { zh: "快捷操作说明", en: "Keyboard Shortcuts" },
  help: { zh: "帮助", en: "Help" },
  guidedTour: { zh: "新手引导教程", en: "Guided Tour" },
  shortcutHint: {
    zh: "右键任意格点/鼓件/小节/曲目呼出菜单 · ? 快捷键总览 · Ctrl+K 命令面板",
    en: "Right-click cells/labels/bars/songs for menu · ? Shortcuts · Ctrl+K Command Palette",
  },
  shortcutHintCompact: {
    zh: "Ctrl+K · ? 快捷键",
    en: "Ctrl+K · ? Keys",
  },
  searchLibrary: { zh: "筛选曲库…", en: "Filter library…" },
  dropHint: { zh: "拖拽 DMO、MIDI、MusicXML、GP、PDF、图片或音视频文件到此处导入", en: "Drop DMO, MIDI, MusicXML, GP, PDF, image, or media files here to import" },
  followPlayback: { zh: "跟随滚动", en: "Follow Play" },
  expandDetails: { zh: "展开详情", en: "Show details" },
  collapseDetails: { zh: "收起", en: "Hide" },
  barJumpPlaceholder: { zh: "小节", en: "Bar" },
} as const;

export type MessageKey = keyof typeof MESSAGES;

export function tr(lang: Lang, key: MessageKey): string {
  const text = MESSAGES[key];
  if (key === "brandTitle") return isChinese(lang) ? text.zh : text.en;
  return tPair(lang, text.zh, text.en);
}

export function tPair(lang: Lang, zh: string, en: string): string {
  return LOADED_LOCALES.get(lang)?.[en] ?? (isChinese(lang) ? zh : en);
}

export function localizedDrumKit(lang: Lang, kit: string, fallback: { zh: string; en: string }): string {
  return LOADED_LOCALES.get(lang)?.[`drumKit-${kit}`] ??
    (isChinese(lang) ? fallback.zh : fallback.en);
}
