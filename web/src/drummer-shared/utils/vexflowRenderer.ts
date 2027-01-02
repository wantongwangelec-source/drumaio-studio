import {
  Barline,
  Beam,
  Dot,
  Formatter,
  Fraction,
  GhostNote,
  MultiMeasureRest,
  Renderer,
  Stave,
  StaveNote,
  Stem,
  Tremolo,
  Tuplet,
  Voice,
  type RenderContext,
} from "vexflow";
import {
  CELL_ACCENT,
  CELL_GHOST,
  CELL_GRACE,
  CELL_NORMAL,
  CELL_ROLL,
  type BarSticking,
  type CellState,
  type Hand,
  type PatternTuplet,
  type PatternTupletHit,
  type TimeSignature,
} from "../types/pattern";
import {
  buildVoiceTimeline,
  DRUM_TO_VEXFLOW,
  gridToVexflowEvents,
  prepareTupletGrid,
  splitGapIntoDurationTokens,
  tupletNotationSpec,
  type TimelineItem,
  type VexflowNoteEvent,
} from "./vexflowNotation";
import { tupletRangeOf } from "./specialNotes";
import { sixteenthSteps } from "../domain/meter";
import { isValidHand, stickingKey } from "../domain/sticking";
import type { CellTechniques, DrumTechnique } from "../domain/techniques";
import type { NotationDynamic } from "./notationDynamics";

export interface RenderBarOptions {
  width?: number;
  height?: number;
  timeSignature?: [number, number];
  showClef?: boolean;
  showTimeSignature?: boolean;
  isLastBar?: boolean;
  tuplets?: PatternTuplet[];
  cellTechniques?: CellTechniques;
  sticking?: BarSticking;
  dynamics?: NotationDynamic[];
  inkColor?: string;
  spacingMode?: "grid" | "natural";
  ghostNoteStyle?: GhostNoteStyle;
}

export type GhostNoteStyle = "paren-gray" | "paren" | "small";

export function isGhostNoteStyle(value: unknown): value is GhostNoteStyle {
  return value === "paren-gray" || value === "paren" || value === "small";
}

export function getActiveGhostNoteStyle(): GhostNoteStyle {
  if (typeof document !== "undefined") {
    const raw = document.documentElement?.dataset?.ghostNoteStyle;
    if (isGhostNoteStyle(raw)) return raw;
  }
  return "small";
}

function ghostInkColor(style: GhostNoteStyle, ink: string): string {
  return style === "paren-gray" ? GHOST_COLOR : ink;
}

export interface BarNotationAnchor {
  cell: number;
  x: number;
}

export interface BarNotationMetrics {
  width: number;
  height: number;
  noteStartX: number;
  noteEndX: number;
  cellsPerBar: number;
  spacingMode: "grid" | "natural";
  anchors: BarNotationAnchor[];
}

export interface ScoreMeasure {
  startBar: number;
  endBar: number;
  grid: CellState[][];
  meter: TimeSignature;
  tuplets?: PatternTuplet[];
  cellTechniques?: CellTechniques;
  sticking?: BarSticking;
  dynamics?: NotationDynamic[];
  width: number;
  bpmChange?: number;
  /** Rehearsal mark engraved in a box above the start of the bar. */
  sectionMark?: string;
  showTimeSignature: boolean;
  isLastBar: boolean;
}

export const SCORE_SYSTEM_INSET = 58;
const SCORE_STAFF_Y = 38;
const SCORE_BPM_LABEL_Y = 11;
const TUPLET_LABEL_CLEARANCE = 14;
const OPEN_HIHAT_RADIUS = 3;
const OPEN_HIHAT_STEM_GAP = 4;

interface VerticalBounds {
  top: number;
  bottom: number;
  lowerBottom?: number;
  hairpinBottom?: number;
}

interface AccentMeta {
  isLower: boolean;
  allGhost: boolean;
}

export interface ScoreLegendEntry {
  drum: string;
  variant: "normal" | "ghost" | "grace" | "accent" | "roll";
  label: string;
  technique?: DrumTechnique;
}

const HEAD_WHOLE_CODE = 57506;
const HEAD_HALF_CODE = 57507;
const HEAD_FILLED_CODE = 57508;
const HEAD_X_CODE = 57513;
const GHOST_HEAD_SCALE = 0.75;
const GHOST_COLOR = "#7d808a";
const STEM_PATH = /^M([\d.+-]+) ([\d.+-]+)L([\d.+-]+) ([\d.+-]+)$/;
const HEAD_WIDTH: Partial<Record<number, number>> = {
  [HEAD_WHOLE_CODE]: 14.0,
  [HEAD_HALF_CODE]: 11.8,
  [HEAD_FILLED_CODE]: 11.8,
  [HEAD_X_CODE]: 11.6,
};
const NOTE_STEP_RANK: Record<string, number> = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, b: 6 };

function pitchRank(key: string): number {
  const match = /^([a-g])\/(\d+)/i.exec(key);
  if (!match) return 0;
  return Number(match[2]) * 7 + (NOTE_STEP_RANK[match[1].toLowerCase()] ?? 0);
}

function renderedHeadsMap(svg: SVGElement) {
  return new Map(
    Array.from(svg.querySelectorAll(".vf-notehead")).map((group) => [
      group.getAttribute("id"),
      group.querySelector("text"),
    ]),
  );
}

function renderedStemsMap(svg: SVGElement) {
  return new Map(
    Array.from(svg.querySelectorAll(".vf-stem")).map((group) => [
      group.getAttribute("id"),
      group.querySelector("path"),
    ]),
  );
}

function parseStemSpan(stemPath: SVGPathElement | null | undefined): { x: number; topY: number; bottomY: number } | null {
  const line = stemPath?.getAttribute("d")?.match(STEM_PATH);
  if (!line) return null;
  const y1 = Number(line[2]);
  const y2 = Number(line[4]);
  return { x: Number(line[1]), topY: Math.min(y1, y2), bottomY: Math.max(y1, y2) };
}

function getNoteStemSpan(
  note: StaveNote,
  stems: Map<string | null, SVGPathElement | null>,
): { x: number; topY: number; bottomY: number } | null {
  if (note.isRest() || !note.hasStem()) return null;
  const stemObj = (note as unknown as {
    getStem?: () => { getAttribute?: (k: string) => string; getVisibility?: () => boolean; hide?: boolean } | null;
  }).getStem?.();
  if (!stemObj || stemObj.hide) return null;
  const stemGroupId = stemObj.getAttribute?.("id");
  const fromDom = parseStemSpan(stemGroupId ? stems.get("vf-" + stemGroupId) : null);
  if (fromDom) return fromDom;
  const ext = note.getStemExtents();
  if (Number.isFinite(ext.topY) && Number.isFinite(ext.baseY)) {
    return {
      x: note.getStemX(),
      topY: Math.min(ext.topY, ext.baseY),
      bottomY: Math.max(ext.topY, ext.baseY),
    };
  }
  return null;
}

function getNoteVisualBox(
  note: StaveNote,
  heads: Map<string | null, SVGTextElement | null>,
  stems: Map<string | null, SVGPathElement | null>,
): { centerX: number; topY: number; bottomY: number; minHeadY: number; maxHeadY: number } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const head of note.noteHeads) {
    const glyph = heads.get("vf-" + head.getAttribute("id"));
    if (!glyph) continue;
    const code = (glyph.textContent ?? "").charCodeAt(0);
    const width = HEAD_WIDTH[code] ?? 11.4;
    const gx = Number(glyph.getAttribute("x"));
    const gy = Number(glyph.getAttribute("y"));
    if (Number.isFinite(gx)) xs.push(gx + width / 2);
    if (Number.isFinite(gy)) ys.push(gy);
  }
  if (!xs.length || !ys.length) return null;
  const centerX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const minHeadY = Math.min(...ys);
  const maxHeadY = Math.max(...ys);
  const stem = getNoteStemSpan(note, stems);
  const beamed = note.hasBeam();
  const topY = stem ? Math.min(minHeadY - 5, stem.topY - (beamed ? 1 : 0)) : minHeadY - 5;
  const bottomY = stem ? Math.max(maxHeadY + 5, stem.bottomY + (beamed ? 1 : 0)) : maxHeadY + 5;
  return { centerX, topY, bottomY, minHeadY, maxHeadY };
}

const techniqueMarksByNote = new WeakMap<StaveNote, Map<string, DrumTechnique>>();
const graceKeysByNote = new WeakMap<StaveNote, Set<string>>();
const ghostAllByNote = new WeakMap<StaveNote, boolean>();
const stickingMetaByNote = new WeakMap<StaveNote, { event: VexflowNoteEvent; tupletHit?: PatternTupletHit }>();

// Portable vector hand outlines aligned with Drummer 1.8.7 (font-independent for SVG & Canvas export).
const HAND_PATHS: Record<Hand, string> = {
  R: "M0 8V0H3C6 0 6 4 3 4H0M2.5 4L5.5 8",
  L: "M0 0V8H5",
  l: "M1 0H2V7Q2 8 4 8",
  r: "M0 8V3M0 5Q1 2 4 3",
};

interface StickingColumnEntry {
  x: number;
  items: Array<{ y: number; hand: Hand; grace: boolean }>;
  dense: boolean;
}

