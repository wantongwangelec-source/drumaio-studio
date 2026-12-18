import type {
  Pattern,
  StorageData,
  CellState,
  CrossPatternLoop,
  SampleSelectionMap,
  SampleVariant,
  SampleBaseSelectionMap,
  BuiltinSampleVariant,
  DrumType,
} from "../types";
import {
  isValidSettingsLanguage,
  type SettingsLanguagePreference,
} from "./settingsI18n";
import {
  CELL_OFF,
  CELL_NORMAL,
  CELL_GHOST,
  CELL_GRACE,
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_SECOND_32,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_FIRST_32,
  CELL_GHOST_SECOND_32,
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_FIRST_32,
  CELL_ACCENT_SECOND_32,
  CELL_ROLL,
} from "../types";
import { SUBDIVISIONS_PER_BEAT } from "./constants";
import { migrateBarDynamics } from "./specialNotes";

const STORAGE_KEY = "drummer-app-data";
const METRONOME_BPM_KEY = "drummer-metronome-bpm";
const CROSS_PATTERN_LOOP_KEY = "drummer-cross-pattern-loop";
const NOTATION_RENDERER_KEY = "drummer-notation-renderer";
const SAMPLE_SELECTION_KEY = "drummer-sample-selection";
const SAMPLE_BASE_SELECTION_KEY = "drummer-sample-base-selection";
const SETTINGS_LANGUAGE_KEY = "drummer-settings-language";
const TOUCH_INDICATOR_ENABLED_KEY = "drummer-touch-indicator-enabled";
const COUNT_IN_STATE_KEY = "drummer-count-in-state";
const DRAFT_PATTERN_KEY = "drummer-draft-pattern";
export const SETTINGS_LANGUAGE_CHANGE_EVENT =
  "drummer-settings-language-change";
export const TOUCH_INDICATOR_ENABLED_CHANGE_EVENT =
  "drummer-touch-indicator-enabled-change";
export const DEFAULT_TOUCH_INDICATOR_ENABLED = false;

/**
 * 渲染器类型
 * - "legacy": 使用自绘 SVG 实现
 * - "vexflow": 使用 VexFlow 渲染
 */
export type NotationRenderer = "legacy" | "vexflow";

const DEFAULT_NOTATION_RENDERER: NotationRenderer = "vexflow";
// const VALID_RENDERERS = new Set<NotationRenderer>(["legacy", "vexflow"]);

/**
 * 迁移旧版 boolean grid 到新版 CellState grid
 * 旧版: boolean[][] (true/false)
 * 新版: CellState[][] (0–14)
 */
const VALID_CELL_STATES = new Set<CellState>([
  CELL_OFF,
  CELL_NORMAL,
  CELL_GHOST,
  CELL_GRACE,
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_SECOND_32,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_FIRST_32,
  CELL_GHOST_SECOND_32,
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_FIRST_32,
  CELL_ACCENT_SECOND_32,
  CELL_ROLL,
]);

function migrateGrid(grid: (boolean | CellState | number)[][]): CellState[][] {
  return grid.map((row) =>
    row.map((cell) => {
      // 如果是 boolean，转换为 CellState
      if (typeof cell === "boolean") {
        return cell ? CELL_NORMAL : CELL_OFF;
      }
      // 如果是数字，验证是否在允许范围
      if (typeof cell === "number") {
        return VALID_CELL_STATES.has(cell as CellState)
          ? (cell as CellState)
          : CELL_OFF;
      }
      // 其它未知类型降级为关闭
      return CELL_OFF;
    }),
  );
}

/**
 * 迁移单个节奏型
 */
function migratePattern(pattern: Pattern): Pattern {
  // 旧版每小节 barDynamics → 全局扁平 dynamics
  const withDynamics = migrateBarDynamics(pattern);
  // 检查 grid 是否需要迁移
  if (
    withDynamics.grid.length > 0 &&
    withDynamics.grid[0].length > 0 &&
    typeof withDynamics.grid[0][0] === "boolean"
  ) {
    return {
      ...withDynamics,
      grid: migrateGrid(withDynamics.grid),
    };
  }
  return withDynamics;
}

/**
 * 从localStorage加载数据
 */
