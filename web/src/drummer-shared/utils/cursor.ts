import type { CellState, PatternTuplet } from "../types/pattern";
import { tupletRangeOf } from "./specialNotes";

export type CursorStepMode = "sixteenth" | "beat" | "note";

export function isCursorStepMode(value: unknown): value is CursorStepMode {
  return value === "sixteenth" || value === "beat" || value === "note";
}

/**
 * Collect sorted unique printed note onset offsets (in bar-local 16th-note units)
 * matching Drummer 1.8.7's `NoteCursor`:
 * - Standard/ghost/grace/accent/roll/first-32nd hits -> `cell`
 * - Second-32nd hits (6, 9, 13) -> `cell + 0.5`
 * - Double-32nd hits (4, 7, 11) -> `cell` and `cell + 0.5`
 * - Non-empty tuplet hits -> `start + slot * len / count`
 * - Whole-bar rest (no sounding notes in the bar) -> `[0]` so both score views still follow it.
 */
export function collectBarNoteOnsets(
  barGrid: readonly (readonly CellState[])[],
  realCells: number,
  tuplets?: readonly PatternTuplet[],
  stride = realCells,
): number[] {
  const notes = new Set<number>();
  const width = Math.max(0, realCells);
  for (const row of barGrid) {
    if (!row) continue;
    const limit = Math.min(width, row.length);
    for (let c = 0; c < limit; c++) {
      const state = row[c];
      if (!state) continue;
      if (state === 6 || state === 9 || state === 13) {
        notes.add(c + 0.5);
      } else if (state === 4 || state === 7 || state === 11) {
        notes.add(c);
        notes.add(c + 0.5);
      } else {
        notes.add(c);
      }
    }
  }
  for (const tuplet of tuplets ?? []) {
    const range = tupletRangeOf(tuplet, Math.max(width, stride));
    if (!range || tuplet.count <= 0) continue;
    for (const hit of tuplet.hits ?? []) {
      if (hit && hit.drums && Object.keys(hit.drums).length > 0) {
        notes.add(range.start + (hit.slot * range.len) / tuplet.count);
      }
    }
  }
  if (notes.size === 0) {
    notes.add(0);
  }
  return Array.from(notes).sort((a, b) => a - b);
}

/** Snap a continuous bar-local cell position to the latest printed note onset <= cell. */
export function snapToNoteOnset(cell: number, onsets: readonly number[]): number {
  const safe = Math.max(0, cell);
  if (!onsets.length) return 0;
  let lo = 0;
  let hi = onsets.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (onsets[mid] <= safe + 1e-6) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? onsets[best] : 0;
}

/**
 * Snap a 16th-note cell position according to the active cursor step mode:
 * - `"beat"`: snaps to the start of the active beat
 * - `"note"`: snaps to the latest printed note onset in the bar (preserving 32nd & tuplet fractions)
 * - `"sixteenth"`: snaps to the integer 16th-note cell
 */
export function snapCursorCell(
  cell: number,
  cellsPerBeat: number,
  mode: CursorStepMode = "sixteenth",
  noteOnsets?: readonly number[],
): number {
  if (mode === "note") {
    return snapToNoteOnset(cell, noteOnsets ?? []);
  }
  const safeCell = Math.max(0, Math.floor(cell));
  if (mode === "beat") {
    const beat = Math.max(1, cellsPerBeat);
    return Math.floor(safeCell / beat) * beat;
  }
  return safeCell;
}
