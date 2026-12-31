import { describe, expect, it } from "vitest";
import { CELL_ACCENT, CELL_NORMAL, type CellState, type TimeSignature } from "../types/pattern";
import { barSteps, gridStride, isPaddingCell } from "./meter";
import { reflowSongMeter, setBarMeter } from "./meterReflow";
import type { BarMeta, SongPayload } from "../../workbench/api/client";

const OFF = 0 as CellState;

function makeSong(bars: number, meter: TimeSignature = [4, 4], drums = ["Snare", "Kick"]): SongPayload {
  const cpb = (meter[0] * 16) / meter[1];
  return {
    name: "draft",
    drums,
    grid: drums.map(() => Array<CellState>(bars * cpb).fill(OFF)),
    total: bars,
    ts: meter[0],
    meter,
    cellsPerBar: cpb,
    bpm: 120,
    offsetMs: 0,
    barBpm: {},
    bars: Array.from({ length: bars }, (_, i) => ({ bar: i + 1, imgBar: i + 1, img: false, mr: 0, ins: false })),
    dynamics: [],
    systemBreaks: [],
    hasAudio: false,
    hasVideo: false,
    hasFullScore: false,
    warnings: [],
    scoreTitle: "draft",
    subtitle: "",
    author: "",
  };
}

/** Only the columns each bar really uses, concatenated — the music, without layout padding. */
function content(row: CellState[], song: SongPayload): CellState[] {
  const out: CellState[] = [];
  for (let bar = 0; bar < song.total; bar++) {
    const start = bar * song.cellsPerBar;
    out.push(...row.slice(start, start + barSteps(song, bar)));
  }
  return out;
}

describe("meterReflow — whole-score signature", () => {
  it("keeps sixteenth-note cells across denominator changes", () => {
    const song = makeSong(1);
    song.grid[0][7] = CELL_ACCENT;
    song.grid[0][8] = 2;
    song.grid[0][15] = 3;

    const half = reflowSongMeter(song, [4, 8]);
    expect(half.total).toBe(2);
    expect(half.cellsPerBar).toBe(8);
    expect(barSteps(half, 0)).toBe(8);
    expect(half.grid).toEqual(song.grid);

    const sixteenths = reflowSongMeter(half, [4, 16]);
    expect(sixteenths.total).toBe(4);

    // 2/2 is the same length as 4/4: the music lands back where it started.
    const back = reflowSongMeter(half, [2, 2]);
    expect(back.grid).toEqual(song.grid);
  });

  it("redistributes all cells, a crossing tuplet, dynamics and system breaks when 4/4 becomes 1/4", () => {
    const song = makeSong(2);
    song.grid[0][15] = CELL_ACCENT;
    song.grid[0][16] = 2;
    song.grid[0][31] = 5;
    song.bars[0].tuplets = [
      {
        start: 2,
        len: 8,
        count: 3,
        rows: ["Snare"],
        hits: [
          { slot: 0, drums: { Snare: 1 } },
          { slot: 1, drums: { Snare: 3 } },
          { slot: 2, drums: { Snare: 2 } },
        ],
      },
    ];
    song.dynamics = [{ start: 3, len: 13, mode: "cresc" }];
    // 1-based bars that open a new system or section. Source bar 2 becomes new bars 5–8.
    song.systemBreaks = [2];
    song.sectionMarks = { "1": "A", "2": "B" };

    const short = reflowSongMeter(song, [1, 4]);
    expect(short.total).toBe(8);
    expect(short.grid[0]).toEqual(song.grid[0]);
    // Both stay on the new bar that starts with source bar 2's first note.
    expect(short.systemBreaks).toEqual([5]);
    expect(short.sectionMarks).toEqual({ "1": "A", "5": "B" });
    // A crescendo over the same 13 sixteenths keeps its span and its shape.
    expect(short.dynamics).toEqual(song.dynamics);

    // The crossing triplet keeps its exact rational positions, split per bar.
    const tupletHits = Object.entries(
      short.bars.reduce<Record<string, number>>((acc, bar, i) => {
        for (const group of bar.tuplets ?? []) {
          for (const hit of group.hits) {
            const drums = Object.keys(hit.drums);
            for (const drum of drums) acc[drum] = (acc[drum] ?? 0) + 1;
          }
        }
        return acc;
      }, {}),
    );
    expect(tupletHits).toEqual([["Snare", 3]]);

    const back = reflowSongMeter(short, [4, 4]);
    expect(back.total).toBe(2);
  });

  it("retains tempo intervals and the local meter of bars that were not touched", () => {
    const song = makeSong(3);
    song.barBpm = { 2: 135 };
    song.bars[2].meter = [1, 4];
    song.grid[0][27] = CELL_ACCENT;

    const long = reflowSongMeter(song, [8, 4]);
    expect(long.total).toBe(3);
    expect(long.barBpm).toEqual({ 2: 135 });
    expect(long.bars[2].meter).toEqual([1, 4]);
    // Bar 2 (16 wide) starts at 32; the accent was at its 11th cell.
    expect(long.grid[0][43]).toBe(CELL_ACCENT);
    expect(barSteps(long, 2)).toBe(4);
    expect(isPaddingCell(long, 2, 36)).toBe(true);
  });

  it("throws rather than silently exceeding the bar limit", () => {
    expect(() => reflowSongMeter(makeSong(129), [1, 4])).toThrow(/bar limit/i);
  });
});

