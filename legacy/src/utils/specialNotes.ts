import {
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_FIRST_32,
  CELL_ACCENT_SECOND_32,
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_GHOST,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_FIRST_32,
  CELL_GHOST_SECOND_32,
  CELL_GRACE,
  CELL_NORMAL,
  CELL_OFF,
  CELL_ROLL,
  CELL_SECOND_32,
  type CellState,
  type DrumType,
  type DynamicsMode,
  type Pattern,
  type PatternDynamics,
  type PatternTuplet,
  type TupletHitKind,
} from "../types";
import { SUBDIVISIONS_PER_BEAT } from "./constants";

const THIRTY_SECOND_STATES = new Set<CellState>([
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_SECOND_32,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_FIRST_32,
  CELL_GHOST_SECOND_32,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_FIRST_32,
  CELL_ACCENT_SECOND_32,
]);

const GHOST_STATES = new Set<CellState>([
  CELL_GHOST,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_FIRST_32,
  CELL_GHOST_SECOND_32,
]);

const ACCENT_STATES = new Set<CellState>([
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_FIRST_32,
  CELL_ACCENT_SECOND_32,
]);

export function getCellVolumeMultiplier(state: CellState): number {
  if (GHOST_STATES.has(state)) return 0.3;
  if (ACCENT_STATES.has(state)) return 1.2;
  return 1;
}

/** 滚奏跨度：从起点格到同行同小节内下一个击打（不含）或小节末，
 * 最少 1 格——滚奏密击填满该"音符时值"。grid 为全曲行（跨小节），
 * subdivision 为全局格位 */
export function rollSpanAt(
  grid: CellState[][],
  drumIndex: number,
  subdivision: number,
  beatsPerBar = 4,
): number {
  const row = grid[drumIndex];
  if (!row) return 1;
  const subdivisionsPerBar = SUBDIVISIONS_PER_BEAT * beatsPerBar;
  const barStart =
    Math.floor(subdivision / subdivisionsPerBar) * subdivisionsPerBar;
  const barEnd = Math.min(row.length, barStart + subdivisionsPerBar);
  let end = subdivision + 1;
  while (end < barEnd && row[end] === CELL_OFF) end += 1;
  return Math.max(1, end - subdivision);
}

export function getTupletHitVolumeMultiplier(kind: TupletHitKind): number {
  if (kind === 2) return 0.3;
  if (kind === 3) return 1.2;
  return 1;
}

export function isThirtySecondState(state: CellState): boolean {
  return THIRTY_SECOND_STATES.has(state);
}

export function nextLongPressCellState(state: CellState): CellState {
  switch (state) {
    case CELL_NORMAL:
      return CELL_GHOST;
    case CELL_GHOST:
      return CELL_GRACE;
    case CELL_GRACE:
      return CELL_ACCENT;
    case CELL_ACCENT:
      return CELL_ROLL;
    case CELL_ROLL:
      return CELL_NORMAL;
    case CELL_DOUBLE_32:
      return CELL_GHOST_DOUBLE_32;
    case CELL_GHOST_DOUBLE_32:
      return CELL_ACCENT_DOUBLE_32;
    case CELL_ACCENT_DOUBLE_32:
      return CELL_DOUBLE_32;
    case CELL_FIRST_32:
      return CELL_GHOST_FIRST_32;
    case CELL_GHOST_FIRST_32:
      return CELL_ACCENT_FIRST_32;
    case CELL_ACCENT_FIRST_32:
      return CELL_FIRST_32;
    case CELL_SECOND_32:
      return CELL_GHOST_SECOND_32;
    case CELL_GHOST_SECOND_32:
      return CELL_ACCENT_SECOND_32;
    case CELL_ACCENT_SECOND_32:
      return CELL_SECOND_32;
    default:
      return state;
  }
}

export function nextThirtySecondCellState(state: CellState): CellState {
  switch (state) {
    case CELL_GHOST:
      return CELL_GHOST_DOUBLE_32;
    case CELL_GHOST_DOUBLE_32:
      return CELL_GHOST_FIRST_32;
    case CELL_GHOST_FIRST_32:
      return CELL_GHOST_SECOND_32;
    case CELL_GHOST_SECOND_32:
      return CELL_GHOST;
    case CELL_ACCENT:
      return CELL_ACCENT_DOUBLE_32;
    case CELL_ACCENT_DOUBLE_32:
      return CELL_ACCENT_FIRST_32;
    case CELL_ACCENT_FIRST_32:
      return CELL_ACCENT_SECOND_32;
    case CELL_ACCENT_SECOND_32:
      return CELL_ACCENT;
    case CELL_NORMAL:
    case CELL_GRACE:
      return CELL_DOUBLE_32;
    case CELL_DOUBLE_32:
      return CELL_FIRST_32;
    case CELL_FIRST_32:
      return CELL_SECOND_32;
    case CELL_SECOND_32:
      return CELL_NORMAL;
    default:
      return CELL_NORMAL;
  }
}

