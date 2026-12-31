/**
 * Re-lays a score out when its meter changes, keeping every note at the same musical position.
 *
 * Ported from `drummer/shared/domain/meterReflow.ts` (1.8.6). `reflowLayout` decides where the new
 * bar lines fall; `reflowGrid` and `reflowTuplets` move the cells and tuplets; this module moves the
 * remaining per-bar data (tempo overrides, dynamics, system breaks, bar metadata) around them.
 */
import type { BarSticking, CellState, LoopRange, PatternDynamics, PatternTuplet, SourceTempo, TimeSignature } from "../types/pattern";
import { sameMeter, sixteenthSteps, validMeter } from "./meter";
import {
  barAt,
  compactRow,
  compactToFlat,
  expandRow,
  flatToCompact,
  type LayoutBar,
} from "./reflowGrid";
import { MAX_BARS, planReflow, type ReflowSlice } from "./reflowLayout";
import { relayoutTuplets } from "./reflowTuplets";
import { parseStickingKey, stickingKey } from "./sticking";
import { parseTechniqueKey, techniqueKey, type CellTechniques } from "./techniques";

/** A bar as the reflow sees it: only the meter and tuplets matter for re-laying out. */
export interface ReflowBar {
  meter?: TimeSignature;
  tuplets?: PatternTuplet[];
  cellTechniques?: CellTechniques;
  sticking?: BarSticking;
}

/** Everything the reflow reads and rewrites. `SongPayload` satisfies it. */
export interface MeteredScore<Bar extends ReflowBar = ReflowBar> {
  grid: CellState[][];
  total: number;
  ts: number;
  meter: TimeSignature;
  cellsPerBar: number;
  barBpm: Record<string, number>;
  bars: Bar[];
  dynamics: PatternDynamics[];
  systemBreaks: number[];
  sectionMarks?: Record<string, string>;
  audioReview?: Record<string, "kept" | "agent">;
  loopRange?: LoopRange;
  sourceTempo?: SourceTempo;
}

export { MAX_BARS };

function assertMeter(meter: TimeSignature): void {
  if (!validMeter(meter)) throw new Error(`Invalid time signature ${String(meter)}`);
}

/** Real 16th-column count of each bar. */
export function barWidths(score: MeteredScore): number[] {
  return score.bars.slice(0, score.total).map((bar) => sixteenthSteps(bar.meter ?? score.meter));
}

/**
 * The one reflow. `change` re-meters a single bar (pass `null` to return it to the default);
 * without it the whole score takes `signature`.
 */
