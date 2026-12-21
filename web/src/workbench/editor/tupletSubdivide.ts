import type { PatternTuplet, PatternTupletHit, TupletHitKind } from "../../drummer-shared/types/pattern";

export type TupletSubdivideMode = "expand" | "double" | "first" | "second";

function cloneHit(hit: PatternTupletHit, slot = hit.slot): PatternTupletHit {
  return {
    slot,
    drums: { ...hit.drums },
    ...(hit.graceDrums?.length ? { graceDrums: [...hit.graceDrums] } : {}),
    ...(hit.sticking ? { sticking: { ...hit.sticking } } : {}),
  };
}

/**
 * Scale every hit slot inside a tuplet by an exact integer factor (e.g. 3 -> 6, 3 -> 12),
 * preserving drum kinds, graceDrums, and sticking without rounding.
 */
export function scaleTupletExact(tuplet: PatternTuplet, nextCount: number): PatternTuplet {
  if (!Number.isInteger(nextCount) || nextCount < 2 || nextCount > 12) {
    throw new Error(`Target tuplet count must be an integer in 2..12 (got ${nextCount})`);
  }
  if (!Number.isInteger(tuplet.count) || tuplet.count < 2 || nextCount % tuplet.count !== 0) {
    throw new Error(`Target count ${nextCount} is not an exact integer multiple of ${tuplet.count}`);
  }
  const factor = nextCount / tuplet.count;
  const hits = (tuplet.hits || [])
    .map((hit) => cloneHit(hit, hit.slot * factor))
    .sort((a, b) => a.slot - b.slot);
  return {
    ...tuplet,
    ...(tuplet.rows ? { rows: [...tuplet.rows] } : {}),
    count: nextCount,
    hits,
  };
}

function removeDrumFromHit(hit: PatternTupletHit, drum: string): PatternTupletHit | null {
  const nextDrums = { ...hit.drums };
  delete nextDrums[drum];
  if (Object.keys(nextDrums).length === 0) return null;
  const next: PatternTupletHit = { slot: hit.slot, drums: nextDrums };
  if (hit.graceDrums?.length) {
    const kept = hit.graceDrums.filter((d) => d !== drum);
    if (kept.length) next.graceDrums = kept;
  }
  if (hit.sticking) {
    const nextSticking = { ...hit.sticking };
    delete nextSticking[drum];
    if (Object.keys(nextSticking).length) next.sticking = nextSticking;
  }
  return next;
}

/**
 * Double a tuplet's subdivision (e.g. 3 -> 6, 5 -> 10, 6 -> 12) losslessly inside DMO's
 * 2..12 range, optionally splitting one slot into double / first-half / second-half hits.
 */
export function subdivideTupletSlot(
  tuplet: PatternTuplet,
  slot: number,
  drum: string,
  mode: TupletSubdivideMode,
): PatternTuplet {
  if (!Number.isInteger(tuplet.count) || tuplet.count < 2 || tuplet.count > 6) {
    throw new Error(`Cannot double a ${tuplet.count}-tuplet beyond the max count of 12`);
  }
  if (!Number.isInteger(slot) || slot < 0 || slot >= tuplet.count) {
    throw new Error(`Tuplet slot ${slot} out of range for count ${tuplet.count}`);
  }
  const scaled = scaleTupletExact(tuplet, tuplet.count * 2);
  if (mode === "expand") {
    return scaled;
  }

  const bySlot = new Map<number, PatternTupletHit>();
  for (const hit of scaled.hits) {
    bySlot.set(hit.slot, cloneHit(hit));
  }
  const evenSlot = slot * 2;
  const oddSlot = evenSlot + 1;
  const evenHit = bySlot.get(evenSlot);
  const baseKind: TupletHitKind = evenHit?.drums[drum] ?? 1;

  const setDrumAt = (targetSlot: number, kind: TupletHitKind) => {
    const cur = bySlot.get(targetSlot);
    if (cur) {
      cur.drums[drum] = kind;
    } else {
      bySlot.set(targetSlot, { slot: targetSlot, drums: { [drum]: kind } });
    }
  };

  if (mode === "first") {
    setDrumAt(evenSlot, baseKind);
  } else if (mode === "double") {
    setDrumAt(evenSlot, baseKind);
    setDrumAt(oddSlot, baseKind);
  } else if (mode === "second") {
    if (evenHit) {
      const pruned = removeDrumFromHit(evenHit, drum);
      if (pruned) bySlot.set(evenSlot, pruned);
      else bySlot.delete(evenSlot);
    }
    setDrumAt(oddSlot, baseKind);
  }

  const hits = [...bySlot.values()].sort((a, b) => a.slot - b.slot);
  return { ...scaled, hits };
}
