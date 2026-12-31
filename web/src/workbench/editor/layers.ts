import { isAccentState, isGhostState, isThirtySecondState, tupletCellState } from "../../drummer-shared/utils/specialNotes";
import { CELL_GRACE, CELL_ROLL, type CellState } from "../../drummer-shared/types/pattern";
import { techniqueKey } from "../../drummer-shared/domain/techniques";
import { barSteps } from "../../drummer-shared/domain/meter";
import type { SongPayload } from "../api/client";

/** The order a transcriber works in. Ornaments and dynamics overlap the drum layers on purpose. */
export const LAYERS = ["skeleton", "timeline", "fills", "ornaments", "dynamics"] as const;
export type Layer = (typeof LAYERS)[number];
export const isLayer = (value: unknown): value is Layer => LAYERS.includes(value as Layer);

const ROWS: Partial<Record<Layer, readonly string[]>> = {
  skeleton: ["Kick", "Snare"],
  timeline: ["Hi-Hat Closed", "Hi-Hat Open", "Ride"],
  fills: ["Tom 1", "Tom 2", "Tom 3", "Crash 1", "Crash 2", "China"],
};

export function inLayer(layer: Layer, drum: string, state: CellState, technique?: string): boolean {
  const rows = ROWS[layer];
  if (rows) return rows.includes(drum) && !(layer === "skeleton" && isGhostState(state));
  if (layer === "dynamics") return isAccentState(state);
  return isGhostState(state) || state === CELL_GRACE || state === CELL_ROLL || isThirtySecondState(state) || Boolean(technique);
}

function strokes(song: SongPayload, layer: Layer): string[] {
  const out: string[] = [];
  song.bars.forEach((bar, index) => {
    for (let cell = 0; cell < barSteps(song, index); cell++) {
      song.drums.forEach((drum, row) => {
        const state = song.grid[row][index * song.cellsPerBar + cell];
        const technique = bar.cellTechniques?.[techniqueKey(drum, cell)];
        if (state && inLayer(layer, drum, state, technique)) out.push(`${index}:${cell}:${drum}:${state}:${technique ?? ""}`);
      });
    }
    for (const tuplet of bar.tuplets ?? []) {
      for (const hit of tuplet.hits) {
        for (const drum of Object.keys(hit.drums)) {
          const state = tupletCellState(hit, drum);
          if (inLayer(layer, drum, state)) out.push(`${index}:t${tuplet.start}/${tuplet.len}/${tuplet.count}/${hit.slot}:${drum}:${state}`);
        }
      }
    }
  });
  return out;
}

/** Changes exactly when a stroke of this layer changes, whatever happens in the other layers. */
export function layerFingerprint(song: SongPayload, layer: Layer): string {
  let a = 0x811c9dc5, b = 5381;
  for (const ch of strokes(song, layer).join("|")) {
    a = Math.imul(a ^ ch.charCodeAt(0), 0x01000193);
    b = (Math.imul(b, 33) + ch.charCodeAt(0)) | 0;
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

export interface LayerStatus { layer: Layer; strokes: number; done: boolean; changed: boolean }

export function layerStatus(song: SongPayload): LayerStatus[] {
  return LAYERS.map((layer) => {
    const saved = song.layerReview?.[layer];
    return { layer, strokes: strokes(song, layer).length, done: Boolean(saved), changed: Boolean(saved) && saved !== layerFingerprint(song, layer) };
  });
}

export function markLayer(song: SongPayload, layer: Layer, done: boolean): SongPayload {
  const layerReview = { ...song.layerReview };
  if (done) layerReview[layer] = layerFingerprint(song, layer);
  else delete layerReview[layer];
  return { ...song, layerReview };
}

/** Dim everything outside the layer. The grid stays editable, so a missing stroke can be added in context. */
export function layerCss(drums: string[], layer: Layer): string {
  const root = `.wb-bars-scroll[data-layer="${layer}"]`;
  const rows = ROWS[layer];
  const dim = "{opacity:.16}";
  if (rows) {
    const other = drums.flatMap((drum, i) => rows.includes(drum) ? [] : [`${root} .grid-cell[data-drum-idx="${i}"]`, `${root} .tuplet-slot[data-drum-idx="${i}"]`]);
    const ghosts = layer === "skeleton" ? [`${root} .grid-cell.ghost`, `${root} .tuplet-slot.ghost`] : [];
    return [...other, ...ghosts].join(",") + dim;
  }
  return layer === "dynamics"
    ? `${root} .grid-cell:not(.accent),${root} .tuplet-slot:not(.accent)${dim}`
    : `${root} .grid-cell:not(.ghost,.grace,.roll,.thirty-second,:has(.cell-technique-mark)),${root} .tuplet-slot:not(.ghost,.grace)${dim}`;
}
