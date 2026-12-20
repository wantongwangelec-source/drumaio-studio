export type DrumStemId = "crash" | "hh" | "ride" | "toms" | "snare" | "kick";

export interface DrumStemTrackMeta {
  id: DrumStemId;
  zh: string;
  en: string;
  color: string;
}

/** Ordered top-to-bottom matching the drum grid rows. */
export const DRUM_STEM_TRACKS: readonly DrumStemTrackMeta[] = [
  { id: "crash", zh: "吊镲", en: "Crash", color: "#10b981" },
  { id: "hh", zh: "踩镲", en: "Hi-Hat", color: "#3b82f6" },
  { id: "ride", zh: "叮叮镲", en: "Ride", color: "#ef4444" },
  { id: "toms", zh: "桶鼓", en: "Toms", color: "#eab308" },
  { id: "snare", zh: "军鼓", en: "Snare", color: "#06b6d4" },
  { id: "kick", zh: "底鼓", en: "Kick", color: "#8b5cf6" },
];

export function offsetAfterDrag(offsetMs: number, pixels: number, width: number, seconds: number): number {
  return width > 0 ? Math.round(offsetMs + pixels * seconds * 1000 / width) : offsetMs;
}

export function decodePeakEnvelope(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function envelopePeaks(
  bins: Uint8Array,
  binsPerSecond: number,
  start: number,
  span: number,
  columns: number,
): number[] {
  const len = bins.length;
  return Array.from({ length: columns }, (_, i) => {
    const from = Math.max(0, Math.floor((start + i * span / columns) * binsPerSecond));
    const to = Math.min(len, Math.ceil((start + (i + 1) * span / columns) * binsPerSecond));
    let peak = 0;
    for (let idx = from; idx < to; idx++) {
      if (bins[idx] > peak) peak = bins[idx];
    }
    return peak / 255;
  });
}

export function waveformPeaks(
  audio: Pick<AudioBuffer, "sampleRate" | "numberOfChannels" | "getChannelData">,
  start: number, span: number, columns: number,
): number[] {
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  const rate = audio.sampleRate;
  const samples = channels[0]?.length ?? 0;
  return Array.from({ length: columns }, (_, i) => {
    const from = Math.max(0, Math.floor((start + i * span / columns) * rate));
    const to = Math.min(samples, Math.ceil((start + (i + 1) * span / columns) * rate));
    let peak = 0;
    for (const channel of channels) {
      for (let index = from; index < to; index++) peak = Math.max(peak, Math.abs(channel[index]));
    }
    return peak;
  });
}
