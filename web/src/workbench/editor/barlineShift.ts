import type {
  BarSticking,
  CellState,
  PatternDynamics,
  PatternTuplet,
  TimeSignature,
} from "../../drummer-shared/types/pattern";
import type { CellTechniques } from "../../drummer-shared/domain/techniques";
import type { BarMeta, SongPayload } from "../api/client";

/** Cells per single beat in Drumaio's fixed-sixteenth model. */
export function beatCellsForMeter(meter: TimeSignature): number {
  return 16 / Math.max(1, meter[1]);
}

/** True when half a beat maps to an exact integer 16th-note cell count. */
export function canShiftHalfBeat(meter: TimeSignature): boolean {
  const half = beatCellsForMeter(meter) / 2;
  return Number.isInteger(half) && half >= 1;
}

function barHasContent(
  grid: readonly (readonly CellState[])[],
  barIndex: number,
  cpb: number,
  barMeta: BarMeta | undefined,
): boolean {
  const start = barIndex * cpb;
  const end = start + cpb;
  for (const row of grid) {
    for (let i = start; i < end && i < row.length; i++) {
      if (row[i]) return true;
    }
  }
  if (barMeta?.tuplets && barMeta.tuplets.length > 0) return true;
  if (barMeta?.cellTechniques && Object.keys(barMeta.cellTechniques).length > 0) return true;
  if (barMeta?.sticking && Object.keys(barMeta.sticking).length > 0) return true;
  return false;
}

function shiftIndexedMap<T>(
  map: Record<string, T> | undefined,
  barDelta: number,
): Record<string, T> {
  if (!map || !Object.keys(map).length) return {};
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(map)) {
    const idx = Number(k);
    if (Number.isInteger(idx)) {
      const next = idx + barDelta;
      if (next >= 0) out[String(next)] = v;
    }
  }
  return out;
}

function shiftNumericMap<T>(
  map: Record<number, T> | undefined,
  barDelta: number,
): Record<number, T> | undefined {
  if (!map || !Object.keys(map).length) return map;
  const out: Record<number, T> = {};
  for (const [k, v] of Object.entries(map)) {
    const idx = Number(k);
    if (Number.isInteger(idx)) {
      const next = idx + barDelta;
      if (next >= 0) out[next] = v;
    }
  }
  return out;
}

/**
 * Shift barlines by `barlineDeltaCells` (positive = barlines move later / right,
 * e.g. +4 turns beat 2 into beat 1; negative = barlines move earlier / left).
 *
 * Content shifts by `-barlineDeltaCells`, `offsetMs` is compensated so every note
 * remains locked to its exact original audio timestamp, pickup notes are never
 * dropped (leading/trailing bars are padded when needed), and newly empty leading
 * bars are trimmed so repeated back-and-forth shifts stay reversible and compact.
 */
