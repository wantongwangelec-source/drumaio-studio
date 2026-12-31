import { describe, expect, it } from "vitest";
import { CELL_ACCENT, CELL_NORMAL, type CellState } from "../../drummer-shared/types/pattern";
import type { SongPayload } from "../api/client";
import { backingTrackTime } from "../audio/sourceTimeline";
import { canShiftHalfBeat, shiftSongBarlines } from "./barlineShift";

function makeSong(): SongPayload {
  const drums = ["Crash 2", "Snare", "Kick"];
  const total = 2;
  const cpb = 16;
  const grid: CellState[][] = drums.map(() => Array(total * cpb).fill(0));
  // Inverted 1-beat phase (like "也许不应该"): Snare on 0, 8; Kick on 4, 14; Crash on 4.
  grid[1][0] = CELL_NORMAL;
  grid[1][8] = CELL_NORMAL;
  grid[2][4] = CELL_ACCENT;
  grid[2][14] = CELL_NORMAL;
  grid[0][4] = CELL_NORMAL;
  // Bar 2
  grid[1][16] = CELL_NORMAL;
  grid[1][24] = CELL_NORMAL;
  grid[2][20] = CELL_NORMAL;
  return {
    name: "Phase Test",
    drums,
    grid,
    total,
    ts: 4,
    meter: [4, 4],
    cellsPerBar: cpb,
    bpm: 100, // 1 beat = 600ms, 1 cell = 150ms
    offsetMs: -1800,
    barBpm: { "1": 102 },
    sourceTempo: { bpm: 100, barBpmOverrides: { 1: 102 } },
    bars: [
      {
        bar: 1,
        imgBar: 0,
        cellTechniques: { "Snare:0": "snare-rimshot" },
        sticking: { "Snare:0": "R", "Snare:8": "L" },
        tuplets: [
          { start: 8, len: 2, count: 3, rows: ["Snare"], hits: [{ slot: 0, drums: { Snare: 1 } }] },
        ],
      },
      { bar: 2, imgBar: 0 },
    ],
    dynamics: [{ start: 4, len: 8, mode: "cresc" }],
    systemBreaks: [2],
    sectionMarks: { "1": "Intro", "2": "A" },
    loopRange: [0, 1],
    hasAudio: true,
    hasVideo: false,
    hasFullScore: false,
    scoreTitle: "Phase Test",
    subtitle: "",
    author: "",
    warnings: [],
  };
}

describe("barlineShift", () => {
  it("reports whether half-beat shift maps cleanly to integer 16th cells", () => {
    expect(canShiftHalfBeat([4, 4])).toBe(true);
    expect(canShiftHalfBeat([3, 4])).toBe(true);
    expect(canShiftHalfBeat([6, 8])).toBe(true);
    expect(canShiftHalfBeat([5, 16])).toBe(false);
  });

  it("shifts barlines later by 1 beat (+4 cells), preserves pickup notes by prepending a bar, and keeps audio timestamps invariant", () => {
    const song = makeSong();
    const cellMs = (60 / song.bpm / 4) * 1000; // 150ms
    const origKickAudio = backingTrackTime(4 * (cellMs / 1000), song.offsetMs);
    const origPickupSnareAudio = backingTrackTime(0 * (cellMs / 1000), song.offsetMs);

    const shifted = shiftSongBarlines(song, 4);

    // Pickup snare at old cell 0 moved to bar 1 cell 12 (prepended 1 bar, contentShift = +12).
    expect(shifted.total).toBe(3);
    expect(shifted.grid[1][12]).toBe(CELL_NORMAL);
    // Old bar 1 beat 2 kick (cell 4) now sits cleanly on bar 2 beat 1 (cell 16)!
    expect(shifted.grid[2][16]).toBe(CELL_ACCENT);
    expect(shifted.grid[0][16]).toBe(CELL_NORMAL);
    // Old bar 1 beat 3 snare (cell 8) now sits on bar 2 beat 2 (cell 20)!
    expect(shifted.grid[1][20]).toBe(CELL_NORMAL);
    // Old bar 2 beat 2 kick (cell 20) now sits on bar 3 beat 1 (cell 32)!
    expect(shifted.grid[2][32]).toBe(CELL_NORMAL);

    // Audio timestamps stay identical.
    expect(backingTrackTime(16 * (cellMs / 1000), shifted.offsetMs)).toBeCloseTo(origKickAudio, 3);
    expect(backingTrackTime(12 * (cellMs / 1000), shifted.offsetMs)).toBeCloseTo(origPickupSnareAudio, 3);

    // Metadata shifts cleanly with the content and prepended bar.
    expect(shifted.bars[0].cellTechniques).toEqual({ "Snare:12": "snare-rimshot" });
    expect(shifted.bars[0].sticking).toEqual({ "Snare:12": "R" });
    expect(shifted.bars[1].sticking).toEqual({ "Snare:4": "L" });
    expect(shifted.bars[1].tuplets?.[0].start).toBe(4);
    expect(shifted.dynamics?.[0].start).toBe(16);
    expect(shifted.barBpm).toEqual({ "2": 102 });
    expect(shifted.sourceTempo?.barBpmOverrides).toEqual({ 2: 102 });
    expect(shifted.systemBreaks).toEqual([3]);
    expect(shifted.sectionMarks).toEqual({ "2": "Intro", "3": "A" });
    expect(shifted.loopRange).toEqual([1, 2]);
  });

  it("shifts barlines earlier by half a beat (-2 cells) without dropping trailing notes and trims empty leading bars", () => {
    const song = makeSong();
    const cellMs = (60 / song.bpm / 4) * 1000;
    const origKickAudio = backingTrackTime(4 * (cellMs / 1000), song.offsetMs);

    const shifted = shiftSongBarlines(song, -2);
    expect(shifted.grid[2][6]).toBe(CELL_ACCENT);
    expect(backingTrackTime(6 * (cellMs / 1000), shifted.offsetMs)).toBeCloseTo(origKickAudio, 3);

    // Round-tripping back by +2 restores the exact original beat position.
    const roundTrip = shiftSongBarlines(shifted, 2);
    expect(roundTrip.grid[2][4]).toBe(CELL_ACCENT);
    expect(roundTrip.offsetMs).toBe(song.offsetMs);
    expect(roundTrip.total).toBe(song.total);
  });

  it("trims a newly empty leading bar after shifting barlines later without pickups", () => {
    const song = makeSong();
    // Clear pickup hits before cell 4 so shifting barlines +4 leaves no pickups in bar 0.
    song.grid[1][0] = 0;
    song.bars[0].cellTechniques = {};
    song.bars[0].sticking = { "Snare:8": "L" };
    const shifted = shiftSongBarlines(song, 4);
    expect(shifted.total).toBe(2);
    expect(shifted.grid[2][0]).toBe(CELL_ACCENT);
    expect(shifted.grid[1][4]).toBe(CELL_NORMAL);
    expect(shifted.offsetMs).toBe(-1800 - 4 * 150);
  });
});