export function loadStorageData(): StorageData {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    if (data) {
      const parsed = JSON.parse(data) as StorageData;
      // 迁移所有节奏型
      parsed.patterns = parsed.patterns.map(migratePattern);
      return parsed;
    }
  } catch (error) {
    console.error("Failed to load storage data:", error);
  }
  return {
    patterns: [],
  };
}

/**
 * Returns whether the app storage key already exists.
 * Used to distinguish a first install from an existing user who has no saved patterns.
 */
export function hasStoredAppData(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return true;
  }
}

/**
 * 保存数据到localStorage
 */
export function saveStorageData(data: StorageData): void {
  try {
    const wasEmpty = localStorage.getItem(STORAGE_KEY) === null;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    if (wasEmpty) {
      // 记录首次创建数据的诊断信息和调用栈
      console.warn(
        "[Storage] STORAGE_KEY created with patterns:",
        data.patterns.length,
      );
      try {
        throw new Error("Storage save call stack");
      } catch (e) {
        console.warn(
          "[Storage]",
          (e as Error).stack?.split("\n").slice(0, 5).join("\n"),
        );
      }
    }
  } catch (error) {
    console.error("Failed to save storage data:", error);
  }
}

/**
 * 保存节奏型
 */
export function savePattern(pattern: Pattern): void {
  const data = loadStorageData();
  const existingIndex = data.patterns.findIndex((p) => p.id === pattern.id);

  if (existingIndex >= 0) {
    // 更新现有节奏型
    data.patterns[existingIndex] = pattern;
  } else {
    // 添加新节奏型
    data.patterns.push(pattern);
  }

  saveStorageData(data);
}

/**
 * 加载所有节奏型
 */
export function loadPatterns(): Pattern[] {
  const data = loadStorageData();
  return data.patterns;
}

/**
 * 删除节奏型
 */
export function deletePattern(patternId: string): void {
  const data = loadStorageData();
  data.patterns = data.patterns.filter((p) => p.id !== patternId);

  // 如果删除的是当前选中的节奏型，清除currentPatternId
  if (data.currentPatternId === patternId) {
    data.currentPatternId = undefined;
  }

  saveStorageData(data);
}

/**
 * 获取当前选中的节奏型ID
 */
export function getCurrentPatternId(): string | undefined {
  const data = loadStorageData();
  return data.currentPatternId;
}

/**
 * 设置当前选中的节奏型ID
 */
export function setCurrentPatternId(patternId: string | undefined): void {
  const data = loadStorageData();
  data.currentPatternId = patternId;
  saveStorageData(data);
}

/**
 * 生成唯一ID
 */
