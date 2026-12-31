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
  CELL_NORMAL,
  CELL_OFF,
  CELL_SECOND_32,
  type BarSticking,
  type CellState,
  type PatternDynamics,
  type PatternTuplet,
  type TimeSignature,
  type LoopRange,
} from "../../drummer-shared/types/pattern";
import { gridStride, sameMeter } from "../../drummer-shared/domain/meter";
import type { CellTechniques } from "../../drummer-shared/domain/techniques";
import type { BarMeta, GrooveFeel, SongPayload } from "../api/client";
import { moveReview } from "./audioReview";
import type { SourceTempo } from "../audio/sourceTimeline";

export interface EditorSnapshot {
  grid: CellState[][];
  total: number;
  bpm: number;
  offsetMs: number;
  sourceTempo?: SourceTempo;
  grooveFeel?: GrooveFeel;
  /** The score's default meter and layout stride: a meter change re-flows both with the grid. */
  meter: TimeSignature;
  cellsPerBar: number;
  barBpm: Record<string, number>;
  bars: BarMeta[];
  dynamics: PatternDynamics[];
  systemBreaks: number[];
  sectionMarks?: Record<string, string>;
  layerReview?: Record<string, string>;
  audioReview?: Record<string, "kept" | "agent">;
  loopRange?: LoopRange;
  warnings?: string[];
  expertDecisions?: SongPayload["expertDecisions"];
}

export class BoundedHistory<T> {
  private past: T[] = [];
  private future: T[] = [];
  constructor(private readonly max = 80) {}

  push(snapshot: T): void {
    this.past.push(snapshot);
    if (this.past.length > this.max) this.past.shift();
    this.future = [];
  }

  undo(current: T): T | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    return prev;
  }

  redo(current: T): T | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }
}

/** Deep copy of tuplet groups: their row lists and per-hit drum maps are independent objects. */
export function cloneTuplets(tuplets: PatternTuplet[] | undefined): PatternTuplet[] | undefined {
  return tuplets?.map((t) => ({
    ...t,
    rows: t.rows ? [...t.rows] : undefined,
    hits: t.hits.map((h) => ({
      slot: h.slot,
      drums: { ...h.drums },
      ...(h.graceDrums?.length ? { graceDrums: [...h.graceDrums] } : {}),
      ...(h.sticking ? { sticking: { ...h.sticking } } : {}),
    })),
  }));
}

export function cloneSnapshot(s: EditorSnapshot): EditorSnapshot {
  return {
    grid: s.grid.map((row) => [...row]),
    total: s.total,
    bpm: s.bpm,
    offsetMs: s.offsetMs,
    sourceTempo: s.sourceTempo && { ...s.sourceTempo, barBpmOverrides: { ...s.sourceTempo.barBpmOverrides } },
    grooveFeel: s.grooveFeel,
    meter: [s.meter[0], s.meter[1]],
    cellsPerBar: s.cellsPerBar,
    barBpm: { ...s.barBpm },
    bars: s.bars.map((b) => ({
      ...b,
      tuplets: cloneTuplets(b.tuplets),
      cellTechniques: b.cellTechniques && { ...b.cellTechniques },
      sticking: b.sticking && { ...b.sticking },
    })),
    dynamics: s.dynamics.map((d) => ({ ...d, rows: d.rows ? [...d.rows] : undefined })),
    systemBreaks: [...s.systemBreaks],
    sectionMarks: { ...s.sectionMarks },
    layerReview: { ...s.layerReview },
    audioReview: { ...s.audioReview },
    loopRange: s.loopRange && [...s.loopRange],
    ...(s.warnings ? { warnings: [...s.warnings] } : {}),
    ...(s.expertDecisions ? { expertDecisions: { ...s.expertDecisions } } : {}),
  };
}

/**
 * Compute cumulative start time (in seconds) of each bar.
 * Note: `barBpm` uses 1-based bar number keys ("1", "2", ...) matching scripts/omr_studio.py.
 */
