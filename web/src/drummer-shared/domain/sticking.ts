import type { BarSticking, CellState, Hand, PatternTuplet } from "../types/pattern";
import type { CellTechniques } from "./techniques";

export const VALID_HANDS: readonly Hand[] = ["R", "L", "r", "l"];

export function isValidHand(value: unknown): value is Hand {
  return value === "R" || value === "L" || value === "r" || value === "l";
}

/** Attack slot indices (0 = first half / primary, 1 = second 32nd) present for a cell state. */
export function attacks(kind: number): number[] {
  if (!kind) return [];
  if (kind === 4 || kind === 7 || kind === 11) return [0, 1];
  return [kind === 6 || kind === 9 || kind === 13 ? 1 : 0];
}

/** Normalize a sticking string against a cell's active attacks (drummer 1.8.7 parity). */
export function handMask(kind: number, value: unknown): string {
  if (typeof value !== "string" || !/^[RLrl-]{1,2}$/.test(value)) return "";
  const parts = attacks(kind);
  const result = parts.includes(1)
    ? (parts.includes(0) ? value[0] : "-") + (value[1] ?? "-")
    : parts.length
      ? value[0]
      : "";
  return /[LRlr]/.test(result) ? result : "";
}

export function stickingKey(drum: string, cell: number): string {
  return `${drum}:${cell}`;
}

export function parseStickingKey(key: string): [string, number] {
  const sep = key.lastIndexOf(":");
  if (sep <= 0) return ["", -1];
  const raw = key.slice(sep + 1);
  if (!/^\d+$/.test(raw)) return ["", -1];
  return [key.slice(0, sep), Number(raw)];
}

export function canHaveSticking(drum: string, technique?: string): boolean {
  return Boolean(drum) && drum !== "Kick" && technique !== "hihat-pedal";
}

/** Read the sticking hand at a specific attack part (0 or 1) for a cell. */
export function stickingHandAt(
  barSticking: BarSticking | undefined,
  drum: string,
  cell: number,
  part = 0,
): Hand | undefined {
  const raw = barSticking?.[stickingKey(drum, cell)];
  if (!raw) return undefined;
  const ch = raw[part];
  return isValidHand(ch) ? ch : undefined;
}

/** Toggle a single attack's hand in bar-local sticking (clicking the same hand clears it). */
export function toggleBarSticking(
  barSticking: BarSticking | undefined,
  drum: string,
  cell: number,
  state: CellState,
  part: 0 | 1,
  hand: Hand | null,
  technique?: string,
): BarSticking {
  const next: BarSticking = { ...(barSticking ?? {}) };
  const key = stickingKey(drum, cell);
  if (!canHaveSticking(drum, technique) || !attacks(state).includes(part)) {
    delete next[key];
    return next;
  }
  if (hand === null) {
    if (attacks(state).length === 1) {
      delete next[key];
      return next;
    }
    const parts = (next[key] ?? "--").padEnd(2, "-").split("");
    parts[part] = "-";
    const masked = handMask(state, parts.join(""));
    if (masked) next[key] = masked;
    else delete next[key];
    return next;
  }
  const parts = (next[key] ?? "--").padEnd(2, "-").split("");
  parts[part] = parts[part] === hand ? "-" : hand;
  const masked = handMask(state, parts.join(""));
  if (masked) next[key] = masked;
  else delete next[key];
  return next;
}

/** Clear all sticking entries on a single cell. */
export function clearBarStickingAt(
  barSticking: BarSticking | undefined,
  drum: string,
  cell: number,
): BarSticking {
  if (!barSticking) return {};
  const key = stickingKey(drum, cell);
  if (!(key in barSticking)) return barSticking;
  const next = { ...barSticking };
  delete next[key];
  return next;
}

/** Prune invalid/stale bar sticking entries against grid cells, bar width, and cellTechniques. */
export function pruneBarSticking(
  barSticking: BarSticking | undefined,
  barGrid: CellState[][],
  drums: string[],
  width: number,
  cellTechniques?: CellTechniques,
): BarSticking | undefined {
  if (!barSticking) return undefined;
  const entries = Object.entries(barSticking);
  if (!entries.length) return undefined;
  const kept: BarSticking = {};
  let changed = false;
  for (const [key, value] of entries) {
    const [drum, cell] = parseStickingKey(key);
    const di = drums.indexOf(drum);
    if (
      di < 0 ||
      cell < 0 ||
      cell >= width ||
      !canHaveSticking(drum, cellTechniques?.[key])
    ) {
      changed = true;
      continue;
    }
    const masked = handMask(barGrid[di]?.[cell] ?? 0, value);
    if (!masked) {
      changed = true;
      continue;
    }
    if (masked !== value) changed = true;
    kept[key] = masked;
  }
  if (!changed) return barSticking;
  return Object.keys(kept).length ? kept : undefined;
}

/** Clean stale tuplet hit sticking entries whenever tuplet drums change. */
export function cleanTupletSticking(tuplets: PatternTuplet[] | undefined): PatternTuplet[] | undefined {
  if (!tuplets?.length) return tuplets;
  return tuplets.map((t) => ({
    ...t,
    hits: t.hits.map((h) => {
      if (!h.sticking) return h;
      const kept = Object.entries(h.sticking).filter(
        ([d, hand]) => d !== "Kick" && Boolean(h.drums[d]) && isValidHand(hand),
      );
      if (kept.length) {
        return { ...h, sticking: Object.fromEntries(kept) as Record<string, Hand> };
      }
      const { sticking: _dropped, ...rest } = h;
      return rest;
    }),
  }));
}