function cloneTuplets(
  tuplets: Pattern["barTuplets"],
): Record<number, PatternTuplet[]> {
  return Object.fromEntries(
    Object.entries(tuplets ?? {}).map(([bar, items]) => [
      Number(bar),
      items.map((item) => ({
        ...item,
        rows: item.rows ? [...item.rows] : undefined,
        hits: item.hits.map((hit) => ({
          slot: hit.slot,
          drums: { ...hit.drums },
        })),
      })),
    ]),
  );
}

function stateToTupletKind(state: CellState): TupletHitKind | null {
  if (
    state === CELL_GHOST ||
    state === CELL_GHOST_DOUBLE_32 ||
    state === CELL_GHOST_FIRST_32 ||
    state === CELL_GHOST_SECOND_32
  ) {
    return 2;
  }
  if (
    state === CELL_ACCENT ||
    state === CELL_ACCENT_DOUBLE_32 ||
    state === CELL_ACCENT_FIRST_32 ||
    state === CELL_ACCENT_SECOND_32
  ) {
    return 3;
  }
  return state === CELL_OFF ? null : 1;
}

function kindToCellState(kind: TupletHitKind): CellState {
  return kind === 2 ? CELL_GHOST : kind === 3 ? CELL_ACCENT : CELL_NORMAL;
}

function appliesToDrum(tuplet: PatternTuplet, drum: DrumType): boolean {
  return !tuplet.rows || tuplet.rows.includes(drum);
}

export function getBarTuplets(
  pattern: Pattern,
  barIndex: number,
): PatternTuplet[] {
  return pattern.barTuplets?.[barIndex] ?? [];
}

export function findCoveringTuplet(
  pattern: Pattern,
  barIndex: number,
  subdivision: number,
  drum: DrumType,
): PatternTuplet | undefined {
  return getBarTuplets(pattern, barIndex).find(
    (tuplet) =>
      subdivision >= tuplet.start &&
      subdivision < tuplet.start + tuplet.len &&
      appliesToDrum(tuplet, drum),
  );
}

export function createPatternTuplet(
  pattern: Pattern,
  barIndex: number,
  start: number,
  len: number,
  count = 3,
  rows?: DrumType[],
): Pattern {
  const subdivisionsPerBar = pattern.timeSignature[0] * SUBDIVISIONS_PER_BEAT;
  const safeStart = Math.max(0, Math.min(subdivisionsPerBar - 1, start));
  const safeLen = Math.max(1, Math.min(len, subdivisionsPerBar - safeStart));
  const safeCount = Math.max(2, Math.min(12, Math.trunc(count)));
  const scopedDrums = rows?.length ? rows : pattern.drums;
  const end = safeStart + safeLen;
  const overlapsExistingTuplet = getBarTuplets(pattern, barIndex).some(
    (item) => item.start < end && item.start + item.len > safeStart,
  );
  if (overlapsExistingTuplet) return pattern;

  const grid = pattern.grid.map((row) => [...row]);
  const hitMap = new Map<number, Record<string, TupletHitKind>>();

  for (const drum of scopedDrums) {
    const drumIndex = pattern.drums.indexOf(drum);
    if (drumIndex < 0) continue;
    for (let relative = 0; relative < safeLen; relative += 1) {
      const cellIndex = barIndex * subdivisionsPerBar + safeStart + relative;
      const kind = stateToTupletKind(grid[drumIndex][cellIndex]);
      if (kind !== null) {
        const slot = Math.min(
          safeCount - 1,
          Math.round((relative * safeCount) / safeLen),
        );
        const drums = hitMap.get(slot) ?? {};
        drums[drum] = kind;
        hitMap.set(slot, drums);
      }
      grid[drumIndex][cellIndex] = CELL_OFF;
    }
  }

  const tuplets = cloneTuplets(pattern.barTuplets);
  const current = tuplets[barIndex] ?? [];
  current.push({
    start: safeStart,
    len: safeLen,
    count: safeCount,
    ...(rows?.length ? { rows: [...rows] } : {}),
    hits: [...hitMap.entries()]
      .sort(([a], [b]) => a - b)
      .map(([slot, drums]) => ({
        slot,
        drums: drums as Partial<Record<DrumType, TupletHitKind>>,
      })),
  });
  tuplets[barIndex] = current.sort((a, b) => a.start - b.start);

  return {
    ...pattern,
    grid,
    barTuplets: tuplets,
    updatedAt: Date.now(),
  };
}

