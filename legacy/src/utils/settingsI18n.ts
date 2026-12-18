import type { DrumType } from "../types";
import settingsCopyTranslations from "./settingsCopyTranslations.json";
import settingsDrumLabels from "./settingsDrumLabels.json";
import settingsGuideTranslations from "./settingsGuideTranslations.json";
import settingsLanguageOptions from "./settingsLanguageOptions.json";
import commonCopyTranslations from "./commonCopyTranslations.json";

export const SETTINGS_LANGUAGE_CODES = [
  "en",
  "zh-CN",
  "zh-TW",
  "ja",
  "ko",
  "fr",
  "de",
  "es",
  "pt",
  "it",
  "ru",
  "ar",
  "hi",
  "th",
  "vi",
  "id",
  "ms",
  "tr",
  "pl",
  "nl",
  "sv",
  "da",
  "fi",
  "no",
] as const;

export type SettingsLanguageCode = (typeof SETTINGS_LANGUAGE_CODES)[number];
export type SettingsLanguagePreference = "auto" | SettingsLanguageCode;

export interface SettingsCopy {
  modalTitle: string;
  tapHintShowSettings: string;
  languageLabel: string;
  autoLabel: string;
  themeLabel: string;
  backupLabel: string;
  exportBackup: string;
  importBackup: string;
  diagnosticsLabel: string;
  exportDiagnostics: string;
  touchIndicatorLabel: string;
  touchIndicatorOn: string;
  touchIndicatorOff: string;
  introTitle: string;
  introDescription: string;
  privacyTitle: string;
  privacyItems: string[];
  termsTitle: string;
  termsItems: string[];
  creditsTitle: string;
  creditsIntro: string;
  creditsItems: string[];
  sampleSelectionTitle: string;
  sampleSelectionDescription: string;
  statusChecking: string;
  statusDownloading: string;
  statusInstalling: string;
  statusActivating: string;
  statusLatestVersion: string;
  rateAppLabel: string;
  rateAppButton: string;
}

export interface SettingsLanguageOption {
  code: SettingsLanguageCode;
  label: string;
}

export const SETTINGS_LANGUAGE_OPTIONS =
  settingsLanguageOptions as SettingsLanguageOption[];

const SETTINGS_COPY_DATA = settingsCopyTranslations as {
  default: SettingsCopy;
  translations: Record<SettingsLanguageCode, Partial<SettingsCopy>>;
};

const DEFAULT_SETTINGS_COPY = SETTINGS_COPY_DATA.default;
const SETTINGS_COPY = SETTINGS_COPY_DATA.translations;

const LANGUAGE_SET = new Set<SettingsLanguageCode>(SETTINGS_LANGUAGE_CODES);

export function isValidSettingsLanguage(
  value: string,
): value is SettingsLanguageCode {
  return LANGUAGE_SET.has(value as SettingsLanguageCode);
}

export function resolveSystemLanguage(
  systemLanguage: string,
): SettingsLanguageCode {
  const normalized = systemLanguage.trim().toLowerCase();

  if (normalized.startsWith("zh")) {
    if (
      normalized.includes("-tw") ||
      normalized.includes("-hk") ||
      normalized.includes("-mo") ||
      normalized.includes("hant")
    ) {
      return "zh-TW";
    }
    return "zh-CN";
  }

  if (normalized.startsWith("nb") || normalized.startsWith("nn")) {
    return "no";
  }

  const base = normalized.split("-")[0];
  if (isValidSettingsLanguage(base)) {
    return base;
  }

  return "en";
}

export function getResolvedLanguage(
  preference: SettingsLanguagePreference,
  systemLanguage = navigator.language,
): SettingsLanguageCode {
  return preference === "auto"
    ? resolveSystemLanguage(systemLanguage)
    : preference;
}

export function getSettingsCopy(
  preference: SettingsLanguagePreference,
  systemLanguage = navigator.language,
): SettingsCopy {
  const resolvedLanguage = getResolvedLanguage(preference, systemLanguage);
  return {
    ...DEFAULT_SETTINGS_COPY,
    ...(SETTINGS_COPY[resolvedLanguage] ?? SETTINGS_COPY.en),
  };
}

export function getLanguageLabel(code: SettingsLanguageCode): string {
  const option = SETTINGS_LANGUAGE_OPTIONS.find((item) => item.code === code);
  return option?.label ?? code;
}

export type SettingsGuideKey = keyof (typeof settingsGuideTranslations)["en"];

const GUIDE_TRANSLATIONS = settingsGuideTranslations as Record<
  SettingsLanguageCode,
  Partial<Record<SettingsGuideKey, string>>
>;

export function getSettingsGuideMap(
  preference: SettingsLanguagePreference,
  systemLanguage = navigator.language,
): Record<SettingsGuideKey, string> {
  const resolvedLanguage = getResolvedLanguage(preference, systemLanguage);
  return {
    ...GUIDE_TRANSLATIONS.en,
    ...(GUIDE_TRANSLATIONS[resolvedLanguage] ?? {}),
  } as Record<SettingsGuideKey, string>;
}

export function getSettingsGuideText(
  key: SettingsGuideKey,
  preference: SettingsLanguagePreference,
  systemLanguage = navigator.language,
): string {
  const guideMap = getSettingsGuideMap(preference, systemLanguage);
  return guideMap[key] ?? key;
}

