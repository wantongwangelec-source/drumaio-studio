// 鼓件类型（按标准鼓谱顺序从上到下）
export type DrumType =
  | "Crash 1" // 高音镲片1
  | "Crash 2" // 高音镲片2
  | "Hi-Hat Open" // 踩镲（开合）
  | "Hi-Hat Closed" // 踩镲（闭合）
  | "Ride" // 叮叮镲片
  | "Tom 1" // 一嗵鼓（高音）
  | "Tom 2" // 二嗵鼓（中音）
  | "Snare" // 军鼓
  | "Tom 3" // 三嗵鼓（低音）
  | "Kick"; // 底鼓

/**
 * 鼓件特性配置
 * 定义哪些鼓件支持哪些音符特性
 */
export interface DrumFeatureConfig {
  /** 是否支持鬼音 */
  allowGhost: boolean;
  /** 是否支持倚音 */
  allowGrace: boolean;
  /** 是否支持32分音符 */
  allowThirtySecond: boolean;
}

/**
 * 默认鼓件特性配置
 * 每种鼓件支持的音符特性
 */
export const DRUM_FEATURE_CONFIG: Record<DrumType, DrumFeatureConfig> = {
  "Crash 1": { allowGhost: true, allowGrace: true, allowThirtySecond: true },
  "Crash 2": { allowGhost: true, allowGrace: true, allowThirtySecond: true },
  "Hi-Hat Open": {
    allowGhost: true,
    allowGrace: true,
    allowThirtySecond: true,
  },
  "Hi-Hat Closed": {
    allowGhost: true,
    allowGrace: true,
    allowThirtySecond: true,
  },
  Ride: { allowGhost: true, allowGrace: true, allowThirtySecond: true },
  "Tom 1": { allowGhost: true, allowGrace: true, allowThirtySecond: true },
  "Tom 2": { allowGhost: true, allowGrace: true, allowThirtySecond: true },
  Snare: { allowGhost: true, allowGrace: true, allowThirtySecond: true },
  "Tom 3": { allowGhost: true, allowGrace: true, allowThirtySecond: true },
  Kick: { allowGhost: true, allowGrace: true, allowThirtySecond: true },
};

// 拍号类型
export type TimeSignature = [number, number]; // [beatsPerBar, noteValue]

// 循环范围（单个 pattern 内）
export type LoopRange = [number, number]; // [startBar, endBar]

// 跨 Pattern 循环范围
export interface CrossPatternLoop {
  startPatternIndex: number; // -1 = 草稿，0+ = savedPatterns 数组位置
  startBar: number; // 0-based 小节索引
  endPatternIndex: number;
  endBar: number;
}

// 单元格状态：
// 0=未激活, 1=正常16分, 2=鬼音, 3=倚音
// 4=双32分, 5=前半32分, 6=后半32分
// 7=鬼音双32分, 8=鬼音前半32分, 9=鬼音后半32分
// 10=重音16分, 11=重音双32分, 12=重音前半32分, 13=重音后半32分
// 14=滚奏（密击填满到同行下一击打/小节末）
export type CellState =
  | 0
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14;
export const CELL_OFF = 0 as const;
export const CELL_NORMAL = 1 as const;
export const CELL_GHOST = 2 as const;
export const CELL_GRACE = 3 as const;
export const CELL_DOUBLE_32 = 4 as const;
export const CELL_FIRST_32 = 5 as const;
export const CELL_SECOND_32 = 6 as const;
export const CELL_GHOST_DOUBLE_32 = 7 as const;
export const CELL_GHOST_FIRST_32 = 8 as const;
export const CELL_GHOST_SECOND_32 = 9 as const;
export const CELL_ACCENT = 10 as const;
export const CELL_ACCENT_DOUBLE_32 = 11 as const;
export const CELL_ACCENT_FIRST_32 = 12 as const;
export const CELL_ACCENT_SECOND_32 = 13 as const;
export const CELL_ROLL = 14 as const;

export type TupletHitKind = 1 | 2 | 3;

export interface PatternTupletHit {
  slot: number;
  drums: Partial<Record<DrumType, TupletHitKind>>;
}

export interface PatternTuplet {
  start: number;
  len: number;
  count: number;
  rows?: DrumType[];
  hits: PatternTupletHit[];
}

/** 圈选力度渐变：渐强/渐弱覆盖层（mode 省略 = 无）。start 为全局
 * subdivision（可跨小节），随 pattern 扁平存储。 */
export type DynamicsMode = "cresc" | "dim";

export interface PatternDynamics {
  start: number;
  len: number;
  mode: DynamicsMode;
  rows?: DrumType[];
}

// 节奏型接口
export interface Pattern {
  id: string;
  name: string;
  bpm: number;
  timeSignature: TimeSignature; // 默认 [4, 4]
  bars: number; // 小节数，默认2
  grid: CellState[][]; // [drumIndex][subdivisionIndex]，状态值见上方 CellState 定义
  drums: DrumType[]; // 鼓件列表（固定顺序）
  loopRange?: LoopRange; // 循环播放范围，可选
  barBpmOverrides?: Record<number, number>; // 每小节 BPM 覆盖（key: 0-based 小节索引, value: BPM）
  barTuplets?: Record<number, PatternTuplet[]>; // 每小节的任意范围连音覆盖层
  dynamics?: PatternDynamics[]; // 渐强/渐弱覆盖层（全局 subdivision，可跨小节）
  createdAt: number; // 创建时间戳
  updatedAt: number; // 更新时间戳
}

// 采样变体类型（Upload = 用户上传的自定义采样；Record = 麦克风录制的自定义采样）
export type SampleVariant = "A" | "B" | "C" | "Upload" | "Record";

// 内置采样变体（不含 Custom）
export type BuiltinSampleVariant = Exclude<SampleVariant, "Custom">;

/**
 * 采样选择映射
 * key: DrumType, value: SampleVariant (A/B/C/Upload/Record)
 * - A: 原始采样 (如 crash.mp3)
 * - B: alt 变体 (如 crash-alt.mp3)
 * - C: another 变体 (如 crash-another.mp3)
 * - Upload: 上传的自定义采样（IndexedDB，见 customSampleStorage）
 * - Record: 录制的自定义采样（IndexedDB，见 customSampleStorage）
 */
export type SampleSelectionMap = Partial<Record<DrumType, SampleVariant>>;

/**
 * 内置采样基线选择映射
 * key: DrumType, value: BuiltinSampleVariant (A/B/C)
 * 选中 Custom 时记录切换前的内置变体，供自定义采样缺失时回退播放
 */
export type SampleBaseSelectionMap = Partial<
  Record<DrumType, BuiltinSampleVariant>
>;

// 存储数据结构
export interface StorageData {
  patterns: Pattern[];
  currentPatternId?: string;
  settings?: {
    defaultBPM: number;
    defaultTimeSignature: TimeSignature;
  };
  sampleSelection?: SampleSelectionMap;
}
