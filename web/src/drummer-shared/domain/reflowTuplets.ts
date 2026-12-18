/**
 * Tuplet re-layout for a meter change.
 *
 * A tuplet group is stored per bar: `start`/`len` in that bar's 16th cells, with `count` hits spread
 * over `len` cells. When the bar lines move there are two cases:
 *
 *  - the whole group still lands inside ONE new bar → keep it, just re-base `start`;
 *  - the group is cut by a new bar line → split it per cell, exactly as drummer does: each cell
 *    becomes a one-cell group and every hit keeps its exact position as a fraction of that cell.
 *
 * All comparisons happen in the compact column space (see `reflowGrid.ts`).
 */
import type { PatternTuplet } from "../types/pattern";
import { barAt, type LayoutBar } from "./reflowGrid";

function gcd(a: number, b: number): number {
  while (b !== 0) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a;
}

export interface TupletRelayoutInput {
  /** Groups of each old bar (index = old bar). */
  groups: ReadonlyArray<PatternTuplet[] | undefined>;
  /** Compact column where each old bar starts. */
  oldStarts: ReadonlyArray<number>;
  /** The new bars, in compact columns. */
  newBars: ReadonlyArray<LayoutBar>;
}

/** Returns the groups of each new bar (index = new bar). */
export function relayoutTuplets(input: TupletRelayoutInput): PatternTuplet[][] {
  const { groups, oldStarts, newBars } = input;
  const out: PatternTuplet[][] = Array.from({ length: newBars.length }, () => []);

  groups.forEach((barGroups, oldBar) => {
    for (const group of barGroups ?? []) {
      const start = oldStarts[oldBar] + group.start;
      const end = start + group.len;
      const target = barAt(newBars, start);
      const slice = newBars[target];

      if (end <= slice.end) {
        // Entirely inside one new bar.
        out[target].push({ ...group, start: start - slice.start });
        continue;
      }

      // Cut by a bar line: one-cell pieces with exact hit positions.
      const divisor = gcd(group.len, group.count);
      const parts = Math.max(2, group.count / divisor);
      const hitsByCell = new Map<number, PatternTuplet["hits"]>();
      for (const hit of group.hits) {
        const scaled = hit.slot * group.len;
        const cell = Math.floor(scaled / group.count);
        const slot = (scaled % group.count) / divisor;
        const bin = hitsByCell.get(cell) ?? [];
        bin.push({ ...hit, slot });
        hitsByCell.set(cell, bin);
      }
      for (let cell = 0; cell < group.len; cell++) {
        const column = start + cell;
        const bar = barAt(newBars, column);
        out[bar].push({
          ...group,
          start: column - newBars[bar].start,
          len: 1,
          count: parts,
          hits: hitsByCell.get(cell) ?? [],
        });
      }
    }
  });
  return out;
}
