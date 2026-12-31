import { CELL_OFF } from "../../drummer-shared/types/pattern";
import { barSteps } from "../../drummer-shared/domain/meter";
import { findCoveringTuplet } from "../../drummer-shared/utils/specialNotes";
import type { SongPayload } from "../api/client";
import type { AudioCheckResult, CellEdit } from "./scoreTools";

export interface ReviewItem {
  kind: "missing" | "extra";
  family: string;
  drum: string;
  bar: number;
  cell: number;
  sec: number;
  state: number;
  repeats: number;
  second?: boolean;
  strength?: number;
}

export const reviewKey = (item: Pick<ReviewItem, "kind" | "drum" | "bar" | "cell">) =>
  `${item.kind}:${item.drum}:${item.bar}:${item.cell}`;

/** Reports still worth a listen on the score as it is now: not judged, not already fixed, and editable in the grid. */
export function reviewQueue(song: SongPayload, result: AudioCheckResult | undefined): ReviewItem[] {
  const items: ReviewItem[] = [];
  for (const [family, f] of Object.entries(result?.families ?? {})) {
    for (const kind of ["missing", "extra"] as const) {
      for (const stroke of f[kind]) {
        const { bar, cell, drum } = stroke;
        if (!drum || cell === undefined || bar > song.total || cell >= barSteps(song, bar - 1)) continue;
        const row = song.drums.indexOf(drum);
        if (row < 0 || findCoveringTuplet(song.bars[bar - 1]?.tuplets, cell, drum, song.cellsPerBar)) continue;
        const written = Boolean(song.grid[row][(bar - 1) * song.cellsPerBar + cell]);
        const item: ReviewItem = {
          kind, family, drum, bar, cell, sec: stroke.sec, state: kind === "missing" ? stroke.state ?? 1 : CELL_OFF,
          repeats: stroke.repeats ?? 1, second: stroke.second, strength: stroke.strength,
        };
        if (written === (kind === "extra") && !song.audioReview?.[reviewKey(item)]) items.push(item);
      }
    }
  }
  // Best supported first: both listeners agree, then parts that repeat, then song order.
  return items.sort((a, b) => Number(b.second ?? false) - Number(a.second ?? false) || b.repeats - a.repeats || a.bar - b.bar || a.cell - b.cell);
}

/** The same stroke in other bars, which usually is one part that was written or left out as a whole. */
export function sameStroke(queue: ReviewItem[], item: ReviewItem): ReviewItem[] {
  return queue.filter((other) => other.kind === item.kind && other.drum === item.drum && other.cell === item.cell && other.state === item.state);
}

export const reviewEdits = (items: ReviewItem[]): CellEdit[] =>
  items.map(({ bar, drum, cell, state }) => ({ barIndex: bar - 1, drum, cell, state }));

export type Judge = "kept" | "agent";

export function keepAsWritten(song: SongPayload, items: Array<Pick<ReviewItem, "kind" | "drum" | "bar" | "cell">>, by: Judge = "kept"): SongPayload {
  return { ...song, audioReview: { ...song.audioReview, ...Object.fromEntries(items.map((item) => [reviewKey(item), by])) } };
}

/** Move judgements with their bar. `move` returns the new one-based bar, or null when the bar is gone. */
export function moveReview(review: SongPayload["audioReview"], move: (bar: number) => number | null): Record<string, Judge> {
  const out: Record<string, Judge> = {};
  for (const [key, by] of Object.entries(review ?? {})) {
    const [kind, drum, bar, cell] = key.split(":");
    const next = move(Number(bar));
    if (next !== null) out[`${kind}:${drum}:${next}:${cell}`] = by;
  }
  return out;
}
