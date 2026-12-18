import { expect, it } from "vitest";
import { trimSample } from "./sampleRecording";

it("retains an audible hit with padding and refuses an empty take", () => {
  const samples = new Float32Array(200);
  samples[90] = 0.8;
  const trimmed = trimSample(samples, 1000);
  expect(trimmed.length).toBe(51);
  expect(trimmed[10]).toBeCloseTo(0.8);
  expect(trimSample(new Float32Array(200), 1000)).toHaveLength(0);
});