function reflow<Bar extends ReflowBar, T extends MeteredScore<Bar>>(
  before: T,
  signature: TimeSignature,
  change?: { bar: number; meter: TimeSignature | null },
): T {
  assertMeter(signature);
  if (change?.meter) assertMeter(change.meter);
  const oldStride = before.cellsPerBar;

  const hasContent = (from: number, to: number) =>
    before.grid.some((row) => row.slice(from, to).some((cell) => cell !== 0)) ||
    before.bars.some((bar, index) =>
      (bar.tuplets ?? []).some((group) => {
        const flat = index * oldStride + group.start;
        return flat < to && flat + group.len > from;
      }),
    );

  const { slices, oldStarts } = planReflow(
    {
      widths: barWidths(before),
      overrides: before.bars.map((bar) => bar.meter ?? null),
      defaultMeter: before.meter,
      hasContent,
      // Only explicit overrides matter: two bars both at the global tempo share a value.
      tempos: before.bars.slice(0, before.total).map((_, index) => before.barBpm[String(index + 1)] ?? 0),
      sourceTempos: before.bars.map((_, index) => before.sourceTempo?.barBpmOverrides?.[index] ?? before.sourceTempo?.bpm ?? 0),
    },
    signature,
    change,
  );

  const newBars: LayoutBar[] = slices.map(({ start, end, width }) => ({ start, end, width }));
  // The stride is the widest METER, not the widest slice of music.
  const newStride = Math.max(0, ...newBars.map((bar) => bar.width ?? bar.end - bar.start));
  const oldBars: LayoutBar[] = oldStarts.slice(0, -1).map((start, index) => ({ start, end: oldStarts[index + 1] }));
  const oldBarOf = (column: number) => Math.min(before.total - 1, barAt(oldBars, column));

  const grid = before.grid.map((row) =>
    expandRow(compactRow(row, oldStarts, oldStride), newBars, newStride),
  );
  const tuplets = relayoutTuplets({ groups: before.bars.map((bar) => bar.tuplets), oldStarts, newBars });
  const techniques = newBars.map((): CellTechniques => ({}));
  const stickings = newBars.map((): BarSticking => ({}));
  before.bars.forEach((bar, index) => {
    for (const [key, technique] of Object.entries(bar.cellTechniques ?? {})) {
      const [drum, cell] = parseTechniqueKey(key);
      const position = oldStarts[index] + cell;
      const target = barAt(newBars, position);
      techniques[target][techniqueKey(drum, position - newBars[target].start)] = technique;
    }
    for (const [key, hand] of Object.entries(bar.sticking ?? {})) {
      const [drum, cell] = parseStickingKey(key);
      if (!drum || cell < 0) continue;
      const position = oldStarts[index] + cell;
      const target = barAt(newBars, position);
      stickings[target][stickingKey(drum, position - newBars[target].start)] = hand;
    }
  });

  const bars = slices.map((slice, index) => {
    const next = { ...(before.bars[oldBarOf(slice.start)] ?? {}) } as Bar & {
      meter?: TimeSignature;
      tuplets?: PatternTuplet[];
      sticking?: BarSticking;
    };
    if (sameMeter(slice.meter, signature)) delete next.meter;
    else next.meter = slice.meter;
    if (tuplets[index].length) next.tuplets = tuplets[index];
    else delete next.tuplets;
    if (Object.keys(techniques[index]).length) next.cellTechniques = techniques[index];
    else delete next.cellTechniques;
    if (Object.keys(stickings[index]).length) next.sticking = stickings[index];
    else delete next.sticking;
    return next;
  });

  // A new bar takes the tempo of the old bar it starts in.
  const barBpm: Record<string, number> = {};
  const sourceOverrides: Record<string, number> = {};
  slices.forEach((slice, index) => {
    const oldBar = oldBarOf(slice.start);
    const bpm = before.barBpm[String(oldBar + 1)];
    if (bpm !== undefined) barBpm[String(index + 1)] = bpm;
    const sourceBpm = before.sourceTempo?.barBpmOverrides?.[oldBar];
    if (sourceBpm !== undefined) sourceOverrides[index] = sourceBpm;
  });

  // Dynamics are flat ranges; both ends are mapped through the compact space.
  const dynamics = before.dynamics.flatMap((entry) => {
    const from = flatToCompact(entry.start, oldStarts, oldStride, before.total);
    const to = flatToCompact(entry.start + entry.len, oldStarts, oldStride, before.total);
    if (to <= from) return [];
    const start = compactToFlat(from, newBars, newStride);
    const end = compactToFlat(to - 1, newBars, newStride) + 1;
    return [{ ...entry, start, len: end - start }];
  });

  // System breaks and rehearsal marks are 1-based bars that OPEN a system or section. Each follows
  // the first column of its old bar.
  const openingBar = (oldBar: number) => barAt(newBars, oldStarts[oldBar]) + 1;
  const systemBreaks = [
    ...new Set(
      before.systemBreaks.flatMap((oneBased) => {
        const oldBar = oneBased - 1;
        if (!Number.isInteger(oneBased) || oldBar < 0 || oldBar >= before.total) return [];
        return [openingBar(oldBar)];
      }),
    ),
  ].sort((a, b) => a - b);

  const sectionMarks: Record<string, string> = {};
  for (const [key, text] of Object.entries(before.sectionMarks ?? {})) {
    const oldBar = Number(key) - 1;
    if (Number.isInteger(oldBar) && oldBar >= 0 && oldBar < before.total) sectionMarks[String(openingBar(oldBar))] ??= text;
  }

  return {
    ...before,
    ...(before.sectionMarks ? { sectionMarks } : {}),
    ...(before.audioReview ? { audioReview: {} } : {}), // Positions are not comparable across meters.
    grid,
    total: newBars.length,
    ts: signature[0],
    meter: signature,
    cellsPerBar: newStride,
    barBpm,
    sourceTempo: before.sourceTempo && { ...before.sourceTempo, barBpmOverrides: sourceOverrides },
    bars,
    dynamics,
    systemBreaks,
    loopRange: before.loopRange && [
      barAt(newBars, oldStarts[before.loopRange[0]]),
      barAt(newBars, oldStarts[before.loopRange[1] + 1] - 1),
    ],
  } as T;
}

/** Change the whole score's default meter. Bars with their own meter keep it. */
export function reflowSongMeter<Bar extends ReflowBar, T extends MeteredScore<Bar>>(
  before: T,
  signature: TimeSignature,
): T {
  assertMeter(signature);
  if (sameMeter(signature, before.meter) && before.bars.every((bar) => !bar.meter)) return before;
  return reflow(before, signature);
}

/**
 * Change one bar's meter, or return it to the score default with `null`. Only this bar's bar lines
 * move; the other bars keep their meter and shift along with the music.
 */
export function setBarMeter<Bar extends ReflowBar, T extends MeteredScore<Bar>>(
  before: T,
  bar: number,
  meter: TimeSignature | null,
): T {
  if (!Number.isInteger(bar) || bar < 0 || bar >= before.total) {
    throw new RangeError(`Bar index ${bar} is out of range`);
  }
  if (meter !== null) assertMeter(meter);
  if (sameMeter(before.bars[bar]?.meter ?? before.meter, meter ?? before.meter)) return before;
  return reflow(before, before.meter, { bar, meter });
}
