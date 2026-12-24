export interface StageProgressTarget {
  /** Upper bound the simulated progress may approach while waiting in this stage (<= 97). */
  ceiling: number;
  /** Exponential time constant in ms controlling how smoothly progress creeps toward ceiling. */
  tauMs: number;
}

/**
 * Returns the simulated intra-stage progress ceiling and pacing for a backend job stage.
 * Ceilings intentionally sit just below the next real milestone so the bar keeps moving
 * inside long stages (such as Demucs or Jarredou separation) without prematurely jumping past
 * the upcoming phase.
 */
export function getStageProgressTarget(stage: string, realPct: number): StageProgressTarget {
  const s = (stage || "").trim();

  // Standalone stem separation pipeline (_separate_stems_thread)
  if (s.includes("排队中（分轨分离）")) {
    return { ceiling: 4, tauMs: 12_000 };
  }
  if (s.includes("提取鼓轨") && s.includes("Demucs")) {
    return { ceiling: 48, tauMs: 65_000 };
  }
  if (s.includes("拆分各部件") || s.includes("Jarredou")) {
    return { ceiling: 97, tauMs: 80_000 };
  }

  // ADT transcription pipeline (_ADT_PHASES)
  if (s.includes("分离鼓轨")) {
    return { ceiling: 43, tauMs: 55_000 };
  }
  if (s.includes("检测节拍") || s.includes("小节线")) {
    return { ceiling: 63, tauMs: 25_000 };
  }
  if (s.includes("识别鼓件") || s.includes("ADT hybrid")) {
    return { ceiling: 83, tauMs: 50_000 };
  }
  if (s.includes("量化到 16 分网格")) {
    return { ceiling: 97, tauMs: 20_000 };
  }

  // Generic milestone bands for download / prepare / OMR / unknown stages
  if (realPct < 10) return { ceiling: Math.max(realPct + 10, 14), tauMs: 25_000 };
  if (realPct < 25) return { ceiling: 24, tauMs: 35_000 };
  if (realPct < 45) return { ceiling: 44, tauMs: 45_000 };
  if (realPct < 65) return { ceiling: 64, tauMs: 45_000 };
  if (realPct < 85) return { ceiling: 84, tauMs: 45_000 };
  return { ceiling: 97, tauMs: 35_000 };
}

/**
 * Computes smoothly advancing progress within a single stage using an asymptotic exponential curve.
 * At elapsedMs = 0 it returns max(startPct, realPct) verbatim so initial backend percentages are exact.
 */
export function computeStageSmoothPct(
  startPct: number,
  realPct: number,
  stage: string,
  elapsedMs: number,
): number {
  const clampedReal = Math.max(0, Math.min(100, realPct));
  const base = Math.max(startPct, clampedReal);
  const { ceiling, tauMs } = getStageProgressTarget(stage, clampedReal);
  if (base >= ceiling || elapsedMs <= 0) {
    return Math.min(97, base);
  }
  const eased = 1 - Math.exp(-elapsedMs / tauMs);
  return Math.min(ceiling, base + (ceiling - base) * eased);
}

/** Tiny stateful tracker for polling loops outside React (e.g. editor stem separation). */
export function createStageProgressTracker() {
  let stageKey = "";
  let stageStartAt = 0;
  let stageStartPct = 0;
  let lastPct = 0;

  return {
    update(stage: string, realPct: number, now: number = Date.now()): number {
      const clamped = Math.max(0, Math.min(100, Number.isFinite(realPct) ? realPct : 0));
      const key = `${stage}|${Math.floor(clamped)}`;
      if (key !== stageKey) {
        stageKey = key;
        stageStartAt = now;
        stageStartPct = Math.max(lastPct, clamped);
      }
      lastPct = computeStageSmoothPct(stageStartPct, clamped, stage, now - stageStartAt);
      return lastPct;
    },
  };
}
