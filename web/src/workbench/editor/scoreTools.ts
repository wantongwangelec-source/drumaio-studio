import type { CellState, TupletHitKind } from "../../drummer-shared/types/pattern";
import { stickingKey } from "../../drummer-shared/domain/sticking";
import { techniqueKey, type DrumTechnique } from "../../drummer-shared/domain/techniques";
import { cleanTupletGrace, findCoveringTuplet } from "../../drummer-shared/utils/specialNotes";
import type { SongPayload } from "../api/client";

export interface CellEdit { barIndex: number; drum: string; cell: number; state: number }
export interface TechniqueEdit { barIndex: number; drum: string; cell: number; technique: string }
export interface TupletHitEdit { barIndex: number; tupletIndex: number; slot: number; drum: string; kind: number; grace?: boolean }
export interface StickingEdit { barIndex: number; drum: string; hand: string; cell?: number; tupletIndex?: number; slot?: number }
export interface ScoreEdits {
  cells?: CellEdit[];
  techniques?: TechniqueEdit[];
  tupletHits?: TupletHitEdit[];
  sticking?: StickingEdit[];
}

export type Severity = "error" | "warning" | "info";
export interface ScoreFinding {
  id: string;
  code: string;
  severity: Severity;
  bar: number;
  endBar?: number;
  /** Exact quarter-note position in the bar, such as `5/3`. */
  q: string;
  cell?: number;
  drums: string[];
  message: { zh: string; en: string };
  fix?: { cells: CellEdit[]; techniques: TechniqueEdit[] };
}
export interface ScoreSection {
  mark: string; startBar: number; endBar: number; startSec: number; timeline: string | null;
  bpm: number; silent: boolean; like?: string;
}
export interface ScoreCheckResult {
  ok: boolean;
  summary: Record<Severity, number>;
  findings: ScoreFinding[];
  truncated: boolean;
  structure: {
    sections: ScoreSection[];
    fills: Array<{ bar: number; beat: number; drums: string[]; landing: string | null }>;
  };
  kit: { pieces: Record<string, number>; toms: number };
  layers: Record<string, number>;
}
export interface StickingResult { ok: boolean; playable: boolean; unplayableBars: number[]; edits: StickingEdit[] }
export interface SimplifyResult { ok: boolean; cells: CellEdit[]; tupletHits: TupletHitEdit[]; counts: Record<string, number> }
export interface AudioStroke { bar: number; cell?: number; sec: number; drum?: string; strength?: number; state?: number; repeats?: number; second?: boolean }
export interface AudioCheckResult {
  ok: boolean;
  /** Whether a separate detector gave a second opinion. */
  secondListener?: boolean;
  /** The detector is still loading. Ask again for its opinion. */
  secondPending?: boolean;
  families: Record<string, {
    matched: number; written: number; silent?: boolean; masked?: number; unclear?: number; unreliable?: boolean; truncated?: boolean; missing: AudioStroke[]; extra: AudioStroke[];
  }>;
  timing: { medianMs: number; driftMs: number; strokes: number; suggestedOffsetMs?: number };
  coverage?: { written: number; confirmed: number; disputed: number; unjudged: number; bars: Array<{ bar: number; disputes: number }> };
}
export interface TimbreResult {
  ok: boolean;
  voices: Record<string, {
    strokes: number;
    /** So many strokes differ that listing them would not help. */
    varied?: number;
    typical: { brightHz: number; ringMs: number; focus: number };
    unlike: Array<AudioStroke & { why: string[]; brightHz: number; ringMs: number; focus: number }>;
  }>;
}
export interface GrooveStroke { drum: string; q: string; ghost?: boolean }
export interface GrooveResult {
  ok: boolean;
  bar: number;
  matches: Array<{ id: string; name: string; pack: string; patternBar: number; bpm: number; score: number; missing: GrooveStroke[]; extra: GrooveStroke[] }>;
}
export interface SpectrogramResult { ok: boolean; dataBase64: string; mimeType: string; startSec: number; endSec: number; stem: string }
export interface MachineChange { bar: number; cell: number; drum: string; from: number; to: number; rule: "hands" | "timeline" | "heard" }
export type ScoreToolAction = "evidence" | "check" | "audio" | "sticking" | "simplify" | "timbre" | "groove" | "spectrogram";
export type SimplifyOption = "ghosts" | "ornaments" | "double-kick" | "timeline";

