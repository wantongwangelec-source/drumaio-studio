import {
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_FIRST_32,
  CELL_ACCENT_SECOND_32,
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_GHOST,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_FIRST_32,
  CELL_GHOST_SECOND_32,
  CELL_GRACE,
  CELL_OFF,
  CELL_ROLL,
  CELL_SECOND_32,
  type CellState,
  type PatternTuplet,
} from "../types/pattern";
import { tupletRangeOf } from "./specialNotes";
import { techniqueKey, type CellTechniques, type DrumTechnique } from "../domain/techniques";

export const DRUM_TO_VEXFLOW: Record<string, { keys: string[]; isLowerVoice: boolean }> = {
  China: { keys: ["c/6/x"], isLowerVoice: false },
  "Crash 1": { keys: ["b/5/x"], isLowerVoice: false },
  "Crash 2": { keys: ["a/5/x"], isLowerVoice: false },
  "Hi-Hat Open": { keys: ["g/5/x"], isLowerVoice: false },
  "Hi-Hat Closed": { keys: ["g/5/x"], isLowerVoice: false },
  Ride: { keys: ["f/5/x"], isLowerVoice: false },
  "Tom 1": { keys: ["e/5"], isLowerVoice: false },
  "Tom 2": { keys: ["d/5"], isLowerVoice: false },
  Snare: { keys: ["c/5"], isLowerVoice: false },
  "Tom 3": { keys: ["a/4"], isLowerVoice: false },
  Kick: { keys: ["f/4"], isLowerVoice: true },
};

export interface VexflowDurationToken {
  base: number;
  dots: number;
  units32: number;
}

const NOTE_TOKENS: VexflowDurationToken[] = [
  { base: 1, dots: 0, units32: 32 },
  { base: 2, dots: 1, units32: 24 },
  { base: 2, dots: 0, units32: 16 },
  { base: 4, dots: 1, units32: 12 },
  { base: 4, dots: 0, units32: 8 },
  // Matches Drummer: a solo second-32nd hit on a beat fills the remaining 7 units cleanly without a stray 32nd rest.
  { base: 8, dots: 2, units32: 7 },
  { base: 8, dots: 1, units32: 6 },
  { base: 8, dots: 0, units32: 4 },
  { base: 16, dots: 1, units32: 3 },
  { base: 16, dots: 0, units32: 2 },
  { base: 32, dots: 0, units32: 1 },
];

const REST_TOKENS: VexflowDurationToken[] = [
  { base: 4, dots: 0, units32: 8 },
  { base: 8, dots: 0, units32: 4 },
  { base: 16, dots: 0, units32: 2 },
  { base: 32, dots: 0, units32: 1 },
];

export function pickLargestDurationToken(gapUnits32: number): VexflowDurationToken {
  return NOTE_TOKENS.find((t) => t.units32 <= gapUnits32) ?? { base: 32, dots: 0, units32: 1 };
}

export function splitGapIntoDurationTokens(gapUnits32: number): VexflowDurationToken[] {
  const out: VexflowDurationToken[] = [];
  let rem = gapUnits32;
  while (rem > 0) {
    const token = REST_TOKENS.find((t) => t.units32 <= rem);
    if (!token) break;
    out.push(token);
    rem -= token.units32;
  }
  return out;
}

export type VexflowNoteKind = "normal" | "ghost" | "accent" | "roll";

export interface VexflowNoteEvent {
  subdivision: number;
  subPosition: 0 | 1;
  drums: { drum: string; cellState: CellState; kind: VexflowNoteKind; technique?: DrumTechnique }[];
  is32nd: boolean;
  kind: VexflowNoteKind;
  graceDrums?: { drum: string; cellState: CellState }[];
  tupletSentinel?: boolean;
}

export interface TimelineItem {
  type: "note" | "rest";
  startUnits32: number;
  duration: VexflowDurationToken;
  event?: VexflowNoteEvent;
}