function collectStickingEntries(
  svg: SVGElement | null,
  notes: StaveNote[],
  barSticking?: BarSticking,
): StickingColumnEntry[] {
  if (!svg || !notes.length) return [];
  const heads = renderedHeadsMap(svg);
  const columns: StickingColumnEntry[] = [];
  for (const note of notes) {
    if (note.isRest()) continue;
    const meta = stickingMetaByNote.get(note);
    if (!meta) continue;
    const { event, tupletHit } = meta;
    const items: Array<{ y: number; hand: Hand; grace: boolean; cx: number }> = [];
    const noteKeys = note.getKeys();
    for (const d of event.drums) {
      const hand = tupletHit
        ? tupletHit.sticking?.[d.drum]
        : barSticking?.[stickingKey(d.drum, event.subdivision)]?.[event.subPosition];
      if (!isValidHand(hand)) continue;
      const spec = DRUM_TO_VEXFLOW[d.drum];
      const key =
        d.technique === "snare-cross-stick"
          ? "c/5/x"
          : d.technique === "hihat-pedal"
            ? "d/4/x"
            : spec?.keys[0];
      if (!key) continue;
      const idx = noteKeys.indexOf(key);
      const head = idx >= 0 ? note.noteHeads[idx] : undefined;
      const headId = head ? "vf-" + head.getAttribute("id") : null;
      const glyph = headId ? heads.get(headId) : undefined;
      let cx: number | undefined;
      let gy: number | undefined;
      if (glyph) {
        const code = (glyph.textContent ?? "").charCodeAt(0);
        const width = HEAD_WIDTH[code] ?? 11.4;
        const gx = Number(glyph.getAttribute("x"));
        const rawY = Number(glyph.getAttribute("y"));
        if (Number.isFinite(gx) && Number.isFinite(rawY)) {
          cx = gx + width / 2;
          gy = rawY;
        }
      } else if (headId) {
        const bell = svg.querySelector(`#${headId} .vf-technique-ride-bell`);
        if (bell) {
          const bx = Number(bell.getAttribute("data-x"));
          const by = Number(bell.getAttribute("data-y"));
          if (Number.isFinite(bx) && Number.isFinite(by)) {
            cx = bx;
            gy = by;
          }
        }
      }
      if (cx === undefined || gy === undefined) continue;
      const grace = Boolean(event.graceDrums?.some((g) => g.drum === d.drum));
      items.push({ y: gy, hand, grace, cx });
    }
    if (!items.length) continue;
    items.sort((a, b) => a.y - b.y);
    const x = items.reduce((sum, entry) => sum + entry.cx, 0) / items.length;
    columns.push({
      x,
      items: items.map(({ y, hand, grace }) => ({ y, hand, grace })),
      dense: Boolean(event.is32nd || tupletHit),
    });
  }
  return columns;
}

function drawStickingEntries(
  svg: SVGElement | null,
  columns: StickingColumnEntry[],
  rowTopY: number,
  ink: string,
  bounds?: VerticalBounds,
): void {
  if (!svg || !columns.length) return;
  let maxBottom = rowTopY;
  for (const col of columns) {
    const scale = col.dense ? 0.92 : 1.05;
    col.items.forEach(({ hand, grace }, stackIdx) => {
      const y = rowTopY + stackIdx * 11 * scale;
      const drawGlyph = (key: Hand, cx: number, s: number, isGracePrefix: boolean) => {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("class", "vf-sticking-mark");
        path.setAttribute("data-hand", key);
        path.setAttribute("data-x", cx.toFixed(2));
        path.setAttribute("data-y", y.toFixed(2));
        if (isGracePrefix) path.setAttribute("data-grace", "true");
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", ink);
        path.setAttribute("stroke-width", "1.45");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        path.setAttribute("pointer-events", "none");
        path.setAttribute(
          "transform",
          `translate(${(cx - 2.6 * s).toFixed(2)}, ${(y + 8 * (scale - s)).toFixed(2)}) scale(${s.toFixed(2)})`,
        );
        path.setAttribute("d", HAND_PATHS[key]);
        svg.appendChild(path);
      };
      drawGlyph(hand, col.x, scale, false);
      if (grace) {
        const prefix: Hand = hand.toUpperCase() === "R" ? "l" : "r";
        drawGlyph(prefix, col.x - 6.0 * scale, 0.72 * scale, true);
      }
      maxBottom = Math.max(maxBottom, y + 8.5 * scale + 3);
    });
  }
  if (bounds) {
    bounds.bottom = Math.max(bounds.bottom, Math.ceil(maxBottom));
  }
}
const ABOVE_STAFF_TECHNIQUES: Partial<
  Record<DrumTechnique, { d: string; filled?: boolean; strokeWidth?: string }>
> = {
  // Drummer-aligned filled vertical apostrophe/comma choke mark (not '+').
  "cymbal-choke": {
    d: "M-1.35 -2.0C-1.35 -3.85 1.35 -3.85 1.35 -2.0L0.3 3.4L-0.3 3.4Z",
    filled: true,
  },
  // Half-open hi-hat: open circle + diagonal slash (ø) matching open hi-hat stroke weight.
  "hihat-half": {
    d: "M-3 0A3 3 0 1 1 3 0A3 3 0 1 1 -3 0M-4 3.5L4 -3.5",
    strokeWidth: "1.2",
  },
};

function drawTechniqueMarks(
  svg: SVGElement | null,
  notes: StaveNote[],
  ink: string,
  bounds?: VerticalBounds,
  aboveTopByNote?: Map<StaveNote, number>,
) {
  if (!svg || !notes.some((note) => techniqueMarksByNote.has(note))) return;
  const heads = renderedHeadsMap(svg);
  const stems = renderedStemsMap(svg);
  for (const note of notes) {
    const map = techniqueMarksByNote.get(note);
    if (!map) continue;
    const box = getNoteVisualBox(note, heads, stems);
    for (const [key, technique] of map) {
      if (technique === "ride-bell") continue;
      const index = note.getKeys().indexOf(key);
      const head = note.noteHeads[index];
      const glyph = head && heads.get("vf-" + head.getAttribute("id"));
      if (!glyph) continue;
      const code = (glyph.textContent ?? "").charCodeAt(0);
      const width = HEAD_WIDTH[code] ?? 11.6;
      const cx = Number(glyph.getAttribute("x")) + width / 2;
      const headY = Number(glyph.getAttribute("y"));
      if (technique === "snare-rimshot") {
        const marker = document.createElementNS("http://www.w3.org/2000/svg", "path");
        marker.setAttribute("class", "vf-technique-snare-rimshot");
        marker.setAttribute("data-x", String(cx));
        marker.setAttribute("data-y", String(headY));
        marker.setAttribute("d", "M-6.8 4.8L6.8 -4.8");
        marker.setAttribute("transform", `translate(${cx} ${headY})`);
        marker.setAttribute("fill", "none");
        marker.setAttribute("stroke", ink);
        marker.setAttribute("stroke-linecap", "round");
        marker.setAttribute("stroke-width", "1.45");
        marker.setAttribute("pointer-events", "none");
        svg.appendChild(marker);
        continue;
      }
      const spec = ABOVE_STAFF_TECHNIQUES[technique];
      if (!spec) continue;
      const anchorTop = Math.min(aboveTopByNote?.get(note) ?? Infinity, box?.topY ?? headY - 6);
      const cy = anchorTop - 7;
      aboveTopByNote?.set(note, cy - 4);
      if (bounds) bounds.top = Math.min(bounds.top, Math.floor(cy - 6));
      const marker = document.createElementNS("http://www.w3.org/2000/svg", "path");
      marker.setAttribute("class", `vf-technique-${technique}`);
      marker.setAttribute("data-x", String(cx));
      marker.setAttribute("data-y", String(cy));
      marker.setAttribute("d", spec.d);
      marker.setAttribute("transform", `translate(${cx} ${cy})`);
      if (spec.filled) {
        marker.setAttribute("fill", ink);
        marker.setAttribute("stroke", "none");
      } else {
        marker.setAttribute("fill", "none");
        marker.setAttribute("stroke", ink);
        marker.setAttribute("stroke-linecap", "round");
        marker.setAttribute("stroke-linejoin", "round");
        marker.setAttribute("stroke-width", spec.strokeWidth ?? "1.4");
      }
      marker.setAttribute("pointer-events", "none");
      svg.appendChild(marker);
    }
  }
}

/** Drummer-aligned Ride Bell: replace the Ride 'x' notehead directly with a filled parallelogram. */
function replaceRideBellNoteHeads(
  svg: SVGElement | null,
  notes: StaveNote[],
  ink: string,
  ghostKeysByNote: Map<StaveNote, Set<string>>,
  ghostStyle: GhostNoteStyle = getActiveGhostNoteStyle(),
) {
  if (!svg || !notes.some((note) => techniqueMarksByNote.has(note))) return;
  const headGroups = new Map(
    Array.from(svg.querySelectorAll(".vf-notehead")).map((group) => [
      group.getAttribute("id"),
      group,
    ]),
  );
  const stems = renderedStemsMap(svg);
  for (const note of notes) {
    const map = techniqueMarksByNote.get(note);
    if (!map) continue;
    const ghostSet = ghostKeysByNote.get(note);
    const stemObj = (note as unknown as {
      getStem?: () => { getAttribute?: (k: string) => string } | null;
      getStemX?: () => number;
    });
    const stemId = stemObj.getStem?.()?.getAttribute?.("id");
    const stemPath = stemId ? stems.get("vf-" + stemId) : null;
    const stemX = stemObj.getStemX?.();

    for (const [key, technique] of map) {
      if (technique !== "ride-bell") continue;
      const index = note.getKeys().indexOf(key);
      const head = note.noteHeads[index];
      const groupId = head ? "vf-" + head.getAttribute("id") : null;
      const group = groupId ? headGroups.get(groupId) : undefined;
      const glyph = group?.querySelector("text") ?? null;
      if (!glyph) continue;
      const code = (glyph.textContent ?? "").charCodeAt(0);
      const width = HEAD_WIDTH[code] ?? 11.6;
      const gx = Number(glyph.getAttribute("x"));
      const gy = Number(glyph.getAttribute("y"));
      if (!Number.isFinite(gx) || !Number.isFinite(gy)) continue;
      const cx = gx + width / 2;
      const cy = gy;
      const isGhost = Boolean(ghostSet?.has(key));
      const scale = isGhost ? GHOST_HEAD_SCALE : 1;
      const pivotX =
        isGhost &&
        stemX !== undefined &&
        Number.isFinite(stemX) &&
        stemX >= cx - 7 &&
        stemX <= cx + 7
          ? stemX
          : cx;
      const raw: Array<[number, number]> = [
        [cx - 3.6, cy - 4.0],
        [cx + 6.0, cy - 4.0],
        [cx + 3.6, cy + 4.0],
        [cx - 6.0, cy + 4.0],
      ];
      const pts = raw
        .map(([px, py]) => {
          const sx = pivotX + (px - pivotX) * scale;
          const sy = cy + (py - cy) * scale;
          return `${Math.round(sx * 100) / 100},${Math.round(sy * 100) / 100}`;
        })
        .join(" ");
      const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
      poly.setAttribute("class", "vf-technique-ride-bell");
      poly.setAttribute("data-x", cx.toFixed(2));
      poly.setAttribute("data-y", cy.toFixed(2));
      poly.setAttribute("points", pts);
      poly.setAttribute("fill", isGhost ? ghostInkColor(ghostStyle, ink) : ink);
      poly.setAttribute("stroke", "none");
      poly.setAttribute("pointer-events", "none");
      if (group) {
        group.removeChild(glyph);
        group.appendChild(poly);
      } else {
        svg.appendChild(poly);
      }

      // Join upward stem cleanly into the parallelogram upper-right ink.
      const stemMatch = stemPath?.getAttribute("d")?.match(STEM_PATH);
      if (stemPath && stemMatch) {
        const y1 = Number(stemMatch[2]);
        const y2 = Number(stemMatch[4]);
        if (
          Number.isFinite(y1) &&
          Number.isFinite(y2) &&
          y2 < y1 &&
          Math.abs(y1 - (cy - 4.2 * scale)) < 1.5
        ) {
          const joinedY = Number((cy - 2.6 * scale).toFixed(3));
          stemPath.setAttribute("d", `M${stemMatch[1]} ${joinedY}L${stemMatch[3]} ${stemMatch[4]}`);
        }
      }
    }
  }
}

