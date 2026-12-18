/**
 * Bar-line planning for a meter change (the slicing half of drummer's `meterReflow`).
 *
 * Works on the compact column sequence (see `reflowGrid.ts`) and decides where the NEW bar lines
 * fall. It never touches cell values; `meterReflow.ts` applies the result.
 */
import type { TimeSignature } from "../types/pattern";
import { sameMeter, sixteenthSteps } from "./meter";
import type { LayoutBar } from "./reflowGrid";

/** What the planner needs to know about the score being re-laid out. */
export interface ReflowSource {
  /** Real column count of each current bar. */
  widths: ReadonlyArray<number>;
  /** Explicit per-bar meter override of each bar, or `null` when the bar follows `defaultMeter`. */
  overrides: ReadonlyArray<TimeSignature | null>;
  /** The score's current default meter. */
  defaultMeter: TimeSignature;
  /** Flat-grid columns `[from, to)` carry a hit. Used to detect overflow. */
  hasContent: (flatFrom: number, flatTo: number) => boolean;
  /**
   * Effective tempo of each bar. A new bar never spans a tempo change (a per-bar BPM override
   * could not be stored for a merged bar), so bars are only merged while the tempo is constant.
   */
  tempos?: ReadonlyArray<number>;
  sourceTempos?: ReadonlyArray<number>;
}

export type ReflowSlice = LayoutBar & {
  meter: TimeSignature;
  /**
   * Columns the slice's meter takes up in the new layout — `sixteenthSteps(meter)`. This can be
   * wider than `end - start`: a slice cut short by a tempo boundary is a full-width bar whose
   * music does not fill it, and the layout still reserves the whole bar.
   */
  width: number;
};

export interface ReflowLayout {
  slices: ReflowSlice[];
  /** Compact column where each old bar starts; length `widths.length + 1`. */
  oldStarts: number[];
}

export const MAX_BARS = 512;

function pushSplit(out: ReflowSlice[], start: number, end: number, meter: TimeSignature): void {
  const width = sixteenthSteps(meter);
  for (let left = start; left < end; left += width) {
    out.push({ start: left, end: Math.min(end, left + width), meter, width });
  }
}

/**
 * Plan the new layout.
 *
 * - No `change`: the whole score takes `signature`. A bar with its own meter keeps it (an
 *   intentional local override); only default-meter bars are re-cut.
 * - With `change`: only that bar is re-cut; `meter: null` returns it to the score default. If the
 *   new meter is shorter and the rest of the bar carries content, the remainder is cut into
 *   further bars of the score default so nothing is lost. If that remainder is EMPTY, no slice
 *   covers it: the gap is dropped and the following bars move up. (Slices therefore need not be
 *   contiguous — they select which compact columns survive, in order.)
 */
export function planReflow(
  source: ReflowSource,
  signature: TimeSignature,
  change?: { bar: number; meter: TimeSignature | null },
): ReflowLayout {
  const oldStarts = [0];
  for (const width of source.widths) oldStarts.push(oldStarts[oldStarts.length - 1] + width);
  const slices: ReflowSlice[] = [];
  const total = source.widths.length;

  if (change) {
    const stride = Math.max(...source.widths);
    for (let bar = 0; bar < total; bar++) {
      const start = oldStarts[bar];
      const end = oldStarts[bar + 1];
      if (bar !== change.bar) {
        pushSplit(slices, start, end, source.overrides[bar] ?? source.defaultMeter);
        continue;
      }
      const meter = change.meter ?? signature;
      const firstEnd = Math.min(end, start + sixteenthSteps(meter));
      slices.push({ start, end: firstEnd, meter, width: sixteenthSteps(meter) });
      const base = bar * stride;
      if (firstEnd < end && source.hasContent(base + (firstEnd - start), base + (end - start))) {
        pushSplit(slices, firstEnd, end, signature);
      }
    }
  } else {
    // Re-cut the default-meter bars at the new width. Bars keep their own meter, and no new bar
    // spans a tempo change, so both kinds of boundary close the run of bars being merged.
    const tempos = source.tempos ?? [];
    const sourceTempos = source.sourceTempos ?? [];
    let pending = 0;
    for (let bar = 0; bar < total; bar++) {
      const own = source.overrides[bar];
      const tempoChanged = bar > 0 && (tempos[bar] !== tempos[bar - 1] || sourceTempos[bar] !== sourceTempos[bar - 1]);
      if (own && !sameMeter(own, signature)) {
        pushSplit(slices, pending, oldStarts[bar], signature);
        pushSplit(slices, oldStarts[bar], oldStarts[bar + 1], own);
        pending = oldStarts[bar + 1];
      } else if (tempoChanged) {
        pushSplit(slices, pending, oldStarts[bar], signature);
        pending = oldStarts[bar];
      }
    }
    pushSplit(slices, pending, oldStarts[total], signature);
  }

  if (slices.length > MAX_BARS) {
    throw new Error(`Changing the time signature would exceed the ${MAX_BARS}-bar limit`);
  }
  return { slices, oldStarts };
}