/** Apply edits proposed by the local score tools. Every field is optional and the input is not changed. */
export function applyScoreEdits(song: SongPayload, edits: ScoreEdits): SongPayload {
  const { cells = [], techniques = [], tupletHits = [], sticking = [] } = edits;
  if (!cells.length && !techniques.length && !tupletHits.length && !sticking.length) return song;
  const grid = cells.length ? song.grid.map((row) => [...row]) : song.grid;
  for (const { barIndex, drum, cell, state } of cells) {
    const row = song.drums.indexOf(drum);
    if (row < 0 || findCoveringTuplet(song.bars[barIndex]?.tuplets, cell, drum, song.cellsPerBar)) continue;
    grid[row][barIndex * song.cellsPerBar + cell] = state as CellState;
  }
  const bars = song.bars.map((bar, index) => {
    const own = <T extends { barIndex: number }>(list: T[]) => list.filter((item) => item.barIndex === index);
    const marks = own(techniques), strokes = own(tupletHits), hands = own(sticking);
    if (!marks.length && !strokes.length && !hands.length) return bar;
    const next = { ...bar };
    if (marks.length) {
      next.cellTechniques = { ...bar.cellTechniques };
      for (const { drum, cell, technique } of marks) next.cellTechniques[techniqueKey(drum, cell)] = technique as DrumTechnique;
    }
    const cellHands = hands.filter((h) => h.cell !== undefined);
    if (cellHands.length) {
      next.sticking = { ...bar.sticking };
      for (const { drum, cell, hand } of cellHands) next.sticking[stickingKey(drum, cell!)] = hand;
    }
    const slotHands = hands.filter((h) => h.tupletIndex !== undefined);
    if (strokes.length || slotHands.length) {
      next.tuplets = bar.tuplets?.map((tuplet, tupletIndex) => ({
        ...tuplet,
        hits: tuplet.hits.flatMap((hit) => {
          const changed = { ...hit, drums: { ...hit.drums } };
          for (const edit of strokes) {
            if (edit.tupletIndex !== tupletIndex || edit.slot !== hit.slot) continue;
            if (edit.kind) changed.drums[edit.drum] = edit.kind as TupletHitKind;
            else delete changed.drums[edit.drum];
            if (edit.grace === false) changed.graceDrums = changed.graceDrums?.filter((d) => d !== edit.drum);
          }
          const own = slotHands.filter((h) => h.tupletIndex === tupletIndex && h.slot === hit.slot && changed.drums[h.drum]);
          if (own.length) {
            changed.sticking = { ...hit.sticking };
            for (const { drum, hand } of own) changed.sticking[drum] = hand as "R" | "L" | "r" | "l";
          }
          if (!changed.graceDrums?.length) delete changed.graceDrums;
          return Object.keys(changed.drums).length ? [cleanTupletGrace(changed)] : [];
        }),
      }));
    }
    return next;
  });
  return { ...song, grid, bars };
}

/** Put suggested section letters on the score, keeping any mark the user already named. */
export function applySections(song: SongPayload, sections: ScoreSection[], breaks: boolean): SongPayload {
  const sectionMarks = { ...song.sectionMarks };
  for (const section of sections) sectionMarks[String(section.startBar)] ??= section.mark;
  return {
    ...song,
    sectionMarks,
    systemBreaks: breaks
      ? [...new Set([...song.systemBreaks, ...sections.map((s) => s.startBar).filter((bar) => bar > 1)])].sort((a, b) => a - b)
      : song.systemBreaks,
  };
}
