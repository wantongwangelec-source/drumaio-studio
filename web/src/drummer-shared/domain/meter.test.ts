import { describe, expect, it } from "vitest";
import {
  barSteps,
  DEFAULT_METER,
  DEFAULT_METER_PATTERN,
  gridStride,
  isPaddingCell,
  meterAt,
  meterLabel,
  quarterNotesPerBar,
  sameMeter,
  sixteenthSteps,
  validBarMeters,
  validMeter,
} from "./meter";
import type { TimeSignature } from "../types/pattern";

describe("drummer-shared meter", () => {
  it("accepts exactly the meters drummer accepts", () => {
    for (const meter of [[4, 4], [3, 4], [6, 8], [7, 8], [5, 4], [12, 8], [2, 2], [3, 16], [16, 4], [1, 4]]) {
      expect(validMeter(meter), `${meter}`).toBe(true);
    }
    for (const bad of [[0, 4], [17, 4], [4, 3], [4, 5], [4, 32], [2.5, 4], [4], [4, 4, 4], "4/4", null, undefined]) {
      expect(validMeter(bad), `${bad}`).toBe(false);
    }
  });

  it("lays every meter out on a fixed sixteenth grid", () => {
    // A sixteenth-note cell grid: steps = beats * (16 / denominator).
    expect(sixteenthSteps([4, 4])).toBe(16);
    expect(sixteenthSteps([3, 4])).toBe(12);
    expect(sixteenthSteps([6, 8])).toBe(12); // 6/8 stays 6/8 — never rewritten as 3/4
    expect(sixteenthSteps([7, 8])).toBe(14);
    expect(sixteenthSteps([5, 8])).toBe(10);
    expect(sixteenthSteps([12, 8])).toBe(24);
    expect(sixteenthSteps([2, 2])).toBe(16);
    expect(sixteenthSteps([3, 16])).toBe(3);
  });

  it("measures a bar in quarter notes for tempo: 6/8 is two quarter-note beats long", () => {
    expect(quarterNotesPerBar([4, 4])).toBe(4);
    expect(quarterNotesPerBar([3, 4])).toBe(3);
    expect(quarterNotesPerBar([6, 8])).toBe(3);
    expect(quarterNotesPerBar([7, 8])).toBe(3.5);
    expect(quarterNotesPerBar([5, 4])).toBe(5);
  });

  it("uses one stride for the whole score — the widest bar — and pads the narrower ones", () => {
    const uniform = { ...DEFAULT_METER_PATTERN, timeSignature: [6, 8] as [number, number] };
    expect(gridStride(uniform)).toBe(12);
    expect(barSteps(uniform, 0)).toBe(12);
    expect(isPaddingCell(uniform, 0, 11)).toBe(false);
    expect(isPaddingCell(uniform, 0, 12)).toBe(true); // beyond the stride: never a real cell

    // 4/4 with one 6/8 bar: every bar keeps 16 columns; the 6/8 bar's last four are padding.
    const mixed = {
      ...DEFAULT_METER_PATTERN,
      timeSignature: [4, 4] as [number, number],
      barTimeSignatures: { 1: [6, 8] as [number, number] },
    };
    expect(gridStride(mixed)).toBe(16);
    expect(barSteps(mixed, 0)).toBe(16);
    expect(barSteps(mixed, 1)).toBe(12);
    expect(isPaddingCell(mixed, 1, 11)).toBe(false);
    expect(isPaddingCell(mixed, 1, 12)).toBe(true);
    expect(isPaddingCell(mixed, 1, 15)).toBe(true);
    expect(isPaddingCell(mixed, 0, 12)).toBe(false);

    // The default meter still applies where there is no override.
    expect(sameMeter(meterAt(mixed, 0), [4, 4])).toBe(true);
    expect(sameMeter(meterAt(mixed, 1), [6, 8])).toBe(true);
    expect(sameMeter(meterAt(mixed, 7), [4, 4])).toBe(true);
  });

  it("reads legacy scores that only carry a beat count as x/4", () => {
    const legacy = { ...DEFAULT_METER_PATTERN, timeSignature: [3, 4] as [number, number] };
    expect(gridStride(legacy)).toBe(12);
    expect(barSteps(legacy, 9)).toBe(12);
    expect(sameMeter(DEFAULT_METER, [4, 4])).toBe(true);
  });

  it("validates per-bar meter overrides the way drummer's storage does", () => {
    expect(validBarMeters(undefined, 4)).toBe(true);
    expect(validBarMeters({}, 4)).toBe(true);
    expect(validBarMeters({ 1: [6, 8] }, 4)).toBe(true);
    expect(validBarMeters({ "0": [7, 8], 3: [5, 4] }, 4)).toBe(true);
    // Out of range, malformed keys, or an invalid meter reject the whole map.
    expect(validBarMeters({ 4: [6, 8] }, 4)).toBe(false);
    expect(validBarMeters({ "-1": [6, 8] }, 4)).toBe(false);
    expect(validBarMeters({ "01": [6, 8] }, 4)).toBe(false);
    expect(validBarMeters({ 1.5: [6, 8] }, 4)).toBe(false);
    expect(validBarMeters({ 1: [6, 5] }, 4)).toBe(false);
    expect(validBarMeters({ 1: "6/8" }, 4)).toBe(false);
    expect(validBarMeters([[6, 8]], 4)).toBe(false);
    expect(validBarMeters(null, 4)).toBe(false);
  });

  it("formats a meter for display and treats equal meters as equal regardless of origin", () => {
    expect(meterLabel([6, 8])).toBe("6/8");
    expect(meterLabel([4, 4])).toBe("4/4");
    expect(sameMeter([6, 8], [6, 8])).toBe(true);
    expect(sameMeter([6, 8], [3, 4])).toBe(false);
    // 6/8 and 3/4 occupy the same number of cells but are different meters.
    expect(sixteenthSteps([6, 8])).toBe(sixteenthSteps([3, 4]));
  });

  it("reads this app's score shape (default meter + per-bar override on each bar)", () => {
    // The same mixed score as above, expressed the way SongPayload stores it.
    const score = { meter: [4, 4] as TimeSignature, bars: [{}, { meter: [6, 8] as TimeSignature }, {}] };
    expect(gridStride(score)).toBe(16);
    expect(barSteps(score, 0)).toBe(16);
    expect(barSteps(score, 1)).toBe(12);
    expect(isPaddingCell(score, 1, 12)).toBe(true);
    expect(isPaddingCell(score, 2, 15)).toBe(false);
    expect(meterAt(score, 1)).toEqual([6, 8]);
    // A uniform 6/8 score needs no overrides at all.
    const uniform68 = { meter: [6, 8] as TimeSignature, bars: [{}, {}] };
    expect(gridStride(uniform68)).toBe(12);
    expect(barSteps(uniform68, 1)).toBe(12);
  });
});
