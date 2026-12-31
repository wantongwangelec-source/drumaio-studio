import { expect, it } from "vitest";
import type { CellState } from "../../drummer-shared/types/pattern";
import type { SongPayload } from "../api/client";
import { layerCss, layerFingerprint, layerStatus, markLayer } from "./layers";
import { sanitizePlayer } from "./player";

const DRUMS = ["Tom 1", "Hi-Hat Closed", "Snare", "Kick"];
function song(): SongPayload {
  const s = {
    name: "S", drums: DRUMS, grid: DRUMS.map(() => Array<CellState>(16).fill(0)), total: 1, ts: 4, meter: [4, 4], cellsPerBar: 16,
    bpm: 120, offsetMs: 0, barBpm: {}, bars: [{ bar: 1, imgBar: 0 }], dynamics: [], systemBreaks: [], hasAudio: false,
    hasVideo: false, hasFullScore: false, warnings: [], scoreTitle: "", subtitle: "", author: "",
  } as unknown as SongPayload;
  s.grid[3][0] = 1; s.grid[2][4] = 10; s.grid[2][7] = 2; s.grid[1][0] = 1;
  s.bars[0].tuplets = [{ start: 8, len: 4, count: 3, rows: ["Tom 1"], hits: [{ slot: 0, drums: { "Tom 1": 1 }, graceDrums: ["Tom 1"] }] }];
  s.bars[0].cellTechniques = { "Hi-Hat Closed:0": "hihat-pedal" };
  return s;
}

it("counts strokes by layer, including tuplets, techniques and overlapping accents", () => {
  expect(layerStatus(song()).map((s) => s.strokes)).toEqual([2, 1, 1, 3, 1]);
});

it("marks a finished layer stale only when that layer changes", () => {
  const done = markLayer(song(), "skeleton", true);
  const other = { ...done, grid: done.grid.map((r) => [...r]) };
  other.grid[1][2] = 1;
  expect(layerStatus(other)[0]).toMatchObject({ done: true, changed: false });
  other.grid[3][8] = 1;
  expect(layerStatus(other)[0]).toMatchObject({ done: true, changed: true });
  expect(markLayer(other, "skeleton", false).layerReview).toEqual({});
  expect(layerFingerprint(song(), "timeline")).not.toBe(layerFingerprint(song(), "fills"));
});

it("dims by row for drum layers and by stroke for the others", () => {
  expect(layerCss(DRUMS, "skeleton")).toContain('[data-drum-idx="1"]');
  expect(layerCss(DRUMS, "skeleton")).not.toContain('[data-drum-idx="3"]');
  expect(layerCss(DRUMS, "dynamics")).toContain(":not(.accent)");
});

it("repairs stored player settings", () => {
  expect(sanitizePlayer({ oneHandBpm: 9999, missing: ["Tom 2", "Cowbell"], leftHanded: "yes" }))
    .toEqual({ leftHanded: false, doublePedal: true, oneHandBpm: 300, oneFootBpm: 180, missing: ["Tom 2"] });
});