export function gridToVexflowEvents(
  barGrid: CellState[][],
  drums: string[],
  cellTechniques?: CellTechniques,
): { upper: VexflowNoteEvent[]; lower: VexflowNoteEvent[] } {
  const upper: VexflowNoteEvent[] = [];
  const lower: VexflowNoteEvent[] = [];
  const cpb = barGrid[0]?.length || 16;

  const mkBucket = () => ({
    normal: [] as { drum: string; cellState: CellState; kind: VexflowNoteKind }[],
    ghost: [] as { drum: string; cellState: CellState; kind: VexflowNoteKind }[],
    accent: [] as { drum: string; cellState: CellState; kind: VexflowNoteKind }[],
    grace: [] as { drum: string; cellState: CellState }[],
    roll: [] as { drum: string; cellState: CellState; kind: VexflowNoteKind }[],
  });

  for (let sub = 0; sub < cpb; sub++) {
    const up = { 0: mkBucket(), 1: mkBucket() };
    const lo = { 0: mkBucket(), 1: mkBucket() };
    let has32U = false;
    let has32L = false;

    drums.forEach((drum, di) => {
      const cs = (barGrid[di]?.[sub] ?? 0) as CellState;
      if (cs === CELL_OFF) return;
      const spec = DRUM_TO_VEXFLOW[drum];
      if (!spec) return;
      const isLower = spec.isLowerVoice || cellTechniques?.[techniqueKey(drum, sub)] === "hihat-pedal";
      const target = isLower ? lo : up;
      const mark32 = () => {
        if (isLower) has32L = true;
        else has32U = true;
      };

      switch (cs) {
        case CELL_GHOST:
          target[0].ghost.push({ drum, cellState: cs, kind: "ghost" });
          break;
        case CELL_GRACE:
          target[0].grace.push({ drum, cellState: cs });
          target[0].normal.push({ drum, cellState: cs, kind: "normal" });
          break;
        case CELL_ACCENT:
          target[0].accent.push({ drum, cellState: cs, kind: "accent" });
          break;
        case CELL_ROLL:
          target[0].roll.push({ drum, cellState: cs, kind: "roll" });
          break;
        case CELL_DOUBLE_32:
          mark32();
          target[0].normal.push({ drum, cellState: cs, kind: "normal" });
          target[1].normal.push({ drum, cellState: cs, kind: "normal" });
          break;
        case CELL_FIRST_32:
          mark32();
          target[0].normal.push({ drum, cellState: cs, kind: "normal" });
          break;
        case CELL_SECOND_32:
          mark32();
          target[1].normal.push({ drum, cellState: cs, kind: "normal" });
          break;
        case CELL_GHOST_DOUBLE_32:
          mark32();
          target[0].ghost.push({ drum, cellState: cs, kind: "ghost" });
          target[1].ghost.push({ drum, cellState: cs, kind: "ghost" });
          break;
        case CELL_GHOST_FIRST_32:
          mark32();
          target[0].ghost.push({ drum, cellState: cs, kind: "ghost" });
          break;
        case CELL_GHOST_SECOND_32:
          mark32();
          target[1].ghost.push({ drum, cellState: cs, kind: "ghost" });
          break;
        case CELL_ACCENT_DOUBLE_32:
          mark32();
          target[0].accent.push({ drum, cellState: cs, kind: "accent" });
          target[1].accent.push({ drum, cellState: cs, kind: "accent" });
          break;
        case CELL_ACCENT_FIRST_32:
          mark32();
          target[0].accent.push({ drum, cellState: cs, kind: "accent" });
          break;
        case CELL_ACCENT_SECOND_32:
          mark32();
          target[1].accent.push({ drum, cellState: cs, kind: "accent" });
          break;
        default:
          target[0].normal.push({ drum, cellState: cs, kind: "normal" });
          break;
      }
    });

    const flush = (
      slots: { 0: ReturnType<typeof mkBucket>; 1: ReturnType<typeof mkBucket> },
      is32: boolean,
      out: VexflowNoteEvent[],
    ) => {
      ([0, 1] as const).forEach((pos) => {
        const b = slots[pos];
        const all = [...b.accent, ...b.normal, ...b.ghost, ...b.roll];
        if (!all.length) return;
        const kind: VexflowNoteKind = b.roll.length
          ? "roll"
          : b.accent.length
            ? "accent"
            : b.normal.length
              ? "normal"
              : "ghost";
        out.push({
          subdivision: sub,
          subPosition: pos,
          drums: cellTechniques ? all.map((d) => ({ ...d, technique: cellTechniques[techniqueKey(d.drum, sub)] })) : all,
          is32nd: is32,
          kind,
          graceDrums: b.grace.length ? b.grace : undefined,
        });
      });
    };

    flush(up, has32U, upper);
    flush(lo, has32L, lower);
  }

  return { upper, lower };
}

