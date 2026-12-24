import type { CellState, PatternTuplet } from "../../drummer-shared/types/pattern";
import { tupletRangeOf } from "../../drummer-shared/utils/specialNotes";
import { gridToVexflowEvents, prepareTupletGrid } from "../../drummer-shared/utils/vexflowNotation";

interface OnsetMeta {
  u32: number;
  hasGrace: boolean;
  has32nd: boolean;
}

/**
 * Estimate the visual optical engraving weight of a single bar based on
 * unique note/tuplet onset intervals using a sub-linear power-law curve.
 */
export function computeBarOpticalWeight(
  barGrid: CellState[][],
  drums: string[],
  tuplets: PatternTuplet[] = [],
  cellsPerBar = 16,
): number {
  const cpb = Math.max(1, Math.trunc(cellsPerBar) || 16);
  const barUnits32 = cpb * 2;
  const cleaned = prepareTupletGrid(barGrid, drums, tuplets);
  const { upper, lower } = gridToVexflowEvents(cleaned, drums);

  const onsetMeta = new Map<number, OnsetMeta>();
  const mark = (u32: number, isGrace: boolean, is32nd: boolean) => {
    const clamped = Math.max(0, Math.min(barUnits32, u32));
    const key = Math.round(clamped * 1000) / 1000;
    const cur = onsetMeta.get(key) || { u32: key, hasGrace: false, has32nd: false };
    if (isGrace) cur.hasGrace = true;
    if (is32nd) cur.has32nd = true;
    onsetMeta.set(key, cur);
  };

  let eventCount = 0;
  for (const voice of [upper, lower]) {
    for (const ev of voice) {
      if (!ev || !ev.drums.length) continue;
      eventCount += 1;
      mark(
        ev.subdivision * 2 + ev.subPosition,
        Boolean(ev.graceDrums?.length),
        ev.is32nd || ev.subPosition === 1,
      );
    }
  }
  for (const t of tuplets || []) {
    const r = tupletRangeOf(t, cpb);
    if (!r || t.count < 2) continue;
    const slotSpan = r.len / t.count;
    for (let slot = 0; slot < t.count; slot++) {
      eventCount += 1;
      mark((r.start + slot * slotSpan) * 2, false, slotSpan <= 0.5);
    }
  }

  if (eventCount === 0) return 4.5;
  mark(0, false, false);
  mark(barUnits32, false, false);

  const points = Array.from(onsetMeta.values()).sort((a, b) => a.u32 - b.u32);
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const du = Math.max(0.25, p1.u32 - p0.u32);
    const rod = 0.65 + (p0.hasGrace ? 0.45 : 0) + (p0.has32nd ? 0.25 : 0);
    total += rod + Math.pow(du, 0.56);
  }
  return total;
}

/**
 * Allocate bar widths optically within a system so sparse/rest bars stay compact
 * and dense 16th/32nd/tuplet fills expand generously, preserving the total row width.
 */
export function computeSystemBarWidths(
  bars: Array<{ grid: CellState[][]; tuplets?: PatternTuplet[]; cellsPerBar?: number; widthUnits?: number }>,
  drums: string[],
  cellsPerBar = 16,
  totalWidth = 1020,
): number[] {
  if (!bars.length) return [];
  const units = bars.map((bar) => bar.widthUnits ?? 1);
  const weights = bars.map((bar) => computeBarOpticalWeight(bar.grid, drums, bar.tuplets, bar.cellsPerBar ?? cellsPerBar));
  const unitSum = units.reduce((a, b) => a + b, 0);
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const regular = units.map((unit) => (totalWidth * unit) / unitSum);
  if (weightSum <= 0) return regular;

  // Blend strongly toward true optical engraving weight with wide, safe bounds (0.45x–3.5x),
  // reserving minimum physical room so rests never spill past barlines.
  const blended = weights.map((weight, i) => {
    const raw = (totalWidth * weight) / weightSum;
    const target = regular[i] + (raw - regular[i]) * 0.92;
    const floor = Math.min(weight > 4.5 ? 150 : 118, totalWidth / bars.length);
    return Math.min(regular[i] * 3.5, Math.max(regular[i] * 0.45, floor, target));
  });
  const blendedSum = blended.reduce((a, b) => a + b, 0);
  if (blendedSum <= 0) return regular;
  // Scale down surplus only from bars above their floor so the row sums to totalWidth exactly.
  const floors = weights.map((weight) => Math.min(weight > 4.5 ? 150 : 118, totalWidth / bars.length));
  const floorSum = floors.reduce((a, b) => a + b, 0);
  if (blendedSum <= totalWidth || floorSum >= totalWidth) {
    return blended.map((w) => (w * totalWidth) / blendedSum);
  }
  const excess = blendedSum - totalWidth;
  const slack = blended.map((w, i) => Math.max(0, w - floors[i]));
  const slackSum = slack.reduce((a, b) => a + b, 0);
  return slackSum > 0
    ? blended.map((w, i) => w - (excess * slack[i]) / slackSum)
    : blended.map((w) => (w * totalWidth) / blendedSum);
}
