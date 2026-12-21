import { describe, expect, it } from "vitest";
import {
  CELL_ACCENT,
  CELL_DOUBLE_32,
  CELL_GHOST,
  CELL_GRACE,
  CELL_NORMAL,
  CELL_OFF,
  CELL_SECOND_32,
  type CellState,
  type PatternTuplet,
} from "../../drummer-shared/types/pattern";
import type { SongPayload } from "../api/client";
import { collapseSongTupletsToShuffle, tryCollapseTupletToShuffle } from "./shuffleCollapse";

function blankSong(tuplets: PatternTuplet[], overrides: Partial<SongPayload> = {}): SongPayload {
  const drums = ["Kick", "Snare", "Hi-Hat Closed"];
  const cpb = overrides.cellsPerBar ?? 16;
  return {
    name: "ShuffleCollapseTest",
    drums,
    grid: drums.map(() => Array<CellState>(cpb).fill(CELL_OFF)),
    total: 1,
    meter: [4, 4],
    ts: 4,
    cellsPerBar: cpb,
    bpm: 96,
    offsetMs: 0,
    grooveFeel: "straight",
    barBpm: {},
    bars: [{ bar: 1, imgBar: 0, img: false, mr: 0, ins: false, tuplets }],
    dynamics: [],
    systemBreaks: [],
    hasAudio: false,
    hasVideo: false,
    hasFullScore: false,
    warnings: [],
    scoreTitle: "ShuffleCollapseTest",
    subtitle: "",
    author: "Drumaio",
    ...overrides,
  };
}

