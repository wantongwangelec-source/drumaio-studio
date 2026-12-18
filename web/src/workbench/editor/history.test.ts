import { describe, expect, it } from "vitest";
import { computeBarStarts, locateTimeCell, timeForBarCell } from "./history";
import { sixteenthSteps } from "../../drummer-shared/domain/meter";
import type { TimeSignature } from "../../drummer-shared/types/pattern";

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