export function computeBarStarts(
  totalBars: number,
  globalBpm: number,
  barBpm: Record<string, number>,
  beatsPerBar: number,
  /**
   * Real sixteenth cells of each bar (drummer's fixed-sixteenth model). Bars are laid out with one
   * stride, but a 6/8 bar holds 12 cells and lasts three quarter notes regardless of the stride.
   * Omitted, every bar is `beatsPerBar` quarter notes long as before.
   */
  barCells?: readonly number[],
): number[] {
  const starts: number[] = [];
  let acc = 0;
  for (let b = 0; b < totalBars; b++) {
    starts.push(acc);
    const bpm = Math.max(20, Number(barBpm[String(b + 1)] || globalBpm || 120));
    const quarters = barCells?.[b] !== undefined ? barCells[b] / 4 : beatsPerBar;
    acc += (quarters * 60) / bpm;
  }
  starts.push(acc);
  return starts;
}

export function locateTimeCell(
  timeSec: number,
  barStarts: number[],
  cellsPerBar: number,
  /** Real cells of each bar; a padded bar's last real cell absorbs the padding time. */
  barCells?: readonly number[],
): { barIndex: number; cellIndex: number } {
  const totalBars = Math.max(1, barStarts.length - 1);
  if (timeSec <= 0) return { barIndex: 0, cellIndex: 0 };
  for (let b = 0; b < totalBars; b++) {
    if (timeSec < barStarts[b + 1] || b === totalBars - 1) {
      const dur = Math.max(0.01, barStarts[b + 1] - barStarts[b]);
      const frac = Math.min(0.9999, Math.max(0, (timeSec - barStarts[b]) / dur));
      const cells = barCells?.[b] ?? cellsPerBar;
      return { barIndex: b, cellIndex: Math.min(cells - 1, Math.floor(frac * cells)) };
    }
  }
  return { barIndex: 0, cellIndex: 0 };
}

export function timeForBarCell(
  barIndex: number,
  cellIndex: number,
  barStarts: number[],
  cellsPerBar: number,
  /** Real cells of each bar, so cell 12 of a 6/8 bar is its end, not three quarters of the way. */
  barCells?: readonly number[],
): number {
  const totalBars = Math.max(1, barStarts.length - 1);
  const bi = Math.max(0, Math.min(totalBars - 1, barIndex));
  const dur = Math.max(0.01, barStarts[bi + 1] - barStarts[bi]);
  const cells = Math.max(1, barCells?.[bi] ?? cellsPerBar);
  return barStarts[bi] + (Math.min(cellIndex, cells) / cells) * dur;
}

function repackBarStride(song: SongPayload): SongPayload {
  const previous = song.cellsPerBar;
  const next = gridStride(song);
  if (next === previous) return song;
  const grid = song.grid.map((row) => song.bars.flatMap((_, bar) => {
    const slice = row.slice(bar * previous, bar * previous + Math.min(previous, next));
    return [...slice, ...Array<CellState>(Math.max(0, next - previous)).fill(CELL_OFF)];
  }));
  const point = (at: number) => Math.floor(at / previous) * next + Math.min(at % previous, next);
  const dynamics = song.dynamics.flatMap((entry) => {
    const start = point(entry.start);
    const len = point(entry.start + entry.len) - start;
    return len ? [{ ...entry, start, len }] : [];
  });
  return { ...song, grid, cellsPerBar: next, dynamics };
}

