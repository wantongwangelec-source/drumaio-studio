import { expect, it } from "vitest";
import { offsetAfterDrag, waveformPeaks } from "./waveform";

it("uses millisecond precision and moves the backing track in the direction dragged", () => {
  expect(offsetAfterDrag(-1758, 0.1, 600, 6)).toBe(-1757);
  expect(offsetAfterDrag(-1758, -20, 600, 6)).toBe(-1958);
});

it("draws silence before and after the audio bounds", () => {
  const fake = { sampleRate: 4, numberOfChannels: 1, getChannelData: () => Float32Array.of(0.1, -0.5, 0.8, 0) };
  const peaks = waveformPeaks(fake, -1, 3, 6);
  expect(peaks.slice(0, 2)).toEqual([0, 0]);
  expect(peaks[2]).toBeCloseTo(0.5);
  expect(peaks[3]).toBeCloseTo(0.8);
  expect(peaks.slice(-2)).toEqual([0, 0]);
});
