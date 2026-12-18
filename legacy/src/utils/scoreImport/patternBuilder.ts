import type { CellState, DrumType, Pattern, TimeSignature } from "../../types";
import {
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_SECOND_32,
  CELL_DOUBLE_32,
  CELL_GHOST,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_SECOND_32,
  CELL_NORMAL,
  CELL_SECOND_32,
} from "../../types";
import { DRUMS, MAX_BPM, MIN_BPM, SUBDIVISIONS_PER_BEAT } from "../constants";

/** 导入乐谱时的最大小节数，超出截断 */
export const MAX_IMPORT_BARS = 150;

/** 鼓谱事件（时间单位：秒，相对曲首） */
export interface ScoreEvent {
  timeSec: number;
  drum: DrumType;
  /** 0-1 力度，用于鬼音/重音判定 */
  velocity: number;
}

export interface ScoreDraft {
  name: string;
  bpm: number;
  timeSignature: TimeSignature;
  events: ScoreEvent[];
}

export interface BuiltPattern {
  pattern: Pattern;
  /** 乐谱实际小节数超出上限被截断 */
  truncated: boolean;
}

/** 速度限制在应用支持范围内 */
function clampBpm(bpm: number): number {
  const rounded = Math.round(bpm);
  return Math.max(MIN_BPM, Math.min(MAX_BPM, rounded));
}

/**
 * 拍号归一化到应用的网格语义：
 * 应用网格每小节步数 = beatsPerBar × 4（每拍恒定 4 个十六分格）。
 * - 分母 4：直接使用分子
 * - 分母 8：按四分音符折半（6/8 → 3 拍，与实际时长对齐）
 * - 其他分母：回退 4/4
 */
export function normalizeTimeSignature(
  numerator: number,
  denominator: number,
): TimeSignature {
  if (denominator === 4 && numerator >= 1 && numerator <= 12) {
    return [numerator, 4];
  }
  if (denominator === 8 && numerator >= 2 && numerator <= 24) {
    return [Math.max(1, Math.round(numerator / 2)), 4];
  }
  return [4, 4];
}

/** 依据力度与是否落在格后半，得到单格 CellState */
function cellStateForHit(velocity: number, isSecondHalf: boolean): CellState {
  if (velocity >= 0.9) {
    return isSecondHalf ? CELL_ACCENT_SECOND_32 : CELL_ACCENT;
  }
  if (velocity <= 0.2) {
    return isSecondHalf ? CELL_GHOST_SECOND_32 : CELL_GHOST;
  }
  return isSecondHalf ? CELL_SECOND_32 : CELL_NORMAL;
}

/** 同一格内的两次击打（32 分对）合并为一个 CellState */
function cellStateForPair(velocities: [number, number]): CellState {
  const hasAccent = velocities.some((v) => v >= 0.9);
  if (hasAccent) return CELL_ACCENT_DOUBLE_32;
  const allGhost = velocities.every((v) => v <= 0.2);
  if (allGhost) return CELL_GHOST_DOUBLE_32;
  return CELL_DOUBLE_32;
}

/**
 * 将乐谱事件量化到 Pattern 网格：
 * - 事件按最近十六分格对齐（容差 ±1/64 音符 ≈ 半格的 1/4，落入格内即对齐）
 * - 同鼓件同一格的前/后半两次击打 → 32 分音符 CellState
 * - 小节数超出 MAX_IMPORT_BARS 截断
 */
export function buildPatternFromScore(draft: ScoreDraft): BuiltPattern {
  const [beatsPerBar] = draft.timeSignature;
  const subdivisionsPerBar = beatsPerBar * SUBDIVISIONS_PER_BEAT;
  const secPerBeat = 60 / clampBpm(draft.bpm);

  // 按全局格位置收集事件：key = `${slot}:${drum}`
  const slotHits = new Map<
    string,
    { drum: DrumType; velocities: number[]; halves: boolean[] }
  >();
  let maxSlot = -1;

  for (const event of draft.events) {
    if (!Number.isFinite(event.timeSec) || event.timeSec < 0) continue;
    let globalSub = (event.timeSec / secPerBeat) * SUBDIVISIONS_PER_BEAT;
    // 吸附到最近的半格：文件内 tempo 存储精度（如 MIDI 的 µs/四分音符四舍五入）
    // 与应用 BPM 整数换算之间存在浮点微差，会让整数拍落到 3.9999 这类位置，
    // 被误判为前一格的后半（三十二分且提前半拍）。记谱精度不可能细于半格。
    globalSub = Math.round(globalSub * 2) / 2;
    const slot = Math.floor(globalSub);
    const isSecondHalf = globalSub - slot >= 0.5;

    maxSlot = Math.max(maxSlot, slot);
    const key = `${slot}:${event.drum}`;
    const entry = slotHits.get(key);
    if (entry) {
      entry.velocities.push(event.velocity);
      entry.halves.push(isSecondHalf);
    } else {
      slotHits.set(key, {
        drum: event.drum,
        velocities: [event.velocity],
        halves: [isSecondHalf],
      });
    }
  }

  const barCount =
    maxSlot < 0 ? 1 : Math.floor(maxSlot / subdivisionsPerBar) + 1;
  const bars = Math.max(1, Math.min(MAX_IMPORT_BARS, barCount));
  const truncated = barCount > MAX_IMPORT_BARS;
  const totalSubdivisions = bars * subdivisionsPerBar;

  const grid: CellState[][] = DRUMS.map(() =>
    new Array<CellState>(totalSubdivisions).fill(0),
  );

  for (const [key, entry] of slotHits) {
    const slot = Number(key.split(":")[0]);
    if (slot >= totalSubdivisions) continue;
    const drumIndex = DRUMS.indexOf(entry.drum);
    if (drumIndex < 0) continue;

    // 同一格同鼓件多次击打：取前/后半两击合并为 32 分
    if (entry.velocities.length >= 2) {
      grid[drumIndex][slot] = cellStateForPair([
        entry.velocities[0],
        entry.velocities[1],
      ]);
      continue;
    }
    grid[drumIndex][slot] = cellStateForHit(
      entry.velocities[0],
      entry.halves[0],
    );
  }

  const now = Date.now();
  const pattern: Pattern = {
    id: `imported-${now}-${Math.random().toString(36).slice(2, 10)}`,
    name: draft.name,
    bpm: clampBpm(draft.bpm),
    timeSignature: draft.timeSignature,
    bars,
    grid,
    drums: [...DRUMS],
    createdAt: now,
    updatedAt: now,
  };

  return { pattern, truncated };
}