export function insertBarAt(
  song: SongPayload,
  insertIndex0Based: number,
  insertedRows?: CellState[][],
  source?: BarMeta,
): SongPayload {
  const cpb = song.cellsPerBar;
  const clampedIdx = Math.max(0, Math.min(song.total, insertIndex0Based));
  const insertAtSub = clampedIdx * cpb;

  const nextGrid = song.grid.map((row, di) => {
    const slice = insertedRows?.[di]?.length === cpb ? [...insertedRows[di]] : Array<CellState>(cpb).fill(CELL_OFF);
    return [...row.slice(0, insertAtSub), ...slice, ...row.slice(insertAtSub)];
  });

  const insertedMeta: BarMeta = {
    bar: clampedIdx + 1,
    imgBar: 0,
    img: false,
    mr: 0,
    ins: true,
    tuplets: cloneTuplets(source?.tuplets) ?? [],
    cellTechniques: source?.cellTechniques && { ...source.cellTechniques },
    sticking: source?.sticking && { ...source.sticking },
    meter: source?.meter,
  };

  const nextBars = [
    ...song.bars.slice(0, clampedIdx),
    insertedMeta,
    ...song.bars.slice(clampedIdx),
  ].map((b, i) => ({ ...b, bar: i + 1 }));

  const insertedOneBased = clampedIdx + 1;
  const nextBarBpm: Record<string, number> = {};
  for (const [k, v] of Object.entries(song.barBpm || {})) {
    const num = Number(k);
    if (!Number.isInteger(num) || num < 1) continue;
    nextBarBpm[String(num >= insertedOneBased ? num + 1 : num)] = v;
  }
  const copiedBarBpm = source ? song.barBpm?.[String(source.bar)] : undefined;
  if (copiedBarBpm !== undefined) {
    nextBarBpm[String(insertedOneBased)] = copiedBarBpm;
  }

  const nextDynamics: PatternDynamics[] = (song.dynamics || []).map((d) => {
    const end = d.start + d.len;
    if (end <= insertAtSub) return { ...d };
    if (d.start >= insertAtSub) return { ...d, start: d.start + cpb };
    return { ...d, len: d.len + cpb };
  });

  const nextSystemBreaks = (song.systemBreaks || []).map((b) =>
    b >= insertedOneBased ? b + 1 : b,
  );
  const nextMarks = Object.fromEntries(Object.entries(song.sectionMarks ?? {})
    .map(([bar, text]) => [Number(bar) >= insertedOneBased ? Number(bar) + 1 : Number(bar), text]));

  const shift = (bar: number) => bar >= clampedIdx ? bar + 1 : bar;
  const original = song.sourceTempo;
  const sourceOverrides = Object.fromEntries(Object.entries(original?.barBpmOverrides ?? {})
    .map(([key, bpm]) => [shift(Number(key)), bpm]));
  const copiedTempo = source && original?.barBpmOverrides?.[source.bar - 1];
  if (copiedTempo !== undefined) sourceOverrides[clampedIdx] = copiedTempo;
  return repackBarStride({
    ...song,
    total: song.total + 1,
    grid: nextGrid,
    bars: nextBars,
    barBpm: nextBarBpm,
    dynamics: nextDynamics,
    systemBreaks: nextSystemBreaks,
    sectionMarks: nextMarks,
    audioReview: moveReview(song.audioReview, (bar) => (bar >= insertedOneBased ? bar + 1 : bar)),
    loopRange: song.loopRange && [shift(song.loopRange[0]), shift(song.loopRange[1])],
    sourceTempo: original && { ...original, barBpmOverrides: sourceOverrides },
  });
}

/**
 * Atomically insert a blank bar after `afterBarIndex` (0-based), remapping
 * 1-based barBpm, global dynamics, systemBreaks, and preserving existing imgBar IDs.
 */
export function insertBarAfter(song: SongPayload, afterBarIndex: number): SongPayload {
  return insertBarAt(song, afterBarIndex + 1);
}

/**
 * Atomically insert a blank bar before `beforeBarIndex` (0-based).
 */
export function insertBarBefore(song: SongPayload, beforeBarIndex: number): SongPayload {
  return insertBarAt(song, beforeBarIndex);
}