function drawOpenHiHats(
  svg: SVGElement | null,
  notes: Set<StaveNote>,
  ink: string,
  bounds?: VerticalBounds,
  aboveTopByNote?: Map<StaveNote, number>,
) {
  if (!svg || !notes.size) return;
  const heads = renderedHeadsMap(svg);
  const stems = renderedStemsMap(svg);
  for (const note of notes) {
    const index = note.getKeys().indexOf(DRUM_TO_VEXFLOW["Hi-Hat Open"].keys[0]);
    const head = note.noteHeads[index];
    const glyph = head && heads.get("vf-" + head.getAttribute("id"));
    if (!glyph) continue;
    const headY = note.getYs()[index];
    const stem = getNoteStemSpan(note, stems);
    const stemTop = stem ? stem.topY - (note.hasBeam() ? 1 : 0) : headY - 1;
    const top = Math.min(aboveTopByNote?.get(note) ?? Infinity, stemTop);
    const y = Math.max(Math.min(5, top - OPEN_HIHAT_RADIUS - 2), top - OPEN_HIHAT_RADIUS - OPEN_HIHAT_STEM_GAP);
    aboveTopByNote?.set(note, y - OPEN_HIHAT_RADIUS);
    if (bounds) bounds.top = Math.min(bounds.top, Math.floor(y - OPEN_HIHAT_RADIUS - 2));
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    marker.setAttribute("class", "vf-open-hihat-marker");
    marker.setAttribute("cx", String(Number(glyph.getAttribute("x")) + (HEAD_WIDTH[HEAD_X_CODE] ?? 11.6) / 2));
    marker.setAttribute("cy", String(y));
    marker.setAttribute("r", String(OPEN_HIHAT_RADIUS));
    marker.setAttribute("fill", "none");
    marker.setAttribute("stroke", ink);
    marker.setAttribute("stroke-width", "1.2");
    marker.setAttribute("pointer-events", "none");
    svg.appendChild(marker);
  }
}

function drawGhostParentheses(
  svg: SVGElement | null,
  notes: StaveNote[],
  ghostKeysByNote: Map<StaveNote, Set<string>>,
  ink: string,
  left: number,
  ghostStyle: GhostNoteStyle = getActiveGhostNoteStyle(),
) {
  if (!svg || !ghostKeysByNote.size) return;
  const heads = renderedHeadsMap(svg);
  const stroke = ghostInkColor(ghostStyle, ink);
  const drawParens = ghostStyle !== "small";
  for (const note of notes) {
    const ghostSet = ghostKeysByNote.get(note);
    if (!ghostSet?.size) continue;
    const stemX = (note as unknown as { getStemX?: () => number }).getStemX?.();
    note.getKeys().forEach((key, idx) => {
      if (!ghostSet.has(key)) return;
      const head = note.noteHeads[idx];
      const glyph = head && heads.get("vf-" + head.getAttribute("id"));
      if (!glyph) return;
      glyph.setAttribute("fill", stroke);
      glyph.setAttribute("stroke", stroke);
      glyph.removeAttribute("fill-opacity");
      const code = (glyph.textContent ?? "").charCodeAt(0);
      const width = HEAD_WIDTH[code] ?? 11.4;
      const gx = Number(glyph.getAttribute("x"));
      const gy = Number(glyph.getAttribute("y"));
      if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
      const pivot =
        Number.isFinite(stemX) && stemX! >= gx - 1 && stemX! <= gx + width + 1
          ? stemX!
          : gx + width / 2;
      if (!glyph.getAttribute("transform")) {
        glyph.setAttribute(
          "transform",
          `translate(${pivot}, ${gy}) scale(${GHOST_HEAD_SCALE}) translate(${-pivot}, ${-gy})`,
        );
      }
      if (!drawParens) return;
      const scaledLeft = pivot + (gx - pivot) * GHOST_HEAD_SCALE;
      const scaledRight = pivot + (gx + width - pivot) * GHOST_HEAD_SCALE;
      const lx = Math.max(left + 0.8, scaledLeft - 1.7);
      const rx = scaledRight + 1.7;

      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      group.setAttribute("class", "vf-ghost-parens");
      group.setAttribute("data-left-x", lx.toFixed(2));
      group.setAttribute("data-right-x", rx.toFixed(2));
      group.setAttribute("data-y", gy.toFixed(2));
      group.setAttribute("pointer-events", "none");

      const leftArc = document.createElementNS("http://www.w3.org/2000/svg", "path");
      leftArc.setAttribute("d", `M${(lx + 1.5).toFixed(2)} ${(gy - 4.7).toFixed(2)}Q${(lx - 1.3).toFixed(2)} ${gy.toFixed(2)} ${(lx + 1.5).toFixed(2)} ${(gy + 4.7).toFixed(2)}`);
      leftArc.setAttribute("fill", "none");
      leftArc.setAttribute("stroke", stroke);
      leftArc.setAttribute("stroke-width", "1.15");
      leftArc.setAttribute("stroke-linecap", "round");

      const rightArc = document.createElementNS("http://www.w3.org/2000/svg", "path");
      rightArc.setAttribute("d", `M${(rx - 1.5).toFixed(2)} ${(gy - 4.7).toFixed(2)}Q${(rx + 1.3).toFixed(2)} ${gy.toFixed(2)} ${(rx - 1.5).toFixed(2)} ${(gy + 4.7).toFixed(2)}`);
      rightArc.setAttribute("fill", "none");
      rightArc.setAttribute("stroke", stroke);
      rightArc.setAttribute("stroke-width", "1.15");
      rightArc.setAttribute("stroke-linecap", "round");

      group.appendChild(leftArc);
      group.appendChild(rightArc);
      svg.appendChild(group);
    });
  }
}

function drawAccents(
  svg: SVGElement | null,
  accentNotes: Map<StaveNote, AccentMeta>,
  ink: string,
  bounds?: VerticalBounds,
  aboveTopByNote?: Map<StaveNote, number>,
  belowBottomByNote?: Map<StaveNote, number>,
  ghostStyle: GhostNoteStyle = getActiveGhostNoteStyle(),
) {
  if (!svg || !accentNotes.size) return;
  const heads = renderedHeadsMap(svg);
  const stems = renderedStemsMap(svg);
  const placed: Array<{ note: StaveNote; meta: AccentMeta; cx: number; cy: number }> = [];

  for (const [note, meta] of accentNotes) {
    const box = getNoteVisualBox(note, heads, stems);
    if (!box) continue;
    let cy: number;
    if (meta.isLower) {
      const anchorBottom = Math.max(belowBottomByNote?.get(note) ?? -Infinity, box.bottomY);
      cy = anchorBottom + 6.5;
      belowBottomByNote?.set(note, cy + 3);
      if (bounds) {
        bounds.bottom = Math.max(bounds.bottom, Math.ceil(cy + 5));
        bounds.lowerBottom = Math.max(bounds.lowerBottom ?? 0, cy + 4);
      }
    } else {
      const anchorTop = Math.min(aboveTopByNote?.get(note) ?? Infinity, box.topY);
      cy = anchorTop - 6.5;
      aboveTopByNote?.set(note, cy - 3);
      if (bounds) bounds.top = Math.min(bounds.top, Math.floor(cy - 5));
    }
    placed.push({ note, meta, cx: box.centerX, cy });
  }

  // Slightly narrow chevron width when consecutive 32nd-note accents sit < 12px apart.
  for (const voiceLower of [false, true]) {
    const items = placed
      .filter((p) => p.meta.isLower === voiceLower)
      .sort((a, b) => a.cx - b.cx);
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const prevGap = i > 0 ? item.cx - items[i - 1].cx : Infinity;
      const nextGap = i + 1 < items.length ? items[i + 1].cx - item.cx : Infinity;
      const compact = Math.min(prevGap, nextGap) < 12;
      const hw = compact ? 3.4 : 4.5;
      const hh = compact ? 2.2 : 2.6;
      const stroke = item.meta.allGhost ? ghostInkColor(ghostStyle, ink) : ink;
      const marker = document.createElementNS("http://www.w3.org/2000/svg", "path");
      marker.setAttribute("class", "vf-accent-marker");
      marker.setAttribute("data-x", item.cx.toFixed(2));
      marker.setAttribute("data-y", item.cy.toFixed(2));
      marker.setAttribute("data-voice", voiceLower ? "lower" : "upper");
      marker.setAttribute(
        "d",
        `M${(item.cx - hw).toFixed(2)} ${(item.cy - hh).toFixed(2)}L${(item.cx + hw).toFixed(2)} ${item.cy.toFixed(2)}L${(item.cx - hw).toFixed(2)} ${(item.cy + hh).toFixed(2)}`,
      );
      marker.setAttribute("fill", "none");
      marker.setAttribute("stroke", stroke);
      marker.setAttribute("stroke-width", "1.45");
      marker.setAttribute("stroke-linecap", "round");
      marker.setAttribute("stroke-linejoin", "round");
      marker.setAttribute("pointer-events", "none");
      svg.appendChild(marker);
    }
  }
}

