import { expect, it, vi } from "vitest";
import { backingTimeline, fromDrumOffsetMs, scheduleBackingTrack, toDrumOffsetMs, type SourceTempo } from "./sourceTimeline";

const tempo: SourceTempo = { bpm: 60, barBpmOverrides: { "1": 240 } };

it("maps edited mixed-meter bar times through Drummer's source BPM and signed offset", () => {
  const timeline = backingTimeline([0, 2, 3.5, 5.5], [16, 12, 16], tempo, -125);
  expect(timeline.timeAt(0)).toBeCloseTo(0.125);
  expect(timeline.timeAt(2.75)).toBeCloseTo(4.5);
  expect(timeline.timeAt(5.5)).toBeCloseTo(8.875);
  expect(timeline.gridTimeAt(4.5)).toBeCloseTo(2.75);
});

it("schedules rate automation and a delayed start across bar boundaries", () => {
  const source = { buffer: { duration: 30 }, start: vi.fn(),
    playbackRate: { value: 1, setValueAtTime: vi.fn() } };
  const timeline = backingTimeline([0, 2, 3.5, 5.5], [16, 12, 16], tempo, 4250);
  expect(scheduleBackingTrack(source, timeline, 0, 10, 2)).toBe(true);
  expect(source.start).toHaveBeenCalledWith(11.25, 0);
  expect(source.playbackRate.value).toBeCloseTo(1);
  expect(source.playbackRate.setValueAtTime).toHaveBeenCalledWith(4, 11.75);
});

it("converts between stored DMO bgmConfig.offsetMs and displayed drum offset without negative zero", () => {
  expect(toDrumOffsetMs(-1758)).toBe(1758);
  expect(toDrumOffsetMs(250)).toBe(-250);
  expect(Object.is(toDrumOffsetMs(0), 0)).toBe(true);
  expect(fromDrumOffsetMs(1758)).toBe(-1758);
  expect(fromDrumOffsetMs(-250)).toBe(250);
  expect(Object.is(fromDrumOffsetMs(0), 0)).toBe(true);
});
