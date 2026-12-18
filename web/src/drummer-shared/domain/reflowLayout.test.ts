import { describe, expect, it } from "vitest";
import type { CellState, TimeSignature } from "../types/pattern";
import { compactRow, compactToFlat, expandRow, flatToCompact } from "./reflowGrid";
import { planReflow } from "./reflowLayout";

const steps = ([beats, den]: TimeSignature) => (beats * 16) / den;

/** A 4/4 score of `n` bars where `hits` are flat columns that carry a note. */
function source(bars: number, hits: number[] = [], overrides: (TimeSignature | null)[] = []) {
  const widths = Array.from({ length: bars }, (_, i) => steps(overrides[i] ?? [4, 4]));
  return {
    widths,
    overrides,
    defaultMeter: [4, 4] as TimeSignature,
    hasContent: (from: number, to: number) => hits.some((h) => h >= from && h < to),
  };
}

describe("reflowGrid column spaces", () => {
  it("strips padding and lays it back out", () => {
    // One 4/4 bar followed by one 6/8 bar padded to the 16-column stride.
    const row: CellState[] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 9, 9, 9];
    const starts = [0, 16, 28];
    const compact = compactRow(row, starts, 16);
    expect(compact).toHaveLength(28);
    expect(compact[16]).toBe(2);
    expect(compact).not.toContain(9); // padding is discarded, never treated as music

    const back = expandRow(compact, [{ start: 0, end: 16 }, { start: 16, end: 28 }], 16);
    expect(back).toHaveLength(32);
    expect(back.slice(0, 28)).toEqual(compact);
    expect(back.slice(28)).toEqual([0, 0, 0, 0]); // padding is written back as off
  });

  it("maps a column in the padding to the bar's end boundary", () => {
    const starts = [0, 12, 28];
    // Column 15 is padding of a 12-wide bar 0. It clamps to the bar's END (12), not its last
    // cell: this is a range endpoint, so a marker pointing past a short bar lands on its barline.
    expect(flatToCompact(15, starts, 16, 2)).toBe(12);
    expect(flatToCompact(12, starts, 16, 2)).toBe(12);
    expect(flatToCompact(5, starts, 16, 2)).toBe(5);
    // A column past the last bar clamps to the end of the score.
    expect(flatToCompact(99, starts, 16, 2)).toBe(28);
    expect(compactToFlat(20, [{ start: 0, end: 12 }, { start: 12, end: 28 }], 16)).toBe(24);
  });
});

describe("planReflow — whole score", () => {
  it("cuts every default-meter bar at the new width", () => {
    // 2 bars of 4/4 → 1/4 gives 8 bars of 4 columns.
    const layout = planReflow(source(2), [1, 4]);
    expect(layout.slices.map((s) => s.end - s.start)).toEqual(Array(8).fill(4));
    expect(layout.oldStarts).toEqual([0, 16, 32]);
  });

  it("keeps a bar's own meter and only re-cuts the rest", () => {
    // 3 bars: 4/4, 4/4, 1/4(own) → default 8/4. The first 32 columns merge into one 8/4 bar.
    const layout = planReflow(source(3, [], [null, null, [1, 4]]), [8, 4]);
    expect(layout.slices).toEqual([
      { start: 0, end: 32, meter: [8, 4], width: 32 },
      { start: 32, end: 36, meter: [1, 4], width: 4 },
    ]);
  });

  it("rejects a reflow past the bar limit", () => {
    expect(() => planReflow(source(129), [1, 4])).toThrow(/bar limit/);
  });

  it("reserves the full bar width when a tempo boundary cuts a wide bar short", () => {
    // 2 bars of 4/4 → 8/4, but bar 1 is at a different tempo so the two must not merge. Each
    // becomes an 8/4 bar holding only 16 columns of music: `end - start` is 16, `width` is 32.
    const layout = planReflow({ ...source(2), tempos: [120, 135] }, [8, 4]);
    expect(layout.slices).toEqual([
      { start: 0, end: 16, meter: [8, 4], width: 32 },
      { start: 16, end: 32, meter: [8, 4], width: 32 },
    ]);
    // Without the tempo change the two bars merge into one full 8/4 bar.
    const merged = planReflow(source(2), [8, 4]);
    expect(merged.slices).toEqual([{ start: 0, end: 32, meter: [8, 4], width: 32 }]);
  });
});

describe("planReflow — one bar", () => {
  it("narrows the bar, drops the empty gap and pulls the following bars up", () => {
    // Bar 1 of 3 → 6/8 (12 columns). Its last 4 columns are empty, so they are dropped and bar 2
    // moves up: the slices select compact columns [0,16) [16,28) [32,48).
    const layout = planReflow(source(3), [4, 4], { bar: 1, meter: [6, 8] });
    expect(layout.slices).toEqual([
      { start: 0, end: 16, meter: [4, 4], width: 16 },
      { start: 16, end: 28, meter: [6, 8], width: 12 },
      { start: 32, end: 48, meter: [4, 4], width: 16 },
    ]);
  });

  it("spills the dropped part into extra default-meter bars only when it has content", () => {
    // Bar 0 → 1/4. A hit at flat column 15 (the bar's last sixteenth) is past the new barline,
    // so the remaining 12 columns are kept as three more 4/4 bars.
    const withContent = planReflow(source(3, [15]), [4, 4], { bar: 0, meter: [1, 4] });
    expect(withContent.slices.map((s) => s.meter)).toEqual([[1, 4], [4, 4], [4, 4], [4, 4]]);

    // The same hit inside the first beat stays inside the shortened bar: no extra bars.
    const inside = planReflow(source(3, [2]), [4, 4], { bar: 0, meter: [1, 4] });
    expect(inside.slices).toHaveLength(3);

    // A hit in the NEXT bar is not overflow of this bar.
    const nextBar = planReflow(source(3, [18]), [4, 4], { bar: 0, meter: [1, 4] });
    expect(nextBar.slices).toHaveLength(3);
  });

  it("returns the bar to the score default with null", () => {
    const layout = planReflow(source(2, [], [[6, 8], null]), [4, 4], { bar: 0, meter: null });
    expect(layout.slices).toEqual([
      { start: 0, end: 12, meter: [4, 4], width: 16 }, // 12 columns of a 4/4 bar…
      { start: 12, end: 28, meter: [4, 4], width: 16 }, // …and the rest, re-cut at the next barline
    ]);
  });
});
