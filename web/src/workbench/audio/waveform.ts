export function offsetAfterDrag(offsetMs: number, pixels: number, width: number, seconds: number): number {
  return width > 0 ? Math.round(offsetMs + pixels * seconds * 1000 / width) : offsetMs;
}

export function waveformPeaks(
  audio: Pick<AudioBuffer, "sampleRate" | "numberOfChannels" | "getChannelData">,
  start: number, span: number, columns: number,
): number[] {
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  const rate = audio.sampleRate;
  const samples = channels[0]?.length ?? 0;
  return Array.from({ length: columns }, (_, i) => {
    const from = Math.max(0, Math.floor((start + i * span / columns) * rate));
    const to = Math.min(samples, Math.ceil((start + (i + 1) * span / columns) * rate));
    let peak = 0;
    for (const channel of channels) {
      for (let index = from; index < to; index++) peak = Math.max(peak, Math.abs(channel[index]));
    }
    return peak;
  });
}