export function shiftSongBarlines(song: SongPayload, barlineDeltaCells: number): SongPayload {
  const delta = Math.round(barlineDeltaCells);
  if (delta === 0 || song.total <= 0 || song.cellsPerBar <= 0) return song;

  const cpb = song.cellsPerBar;
  const oldTotal = song.total;
  const oldLen = oldTotal * cpb;
  const dynamics = song.dynamics ?? [];

  let minCell = Infinity;
  let maxCell = -Infinity;
  const markRange = (start: number, endInclusive: number) => {
    if (start < minCell) minCell = start;
    if (endInclusive > maxCell) maxCell = endInclusive;
  };

  for (const row of song.grid) {
    for (let i = 0; i < Math.min(oldLen, row.length); i++) {
      if (row[i]) markRange(i, i);
    }
  }
  for (const d of dynamics) {
    markRange(d.start, d.start + Math.max(1, d.len) - 1);
  }
  for (let b = 0; b < song.bars.length; b++) {
    const meta = song.bars[b];
    for (const t of meta?.tuplets ?? []) {
      const start = b * cpb + t.start;
      markRange(start, start + Math.max(1, t.len) - 1);
    }
    if (meta?.cellTechniques) {
      for (const key of Object.keys(meta.cellTechniques)) {
        const cell = Number(key.slice(key.lastIndexOf(":") + 1));
        if (Number.isInteger(cell) && cell >= 0) markRange(b * cpb + cell, b * cpb + cell);
      }
    }
    if (meta?.sticking) {
      for (const key of Object.keys(meta.sticking)) {
        const cell = Number(key.slice(key.lastIndexOf(":") + 1));
        if (Number.isInteger(cell) && cell >= 0) markRange(b * cpb + cell, b * cpb + cell);
      }
    }
  }

  let contentShift = -delta;
  let barDelta = 0;
  let newTotal = oldTotal;

  // Pad front so zero pickup notes/tuplets/annotations ever cross below cell 0.
  if (Number.isFinite(minCell) && minCell + contentShift < 0) {
    const padFront = Math.ceil(-(minCell + contentShift) / cpb);
    contentShift += padFront * cpb;
    barDelta += padFront;
    newTotal += padFront;
  }

  // Pad back so zero trailing notes/tuplets ever exceed the end of the score.
  if (Number.isFinite(maxCell) && maxCell + contentShift >= newTotal * cpb) {
    const neededLen = maxCell + contentShift + 1;
    newTotal = Math.ceil(neededLen / cpb);
  }

  // Never split a rational tuplet across a barline.
  for (let b = 0; b < song.bars.length; b++) {
    for (const t of song.bars[b]?.tuplets ?? []) {
      const dstStart = b * cpb + t.start + contentShift;
      const dstEnd = dstStart + Math.max(1, t.len) - 1;
      if (Math.floor(dstStart / cpb) !== Math.floor(dstEnd / cpb)) {
        return song;
      }
    }
  }

  const buildShifted = (shift: number, totalBars: number) => {
    const newLen = totalBars * cpb;
    const grid: CellState[][] = song.grid.map((row) => {
      const next = Array<CellState>(newLen).fill(0);
      const limit = Math.min(oldLen, row.length);
      for (let i = 0; i < limit; i++) {
        if (!row[i]) continue;
        const dst = i + shift;
        if (dst >= 0 && dst < newLen) next[dst] = row[i];
      }
      return next;
    });

    const nextDynamics: PatternDynamics[] = dynamics
      .map((d) => ({ ...d, start: d.start + shift }))
      .filter((d) => d.start >= 0 && d.start < newLen);

    const tupletsByBar: Array<PatternTuplet[]> = Array.from({ length: totalBars }, () => []);
    const techByBar: Array<CellTechniques> = Array.from({ length: totalBars }, () => ({}));
    const stickByBar: Array<BarSticking> = Array.from({ length: totalBars }, () => ({}));

    for (let b = 0; b < song.bars.length; b++) {
      const meta = song.bars[b];
      for (const t of meta?.tuplets ?? []) {
        const dst = b * cpb + t.start + shift;
        if (dst >= 0 && dst < newLen) {
          tupletsByBar[Math.floor(dst / cpb)].push({
            ...t,
            start: dst % cpb,
            rows: t.rows ? [...t.rows] : undefined,
            hits: t.hits.map((h) => ({ ...h, drums: { ...h.drums } })),
          });
        }
      }
      if (meta?.cellTechniques) {
        for (const [key, val] of Object.entries(meta.cellTechniques)) {
          const sep = key.lastIndexOf(":");
          const drum = key.slice(0, sep);
          const cell = Number(key.slice(sep + 1));
          const dst = b * cpb + cell + shift;
          if (sep > 0 && Number.isInteger(cell) && dst >= 0 && dst < newLen) {
            techByBar[Math.floor(dst / cpb)][`${drum}:${dst % cpb}`] = val;
          }
        }
      }
      if (meta?.sticking) {
        for (const [key, val] of Object.entries(meta.sticking)) {
          const sep = key.lastIndexOf(":");
          const drum = key.slice(0, sep);
          const cell = Number(key.slice(sep + 1));
          const dst = b * cpb + cell + shift;
          if (sep > 0 && Number.isInteger(cell) && dst >= 0 && dst < newLen) {
            stickByBar[Math.floor(dst / cpb)][`${drum}:${dst % cpb}`] = val;
          }
        }
      }
    }

    const bars: BarMeta[] = Array.from({ length: totalBars }, (_, idx) => {
      const srcIdx = idx - Math.round((shift + delta) / cpb);
      const base = srcIdx >= 0 && srcIdx < song.bars.length ? song.bars[srcIdx] : undefined;
      const meta: BarMeta = {
        ...(base ?? { imgBar: 0, mr: 0, ins: false }),
        bar: idx + 1,
      };
      if (tupletsByBar[idx].length > 0) meta.tuplets = tupletsByBar[idx];
      else delete meta.tuplets;
      if (Object.keys(techByBar[idx]).length > 0) meta.cellTechniques = techByBar[idx];
      else delete meta.cellTechniques;
      if (Object.keys(stickByBar[idx]).length > 0) meta.sticking = stickByBar[idx];
      else delete meta.sticking;
      return meta;
    });

    return { grid, nextDynamics, bars };
  };

  let { grid, nextDynamics, bars } = buildShifted(contentShift, newTotal);

  // Trim completely empty leading bars so shifting back & forth stays tidy and reversible.
  let trimFront = 0;
  while (
    newTotal - trimFront > 1 &&
    !barHasContent(grid, trimFront, cpb, bars[trimFront])
  ) {
    trimFront += 1;
  }
  if (trimFront > 0) {
    contentShift -= trimFront * cpb;
    barDelta -= trimFront;
    newTotal -= trimFront;
    ({ grid, nextDynamics, bars } = buildShifted(contentShift, newTotal));
  }

  // Keep every note at the exact same audio timestamp:
  // backingTrackTime(gridSec, offsetMs) = gridSec - offsetMs / 1000
  const bpm = song.bpm > 0 ? song.bpm : 120;
  const cellDurationMs = (60 / bpm / 4) * 1000;
  const nextOffsetMs = Math.round(song.offsetMs + contentShift * cellDurationMs);

  const nextSystemBreaks = song.systemBreaks
    ?.map((b) => b + barDelta)
    .filter((b) => b >= 1 && b <= newTotal);

  const nextLoopRange: [number, number] | undefined = song.loopRange
    ? [
        Math.max(0, Math.min(newTotal - 1, song.loopRange[0] + barDelta)),
        Math.max(0, Math.min(newTotal - 1, song.loopRange[1] + barDelta)),
      ]
    : undefined;

  const nextBarBpm = shiftIndexedMap(song.barBpm, barDelta);
  const nextMarks = Object.fromEntries(Object.entries(song.sectionMarks ?? {})
    .map(([bar, text]) => [Number(bar) + barDelta, text] as const)
    .filter(([bar]) => bar >= 1 && bar <= newTotal));
  const nextSourceTempo = song.sourceTempo
    ? {
        ...song.sourceTempo,
        ...(song.sourceTempo.barBpmOverrides
          ? { barBpmOverrides: shiftNumericMap(song.sourceTempo.barBpmOverrides, barDelta) }
          : {}),
      }
    : undefined;

  return {
    ...song,
    grid,
    total: newTotal,
    offsetMs: nextOffsetMs === 0 ? 0 : nextOffsetMs,
    bars,
    dynamics: nextDynamics,
    barBpm: nextBarBpm,
    sourceTempo: nextSourceTempo,
    systemBreaks: nextSystemBreaks,
    sectionMarks: nextMarks,
    audioReview: {}, // Every cell moved, so earlier judgements no longer point at their strokes.
    loopRange: nextLoopRange,
  };
}
