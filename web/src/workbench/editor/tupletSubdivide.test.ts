import { describe, expect, it } from "vitest";
import type { PatternTuplet } from "../../drummer-shared/types/pattern";
import { scaleTupletExact, subdivideTupletSlot } from "./tupletSubdivide";

describe("tupletSubdivide", () => {
  const triplet: PatternTuplet = {
    start: 0,
    len: 4,
    count: 3,
    rows: ["Snare", "Hi-Hat Closed"],
    hits: [
      {
        slot: 0,
        drums: { Snare: 1, "Hi-Hat Closed": 1 },
        graceDrums: ["Snare"],
        sticking: { Snare: "R", "Hi-Hat Closed": "L" },
      },
      { slot: 2, drums: { Snare: 2 } },
    ],
  };

  it("scales a tuplet losslessly to an integer multiple (3 -> 6, 3 -> 12) preserving flam and sticking", () => {
    const six = scaleTupletExact(triplet, 6);
    expect(six.count).toBe(6);
    expect(six.rows).toEqual(["Snare", "Hi-Hat Closed"]);
    expect(six.hits).toEqual([
      {
        slot: 0,
        drums: { Snare: 1, "Hi-Hat Closed": 1 },
        graceDrums: ["Snare"],
        sticking: { Snare: "R", "Hi-Hat Closed": "L" },
      },
      { slot: 4, drums: { Snare: 2 } },
    ]);
    // Original unchanged
    expect(triplet.count).toBe(3);
    expect(triplet.hits[1].slot).toBe(2);

    const twelve = scaleTupletExact(triplet, 12);
    expect(twelve.count).toBe(12);
    expect(twelve.hits.map((h) => h.slot)).toEqual([0, 8]);
  });

  it("splits one triplet slot into double 6-tuplet hits while preserving ghost kind and original annotations", () => {
    const doubledGhost = subdivideTupletSlot(triplet, 2, "Snare", "double");
    expect(doubledGhost.count).toBe(6);
    expect(doubledGhost.hits.find((h) => h.slot === 4)?.drums).toEqual({ Snare: 2 });
    expect(doubledGhost.hits.find((h) => h.slot === 5)?.drums).toEqual({ Snare: 2 });

    const doubledFlam = subdivideTupletSlot(triplet, 0, "Snare", "double");
    const slot0 = doubledFlam.hits.find((h) => h.slot === 0)!;
    const slot1 = doubledFlam.hits.find((h) => h.slot === 1)!;
    expect(slot0.graceDrums).toEqual(["Snare"]);
    expect(slot0.sticking).toEqual({ Snare: "R", "Hi-Hat Closed": "L" });
    expect(slot1.drums).toEqual({ Snare: 1 });
    expect(slot1.graceDrums).toBeUndefined();
    expect(slot1.sticking).toBeUndefined();

    // Empty slot defaults to normal kind (1) on both halves
    const doubledEmpty = subdivideTupletSlot(triplet, 1, "Hi-Hat Closed", "double");
    expect(doubledEmpty.hits.find((h) => h.slot === 2)?.drums).toEqual({ "Hi-Hat Closed": 1 });
    expect(doubledEmpty.hits.find((h) => h.slot === 3)?.drums).toEqual({ "Hi-Hat Closed": 1 });
  });

  it("moves only the targeted drum to the second half without dropping other chord drums", () => {
    const movedChord = subdivideTupletSlot(triplet, 0, "Snare", "second");
    expect(movedChord.count).toBe(6);
    const slot0 = movedChord.hits.find((h) => h.slot === 0)!;
    const slot1 = movedChord.hits.find((h) => h.slot === 1)!;
    expect(slot0.drums).toEqual({ "Hi-Hat Closed": 1 });
    expect(slot0.graceDrums).toBeUndefined();
    expect(slot0.sticking).toEqual({ "Hi-Hat Closed": "L" });
    expect(slot1.drums).toEqual({ Snare: 1 });

    // Moving sole drum drops empty even slot cleanly
    const movedSole = subdivideTupletSlot(triplet, 2, "Snare", "second");
    expect(movedSole.hits.find((h) => h.slot === 4)).toBeUndefined();
    expect(movedSole.hits.find((h) => h.slot === 5)?.drums).toEqual({ Snare: 2 });
  });

  it("supports expand-only doubling and rejects doubling past 12 or non-multiple scaling", () => {
    const expanded = subdivideTupletSlot(triplet, 0, "Snare", "expand");
    expect(expanded.count).toBe(6);
    expect(expanded.hits.map((h) => h.slot)).toEqual([0, 4]);

    const seven: PatternTuplet = { start: 0, len: 4, count: 7, hits: [] };
    expect(() => subdivideTupletSlot(seven, 0, "Snare", "double")).toThrow(/12/);
    expect(() => scaleTupletExact(triplet, 5)).toThrow(/multiple/i);
  });
});