function updateTuplet(
  pattern: Pattern,
  barIndex: number,
  start: number,
  update: (tuplet: PatternTuplet) => PatternTuplet,
): Pattern {
  const tuplets = cloneTuplets(pattern.barTuplets);
  const items = tuplets[barIndex];
  if (!items?.some((item) => item.start === start)) return pattern;
  tuplets[barIndex] = items.map((item) =>
    item.start === start ? update(item) : item,
  );
  return { ...pattern, barTuplets: tuplets, updatedAt: Date.now() };
}

export function toggleTupletHit(
  pattern: Pattern,
  barIndex: number,
  start: number,
  slot: number,
  drum: DrumType,
): Pattern {
  return updateTuplet(pattern, barIndex, start, (tuplet) => {
    if (slot < 0 || slot >= tuplet.count || !appliesToDrum(tuplet, drum)) {
      return tuplet;
    }
    const hits = tuplet.hits.map((hit) => ({
      slot: hit.slot,
      drums: { ...hit.drums },
    }));
    let hit = hits.find((candidate) => candidate.slot === slot);
    if (!hit) {
      hit = { slot, drums: {} };
      hits.push(hit);
    }
    if (hit.drums[drum]) delete hit.drums[drum];
    else hit.drums[drum] = 1;
    return {
      ...tuplet,
      hits: hits
        .filter((candidate) => Object.keys(candidate.drums).length > 0)
        .sort((a, b) => a.slot - b.slot),
    };
  });
}

export function cycleTupletHitKind(
  pattern: Pattern,
  barIndex: number,
  start: number,
  slot: number,
  drum: DrumType,
): Pattern {
  return updateTuplet(pattern, barIndex, start, (tuplet) => ({
    ...tuplet,
    hits: tuplet.hits.map((hit) => {
      if (hit.slot !== slot || !hit.drums[drum]) return hit;
      const current = hit.drums[drum] as TupletHitKind;
      return {
        ...hit,
        drums: {
          ...hit.drums,
          // 连音槽位只在 normal ↔ ghost 间循环：重音记谱会破坏连音
          // 标记，连音区不提供重音（历史数据中的 3 在渲染层按 normal 画）
          [drum]: current === 1 ? 2 : 1,
        },
      };
    }),
  }));
}

export function cyclePatternTuplet(
  pattern: Pattern,
  barIndex: number,
  start: number,
): Pattern {
  const target = getBarTuplets(pattern, barIndex).find(
    (item) => item.start === start,
  );
  if (!target) return pattern;
  if (target.count === 3 || target.count === 5 || target.count === 6) {
    const nextCount = target.count === 3 ? 5 : target.count === 5 ? 6 : 7;
    return updateTuplet(pattern, barIndex, start, (tuplet) => ({
      ...tuplet,
      count: nextCount,
      hits: tuplet.hits.filter((hit) => hit.slot < nextCount),
    }));
  }

  const subdivisionsPerBar = pattern.timeSignature[0] * SUBDIVISIONS_PER_BEAT;
  const grid = pattern.grid.map((row) => [...row]);
  for (const hit of target.hits) {
    const relative = Math.min(
      target.len - 1,
      Math.round((hit.slot * target.len) / target.count),
    );
    for (const [drum, kind] of Object.entries(hit.drums)) {
      const drumIndex = pattern.drums.indexOf(drum as DrumType);
      if (drumIndex < 0 || !kind) continue;
      grid[drumIndex][barIndex * subdivisionsPerBar + target.start + relative] =
        kindToCellState(kind);
    }
  }
  const tuplets = cloneTuplets(pattern.barTuplets);
  tuplets[barIndex] = (tuplets[barIndex] ?? []).filter(
    (item) => item.start !== start,
  );
  if (tuplets[barIndex].length === 0) delete tuplets[barIndex];
  return {
    ...pattern,
    grid,
    barTuplets: Object.keys(tuplets).length ? tuplets : undefined,
    updatedAt: Date.now(),
  };
}

