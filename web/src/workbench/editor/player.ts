/** Limits of the drummer the chart is for. Field names match `scripts/studio/score_check.py`. */
export interface Player {
  leftHanded: boolean;
  doublePedal: boolean;
  oneHandBpm: number;
  oneFootBpm: number;
  missing: string[];
}

export const DEFAULT_PLAYER: Player = { leftHanded: false, doublePedal: true, oneHandBpm: 125, oneFootBpm: 180, missing: [] };
export const OPTIONAL_PIECES = ["Tom 1", "Tom 2", "Tom 3", "Crash 1", "Crash 2", "China", "Ride"];

export function sanitizePlayer(value: unknown): Player {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<Player>;
  const bpm = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(60, Math.min(300, Math.round(v))) : fallback;
  return {
    leftHanded: raw.leftHanded === true,
    doublePedal: raw.doublePedal !== false,
    oneHandBpm: bpm(raw.oneHandBpm, DEFAULT_PLAYER.oneHandBpm),
    oneFootBpm: bpm(raw.oneFootBpm, DEFAULT_PLAYER.oneFootBpm),
    missing: Array.isArray(raw.missing) ? OPTIONAL_PIECES.filter((d) => raw.missing!.includes(d)) : [],
  };
}
