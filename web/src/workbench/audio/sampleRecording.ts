export function trimSample(samples: Float32Array, sampleRate: number): Float32Array {
  let peak = 0;
  for (const value of samples) peak = Math.max(peak, Math.abs(value));
  if (peak < 0.005) return samples.subarray(0, 0);
  const threshold = Math.max(0.003, 0.02 * peak);
  const start = samples.findIndex((value) => Math.abs(value) >= threshold);
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end--;
  return samples.subarray(Math.max(0, start - Math.round(sampleRate * 0.01)),
    Math.min(samples.length, end + 1 + Math.round(sampleRate * 0.04)));
}

export async function encodeSample(take: Blob, trim: boolean): Promise<File> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await take.arrayBuffer());
    const waveform = decoded.getChannelData(0);
    const samples = trim ? trimSample(waveform, decoded.sampleRate) : waveform;
    if (!samples.length) throw new Error("No audible hit");
    const bytes = new ArrayBuffer(44 + samples.length * 2);
    const header = new DataView(bytes);
    const writeText = (at: number, value: string) =>
      [...value].forEach((character, i) => header.setUint8(at + i, character.charCodeAt(0)));
    writeText(0, "RIFF");
    header.setUint32(4, bytes.byteLength - 8, true);
    writeText(8, "WAVEfmt ");
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true);
    header.setUint16(22, 1, true);
    header.setUint32(24, decoded.sampleRate, true);
    header.setUint32(28, decoded.sampleRate * 2, true);
    header.setUint16(32, 2, true);
    header.setUint16(34, 16, true);
    writeText(36, "data");
    header.setUint32(40, samples.length * 2, true);
    samples.forEach((sample, i) => header.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true));
    return new File([bytes], "recorded-sample.wav", { type: "audio/wav" });
  } finally {
    await context.close().catch(() => {});
  }
}
