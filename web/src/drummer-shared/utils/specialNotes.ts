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
  SUBDIVISIONS_PER_BEAT,
  type CellState,
  type DynamicsMode,
  type PatternDynamics,
  type PatternTuplet,
  type PatternTupletHit,
  type TupletHitKind,
} from "../types/pattern";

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

export function isThirtySecondState(state: CellState): boolean {
  return THIRTY_SECOND_STATES.has(state);
}

export function isGhostState(state: CellState): boolean {
  return GHOST_STATES.has(state);
}

export function isAccentState(state: CellState): boolean {
  return ACCENT_STATES.has(state);
}

export function getCellVolumeMultiplier(state: CellState): number {
  if (GHOST_STATES.has(state)) return 0.3;
  if (ACCENT_STATES.has(state)) return 1.2;
  return 1;
}

export function getTupletHitVolumeMultiplier(kind: TupletHitKind): number {
  if (kind === 2) return 0.3;
  if (kind === 3) return 1.2;
  return 1;
}

/**
 * Long-press attribute cycle aligned 1:1 with drummer/src/utils/specialNotes.ts.
 * 16th ring: normal -> ghost -> grace -> accent -> roll -> normal.
 * 32nd rings preserve timing while cycling normal -> ghost -> accent -> normal.
 */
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
      return CELL_GHOST;
  }
}

/**
 * Double-click 32nd-note timing cycle aligned with drummer/src/utils/specialNotes.ts.
 */
export function nextDoubleClickCellState(state: CellState): CellState {
  switch (state) {
    case CELL_OFF:
    case CELL_NORMAL:
    case CELL_GRACE:
    case CELL_ROLL:
      return CELL_DOUBLE_32;
    case CELL_DOUBLE_32:
      return CELL_FIRST_32;
    case CELL_FIRST_32:
      return CELL_SECOND_32;
    case CELL_SECOND_32:
      return CELL_NORMAL;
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
    default:
      return CELL_DOUBLE_32;
  }
}

export function rollSpanAt(
  grid: CellState[][],
  drumIndex: number,
  subdivision: number,
  beatsPerBar = 4,
): number {
  const row = grid[drumIndex];
  if (!row) return 1;
  const cpb = SUBDIVISIONS_PER_BEAT * Math.max(1, beatsPerBar);
  const barStart = Math.floor(subdivision / cpb) * cpb;
  const barEnd = Math.min(row.length, barStart + cpb);
  let end = subdivision + 1;
  while (end < barEnd && row[end] === CELL_OFF) end += 1;
  return Math.max(1, end - subdivision);
}

export function tupletRangeOf(
  tuplet: Partial<PatternTuplet> | null | undefined,
  cpb = 16,
): { start: number; len: number } | null {
  if (!tuplet) return null;
  const rawStart =
    typeof tuplet.start === "number"
      ? Math.trunc(tuplet.start)
      : typeof tuplet.beat === "number"
        ? (Math.trunc(tuplet.beat) - 1) * 4
        : -1;
  const rawLen =
    typeof tuplet.len === "number" && tuplet.len > 0 ? Math.trunc(tuplet.len) : 4;
  if (rawStart < 0 || rawStart >= cpb) return null;
  const len = Math.min(rawLen, cpb - rawStart);
  if (len < 1) return null;
  return { start: rawStart, len };
}

export function findCoveringTuplet(
  tuplets: PatternTuplet[] | undefined,
  barCell: number,
  drum?: string,
  cpb = 16,
): PatternTuplet | undefined {
  if (!tuplets?.length) return undefined;
  return tuplets.find((t) => {
    const r = tupletRangeOf(t, cpb);
    if (!r || barCell < r.start || barCell >= r.start + r.len) return false;
    if (drum && t.rows?.length && !t.rows.includes(drum)) return false;
    return true;
  });
}

export function tupletCellState(hit: PatternTupletHit, drum: string): CellState {
  const kind = hit.drums[drum];
  if (!kind) return CELL_OFF;
  if (kind === 1 && hit.graceDrums?.includes(drum)) return CELL_GRACE;
  return kind === 2 ? CELL_GHOST : kind === 3 ? CELL_ACCENT : CELL_NORMAL;
}

export function cleanTupletGrace(hit: PatternTupletHit): PatternTupletHit {
  if (!hit.graceDrums?.some((drum) => hit.drums[drum] !== 1)) return hit;
  const kept = hit.graceDrums.filter((drum) => hit.drums[drum] === 1);
  if (kept.length) {
    return { ...hit, graceDrums: kept };
  }
  const { graceDrums: _dropped, ...rest } = hit;
  return rest;
}

