import type { PatternDynamics } from "../types/pattern";

export interface NotationDynamic {
  start: number;
  len: number;
  mode: PatternDynamics["mode"];
  openingStart?: number;
  openingEnd?: number;
}

export function barNotationDynamics(dynamics: PatternDynamics[], bar: number, stride: number, width: number): NotationDynamic[] {
  const from = bar * stride;
  const to = from + width;
  return dynamics.flatMap((entry) => {
    const start = Math.max(from, entry.start);
    const end = Math.min(to, entry.start + entry.len);
    if (start >= end) return [];
    const fraction = (at: number) => (at - entry.start) / entry.len;
    const opening = (at: number) => entry.mode === "cresc" ? fraction(at) : 1 - fraction(at);
    return [{ start: start - from, len: end - start, mode: entry.mode, openingStart: opening(start), openingEnd: opening(end) }];
  });
}