describe("shuffleCollapse", () => {
  it("maps 3-tuplet slot 2 exactly to cell 2 (not cell 3) preserving flam, ghost, accent, and sticking", () => {
    const triplet: PatternTuplet = {
      start: 0,
      len: 4,
      count: 3,
      hits: [
        { slot: 0, drums: { Kick: 1, "Hi-Hat Closed": 1 }, sticking: { "Hi-Hat Closed": "R" } },
        { slot: 1, drums: { Snare: 2 }, sticking: { Snare: "l" } },
        { slot: 2, drums: { "Hi-Hat Closed": 3, Snare: 1 }, graceDrums: ["Snare"], sticking: { "Hi-Hat Closed": "R" } },
      ],
    };
    const song = blankSong([triplet]);
    const res = collapseSongTupletsToShuffle(song);
    expect(res.collapsed).toBe(1);
    expect(res.kept).toBe(0);
    expect(res.song.grooveFeel).toBe("shuffle-8");
    expect(res.song.bars[0].tuplets).toEqual([]);
    // Kick slot 0 -> cell 0
    expect(res.song.grid[0][0]).toBe(CELL_NORMAL);
    // Snare slot 1 -> cell 1 ghost; slot 2 -> cell 2 flam (NOT cell 3!)
    expect(res.song.grid[1][1]).toBe(CELL_GHOST);
    expect(res.song.grid[1][2]).toBe(CELL_GRACE);
    expect(res.song.grid[1][3]).toBe(CELL_OFF);
    // Hi-Hat Closed slot 0 -> cell 0 normal; slot 2 -> cell 2 accent (NOT cell 3!)
    expect(res.song.grid[2][0]).toBe(CELL_NORMAL);
    expect(res.song.grid[2][2]).toBe(CELL_ACCENT);
    expect(res.song.grid[2][3]).toBe(CELL_OFF);
    expect(res.song.bars[0].sticking).toEqual({
      "Hi-Hat Closed:0": "R",
      "Snare:1": "l",
      "Hi-Hat Closed:2": "R",
    });
  });

  it("maps 6-tuplet and 12-tuplet shuffle hits including 32nd pairs and second-half 32nds", () => {
    const six: PatternTuplet = {
      start: 0,
      len: 4,
      count: 6,
      hits: [
        { slot: 0, drums: { "Hi-Hat Closed": 1 }, sticking: { "Hi-Hat Closed": "R" } },
        { slot: 1, drums: { "Hi-Hat Closed": 1 }, sticking: { "Hi-Hat Closed": "L" } },
        { slot: 3, drums: { Snare: 1 }, sticking: { Snare: "r" } },
        { slot: 4, drums: { "Hi-Hat Closed": 1 } },
        { slot: 5, drums: { Kick: 1 } },
      ],
    };
    const twelve: PatternTuplet = {
      start: 4,
      len: 4,
      count: 12,
      hits: [
        { slot: 8, drums: { Snare: 1 } },  // 2/3 -> cell 2 half 0
        { slot: 9, drums: { Snare: 1 } },  // 3/4 -> cell 2 half 1
      ],
    };
    const song = blankSong([six, twelve]);
    const res = collapseSongTupletsToShuffle(song);
    expect(res.collapsed).toBe(2);
    expect(res.kept).toBe(0);
    // 6-tuplet: slot 0+1 -> cell 0 double 32nd; slot 3 -> cell 1 second 32nd; slot 4 -> cell 2; slot 5 -> cell 3
    expect(res.song.grid[2][0]).toBe(CELL_DOUBLE_32);
    expect(res.song.grid[1][1]).toBe(CELL_SECOND_32);
    expect(res.song.grid[2][2]).toBe(CELL_NORMAL);
    expect(res.song.grid[0][3]).toBe(CELL_NORMAL);
    expect(res.song.bars[0].sticking).toEqual({
      "Hi-Hat Closed:0": "RL",
      "Snare:1": "-r",
    });
    // 12-tuplet: slot 8+9 -> cell 6 (beat 1 cell 2) double 32nd
    expect(res.song.grid[1][6]).toBe(CELL_DOUBLE_32);
  });

  it("supports trailing 7/8 half-beat triplets (len=2, count=3)", () => {
    const halfBeat: PatternTuplet = {
      start: 12,
      len: 2,
      count: 3,
      hits: [
        { slot: 0, drums: { "Hi-Hat Closed": 1 } },
        { slot: 1, drums: { "Hi-Hat Closed": 1 } },
        { slot: 2, drums: { Snare: 1 } },
      ],
    };
    const song = blankSong([halfBeat], { meter: [7, 8], ts: 7, cellsPerBar: 14 });
    const res = collapseSongTupletsToShuffle(song);
    expect(res.collapsed).toBe(1);
    expect(res.song.grid[2][12]).toBe(CELL_DOUBLE_32);
    expect(res.song.grid[1][13]).toBe(CELL_NORMAL);
  });

  it("keeps incompatible tuplets (5-tuplet, mixed-kind 32nd pair, non-shuffle 1/12) untouched", () => {
    const five: PatternTuplet = {
      start: 0,
      len: 4,
      count: 5,
      hits: [{ slot: 1, drums: { Snare: 1 } }],
    };
    const mixed: PatternTuplet = {
      start: 4,
      len: 4,
      count: 6,
      hits: [
        { slot: 0, drums: { Snare: 2 } },
        { slot: 1, drums: { Snare: 1 } },
      ],
    };
    const nonShuffleTwelve: PatternTuplet = {
      start: 8,
      len: 4,
      count: 12,
      hits: [{ slot: 1, drums: { Snare: 1 } }],
    };
    const song = blankSong([five, mixed, nonShuffleTwelve]);
    const res = collapseSongTupletsToShuffle(song);
    expect(res.collapsed).toBe(0);
    expect(res.kept).toBe(3);
    expect(res.song.bars[0].tuplets).toHaveLength(3);
    expect(tryCollapseTupletToShuffle(five, song.grid, song.drums, 0, 16)).toBeNull();
    expect(tryCollapseTupletToShuffle(mixed, song.grid, song.drums, 0, 16)).toBeNull();
    expect(tryCollapseTupletToShuffle(nonShuffleTwelve, song.grid, song.drums, 0, 16)).toBeNull();
  });
});