export function hasLossyTupletSourceStates(
  grid: CellState[][],
  drums: string[],
  barIndex: number,
  start: number,
  len: number,
  rows?: string[],
  cpb = 16,
): boolean {
  const base = barIndex * cpb;
  for (let di = 0; di < drums.length; di++) {
    const drum = drums[di];
    if (rows?.length && !rows.includes(drum)) continue;
    const row = grid[di];
    if (!row) continue;
    for (let offset = 0; offset < len; offset++) {
      const st = (row[base + start + offset] || CELL_OFF) as CellState;
      if (st === CELL_ROLL || isThirtySecondState(st)) {
        return true;
      }
    }
  }
  return false;
}

export function migrateRangeGridToTuplet(
  grid: CellState[][],
  drums: string[],
  barIndex: number,
  start: number,
  len: number,
  count: number,
  rows?: string[],
  cpb = 16,
): PatternTuplet {
  const slotMap = new Map<number, PatternTupletHit>();
  const base = barIndex * cpb;
  drums.forEach((drum, di) => {
    if (rows?.length && !rows.includes(drum)) return;
    const row = grid[di];
    if (!row) return;
    for (let offset = 0; offset < len; offset++) {
      const state = row[base + start + offset] || CELL_OFF;
      if (state === CELL_OFF) continue;
      // Only migrate when offset aligns cleanly to an exact tuplet slot (offset * count % len === 0),
      // or fallback to nearest free slot without overwriting an existing same-drum hit.
      const exactNum = offset * count;
      const slot =
        exactNum % len === 0
          ? Math.min(count - 1, exactNum / len)
          : Math.min(count - 1, Math.max(0, Math.round(exactNum / len)));
      const kind: TupletHitKind = isAccentState(state) ? 3 : isGhostState(state) ? 2 : 1;
      const existing: PatternTupletHit = slotMap.get(slot) || { slot, drums: {} };
      if (existing.drums[drum] === undefined) {
        existing.drums[drum] = kind;
        if (state === CELL_GRACE) {
          if (!existing.graceDrums?.includes(drum)) {
            existing.graceDrums = [...(existing.graceDrums ?? []), drum];
          }
        }
        slotMap.set(slot, existing);
      }
    }
  });
  const hits: PatternTupletHit[] = Array.from(slotMap.values())
    .sort((a, b) => a.slot - b.slot)
    .map(cleanTupletGrace);
  const entry: PatternTuplet = { start, len, count, hits };
  if (rows?.length) entry.rows = [...rows].sort();
  return entry;
}

export function cycleDynamicsList(
  list: PatternDynamics[],
  range: { start: number; len: number; rows?: string[] },
): PatternDynamics[] {
  const start = Math.trunc(range.start);
  const len = Math.max(1, Math.trunc(range.len));
  const end = start + len;
  const rows = range.rows?.length ? [...new Set(range.rows)].sort() : undefined;

  const overlapsRow = (a?: string[], b?: string[]) => {
    if (!a?.length || !b?.length) return true;
    return a.some((r) => b.includes(r));
  };
  const sameRows = (a?: string[], b?: string[]) => {
    if (!a?.length && !b?.length) return true;
    if (!a?.length || !b?.length || a.length !== b.length) return false;
    return a.every((v, i) => v === b[i]);
  };

  const exact = list.find(
    (d) => d.start === start && d.len === len && sameRows(d.rows, rows),
  );
  const nextMode: DynamicsMode | null = !exact
    ? "cresc"
    : exact.mode === "cresc"
      ? "dim"
      : null;

  const kept = list.filter((d) => {
    const overlapsTime = d.start < end && start < d.start + d.len;
    return !(overlapsTime && overlapsRow(d.rows, rows));
  });
  if (nextMode) {
    const entry: PatternDynamics = { start, len, mode: nextMode };
    if (rows) entry.rows = rows;
    kept.push(entry);
  }
  kept.sort((a, b) => a.start - b.start);
  return kept;
}

export function dynamicsFactorAt(
  list: PatternDynamics[] | undefined,
  globalSub: number,
  drum?: string,
): number {
  if (!list?.length) return 1;
  for (const d of list) {
    if (globalSub < d.start || globalSub >= d.start + d.len) continue;
    if (drum && d.rows?.length && !d.rows.includes(drum)) continue;
    const t = d.len <= 1 ? 1 : (globalSub - d.start) / (d.len - 1);
    const min = 0.1;
    const max = 1.2;
    return d.mode === "cresc" ? min + (max - min) * t : max - (max - min) * t;
  }
  return 1;
}
