// Development-only snapshot generator. Packaged builds use the checked-in translated copy.
import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const studio = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const drummer = resolve(process.argv[2] ?? resolve(studio, "../drummer"));
const source = (path) => pathToFileURL(resolve(drummer, path)).href;
const [{
  updateMobileGuide,
}, { updateMobileLocalization }, { applyPracticeCopy }, {
  applyFirstLaunchCopy, applyMobileMeterHelp,
}] = await Promise.all([
  "native-mobile/scripts/mobile-guide.mjs", "native-mobile/scripts/mobile-localization.mjs",
  "native-common/scripts/practice-copy.mjs", "native-common/scripts/first-launch-copy.mjs",
].map((path) => import(source(path))));
const result = await build({
  entryPoints: [resolve(drummer, "android-tv-native/kernel/metadata.ts")],
  bundle: true, write: false, format: "iife", platform: "browser",
});
const sandbox = { navigator: { language: "en" } };
vm.runInNewContext(result.outputFiles[0].text, sandbox);
const metadata = sandbox.nativeMetadata;
updateMobileLocalization(metadata);
applyPracticeCopy(metadata);
applyFirstLaunchCopy(metadata);
updateMobileGuide(metadata);
applyMobileMeterHelp(metadata);

const aliases = {
  Library: "guide.savedPatterns",
  Save: "guide.labelSaveCurrent",
  Cancel: "common.confirmDeletePatternCancel",
  Rename: "guide.renamePattern",
  Del: "guide.deleteBar",
  Copy: "guide.labelCopyPaste",
  Bar: "guide.labelBars",
  Notation: "guide.labelNotationView",
  "Offset (ms)": "guide.labelOffset",
  "Drum Sounds": "settings.sampleSelectionTitle",
  "Drum sounds": "settings.sampleSelectionTitle",
  "Attach Audio": "guide.labelUpload",
  "Replace Score": "common.songPickerReplaceTitle",
  "New score": "guide.labelNewPattern",
  "Rhythm packs": "common.songPickerPacksButton",
  "Preview first bar": "common.songPickerBarPreview",
  "Library backup": "settings.backupLabel",
  "Download library backup": "settings.exportBackup",
  "Restore to library": "settings.importBackup",
  "Share on LAN": "guide.shareRhythm",
  "First bar": "guide.startBar",
  "Last bar": "guide.endBar",
  "Count-in bars": "guide.labelCountIn",
  "Beat value": "guide.meterUnit",
  Beats: "guide.meterBeats",
  "Tap tempo": "common.proMetronomeTap",
  "Follow System": "settings.autoLabel",
  "Export format": "settings.exportBackup",
  "Save and use": "common.customSampleUseRecording",
  "Drum volume": "guide.labelPatternVolume",
  "BGM volume": "guide.labelVolume",
  "Meter / Time Signature": "guide.barMeter",
  "Cross-stick": "guide.toolCrossStick",
  "Ride bell": "guide.toolRideBell",
  "Pedal hi-hat": "guide.toolHiHatPedal",
  "Half-open hi-hat": "guide.toolHiHatHalf",
  "Cymbal choke": "guide.toolChoke",
};

const english = metadata.translations.en;
const translations = {};
for (const { code } of metadata.languages) {
  if (code === "en" || code === "zh-CN") continue;
  const locale = metadata.translations[code];
  const words = {};
  for (const section of ["common", "settings", "guide"]) {
    for (const [key, value] of Object.entries(english[section])) {
      if (/^(tail|overlay)/.test(key) || typeof value !== "string" || value.includes("{") || value.length > 62) continue;
      const localized = locale[section][key];
      if (typeof localized === "string" && localized && localized !== value) words[value] = localized;
    }
  }
  for (const [key, mapping] of Object.entries(aliases)) {
    const [section, name] = mapping.split(".");
    const translated = locale[section][name];
    if (typeof translated !== "string") throw new Error(`Missing ${code} ${mapping}`);
    words[key] = translated;
  }
  for (const [key, value] of Object.entries(locale.settings)) {
    if (key.startsWith("drumKit-") && typeof value === "string") words[key] = value;
  }
  translations[code] = words;
}
const localesDir = resolve(studio, "web/src/workbench/i18n/locales");
await mkdir(localesDir, { recursive: true });
for (const [locale, values] of Object.entries(translations)) {
  await writeFile(resolve(localesDir, `${locale}.json`), JSON.stringify(values, null, 2) + "\n");
}
