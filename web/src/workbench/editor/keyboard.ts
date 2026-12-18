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
  type CellState,
} from "../../drummer-shared/types/pattern";
import type { MarqueeRange } from "../../drummer-shared/components/DrumGrid/DrumGrid";

export interface CellCursor {
  bar: number;
  drum: number;
  cell: number;
}

export type CursorDirection =
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Tab"
  | "ShiftTab"
  | "BarPrev"
  | "BarNext"
  | "Home"
  | "End"
  | "CtrlHome"
  | "CtrlEnd";

const GHOST_TOGGLE_MAP: Partial<Record<CellState, CellState>> = {
  [CELL_OFF]: CELL_GHOST,
  [CELL_NORMAL]: CELL_GHOST,
  [CELL_GHOST]: CELL_NORMAL,
  [CELL_DOUBLE_32]: CELL_GHOST_DOUBLE_32,
  [CELL_GHOST_DOUBLE_32]: CELL_DOUBLE_32,
  [CELL_ACCENT_DOUBLE_32]: CELL_GHOST_DOUBLE_32,
  [CELL_FIRST_32]: CELL_GHOST_FIRST_32,
  [CELL_GHOST_FIRST_32]: CELL_FIRST_32,
  [CELL_ACCENT_FIRST_32]: CELL_GHOST_FIRST_32,
  [CELL_SECOND_32]: CELL_GHOST_SECOND_32,
  [CELL_GHOST_SECOND_32]: CELL_SECOND_32,
  [CELL_ACCENT_SECOND_32]: CELL_GHOST_SECOND_32,
};

const ACCENT_TOGGLE_MAP: Partial<Record<CellState, CellState>> = {
  [CELL_OFF]: CELL_ACCENT,
  [CELL_NORMAL]: CELL_ACCENT,
  [CELL_ACCENT]: CELL_NORMAL,
  [CELL_DOUBLE_32]: CELL_ACCENT_DOUBLE_32,
  [CELL_ACCENT_DOUBLE_32]: CELL_DOUBLE_32,
  [CELL_GHOST_DOUBLE_32]: CELL_ACCENT_DOUBLE_32,
  [CELL_FIRST_32]: CELL_ACCENT_FIRST_32,
  [CELL_ACCENT_FIRST_32]: CELL_FIRST_32,
  [CELL_GHOST_FIRST_32]: CELL_ACCENT_FIRST_32,
  [CELL_SECOND_32]: CELL_ACCENT_SECOND_32,
  [CELL_ACCENT_SECOND_32]: CELL_SECOND_32,
  [CELL_GHOST_SECOND_32]: CELL_ACCENT_SECOND_32,
};

/** Toggle ghost dynamic while preserving 32nd-note subdivisions when already active. */
export function toggleGhostPreserving32(state: CellState): CellState {
  return GHOST_TOGGLE_MAP[state] ?? CELL_GHOST;
}

/** Toggle accent dynamic while preserving 32nd-note subdivisions when already active. */
export function toggleAccentPreserving32(state: CellState): CellState {
  return ACCENT_TOGGLE_MAP[state] ?? CELL_ACCENT;
}