function stampTupletsIntoPatternGrid(
  pattern: Pattern,
  barIndex: number,
  tupletsToStamp: PatternTuplet[],
): CellState[][] {
  const subdivisionsPerBar = pattern.timeSignature[0] * SUBDIVISIONS_PER_BEAT;
  const grid = pattern.grid.map((row) => [...row]);

  for (const tuplet of tupletsToStamp) {
    for (const hit of tuplet.hits) {
      const relative = Math.min(
        tuplet.len - 1,
        Math.round((hit.slot * tuplet.len) / tuplet.count),
      );
      for (const [drum, kind] of Object.entries(hit.drums)) {
        const drumIndex = pattern.drums.indexOf(drum as DrumType);
        if (drumIndex < 0 || !kind) continue;
        const cellIndex =
          barIndex * subdivisionsPerBar + tuplet.start + relative;
        const restored = kindToCellState(kind);
        const current = grid[drumIndex][cellIndex];
        grid[drumIndex][cellIndex] =
          current === CELL_OFF
            ? restored
            : (Math.min(current, restored) as CellState);
      }
    }
  }

  return grid;
}

/**
 * Mirrors the annotation workbench range action:
 * no tuplet -> 3 -> 5 -> 6 -> 7 -> grid.
 *
 * Replacing a partially-overlapping range first stamps the old overlay back to
 * the 16th grid, then migrates the selected range into the new triplet. This
 * keeps edited hits when a drag selection changes the tuplet bounds.
 *
 * `rows` scopes the action to specific drums (undefined = all rows). Tuplets
 * whose rows don't intersect the selection are left untouched, so different
 * rows can carry independent tuplets over the same span.
 */
export function cyclePatternTupletRange(
  pattern: Pattern,
  barIndex: number,
  start: number,
  len: number,
  rows?: DrumType[],
): Pattern {
  const subdivisionsPerBar = pattern.timeSignature[0] * SUBDIVISIONS_PER_BEAT;
  const safeStart = Math.max(0, Math.min(subdivisionsPerBar - 1, start));
  const safeLen = Math.max(1, Math.min(len, subdivisionsPerBar - safeStart));
  const end = safeStart + safeLen;
  const scopedRows = rows?.length ? rows : undefined;
  const coversSameRows = (tuplet: PatternTuplet): boolean => {
    const a = tuplet.rows ?? pattern.drums;
    const b = scopedRows ?? pattern.drums;
    return a.length === b.length && a.every((drum) => b.includes(drum));
  };
  const rowsIntersect = (tuplet: PatternTuplet): boolean => {
    if (!tuplet.rows || !scopedRows) return true;
    return tuplet.rows.some((drum) => scopedRows.includes(drum));
  };
  const current = getBarTuplets(pattern, barIndex);
  const sameRange = current.find(
    (tuplet) =>
      tuplet.start === safeStart &&
      tuplet.len === safeLen &&
      coversSameRows(tuplet),
  );

  if (sameRange) {
    return cyclePatternTuplet(pattern, barIndex, sameRange.start);
  }

  const absorbed = current.filter(
    (tuplet) =>
      tuplet.start < end &&
      tuplet.start + tuplet.len > safeStart &&
      rowsIntersect(tuplet),
  );
  if (absorbed.length === 0) {
    return createPatternTuplet(
      pattern,
      barIndex,
      safeStart,
      safeLen,
      3,
      scopedRows,
    );
  }

  const tuplets = cloneTuplets(pattern.barTuplets);
  tuplets[barIndex] = (tuplets[barIndex] ?? []).filter(
    (tuplet) => !absorbed.some((item) => item.start === tuplet.start),
  );
  if (tuplets[barIndex].length === 0) delete tuplets[barIndex];

  const restoredPattern: Pattern = {
    ...pattern,
    grid: stampTupletsIntoPatternGrid(pattern, barIndex, absorbed),
    barTuplets: Object.keys(tuplets).length ? tuplets : undefined,
  };
  return createPatternTuplet(
    restoredPattern,
    barIndex,
    safeStart,
    safeLen,
    3,
    scopedRows,
  );
}