function drawGraceNotes(
  svg: SVGElement | null,
  notes: StaveNote[],
  ink: string,
  left: number,
  bounds?: VerticalBounds,
) {
  if (!svg || !notes.some((note) => graceKeysByNote.has(note))) return;
  const heads = renderedHeadsMap(svg);
  for (const note of notes) {
    const keys = graceKeysByNote.get(note);
    if (!keys) continue;
    for (const [index, key] of note.getKeys().entries()) {
      if (!keys.has(key)) continue;
      const head = heads.get("vf-" + note.noteHeads[index].getAttribute("id"));
      if (!head) continue;
      const headX = Number(head.getAttribute("x"));
      const headY = Number(head.getAttribute("y"));
      if (!Number.isFinite(headX) || !Number.isFinite(headY)) continue;

      // Pure SVG vector acciaccatura (tilted small notehead + stem + flag + stem slash, no slur)
      // rendered strictly in `ink` on the exact parent drum pitch line (never U+266A emoji fallback).
      const gx = Math.max(left + 3.1, headX - 8.2);
      const sx = gx + 2.5;
      const stemBottom = headY - 0.5;
      const stemTop = headY - 13.5;
      if (bounds) bounds.top = Math.min(bounds.top, Math.floor(stemTop - 2));

      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      group.setAttribute("class", "vf-grace-marker");
      group.setAttribute("data-x", gx.toFixed(2));
      group.setAttribute("data-y", headY.toFixed(2));
      group.setAttribute("pointer-events", "none");

      const ellipse = document.createElementNS("http://www.w3.org/2000/svg", "ellipse");
      ellipse.setAttribute("class", "vf-grace-head");
      ellipse.setAttribute("cx", gx.toFixed(2));
      ellipse.setAttribute("cy", headY.toFixed(2));
      ellipse.setAttribute("rx", "2.8");
      ellipse.setAttribute("ry", "2.0");
      ellipse.setAttribute("transform", `rotate(-22 ${gx.toFixed(2)} ${headY.toFixed(2)})`);
      ellipse.setAttribute("fill", ink);
      ellipse.setAttribute("stroke", "none");

      const stem = document.createElementNS("http://www.w3.org/2000/svg", "path");
      stem.setAttribute("class", "vf-grace-stem");
      stem.setAttribute("d", `M${sx.toFixed(2)} ${stemBottom.toFixed(2)}L${sx.toFixed(2)} ${stemTop.toFixed(2)}`);
      stem.setAttribute("fill", "none");
      stem.setAttribute("stroke", ink);
      stem.setAttribute("stroke-width", "1.05");
      stem.setAttribute("stroke-linecap", "round");

      const flag = document.createElementNS("http://www.w3.org/2000/svg", "path");
      flag.setAttribute("class", "vf-grace-flag");
      flag.setAttribute(
        "d",
        `M${sx.toFixed(2)} ${stemTop.toFixed(2)}C${(sx + 3.1).toFixed(2)} ${(stemTop + 1.8).toFixed(2)} ${(sx + 4.2).toFixed(2)} ${(stemTop + 5.0).toFixed(2)} ${(sx + 2.8).toFixed(2)} ${(stemTop + 8.0).toFixed(2)}`,
      );
      flag.setAttribute("fill", "none");
      flag.setAttribute("stroke", ink);
      flag.setAttribute("stroke-width", "1.2");
      flag.setAttribute("stroke-linecap", "round");

      const slash = document.createElementNS("http://www.w3.org/2000/svg", "path");
      slash.setAttribute("class", "vf-grace-slash");
      slash.setAttribute(
        "d",
        `M${(sx - 2.4).toFixed(2)} ${(stemTop + 6.0).toFixed(2)}L${(sx + 4.3).toFixed(2)} ${(stemTop + 1.6).toFixed(2)}`,
      );
      slash.setAttribute("fill", "none");
      slash.setAttribute("stroke", ink);
      slash.setAttribute("stroke-width", "1.15");
      slash.setAttribute("stroke-linecap", "round");

      group.appendChild(ellipse);
      group.appendChild(stem);
      group.appendChild(flag);
      group.appendChild(slash);
      svg.appendChild(group);
    }
  }
}

/** Adjust the head-facing stem endpoint so cymbal X heads and ghost noteheads connect cleanly without gaps. */
function joinDrumStems(
  svg: SVGElement | null,
  notes: StaveNote[],
  ghostKeysByNote: Map<StaveNote, Set<string>>,
  ink = "#1f1e1b",
  ghostStyle: GhostNoteStyle = getActiveGhostNoteStyle(),
): void {
  if (!svg) return;
  const heads = renderedHeadsMap(svg);
  const stems = new Map(
    Array.from(svg.querySelectorAll(".vf-stem")).map((group) => [
      group.getAttribute("id"),
      group.querySelector("path"),
    ]),
  );
  for (const staveNote of notes) {
    if (staveNote.isRest() || !staveNote.hasStem()) continue;
    const stemGroupId = (staveNote as unknown as { getStem?: () => { getAttribute?: (k: string) => string } | null }).getStem?.()?.getAttribute?.("id");
    const stemPath = stemGroupId ? stems.get("vf-" + stemGroupId) : null;
    const line = stemPath?.getAttribute("d")?.match(STEM_PATH);
    if (!stemPath || !line) continue;

    const x = Number(line[1]);
    const up = staveNote.getStemDirection() === Stem.UP;
    const noteAny = staveNote as unknown as {
      noteHeads?: Array<{ getAttribute?: (k: string) => string }>;
      getKeys?: () => string[];
      getStemX?: () => number;
    };
    const noteKeys = noteAny.getKeys?.() ?? [];
    const ghostSet = ghostKeysByNote.get(staveNote);
    let candidate: { y: number; offset: number } | undefined;

    (noteAny.noteHeads ?? []).forEach((head, idx) => {
      const glyph = heads.get("vf-" + head.getAttribute?.("id"));
      if (!glyph) return;
      const code = (glyph.textContent ?? "").charCodeAt(0);
      const width = HEAD_WIDTH[code];
      if (!width) return;
      const glyphX = Number(glyph.getAttribute("x"));
      const y = Number(glyph.getAttribute("y"));
      const delta = x - glyphX;
      if (delta < -Stem.WIDTH / 2 || delta > width + Stem.WIDTH / 2) return;

      const isGhostHead = Boolean(ghostSet && noteKeys[idx] && ghostSet.has(noteKeys[idx]));
      if (isGhostHead) {
        const gColor = ghostInkColor(ghostStyle, ink);
        glyph.setAttribute("fill", gColor);
        glyph.setAttribute("stroke", gColor);
        glyph.removeAttribute("fill-opacity");
        if (!glyph.getAttribute("transform")) {
          const stemX = noteAny.getStemX?.();
          const pivot =
            Number.isFinite(stemX) && stemX! >= glyphX - 1 && stemX! <= glyphX + width + 1
              ? stemX!
              : glyphX + width / 2;
          glyph.setAttribute(
            "transform",
            `translate(${pivot}, ${y}) scale(${GHOST_HEAD_SCALE}) translate(${-pivot}, ${-y})`,
          );
        }
      }

      if (candidate && (up ? y <= candidate.y : y >= candidate.y)) return;
      const offset =
        code === HEAD_X_CODE
          ? up
            ? -4.2
            : 4.2
          : delta > width / 2
            ? -1.5
            : 1.5;
      const scale = glyph.getAttribute("transform") ? GHOST_HEAD_SCALE : 1;
      candidate = { y, offset: offset * scale };
    });

    if (candidate) {
      const join = Number((candidate.y + candidate.offset).toFixed(3));
      stemPath.setAttribute("d", `M${line[1]} ${join}L${line[3]} ${line[4]}`);
    }
  }
}

export function cursorFractionForBarMetrics(
  metrics: BarNotationMetrics,
  cellIndex: number,
  cellsPerBar: number,
): number {
  const cpb = Math.max(1, cellsPerBar || metrics.cellsPerBar || 16);
  const clampedCell = Math.max(0, Math.min(cpb - 0.001, cellIndex));
  if (metrics.spacingMode !== "natural") {
    return (clampedCell + 0.5) / cpb;
  }
  const targetCell = clampedCell + 0.5;
  const pts: BarNotationAnchor[] = [
    { cell: 0, x: metrics.noteStartX },
    ...metrics.anchors,
    { cell: cpb, x: metrics.noteEndX },
  ].sort((a, b) => a.cell - b.cell || a.x - b.x);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (targetCell >= a.cell && targetCell <= b.cell) {
      const span = b.cell - a.cell;
      const t = span > 1e-6 ? (targetCell - a.cell) / span : 0.5;
      const x = a.x + t * (b.x - a.x);
      return Math.max(0, Math.min(1, x / Math.max(1, metrics.width)));
    }
  }
  return Math.max(0, Math.min(1, metrics.noteStartX / Math.max(1, metrics.width)));
}

function durationString(base: number, dots: number, isRest = false): string {
  return `${base}${"d".repeat(dots)}${isRest ? "r" : ""}`;
}

function createVoiceNote(
  item: TimelineItem,
  isLower: boolean,
  inkColor: string,
  ghostKeysByNote: Map<StaveNote, Set<string>>,
  openHiHats: Set<StaveNote>,
  accentNotes: Map<StaveNote, AccentMeta>,
  tupletHit?: PatternTupletHit,
  ghostStyle: GhostNoteStyle = getActiveGhostNoteStyle(),
): StaveNote {
  if (item.type === "rest" || !item.event) {
    const rest = new StaveNote({
      keys: [isLower ? "d/4" : "b/4"],
      duration: durationString(item.duration.base, item.duration.dots, true),
      clef: "percussion",
      stemDirection: isLower ? Stem.DOWN : Stem.UP,
    });
    rest.setStyle({ fillStyle: inkColor, strokeStyle: inkColor });
    return rest;
  }

  const ev: VexflowNoteEvent = item.event;
  const keys: string[] = [];
  const ghostKeys = new Set<string>();
  const graceKeys = new Set<string>();
  const techniqueMarks = new Map<string, DrumTechnique>();
  let hasOpenHH = false;

  for (const d of ev.drums) {
    const spec = DRUM_TO_VEXFLOW[d.drum];
    if (!spec) continue;
    if (d.drum === "Hi-Hat Open" && d.technique !== "hihat-half") hasOpenHH = true;
    const pitches = d.technique === "snare-cross-stick" ? ["c/5/x"]
      : d.technique === "hihat-pedal" ? ["d/4/x"] : spec.keys;
    for (const k of pitches) {
      if (ev.graceDrums?.some((grace) => grace.drum === d.drum)) graceKeys.add(k);
      if (d.technique && d.technique !== "snare-cross-stick" && d.technique !== "hihat-pedal") techniqueMarks.set(k, d.technique);
      if (!keys.includes(k)) {
        keys.push(k);
        if (d.kind === "ghost") ghostKeys.add(k);
      }
    }
  }
  if (!keys.length) keys.push(isLower ? "f/4" : "c/5");
  // VexFlow StaveNote expects chord keys sorted ascending (bottom-to-top) for stem/modifier stability.
  keys.sort((a, b) => pitchRank(a) - pitchRank(b));

  const note = new StaveNote({
    keys,
    duration: durationString(item.duration.base, item.duration.dots, false),
    clef: "percussion",
    stemDirection: isLower ? Stem.DOWN : Stem.UP,
  });
  const allGhost = ev.drums.every((d) => d.kind === "ghost");
  stickingMetaByNote.set(note, { event: ev, tupletHit });
  if (techniqueMarks.size) techniqueMarksByNote.set(note, techniqueMarks);
  if (graceKeys.size) graceKeysByNote.set(note, graceKeys);
  if (ghostKeys.size) {
    ghostKeysByNote.set(note, ghostKeys);
    ghostAllByNote.set(note, allGhost);
  }

  for (let d = 0; d < item.duration.dots; d++) {
    Dot.buildAndAttach([note], { all: true });
  }

  const noteColor = allGhost ? ghostInkColor(ghostStyle, inkColor) : inkColor;
  note.setStyle({ fillStyle: noteColor, strokeStyle: noteColor });

  if (ev.kind === "accent" || ev.drums.some((d) => d.kind === "accent")) {
    accentNotes.set(note, { isLower, allGhost });
  }
  if (hasOpenHH) openHiHats.add(note);
  if (ev.kind === "roll") {
    const trem = new Tremolo(3);
    const stockDraw = trem.draw.bind(trem);
    trem.draw = () => {
      const stockAbsX = note.getAbsoluteX.bind(note);
      const shift = typeof note.getXShift === "function" ? note.getXShift() : 0;
      note.getAbsoluteX = () => stockAbsX() + shift;
      try {
        stockDraw();
      } finally {
        note.getAbsoluteX = stockAbsX;
      }
    };
    note.addModifier(trem, 0);
  }
  return note;
}

