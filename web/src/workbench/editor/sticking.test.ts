import { describe, expect, it } from "vitest";
import type { SongPayload } from "../api/client";
import { clearCellSticking, editCellSticking, pruneSongSticking } from "./sticking";

function makeSong(): SongPayload {
  return {
    name: "Test",
    bpm: 120,
    meter: [4, 4],
    cellsPerBar: 16,
    drums: ["Kick", "Snare"],
    grid: [
      [1, ...Array(15).fill(0)],
      [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0],
    ],
    bars: [{ bar: 1, imgBar: 1 }],
    warnings: [],
    hasSource: false,
    hasAudio: false,
  } as unknown as SongPayload;
}

describe("editor sticking helpers", () => {
  it("edits single and double sticking, guards invalid indices/drums, and removes empty maps", () => {
    const song = makeSong();
    // Out-of-range bar/cell are no-ops returning same song object
    expect(editCellSticking(song, 5, 0, 0, 0, "R")).toBe(song);
    expect(editCellSticking(song, 0, 0, -1, 0, "R")).toBe(song);
    expect(editCellSticking(song, 0, 0, 16, 0, "R")).toBe(song);
    expect(editCellSticking(song, 0, 99, 0, 0, "R")).toBe(song);

    // Valid snare note accepts sticking
    const withR = editCellSticking(song, 0, 1, 4, 0, "R");
    expect(withR.bars[0].sticking?.["Snare:4"]).toBe("R");

    // Double-32nd snare accepts second-part hand
    const withDouble = editCellSticking(withR, 0, 1, 12, 0, "R");
    const withBoth = editCellSticking(withDouble, 0, 1, 12, 1, "L");
    expect(withBoth.bars[0].sticking?.["Snare:12"]).toBe("RL");

    // Removing the only sticking clears bars[0].sticking to undefined
    const cleared = editCellSticking(withR, 0, 1, 4, 0, null);
    expect(cleared.bars[0].sticking).toBeUndefined();
  });

  it("clears cell sticking cleanly and ignores bars without sticking", () => {
    const song = makeSong();
    expect(clearCellSticking(song, 0, 1, 4)).toBe(song);
    const withR = editCellSticking(song, 0, 1, 4, 0, "R");
    expect(clearCellSticking(withR, 0, 1, 0)).toBe(withR);
    expect(clearCellSticking(withR, 0, 1, 4).bars[0].sticking).toBeUndefined();
  });

  it("prunes stale sticking entries after notes are removed or keeps clean bars unchanged", () => {
    const song = makeSong();
    expect(pruneSongSticking(song)).toBe(song);

    const withSticking: SongPayload = {
      ...song,
      bars: [{ bar: 1, imgBar: 1, sticking: { "Snare:4": "R", "Snare:2": "L" } }],
    };
    const pruned = pruneSongSticking(withSticking);
    expect(pruned.bars[0].sticking).toEqual({ "Snare:4": "R" });
    expect(pruneSongSticking(pruned)).toBe(pruned);
  });
});
