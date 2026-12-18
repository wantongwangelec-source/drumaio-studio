/**
 * Grid re-layout for a meter change. Pure array work: no knowledge of bars beyond the layout.
 *
 * Three column spaces are involved:
 *   flat     — `grid[row][bar * stride + cell]`, what the app stores (bars padded to the stride)
 *   compact  — each bar's real columns laid end to end, no padding
 *   new flat — the same, on the new layout
 */
import type { CellState } from "../types/pattern";

export interface LayoutBar {
  /** First compact column of the bar. */
  start: number;
  /** One past the last compact column the bar holds content for. */
  end: number;
  /**
   * Full column width of the bar in the layout. When absent the bar is exactly `end - start`
   * wide. A bar cut short (e.g. by a tempo boundary) is narrower than its music-free remainder,
   * which `expandRow` writes as padding.
   */
  width?: number;
}

const OFF = 0 as CellState;

/** Compact starts of the current layout: `widths[bar]` real columns per bar. */
export function compactStarts(widths: ReadonlyArray<number>): number[] {
  const starts = [0];
  for (const width of widths) starts.push(starts[starts.length - 1] + width);
  return starts;
}

/** flat → compact: drop each bar's padding. */
export function compactRow(row: ReadonlyArray<CellState>, starts: ReadonlyArray<number>, stride: number): CellState[] {
  return starts.slice(0, -1).flatMap((start, bar) =>
    row.slice(bar * stride, bar * stride + (starts[bar + 1] - start)),
  );
}

/**
 * compact → flat on the new layout. Each bar is padded out to its own full width (`bar.width`,
 * defaulting to its content width), so a bar cut short by a tempo boundary still reserves the
 * whole bar of its meter.
 */
export function expandRow(compact: ReadonlyArray<CellState>, bars: ReadonlyArray<LayoutBar>, stride: number): CellState[] {
  const out: CellState[] = [];
  for (const bar of bars) {
    const content = bar.end - bar.start;
    const width = bar.width ?? content;
    for (let cell = 0; cell < width; cell++) out.push(cell < content ? (compact[bar.start + cell] ?? OFF) : OFF);
    for (let cell = width; cell < stride; cell++) out.push(OFF);
  }
  return out;
}

/** Index of the last bar whose `start` is at or before `column`. */
export function barAt(bars: ReadonlyArray<LayoutBar>, column: number): number {
  let low = 0;
  let high = bars.length;
  while (low + 1 < high) {
    const mid = (low + high) >> 1;
    if (bars[mid].start <= column) low = mid;
    else high = mid;
  }
  return low;
}

/**
 * A flat column → the compact column it holds. A column in the padding clamps to the bar's END
 * (its barline), not its last cell: callers use this for range endpoints, so a marker that points
 * past a short bar lands exactly on the barline rather than one cell short of it.
 */
export function flatToCompact(flat: number, starts: ReadonlyArray<number>, stride: number, bars: number): number {
  const bar = Math.min(bars, Math.floor(flat / stride));
  const local = flat - bar * stride;
  const start = starts[bar] ?? starts[bars];
  const width = (starts[bar + 1] ?? start) - start;
  return start + Math.min(local, Math.max(0, width));
}

/** A compact column → its flat column on the new layout. */
export function compactToFlat(column: number, bars: ReadonlyArray<LayoutBar>, stride: number): number {
  const bar = barAt(bars, column);
  return bar * stride + (column - bars[bar].start);
}
