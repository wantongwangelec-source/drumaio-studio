import { sixteenthSteps } from "../../drummer-shared/domain/meter";
import {
  clearBarStickingAt,
  pruneBarSticking,
  toggleBarSticking,
} from "../../drummer-shared/domain/sticking";
import type { CellState, Hand } from "../../drummer-shared/types/pattern";
import type { SongPayload } from "../api/client";

export function editCellSticking(
  song: SongPayload,
  bar: number,
  drumIdx: number,
  cell: number,
  part: 0 | 1,
  hand: Hand | null,
): SongPayload {
  const meta = song.bars[bar];
  const drum = song.drums[drumIdx];
  if (!meta || !drum) return song;
  const width = sixteenthSteps(meta.meter ?? song.meter);
  if (cell < 0 || cell >= width) return song;
  const state = (song.grid[drumIdx]?.[bar * song.cellsPerBar + cell] ?? 0) as CellState;
  const tech = meta.cellTechniques?.[`${drum}:${cell}`];
  const nextSticking = toggleBarSticking(meta.sticking, drum, cell, state, part, hand, tech);
  return {
    ...song,
    bars: song.bars.map((b, i) =>
      i === bar ? { ...b, sticking: Object.keys(nextSticking).length ? nextSticking : undefined } : b,
    ),
  };
}

export function clearCellSticking(
  song: SongPayload,
  bar: number,
  drumIdx: number,
  cell: number,
): SongPayload {
  const meta = song.bars[bar];
  const drum = song.drums[drumIdx];
  if (!meta || !drum || !meta.sticking) return song;
  const nextSticking = clearBarStickingAt(meta.sticking, drum, cell);
  if (nextSticking === meta.sticking) return song;
  return {
    ...song,
    bars: song.bars.map((b, i) =>
      i === bar ? { ...b, sticking: Object.keys(nextSticking).length ? nextSticking : undefined } : b,
    ),
  };
}

export function pruneSongSticking(song: SongPayload): SongPayload {
  let changed = false;
  const stride = song.cellsPerBar;
  const bars = song.bars.map((bar, index) => {
    if (!bar.sticking) return bar;
    const width = sixteenthSteps(bar.meter ?? song.meter);
    const barGrid = song.grid.map((row) => row.slice(index * stride, index * stride + width));
    const pruned = pruneBarSticking(bar.sticking, barGrid, song.drums, width, bar.cellTechniques);
    if (pruned === bar.sticking) return bar;
    changed = true;
    return { ...bar, sticking: pruned };
  });
  return changed ? { ...song, bars } : song;
}
