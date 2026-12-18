import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(
  new URL("./omr_studio_timeline.js", import.meta.url),
  "utf8",
);
const context = vm.createContext({});
vm.runInContext(source, context);
const timeline = context.OmrStudioTimeline;

test("builds variable-BPM bar starts and locates the exact cell", () => {
  const starts = timeline.computeBarStarts([120, 60], 4);
  assert.deepEqual([...starts], [0, 2, 6]);
  assert.deepEqual(
    { ...timeline.locateCell(starts, 0) },
    { bar: 1, cell: 0, barFraction: 0, cellFraction: 0, time: 0 },
  );
  assert.equal(timeline.locateCell(starts, 1).cell, 8);
  assert.deepEqual(
    {
      bar: timeline.locateCell(starts, 2).bar,
      cell: timeline.locateCell(starts, 2).cell,
    },
    { bar: 2, cell: 0 },
  );
  assert.equal(timeline.locateCell(starts, 5.999).cell, 15);
});

test("converts a selected cell back to its grid timeline time", () => {
  const starts = timeline.computeBarStarts([120, 60], 4);
  assert.equal(timeline.timeForCell(starts, 1, 0), 0);
  assert.equal(timeline.timeForCell(starts, 1, 8), 1);
  assert.equal(timeline.timeForCell(starts, 2, 8), 4);
  assert.equal(timeline.timeForCell(starts, 99, 99), 6);
});

test("builds and wraps an exact single-bar loop range", () => {
  const starts = timeline.computeBarStarts([120, 60], 4);
  assert.deepEqual(
    { ...timeline.barLoopRange(starts, 2) },
    { bar: 2, start: 2, end: 6, duration: 4 },
  );
  assert.deepEqual(
    { ...timeline.barLoopRange(starts, 99) },
    { bar: 2, start: 2, end: 6, duration: 4 },
  );
  assert.equal(timeline.loopTime({ start: 2, duration: 4 }, 0), 2);
  assert.equal(timeline.loopTime({ start: 2, duration: 4 }, 3.5), 5.5);
  assert.equal(timeline.loopTime({ start: 2, duration: 4 }, 4), 2);
  assert.equal(timeline.loopTime({ start: 2, duration: 4 }, 9), 3);
});

test("maps a pointer x-coordinate to a clamped cell", () => {
  assert.equal(timeline.cellFromPointerX(50, 100, 320), 0);
  assert.equal(timeline.cellFromPointerX(100, 100, 320), 0);
  assert.equal(timeline.cellFromPointerX(259, 100, 320), 7);
  assert.equal(timeline.cellFromPointerX(419, 100, 320), 15);
  assert.equal(timeline.cellFromPointerX(500, 100, 320), 15);
});

test("steps through every intermediate cell while scrubbing", () => {
  const forward = [];
  let cell = 0;
  while (cell !== 4) {
    cell = timeline.stepCellToward(cell, 4);
    forward.push(cell);
  }
  assert.deepEqual(forward, [1, 2, 3, 4]);

  const backward = [];
  while (cell !== 1) {
    cell = timeline.stepCellToward(cell, 1);
    backward.push(cell);
  }
  assert.deepEqual(backward, [3, 2, 1]);
  assert.equal(timeline.stepCellToward(2, 12, 3), 5);
});

test("keeps BGM and isolated stems aligned to the grid offset", () => {
  assert.deepEqual(
    { ...timeline.audioScheduleForGridTime(12, 0.25) },
    { delay: 0, seek: 12.25 },
  );
  assert.deepEqual(
    { ...timeline.audioScheduleForGridTime(0, -1.5) },
    { delay: 1.5, seek: 0 },
  );
  assert.deepEqual(
    { ...timeline.audioScheduleForGridTime(4, -1.5) },
    { delay: 0, seek: 2.5 },
  );
});

test("cycles volume icons through 0, 30, 50, 80, and 100 percent", () => {
  assert.equal(timeline.nextVolumePreset(0), 30);
  assert.equal(timeline.nextVolumePreset(30), 50);
  assert.equal(timeline.nextVolumePreset(50), 80);
  assert.equal(timeline.nextVolumePreset(80), 100);
  assert.equal(timeline.nextVolumePreset(100), 0);
  assert.equal(timeline.nextVolumePreset(10), 30);
  assert.equal(timeline.nextVolumePreset(27), 30);
  assert.equal(timeline.nextVolumePreset(65), 80);
  assert.equal(timeline.nextVolumePreset(85), 100);
});

test("converts stem makeup decibels to a linear Web Audio gain", () => {
  assert.equal(timeline.gainForDecibels(0), 1);
  assert.ok(Math.abs(timeline.gainForDecibels(12) - 3.98107) < 0.00001);
  assert.ok(Math.abs(timeline.gainForDecibels(-6) - 0.50119) < 0.00001);
});

test("loads only stems that are both persisted active and available", () => {
  assert.deepEqual(
    [
      ...timeline.playableStemLabels(
        ["crash", "hh", "ride", "toms", "snare", "kick"],
        ["kick", "snare", "ride"],
        ["kick", "snare"],
      ),
    ],
    ["snare", "kick"],
  );
});

test("selects the requested audio layer for per-bar audition", () => {
  assert.deepEqual(
    { ...timeline.playbackLayers("mix") },
    { bgm: true, drums: true, stems: true },
  );
  assert.deepEqual(
    { ...timeline.playbackLayers("stems") },
    { bgm: false, drums: false, stems: true },
  );
  assert.deepEqual(
    { ...timeline.playbackLayers("bgm") },
    { bgm: true, drums: false, stems: false },
  );
  assert.deepEqual(
    { ...timeline.playbackLayers("drums") },
    { bgm: false, drums: true, stems: false },
  );
  assert.deepEqual(
    { ...timeline.playbackLayers("unknown") },
    { bgm: true, drums: true, stems: true },
  );
});

test("keeps Drummer samples while performance audio replaces the backing layer", () => {
  assert.deepEqual(
    { ...timeline.playbackLayers("performance-original") },
    { bgm: true, drums: true, stems: false },
  );
  assert.deepEqual(
    { ...timeline.playbackLayers("performance-stems") },
    { bgm: false, drums: true, stems: true },
  );
});
