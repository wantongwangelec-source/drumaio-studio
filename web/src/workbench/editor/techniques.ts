import { drumTechniques, parseTechniqueKey, techniqueKey, type DrumTechnique } from "../../drummer-shared/domain/techniques";
import { sixteenthSteps } from "../../drummer-shared/domain/meter";
import { CELL_NORMAL } from "../../drummer-shared/types/pattern";
import type { SongPayload } from "../api/client";

export function editCellTechnique(
  song: SongPayload, bar: number, rows: [number, number], columns: [number, number],
  technique: DrumTechnique | null,
): SongPayload {
  const meta = song.bars[bar];
  if (!meta) return song;
  const width = sixteenthSteps(meta.meter ?? song.meter);
  const map = { ...meta.cellTechniques };
  const sticking = meta.sticking ? { ...meta.sticking } : undefined;
  const grid = [...song.grid];
  let changed = false;
  const single = rows[0] === rows[1] && columns[0] === columns[1];
  for (let di = rows[0]; di <= rows[1]; di++) {
    const drum = song.drums[di];
    if (!drum || (technique && !drumTechniques(drum).includes(technique))) continue;
    for (let cell = Math.max(0, columns[0]); cell <= Math.min(columns[1], width - 1); cell++) {
      const key = techniqueKey(drum, cell);
      if (!technique) {
        if (map[key]) {
          delete map[key];
          changed = true;
        }
        continue;
      }
      const covered = meta.tuplets?.some((group) => cell >= group.start && cell < group.start + group.len
        && (!group.rows?.length || group.rows.includes(drum)));
      if (covered || map[key] === technique) continue;
      const flat = bar * song.cellsPerBar + cell;
      if (!grid[di][flat]) {
        if (!single) continue;
        grid[di] = [...grid[di]];
        grid[di][flat] = CELL_NORMAL;
      }
      map[key] = technique;
      if (technique === "hihat-pedal" && sticking && key in sticking) {
        delete sticking[key];
      }
      changed = true;
    }
  }
  const nextSticking = sticking && Object.keys(sticking).length ? sticking : undefined;
  return changed
    ? { ...song, grid, bars: song.bars.map((b, i) => (i === bar ? { ...b, cellTechniques: map, sticking: nextSticking } : b)) }
    : song;
}

export function pruneCellTechniques(song: SongPayload): SongPayload {
  let changed = false;
  const bars = song.bars.map((bar, index) => {
    if (!bar.cellTechniques) return bar;
    const width = sixteenthSteps(bar.meter ?? song.meter);
    const entries = Object.entries(bar.cellTechniques);
    const kept = entries.filter(([key, technique]) => {
      const [drum, cell] = parseTechniqueKey(key);
      return cell >= 0 && cell < width && drumTechniques(drum).includes(technique)
        && song.grid[song.drums.indexOf(drum)]?.[index * song.cellsPerBar + cell];
    });
    if (entries.length === kept.length) return bar;
    changed = true;
    return { ...bar, cellTechniques: Object.fromEntries(kept) };
  });
  return changed ? { ...song, bars } : song;
}
