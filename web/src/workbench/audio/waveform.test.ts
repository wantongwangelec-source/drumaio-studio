import { expect, it } from "vitest";
import { decodePeakEnvelope, DRUM_STEM_TRACKS, envelopePeaks, offsetAfterDrag, waveformPeaks } from "./waveform";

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

it("decodes base64 peak envelopes and slices windows with silence padding", () => {
  const raw = Uint8Array.from([0, 128, 255, 51]);
  const b64 = btoa(String.fromCharCode(...raw));
  const decoded = decodePeakEnvelope(b64);
  expect(Array.from(decoded)).toEqual([0, 128, 255, 51]);
  const sliced = envelopePeaks(decoded, 2, -0.5, 3, 6);
  expect(sliced[0]).toBe(0);
  expect(sliced[1]).toBeCloseTo(0);
  expect(sliced[2]).toBeCloseTo(128 / 255, 3);
  expect(sliced[3]).toBeCloseTo(1, 3);
  expect(sliced[4]).toBeCloseTo(51 / 255, 3);
  expect(sliced[5]).toBe(0);
});

it("defines six distinct colored drum stem tracks", () => {
  expect(DRUM_STEM_TRACKS.map((t) => t.id)).toEqual(["crash", "hh", "ride", "toms", "snare", "kick"]);
  expect(new Set(DRUM_STEM_TRACKS.map((t) => t.color)).size).toBe(6);
  for (const track of DRUM_STEM_TRACKS) {
    expect(track.color).toMatch(/^#[0-9a-f]{6}$/i);
  }
});