function buildSpacerNotes(units32: number): GhostNote[] {
  if (units32 <= 0) return [];
  return splitGapIntoDurationTokens(units32).map(
    (tok) => new GhostNote({ duration: durationString(tok.base, tok.dots, false) }),
  );
}

export function renderBarNotation(
  container: HTMLElement,
  barGrid: CellState[][],
  drums: string[],
  opts: RenderBarOptions = {},
): BarNotationMetrics {
  container.innerHTML = "";
  const cpb = opts.timeSignature ? sixteenthSteps(opts.timeSignature) : (barGrid[0]?.length || 16);
  const width = Math.max(240, opts.width ?? cpb * 28 + 64);
  const height = opts.height ?? 130;
  const { ctx, svg } = createNotationSurface(container, width, height);
  const spacingMode = opts.spacingMode === "natural" ? "natural" : "grid";
  const isGridMode = spacingMode === "grid";
  // Full-bleed grid-mode staff lines with no left/right barlines (clipped cleanly by the card edge),
  // keeping every 16th note and cursor locked vertically to the grid cells below.
  const gridBleed = isGridMode ? 120 : 0;
  const inset = isGridMode ? -gridBleed : 8;
  const extraTop = Math.max(0, (height - 130) / 2);
  const stave = new Stave(inset, 10 + extraTop, width - 2 * inset);
  if (svg && isGridMode) {
    svg.style.overflow = "visible";
  }
  stave.setBegBarType(isGridMode ? Barline.type.NONE : Barline.type.SINGLE);
  stave.setEndBarType(isGridMode ? Barline.type.NONE : (opts.isLastBar ? Barline.type.END : Barline.type.SINGLE));
  if (spacingMode === "natural" && opts.showClef !== false) stave.addClef("percussion");
  if (spacingMode === "natural" && opts.showTimeSignature) {
    stave.addTimeSignature(`${opts.timeSignature?.[0] ?? Math.max(1, Math.round(cpb / 4))}/${opts.timeSignature?.[1] ?? 4}`);
  }
  const bounds: VerticalBounds = { top: 0, bottom: height };
  const barNotes: StaveNote[] = [];
  const metrics = drawBarNotation(ctx, svg, stave, barGrid, drums, { ...opts, width, height }, bounds, undefined, barNotes);
  if (svg && (!opts.inkColor || opts.inkColor === "#1f1e1b")) {
    styleScoreStave(svg);
  }
  drawHairpins(svg, stave, metrics, opts.dynamics, opts.inkColor, bounds);
  if (svg) {
    const stickingCols = collectStickingEntries(svg, barNotes, opts.sticking);
    if (stickingCols.length) {
      const rowTopY = Math.max(stave.getYForLine(4) + 18, (bounds.lowerBottom ?? 0) + 8, (bounds.hairpinBottom ?? 0) + 6);
      drawStickingEntries(svg, stickingCols, rowTopY, opts.inkColor ?? "#1f1e1b", bounds);
    }
  }
  fitNotationHeight(svg, width, height, bounds, spacingMode !== "natural", spacingMode === "natural");
  return metrics;
}

function fitNotationHeight(
  svg: SVGSVGElement | null,
  width: number,
  height: number,
  bounds: VerticalBounds,
  lockInlineAspectRatio = true,
  preserveAspect = false,
) {
  if (!svg || (bounds.top === 0 && bounds.bottom === height)) return;
  svg.setAttribute("viewBox", `0 ${bounds.top} ${width} ${bounds.bottom - bounds.top}`);
  // Keep horizontal note/measure alignment exact in grid mode; avoid squashing in natural mode.
  svg.setAttribute("preserveAspectRatio", preserveAspect ? "xMidYMid meet" : "none");
  if (lockInlineAspectRatio) {
    svg.style.aspectRatio = `${width} / ${height}`;
  }
}

function fitScoreSystemHeight(svg: SVGSVGElement | null, width: number, height: number, bounds: VerticalBounds) {
  if (!svg) return;
  svg.setAttribute("preserveAspectRatio", "xMinYMid meet");
  if (bounds.top === 0 && bounds.bottom === height) return;
  const totalHeight = bounds.bottom - bounds.top;
  svg.setAttribute("viewBox", `0 ${bounds.top} ${width} ${totalHeight}`);
  svg.setAttribute("height", String(totalHeight));
  svg.style.aspectRatio = `${width} / ${totalHeight}`;
}

function createNotationSurface(container: HTMLElement, width: number, height: number) {
  const renderer = new Renderer(container as HTMLDivElement, Renderer.Backends.SVG);
  renderer.resize(width, height);
  const svg = container.querySelector("svg") as SVGSVGElement | null;
  if (svg) {
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("preserveAspectRatio", "xMinYMid meet");
    svg.style.width = "100%";
    svg.style.height = "auto";
    svg.style.display = "block";
  }
  return { ctx: renderer.getContext(), svg };
}

function minPathY(d: string | null | undefined): number {
  if (!d) return Infinity;
  const nums = d.match(/-?[\d.]+/g);
  if (!nums || nums.length < 2) return Infinity;
  let min = Infinity;
  for (let i = 1; i < nums.length; i += 2) {
    const y = Number(nums[i]);
    if (Number.isFinite(y) && y < min) min = y;
  }
  return min;
}

/** Find the highest (smallest Y) rendered upper-staff notation element in a measure group. */
function measureUpperVisualTop(group: SVGElement, staffTopY: number): number {
  let top = staffTopY;
  const lowerCutoff = staffTopY + 25;

  group.querySelectorAll(".vf-notehead > text").forEach((el) => {
    const y = Number(el.getAttribute("y"));
    if (Number.isFinite(y)) top = Math.min(top, y - 6);
  });
  group.querySelectorAll(".vf-stem path").forEach((el) => {
    const span = parseStemSpan(el as SVGPathElement);
    if (span) top = Math.min(top, span.topY);
  });
  group.querySelectorAll(".vf-beam path").forEach((el) => {
    const y = minPathY(el.getAttribute("d"));
    if (Number.isFinite(y) && y < lowerCutoff) top = Math.min(top, y - 3);
  });
  group.querySelectorAll(".vf-open-hihat-marker").forEach((el) => {
    const cy = Number(el.getAttribute("cy"));
    const r = Number(el.getAttribute("r")) || OPEN_HIHAT_RADIUS;
    if (Number.isFinite(cy)) top = Math.min(top, cy - r - 1);
  });
  group.querySelectorAll(".vf-accent-marker").forEach((el) => {
    if (el.getAttribute("data-voice") === "lower") return;
    const y = Number(el.getAttribute("data-y"));
    if (Number.isFinite(y)) top = Math.min(top, y - 4);
  });
  group.querySelectorAll(".vf-grace-marker").forEach((el) => {
    const y = Number(el.getAttribute("data-y"));
    if (Number.isFinite(y)) top = Math.min(top, y - 6);
  });
  group.querySelectorAll('[class*="vf-technique-"]').forEach((el) => {
    const y = Number(el.getAttribute("data-y"));
    if (Number.isFinite(y) && y < lowerCutoff) top = Math.min(top, y - 5);
  });
  group.querySelectorAll(".vf-tuplet text").forEach((el) => {
    const y = Number(el.getAttribute("y"));
    if (Number.isFinite(y) && y < lowerCutoff) top = Math.min(top, y - 10);
  });
  group.querySelectorAll(".vf-tuplet path").forEach((el) => {
    const y = minPathY(el.getAttribute("d"));
    if (Number.isFinite(y) && y < lowerCutoff) top = Math.min(top, y - 2);
  });

  return top;
}

