import { describe, expect, it } from "vitest";
import { computeBarStarts, duplicateBarAfter, locateTimeCell, pasteBarIntoSong, timeForBarCell } from "./history";
import { sixteenthSteps } from "../../drummer-shared/domain/meter";
import { CELL_NORMAL, CELL_OFF, type CellState, type TimeSignature } from "../../drummer-shared/types/pattern";
import type { SongPayload } from "../api/client";

// Drummer's fixed-sixteenth model: every bar is laid out with the widest bar's column count, so a
// 6/8 bar in a score with a 4/4 bar owns 16 columns but only plays the first 12.
const stride = 16;

/** Real cells of each bar, the way playback must divide a bar's duration. */
const cellsOf = (...meters: TimeSignature[]) => meters.map(sixteenthSteps);

describe("computeBarStarts with per-bar meters", () => {
  it("gives a 6/8 bar three quarter notes, not the four its 16-column stride suggests", () => {
    // 120 BPM: a quarter note is 0.5 s. 6/8 lasts 1.5 s; 4/4 lasts 2 s.
    expect(computeBarStarts(2, 120, {}, 4, cellsOf([6, 8], [4, 4]))).toEqual([0, 1.5, 3.5]);
  });

  it("keeps a plain beats-per-bar score exactly as before", () => {
    // 120 BPM: a quarter note is 0.5 s, so 4/4 is 2 s and 3/4 is 1.5 s.
    expect(computeBarStarts(2, 120, {}, 4, [16, 16])).toEqual([0, 2, 4]);
    expect(computeBarStarts(2, 120, {}, 3, [12, 12])).toEqual([0, 1.5, 3]);
  });

  it("measures a 7/8 bar as three and a half quarter notes", () => {
    expect(computeBarStarts(1, 120, {}, 7, [14])[1]).toBeCloseTo(1.75, 10);
  });

  it("still honours per-bar tempo", () => {
    // Bar 1 at 120 BPM is 2 s; bar 2 at 60 BPM is 4 s.
    expect(computeBarStarts(2, 120, { 2: 60 }, 4, [16, 16])).toEqual([0, 2, 6]);
  });
});

describe("cell timing inside a padded bar", () => {
  const starts = computeBarStarts(1, 120, {}, 6, cellsOf([6, 8])); // one 6/8 bar: 1.5 s
  const cells = [12];

  it("spreads the bar's twelve real cells across its whole duration", () => {
    expect(timeForBarCell(0, 0, starts, stride, cells)).toBe(0);
    expect(timeForBarCell(0, 12, starts, stride, cells)).toBeCloseTo(1.5, 10);
  });

  it("maps a time in the last real cell to that cell, never into padding", () => {
    // 1.49 s is 98.9% through the bar; with a 16-column stride it would land on cell 15 (padding).
    expect(locateTimeCell(1.49, starts, stride, cells)).toEqual({ barIndex: 0, cellIndex: 11 });
  });

  it("does not change a bar that fills its stride", () => {
    const s4 = computeBarStarts(1, 120, {}, 4, [16]); // 2 s
    expect(locateTimeCell(1.99, s4, 16, [16])).toEqual({ barIndex: 0, cellIndex: 15 });
    expect(timeForBarCell(0, 8, s4, 16, [16])).toBeCloseTo(1, 10);
  });
});

