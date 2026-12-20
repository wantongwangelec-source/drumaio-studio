import type { SourceTempo } from "../../drummer-shared/types/pattern";
export type { SourceTempo } from "../../drummer-shared/types/pattern";

export function backingTrackTime(gridSeconds: number, offsetMs: number): number {
  return gridSeconds - offsetMs / 1000;
}

/** Convert stored DMO `bgmConfig.offsetMs` to user-facing drum offset (negated, no `-0`). */
export function toDrumOffsetMs(storedOffsetMs: number): number {
  const n = -storedOffsetMs;
  return n === 0 ? 0 : n;
}

/** Convert user-facing drum offset back to stored DMO `bgmConfig.offsetMs` (negated, no `-0`). */
export function fromDrumOffsetMs(drumOffsetMs: number): number {
  const n = -drumOffsetMs;
  return n === 0 ? 0 : n;
}

export function backingTimeline(starts: number[], cells: number[], tempo: SourceTempo | undefined, offsetMs: number) {
  const origins = [backingTrackTime(0, offsetMs)];
  const ratios = cells.map((width, bar) => {
    const duration = starts[bar + 1] - starts[bar];
    const sourceDuration = tempo ? width / 4 * 60 / (tempo.barBpmOverrides?.[bar] ?? tempo.bpm) : duration;
    origins.push(origins[bar] + sourceDuration);
    return sourceDuration / duration;
  });
  function locate(points: number[], position: number) {
    let lo = 0, hi = points.length - 1;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (position >= points[mid]) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  return {
    starts,
    ratios,
    rateAt(position: number) { return ratios[locate(starts, position)] ?? 1; },
    timeAt(position: number) {
      const bar = locate(starts, position);
      return origins[bar] + (position - starts[bar]) * (ratios[bar] ?? 1);
    },
    gridTimeAt(sourcePosition: number) {
      const bar = locate(origins, sourcePosition);
      return starts[bar] + (sourcePosition - origins[bar]) / (ratios[bar] ?? 1);
    },
  };
}

export function scheduleBackingTrack(
  source: Pick<AudioBufferSourceNode, "start"> & {
    buffer: { duration: number } | null;
    playbackRate: Pick<AudioParam, "value" | "setValueAtTime">;
  },
  timeline: ReturnType<typeof backingTimeline>, start: number, when: number, rate: number,
): boolean {
  const position = Math.max(start, timeline.gridTimeAt(0));
  if (position >= timeline.starts.at(-1)!) return false;
  const offset = Math.max(0, timeline.timeAt(position));
  if (!source.buffer || offset >= source.buffer.duration) return false;
  source.playbackRate.value = rate * timeline.rateAt(position);
  for (let bar = 1; bar < timeline.ratios.length; bar++) {
    const at = timeline.starts[bar];
    if (at > position && Math.abs(timeline.ratios[bar] - timeline.ratios[bar - 1]) > 1e-9) {
      source.playbackRate.setValueAtTime(rate * timeline.ratios[bar], when + (at - start) / rate);
    }
  }
  source.start(when + (position - start) / rate, offset);
  return true;
}
