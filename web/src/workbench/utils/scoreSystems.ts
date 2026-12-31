import { barSteps, meterAt, sameMeter } from "../../drummer-shared/domain/meter";
import { isThirtySecondState } from "../../drummer-shared/utils/specialNotes";
import { SCORE_SYSTEM_INSET, type BarNotationMetrics, type ScoreMeasure } from "../../drummer-shared/utils/vexflowRenderer";
import type { SongPayload } from "../api/client";
import { computeBarOpticalWeight, computeSystemBarWidths } from "./naturalSpacing";
import { barNotationDynamics } from "../../drummer-shared/utils/notationDynamics";

export const SCORE_SYSTEM_WIDTH = 1188;
export const SCORE_SYSTEM_HEIGHT = 160;
export const SCORE_CURSOR_RGB = "248, 222, 116";
export type PrintOrientation = "landscape" | "portrait";
const UNITS_PER_SYSTEM = 4;
const GROOVE_REFERENCE_WEIGHT = 22.5;

export function buildScoreSystems(
  song: SongPayload,
  naturalSpacing: boolean,
  wideThirtySeconds = true,
  showBarBpm = true,
): ScoreMeasure[][] {
  const breaks = new Set(song.systemBreaks);
  const effectiveBpm = (idx: number) => song.barBpm[String(idx + 1)] ?? song.bpm;
  const bars = Array.from({ length: song.total }, (_, index) => {
    const cells = barSteps(song, index);
    const start = index * song.cellsPerBar;
    const grid = song.grid.map((lane) => lane.slice(start, start + cells));
    const meter = meterAt(song, index);
    const currBpm = effectiveBpm(index);
    const prevBpm = index > 0 ? effectiveBpm(index - 1) : song.bpm;
    const bpmChange = showBarBpm && Math.abs(currBpm - prevBpm) > 1e-6 ? currBpm : undefined;
    const tuplets = song.bars[index]?.tuplets;
    const opticalWeight = naturalSpacing
      ? computeBarOpticalWeight(grid, song.drums, tuplets, cells)
      : 0;
    const widthUnits = naturalSpacing
      ? Math.max(0.62, Math.min(3.6, opticalWeight / GROOVE_REFERENCE_WEIGHT))
      : Math.max(wideThirtySeconds && grid.some((lane) => lane.some(isThirtySecondState)) ? 2 : 1, Math.ceil(cells / 16));
    return {
      startBar: index, endBar: index, grid, meter, cellsPerBar: cells,
      tuplets,
      cellTechniques: song.bars[index]?.cellTechniques,
      sticking: song.bars[index]?.sticking,
      dynamics: barNotationDynamics(song.dynamics, index, song.cellsPerBar, cells),
      showTimeSignature: index === 0 || !sameMeter(meter, meterAt(song, index - 1)),
      bpmChange,
      sectionMark: song.sectionMarks?.[String(index + 1)],
      widthUnits,
    };
  });
  const firstPlayedBar = bars.findIndex((bar) => bar.tuplets?.length || bar.dynamics.length || bar.grid.some((lane) => lane.some(Boolean)));
  const leadingRestEnd = firstPlayedBar < 0 ? bars.length : firstPlayedBar;

  const systems: ScoreMeasure[][] = [];
  let current: typeof bars = [];
  let units = 0;
  const finishSystem = (fillRow = false) => {
    if (!current.length) return;
    const fullRowWidth = SCORE_SYSTEM_WIDTH - SCORE_SYSTEM_INSET - 2;
    const unitWidth = fullRowWidth / UNITS_PER_SYSTEM;
    const targetRowWidth = naturalSpacing
      ? (fillRow || units >= 3.2 ? fullRowWidth : Math.min(fullRowWidth, units * unitWidth))
      : units * unitWidth;
    const widths = naturalSpacing
      ? computeSystemBarWidths(current, song.drums, song.cellsPerBar, targetRowWidth)
      : current.map((bar) => bar.widthUnits * unitWidth);
    systems.push(current.map((bar, i) => ({ ...bar, width: widths[i], isLastBar: bar.endBar === song.total - 1 })));
    current = [];
    units = 0;
  };

  for (let index = 0; index < bars.length; index++) {
    const bar = bars[index];
    // Condense the leading silence as before. Breaks, meter changes and BPM marks
    // inside that silence must retain their own bar positions.
    while (index + 1 < leadingRestEnd && !breaks.has(index + 2) && !bars[index + 1].sectionMark &&
      !bars[index + 1].showTimeSignature && !bars[index + 1].bpmChange) {
      bar.endBar = ++index;
    }
    if (bar.endBar > bar.startBar) bar.widthUnits = naturalSpacing ? 0.72 : 1;
    // Reserve breathing room for clef / time signature on leading bars in natural mode.
    const effectiveUnits =
      naturalSpacing && (bar.showTimeSignature || (current.length === 0 && bar.startBar === 0))
        ? bar.widthUnits + (current.length === 0 ? 0.25 : 0.12)
        : bar.widthUnits;
    const forcedBreak = breaks.has(bar.startBar + 1);
    const wrapsByWidth = current.length > 0 && units + effectiveUnits > UNITS_PER_SYSTEM + (naturalSpacing ? 0.08 : 0);
    if (forcedBreak || wrapsByWidth) finishSystem(wrapsByWidth && !forcedBreak);
    bar.widthUnits = effectiveUnits;
    current.push(bar);
    units += effectiveUnits;
  }
  finishSystem(false);
  return systems;
}

export function paginateScore(systems: ScoreMeasure[][], orientation: PrintOrientation): ScoreMeasure[][][] {
  const capacity = orientation === "portrait" ? 10 : 5;
  const pages = systems.length ? [systems.slice(0, capacity - 1)] : [];
  for (let index = capacity - 1; index < systems.length; index += capacity) {
    pages.push(systems.slice(index, index + capacity));
  }
  return pages;
}

export function scoreCursorX(bar: ScoreMeasure, metrics: BarNotationMetrics, barIndex: number, cell: number): number {
  const measureCount = bar.endBar - bar.startBar + 1;
  const progress = ((barIndex - bar.startBar) * metrics.cellsPerBar + cell) / measureCount;
  const anchors = metrics.anchors;
  if (metrics.spacingMode === "grid" || anchors.length === 0) {
    // In grid mode, single-bar noteheads are centered at (subdivision + 0.5) * cellW.
    const centered = measureCount === 1 && metrics.spacingMode === "grid"
      ? Math.min(metrics.cellsPerBar, progress + 0.5)
      : progress;
    return metrics.noteStartX + (metrics.noteEndX - metrics.noteStartX) * centered / metrics.cellsPerBar;
  }
  let previous = { cell: 0, x: metrics.noteStartX };
  for (const current of [...anchors, { cell: metrics.cellsPerBar, x: metrics.noteEndX }]) {
    if (current.cell > previous.cell && progress <= current.cell) {
      return previous.x + (current.x - previous.x) * (progress - previous.cell) / (current.cell - previous.cell);
    }
    previous = current;
  }
  return metrics.noteEndX;
}