describe("pasteBarIntoSong and duplicateBarAfter metadata", () => {
  function makeSong(): SongPayload {
    return {
      name: "CopyTest",
      drums: ["Snare", "Kick"],
      grid: [
        Array<CellState>(32).fill(CELL_OFF),
        Array<CellState>(32).fill(CELL_OFF),
      ],
      total: 2,
      ts: 4,
      meter: [4, 4],
      cellsPerBar: 16,
      bpm: 120,
      offsetMs: 0,
      barBpm: { "2": 132 },
      bars: [
        { bar: 1, imgBar: 1, img: false, mr: 0, ins: false, tuplets: [] },
        { bar: 2, imgBar: 2, img: false, mr: 0, ins: false, tuplets: [] },
      ],
      dynamics: [{ start: 16, len: 8, mode: "cresc" }],
      systemBreaks: [],
      hasAudio: false,
      hasVideo: false,
      hasFullScore: false,
      warnings: [],
      scoreTitle: "CopyTest",
      subtitle: "",
      author: "",
    };
  }

  it("pastes hits, tuplets, cellTechniques, sticking, custom barBpm, and custom meter (3/4 into 4/4 score)", () => {
    const song = makeSong();
    const pasted = pasteBarIntoSong(song, 1, {
      drums: ["Snare", "Kick"],
      cellsPerBar: 16,
      cells: 12,
      gridByDrum: {
        Snare: [CELL_NORMAL, ...Array<CellState>(11).fill(CELL_OFF)],
        Kick: [CELL_OFF, CELL_OFF, CELL_NORMAL, ...Array<CellState>(9).fill(CELL_OFF)],
      },
      tuplets: [{ start: 4, len: 4, count: 3, rows: ["Snare"], hits: [{ slot: 0, drums: { Snare: 1 } }] }],
      cellTechniques: { "Snare:0": "snare-rimshot" },
      sticking: { 0: "R", 2: "L" },
      meter: [3, 4],
      barBpm: 142,
    });
    expect(pasted.cellsPerBar).toBe(16);
    expect(pasted.bars[1].meter).toEqual([3, 4]);
    expect(pasted.barBpm["2"]).toBe(142);
    expect(pasted.bars[1].tuplets).toHaveLength(1);
    expect(pasted.bars[1].cellTechniques).toEqual({ "Snare:0": "snare-rimshot" });
    expect(pasted.bars[1].sticking).toEqual({ 0: "R", 2: "L" });
    expect(pasted.grid[0][16]).toBe(CELL_NORMAL);
    expect(pasted.grid[1][18]).toBe(CELL_NORMAL);
    expect(pasted.grid[0].slice(28, 32)).toEqual([0, 0, 0, 0]);
  });

  it("repacks cellsPerBar when pasting a wider 5/4 bar and shrinks back when replaced by 4/4", () => {
    const song = makeSong();
    const wider = pasteBarIntoSong(song, 0, {
      drums: ["Snare", "Kick"],
      cellsPerBar: 20,
      cells: 20,
      gridByDrum: {
        Snare: Array.from({ length: 20 }, (_, i) => (i === 18 ? CELL_NORMAL : CELL_OFF)),
        Kick: Array<CellState>(20).fill(CELL_OFF),
      },
      meter: [5, 4],
      barBpm: 110,
    });
    expect(wider.cellsPerBar).toBe(20);
    expect(wider.bars[0].meter).toEqual([5, 4]);
    expect(wider.barBpm["1"]).toBe(110);
    expect(wider.grid[0][18]).toBe(CELL_NORMAL);
    expect(wider.dynamics).toEqual([{ start: 20, len: 8, mode: "cresc" }]);

    const restored = pasteBarIntoSong(wider, 0, {
      drums: ["Snare", "Kick"],
      cellsPerBar: 16,
      cells: 16,
      gridByDrum: {
        Snare: Array<CellState>(16).fill(CELL_OFF),
        Kick: Array<CellState>(16).fill(CELL_OFF),
      },
      meter: [4, 4],
      barBpm: undefined,
    });
    expect(restored.cellsPerBar).toBe(16);
    expect(restored.bars[0].meter).toBeUndefined();
    expect(restored.barBpm["1"]).toBeUndefined();
    expect(restored.dynamics).toEqual([{ start: 16, len: 8, mode: "cresc" }]);
  });

  it("copies custom barBpm when duplicating a bar with an override", () => {
    const song = makeSong();
    const dup1 = duplicateBarAfter(song, 0);
    expect(dup1.barBpm).toEqual({ "3": 132 });
    const dup2 = duplicateBarAfter(song, 1);
    expect(dup2.barBpm).toEqual({ "2": 132, "3": 132 });
  });
});