/**
 * ---- 圈选力度渐变（渐强/渐弱） ----
 * 区间以全局 subdivision 扁平存储（可跨小节）。范围内击打按位置线性
 * 缩放力度：首格 0.1、末格 1.2（渐弱反向），叠加在 normal/ghost/accent
 * 倍率之上。
 */
export const DYNAMICS_RAMP = { min: 0.1, max: 1.2 } as const;

export const DYNAMICS_MODE_CYCLE: Array<DynamicsMode | null> = [
  null,
  "cresc",
  "dim",
];

function sameDynamicsRows(
  a: PatternDynamics,
  b: PatternDynamics,
  drums: DrumType[],
): boolean {
  const ra = a.rows ?? drums;
  const rb = b.rows ?? drums;
  return ra.length === rb.length && ra.every((d) => rb.includes(d));
}

function dynamicsRowsIntersect(
  entry: PatternDynamics,
  rows: DrumType[] | undefined,
): boolean {
  if (!entry.rows || !rows) return true;
  return entry.rows.some((d) => rows.includes(d));
}

/**
 * 循环圈选范围的力度渐变：无 → 渐强 → 渐弱 → 无（移除）。start 为
 * 全局 subdivision（可跨小节）。与既有条目（范围+行范围）完全一致时
 * 轮换；范围重叠且行相交的旧条目被替换。
 */
export function cyclePatternDynamics(
  pattern: Pattern,
  start: number,
  len: number,
  rows?: DrumType[],
): Pattern {
  const totalSubs = pattern.grid[0]?.length ?? 0;
  const safeStart = Math.max(0, Math.min(Math.max(0, totalSubs - 1), start));
  const safeLen = Math.max(1, Math.min(len, totalSubs - safeStart));
  const scopedRows = rows?.length ? rows : undefined;
  const current = pattern.dynamics ?? [];
  const sameRange = current.find(
    (entry) =>
      entry.start === safeStart &&
      entry.len === safeLen &&
      sameDynamicsRows(
        entry,
        { start: safeStart, len: safeLen, mode: "cresc", rows: scopedRows },
        pattern.drums,
      ),
  );
  let nextList: PatternDynamics[];
  if (sameRange) {
    const nextMode =
      DYNAMICS_MODE_CYCLE[
        (DYNAMICS_MODE_CYCLE.indexOf(sameRange.mode) + 1) %
          DYNAMICS_MODE_CYCLE.length
      ];
    nextList = nextMode
      ? current.map((entry) =>
          entry === sameRange ? { ...sameRange, mode: nextMode } : entry,
        )
      : current.filter((entry) => entry !== sameRange);
  } else {
    const end = safeStart + safeLen;
    const kept = current.filter(
      (entry) =>
        !(entry.start < end && entry.start + entry.len > safeStart) ||
        !dynamicsRowsIntersect(entry, scopedRows),
    );
    nextList = [
      ...kept,
      { start: safeStart, len: safeLen, mode: "cresc", rows: scopedRows },
    ];
  }
  return {
    ...pattern,
    dynamics: nextList.length ? nextList : undefined,
  };
}

/**
 * 位置（全局 subdivision，可为连音 slot 的分数位置）在渐变范围内的
 * 力度因子；不在任何范围内返回 1。
 */
export function dynamicsFactorAt(
  pattern: Pattern,
  subdivision: number,
  drum: DrumType,
): number {
  for (const entry of pattern.dynamics ?? []) {
    if (subdivision < entry.start || subdivision >= entry.start + entry.len) {
      continue;
    }
    if (entry.rows && !entry.rows.includes(drum)) continue;
    const span = entry.len - 1;
    const t = span > 0 ? (subdivision - entry.start) / span : 1;
    return entry.mode === "cresc"
      ? DYNAMICS_RAMP.min + (DYNAMICS_RAMP.max - DYNAMICS_RAMP.min) * t
      : DYNAMICS_RAMP.max - (DYNAMICS_RAMP.max - DYNAMICS_RAMP.min) * t;
  }
  return 1;
}

/**
 * 旧版每小节 barDynamics 迁移为全局扁平 dynamics（条目原样拼接）；
 * 已是新格式时原样返回。
 */
