import { ALL_DRUMS, getDrumLaneColor } from "../types/pattern";

/** Exact 7-color preset palette aligned with Drummer 1.8.7 (`DrumBalance.swift`). */
export const DRUM_COLOR_PALETTE = [
  "#fb923c", // 0: Orange (China default)
  "#34d399", // 1: Emerald (Crash 1/2 default)
  "#60a5fa", // 2: Blue (Hi-Hat Open/Closed default)
  "#f87171", // 3: Red (Ride default)
  "#facc15", // 4: Yellow (Tom 1/2/3 default)
  "#22d3ee", // 5: Cyan (Snare default)
  "#a78bfa", // 6: Purple (Kick default)
] as const;

export const DRUM_COLOR_LABELS: ReadonlyArray<{ zh: string; en: string }> = [
  { zh: "橙色", en: "Orange" },
  { zh: "翠绿", en: "Emerald" },
  { zh: "天蓝", en: "Blue" },
  { zh: "珊瑚红", en: "Red" },
  { zh: "明黄", en: "Yellow" },
  { zh: "青色", en: "Cyan" },
  { zh: "紫罗兰", en: "Purple" },
];

export const DEFAULT_DRUM_COLOR_INDEX: Record<string, number> = {
  China: 0,
  "Crash 1": 1,
  "Crash 2": 1,
  "Hi-Hat Open": 2,
  "Hi-Hat Closed": 2,
  Ride: 3,
  "Tom 1": 4,
  "Tom 2": 4,
  Snare: 5,
  "Tom 3": 4,
  Kick: 6,
};

export interface DrumMixEntry {
  /** Linear percentage: 0–200 in steps of 5 (100 = default, 0 = mute). */
  volume: number;
  /** Preset palette index 0..6, or -1 for default drum color. */
  color: number;
}

export type DrumMixMap = Record<string, DrumMixEntry>;

export const DRUM_VOLUME_MIN = 0;
export const DRUM_VOLUME_MAX = 200;
export const DRUM_VOLUME_STEP = 5;
export const DRUM_VOLUME_DEFAULT = 100;

export function clampDrumVolume(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DRUM_VOLUME_DEFAULT;
  const snapped = Math.round(value / DRUM_VOLUME_STEP) * DRUM_VOLUME_STEP;
  return Math.max(DRUM_VOLUME_MIN, Math.min(DRUM_VOLUME_MAX, snapped));
}

export function sanitizeDrumMix(value: unknown): DrumMixMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const data = value as Record<string, { volume?: unknown; color?: unknown }>;
  const out: DrumMixMap = {};
  for (const drum of ALL_DRUMS) {
    const entry = data[drum];
    if (!entry || typeof entry !== "object") continue;
    const rawVol = entry.volume;
    const volume =
      typeof rawVol === "number" &&
      Number.isInteger(rawVol) &&
      rawVol >= DRUM_VOLUME_MIN &&
      rawVol <= DRUM_VOLUME_MAX &&
      rawVol % DRUM_VOLUME_STEP === 0
        ? rawVol
        : DRUM_VOLUME_DEFAULT;
    const rawCol = entry.color;
    const defaultIdx = DEFAULT_DRUM_COLOR_INDEX[drum] ?? 1;
    const color =
      typeof rawCol === "number" &&
      Number.isInteger(rawCol) &&
      rawCol >= 0 &&
      rawCol < DRUM_COLOR_PALETTE.length &&
      rawCol !== defaultIdx
        ? rawCol
        : -1;
    if (volume !== DRUM_VOLUME_DEFAULT || color !== -1) {
      out[drum] = { volume, color };
    }
  }
  return out;
}

export function getDrumVolumePercent(mix: DrumMixMap | undefined, drum: string): number {
  const v = mix?.[drum]?.volume;
  return typeof v === "number" && Number.isFinite(v) ? clampDrumVolume(v) : DRUM_VOLUME_DEFAULT;
}

export function getDrumVolumeGain(mix: DrumMixMap | undefined, drum: string): number {
  return getDrumVolumePercent(mix, drum) / 100;
}

export function getDrumColorIndex(mix: DrumMixMap | undefined, drum: string): number {
  const c = mix?.[drum]?.color;
  if (typeof c === "number" && Number.isInteger(c) && c >= 0 && c < DRUM_COLOR_PALETTE.length) {
    return c;
  }
  return DEFAULT_DRUM_COLOR_INDEX[drum] ?? 1;
}

export function getDrumColor(mix: DrumMixMap | undefined, drum: string): string {
  const c = mix?.[drum]?.color;
  if (typeof c === "number" && Number.isInteger(c) && c >= 0 && c < DRUM_COLOR_PALETTE.length) {
    return DRUM_COLOR_PALETTE[c];
  }
  return getDrumLaneColor(drum);
}

export function updateDrumMixEntry(
  mix: DrumMixMap,
  drum: string,
  patch: Partial<DrumMixEntry>,
): DrumMixMap {
  const curVol = getDrumVolumePercent(mix, drum);
  const curColor = mix[drum]?.color ?? -1;
  const nextVol = patch.volume !== undefined ? clampDrumVolume(patch.volume) : curVol;
  const defaultIdx = DEFAULT_DRUM_COLOR_INDEX[drum] ?? 1;
  let nextColor = patch.color !== undefined ? patch.color : curColor;
  if (
    !Number.isInteger(nextColor) ||
    nextColor < 0 ||
    nextColor >= DRUM_COLOR_PALETTE.length ||
    nextColor === defaultIdx
  ) {
    nextColor = -1;
  }
  const next = { ...mix };
  if (nextVol === DRUM_VOLUME_DEFAULT && nextColor === -1) {
    delete next[drum];
  } else {
    next[drum] = { volume: nextVol, color: nextColor };
  }
  return next;
}
