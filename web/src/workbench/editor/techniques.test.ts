import { expect, it } from "vitest";
import { reflowSongMeter } from "../../drummer-shared/domain/meterReflow";
import { gridToVexflowEvents } from "../../drummer-shared/utils/vexflowNotation";
import { renderBarNotation } from "../../drummer-shared/utils/vexflowRenderer";
import type { SongPayload } from "../api/client";
import { clearBarAt, duplicateBarAfter } from "./history";
import { editCellTechnique, pruneCellTechniques } from "./techniques";
import { resolveEditedHiHats } from "./hiHatEditing";

const score: SongPayload = {
  grid: [[...Array(12).fill(0), 2, 0, 0, 0]],
  drums: ["Snare"], total: 1, ts: 4, meter: [4, 4], cellsPerBar: 16,
  bars: [{ bar: 1, imgBar: 0 }], dynamics: [], systemBreaks: [], barBpm: {},
  name: "Study", bpm: 120, offsetMs: 0, hasAudio: false, hasVideo: false, hasFullScore: false,
  warnings: [], scoreTitle: "Study", subtitle: "", author: "",
};

it("keeps the technique on the existing hit through duplication and meter reflow", () => {
  const edited = editCellTechnique(score, 0, [0, 0], [12, 12], "snare-rimshot");
  expect(edited.grid[0][12]).toBe(2);
  expect(duplicateBarAfter(edited, 0).bars[1].cellTechniques).toEqual({ "Snare:12": "snare-rimshot" });
  expect(reflowSongMeter(edited, [3, 4]).bars[1].cellTechniques).toEqual({ "Snare:0": "snare-rimshot" });
  expect(clearBarAt(edited, 0).bars[0].cellTechniques).toEqual({});
  expect(pruneCellTechniques({ ...edited, grid: [Array(16).fill(0)] }).bars[0].cellTechniques).toEqual({});
});

it("puts pedal hi-hat in the lower voice while retaining cross-stick on the snare", () => {
  const { upper, lower } = gridToVexflowEvents([[1], [2]], ["Hi-Hat Closed", "Snare"],
    { "Hi-Hat Closed:0": "hihat-pedal", "Snare:0": "snare-cross-stick" });
  expect(lower[0].drums[0]).toMatchObject({ drum: "Hi-Hat Closed", technique: "hihat-pedal" });
  expect(upper[0].drums[0]).toMatchObject({ kind: "ghost", technique: "snare-cross-stick" });
});

it("keeps the other 32nd when an opposite hat replaces only one attack", () => {
  const base: SongPayload = { ...score, drums: ["Hi-Hat Closed", "Hi-Hat Open"],
    grid: [[0, ...Array(15).fill(0)], [4, ...Array(15).fill(0)]] };
  const changed: SongPayload = { ...base, grid: [[6, ...Array(15).fill(0)], base.grid[1]] };
  expect(resolveEditedHiHats(base, changed).grid.map((row) => row[0])).toEqual([6, 5]);
});

it("resolves a new tuplet hit only against another hat at the same position", () => {
  const base: SongPayload = { ...score, drums: ["Hi-Hat Closed", "Hi-Hat Open"],
    grid: [Array(16).fill(0), [1, 1, ...Array(14).fill(0)]] };
  const changed: SongPayload = { ...base, bars: [{ ...base.bars[0],
    tuplets: [{ start: 0, len: 4, count: 3, rows: ["Hi-Hat Closed"], hits: [{ slot: 0, drums: { "Hi-Hat Closed": 1 } }] }] }] };
  expect(resolveEditedHiHats(base, changed).grid[1].slice(0, 2)).toEqual([0, 1]);
});

it("draws technique marks and dynamics in the shared SVG", () => {
  const host = document.createElement("div");
  renderBarNotation(
    host,
    [
      [1, ...Array(15).fill(0)],
      [1, ...Array(15).fill(0)],
    ],
    ["Hi-Hat Closed", "Snare"],
    {
      cellTechniques: { "Snare:0": "snare-rimshot" },
      dynamics: [{ start: 0, len: 4, mode: "cresc" }],
    },
  );
  const rimshot = host.querySelector(".vf-technique-snare-rimshot");
  expect(rimshot).not.toBeNull();
  expect(rimshot?.getAttribute("d")).toBe("M-6.8 4.8L6.8 -4.8");
  expect(rimshot?.getAttribute("stroke-linecap")).toBe("round");
  expect(rimshot?.getAttribute("stroke-width")).toBe("1.45");
  expect(host.querySelector(".vf-dynamics-cresc")).not.toBeNull();
});
