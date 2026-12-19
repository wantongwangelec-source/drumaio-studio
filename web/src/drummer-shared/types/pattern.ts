/**
 * Core drum score types aligned 1:1 with the Drumaio/Drummer client data model.
 * Desktop adds optional "China" support while keeping the 10-drum canonical order.
 */

export type StandardDrumType =
  | "Crash 1"
  | "Crash 2"
  | "Hi-Hat Open"
  | "Hi-Hat Closed"
  | "Ride"
  | "Tom 1"
  | "Tom 2"
  | "Snare"
  | "Tom 3"
  | "Kick";

export type DrumType = "China" | StandardDrumType | (string & {});

export const STANDARD_DRUMS: StandardDrumType[] = [
  "Crash 1",
  "Crash 2",
  "Hi-Hat Open",
  "Hi-Hat Closed",
  "Ride",
  "Tom 1",
  "Tom 2",
  "Snare",
  "Tom 3",
  "Kick",
];

export const ALL_DRUMS: DrumType[] = [
  "China",
  ...STANDARD_DRUMS,
];

export const DRUM_KITS = [
  "rock",
  "rock-studio",
  "rock-metal",
  "jazz",
  "jazz-brush",
  "jazz-club",
  "vintage",
  "funk",
] as const;

export type DrumKitId = (typeof DRUM_KITS)[number];

export function isDrumKitId(value: unknown): value is DrumKitId {
  return typeof value === "string" && (DRUM_KITS as readonly string[]).includes(value);
}

export const DRUM_KIT_LABELS: Record<DrumKitId, { zh: string; en: string }> = {
  rock: { zh: "Classic Rock 经典摇滚", en: "Classic Rock" },
  "rock-studio": { zh: "Studio Rock 录音室摇滚", en: "Studio Rock" },
  "rock-metal": { zh: "Heavy Rock 重型摇滚", en: "Heavy Rock" },
  jazz: { zh: "Classic Jazz 经典爵士", en: "Classic Jazz" },
  "jazz-brush": { zh: "Brush Jazz 鼓刷爵士", en: "Brush Jazz" },
  "jazz-club": { zh: "Club Jazz 俱乐部爵士", en: "Club Jazz" },
  vintage: { zh: "Vintage 复古套鼓", en: "Vintage" },
  funk: { zh: "Funk 放克律动", en: "Funk" },
};

/** Exact Drummer per-drum lane colors aligned with MobileCanvas/Grid. */
export const DRUM_LANE_COLORS: Record<string, string> = {
  China: "#fb923c",
  "Crash 1": "#34d399",
  "Crash 2": "#34d399",
  "Hi-Hat Open": "#60a5fa",
  "Hi-Hat Closed": "#60a5fa",
  Ride: "#f87171",
  "Tom 1": "#facc15",
  "Tom 2": "#facc15",
  Snare: "#22d3ee",
  "Tom 3": "#facc15",
  Kick: "#a78bfa",
};

export function getDrumLaneColor(drum: string): string {
  return DRUM_LANE_COLORS[drum] || "#34d399";
}

export const DRUM_SHORT_LABELS: Record<string, string> = {
  China: "CH",
  "Crash 1": "CR1",
  "Crash 2": "CR2",
  "Hi-Hat Open": "HHO",
  "Hi-Hat Closed": "HHC",
  Ride: "RD",
  "Tom 1": "T1",
  "Tom 2": "T2",
  Snare: "SD",
  "Tom 3": "T3",
  Kick: "BD",
};

export function getDrumShortLabel(drum: string): string {
  return DRUM_SHORT_LABELS[drum] || drum;
}

/**
 * Row tone alternation matching drummer's Grid.tsx:
 * Hi-Hat & Tom families use alt-tone (0.5 opacity base pad) so adjacent drum groups stand apart.
 */
export function isRowToneAlt(drum: string): boolean {
  return (
    drum === "Hi-Hat Open" ||
    drum === "Hi-Hat Closed" ||
    drum === "Tom 1" ||
    drum === "Tom 2" ||
    drum === "Tom 3"
  );
}

export type TimeSignature = [number, number];
export type LoopRange = [number, number];

export interface SourceTempo {
  bpm: number;
  /** Drummer and DMO store these bar keys zero-based. */
  barBpmOverrides?: Record<string, number>;
}

// Cell states (0..14) matching drummer/src/types/index.ts verbatim:
// 0=off, 1=normal 16th, 2=ghost, 3=grace/flam
// 4=double 32nd, 5=first 32nd, 6=second 32nd
// 7=ghost double 32nd, 8=ghost first 32nd, 9=ghost second 32nd
// 10=accent 16th, 11=accent double 32nd, 12=accent first 32nd, 13=accent second 32nd
// 14=roll
export type CellState =
  | 0
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14;

export const CELL_OFF = 0 as const;
export const CELL_NORMAL = 1 as const;
export const CELL_GHOST = 2 as const;
export const CELL_GRACE = 3 as const;
export const CELL_DOUBLE_32 = 4 as const;
export const CELL_FIRST_32 = 5 as const;
export const CELL_SECOND_32 = 6 as const;
export const CELL_GHOST_DOUBLE_32 = 7 as const;
export const CELL_GHOST_FIRST_32 = 8 as const;
export const CELL_GHOST_SECOND_32 = 9 as const;
export const CELL_ACCENT = 10 as const;
export const CELL_ACCENT_DOUBLE_32 = 11 as const;
export const CELL_ACCENT_FIRST_32 = 12 as const;
export const CELL_ACCENT_SECOND_32 = 13 as const;
export const CELL_ROLL = 14 as const;

export type TupletHitKind = 1 | 2 | 3; // 1=normal, 2=ghost, 3=accent

export type Hand = "R" | "L" | "r" | "l";
export type BarSticking = Record<string, string>;

export interface PatternTupletHit {
  slot: number;
  drums: Record<string, TupletHitKind>;
  /** Ordinary hits (kind=1) with a preceding flam, independent of sticking annotations. */
  graceDrums?: string[];
  sticking?: Record<string, Hand>;
}

export interface PatternTuplet {
  start: number;
  len: number;
  count: number;
  rows?: string[];
  hits: PatternTupletHit[];
  beat?: number; // legacy support
}

export type DynamicsMode = "cresc" | "dim";

export interface PatternDynamics {
  start: number;
  len: number;
  mode: DynamicsMode;
  rows?: string[];
}

export const SUBDIVISIONS_PER_BEAT = 4;

/** Reorder drums & grid rows into canonical Drummer display order (China first, Kick last). */
export function canonicalizeDrumOrder(
  drums: string[],
  grid: CellState[][],
): { drums: string[]; grid: CellState[][] } {
  const rankOf = (drum: string): number => {
    const idx = (ALL_DRUMS as readonly string[]).indexOf(drum);
    return idx >= 0 ? idx : ALL_DRUMS.length;
  };
  const order = drums.map((drum, idx) => ({ drum, idx, rank: rankOf(drum) }));
  order.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
  return {
    drums: order.map((entry) => entry.drum),
    grid: order.map((entry) => grid[entry.idx] || []),
  };
}
