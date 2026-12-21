import {
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_SECOND_32,
  CELL_DOUBLE_32,
  CELL_GHOST,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_SECOND_32,
  CELL_GRACE,
  CELL_NORMAL,
  CELL_OFF,
  CELL_SECOND_32,
  type BarSticking,
  type CellState,
  type Hand,
  type PatternTuplet,
  type TupletHitKind,
} from "../../drummer-shared/types/pattern";
import { tupletRangeOf } from "../../drummer-shared/utils/specialNotes";
import { canHaveSticking } from "../../drummer-shared/domain/sticking";
import type { SongPayload } from "../api/client";

/**
 * Exact quarter-note twelfths (1/12 beat) within a 4-cell beat under `shuffle-8`:
 * cell 0: 0, 1/6 (0, 2); cell 1: 1/3, 1/2 (4, 6);
 * cell 2: 2/3, 3/4 (8, 9); cell 3: 5/6, 11/12 (10, 11).
 */
const SHUFFLE_TWELFTH_TO_CELL: Record<number, { rel: number; half: 0 | 1 }> = {
  0: { rel: 0, half: 0 },
  2: { rel: 0, half: 1 },
  4: { rel: 1, half: 0 },
  6: { rel: 1, half: 1 },
  8: { rel: 2, half: 0 },
  9: { rel: 2, half: 1 },
  10: { rel: 3, half: 0 },
  11: { rel: 3, half: 1 },
};

export interface ShuffleCollapsePatch {
  gridWrites: Array<{ di: number; cellIdx: number; state: CellState }>;
  stickingWrites: Record<string, string>;
}

interface PendingHalf {
  kind: TupletHitKind;
  grace: boolean;
  hand?: Hand;
}

function encodeCellState(first?: PendingHalf, second?: PendingHalf): CellState | null {
  if (first && second) {
    if (first.grace || second.grace || first.kind !== second.kind) return null;
    if (first.kind === 2) return CELL_GHOST_DOUBLE_32;
    if (first.kind === 3) return CELL_ACCENT_DOUBLE_32;
    return CELL_DOUBLE_32;
  }
  if (first) {
    if (first.grace) {
      return first.kind === 1 ? CELL_GRACE : null;
    }
    if (first.kind === 2) return CELL_GHOST;
    if (first.kind === 3) return CELL_ACCENT;
    return CELL_NORMAL;
  }
  if (second) {
    if (second.grace) return null;
    if (second.kind === 2) return CELL_GHOST_SECOND_32;
    if (second.kind === 3) return CELL_ACCENT_SECOND_32;
    return CELL_SECOND_32;
  }
  return CELL_OFF;
}

function encodeSticking(drum: string, first?: PendingHalf, second?: PendingHalf): string | undefined {
  if (!canHaveSticking(drum)) return undefined;
  const h0 = first?.hand;
  const h1 = second?.hand;
  if (!h0 && !h1) return undefined;
  if (first && second) {
    return `${h0 ?? "-"}${h1 ?? "-"}`;
  }
  if (second) {
    return `-${h1}`;
  }
  return h0;
}

/**
 * Attempt to fold one tuplet losslessly onto `shuffle-8` straight grid cells using exact
 * integer arithmetic in twelfths of a quarter note. Returns `null` if any hit cannot be
 * represented without rounding or losing annotations/collisions.
 */
export function tryCollapseTupletToShuffle(
  tuplet: PatternTuplet,
  grid: CellState[][],
  drums: string[],
  barIdx: number,
  cpb: number,
  existingSticking?: BarSticking,
): ShuffleCollapsePatch | null {
  const range = tupletRangeOf(tuplet, cpb);
  if (!range || tuplet.count < 2) return null;
  if (range.start % 4 !== 0 || (range.len !== 4 && range.len !== 2)) return null;

  const grouped = new Map<string, { di: number; drum: string; cell: number; first?: PendingHalf; second?: PendingHalf }>();

  for (const hit of tuplet.hits || []) {
    if (!Number.isInteger(hit.slot) || hit.slot < 0 || hit.slot >= tuplet.count) return null;
    const numerator = hit.slot * range.len * 3;
    if (numerator % tuplet.count !== 0) return null;
    const twelfths = numerator / tuplet.count;
    const mapped = SHUFFLE_TWELFTH_TO_CELL[twelfths];
    if (!mapped || mapped.rel >= range.len) return null;
    const cell = range.start + mapped.rel;

    for (const [drum, kind] of Object.entries(hit.drums || {})) {
      if (!kind) continue;
      const di = drums.indexOf(drum);
      if (di < 0) return null;
      const cellIdx = barIdx * cpb + cell;
      if ((grid[di]?.[cellIdx] ?? CELL_OFF) !== CELL_OFF) return null;

      const key = `${drum}:${cell}`;
      let entry = grouped.get(key);
      if (!entry) {
        entry = { di, drum, cell };
        grouped.set(key, entry);
      }
      const isGrace = kind === 1 && Boolean(hit.graceDrums?.includes(drum));
      const hand = hit.sticking?.[drum];
      const halfEntry: PendingHalf = { kind, grace: isGrace, ...(hand ? { hand } : {}) };
      if (mapped.half === 0) {
        if (entry.first) return null;
        entry.first = halfEntry;
      } else {
        if (entry.second) return null;
        entry.second = halfEntry;
      }
    }
  }

  const gridWrites: ShuffleCollapsePatch["gridWrites"] = [];
  const stickingWrites: Record<string, string> = {};
  for (const [key, entry] of grouped) {
    const state = encodeCellState(entry.first, entry.second);
    if (state === null || state === CELL_OFF) return null;
    gridWrites.push({ di: entry.di, cellIdx: barIdx * cpb + entry.cell, state });
    const handMask = encodeSticking(entry.drum, entry.first, entry.second);
    if (handMask) {
      if (existingSticking?.[key] !== undefined && existingSticking[key] !== handMask) {
        return null;
      }
      stickingWrites[key] = handMask;
    }
  }

  return { gridWrites, stickingWrites };
}

/**
 * Collapse every shuffle-compatible tuplet across the song into `grooveFeel: "shuffle-8"`
 * grid cells, preserving incompatible tuplets untouched without rounding or dropping notes.
 */
export function collapseSongTupletsToShuffle(
  song: SongPayload,
): { song: SongPayload; collapsed: number; kept: number } {
  const nextGrid = song.grid.map((row) => [...row]);
  let collapsed = 0;
  let kept = 0;

  const nextBars = song.bars.map((bar, bi) => {
    const tuplets = bar.tuplets || [];
    if (tuplets.length === 0) return bar;
    const nextSticking: BarSticking = { ...(bar.sticking || {}) };
    const remaining: PatternTuplet[] = [];
    let barChanged = false;

    for (const tp of tuplets) {
      const plan = tryCollapseTupletToShuffle(tp, nextGrid, song.drums, bi, song.cellsPerBar, nextSticking);
      if (!plan) {
        remaining.push(tp);
        kept += 1;
        continue;
      }
      for (const write of plan.gridWrites) {
        nextGrid[write.di][write.cellIdx] = write.state;
      }
      Object.assign(nextSticking, plan.stickingWrites);
      collapsed += 1;
      barChanged = true;
    }

    if (!barChanged) return bar;
    const updated = { ...bar, tuplets: remaining };
    if (Object.keys(nextSticking).length > 0) updated.sticking = nextSticking;
    else delete updated.sticking;
    return updated;
  });

  return {
    song: {
      ...song,
      grooveFeel: "shuffle-8",
      grid: nextGrid,
      bars: nextBars,
    },
    collapsed,
    kept,
  };
}