export function prepareTupletGrid(
  barGrid: CellState[][],
  drums: string[],
  tuplets: PatternTuplet[] | undefined,
): CellState[][] {
  const copy = barGrid.map((row) => [...row]);
  if (!tuplets?.length) return copy;
  const cpb = copy[0]?.length || 16;
  for (const t of tuplets) {
    const r = tupletRangeOf(t, cpb);
    if (!r) continue;
    drums.forEach((drum, di) => {
      if (t.rows?.length && !t.rows.includes(drum)) return;
      for (let c = r.start; c < r.start + r.len; c++) {
        if (copy[di]) copy[di][c] = CELL_OFF;
      }
    });
  }
  return copy;
}

export function tupletNotationSpec(
  count: number,
  spanCells: number,
): { duration: string; notesOccupied: number } {
  const spanUnits32 = spanCells * 2;
  // Choose the largest standard note unit whose natural slot count < count (or closest power-of-2)
  const candidates = [
    { duration: "1", unit32: 32 },
    { duration: "2", unit32: 16 },
    { duration: "4", unit32: 8 },
    { duration: "8", unit32: 4 },
    { duration: "16", unit32: 2 },
    { duration: "32", unit32: 1 },
    { duration: "64", unit32: 0.5 },
  ];
  const exact = candidates.find(({ unit32 }) => spanUnits32 === count * unit32);
  if (exact) return { duration: exact.duration, notesOccupied: count };
  for (const c of candidates) {
    const occ = spanUnits32 / c.unit32;
    if (Number.isInteger(occ) && occ >= 1 && occ < count && count <= occ * 2) {
      return { duration: c.duration, notesOccupied: occ };
    }
  }
  if (count <= 3 && spanCells >= 4) return { duration: "8", notesOccupied: Math.max(2, Math.floor(spanCells / 2)) };
  return { duration: "16", notesOccupied: Math.max(1, spanCells) };
}

export function buildVoiceTimeline(
  events: VexflowNoteEvent[],
  cpb: number,
  blockedCells?: Set<number>,
  /**
   * The meter's note value (4 in x/4, 8 in x/8). Rests and note spans break on beats, and a beat
   * is `16 / beatValue` cells wide — 4 cells in 4/4 but only 2 in 6/8.
   */
  beatValue = 4,
): TimelineItem[] {
  const totalUnits32 = cpb * 2;
  // One beat in 32nd units: a sixteenth cell is 2 units, and a beat is 16 / beatValue cells —
  // 8 units (4 cells) in 4/4, 4 units (2 cells) in 6/8.
  const beatUnits32 = Math.max(2, (16 / beatValue) * 2);
  const beatOf = (units32: number) => Math.floor(units32 / beatUnits32);
  const beatEnd = (units32: number) => Math.min(totalUnits32, (beatOf(units32) + 1) * beatUnits32);
  const items: TimelineItem[] = [];
  const sorted = [...events].sort(
    (a, b) => a.subdivision * 2 + a.subPosition - (b.subdivision * 2 + b.subPosition),
  );

  let cursor = 0;
  const pushRest = (from: number, to: number) => {
    let pos = from;
    while (pos < to) {
      let boundary = Math.min(to, beatEnd(pos));
      if (blockedCells?.size) {
        const blocked = blockedCells.has(Math.floor(pos / 2));
        for (let cell = Math.floor(pos / 2) + 1; cell * 2 < boundary; cell++) {
          if (blockedCells.has(cell) !== blocked) {
            boundary = cell * 2;
            break;
          }
        }
      }
      for (const tok of splitGapIntoDurationTokens(boundary - pos)) {
        items.push({ type: "rest", startUnits32: pos, duration: tok });
        pos += tok.units32;
      }
    }
  };

  for (let i = 0; i < sorted.length; i++) {
    const ev = sorted[i];
    const start = ev.subdivision * 2 + ev.subPosition;
    if (start > cursor) pushRest(cursor, start);
    const nextStart =
      i + 1 < sorted.length
        ? sorted[i + 1].subdivision * 2 + sorted[i + 1].subPosition
        : totalUnits32;
    let boundary = Math.min(nextStart, beatEnd(start));
    if (blockedCells?.size) {
      for (let u = start + 1; u < boundary; u++) {
        if (blockedCells.has(Math.floor(u / 2))) {
          boundary = u;
          break;
        }
      }
    }
    const maxSpan = Math.max(1, boundary - start);
    const tok = pickLargestDurationToken(maxSpan);
    items.push({ type: "note", startUnits32: start, duration: tok, event: ev });
    cursor = start + tok.units32;
  }
  if (cursor < totalUnits32) pushRest(cursor, totalUnits32);
  return items;
}