export function migrateBarDynamics(pattern: Pattern): Pattern {
  const legacy = (pattern as Pattern & { barDynamics?: unknown })
    .barDynamics as Record<number, PatternDynamics[]> | undefined;
  if (!legacy) return pattern;
  const subdivisionsPerBar = pattern.timeSignature[0] * SUBDIVISIONS_PER_BEAT;
  const flat: PatternDynamics[] = [];
  for (const [barKey, items] of Object.entries(legacy)) {
    const bar = Number(barKey);
    if (!Number.isInteger(bar)) continue;
    for (const item of items ?? []) {
      flat.push({ ...item, start: bar * subdivisionsPerBar + item.start });
    }
  }
  const next = { ...pattern } as Pattern & { barDynamics?: unknown };
  delete next.barDynamics;
  if (flat.length) next.dynamics = flat;
  return next;
}

export interface PatternHitOffset {
  drum: DrumType;
  state: CellState;
  offset: number;
}

function stateOffsets(state: CellState): Array<[CellState, number]> {
  switch (state) {
    case CELL_DOUBLE_32:
      return [
        [CELL_NORMAL, 0],
        [CELL_NORMAL, 0.5],
      ];
    case CELL_FIRST_32:
      return [[CELL_NORMAL, 0]];
    case CELL_SECOND_32:
      return [[CELL_NORMAL, 0.5]];
    case CELL_GHOST_DOUBLE_32:
      return [
        [CELL_GHOST, 0],
        [CELL_GHOST, 0.5],
      ];
    case CELL_GHOST_FIRST_32:
      return [[CELL_GHOST, 0]];
    case CELL_GHOST_SECOND_32:
      return [[CELL_GHOST, 0.5]];
    case CELL_ACCENT_DOUBLE_32:
      return [
        [CELL_ACCENT, 0],
        [CELL_ACCENT, 0.5],
      ];
    case CELL_ACCENT_FIRST_32:
      return [[CELL_ACCENT, 0]];
    case CELL_ACCENT_SECOND_32:
      return [[CELL_ACCENT, 0.5]];
    default:
      return state === CELL_OFF ? [] : [[state, 0]];
  }
}

export function getPatternBarHitOffsets(
  pattern: Pattern,
  barIndex: number,
): PatternHitOffset[] {
  const subdivisionsPerBar = pattern.timeSignature[0] * SUBDIVISIONS_PER_BEAT;
  const result: PatternHitOffset[] = [];
  for (let drumIndex = 0; drumIndex < pattern.drums.length; drumIndex += 1) {
    const drum = pattern.drums[drumIndex];
    for (
      let subdivision = 0;
      subdivision < subdivisionsPerBar;
      subdivision += 1
    ) {
      if (findCoveringTuplet(pattern, barIndex, subdivision, drum)) continue;
      const state =
        pattern.grid[drumIndex]?.[
          barIndex * subdivisionsPerBar + subdivision
        ] ?? CELL_OFF;
      for (const [hitState, extra] of stateOffsets(state)) {
        result.push({ drum, state: hitState, offset: subdivision + extra });
      }
    }
  }
  for (const tuplet of getBarTuplets(pattern, barIndex)) {
    for (const hit of tuplet.hits) {
      for (const [drum, kind] of Object.entries(hit.drums)) {
        if (!kind) continue;
        result.push({
          drum: drum as DrumType,
          state: kindToCellState(kind),
          offset: tuplet.start + (hit.slot * tuplet.len) / tuplet.count,
        });
      }
    }
  }
  const drumOrder = new Map(pattern.drums.map((drum, index) => [drum, index]));
  return result.sort(
    (a, b) =>
      a.offset - b.offset ||
      (drumOrder.get(a.drum) ?? 0) - (drumOrder.get(b.drum) ?? 0),
  );
}

export function shiftBarTupletsForInsert(
  tuplets: Pattern["barTuplets"],
  fromIndex: number,
  count = 1,
): Pattern["barTuplets"] {
  if (!tuplets) return undefined;
  const shifted: Record<number, PatternTuplet[]> = {};
  for (const [key, items] of Object.entries(tuplets)) {
    const index = Number(key);
    shifted[index >= fromIndex ? index + count : index] = items;
  }
  return Object.keys(shifted).length ? shifted : undefined;
}

export function shiftBarTupletsForRemove(
  tuplets: Pattern["barTuplets"],
  removedIndex: number,
): Pattern["barTuplets"] {
  if (!tuplets) return undefined;
  const shifted: Record<number, PatternTuplet[]> = {};
  for (const [key, items] of Object.entries(tuplets)) {
    const index = Number(key);
    if (index === removedIndex) continue;
    shifted[index > removedIndex ? index - 1 : index] = items;
  }
  return Object.keys(shifted).length ? shifted : undefined;
}