const SETTINGS_DRUM_LABELS = settingsDrumLabels as {
  default: Record<DrumType, string>;
  translations: Partial<
    Record<SettingsLanguageCode, Partial<Record<DrumType, string>>>
  >;
};

const DEFAULT_DRUM_LABELS = SETTINGS_DRUM_LABELS.default;
const DRUM_LABELS_BY_LANGUAGE = SETTINGS_DRUM_LABELS.translations;

export function getLocalizedDrumLabel(
  drumType: DrumType,
  preference: SettingsLanguagePreference,
  systemLanguage = navigator.language,
): string {
  const resolvedLanguage = getResolvedLanguage(preference, systemLanguage);
  return (
    DRUM_LABELS_BY_LANGUAGE[resolvedLanguage]?.[drumType] ??
    DEFAULT_DRUM_LABELS[drumType]
  );
}

// Common copy translations (for error messages, aria labels, tooltips, etc.)
export interface CommonCopy {
  ariaPlay: string;
  ariaPause: string;
  ariaPlayPattern: string;
  ariaPausePattern: string;
  ariaDraftPattern: string;
  ariaPattern: string;
  ariaConfirmImport: string;
  ariaLoadNewPattern: string;
  ariaCreateNewPattern: string;
  ariaDeletePattern: string;
  confirmDeletePatternTitle: string;
  confirmDeletePatternMessage: string;
  confirmDeletePatternOk: string;
  confirmDeletePatternCancel: string;
  ariaDecreaseBPM: string;
  ariaIncreaseBPM: string;
  ariaBPMRateNext: string;
  ariaBPMRatePrev: string;
  ariaDecreaseStartBar: string;
  ariaIncreaseStartBar: string;
  ariaIncreaseEndBar: string;
  ariaDecreaseEndBar: string;
  tooltipCurrentTheme: string;
  tooltipLoadSettings: string;
  tooltipExportSettings: string;
  tooltipAbout: string;
  tooltipHelp: string;
  errorUploadMP3: string;
  errorUploadBgmFailed: string;
  errorImportPattern: string;
  errorImportPatternFailed: string;
  errorExportConfig: string;
  errorImportConfig: string;
  errorImportConfigFailed: string;
  errorExportPattern: string;
  errorLoadBgmFailed: string;
  transcriptionDialogOk: string;
  transcriptionFailureTitle: string;
  transcriptionSaveFailureTitle: string;
  transcriptionSaveFailureWithReason: string;
  transcriptionSaveFailureGeneric: string;
  transcriptionSaveRetryMessage: string;
  transcriptionRetryLabel: string;
  transcriptionErrorUnsupportedFile: string;
  transcriptionErrorDecodeFailure: string;
  transcriptionErrorEmptyAudio: string;
  transcriptionErrorDurationTooShort: string;
  transcriptionErrorDurationTooLong: string;
  transcriptionErrorAnalysisFailure: string;
  transcriptionErrorAnalysisTimeout: string;
  transcriptionErrorInsufficientConfidence: string;
  ariaSwitchToPattern: string;
  ariaSwitchToMetronome: string;
  ariaStopAll: string;
  patternMode: string;
  metronomeMode: string;
  songPickerTitle: string;
  songPickerCommunityBody: string;
  songPickerImportButton: string;
  songPickerImporting: string;
  songPickerAriaClose: string;
  customSampleUploadAria: string;
  customSampleRecordAria: string;
  customSamplePlayAria: string;
  customSampleActiveTitle: string;
  customSamplePanelTitle: string;
  customSampleRecordStart: string;
  customSampleRecordStop: string;
  customSampleRecording: string;
  customSamplePreview: string;
  customSampleRerecord: string;
  customSampleUseRecording: string;
  customSampleDelete: string;
  customSampleDeleteConfirm: string;
  customSamplePanelClose: string;
  errorCustomSampleTooLarge: string;
  errorCustomSampleTooLong: string;
  errorCustomSampleDecodeFailed: string;
  errorCustomSampleMicUnsupported: string;
  errorCustomSampleMicDenied: string;
  errorScoreUnsupportedFormat: string;
  errorScoreImportFailed: string;
  errorScoreTruncated: string;
  errorScoreNoDrums: string;
}

const COMMON_COPY_DATA = commonCopyTranslations as {
  default: CommonCopy;
  translations: Record<SettingsLanguageCode, Partial<CommonCopy>>;
};

const DEFAULT_COMMON_COPY = COMMON_COPY_DATA.default;
const COMMON_COPY = COMMON_COPY_DATA.translations;

export function getCommonCopy(
  preference: SettingsLanguagePreference,
  systemLanguage = navigator.language,
): CommonCopy {
  const resolvedLanguage = getResolvedLanguage(preference, systemLanguage);
  return {
    ...DEFAULT_COMMON_COPY,
    ...(COMMON_COPY[resolvedLanguage] ?? COMMON_COPY.en),
  };
}

/**
 * Format a string with placeholders like {name}
 * Example: formatString("Hello {name}", { name: "World" }) => "Hello World"
 */
export function formatTemplate(
  template: string,
  params: Record<string, string | number>,
): string {
  return Object.entries(params).reduce(
    (result, [key, value]) =>
      result.replace(new RegExp(`\\{${key}\\}`, "g"), String(value)),
    template,
  );
}
