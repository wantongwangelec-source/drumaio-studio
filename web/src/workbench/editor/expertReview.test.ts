import { expect, it } from "vitest";
import { buildSavePayload, type SongPayload } from "../api/client";
import { applyExpertSelection, availableExpertChanges } from "./expertReview";

function score(): SongPayload {
  return {
    name: "Review", source: "adt", total: 1, bars: [{ bar: 1, imgBar: 1 }],
    drums: ["Kick", "Ride", "Hi-Hat Closed"], cellsPerBar: 12, meter: [3, 4], ts: 3,
    grid: [[1, ...Array(11).fill(0)], Array(12).fill(0), [1, ...Array(11).fill(0)]],
    bpm: 88, offsetMs: -5, barBpm: {}, grooveFeel: "shuffle-8",
    hasAudio: true, hasVideo: false, hasFullScore: false, warnings: [],
    dynamics: [], systemBreaks: [], scoreTitle: "", author: "", subtitle: "",
    expertReview: {
      total: 1, meter: [3, 4], bpm: 88, offsetMs: -5, barBpm: {}, grooveFeel: "shuffle-8",
      changes: [
        { bar: 1, cell: 0, before: ["Hi-Hat Closed", "Kick"], after: ["Ride", "Kick"] },
        { bar: 1, cell: 5, before: [], after: ["Kick"] },
      ],
    },
  };
}

it("applies expert edits atomically by name and can selectively restore saved edits", () => {
  const s = score();
  const result = applyExpertSelection(s, ["1:0", "1:5"], "apply");
  expect(result.grid.map(row => row[0])).toEqual([1, 1, 0]);
  expect(result.grid[0][5]).toBe(1);
  expect(buildSavePayload(result).expertDecisions).toEqual({ "1:0": "applied", "1:5": "applied" });
  expect(buildSavePayload(result)).not.toHaveProperty("expertReview");
  const reopened = structuredClone(result);
  reopened.grid[0][10] = 1;
  reopened.grid[0][5] = 2;
  expect(availableExpertChanges(reopened).applied.map(c => c.cell)).toEqual([0]);
  const reset = applyExpertSelection(reopened, ["1:0", "1:5"], "revert");
  expect(reset.grid.map(row => row[0])).toEqual([1, 0, 1]);
  expect(reset.grid[0][5]).toBe(2);
  expect(reset.grid[0][10]).toBe(1);
  expect(reset.expertDecisions).toEqual({ "1:5": "applied" });
  const kept = applyExpertSelection(reset, ["1:0"], "keep");
  expect(kept.grid).toEqual(reset.grid);
  expect(availableExpertChanges(kept).pending).toEqual([]);
  expect(s).toEqual(score());
});

it("skips expert suggestions on altered clocks, manual hits, special subdivisions and invalid targets", () => {
  const s = score();
  for (const patch of [
    { offsetMs: 0 }, { barBpm: { "1": 130 } }, { total: 2 }, { bpm: 90 }, { grooveFeel: "straight" },
    { meter: [4, 4] }, { cellsPerBar: 16 }, { source: "score" }, { bars: [{ bar: 1, imgBar: 1, ins: true }] },
  ]) {
    const changed = { ...s, ...patch } as SongPayload;
    expect(applyExpertSelection(changed, ["1:0", "1:5"], "apply")).toBe(changed);
  }
  s.bars[0].tuplets = [{ start: 4, len: 4, count: 3, hits: [] }];
  s.grid[1][0] = 1;
  expect(availableExpertChanges(s).pending).toEqual([]);
  s.grid[1][0] = 0;
  s.bars[0].sticking = { "0:0": "R" };
  expect(availableExpertChanges(s).pending).toEqual([]);
  delete s.bars[0].sticking;
  s.expertReview!.changes.push(
    { bar: 1, cell: 1, before: [], after: ["Unknown"] },
    { bar: 1, cell: 12, before: [], after: ["Kick"] },
    { bar: 1, cell: 3, before: [], after: [] },
    s.expertReview!.changes[0],
  );
  expect(applyExpertSelection(s, ["1:0", "1:1", "1:3", "1:5", "1:12"], "apply")).toBe(s);
});

it("protects later annotations at the target while preserving manual work elsewhere in the bar", () => {
  const result = applyExpertSelection(score(), ["1:0", "1:5"], "apply");
  result.bars[0].sticking = { "Ride:0": "R" };
  expect(availableExpertChanges(result).applied.map(change => change.cell)).toEqual([5]);
  const restored = applyExpertSelection(result, ["1:0", "1:5"], "revert");
  expect(restored.grid[1][0]).toEqual(1);
  expect(restored.grid[0][5]).toEqual(0);
  expect(restored.bars[0].sticking).toEqual({ "Ride:0": "R" });
});

it("round-trips approved practice accents and protects later changes to their dynamics", () => {
  const s = score();
  s.grid = s.grid.map(() => Array(12).fill(0));
  s.expertReview!.changes = [
    { bar: 1, cell: 0, before: [], after: ["Hi-Hat Closed"], practice: "shaker" },
    { bar: 1, cell: 4, before: [], after: ["Hi-Hat Closed"], practice: "shaker", accent: true },
    { bar: 1, cell: 8, before: [], after: ["Hi-Hat Closed"], practice: "shaker" },
  ];
  const result = applyExpertSelection(s, ["1:0", "1:4"], "apply");
  expect(result.grid[2][0]).toBe(1);
  expect(result.grid[2][4]).toBe(10);
  expect(availableExpertChanges(result).pending.map(c => c.cell)).toEqual([8]);
  expect(buildSavePayload(result).grid[2][4]).toBe(10);
  const reopened = structuredClone(result);
  reopened.grid[2][4] = 1;
  const restored = applyExpertSelection(reopened, ["1:0", "1:4"], "revert");
  expect(restored.grid[2][0]).toBe(0);
  expect(restored.grid[2][4]).toBe(1);
  expect(restored.expertDecisions).toEqual({ "1:4": "applied" });
  expect(s.grid[2][4]).toBe(0);
});

it("rejects conflicting practice kit parts and invalid substitutions", () => {
  const s = score();
  s.expertReview!.changes = [{ bar: 1, cell: 4, before: [], after: ["Hi-Hat Closed"], practice: "tambourine" }];
  expect(applyExpertSelection(s, ["1:4"], "apply")).toBe(s);
  s.grid = s.grid.map(() => Array(12).fill(0));
  expect(availableExpertChanges(s).pending).toHaveLength(1);
  s.expertReview!.changes.push(
    { bar: 1, cell: 6, before: [], after: ["Kick"], practice: "tambourine" },
    { bar: 1, cell: 8, before: [], after: ["Hi-Hat Closed"], practice: "clap" },
    { bar: 1, cell: 9, before: [], after: ["Ride"], accent: true },
  );
  expect(availableExpertChanges(s).pending.map(c => c.cell)).toEqual([4]);
});
