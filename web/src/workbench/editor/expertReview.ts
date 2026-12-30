import type { ExpertChange, SongPayload } from "../api/client";
import { CELL_ACCENT, CELL_NORMAL, CELL_OFF } from "../../drummer-shared/types/pattern";
import { parseStickingKey } from "../../drummer-shared/domain/sticking";
import { parseTechniqueKey } from "../../drummer-shared/domain/techniques";
import { sameMeter } from "../../drummer-shared/domain/meter";

export type ExpertAction = "apply" | "keep" | "revert";
export type ExpertGroups = { pending: ExpertChange[]; applied: ExpertChange[] };

export function expertKey(change: ExpertChange) {
  return `${change.bar}:${change.cell}`;
}

function matchesClock(song: SongPayload) {
  const review = song.expertReview;
  return review && Array.isArray(review.meter) && sameMeter(review.meter, song.meter)
    && song.meter[1] === 4 && song.cellsPerBar === song.meter[0] * 4
    && review.total === song.total && song.bars.length === song.total
    && review.bpm === song.bpm && review.offsetMs === song.offsetMs
    && review.grooveFeel === (song.grooveFeel ?? "straight")
    && review.barBpm && Object.keys(review.barBpm).length === Object.keys(song.barBpm).length
    && Object.entries(review.barBpm).every(([bar, bpm]) => song.barBpm[bar] === bpm)
    && song.bars.every(b => !b.ins && (!b.meter || sameMeter(b.meter, song.meter)));
}

function validVoices(names: string[], kit: Set<string>) {
  return Array.isArray(names) && names.every(d => kit.has(d)) && new Set(names).size === names.length
    && !(names.includes("Hi-Hat Open") && names.includes("Hi-Hat Closed"));
}

function validSubstitute(change: ExpertChange) {
  if (change.practice === undefined) return change.accent === undefined;
  const { before, after, practice, accent, cell } = change;
  if (before.length || after.length !== 1 || cell % 2 || (accent !== undefined && accent !== true)) return false;
  if (practice === "clap") return after[0] === "Snare" && (cell === 4 || cell === 12);
  return (practice === "shaker" || practice === "tambourine") && after[0] === "Hi-Hat Closed";
}

function stateFor(change: ExpertChange, drum: string, after: boolean) {
  const voices = after ? change.after : change.before;
  if (!voices.includes(drum)) return CELL_OFF;
  return after && change.accent ? CELL_ACCENT : CELL_NORMAL;
}

/** Do not propose a new part over a kit groove the user added since import. */
function sparseBar(song: SongPayload, bar: number, accepted: Set<number>) {
  const start = (bar - 1) * song.cellsPerBar;
  let hits = 0;
  for (let r = 0; r < song.drums.length; r++) {
    for (let i = start; i < start + song.cellsPerBar; i++) {
      const hit = song.grid[r][i];
      if (!hit || accepted.has(i)) continue;
      if (hit !== CELL_NORMAL || ++hits > 1 || !["Kick", "Snare", "Tom 1", "Tom 2", "Tom 3"].includes(song.drums[r])) {
        return false;
      }
    }
  }
  return true;
}

/** Only offer edits whose full original column (or accepted result for rollback) still matches. */
export function availableExpertChanges(song: SongPayload | null): ExpertGroups {
  const groups: ExpertGroups = { pending: [], applied: [] };
  const changes = song?.expertReview?.changes;
  if (song?.source !== "adt" || !Array.isArray(changes) || !matchesClock(song)) return groups;
  const kit = new Set(song.drums);
  if (kit.size !== song.drums.length || song.grid.length !== kit.size) return groups;
  const counts = new Map<string, number>();
  const accepted = new Set<number>();
  const sparse = new Map<number, boolean>();
  for (const change of changes) {
    if (!change) continue;
    const key = expertKey(change);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (change.practice && song.expertDecisions?.[key] === "applied"
        && Array.isArray(change.after) && Array.isArray(change.before) && validSubstitute(change)) {
      const index = (change.bar - 1) * song.cellsPerBar + change.cell;
      if (song.drums.every((d, r) => song.grid[r][index] === stateFor(change, d, true))) accepted.add(index);
    }
  }
  for (const change of changes) {
    if (!change) continue;
    const { bar, cell, before, after } = change;
    const key = expertKey(change);
    const status = song.expertDecisions?.[key];
    if (counts.get(key) !== 1 || status === "kept" || !Number.isInteger(bar) || !Number.isInteger(cell)
        || bar < 1 || bar > song.total || cell < 0 || cell >= song.cellsPerBar
        || !validVoices(before, kit) || !validVoices(after, kit) || !validSubstitute(change)
        || (before.length === after.length && before.every(d => after.includes(d)))) continue;
    const meta = song.bars[bar - 1];
    if (meta.mr || meta.tuplets?.some(t => t.start <= cell && cell < t.start + t.len)
        || Object.keys(meta.cellTechniques ?? {}).some(key => parseTechniqueKey(key)[1] === cell)
        || Object.keys(meta.sticking ?? {}).some(key => parseStickingKey(key)[1] === cell)) continue;
    const index = (bar - 1) * song.cellsPerBar + cell;
    if (change.practice && status !== "applied") {
      if (!sparse.has(bar)) sparse.set(bar, sparseBar(song, bar, accepted));
      if (!sparse.get(bar) || meta.tuplets?.length) continue;
    }
    if (song.drums.every((d, r) => song.grid[r][index] === stateFor(change, d, status === "applied"))) {
      groups[status === "applied" ? "applied" : "pending"].push(change);
    }
  }
  return groups;
}

export function applyExpertSelection(song: SongPayload, keys: string[], action: ExpertAction): SongPayload {
  const revert = action === "revert";
  const selected = new Set(keys);
  const eligible = availableExpertChanges(song)[revert ? "applied" : "pending"];
  const edits = eligible.filter(change => selected.has(expertKey(change)));
  if (!edits.length || edits.some(c => Boolean(c.practice) !== Boolean(edits[0].practice))) return song;

  const expertDecisions = { ...song.expertDecisions };
  const grid = action === "keep" ? song.grid : song.grid.map(row => [...row]);
  for (const change of edits) {
    const key = expertKey(change);
    if (revert) delete expertDecisions[key];
    else expertDecisions[key] = action === "keep" ? "kept" : "applied";
    if (action === "keep") continue;
    const index = (change.bar - 1) * song.cellsPerBar + change.cell;
    song.drums.forEach((d, row) => {
      grid[row][index] = stateFor(change, d, !revert);
    });
  }
  return { ...song, grid, expertDecisions };
}