export interface CopiedBarData {
  drums: string[];
  cellsPerBar: number;
  cells: number;
  gridByDrum: Record<string, CellState[]>;
  tuplets?: PatternTuplet[];
  cellTechniques?: CellTechniques;
  sticking?: BarSticking;
  meter: TimeSignature;
  barBpm?: number;
  sourceBarBpm?: number;
}

/**
 * Paste copied bar notes, tuplets, techniques, sticking, custom BPM, and meter onto `barIndex`,
 * repacking the shared `cellsPerBar` stride and remapping dynamics when needed.
 */
export function pasteBarIntoSong(
  song: SongPayload,
  barIndex: number,
  clip: CopiedBarData,
): SongPayload {
  if (barIndex < 0 || barIndex >= song.total) return song;
  const oldStride = song.cellsPerBar;
  const nextBars = song.bars.map((b, i) => {
    if (i !== barIndex) return b;
    const next: BarMeta = {
      ...b,
      tuplets: cloneTuplets(clip.tuplets) ?? [],
      cellTechniques: clip.cellTechniques ? { ...clip.cellTechniques } : {},
      sticking: clip.sticking && Object.keys(clip.sticking).length ? { ...clip.sticking } : undefined,
    };
    if (sameMeter(clip.meter, song.meter)) {
      delete next.meter;
    } else {
      next.meter = [clip.meter[0], clip.meter[1]];
    }
    return next;
  });

  const newStride = gridStride({ meter: song.meter, bars: nextBars });
  const copyCount = Math.min(clip.cells, newStride);

  const nextGrid = song.grid.map((row, di) => {
    const drum = song.drums[di];
    const src = clip.gridByDrum[drum] || [];
    const out = Array<CellState>(song.total * newStride).fill(CELL_OFF);
    for (let b = 0; b < song.total; b++) {
      if (b === barIndex) {
        for (let c = 0; c < copyCount; c++) {
          out[b * newStride + c] = src[c] ?? CELL_OFF;
        }
      } else {
        const len = Math.min(oldStride, newStride);
        for (let c = 0; c < len; c++) {
          out[b * newStride + c] = row[b * oldStride + c] ?? CELL_OFF;
        }
      }
    }
    return out;
  });

  const remapPoint = (at: number) =>
    Math.floor(at / oldStride) * newStride + Math.min(at % oldStride, newStride);
  const nextDynamics =
    newStride === oldStride
      ? song.dynamics
      : song.dynamics.flatMap((entry) => {
          const start = remapPoint(entry.start);
          const len = remapPoint(entry.start + entry.len) - start;
          return len > 0 ? [{ ...entry, start, len }] : [];
        });

  const nextBarBpm = { ...(song.barBpm || {}) };
  const oneBasedKey = String(barIndex + 1);
  if (clip.barBpm !== undefined) nextBarBpm[oneBasedKey] = clip.barBpm;
  else delete nextBarBpm[oneBasedKey];

  let nextSourceTempo = song.sourceTempo;
  if (song.sourceTempo) {
    const nextOverrides = { ...(song.sourceTempo.barBpmOverrides ?? {}) };
    if (clip.sourceBarBpm !== undefined) nextOverrides[String(barIndex)] = clip.sourceBarBpm;
    else delete nextOverrides[String(barIndex)];
    nextSourceTempo = { ...song.sourceTempo, barBpmOverrides: nextOverrides };
  }

  return {
    ...song,
    cellsPerBar: newStride,
    grid: nextGrid,
    bars: nextBars,
    barBpm: nextBarBpm,
    dynamics: nextDynamics,
    ...(nextSourceTempo ? { sourceTempo: nextSourceTempo } : {}),
  };
}

/**
 * Clone bar `barIndex` (0-based) including hits and tuplets right after itself.
 */
export function duplicateBarAfter(song: SongPayload, barIndex: number): SongPayload {
  const cpb = song.cellsPerBar;
  const start = barIndex * cpb;
  const end = start + cpb;
  const clonedRows = song.grid.map((r) => r.slice(start, end) as CellState[]);
  return insertBarAt(song, barIndex + 1, clonedRows, song.bars[barIndex]);
}