describe("meterReflow — a single bar's meter", () => {
  it("repacks the grid and shifts per-bar data without moving the other bars", () => {
    const song = makeSong(3);
    song.grid[0][0] = 1;
    song.grid[0][24] = 5;
    song.grid[0][31] = 2;
    song.grid[0][40] = 10;

    const mixed = setBarMeter(song, 1, [6, 8]);
    expect(mixed.bars[1].meter).toEqual([6, 8]);
    // Bar 1 shrinks to 12 columns. Its last 4 columns hold a ghost note (flat 31), so they are
    // not discarded: they become one more 4/4 bar. Four bars at a 16-column stride = 64 columns,
    // exactly as drummer's `repacks the grid and shifts overrides` case.
    expect(mixed.total).toBe(4);
    expect(mixed.cellsPerBar).toBe(16);
    expect(mixed.grid[0]).toHaveLength(64);
    // 1 @0 stays; 5 @24 is inside the shortened bar 1; the ghost @31 moved to the overflow bar
    // (28 + 7 = 35); 10 @40 followed bar 2, which starts after the overflow bar (48 + 8 = 56).
    expect([mixed.grid[0][0], mixed.grid[0][24], mixed.grid[0][35], mixed.grid[0][56]]).toEqual([1, 5, 2, 10]);

    // Back to the default meter: the layout and the music are exactly restored.
    const reset = setBarMeter(mixed, 1, null);
    expect(reset.bars[1].meter).toBeUndefined();
    expect(reset.grid).toEqual(mixed.grid);
  });

  it("keeps following bars and their overrides when a local meter shrinks", () => {
    const song = makeSong(3);
    song.grid[0][4] = 1;
    song.grid[0][15] = 2;
    song.grid[0][18] = CELL_ACCENT;
    song.barBpm = { 2: 152 };

    const short = setBarMeter(song, 0, [1, 4]);
    // The remaining 12 sixteenths of bar 0 carry a ghost note, so they become 3 extra bars.
    expect(short.total).toBe(4);
    expect(short.bars[0].meter).toEqual([1, 4]);
    expect(short.grid[0][16]).toBe(1);
    expect(short.grid[0][27]).toBe(2);
    expect(short.grid[0][34]).toBe(CELL_ACCENT);
    // The tempo override followed its bar (source bar 1 is now bar 2).
    expect(short.barBpm).toEqual({ 3: 152 });
  });

  it("does not spawn extra bars when the dropped part of a bar is empty", () => {
    const song = makeSong(2);
    song.grid[0][0] = 1;

    const short = setBarMeter(song, 0, [1, 4]);
    expect(short.total).toBe(2);
    expect(short.bars[0].meter).toEqual([1, 4]);
    expect(short.grid[0][0]).toBe(1);
    // Bar 0 is 4 columns, bar 1 keeps its 16: 20 columns of music in all, nothing lost or added.
    expect(content(short.grid[0], short)).toEqual([1, ...Array<CellState>(19).fill(OFF)]);
  });

  it("never leaves a note in padding", () => {
    const song = makeSong(2, [4, 4]);
    song.grid[0][15] = CELL_ACCENT;
    const mixed = setBarMeter(song, 0, [3, 4]);
    // Shrinking bar 0 from 16 to 12 cells: the accent on its last cell must survive, in a new bar.
    expect(content(mixed.grid[0], mixed)).toContain(CELL_ACCENT);
    for (let bar = 0; bar < mixed.total; bar++) {
      const start = bar * mixed.cellsPerBar;
      for (let cell = barSteps(mixed, bar); cell < mixed.cellsPerBar; cell++) {
        expect(mixed.grid[0][start + cell]).toBe(OFF);
      }
    }
    expect(mixed.grid[0].length).toBe(mixed.total * gridStride(mixed));
  });
});
