export type CursorStepMode = "sixteenth" | "beat";

/** Snap a 16th-note cell index to the active beat start when cursor step is `"beat"`. */
export function snapCursorCell(
  cell: number,
  cellsPerBeat: number,
  mode: CursorStepMode = "sixteenth",
): number {
  const safeCell = Math.max(0, Math.floor(cell));
  if (mode === "beat") {
    const beat = Math.max(1, cellsPerBeat);
    return Math.floor(safeCell / beat) * beat;
  }
  return safeCell;
}