/**
 * Clear all notes and tuplets in `barIndex` (0-based) while keeping bar metadata.
 */
export function clearBarAt(song: SongPayload, barIndex: number): SongPayload {
  const cpb = song.cellsPerBar;
  const start = barIndex * cpb;
  const end = start + cpb;
  const nextGrid = song.grid.map((row) =>
    row.map((cell, idx) => (idx >= start && idx < end ? CELL_OFF : cell)),
  );
  const nextBars = song.bars.map((b, i) => (i === barIndex ? { ...b, tuplets: [], cellTechniques: {}, sticking: undefined } : b));
  return { ...song, grid: nextGrid, bars: nextBars };
}

/**
 * Fill or clear one drum row inside `barIndex` at regular step intervals (e.g. 4=beat, 2=8th, 1=16th, 0=clear).
 */
export function fillDrumRowInBar(
  song: SongPayload,
  barIndex: number,
  drumIdx: number,
  step: number,
  state: CellState = CELL_NORMAL,
): SongPayload {
  if (drumIdx < 0 || drumIdx >= song.grid.length) return song;
  const cpb = song.cellsPerBar;
  const start = barIndex * cpb;
  const nextGrid = song.grid.map((row, di) => {
    if (di !== drumIdx) return row;
    const copy = [...row];
    for (let c = 0; c < cpb; c++) {
      copy[start + c] = step > 0 && c % step === 0 ? state : CELL_OFF;
    }
    return copy;
  });
  return { ...song, grid: nextGrid };
}

const ROW_TRANSFORM_MAP: Record<
  "normal" | "ghost" | "accent",
  (cur: CellState) => CellState
> = {
  normal: (cur) => {
    if (cur === CELL_OFF) return CELL_OFF;
    if (cur === CELL_GHOST_DOUBLE_32 || cur === CELL_ACCENT_DOUBLE_32) return CELL_DOUBLE_32;
    if (cur === CELL_GHOST_FIRST_32 || cur === CELL_ACCENT_FIRST_32) return CELL_FIRST_32;
    if (cur === CELL_GHOST_SECOND_32 || cur === CELL_ACCENT_SECOND_32) return CELL_SECOND_32;
    return CELL_NORMAL;
  },
  ghost: (cur) => {
    if (cur === CELL_OFF) return CELL_OFF;
    if (cur === CELL_DOUBLE_32 || cur === CELL_ACCENT_DOUBLE_32) return CELL_GHOST_DOUBLE_32;
    if (cur === CELL_FIRST_32 || cur === CELL_ACCENT_FIRST_32) return CELL_GHOST_FIRST_32;
    if (cur === CELL_SECOND_32 || cur === CELL_ACCENT_SECOND_32) return CELL_GHOST_SECOND_32;
    return CELL_GHOST;
  },
  accent: (cur) => {
    if (cur === CELL_OFF) return CELL_OFF;
    if (cur === CELL_DOUBLE_32 || cur === CELL_GHOST_DOUBLE_32) return CELL_ACCENT_DOUBLE_32;
    if (cur === CELL_FIRST_32 || cur === CELL_GHOST_FIRST_32) return CELL_ACCENT_FIRST_32;
    if (cur === CELL_SECOND_32 || cur === CELL_GHOST_SECOND_32) return CELL_ACCENT_SECOND_32;
    return CELL_ACCENT;
  },
};

/** Convert active hits of a single drum row in `barIndex` to normal/ghost/accent while keeping 32nd subdivisions. */
export function transformDrumRowInBar(
  song: SongPayload,
  barIndex: number,
  drumIdx: number,
  mode: "normal" | "ghost" | "accent",
): SongPayload {
  if (drumIdx < 0 || drumIdx >= song.grid.length) return song;
  const cpb = song.cellsPerBar;
  const start = barIndex * cpb;
  const fn = ROW_TRANSFORM_MAP[mode];
  const nextGrid = song.grid.map((row, di) => {
    if (di !== drumIdx) return row;
    const copy = [...row];
    for (let c = 0; c < cpb; c++) {
      copy[start + c] = fn((copy[start + c] ?? CELL_OFF) as CellState);
    }
    return copy;
  });
  return { ...song, grid: nextGrid };
}