export function generateId(): string {
  return `pattern-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * 保存节拍器 BPM
 */
export function saveMetronomeBPM(bpm: number): void {
  try {
    localStorage.setItem(METRONOME_BPM_KEY, String(bpm));
  } catch (error) {
    console.error("Failed to save metronome BPM:", error);
  }
}

/**
 * 加载节拍器 BPM
 */
export function loadMetronomeBPM(): number | null {
  try {
    // 清理旧数据（如果存在）
    localStorage.removeItem("metronome_bpm");

    const bpm = localStorage.getItem(METRONOME_BPM_KEY);
    if (bpm) {
      const parsed = parseInt(bpm, 10);
      if (!isNaN(parsed) && parsed >= 20 && parsed <= 300) {
        return parsed;
      }
    }
  } catch (error) {
    console.error("Failed to load metronome BPM:", error);
  }
  return null;
}

/**
 * 保存跨 Pattern 循环范围
 */
export function saveCrossPatternLoop(loop: CrossPatternLoop | undefined): void {
  try {
    if (loop === undefined) {
      localStorage.removeItem(CROSS_PATTERN_LOOP_KEY);
    } else {
      localStorage.setItem(CROSS_PATTERN_LOOP_KEY, JSON.stringify(loop));
    }
  } catch (error) {
    console.error("Failed to save cross pattern loop:", error);
  }
}

export interface CountInState {
  enabled: boolean;
  snapshot: {
    master: number;
    bgm: number;
    patternId?: string;
    allBgm?: Record<string, number>;
  } | null;
}

export function saveCountInState(state: CountInState): void {
  try {
    localStorage.setItem(COUNT_IN_STATE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error("Failed to save count-in state:", error);
  }
}

export function loadCountInState(): CountInState {
  try {
    const raw = localStorage.getItem(COUNT_IN_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CountInState;
      if (typeof parsed === "object" && parsed !== null) {
        const enabled = Boolean(parsed.enabled);
        const snap = parsed.snapshot;
        const validSnapshot =
          snap &&
          typeof snap === "object" &&
          typeof snap.master === "number" &&
          typeof snap.bgm === "number"
            ? {
                master: snap.master,
                bgm: snap.bgm,
                patternId:
                  typeof snap.patternId === "string"
                    ? snap.patternId
                    : undefined,
              }
            : null;
        return { enabled, snapshot: validSnapshot };
      }
    }
  } catch (error) {
    console.error("Failed to load count-in state:", error);
  }
  return { enabled: false, snapshot: null };
}

/**
 * 加载跨 Pattern 循环范围
 *
 * 旧版数据用 startPatternName/endPatternName（字符串）标识 pattern，
 * 但现在 pattern 的 tab 显示名由 savedPatterns 数组位置决定，name 字段不再可靠。
 * 因此读到旧数据（含 startPatternName 字段）时直接丢弃，返回 undefined，
 * 让用户重新设置 range。
 */
export function loadCrossPatternLoop(): CrossPatternLoop | undefined {
  try {
    const data = localStorage.getItem(CROSS_PATTERN_LOOP_KEY);
    if (data) {
      const parsed = JSON.parse(data) as unknown;
      if (typeof parsed !== "object" || parsed === null) {
        return undefined;
      }
      const record = parsed as Record<string, unknown>;
      // 迁移：检测到旧版（基于 pattern.name 的字符串）数据，直接丢弃
      if ("startPatternName" in record || "endPatternName" in record) {
        return undefined;
      }
      // 验证新版数据格式（基于位置序号）
      const startPatternIndex = record.startPatternIndex;
      const endPatternIndex = record.endPatternIndex;
      const startBar = record.startBar;
      const endBar = record.endBar;
      if (
        typeof startPatternIndex === "number" &&
        Number.isInteger(startPatternIndex) &&
        startPatternIndex >= -1 &&
        typeof endPatternIndex === "number" &&
        Number.isInteger(endPatternIndex) &&
        endPatternIndex >= -1 &&
        typeof startBar === "number" &&
        typeof endBar === "number" &&
        startBar >= 0 &&
        endBar >= 0
      ) {
        return {
          startPatternIndex,
          startBar,
          endPatternIndex,
          endBar,
        };
      }
    }
  } catch (error) {
    console.error("Failed to load cross pattern loop:", error);
  }
  return undefined;
}

/**
 * 验证 Pattern 数据是否合法
 * 用于从剪贴板导入时验证数据格式
 */
export function validatePattern(data: unknown): data is Pattern {
  if (typeof data !== "object" || data === null) {
    return false;
  }

  const pattern = data as Record<string, unknown>;

  // 验证必需字段存在且类型正确
  if (typeof pattern.id !== "string" || pattern.id.length === 0) {
    return false;
  }

  if (typeof pattern.name !== "string" || pattern.name.length === 0) {
    return false;
  }

  if (
    typeof pattern.bpm !== "number" ||
    pattern.bpm < 20 ||
    pattern.bpm > 300
  ) {
    return false;
  }

  if (
    !Array.isArray(pattern.timeSignature) ||
    pattern.timeSignature.length !== 2 ||
    typeof pattern.timeSignature[0] !== "number" ||
    typeof pattern.timeSignature[1] !== "number"
  ) {
    return false;
  }

  if (
    typeof pattern.bars !== "number" ||
    pattern.bars < 1 ||
    pattern.bars > 256
  ) {
    return false;
  }

  // 验证 grid
  if (!Array.isArray(pattern.grid)) {
    return false;
  }

  // 验证 grid 的每一行
  for (const row of pattern.grid) {
    if (!Array.isArray(row)) {
      return false;
    }
    for (const cell of row) {
      if (
        typeof cell !== "number" ||
        !VALID_CELL_STATES.has(cell as CellState)
      ) {
        return false;
      }
    }
  }

  // 验证 drums
  if (!Array.isArray(pattern.drums)) {
    return false;
  }

  for (const drum of pattern.drums) {
    if (typeof drum !== "string") {
      return false;
    }
  }

  // 验证时间戳
  if (
    typeof pattern.createdAt !== "number" ||
    typeof pattern.updatedAt !== "number"
  ) {
    return false;
  }

  // 验证可选的 loopRange
  if (pattern.loopRange !== undefined) {
    if (
      !Array.isArray(pattern.loopRange) ||
      pattern.loopRange.length !== 2 ||
      typeof pattern.loopRange[0] !== "number" ||
      typeof pattern.loopRange[1] !== "number"
    ) {
      return false;
    }
  }

  // 验证可选的 barBpmOverrides
  if (pattern.barBpmOverrides !== undefined) {
    if (
      typeof pattern.barBpmOverrides !== "object" ||
      pattern.barBpmOverrides === null
    ) {
      return false;
    }
    for (const [key, value] of Object.entries(pattern.barBpmOverrides)) {
      const barIndex = parseInt(key, 10);
      if (isNaN(barIndex) || barIndex < 0) {
        return false;
      }
      if (typeof value !== "number" || value < 20 || value > 300) {
        return false;
      }
    }
  }

  if (pattern.barTuplets !== undefined) {
    if (typeof pattern.barTuplets !== "object" || pattern.barTuplets === null) {
      return false;
    }
    const subdivisionsPerBar =
      (pattern.timeSignature as [number, number])[0] * SUBDIVISIONS_PER_BEAT;
    const patternDrums = pattern.drums as string[];
    const drums = new Set(patternDrums);
    for (const [key, value] of Object.entries(pattern.barTuplets)) {
      const barIndex = Number(key);
      if (
        !Number.isInteger(barIndex) ||
        barIndex < 0 ||
        barIndex >= (pattern.bars as number) ||
        !Array.isArray(value)
      ) {
        return false;
      }
      const parsedTuplets: Array<{
        start: number;
        len: number;
        rows: Set<string>;
      }> = [];
      for (const item of value) {
        if (typeof item !== "object" || item === null) return false;
        const tuplet = item as Record<string, unknown>;
        if (
          !Number.isInteger(tuplet.start) ||
          (tuplet.start as number) < 0 ||
          !Number.isInteger(tuplet.len) ||
          (tuplet.len as number) < 1 ||
          (tuplet.start as number) + (tuplet.len as number) >
            subdivisionsPerBar ||
          !Number.isInteger(tuplet.count) ||
          (tuplet.count as number) < 2 ||
          (tuplet.count as number) > 12 ||
          !Array.isArray(tuplet.hits)
        ) {
          return false;
        }
        if (
          tuplet.rows !== undefined &&
          (!Array.isArray(tuplet.rows) ||
            tuplet.rows.length === 0 ||
            tuplet.rows.some(
              (drum) => typeof drum !== "string" || !drums.has(drum),
            ))
        ) {
          return false;
        }
        const scopedRows = new Set(
          (tuplet.rows as string[] | undefined) ?? patternDrums,
        );
        const start = tuplet.start as number;
        const len = tuplet.len as number;
        if (
          parsedTuplets.some(
            (previous) =>
              previous.start < start + len &&
              previous.start + previous.len > start,
          )
        ) {
          return false;
        }
        parsedTuplets.push({ start, len, rows: scopedRows });

        for (const drum of scopedRows) {
          const drumIndex = patternDrums.indexOf(drum);
          const gridRow = (pattern.grid as unknown[][])[drumIndex];
          for (let offset = 0; offset < len; offset += 1) {
            const cell =
              gridRow?.[barIndex * subdivisionsPerBar + start + offset];
            if (cell !== undefined && cell !== CELL_OFF) return false;
          }
        }

        const occupiedSlots = new Set<number>();
        for (const itemHit of tuplet.hits) {
          if (typeof itemHit !== "object" || itemHit === null) return false;
          const hit = itemHit as Record<string, unknown>;
          if (
            !Number.isInteger(hit.slot) ||
            (hit.slot as number) < 0 ||
            (hit.slot as number) >= (tuplet.count as number) ||
            typeof hit.drums !== "object" ||
            hit.drums === null
          ) {
            return false;
          }
          if (occupiedSlots.has(hit.slot as number)) return false;
          occupiedSlots.add(hit.slot as number);
          for (const [drum, kind] of Object.entries(hit.drums)) {
            if (
              !drums.has(drum) ||
              !scopedRows.has(drum) ||
              (kind !== 1 && kind !== 2 && kind !== 3)
            ) {
              return false;
            }
          }
        }
      }
    }
  }

  if (pattern.dynamics !== undefined) {
    if (!Array.isArray(pattern.dynamics)) {
      return false;
    }
    const totalSubdivisions =
      (pattern.bars as number) *
      (pattern.timeSignature as [number, number])[0] *
      SUBDIVISIONS_PER_BEAT;
    const dynamicsDrums = new Set(pattern.drums as string[]);
    for (const item of pattern.dynamics) {
      if (typeof item !== "object" || item === null) return false;
      const entry = item as Record<string, unknown>;
      if (
        !Number.isInteger(entry.start) ||
        (entry.start as number) < 0 ||
        !Number.isInteger(entry.len) ||
        (entry.len as number) < 1 ||
        (entry.start as number) + (entry.len as number) > totalSubdivisions ||
        (entry.mode !== "cresc" && entry.mode !== "dim")
      ) {
        return false;
      }
      if (
        entry.rows !== undefined &&
        (!Array.isArray(entry.rows) ||
          entry.rows.length === 0 ||
          entry.rows.some(
            (drum) => typeof drum !== "string" || !dynamicsDrums.has(drum),
          ))
      ) {
        return false;
      }
    }
  }

  return true;
}

/**
 * 修正 pattern 的 grid 维度，使其与 bars/timeSignature/drums 严格一致。
 * - 行数不足 drums 数时补空行；多余时截断
 * - 每行列数不足 bars×beatsPerBar×4 时补 CELL_OFF；多余时截断
 * 防止导入/迁移数据维度不匹配导致渲染越界 → ErrorBoundary 黑屏。
 */
export function normalizePatternGrid(pattern: Pattern): Pattern {
  const beatsPerBar = pattern.timeSignature[0];
  const expectedCols = pattern.bars * beatsPerBar * SUBDIVISIONS_PER_BEAT;
  const expectedRows = pattern.drums.length;

  const fixedGrid = pattern.drums.map((_, drumIndex) => {
    const row = pattern.grid[drumIndex];
    if (!Array.isArray(row)) {
      return new Array(expectedCols).fill(CELL_OFF) as CellState[];
    }
    const fixedRow = row.slice(0, expectedCols);
    while (fixedRow.length < expectedCols) {
      fixedRow.push(CELL_OFF);
    }
    return fixedRow.map((c) =>
      VALID_CELL_STATES.has(c as CellState) ? (c as CellState) : CELL_OFF,
    );
  });

  // 确保行数正确
  const result = { ...pattern, grid: fixedGrid };
  if (fixedGrid.length !== expectedRows) {
    result.grid = fixedGrid.slice(0, expectedRows);
    while (result.grid.length < expectedRows) {
      result.grid.push(new Array(expectedCols).fill(CELL_OFF) as CellState[]);
    }
  }
  // 导入路径同样迁移旧版每小节 barDynamics
  return migrateBarDynamics(result);
}

/**
 * 从 JSON 字符串解析 Pattern。
 * 如果解析失败或数据无效，返回 null
 */
export function parsePatternFromJSON(jsonString: string): Pattern | null {
  try {
    const data = JSON.parse(jsonString);
    if (validatePattern(data)) {
      return data;
    }
  } catch {
    // JSON 解析失败
  }
  return null;
}

/**
 * 将 Pattern 序列化为 JSON 字符串
 */
export function serializePatternToJSON(pattern: Pattern): string {
  return JSON.stringify(pattern);
}

/**
 * 获取下一个可用的 Pattern 名称（A-Z）
 * @param existingPatterns - 现有的 patterns 列表
 * @returns 下一个可用的字母（A-Z）
 */
export function getNextPatternName(existingPatterns: Pattern[]): string {
  const existingLetters = existingPatterns
    .map((p) => p.name)
    .filter((name) => /^[A-Z]$/.test(name));

  if (existingLetters.length === 0) {
    return "A";
  }

  // 始终从 A 开始找第一个未使用的字母，保证 tab 名连续（删除中间 pattern 后复用空缺）
  const usedCodes = new Set(existingLetters.map((l) => l.charCodeAt(0)));
  for (let code = 65; code <= 90; code++) {
    // 65 = 'A'.charCodeAt(0), 90 = 'Z'.charCodeAt(0)
    if (!usedCodes.has(code)) {
      return String.fromCharCode(code);
    }
  }

  // A-Z 全部用完，回退到第一个字母（极少见）
  return "A";
}

/**
 * 获取 Notation 渲染器设置
 * @returns 渲染器类型，默认为 "vexflow"
 */
export function getNotationRenderer(): NotationRenderer {
  // try {
  //   const value = localStorage.getItem(NOTATION_RENDERER_KEY);
  //   if (value && VALID_RENDERERS.has(value as NotationRenderer)) {
  //     return value as NotationRenderer;
  //   }
  // } catch (error) {
  //   console.error("Failed to get notation renderer:", error);
  // }
  return DEFAULT_NOTATION_RENDERER;
}

/**
 * 设置 Notation 渲染器
 * @param renderer - 渲染器类型
 */
export function setNotationRenderer(renderer: NotationRenderer): void {
  try {
    localStorage.setItem(NOTATION_RENDERER_KEY, renderer);
  } catch (error) {
    console.error("Failed to set notation renderer:", error);
  }
}

/**
 * 保存采样选择
 * @param selection - 采样选择映射
 */
export function saveSampleSelection(selection: SampleSelectionMap): void {
  try {
    localStorage.setItem(SAMPLE_SELECTION_KEY, JSON.stringify(selection));
  } catch (error) {
    console.error("Failed to save sample selection:", error);
  }
}

/**
 * 加载采样选择
 * @returns 采样选择映射
 */
export function loadSampleSelection(): SampleSelectionMap {
  try {
    const data = localStorage.getItem(SAMPLE_SELECTION_KEY);
    if (data) {
      const parsed = JSON.parse(data) as Record<string, string>;
      // 验证数据格式（含 Upload/Record：自定义采样，音频本体存 IndexedDB）
      const validVariants = new Set<SampleVariant>([
        "A",
        "B",
        "C",
        "Upload",
        "Record",
      ]);
      const selection: SampleSelectionMap = {};
      for (const [drumType, variant] of Object.entries(parsed)) {
        if (validVariants.has(variant as SampleVariant)) {
          selection[drumType as DrumType] = variant as SampleVariant;
        }
      }
      return selection;
    }
  } catch (error) {
    console.error("Failed to load sample selection:", error);
  }
  return {};
}

/**
 * 获取指定鼓件的采样变体
 * @param drumType - 鼓件类型
 * @returns 采样变体，默认为 "A"
 */
export function getSampleVariant(drumType: DrumType): SampleVariant {
  const selection = loadSampleSelection();
  return selection[drumType] || "A";
}

/**
 * 设置指定鼓件的采样变体
 * 切到自定义采样（Upload/Record）前的内置变体会被记录为基线，
 * 供自定义采样缺失时回退；切到 A/B/C 时同步刷新基线。
 * @param drumType - 鼓件类型
 * @param variant - 采样变体
 */
export function setSampleVariant(
  drumType: DrumType,
  variant: SampleVariant,
): void {
  const selection = loadSampleSelection();
  selection[drumType] = variant;
  saveSampleSelection(selection);

  if (variant === "A" || variant === "B" || variant === "C") {
    const base = loadSampleBaseSelection();
    base[drumType] = variant;
    saveSampleBaseSelection(base);
  }
}

/**
 * 加载内置采样基线选择（A/B/C）
 */
export function loadSampleBaseSelection(): SampleBaseSelectionMap {
  try {
    const data = localStorage.getItem(SAMPLE_BASE_SELECTION_KEY);
    if (data) {
      const parsed = JSON.parse(data) as Record<string, string>;
      const validBase = new Set<BuiltinSampleVariant>(["A", "B", "C"]);
      const base: SampleBaseSelectionMap = {};
      for (const [drumType, variant] of Object.entries(parsed)) {
        if (validBase.has(variant as BuiltinSampleVariant)) {
          base[drumType as DrumType] = variant as BuiltinSampleVariant;
        }
      }
      return base;
    }
  } catch (error) {
    console.error("Failed to load sample base selection:", error);
  }
  return {};
}

/**
 * 保存内置采样基线选择（A/B/C）
 */
export function saveSampleBaseSelection(base: SampleBaseSelectionMap): void {
  try {
    localStorage.setItem(SAMPLE_BASE_SELECTION_KEY, JSON.stringify(base));
  } catch (error) {
    console.error("Failed to save sample base selection:", error);
  }
}

/**
 * 获取指定鼓件的内置采样基线变体（用于自定义采样缺失时回退），默认 "A"
 */
export function getSampleBaseVariant(drumType: DrumType): BuiltinSampleVariant {
  const base = loadSampleBaseSelection();
  return base[drumType] || "A";
}

/**
 * 保存 Settings 语言偏好
 * @param preference - "auto" 或语言代码
 */
export function saveSettingsLanguagePreference(
  preference: SettingsLanguagePreference,
): void {
  try {
    localStorage.setItem(SETTINGS_LANGUAGE_KEY, preference);
    window.dispatchEvent(
      new CustomEvent<SettingsLanguagePreference>(
        SETTINGS_LANGUAGE_CHANGE_EVENT,
        {
          detail: preference,
        },
      ),
    );
  } catch (error) {
    console.error("Failed to save settings language preference:", error);
  }
}

/**
 * 加载 Settings 语言偏好
 * @returns 语言偏好，缺省或非法值返回 "auto"
 */
export function loadSettingsLanguagePreference(): SettingsLanguagePreference {
  try {
    const value = localStorage.getItem(SETTINGS_LANGUAGE_KEY);
    if (!value) {
      return "auto";
    }
    if (value === "auto") {
      return "auto";
    }
    if (isValidSettingsLanguage(value)) {
      return value;
    }
  } catch (error) {
    console.error("Failed to load settings language preference:", error);
  }

  return "auto";
}

/**
 * 保存触摸指示器开关；广播 change 事件以便 App 实时挂/卸载组件
 */
export function saveTouchIndicatorEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(TOUCH_INDICATOR_ENABLED_KEY, JSON.stringify(enabled));
    window.dispatchEvent(
      new CustomEvent<boolean>(TOUCH_INDICATOR_ENABLED_CHANGE_EVENT, {
        detail: enabled,
      }),
    );
  } catch (error) {
    console.error("Failed to save touch indicator setting:", error);
  }
}

/**
 * 加载触摸指示器开关，非 boolean 或缺失回退到默认（关闭）
 */
export function loadTouchIndicatorEnabled(): boolean {
  try {
    const value = localStorage.getItem(TOUCH_INDICATOR_ENABLED_KEY);
    if (value === null) {
      return DEFAULT_TOUCH_INDICATOR_ENABLED;
    }
    const parsed = JSON.parse(value);
    return typeof parsed === "boolean"
      ? parsed
      : DEFAULT_TOUCH_INDICATOR_ENABLED;
  } catch (error) {
    console.error("Failed to load touch indicator setting:", error);
    return DEFAULT_TOUCH_INDICATOR_ENABLED;
  }
}

/**
 * 草稿 pattern 持久化（独立于 drummer-app-data，规避首次安装备份导入的占位竞争）。
 * Draft 实时保存，刷新或从其他 tab 返回时恢复；只有在已激活 Draft 时再次点击才重置。
 */

/** 判断 pattern 的 grid 是否有内容（非全 CELL_OFF）—— 用于决定是否值得保存/恢复 draft。 */
export function isPatternGridNonEmpty(pattern: Pattern): boolean {
  return (
    pattern.grid.some((row) => row.some((cell) => cell !== CELL_OFF)) ||
    Object.values(pattern.barTuplets ?? {}).some((items) =>
      items.some((item) => item.hits.length > 0),
    )
  );
}

/** 保存草稿 pattern 到 localStorage。 */
export function saveDraftPattern(pattern: Pattern): void {
  try {
    localStorage.setItem(DRAFT_PATTERN_KEY, JSON.stringify(pattern));
  } catch (error) {
    console.error("Failed to save draft pattern:", error);
  }
}

/** 加载草稿 pattern；不存在或数据非法时返回 null。 */
export function loadDraftPattern(): Pattern | null {
  try {
    const raw = localStorage.getItem(DRAFT_PATTERN_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!validatePattern(parsed)) return null;
    return normalizePatternGrid(parsed);
  } catch (error) {
    console.error("Failed to load draft pattern:", error);
    return null;
  }
}

/** 清除草稿 pattern（退出草稿模式时调用）。 */
export function clearDraftPattern(): void {
  try {
    localStorage.removeItem(DRAFT_PATTERN_KEY);
  } catch (error) {
    console.error("Failed to clear draft pattern:", error);
  }
}
