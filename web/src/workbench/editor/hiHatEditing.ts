import type { CellState, PatternTuplet } from "../../drummer-shared/types/pattern";
import { cleanTupletGrace } from "../../drummer-shared/utils/specialNotes";
import { techniqueKey } from "../../drummer-shared/domain/techniques";
import type { BarMeta, SongPayload } from "../api/client";

const CLOSED = "Hi-Hat Closed";
const OPEN = "Hi-Hat Open";
const DOUBLES: Partial<Record<CellState, [CellState, CellState]>> = { 4: [5, 6], 7: [8, 9], 11: [12, 13] };
const SECOND = new Set<CellState>([6, 9, 13]);

function positions(state: CellState, column: number): number[] {
  if (!state) return [];
  if (DOUBLES[state]) return [column, column + 0.5];
  return [column + (SECOND.has(state) ? 0.5 : 0)];
}

function tupletAttacks(groups: PatternTuplet[] | undefined, drum: string) {
  return new Map((groups ?? []).flatMap((t) => t.hits.flatMap((h) => h.drums[drum]
    ? [[t.start + h.slot * t.len / t.count, h.drums[drum]] as const] : [])));
}

/** Resolve only edited attacks, so loading and moving existing bars preserve their content. */
export function resolveEditedHiHats(before: SongPayload, song: SongPayload): SongPayload {
  const stride = song.cellsPerBar;
  if (before.total !== song.total || before.cellsPerBar !== stride || before.meter !== song.meter) return song;
  const rows = [song.drums.indexOf(CLOSED), song.drums.indexOf(OPEN)];
  if (rows.some((row) => row < 0)) return song;
  const [closed, open] = rows;
  if (rows.every((row) => before.grid[row] === song.grid[row]) && before.bars === song.bars) return song;
  let grid = song.grid;
  let bars = song.bars;
  for (let bar = 0; bar < song.total; bar++) {
    const previous = before.bars[bar];
    const current = song.bars[bar];
    if (previous.meter !== current.meter) continue;
    const start = bar * stride;
    const edited = (row: number, drum: string) => {
      const attacks = new Set<number>();
      for (let cell = 0; cell < stride; cell++) {
        const index = start + cell;
        const key = techniqueKey(drum, cell);
        if (before.grid[row][index] !== song.grid[row][index] ||
            previous.cellTechniques?.[key] !== current.cellTechniques?.[key]) {
          positions(song.grid[row][index], cell).forEach((at) => attacks.add(at));
        }
      }
      if (previous.tuplets !== current.tuplets) {
        const was = tupletAttacks(previous.tuplets, drum);
        for (const [at, kind] of tupletAttacks(current.tuplets, drum)) {
          if (was.get(at) !== kind) attacks.add(at);
        }
      }
      return attacks;
    };
    const closedEdits = edited(closed, CLOSED);
    const openEdits = edited(open, OPEN);
    for (const at of closedEdits) openEdits.delete(at);
    const remove = (row: number, drum: string, attacks: Set<number>) => {
      if (!attacks.size) return;
      for (const cell of new Set([...attacks].map(Math.floor))) {
        const index = start + cell;
        const state = grid[row][index];
        const beats = positions(state, cell);
        const kept = beats.filter((at) => !attacks.has(at));
        if (beats.length === kept.length) continue;
        if (grid === song.grid) grid = [...grid];
        if (grid[row] === song.grid[row]) grid[row] = [...grid[row]];
        grid[row][index] = kept.length ? DOUBLES[state]![kept[0] === cell ? 0 : 1] : 0;
      }
      let changed = false;
      const tuplets = bars[bar].tuplets?.map((group) => {
        const hits = group.hits.flatMap((hit) => {
          if (!hit.drums[drum] || !attacks.has(group.start + hit.slot * group.len / group.count)) return [hit];
          changed = true;
          const drums = { ...hit.drums };
          delete drums[drum];
          return Object.keys(drums).length ? [cleanTupletGrace({ ...hit, drums })] : [];
        });
        return { ...group, hits };
      });
      if (changed) {
        if (bars === song.bars) bars = [...bars];
        bars[bar] = { ...bars[bar], tuplets } satisfies BarMeta;
      }
    };
    remove(open, OPEN, closedEdits);
    remove(closed, CLOSED, openEdits);
  }
  return grid === song.grid && bars === song.bars ? song : { ...song, grid, bars };
}
