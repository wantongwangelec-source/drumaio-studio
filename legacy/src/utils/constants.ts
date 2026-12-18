import type { DrumType, TimeSignature } from "../types";

// 鼓件列表（按标准鼓谱顺序，从上到下）
export const DRUMS: DrumType[] = [
  "Crash 1",
  "Crash 2",
  "Hi-Hat Open",
  "Hi-Hat Closed",
  "Ride",
  "Tom 1", // 一嗵（高音）
  "Tom 2", // 二嗵（中音）
  "Snare",
  "Tom 3", // 三嗵（低音）
  "Kick",
];

// 默认值
export const DEFAULT_BPM = 120;
export const DEFAULT_TIME_SIGNATURE: TimeSignature = [4, 4];
export const DEFAULT_BARS = 1;
export const MIN_BPM = 40;
export const MAX_BPM = 200;

// 16分音符细分（每拍4个格子）
export const SUBDIVISIONS_PER_BEAT = 4;

// 应用容器最大宽度（与 CSS 变量 --app-max-width 保持一致）
// 大屏（pad/桌面宽屏）放宽到 1400px：cell 尺寸有独立上限，
// 多出来的宽度用于横向显示更多小节
export const APP_MAX_WIDTH = 1400;

// 网格单元格理想尺寸（px）：整小节吸附的取档基准——
// 在"少一个整小节（cell 放大）"与"多一个整小节（cell 收缩）"两档中
// 取 cell 更接近该值的一档（实际 cell ∈ [基准 23.06, ~42.7px]）
export const GRID_CELL_IDEAL_SIZE = 32;

// real-size 与 cell-size 的比例（基准 20 / 23.0625，与 CSS 保持一致）
export const GRID_CELL_REAL_SIZE_RATIO = 20 / 23.0625;

// 网格区域底部预留留白（px），测量可用高度时扣除
export const GRID_AREA_BOTTOM_MARGIN = 4;

// 鼓谱符号映射
// 位置说明：五线谱从上到下5条线，中间线（第3条）为0
// line: -2=第1条线, -1=第2条线, 0=第3条线, 1=第4条线, 2=第5条线
// 线间位置：-1.5=第1-2线间, -0.5=第2-3线间, 0.5=第3-4线间, 1.5=第4-5线间
export const DRUM_NOTATION: Record<
  DrumType,
  {
    position: "above" | "center" | "below";
    symbol: "x" | "o" | "●" | "○";
    line: number; // 相对中间线的位置（可以是小数，表示线间位置）
  }
> = {
  "Crash 1": { position: "above", symbol: "x", line: -2.5 }, // 第一条线上方半个间距 X
  "Crash 2": { position: "above", symbol: "o", line: -2 }, // 第一条线上 O
  "Hi-Hat Open": { position: "above", symbol: "o", line: -1.5 }, // 第一线和第二线之间 O
  "Hi-Hat Closed": { position: "above", symbol: "x", line: -1.5 }, // 第一线和第二线间 X
  Ride: { position: "above", symbol: "x", line: -1 }, // 第二线上 X
  "Tom 1": { position: "center", symbol: "●", line: -0.5 }, // 第二和第三线间 实心O
  "Tom 2": { position: "center", symbol: "●", line: 0 }, // 第三线上 实心O
  Snare: { position: "center", symbol: "●", line: 0.5 }, // 第三线和第四线间 实心O
  "Tom 3": { position: "below", symbol: "●", line: 1.5 }, // 第四和第五线间 实心O
  Kick: { position: "below", symbol: "●", line: 2.5 }, // 第五线下 实心O（往下挪一半间距）
};

// 主题颜色（与 CSS 变量 --theme-color 保持一致，用于 PWA manifest）
export const THEME_COLOR = "#282a36";

// BPM Rate 变速相关常量
// 用于跨 pattern 播放时计算累积 rate
// 精确分数：9/10 × 8/9 × 7/8 × 6/7 × 5/6 × 2 = 1
export const BPM_RATES = [9 / 10, 8 / 9, 7 / 8, 6 / 7, 5 / 6, 2];
export const BPM_RATE_LABELS = ["", "x0.9", "x0.8", "x0.7", "x0.6", "x0.5"];

/**
 * 计算累积的 BPM 倍率（根据 rateIndex）
 * @param rateIndex - 当前的 rate 索引
 * @param rates - rate 数组（默认使用 BPM_RATES）
 * @returns 累积的倍率值
 */
export function calculateCumulativeRate(
  rateIndex: number,
  rates: number[] = BPM_RATES,
): number {
  let cumulativeRate = 1;
  for (let i = 0; i < rateIndex; i++) {
    cumulativeRate *= rates[i % rates.length];
  }
  return cumulativeRate;
}
