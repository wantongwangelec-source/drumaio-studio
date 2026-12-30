import { CELL_GRACE, CELL_ROLL } from "../../drummer-shared/types/pattern";
import { parseTechniqueKey, TECHNIQUE_MARKS, type DrumTechnique } from "../../drummer-shared/domain/techniques";
import { isAccentState, isGhostState } from "../../drummer-shared/utils/specialNotes";
import type { ScoreLegendEntry } from "../../drummer-shared/utils/vexflowRenderer";
import type { SongPayload } from "../api/client";
import { tPair, type Lang } from "../i18n";

export const SCORE_LEGEND_WIDTH = 850;
export const SCORE_LEGEND_HEIGHT = 100;
export const drumLabels: Record<string, [zh: string, en: string]> = {
  China: ["中国镲", "China"], "Crash 1": ["强音镲 1", "Crash 1"], "Crash 2": ["强音镲 2", "Crash 2"],
  "Hi-Hat Open": ["开镲", "HH Open"], "Hi-Hat Closed": ["踩镲", "HH Closed"], Ride: ["叮叮镲", "Ride"],
  "Tom 1": ["一嗵", "Tom 1"], "Tom 2": ["二嗵", "Tom 2"], Snare: ["军鼓", "Snare"],
  "Tom 3": ["落地嗵", "Floor Tom"], Kick: ["底鼓", "Kick"],
};

export function scoreLegendEntries(song: SongPayload, lang: Lang): ScoreLegendEntry[] {
  const used = new Set<string>();
  const examples = new Map<ScoreLegendEntry["variant"], string>();
  const techniqueExamples = new Map<DrumTechnique, string>();
  const collect = (drum: string, variant: ScoreLegendEntry["variant"]) => {
    if (!drumLabels[drum]) return;
    used.add(drum);
    if (variant === "normal" || (variant === "ghost" && drum !== "Snare")) return;
    if (variant === "roll" || drum === "Snare") examples.set(variant, "Snare");
    else if (!examples.has(variant)) examples.set(variant, drum);
  };
  song.drums.forEach((drum, i) => song.grid[i]?.forEach((cell) => {
    if (!cell) return;
    const variant = isGhostState(cell) ? "ghost" : isAccentState(cell) ? "accent" :
      cell === CELL_GRACE ? "grace" : cell === CELL_ROLL ? "roll" : "normal";
    collect(drum, variant);
  }));
  for (const bar of song.bars) {
    for (const [key, technique] of Object.entries(bar.cellTechniques ?? {})) {
      if (!techniqueExamples.has(technique)) techniqueExamples.set(technique, parseTechniqueKey(key)[0]);
    }
    for (const tuplet of bar.tuplets ?? []) {
      for (const hit of tuplet.hits) {
        for (const [drum, kind] of Object.entries(hit.drums)) {
          collect(drum, kind === 2 ? "ghost" : kind === 3 ? "accent" : "normal");
        }
      }
    }
  }
  const entries: ScoreLegendEntry[] = Object.keys(drumLabels).filter((drum) => used.has(drum))
    .map((drum) => ({ drum, variant: "normal", label: tPair(lang, ...drumLabels[drum]) }));
  const variants = { grace: ["倚音", "Grace"], accent: ["重音", "Accent"], ghost: ["鬼音", "Ghost"], roll: ["滚奏", "Roll"] } as const;
  for (const variant of ["grace", "accent", "ghost", "roll"] as const) {
    const drum = examples.get(variant);
    const [zh, en] = variants[variant];
    if (drum) entries.push({ drum, variant, label: tPair(lang, zh, en) });
  }
  for (const [technique, drum] of techniqueExamples) {
    const [zh, en] = TECHNIQUE_MARKS[technique];
    entries.push({ drum, technique, variant: "normal", label: tPair(lang, zh, en) });
  }
  return entries;
}