/** Move cursor across grid cells, beats (Tab), and bar boundaries with auto-select on null. */
export function moveCellCursor(
  current: CellCursor | null,
  dir: CursorDirection,
  totalBars: number,
  drumCount: number,
  cellsPerBar: number,
): CellCursor | null {
  if (totalBars <= 0 || drumCount <= 0 || cellsPerBar <= 0) return null;
  if (!current) {
    return { bar: 0, drum: 0, cell: 0 };
  }

  let { bar, drum, cell } = current;
  bar = Math.max(0, Math.min(totalBars - 1, bar));
  drum = Math.max(0, Math.min(drumCount - 1, drum));
  cell = Math.max(0, Math.min(cellsPerBar - 1, cell));

  switch (dir) {
    case "ArrowUp":
      return { bar, drum: Math.max(0, drum - 1), cell };
    case "ArrowDown":
      return { bar, drum: Math.min(drumCount - 1, drum + 1), cell };
    case "ArrowLeft":
      if (cell > 0) return { bar, drum, cell: cell - 1 };
      if (bar > 0) return { bar: bar - 1, drum, cell: cellsPerBar - 1 };
      return { bar, drum, cell };
    case "ArrowRight":
      if (cell < cellsPerBar - 1) return { bar, drum, cell: cell + 1 };
      if (bar < totalBars - 1) return { bar: bar + 1, drum, cell: 0 };
      return { bar, drum, cell };
    case "Tab": {
      const nextBeatCell = (Math.floor(cell / 4) + 1) * 4;
      if (nextBeatCell < cellsPerBar) return { bar, drum, cell: nextBeatCell };
      if (bar < totalBars - 1) return { bar: bar + 1, drum, cell: 0 };
      return { bar, drum, cell: cellsPerBar - 1 };
    }
    case "ShiftTab": {
      const prevBeatCell = cell % 4 === 0 ? cell - 4 : Math.floor(cell / 4) * 4;
      if (prevBeatCell >= 0) return { bar, drum, cell: prevBeatCell };
      if (bar > 0) return { bar: bar - 1, drum, cell: Math.max(0, Math.floor((cellsPerBar - 1) / 4) * 4) };
      return { bar, drum, cell: 0 };
    }
    case "BarPrev":
      return { bar: Math.max(0, bar - 1), drum, cell };
    case "BarNext":
      return { bar: Math.min(totalBars - 1, bar + 1), drum, cell };
    case "Home":
      return { bar, drum, cell: 0 };
    case "End":
      return { bar, drum, cell: cellsPerBar - 1 };
    case "CtrlHome":
      return { bar: 0, drum, cell: 0 };
    case "CtrlEnd":
      return { bar: totalBars - 1, drum, cell: cellsPerBar - 1 };
  }
}

/** Extend or start a keyboard marquee rectangle within the active bar using Shift+Arrow. */
export function extendMarqueeFromKeyboard(
  currentMarquee: MarqueeRange | null,
  cursor: CellCursor,
  dir: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight",
  drumCount: number,
  cellsPerBar: number,
): { marquee: MarqueeRange; cursor: CellCursor } {
  const sameBar = currentMarquee && currentMarquee.barIndex === cursor.bar ? currentMarquee : null;
  let nextDrum = cursor.drum;
  let nextCell = cursor.cell;
  if (dir === "ArrowUp") nextDrum = Math.max(0, cursor.drum - 1);
  else if (dir === "ArrowDown") nextDrum = Math.min(drumCount - 1, cursor.drum + 1);
  else if (dir === "ArrowLeft") nextCell = Math.max(0, cursor.cell - 1);
  else if (dir === "ArrowRight") nextCell = Math.min(cellsPerBar - 1, cursor.cell + 1);

  const nextCursor: CellCursor = { bar: cursor.bar, drum: nextDrum, cell: nextCell };
  if (!sameBar) {
    return {
      cursor: nextCursor,
      marquee: {
        barIndex: cursor.bar,
        startCell: Math.min(cursor.cell, nextCell),
        endCell: Math.max(cursor.cell, nextCell),
        startDrum: Math.min(cursor.drum, nextDrum),
        endDrum: Math.max(cursor.drum, nextDrum),
      },
    };
  }

  return {
    cursor: nextCursor,
    marquee: {
      barIndex: cursor.bar,
      startCell: Math.min(sameBar.startCell, nextCell),
      endCell: Math.max(sameBar.endCell, nextCell),
      startDrum: Math.min(sameBar.startDrum, nextDrum),
      endDrum: Math.max(sameBar.endDrum, nextDrum),
    },
  };
}

/** Apply a state transform across all cells covered by an active marquee rectangle. */
export function applyBatchStateToMarquee(
  grid: CellState[][],
  marquee: MarqueeRange,
  cellsPerBar: number,
  transform: (prev: CellState) => CellState,
): CellState[][] {
  return grid.map((row, drumIdx) => {
    if (drumIdx < marquee.startDrum || drumIdx > marquee.endDrum) return row;
    const copy = [...row];
    for (let c = marquee.startCell; c <= marquee.endCell; c++) {
      const gIdx = marquee.barIndex * cellsPerBar + c;
      if (gIdx >= 0 && gIdx < copy.length) {
        copy[gIdx] = transform((copy[gIdx] ?? CELL_OFF) as CellState);
      }
    }
    return copy;
  });
}