/**
 * Atomically delete bar `barIndex` (0-based), remapping 1-based barBpm,
 * global dynamics, systemBreaks, and preserving remaining bars' imgBar IDs.
 */
export function deleteBarAt(song: SongPayload, barIndex: number): SongPayload {
  if (song.total <= 1 || barIndex < 0 || barIndex >= song.total) return song;
  const cpb = song.cellsPerBar;
  const delStart = barIndex * cpb;
  const delEnd = delStart + cpb;

  const nextGrid = song.grid.map((row) => [...row.slice(0, delStart), ...row.slice(delEnd)]);
  const nextBars = song.bars
    .filter((_, i) => i !== barIndex)
    .map((b, i) => ({ ...b, bar: i + 1 }));

  const deletedOneBased = barIndex + 1;
  const nextBarBpm: Record<string, number> = {};
  for (const [k, v] of Object.entries(song.barBpm || {})) {
    const num = Number(k);
    if (!Number.isInteger(num) || num < 1 || num === deletedOneBased) continue;
    nextBarBpm[String(num > deletedOneBased ? num - 1 : num)] = v;
  }

  const nextDynamics: PatternDynamics[] = [];
  for (const d of song.dynamics || []) {
    const end = d.start + d.len;
    if (end <= delStart) {
      nextDynamics.push({ ...d });
    } else if (d.start >= delEnd) {
      nextDynamics.push({ ...d, start: d.start - cpb });
    } else {
      const overlap = Math.min(end, delEnd) - Math.max(d.start, delStart);
      const newLen = d.len - overlap;
      if (newLen >= 1) {
        const newStart = d.start >= delStart ? delStart : d.start;
        nextDynamics.push({ ...d, start: newStart, len: newLen });
      }
    }
  }

  const nextSystemBreaks = (song.systemBreaks || [])
    .filter((b) => b !== deletedOneBased)
    .map((b) => (b > deletedOneBased ? b - 1 : b));
  // Removing the opening bar does not remove the section. Its mark moves to the bar that now opens it.
  const nextMarks: Record<string, string> = {};
  for (const [key, text] of Object.entries(song.sectionMarks ?? {})) {
    const bar = Number(key);
    if (bar === deletedOneBased && (bar === song.total || song.sectionMarks?.[String(bar + 1)])) continue;
    nextMarks[String(bar > deletedOneBased ? bar - 1 : bar)] = text;
  }

  const loop = song.loopRange;
  return repackBarStride({
    ...song,
    total: song.total - 1,
    grid: nextGrid,
    bars: nextBars,
    barBpm: nextBarBpm,
    dynamics: nextDynamics,
    systemBreaks: nextSystemBreaks,
    sectionMarks: nextMarks,
    audioReview: moveReview(song.audioReview, (bar) => (bar === deletedOneBased ? null : bar > deletedOneBased ? bar - 1 : bar)),
    loopRange: loop && (loop[0] !== barIndex || loop[1] !== barIndex)
      ? [loop[0] > barIndex ? loop[0] - 1 : loop[0], loop[1] >= barIndex ? loop[1] - 1 : loop[1]]
      : undefined,
    sourceTempo: song.sourceTempo && {
      ...song.sourceTempo,
      barBpmOverrides: Object.fromEntries(Object.entries(song.sourceTempo.barBpmOverrides ?? {}).flatMap(([key, bpm]) => {
        const index = Number(key);
        return index === barIndex ? [] : [[index > barIndex ? index - 1 : index, bpm]];
      })),
    },
  });
}
