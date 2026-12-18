/**
 * Time-signature model, ported from `drummer/shared/domain/meter.ts` (1.8.6).
 *
 * The grid is always a sixteenth-note cell grid. A meter `[beats, denominator]` occupies
 * `beats * (16 / denominator)` cells, so 6/8 is twelve cells and stays 6/8 — it is never
 * rewritten as 3/4, even though the two have the same length.
 *
 * A score uses ONE stride (this app's `cellsPerBar`): the widest bar in it. Every bar keeps
 * that many columns, so `bar * stride + cell` keeps addressing the flat grid, and the columns a
 * narrower bar does not use are padding (see `isPaddingCell`).
 */
import type { TimeSignature } from "../types/pattern";
import { SUBDIVISIONS_PER_BEAT } from "../types/pattern";

export interface MeterPattern {
  timeSignature: TimeSignature;
  /** Per-bar overrides keyed by zero-based bar index; only bars that differ from the default. */
  barTimeSignatures?: Record<number, TimeSignature>;
  /** `16` for the current model. Absent on legacy rhythms, which had four steps per beat. */
  gridNoteValue?: 16;
}

/**
 * The same meter information in this app's score shape: a default meter plus an optional override
 * on each bar. `SongPayload` is assignable to it.
 */
export interface ScoreMeters {
  meter: TimeSignature;
  bars: ReadonlyArray<{ meter?: TimeSignature }>;
}

function resolveMeter(pattern: MeterPattern | ScoreMeters, bar: number): TimeSignature {
  if ("timeSignature" in pattern) return pattern.barTimeSignatures?.[bar] ?? pattern.timeSignature;
  return pattern.bars[bar]?.meter ?? pattern.meter;
}

function resolveAllMeters(pattern: MeterPattern | ScoreMeters): TimeSignature[] {
  if ("timeSignature" in pattern) {
    return [pattern.timeSignature, ...Object.values(pattern.barTimeSignatures ?? {})];
  }
  return [pattern.meter, ...pattern.bars.map((bar) => bar.meter ?? pattern.meter)];
}

function usesSixteenthGrid(pattern: MeterPattern | ScoreMeters): boolean {
  return !("timeSignature" in pattern) || pattern.gridNoteValue === 16;
}

export const DEFAULT_METER: TimeSignature = [4, 4];

/** Test/seed helper: the minimal shape the meter helpers read. */
export const DEFAULT_METER_PATTERN: MeterPattern = { timeSignature: DEFAULT_METER, gridNoteValue: 16 };

const DENOMINATORS = [2, 4, 8, 16];

export function validMeter(value: unknown): value is TimeSignature {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isInteger(value[0]) &&
    value[0] >= 1 &&
    value[0] <= 16 &&
    DENOMINATORS.includes(value[1])
  );
}

export function meterAt(pattern: MeterPattern | ScoreMeters, bar: number): TimeSignature {
  return resolveMeter(pattern, bar);
}

export function sameMeter(a: TimeSignature, b: TimeSignature): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

export function meterLabel([beats, denominator]: TimeSignature): string {
  return `${beats}/${denominator}`;
}

export function sixteenthSteps([beats, denominator]: TimeSignature): number {
  return (beats * 16) / denominator;
}

/**
 * Bar length in quarter notes — what tempo and bar timing are measured in. 6/8 lasts three
 * quarter notes; 7/8 lasts three and a half.
 */
export function quarterNotesPerBar([beats, denominator]: TimeSignature): number {
  return (beats * 4) / denominator;
}

/** Legacy rhythms had four steps per beat, regardless of the beat unit. */
export function stepsPerMeterBeat(pattern: MeterPattern | ScoreMeters, bar: number): number {
  return usesSixteenthGrid(pattern) ? 16 / resolveMeter(pattern, bar)[1] : SUBDIVISIONS_PER_BEAT;
}

export function stepsPerQuarter(pattern: MeterPattern | ScoreMeters, bar: number): number {
  return usesSixteenthGrid(pattern) ? SUBDIVISIONS_PER_BEAT : resolveMeter(pattern, bar)[1];
}

/** The one column count every bar of the score is laid out with. */
export function gridStride(pattern: MeterPattern | ScoreMeters): number {
  const sixteenth = usesSixteenthGrid(pattern);
  return Math.max(
    ...resolveAllMeters(pattern).map((meter) => (sixteenth ? sixteenthSteps(meter) : meter[0] * SUBDIVISIONS_PER_BEAT)),
  );
}

/** How many of the stride's columns a bar really uses. */
export function barSteps(pattern: MeterPattern | ScoreMeters, bar: number): number {
  const meter = resolveMeter(pattern, bar);
  return meter[0] * stepsPerMeterBeat(pattern, bar);
}

/**
 * True when `cell` is past the end of this bar — a padding column the shorter-bar layout
 * reserves but the music never reaches. Padding is never played, edited, selected or exported.
 */
export function isPaddingCell(pattern: MeterPattern | ScoreMeters, bar: number, cell: number): boolean {
  return cell >= barSteps(pattern, bar);
}

export function validBarMeters(value: unknown, bars: number): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(
    ([key, meter]) => /^(0|[1-9][0-9]*)$/.test(key) && Number(key) < bars && validMeter(meter),
  );
}