export function renderScoreSystem(
  container: HTMLElement, measures: ScoreMeasure[], drums: string[],
  options: { width: number; height: number; spacingMode: "grid" | "natural"; omitInitialBarNumber?: boolean; ghostNoteStyle?: GhostNoteStyle },
): BarNotationMetrics[] {
  container.replaceChildren();
  const { ctx, svg } = createNotationSurface(container, options.width, options.height);
  const bounds: VerticalBounds = { top: 0, bottom: options.height };
  let x = SCORE_SYSTEM_INSET;
  let maxStaffBottom = 0;
  let systemUpperTop = Infinity;
  const bpmLabels: Array<{ group: SVGGElement; x: number; bpm?: number; mark?: string }> = [];
  const barStickingRows: Array<{ group: SVGGElement; columns: StickingColumnEntry[] }> = [];
  const metrics = measures.map((bar, index) => {
    const group: SVGGElement = ctx.openGroup("score-measure");
    group.setAttribute("data-measure", String(bar.startBar + 1));
    const stave = new Stave(index === 0 ? 0 : x, SCORE_STAFF_Y, bar.width + (index === 0 ? SCORE_SYSTEM_INSET : 0));
    stave.setBegBarType(index === 0 ? Barline.type.SINGLE : Barline.type.NONE);
    stave.setEndBarType(bar.isLastBar ? Barline.type.END : Barline.type.SINGLE);
    if (index === 0) stave.addClef("percussion");
    if (bar.showTimeSignature) stave.addTimeSignature(`${bar.meter[0]}/${bar.meter[1]}`);
    const barNotes: StaveNote[] = [];
    const metrics = drawBarNotation(ctx, group, stave, bar.grid, drums, {
      timeSignature: bar.meter, tuplets: bar.tuplets, cellTechniques: bar.cellTechniques, sticking: bar.sticking,
      width: bar.width, height: options.height,
      spacingMode: options.spacingMode,
      ghostNoteStyle: options.ghostNoteStyle,
    }, bounds, { startX: x, measureCount: bar.endBar - bar.startBar + 1 }, barNotes);
    drawHairpins(group, stave, metrics, bar.dynamics, undefined, bounds);
    maxStaffBottom = Math.max(maxStaffBottom, stave.getYForLine(4));
    const columns = collectStickingEntries(group, barNotes, bar.sticking);
    if (columns.length) barStickingRows.push({ group, columns });
    styleScoreStave(group);
    const multi = bar.endBar > bar.startBar;
    const label = multi ? `${bar.startBar + 1}–${bar.endBar + 1}` : String(bar.startBar + 1);
    const labelX = index === 0 ? 4 : x + 4;
    const staffTopY = stave.getYForLine(0);
    const labelY = staffTopY - 7;
    if (multi || (index === 0 && !(options.omitInitialBarNumber && bar.startBar === 0))) {
      const number = addScoreLabel(group, label, labelX, labelY, multi ? "vf-covered-bars-label" : "vf-bar-number");
      number.setAttribute("font-family", 'Academico, Georgia, "Times New Roman", serif');
      number.setAttribute("font-weight", "400");
      number.setAttribute("stroke", "none");
      number.setAttribute("fill", multi ? "#5c5952" : "#4a4842");
    }
    systemUpperTop = Math.min(systemUpperTop, measureUpperVisualTop(group, staffTopY));
    if (bar.sectionMark) bpmLabels.push({ group, x: index === 0 ? SCORE_SYSTEM_INSET - 30 : x + 4, mark: bar.sectionMark });
    if (bar.bpmChange) {
      const markWidth = bar.sectionMark ? sectionMarkWidth(bar.sectionMark) + 8 : 0;
      const bpmX = Math.max(index === 0 ? SCORE_SYSTEM_INSET : (multi ? x + 40 : x + 8),
        bar.sectionMark ? (index === 0 ? SCORE_SYSTEM_INSET - 30 : x + 4) + markWidth : 0);
      bpmLabels.push({ group, x: bpmX, bpm: bar.bpmChange });
    }
    ctx.closeGroup();
    x += bar.width;
    return metrics;
  });
  if (barStickingRows.length) {
    const rowTopY = Math.max(maxStaffBottom + 18, (bounds.lowerBottom ?? 0) + 8, (bounds.hairpinBottom ?? 0) + 6);
    for (const { group, columns } of barStickingRows) {
      drawStickingEntries(group, columns, rowTopY, "#1f1e1b", bounds);
    }
  }
  if (bpmLabels.length) {
    const safeTop = Number.isFinite(systemUpperTop) ? systemUpperTop - 8 : SCORE_BPM_LABEL_Y;
    const bpmY = Math.min(SCORE_BPM_LABEL_Y, safeTop, bounds.top < 0 ? bounds.top - 4 : SCORE_BPM_LABEL_Y);
    for (const entry of bpmLabels) {
      if (entry.mark) {
        drawSectionMark(entry.group, entry.mark, entry.x, bpmY);
        continue;
      }
      const bpmLabel = addScoreLabel(entry.group, `♩ = ${entry.bpm}`, entry.x, bpmY, "vf-bpm-change");
      bpmLabel.setAttribute("data-y", bpmY.toFixed(2));
    }
    bounds.top = Math.min(bounds.top, Math.floor(bpmY - SCORE_BPM_LABEL_Y));
  }
  fitScoreSystemHeight(svg, options.width, options.height, bounds);
  return metrics;
}

function drawHairpins(svg: SVGElement | null, stave: Stave, metrics: BarNotationMetrics,
                      dynamics: NotationDynamic[] | undefined, ink = "#1f1e1b", bounds: VerticalBounds) {
  if (!svg || !dynamics?.length) return;
  const anchors = [{ cell: 0, x: metrics.noteStartX }, ...metrics.anchors,
    { cell: metrics.cellsPerBar, x: metrics.noteEndX }];
  const xAt = (cell: number) => {
    if (metrics.spacingMode === "natural") {
      const index = anchors.findIndex((anchor) => anchor.cell > cell);
      if (index > 0) {
        const left = anchors[index - 1];
        const right = anchors[index];
        return left.x + (right.x - left.x) * (cell - left.cell) / (right.cell - left.cell);
      }
    }
    return metrics.noteStartX + cell / metrics.cellsPerBar * (metrics.noteEndX - metrics.noteStartX);
  };
  const baseline = Math.max(stave.getYForLine(4) + 26, (bounds.lowerBottom ?? 0) + 10);
  const laneEnds: number[] = [];
  for (const entry of [...dynamics].sort((a, b) => a.start - b.start)) {
    let lane = laneEnds.findIndex((end) => end <= entry.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = entry.start + entry.len;
    const y = baseline + lane * 12;
    const left = xAt(entry.start);
    const right = xAt(entry.start + entry.len);
    const a = 4 * (entry.openingStart ?? (entry.mode === "cresc" ? 0 : 1));
    const b = 4 * (entry.openingEnd ?? (entry.mode === "cresc" ? 1 : 0));
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("class", `vf-dynamics-${entry.mode}`);
    path.setAttribute("d", `M${left} ${y - a}L${right} ${y - b}M${left} ${y + a}L${right} ${y + b}`);
    path.setAttribute("stroke", ink);
    path.setAttribute("stroke-width", "1.1");
    path.setAttribute("fill", "none");
    svg.appendChild(path);
    bounds.bottom = Math.max(bounds.bottom, y + 6);
    bounds.hairpinBottom = Math.max(bounds.hairpinBottom ?? 0, y + 6);
  }
}

function styleScoreStave(group: SVGElement) {
  group.querySelectorAll(".vf-stave").forEach((staff) => staff.setAttribute("stroke", "#4a4842"));
  group.querySelectorAll(".vf-stavebarline rect").forEach((line) => {
    line.setAttribute("stroke", "transparent");
    line.setAttribute("fill", "#1f1e1b");
  });
}

function addScoreLabel(group: SVGElement, label: string, x: number, y: number, className: string) {
  const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
  text.setAttribute("class", className);
  text.setAttribute("x", String(x));
  text.setAttribute("y", String(y));
  text.setAttribute("font-family", '"Helvetica Neue", Arial, "Noto Sans SC", sans-serif');
  text.setAttribute("font-size", "10.5");
  text.setAttribute("font-weight", "600");
  text.setAttribute("fill", "#1f1e1b");
  text.setAttribute("stroke", "none");
  text.textContent = label;
  group.appendChild(text);
  return text;
}

/** Wide scripts take about one em per character. Used to size the box without measuring text. */
function sectionMarkWidth(text: string) {
  return 10 + [...text].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e7f ? 11 : 7.5), 0);
}

function drawSectionMark(group: SVGElement, text: string, x: number, y: number) {
  const box = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  box.setAttribute("class", "vf-section-mark-box");
  box.setAttribute("x", String(x));
  box.setAttribute("y", String(y - 10.5));
  box.setAttribute("width", String(sectionMarkWidth(text)));
  box.setAttribute("height", "14");
  box.setAttribute("fill", "#ffffff");
  box.setAttribute("stroke", "#1f1e1b");
  box.setAttribute("stroke-width", "1.1");
  group.appendChild(box);
  const label = addScoreLabel(group, text, x + 5, y, "vf-section-mark");
  label.setAttribute("font-weight", "700");
  label.setAttribute("data-y", y.toFixed(2));
}

export function renderScoreLegend(
  container: HTMLElement,
  entries: ScoreLegendEntry[],
  width: number,
  height: number,
  ghostNoteStyle?: GhostNoteStyle,
) {
  container.replaceChildren();
  if (!entries.length) return;
  const effectiveGhostStyle = ghostNoteStyle ?? getActiveGhostNoteStyle();
  const { ctx, svg } = createNotationSurface(container, width, height);
  if (!svg) return;
  const stave = new Stave(0, 0, width).setBegBarType(Barline.type.NONE).setEndBarType(Barline.type.NONE);
  stave.setContext(ctx).draw();
  const slot = width / entries.length;
  const states = { normal: CELL_NORMAL, ghost: CELL_GHOST, grace: CELL_GRACE, accent: CELL_ACCENT, roll: CELL_ROLL };
  const ghosts = new Map<StaveNote, Set<string>>();
  const openHiHats = new Set<StaveNote>();
  const accentNotes = new Map<StaveNote, AccentMeta>();
  const notes = entries.map(({ drum, variant, technique }, index) => {
    const kind = variant === "grace" ? "normal" : variant;
    const hit = { drum, cellState: states[variant], kind, technique };
    const note = createVoiceNote({ type: "note", startUnits32: index * 8,
      duration: { base: 4, dots: 0, units32: 8 },
      event: { subdivision: index * 4, subPosition: 0, is32nd: false, kind, drums: [hit],
        graceDrums: variant === "grace" ? [hit] : undefined } },
    technique === "hihat-pedal" || DRUM_TO_VEXFLOW[drum]?.isLowerVoice === true, "#302f2b", ghosts, openHiHats, accentNotes, undefined, effectiveGhostStyle);
    if (variant !== "accent" && variant !== "roll") note.getStem()?.setVisibility(false);
    return note;
  });
  const voice = new Voice({ numBeats: entries.length, beatValue: 4 }).setStrict(false).addTickables(notes);
  new Formatter().joinVoices([voice]).format([voice], width - 20);
  notes.forEach((note, index) => {
    note.setStave(stave);
    note.setXShift((index + 0.5) * slot - 5 - note.getAbsoluteX());
  });
  voice.draw(ctx, stave);
  styleScoreStave(svg);
  const bounds: VerticalBounds = { top: 0, bottom: height };
  const aboveTopByNote = new Map<StaveNote, number>();
  const belowBottomByNote = new Map<StaveNote, number>();
  joinDrumStems(svg, notes, ghosts, "#302f2b", effectiveGhostStyle);
  drawGhostParentheses(svg, notes, ghosts, "#302f2b", 1, effectiveGhostStyle);
  drawTechniqueMarks(svg, notes, "#302f2b", bounds, aboveTopByNote);
  drawOpenHiHats(svg, openHiHats, "#302f2b", bounds, aboveTopByNote);
  drawAccents(svg, accentNotes, "#302f2b", bounds, aboveTopByNote, belowBottomByNote, effectiveGhostStyle);
  drawGraceNotes(svg, notes, "#302f2b", 1, bounds);
  replaceRideBellNoteHeads(svg, notes, "#302f2b", ghosts, effectiveGhostStyle);
  fitNotationHeight(svg, width, height, bounds);
}

function drawBarNotation(
  ctx: RenderContext, svgGroup: SVGElement | null, stave: Stave, barGrid: CellState[][],
  drums: string[], opts: RenderBarOptions & { width: number; height: number },
  bounds: VerticalBounds,
  system?: { startX: number; measureCount: number },
  renderedNotesOut?: StaveNote[],
): BarNotationMetrics {
  const { width, height } = opts;
  const cpb = opts.timeSignature ? sixteenthSteps(opts.timeSignature) : (barGrid[0]?.length || 16);
  const beats = opts.timeSignature?.[0] ?? Math.max(1, Math.round(cpb / 4));
  const beatValue = opts.timeSignature?.[1] ?? 4;
  const inkColor = opts.inkColor ?? "#1f1e1b";
  const spacingMode: "grid" | "natural" = opts.spacingMode === "natural" ? "natural" : "grid";
  const isGridMode = spacingMode === "grid";
  ctx.setFillStyle(inkColor);
  ctx.setStrokeStyle(inkColor);
  stave.setStyle({ fillStyle: inkColor, strokeStyle: inkColor });
  stave.setContext(ctx).draw();
  const noteStartX = system ? Math.max(system.startX + 12, stave.getNoteStartX() + 6) : (isGridMode ? 1 : stave.getNoteStartX() + 6);
  const noteEndX = isGridMode && !system ? width - 1 : Math.max(noteStartX + 40, stave.getNoteEndX() - (system ? 12 : 6));
  if (system && system.measureCount > 1) {
    new MultiMeasureRest(system.measureCount, { numberOfMeasures: system.measureCount, paddingLeft: noteStartX - stave.getX(), paddingRight: 15 })
      .setStave(stave).setContext(ctx).draw();
    return { width, height, noteStartX, noteEndX, cellsPerBar: cpb, spacingMode, anchors: [] };
  }

  const cleaned = prepareTupletGrid(barGrid, drums, opts.tuplets);
  const { upper, lower } = gridToVexflowEvents(cleaned, drums, opts.cellTechniques);
  if (system && !upper.length && !lower.length && !opts.tuplets?.length) {
    const rest = new StaveNote({ keys: ["c/5"], duration: "1r", clef: "percussion" });
    const voice = new Voice({ numBeats: beats, beatValue }).setStrict(false).addTickable(rest);
    new Formatter().joinVoices([voice]).format([voice], noteEndX - noteStartX);
    rest.setStave(stave);
    rest.setXShift((noteStartX + noteEndX) / 2 - 5 - rest.getAbsoluteX());
    voice.draw(ctx, stave);
    return { width, height, noteStartX, noteEndX, cellsPerBar: cpb, spacingMode, anchors: [] };
  }

  // Scope blocked cells per voice based on tuplet rows so unscoped voices stay intact
  const upperBlocked = new Set<number>();
  const lowerBlocked = new Set<number>();
  for (const t of opts.tuplets || []) {
    const r = tupletRangeOf(t, cpb);
    if (!r) continue;
    const rows = t.rows?.length ? t.rows : drums;
    const touchesUpper = rows.some((d) => DRUM_TO_VEXFLOW[d] && !DRUM_TO_VEXFLOW[d].isLowerVoice);
    const touchesLower = rows.some((d) => DRUM_TO_VEXFLOW[d]?.isLowerVoice);
    for (let c = r.start; c < r.start + r.len; c++) {
      if (touchesUpper) upperBlocked.add(c);
      if (touchesLower) lowerBlocked.add(c);
    }
  }

  const voices: Voice[] = [];
  const beams: Beam[] = [];
  const vfTuplets: Array<{ tuplet: Tuplet; isLower: boolean }> = [];
  const renderedNotes: StaveNote[] = [];
  const ghostKeysByNote = new Map<StaveNote, Set<string>>();
  const openHiHats = new Set<StaveNote>();
  const accentNotes = new Map<StaveNote, AccentMeta>();
  const gridTargets: Array<{
    note: StaveNote;
    subdivision: number;
    subPosition: number;
    onset: number;
    rod: number;
    centerUnits32: number;
    isRest: boolean;
    isTuplet: boolean;
  }> = [];
  const cells32 = new Set<number>();
  for (const voiceEvents of [upper, lower]) {
    for (const ev of voiceEvents) {
      if (ev.subPosition === 1) cells32.add(ev.subdivision);
    }
  }

  const buildAndRegister = (
    events: VexflowNoteEvent[],
    isLower: boolean,
    blocked: Set<number>,
  ) => {
    const items = buildVoiceTimeline(events, cpb, blocked, beatValue);
    const tickables: (StaveNote | GhostNote)[] = items.map((item) => {
      if (item.type === "rest" && blocked.has(Math.floor(item.startUnits32 / 2))) {
        return new GhostNote({
          duration: durationString(item.duration.base, item.duration.dots, false),
        });
      }
      const note = createVoiceNote(item, isLower, inkColor, ghostKeysByNote, openHiHats, accentNotes, undefined, opts.ghostNoteStyle ?? getActiveGhostNoteStyle());
      renderedNotes.push(note);
      gridTargets.push({
        note,
        subdivision: item.event?.subdivision ?? Math.floor(item.startUnits32 / 2),
        subPosition: item.event?.subPosition ?? (item.startUnits32 % 2),
        onset: item.startUnits32 / 2,
        rod: (item.event?.graceDrums?.length ? 0.35 : 0) + (item.duration.dots ? 0.18 : 0) + (item.event?.is32nd ? 0.15 : 0),
        centerUnits32: item.startUnits32 + item.duration.units32 / 2,
        isRest: item.type === "rest",
        isTuplet: false,
      });
      return note;
    });
    if (!tickables.length) return;
    const voice = new Voice({ numBeats: beats, beatValue }).setStrict(false);
    voice.addTickables(tickables);
    voices.push(voice);

    const stemDir = isLower ? -1 : 1;
    const beamEntries = items
      .map((item, idx) => ({ item, tickable: tickables[idx] }))
      .filter(
        (entry): entry is { item: TimelineItem; tickable: StaveNote } =>
          entry.item.type === "note" &&
          entry.tickable instanceof StaveNote &&
          Number.parseInt(entry.tickable.getDuration().replace(/[rd]/g, ""), 10) >= 8,
      );

    if (beamEntries.length > 0) {
      const barUnits32 = cpb * 2;
      const halfUnits32 = barUnits32 / 2;
      const beatUnits32 = Math.max(2, (16 / beatValue) * 2);
      const emitBeams = (grp: StaveNote[], groups: Fraction[]) => {
        if (grp.length < 2) return;
        try {
          const generated = Beam.generateBeams(grp, {
            stemDirection: stemDir,
            flatBeams: false,
            groups,
          });
          generated.forEach((b) => {
            const beamColor = grp.every((n) => ghostAllByNote.get(n)) ? ghostInkColor(opts.ghostNoteStyle ?? getActiveGhostNoteStyle(), inkColor) : inkColor;
            b.setStyle({ fillStyle: beamColor, strokeStyle: beamColor });
            beams.push(b);
          });
        } catch {
          // skip degenerate beam
        }
      };
      for (const halfIdx of [0, 1] as const) {
        const halfNotes = beamEntries.filter((e) =>
          halfIdx === 0 ? e.item.startUnits32 < halfUnits32 : e.item.startUnits32 >= halfUnits32,
        );
        if (halfNotes.length === 0) continue;
        // Partition per beat: keep pure-8th runs beamed across the half-bar, and only break beats containing 16th/32nd notes.
        const beatMap = new Map<number, typeof halfNotes>();
        for (const e of halfNotes) {
          const b = Math.floor(e.item.startUnits32 / beatUnits32);
          const list = beatMap.get(b) || [];
          list.push(e);
          beatMap.set(b, list);
        }
        const sortedBeats = Array.from(beatMap.entries()).sort(([a], [b]) => a - b);
        let pure8Run: StaveNote[] = [];
        const flush8Run = () => {
          if (pure8Run.length >= 2) emitBeams(pure8Run, [new Fraction(1, 2)]);
          pure8Run = [];
        };
        for (const [, grp] of sortedBeats) {
          const beatHas16th = grp.some(
            (e) => Number.parseInt(e.tickable.getDuration().replace(/[rd]/g, ""), 10) >= 16,
          );
          if (beatHas16th) {
            flush8Run();
            emitBeams(grp.map((e) => e.tickable), [new Fraction(1, 4)]);
          } else {
            pure8Run.push(...grp.map((e) => e.tickable));
          }
        }
        flush8Run();
      }
    }
  };

  buildAndRegister(upper, false, upperBlocked);
  if (lower.length > 0) {
    buildAndRegister(lower, true, lowerBlocked);
  }

  // Each sounding layer gets its own VexFlow voice; exact ghost padding preserves mid-bar position.
  for (const tuplet of opts.tuplets ?? []) {
    const range = tupletRangeOf(tuplet, cpb);
    if (!range || tuplet.count < 2) continue;
    const { duration, notesOccupied } = tupletNotationSpec(tuplet.count, range.len);
    const slotSpan = range.len / tuplet.count;
    const base = Number(duration);
    const slots = Array.from({ length: tuplet.count }, (_, slot) =>
      Object.entries(tuplet.hits.find((hit) => hit.slot === slot)?.drums ?? {}));
    const sounding = slots.flat();
    const scoped = tuplet.rows?.length ? tuplet.rows : drums;
    const emptyOnLower = scoped.length > 0 && scoped.every((drum) => DRUM_TO_VEXFLOW[drum]?.isLowerVoice);

    for (const isLower of [false, true]) {
      const shouldDraw = sounding.length
        ? sounding.some(([drum]) => DRUM_TO_VEXFLOW[drum]?.isLowerVoice === isLower)
        : isLower === emptyOnLower;
      if (!shouldDraw) continue;
      const standard = isLower ? lower : upper;
      const tupletNotes = slots.map((hits, slot) => {
        const onset = range.start + slot * slotSpan;
        const tupletHit = tuplet.hits.find((hit) => hit.slot === slot);
        const notes = hits.filter(([drum]) => DRUM_TO_VEXFLOW[drum]?.isLowerVoice === isLower)
          .map(([drum, kind]) => ({
            drum,
            cellState:
              kind === 1 && tupletHit?.graceDrums?.includes(drum)
                ? CELL_GRACE
                : kind === 2
                  ? CELL_GHOST
                  : kind === 3
                    ? CELL_ACCENT
                    : CELL_NORMAL,
            kind: kind === 2 ? "ghost" as const : kind === 3 ? "accent" as const : "normal" as const,
          }));
        const graceDrums = tupletHit?.graceDrums
          ?.filter((drum) => notes.some((noteItem) => noteItem.drum === drum))
          .map((drum) => ({ drum, cellState: CELL_GRACE }));
        const event: VexflowNoteEvent | undefined = notes.length
          ? {
              subdivision: onset,
              subPosition: 0,
              drums: notes,
              ...(graceDrums?.length ? { graceDrums } : {}),
              is32nd: false,
              kind: notes.every((noteItem) => noteItem.kind === "ghost") ? "ghost" : notes[0].kind,
            }
          : undefined;
        const note = createVoiceNote({
          type: event ? "note" : "rest", event, startUnits32: onset * 2,
          duration: { base, dots: 0, units32: 32 / base },
        }, isLower, inkColor, ghostKeysByNote, openHiHats, accentNotes, tupletHit, opts.ghostNoteStyle ?? getActiveGhostNoteStyle());
        // A conventional hit at the same position remains visible over an overlay rest.
        if (!event && standard.some((entry) => entry.subdivision + entry.subPosition / 2 === onset)) {
          note.setStyle({ fillStyle: "transparent", strokeStyle: "transparent" });
        }
        renderedNotes.push(note);
        const center = onset + slotSpan / 2;
        gridTargets.push({
          note, subdivision: center, subPosition: 0, onset, rod: slotSpan <= 0.5 ? 0.15 : 0,
          centerUnits32: center * 2, isRest: !event, isTuplet: true,
        });
        return note;
      });

      if (tuplet.count !== notesOccupied) {
        const vfTuplet = new Tuplet(tupletNotes, {
          numNotes: tuplet.count, notesOccupied, ratioed: false,
          location: isLower ? Tuplet.LOCATION_BOTTOM : Tuplet.LOCATION_TOP,
        });
        // Dim only the lower-voice (Kick) tuplet bracket & numeral when sticking sits beneath it (Drummer parity).
        const tupletHasSticking =
          tuplet.hits.some((h) => h.sticking && Object.values(h.sticking).some((v) => isValidHand(v))) ||
          (Boolean(opts.sticking && tuplet.rows?.length) &&
            Array.from({ length: range.len }, (_, i) => range.start + i).some((col) =>
              drums.some((d) => Boolean(opts.sticking?.[stickingKey(d, col)])),
            ));
        if (isLower && tupletHasSticking) {
          vfTuplet.setStyle({ fillStyle: "#999999" });
        }
        vfTuplets.push({
          tuplet: vfTuplet,
          isLower,
        });
      }
      const voice = new Voice({ numBeats: beats, beatValue }).setStrict(false);
      voice.addTickables([
        ...buildSpacerNotes(range.start * 2), ...tupletNotes,
        ...buildSpacerNotes((cpb - range.start - range.len) * 2),
      ]);
      voices.push(voice);
      const beamNotes = tupletNotes.filter((note) => !note.isRest());
      if (base >= 8 && beamNotes.length >= 2) {
        const beamColor = beamNotes.every((n) => ghostAllByNote.get(n)) ? ghostInkColor(opts.ghostNoteStyle ?? getActiveGhostNoteStyle(), inkColor) : inkColor;
        for (const beam of Beam.generateBeams(beamNotes, {
          stemDirection: isLower ? Stem.DOWN : Stem.UP, flatBeams: false,
          groups: [new Fraction(range.len, 16)],
        })) {
          beam.setStyle({ fillStyle: beamColor, strokeStyle: beamColor });
          beams.push(beam);
        }
      }
    }
  }

  const anchorBuckets = new Map<number, number[]>();

  if (voices.length) {
    const availWidth = Math.max(120, noteEndX - noteStartX);
    const formatter =
      spacingMode === "natural"
        ? new Formatter({ softmaxFactor: 4, globalSoftmax: true })
        : new Formatter();
    formatter.joinVoices(voices).format(voices, availWidth);
    if (isGridMode) {
      const span = Math.max(40, noteEndX - noteStartX);
      const cellW = span / cpb;
      // VexFlow standard noteheads are ~10 SVG user units wide; offset by half so centers match grid cells.
      const headOffset = Math.min(5, cellW * 0.35);
      for (const target of gridTargets) {
        let desiredX: number;
        if (target.isTuplet) {
          desiredX = noteStartX + target.subdivision * cellW - headOffset;
        } else if (target.isRest) {
          desiredX = noteStartX + (target.centerUnits32 / (cpb * 2)) * span - headOffset;
        } else {
          const baseX = noteStartX + (target.subdivision + 0.5) * cellW - headOffset;
          if (cells32.has(target.subdivision)) {
            const off = cellW * 0.22;
            desiredX = target.subPosition === 0 ? baseX - off : baseX + off;
          } else {
            desiredX = baseX;
          }
        }
        target.note.setStave(stave);
        const curShift = typeof target.note.getXShift === "function" ? target.note.getXShift() : 0;
        target.note.setXShift(curShift + (desiredX - target.note.getAbsoluteX()));
      }
    }
    voices.forEach((v) => v.draw(ctx, stave));
    beams.forEach((b) => b.setContext(ctx).draw());
    for (const target of gridTargets) {
      const shift = typeof target.note.getXShift === "function" ? target.note.getXShift() : 0;
      const centerX = target.note.getAbsoluteX() + shift + 5;
      const cellPos = target.subdivision + (target.isTuplet ? 0 : 0.5);
      const bucket = anchorBuckets.get(cellPos) || [];
      bucket.push(centerX);
      anchorBuckets.set(cellPos, bucket);
    }
  }

  const aboveTopByNote = new Map<StaveNote, number>();
  const belowBottomByNote = new Map<StaveNote, number>();
  joinDrumStems(svgGroup, renderedNotes, ghostKeysByNote, inkColor, opts.ghostNoteStyle ?? getActiveGhostNoteStyle());
  // Record lower-voice stem/beam extents so dynamics hairpins always clear kick beams & stems.
  if (svgGroup) {
    const heads = renderedHeadsMap(svgGroup);
    const stems = renderedStemsMap(svgGroup);
    for (const note of renderedNotes) {
      if (note.isRest() || note.getStemDirection() !== Stem.DOWN) continue;
      const box = getNoteVisualBox(note, heads, stems);
      if (box) {
        bounds.lowerBottom = Math.max(bounds.lowerBottom ?? 0, box.bottomY);
      }
    }
  }
  drawGhostParentheses(svgGroup, renderedNotes, ghostKeysByNote, inkColor, stave.getX() + 1, opts.ghostNoteStyle ?? getActiveGhostNoteStyle());
  drawTechniqueMarks(svgGroup, renderedNotes, inkColor, bounds, aboveTopByNote);
  drawOpenHiHats(svgGroup, openHiHats, inkColor, bounds, aboveTopByNote);
  drawAccents(svgGroup, accentNotes, inkColor, bounds, aboveTopByNote, belowBottomByNote, opts.ghostNoteStyle ?? getActiveGhostNoteStyle());

  // Draw tuplets after open hi-hat / techniques / accents so brackets & numbers clear them cleanly.
  for (const { tuplet, isLower } of vfTuplets) {
    const tupletNotes = tuplet.getNotes() as StaveNote[];
    tuplet.setBracketed(tupletNotes.some((note) => !note.hasBeam()));
    const rawY = tuplet.getYPosition();
    const optsRef = (tuplet as unknown as { options?: { yOffset?: number } }).options;
    if (!isLower) {
      const minTop = Math.min(...tupletNotes.map((n) => aboveTopByNote.get(n) ?? Infinity));
      if (optsRef && Number.isFinite(minTop) && rawY > minTop - 10) {
        optsRef.yOffset = (optsRef.yOffset ?? 0) + (minTop - 10 - rawY);
      }
    } else {
      const maxBottom = Math.max(...tupletNotes.map((n) => belowBottomByNote.get(n) ?? -Infinity));
      if (optsRef && Number.isFinite(maxBottom) && rawY < maxBottom + 16) {
        optsRef.yOffset = (optsRef.yOffset ?? 0) + (maxBottom + 16 - rawY);
      }
    }
    if (typeof (tuplet as unknown as { drawWithStyle?: () => void }).drawWithStyle === "function") {
      (tuplet.setContext(ctx) as unknown as { drawWithStyle: () => void }).drawWithStyle();
    } else {
      tuplet.setContext(ctx).draw();
    }
    const finalY = tuplet.getYPosition();
    bounds.top = Math.min(bounds.top, Math.floor(finalY - TUPLET_LABEL_CLEARANCE));
    bounds.bottom = Math.max(bounds.bottom, Math.ceil(finalY + TUPLET_LABEL_CLEARANCE));
    if (isLower) {
      bounds.lowerBottom = Math.max(bounds.lowerBottom ?? 0, finalY + 4);
    }
  }

  drawGraceNotes(svgGroup, renderedNotes, inkColor, stave.getX() + 1, bounds);
  replaceRideBellNoteHeads(svgGroup, renderedNotes, inkColor, ghostKeysByNote, opts.ghostNoteStyle ?? getActiveGhostNoteStyle());
  if (renderedNotesOut) renderedNotesOut.push(...renderedNotes);

  const anchors: BarNotationAnchor[] = Array.from(anchorBuckets.entries())
    .map(([cell, xs]) => ({
      cell,
      x: xs.reduce((acc, v) => acc + v, 0) / xs.length,
    }))
    .sort((a, b) => a.cell - b.cell);

  return {
    width,
    height,
    noteStartX,
    noteEndX,
    cellsPerBar: cpb,
    spacingMode,
    anchors,
  };
}
