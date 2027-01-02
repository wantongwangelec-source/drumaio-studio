import {
  CELL_OFF,
  isDrumKitId,
  type CellState,
  type DrumKitId,
  type DynamicsMode,
  type Hand,
  type PatternDynamics,
  type PatternTuplet,
  type TimeSignature,
  type TupletHitKind,
} from "../../drummer-shared/types/pattern";
import { barSteps, validMeter } from "../../drummer-shared/domain/meter";
import { reflowSongMeter, setBarMeter } from "../../drummer-shared/domain/meterReflow";
import { drumTechniques, parseTechniqueKey, techniqueKey, type DrumTechnique } from "../../drummer-shared/domain/techniques";
import {
  canHaveSticking,
  clearBarStickingAt,
  handMask,
  isValidHand,
  stickingKey,
  toggleBarSticking,
} from "../../drummer-shared/domain/sticking";
import { sanitizeDrumMix, type DrumMixMap } from "../../drummer-shared/domain/drumMix";
import {
  findCoveringTuplet,
  hasLossyTupletSourceStates,
  migrateRangeGridToTuplet,
  tupletCellState,
  tupletRangeOf,
} from "../../drummer-shared/utils/specialNotes";
import type { MarqueeRange } from "../../drummer-shared/components/DrumGrid/DrumGrid";
import type { SongPayload } from "../api/client";
import type { PlaybackState, PracticeOptions } from "../audio/engine";
import { cloneTuplets, deleteBarAt, insertBarAfter, insertBarAt } from "../editor/history";
import type { Lang } from "../i18n";
import { keepAsWritten, reviewKey } from "../editor/audioReview";
import {
  applyScoreEdits, applySections, type AudioCheckResult, type AudioStroke, type ScoreCheckResult, type ScoreToolAction, type SimplifyResult, type StickingResult,
} from "../editor/scoreTools";
import { isLayer, layerStatus, markLayer, type Layer } from "../editor/layers";
import type { Player } from "../editor/player";
import type { ListenFocus } from "../audio/engine";
import type { WorkbenchCommand } from "../ui-overlay/types";

export interface WorkbenchViewSnapshot {
  lang: Lang;
  themeName: string;
  naturalSpacing: boolean;
  showNotation?: boolean;
  showSource?: boolean;
  showDrumLabels?: boolean;
  barsPerRow?: string;
  cursorStep?: string;
  sidebarOpen?: boolean;
  agentDockOpen?: boolean;
  activeModal?: string | null;
}

export interface WorkbenchSoundSnapshot {
  drumKit: DrumKitId;
  drumVariants: Record<string, string>;
  drumMix: DrumMixMap;
}

export interface WorkbenchCommandContext {
  getSong: () => SongPayload | null;
  getDirty: () => boolean;
  getSelectedCell: () => { bar: number; drum: number; cell: number } | null;
  getMarquee: () => MarqueeRange | null;
  getPlayback: () => PlaybackState;
  getLang: () => Lang;
  getThemeName: () => string;
  getNaturalSpacing?: () => boolean;
  getPlaybackSettings?: () => { playRate: number; drumVolume: number; backingVolume: number };
  getPractice?: () => PracticeOptions;
  getSoundSettings?: () => WorkbenchSoundSnapshot;
  getViewState?: () => WorkbenchViewSnapshot;
  loadSongByName: (name: string, skipDirtyPrompt?: boolean) => Promise<void>;
  mutateSong: (updater: (prev: SongPayload) => SongPayload, pushHistory?: boolean) => void;
  controlPlayback: (
    action: "play" | "pause" | "stop",
    barIndex?: number,
    cellIndex?: number,
  ) => void | Promise<void>;
  auditionBar?: (barIndex: number, loopCells?: [number, number]) => void | Promise<void>;
  setPlaybackSettings?: (patch: { playRate?: number; drumVolume?: number; backingVolume?: number }) => void;
  updatePractice?: (patch: PracticeOptions, reset?: boolean) => void;
  configureDrumKit?: (patch: {
    drumKit?: DrumKitId;
    resetVariants?: boolean;
    drumVariants?: Record<string, string>;
    drumMix?: DrumMixMap;
    previewDrum?: { drum: string; layer?: "normal" | "ghost" | "accent"; technique?: DrumTechnique };
    previewKitGroove?: boolean;
  }) => void | Promise<void>;
  controlView?: (patch: {
    showNotation?: boolean;
    naturalSpacing?: boolean;
    showSource?: boolean;
    showDrumLabels?: boolean;
    barsPerRow?: "auto" | "1" | "2" | "3" | "4";
    cursorStep?: string;
    sidebarOpen?: boolean;
    agentDockOpen?: boolean;
    themeName?: string;
    lang?: string;
    selectCell?: { bar: number; drum: number; cell: number };
    goHome?: boolean;
    openModal?: string | null;
  }) => void;
  /** Switch the backing to a separated stem ("" is the full mix). Throws when it is not separated yet. */
  selectBackingStem?: (stem: string) => Promise<void>;
  setListenFocus?: (focus: ListenFocus) => void;
  setLayerView?: (layer: Layer | "", solo: boolean) => void;
  scoreTool?: (action: ScoreToolAction, song: SongPayload, options: {
    startBar?: number; endBar?: number; options?: string[]; stem?: string; lang?: string; player?: Partial<Player>;
  }) => Promise<unknown>;
  persistCurrentSong: () => Promise<boolean>;
  undo: () => void;
  redo: () => void;
}

function assertSongLoaded(ctx: WorkbenchCommandContext): SongPayload {
  const song = ctx.getSong();
  if (!song) {
    throw new Error("No song is currently loaded");
  }
  return song;
}

function assertValidBarIndex(barIndex: unknown, total: number, label = "barIndex"): number {
  if (typeof barIndex !== "number" || !Number.isInteger(barIndex) || barIndex < 0 || barIndex >= total) {
    throw new Error(`Invalid ${label}: ${String(barIndex)} (expected 0..${total - 1})`);
  }
  return barIndex;
}

/** The separator produces the drum split and six kit parts, nothing else. */
const BACKING_STEMS = ["", "no_drums", "drums", "kick", "snare", "toms", "hh", "ride", "crash"];
const LISTEN_FOCUS = ["", "kick", "snare", "toms", "cymbals"];

type TupletHitInput = NonNullable<WorkbenchCommand["hits"]>[number];

function toTupletHit(raw: TupletHitInput, count: number, drums: string[], rows?: string[]) {
  const slot = Number(raw?.slot);
  if (!Number.isInteger(slot) || slot < 0 || slot >= count) {
    throw new Error(`Invalid tuplet slot ${String(raw?.slot)} (expected 0..${count - 1})`);
  }
  const entries = Object.entries(raw.drums ?? {});
  if (!entries.length) throw new Error(`Tuplet slot ${slot} has no drum`);
  for (const [drum, kind] of entries) {
    if (!drums.includes(drum)) throw new Error(`Unknown drum '${drum}' in tuplet slot ${slot}`);
    if (rows && !rows.includes(drum)) throw new Error(`Drum '${drum}' is outside the tuplet rows ${rows.join(", ")}`);
    if (kind !== 1 && kind !== 2 && kind !== 3) throw new Error(`Invalid hit ${String(kind)} for ${drum} (expected 1, 2 or 3)`);
  }
  const grace = raw.graceDrums ?? [];
  const badGrace = grace.find((drum) => raw.drums[drum] !== 1);
  if (badGrace) throw new Error(`A tuplet flam needs a normal hit on '${badGrace}'`);
  const sticking: Record<string, Hand> = {};
  if (isValidHand(raw.sticking)) {
    const drum = entries.map(([name]) => name).find((name) => canHaveSticking(name));
    if (drum) sticking[drum] = raw.sticking;
  } else {
    for (const [drum, hand] of Object.entries(raw.sticking ?? {})) {
      if (!(drum in raw.drums) || !canHaveSticking(drum) || !isValidHand(hand)) {
        throw new Error(`Invalid sticking '${String(hand)}' for '${drum}' in tuplet slot ${slot}`);
      }
      sticking[drum] = hand;
    }
  }
  return {
    slot,
    drums: { ...raw.drums } as Record<string, TupletHitKind>,
    ...(grace.length ? { graceDrums: [...new Set(grace)] } : {}),
    ...(Object.keys(sticking).length ? { sticking } : {}),
  };
}

function normalizeDynamicsMode(raw: unknown): DynamicsMode | null {
  if (raw === "cresc" || raw === "crescendo") return "cresc";
  if (raw === "dim" || raw === "diminuendo") return "dim";
  return null;
}

function normalizeDynamicsOverlap(a: PatternDynamics, b: PatternDynamics): boolean {
  const aEnd = a.start + a.len;
  const bEnd = b.start + b.len;
  if (!(a.start < bEnd && b.start < aEnd)) return false;
  if (!a.rows?.length || !b.rows?.length) return true;
  return a.rows.some((r) => b.rows!.includes(r));
}

/**
 * Execute an agent or macro workbench command against live editor state and history.
 */
export async function executeWorkbenchCommand(
  cmd: WorkbenchCommand,
  ctx: WorkbenchCommandContext,
): Promise<unknown> {
  switch (cmd.type) {
    case "get_workbench_state": {
      const song = ctx.getSong();
      const playbackSettings = ctx.getPlaybackSettings?.();
      const view = ctx.getViewState?.();
      return {
        hasSong: Boolean(song),
        song: song
          ? {
              name: song.name,
              total: song.total,
              bpm: song.bpm,
              ts: song.ts,
              meter: song.meter,
              cellsPerBar: song.cellsPerBar,
              offsetMs: song.offsetMs,
              grooveFeel: song.grooveFeel || "straight",
              drums: song.drums,
              barBpm: song.barBpm,
              bars: song.bars,
              dynamics: song.dynamics,
              systemBreaks: song.systemBreaks,
              sectionMarks: song.sectionMarks ?? {},
              loopRange: song.loopRange ?? null,
              sourceTempo: song.sourceTempo ?? null,
              scoreTitle: song.scoreTitle,
              subtitle: song.subtitle,
              author: song.author,
              hasAudio: song.hasAudio,
              hasVideo: song.hasVideo,
              hasFullScore: song.hasFullScore,
              trimToDrums: Boolean(song.trimToDrums),
              reviewStatus: song.reviewStatus,
              warnings: song.warnings,
            }
          : null,
        dirty: ctx.getDirty(),
        selectedCell: ctx.getSelectedCell(),
        marquee: ctx.getMarquee(),
        playback: {
          ...ctx.getPlayback(),
          ...(playbackSettings ?? {}),
        },
        practice: ctx.getPractice?.() ?? null,
        sound: ctx.getSoundSettings?.() ?? null,
        view: view ?? {
          lang: ctx.getLang(),
          themeName: ctx.getThemeName(),
          naturalSpacing: ctx.getNaturalSpacing ? ctx.getNaturalSpacing() : false,
        },
        lang: ctx.getLang(),
        themeName: ctx.getThemeName(),
        naturalSpacing: ctx.getNaturalSpacing ? ctx.getNaturalSpacing() : false,
      };
    }

    case "open_song": {
      if (typeof cmd.name !== "string" || cmd.name.trim() === "") {
        throw new Error("open_song requires a non-empty song name");
      }
      const wanted = cmd.name.trim();
      await ctx.loadSongByName(wanted);
      const opened = ctx.getSong()?.name;
      if (opened !== wanted) {
        throw new Error(`'${wanted}' was not opened (cancelled or failed to load); the editor still shows ${opened ? `'${opened}'` : "no song"}`);
      }
      return { ok: true, name: opened };
    }

    case "get_live_song": {
      return { ...assertSongLoaded(ctx), dirty: ctx.getDirty(), live: true };
    }

    case "review_layers": {
      assertSongLoaded(ctx);
      const { show, done, reopen } = cmd;
      for (const id of [...(done ?? []), ...(reopen ?? []), ...(show ? [show] : [])]) {
        if (!isLayer(id)) throw new Error(`Unknown layer '${String(id)}' (expected skeleton, timeline, fills, ornaments or dynamics)`);
      }
      if (done?.length || reopen?.length) {
        ctx.mutateSong((prev) => {
          const closed = (done ?? []).reduce((s, id) => markLayer(s, id as Layer, true), prev);
          return (reopen ?? []).reduce((s, id) => markLayer(s, id as Layer, false), closed);
        }, true);
      }
      if (show !== undefined) ctx.setLayerView?.(show as Layer | "", cmd.solo === true);
      return { ok: true, layers: layerStatus(assertSongLoaded(ctx)), ...(show !== undefined ? { showing: show, solo: cmd.solo === true } : {}) };
    }

    case "judge_strokes": {
      const song = assertSongLoaded(ctx);
      const items = cmd.items ?? [];
      if (!items.length) throw new Error("judge_strokes requires items");
      for (const item of items) {
        const bar = assertValidBarIndex(item.bar - 1, song.total, "bar - 1");
        const row = song.drums.indexOf(item.drum);
        if (row < 0) throw new Error(`Unknown drum '${item.drum}'`);
        if (!Number.isInteger(item.cell) || item.cell < 0 || item.cell >= barSteps(song, bar)) throw new Error(`Invalid cell ${String(item.cell)} in bar ${item.bar}`);
        const written = Boolean(song.grid[row][bar * song.cellsPerBar + item.cell]);
        if (written !== (item.kind === "extra")) {
          throw new Error(`Bar ${item.bar} ${item.drum} cell ${item.cell} is ${written ? "written" : "empty"}, so it cannot be judged as '${item.kind}'`);
        }
      }
      ctx.mutateSong((prev) => keepAsWritten(prev, items, "agent"), true);
      return { ok: true, judged: items.length };
    }

    case "score_tool": {
      const song = assertSongLoaded(ctx);
      const action = cmd.action as ScoreToolAction;
      if (!["check", "audio", "sticking", "simplify", "timbre", "groove", "spectrogram", "evidence"].includes(action)) throw new Error(`Unknown score tool '${String(cmd.action)}'`);
      if (!ctx.scoreTool) throw new Error("Score tools are unavailable");
      const result = await ctx.scoreTool(action, song, {
        startBar: cmd.startBar, endBar: cmd.endBar, options: cmd.options, stem: cmd.stem, lang: cmd.lang, player: cmd.player,
      });
      const write = (update: (prev: SongPayload) => SongPayload) => {
        // The result describes the score that was sent. Never apply it over an edit made meanwhile.
        if (ctx.getSong() !== song) throw new Error("The score changed while it was being checked; run the check again");
        ctx.mutateSong(update, true);
      };
      if (action === "check") {
        const check = result as ScoreCheckResult;
        const fixes = cmd.applyFixes ?? [];
        const chosen = fixes.map((id) => {
          const finding = check.findings.find((f) => f.id === id);
          if (!finding?.fix) throw new Error(`No current fix '${id}'; run the check again and use its fix IDs`);
          return finding.fix;
        });
        if (chosen.length || cmd.applySections) {
          write((prev) => {
            const fixed = applyScoreEdits(prev, {
              cells: chosen.flatMap((f) => f.cells), techniques: chosen.flatMap((f) => f.techniques),
            });
            return cmd.applySections ? applySections(fixed, check.structure.sections, true) : fixed;
          });
        }
        return { ...check, appliedFixes: fixes, sectionsApplied: cmd.applySections === true };
      }
      if (cmd.apply === true && action === "sticking") {
        write((prev) => applyScoreEdits(prev, { sticking: (result as StickingResult).edits }));
      }
      if (cmd.apply === true && action === "simplify") {
        const { cells, tupletHits } = result as SimplifyResult;
        if (cells.length || tupletHits.length) write((prev) => applyScoreEdits(prev, { cells, tupletHits }));
      }
      if (action === "audio") {
        // These were judged before, by the user or by an earlier pass. Do not raise them again.
        const audio = result as AudioCheckResult;
        let judged = 0;
        const open = (kind: "missing" | "extra") => (stroke: AudioStroke) => {
          const kept = stroke.drum && stroke.cell !== undefined
            && Boolean(song.audioReview?.[reviewKey({ kind, drum: stroke.drum, bar: stroke.bar, cell: stroke.cell })]);
          if (kept) judged++;
          return !kept;
        };
        const families = Object.fromEntries(Object.entries(audio.families).map(([name, f]) =>
          [name, { ...f, missing: f.missing.filter(open("missing")), extra: f.extra.filter(open("extra")) }]));
        const bars = new Map<number, number>();
        for (const f of Object.values(families)) {
          for (const { bar } of [...f.missing, ...f.extra]) bars.set(bar, (bars.get(bar) ?? 0) + 1);
        }
        const coverage = audio.coverage && {
          ...audio.coverage,
          disputed: [...bars.values()].reduce((a, b) => a + b, 0),
          bars: [...bars].map(([bar, disputes]) => ({ bar, disputes })).sort((a, b) => b.disputes - a.disputes || a.bar - b.bar),
        };
        return { ...audio, families, coverage, judged };
      }
      return { ...(result as object), ...(action === "sticking" || action === "simplify" ? { applied: cmd.apply === true } : {}) };
    }

    case "edit_cells": {
      const song = assertSongLoaded(ctx);
      const batches: Array<{ barIndex: number; edits: Array<{ drum: string; cell: number; state: number }> }> = [];
      if (Array.isArray(cmd.barEdits) && cmd.barEdits.length > 0) {
        for (const b of cmd.barEdits) {
          batches.push({
            barIndex: assertValidBarIndex(b.barIndex, song.total),
            edits: b.edits,
          });
        }
      } else {
        const barIndex = assertValidBarIndex(cmd.barIndex, song.total);
        if (!Array.isArray(cmd.edits)) {
          throw new Error("edit_cells requires an edits array");
        }
        batches.push({
          barIndex,
          edits: cmd.edits as Array<{ drum: string; cell: number; state: number }>,
        });
      }

      const resolvedEdits: Array<{ barIndex: number; drumIdx: number; cell: number; state: CellState }> = [];
      for (const batch of batches) {
        const barIndex = batch.barIndex;
        const width = barSteps(song, barIndex);
        const tuplets = song.bars[barIndex]?.tuplets;
        for (const edit of batch.edits) {
          if (!edit || typeof edit.drum !== "string") {
            throw new Error("Each edit must specify a drum name");
          }
          const drumIdx = song.drums.indexOf(edit.drum);
          if (drumIdx < 0) {
            throw new Error(`Unknown drum '${edit.drum}'`);
          }
          if (
            typeof edit.cell !== "number" ||
            !Number.isInteger(edit.cell) ||
            edit.cell < 0 ||
            edit.cell >= width
          ) {
            throw new Error(
              `Invalid cell index ${String(edit.cell)} (expected 0..${width - 1})`,
            );
          }
          if (
            typeof edit.state !== "number" ||
            !Number.isInteger(edit.state) ||
            edit.state < 0 ||
            edit.state > 14
          ) {
            throw new Error(`Invalid cell state ${String(edit.state)} (expected 0..14)`);
          }
          if (findCoveringTuplet(tuplets, edit.cell, edit.drum, width)) {
            throw new Error(
              `Cell (${barIndex}, ${edit.drum}, ${edit.cell}) is covered by a tuplet overlay`,
            );
          }
          resolvedEdits.push({
            barIndex,
            drumIdx,
            cell: edit.cell,
            state: edit.state as CellState,
          });
        }
      }

      if (resolvedEdits.length > 0) {
        ctx.mutateSong((prev) => {
          const nextGrid = prev.grid.map((row) => [...row]);
          for (const item of resolvedEdits) {
            nextGrid[item.drumIdx][item.barIndex * prev.cellsPerBar + item.cell] = item.state;
          }
          return { ...prev, grid: nextGrid };
        }, true);
      }

      return Array.isArray(cmd.barEdits)
        ? { ok: true, applied: resolvedEdits.length, barsTouched: batches.length }
        : { ok: true, applied: resolvedEdits.length };
    }

    case "copy_bars": {
      const song = assertSongLoaded(ctx);
      const srcStart = assertValidBarIndex(cmd.sourceStartBar, song.total, "sourceStartBar");
      const srcEnd = assertValidBarIndex(
        cmd.sourceEndBar !== undefined ? cmd.sourceEndBar : srcStart,
        song.total,
        "sourceEndBar",
      );
      if (srcEnd < srcStart) {
        throw new Error(`Invalid sourceEndBar ${srcEnd} (< sourceStartBar ${srcStart})`);
      }
      const mode = cmd.mode === "overwrite" ? "overwrite" : "insert";
      const repeat = typeof cmd.repeatCount === "number" && Number.isInteger(cmd.repeatCount)
        ? Math.max(1, Math.min(16, cmd.repeatCount))
        : 1;
      const span = srcEnd - srcStart + 1;
      const targetBar = cmd.targetBarIndex !== undefined ? cmd.targetBarIndex : srcEnd;

      if (mode === "insert") {
        if (!Number.isInteger(targetBar) || targetBar < -1 || targetBar >= song.total) {
          throw new Error(`Invalid targetBarIndex ${String(targetBar)} (expected -1..${song.total - 1})`);
        }
        ctx.mutateSong((prev) => {
          const cpb = prev.cellsPerBar;
          const snapshots = [];
          for (let b = srcStart; b <= srcEnd; b++) {
            const start = b * cpb;
            snapshots.push({
              rows: prev.grid.map((row) => row.slice(start, start + cpb) as CellState[]),
              meta: prev.bars[b],
              barBpm: prev.barBpm?.[String(b + 1)],
            });
          }
          let next = prev;
          let insertAt = targetBar + 1;
          for (let r = 0; r < repeat; r++) {
            for (const snap of snapshots) {
              next = insertBarAt(next, insertAt, snap.rows, snap.meta);
              if (snap.barBpm !== undefined) {
                next = {
                  ...next,
                  barBpm: { ...next.barBpm, [String(insertAt + 1)]: snap.barBpm },
                };
              }
              insertAt++;
            }
          }
          return next;
        }, true);
        return { ok: true, mode, copiedBars: span * repeat, total: song.total + span * repeat };
      }

      assertValidBarIndex(targetBar, song.total, "targetBarIndex");
      const neededEnd = targetBar + span * repeat - 1;
      if (neededEnd >= song.total) {
        throw new Error(`Overwrite range (${targetBar}..${neededEnd}) exceeds song length (${song.total})`);
      }
      ctx.mutateSong((prev) => {
        const cpb = prev.cellsPerBar;
        const snapshots = [];
        for (let b = srcStart; b <= srcEnd; b++) {
          const start = b * cpb;
          snapshots.push({
            rows: prev.grid.map((row) => row.slice(start, start + cpb) as CellState[]),
            meta: prev.bars[b],
            barBpm: prev.barBpm?.[String(b + 1)],
          });
        }
        const nextGrid = prev.grid.map((row) => [...row]);
        const nextBars = prev.bars.map((b) => ({ ...b }));
        const nextBarBpm = { ...(prev.barBpm || {}) };
        let dst = targetBar;
        for (let r = 0; r < repeat; r++) {
          for (const snap of snapshots) {
            const dstStart = dst * cpb;
            for (let di = 0; di < nextGrid.length; di++) {
              for (let c = 0; c < cpb; c++) {
                nextGrid[di][dstStart + c] = snap.rows[di][c] ?? CELL_OFF;
              }
            }
            nextBars[dst] = {
              ...nextBars[dst],
              tuplets: cloneTuplets(snap.meta?.tuplets) ?? [],
              cellTechniques: snap.meta?.cellTechniques ? { ...snap.meta.cellTechniques } : {},
              sticking: snap.meta?.sticking ? { ...snap.meta.sticking } : undefined,
              meter: snap.meta?.meter ? ([...snap.meta.meter] as TimeSignature) : undefined,
            };
            if (snap.barBpm !== undefined) nextBarBpm[String(dst + 1)] = snap.barBpm;
            else delete nextBarBpm[String(dst + 1)];
            dst++;
          }
        }
        return { ...prev, grid: nextGrid, bars: nextBars, barBpm: nextBarBpm };
      }, true);
      return { ok: true, mode, copiedBars: span * repeat, total: song.total };
    }

    case "edit_bar_bpm": {
      const song = assertSongLoaded(ctx);
      const barIndex = assertValidBarIndex(cmd.barIndex, song.total);
      const bpm = cmd.bpm;
      if (bpm !== null && bpm !== undefined) {
        if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm < 20 || bpm > 360) {
          throw new Error(`Invalid bar BPM ${String(bpm)} (expected 20..360 or null)`);
        }
      }
      ctx.mutateSong((prev) => {
        const nextBarBpm = { ...(prev.barBpm || {}) };
        const key = String(barIndex + 1);
        if (bpm === null || bpm === undefined) {
          delete nextBarBpm[key];
        } else {
          nextBarBpm[key] = bpm;
        }
        return { ...prev, barBpm: nextBarBpm };
      }, true);
      return { ok: true, barIndex, bpm: bpm ?? null };
    }

    case "edit_bar_meter": {
      const song = assertSongLoaded(ctx);
      const meter = cmd.meter as TimeSignature;
      if (!Array.isArray(meter) || meter.length !== 2 || !validMeter(meter)) {
        throw new Error(`Invalid time signature ${String(cmd.meter)}`);
      }
      if (cmd.reflow === false) {
        throw new Error("Meter changes always reflow: every note keeps its musical position and bar lines move. reflow:false is not supported");
      }
      if (cmd.barIndex !== undefined) {
        const barIndex = assertValidBarIndex(cmd.barIndex, song.total);
        ctx.mutateSong((prev) => setBarMeter(prev, barIndex, meter), true);
        return { ok: true, barIndex, meter };
      }
      ctx.mutateSong((prev) => reflowSongMeter(prev, meter), true);
      return { ok: true, meter };
    }

    case "insert_bar": {
      const song = assertSongLoaded(ctx);
      const afterBarIndex = cmd.afterBarIndex;
      if (
        typeof afterBarIndex !== "number" ||
        !Number.isInteger(afterBarIndex) ||
        afterBarIndex < -1 ||
        afterBarIndex >= song.total
      ) {
        throw new Error(
          `Invalid afterBarIndex: ${String(afterBarIndex)} (expected -1..${song.total - 1})`,
        );
      }
      ctx.mutateSong((prev) => insertBarAfter(prev, afterBarIndex), true);
      return { ok: true, afterBarIndex, total: song.total + 1 };
    }

    case "delete_bar": {
      const song = assertSongLoaded(ctx);
      if (song.total <= 1) {
        throw new Error("Cannot delete the last remaining bar");
      }
      const barIndex = assertValidBarIndex(cmd.barIndex, song.total);
      ctx.mutateSong((prev) => deleteBarAt(prev, barIndex), true);
      return { ok: true, barIndex, total: song.total - 1 };
    }

    case "set_tempo": {
      const song = assertSongLoaded(ctx);
      if (cmd.bpm === null) {
        throw new Error("Invalid BPM null (expected 20..360)");
      }
      if (cmd.bpm === undefined && cmd.offsetMs === undefined) {
        throw new Error("set_tempo requires bpm and/or offsetMs");
      }
      const nextBpm = cmd.bpm;
      if (nextBpm !== undefined) {
        if (typeof nextBpm !== "number" || !Number.isFinite(nextBpm) || nextBpm < 20 || nextBpm > 360) {
          throw new Error(`Invalid BPM ${String(nextBpm)} (expected 20..360)`);
        }
      }
      const nextOffset = cmd.offsetMs;
      if (nextOffset !== undefined) {
        if (typeof nextOffset !== "number" || !Number.isFinite(nextOffset)) {
          throw new Error(`Invalid offsetMs ${String(nextOffset)}`);
        }
      }
      ctx.mutateSong(
        (prev) => ({
          ...prev,
          ...(nextBpm !== undefined ? { bpm: nextBpm } : {}),
          ...(nextOffset !== undefined ? { offsetMs: nextOffset } : {}),
        }),
        true,
      );
      return {
        ok: true,
        bpm: nextBpm ?? song.bpm,
        offsetMs: nextOffset ?? song.offsetMs,
      };
    }

    case "set_groove_feel": {
      assertSongLoaded(ctx);
      if (cmd.grooveFeel !== "straight" && cmd.grooveFeel !== "shuffle-8") {
        throw new Error(`Invalid grooveFeel: ${String(cmd.grooveFeel)}`);
      }
      const nextFeel = cmd.grooveFeel;
      ctx.mutateSong((prev) => ({ ...prev, grooveFeel: nextFeel }), true);
      return { ok: true, grooveFeel: nextFeel };
    }

    case "edit_tuplet": {
      const song = assertSongLoaded(ctx);
      const barIndex = assertValidBarIndex(cmd.barIndex, song.total);
      const cpb = barSteps(song, barIndex);
      const start = cmd.start;
      const len = cmd.len;
      const count = cmd.count;
      if (typeof start !== "number" || !Number.isInteger(start) || start < 0 || start >= cpb) {
        throw new Error(`Invalid tuplet start ${String(start)}`);
      }
      if (typeof len !== "number" || !Number.isInteger(len) || len < 1 || start + len > cpb) {
        throw new Error(`Invalid tuplet len ${String(len)}`);
      }
      if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 12 || count === 1) {
        throw new Error(`Invalid tuplet count ${String(count)} (expected 0 or 2..12)`);
      }
      const rows = Array.isArray(cmd.rows) && cmd.rows.length > 0 ? cmd.rows : undefined;
      if (rows) {
        for (const r of rows) {
          if (!song.drums.includes(r)) throw new Error(`Unknown drum '${r}' in tuplet rows`);
        }
      }

      const newHits = Array.isArray(cmd.hits) && count >= 2
        ? cmd.hits.map((h) => toTupletHit(h, count, song.drums, rows)).sort((a, b) => a.slot - b.slot)
        : undefined;
      if (newHits?.some((h, i) => i > 0 && h.slot === newHits[i - 1].slot)) {
        throw new Error("Each tuplet slot may appear once; put simultaneous drums in the same slot");
      }
      const covered = (song.bars[barIndex]?.tuplets ?? []).filter((t) => {
        const r = tupletRangeOf(t, song.cellsPerBar);
        return r && r.start < start + len && start < r.start + r.len;
      });
      const otherRows = covered.find((t) => t.rows?.length && rows && !t.rows.some((r) => rows.includes(r)));
      if (otherRows) {
        throw new Error(`Overlaps the tuplet on ${otherRows.rows!.join(", ")}; the document format allows one tuplet per time range. Combine both rows in one tuplet or choose another range`);
      }
      if (count >= 2 && !newHits && covered.some((t) => t.hits.length)) {
        throw new Error("This range already holds a tuplet with notes; pass hits explicitly to replace it, or remove it first");
      }
      if (count >= 2 && !newHits && Object.keys(song.bars[barIndex]?.cellTechniques ?? {}).some((key) => {
        const [drum, cell] = parseTechniqueKey(key);
        return cell >= start && cell < start + len && (!rows || rows.includes(drum));
      })) {
        throw new Error("Clear drum techniques in this range before converting it to a tuplet");
      }
      let movedStrokes = 0;

      if (
        count >= 2 &&
        !newHits &&
        hasLossyTupletSourceStates(song.grid, song.drums, barIndex, start, len, rows, song.cellsPerBar)
      ) {
        throw new Error("Range contains 32nd/flam/roll notes that cannot losslessly convert to a tuplet");
      }

      ctx.mutateSong((prev) => {
        const nextGrid = prev.grid.map((r) => [...r]);
        const existing = prev.bars[barIndex]?.tuplets || [];
        const removed: PatternTuplet[] = [];
        const filtered = existing.filter((t) => {
          const r = tupletRangeOf(t, prev.cellsPerBar);
          const overlaps = Boolean(r && r.start < start + len && start < r.start + r.len);
          if (overlaps) removed.push(t);
          return !overlaps;
        });

        if (count === 0 && cmd.restoreNotes) {
          for (const tup of removed) {
            const r = tupletRangeOf(tup, prev.cellsPerBar);
            if (!r) continue;
            for (const hit of tup.hits) {
              if ((hit.slot * r.len) % tup.count !== 0) movedStrokes += Object.keys(hit.drums).length;
              const targetCell = Math.min(
                r.start + r.len - 1,
                Math.max(r.start, r.start + Math.round((hit.slot * r.len) / tup.count)),
              );
              for (const drum of Object.keys(hit.drums)) {
                const di = prev.drums.indexOf(drum);
                if (di < 0) continue;
                const state = tupletCellState(hit, drum);
                nextGrid[di][barIndex * prev.cellsPerBar + targetCell] = state;
              }
            }
          }
        }

        if (count >= 2) {
          let nextTuplet: PatternTuplet;
          if (newHits) {
            nextTuplet = { start, len, count, ...(rows ? { rows } : {}), hits: newHits };
          } else {
            nextTuplet = migrateRangeGridToTuplet(
              prev.grid,
              prev.drums,
              barIndex,
              start,
              len,
              count,
              rows,
              prev.cellsPerBar,
            );
          }
          prev.drums.forEach((drum, di) => {
            if (rows?.length && !rows.includes(drum)) return;
            for (let c = start; c < start + len; c++) {
              nextGrid[di][barIndex * prev.cellsPerBar + c] = CELL_OFF;
            }
          });
          filtered.push(nextTuplet);
        }

        filtered.sort((a, b) => a.start - b.start);
        const nextBars = prev.bars.map((b, bi) => (bi === barIndex ? { ...b, tuplets: filtered } : b));
        return { ...prev, grid: nextGrid, bars: nextBars };
      }, true);

      return { ok: true, barIndex, start, len, count, ...(count === 0 && cmd.restoreNotes ? { movedStrokes } : {}) };
    }

    case "edit_techniques": {
      const song = assertSongLoaded(ctx);
      if (!Array.isArray(cmd.edits) || cmd.edits.length === 0) {
        throw new Error("edit_techniques requires a non-empty edits array");
      }
      const validated: Array<{ barIndex: number; drum: string; cell: number; technique: DrumTechnique | null }> = [];
      for (const raw of cmd.edits) {
        const barIndex = assertValidBarIndex(raw.barIndex, song.total);
        const drum = String(raw.drum || "");
        if (!song.drums.includes(drum)) throw new Error(`Unknown drum '${drum}'`);
        const width = barSteps(song, barIndex);
        const cell = Number(raw.cell);
        if (!Number.isInteger(cell) || cell < 0 || cell >= width) {
          throw new Error(`Invalid cell index ${String(raw.cell)} (expected 0..${width - 1})`);
        }
        const tech = raw.technique === null || raw.technique === undefined ? null : String(raw.technique);
        if (tech !== null) {
          const allowed = drumTechniques(drum);
          if (!allowed.includes(tech as DrumTechnique)) {
            throw new Error(
              `Technique '${tech}' is not supported for '${drum}' (allowed: ${allowed.join(", ") || "none"})`,
            );
          }
          if (!song.grid[song.drums.indexOf(drum)][barIndex * song.cellsPerBar + cell]) {
            throw new Error(`There is no note at (${barIndex}, ${drum}, ${cell}); add it with edit_score_notes (op="cells") first`);
          }
        }
        validated.push({ barIndex, drum, cell, technique: tech as DrumTechnique | null });
      }
      ctx.mutateSong((prev) => {
        const nextBars = prev.bars.map((b) => ({
          ...b,
          cellTechniques: b.cellTechniques ? { ...b.cellTechniques } : {},
        }));
        for (const item of validated) {
          const key = techniqueKey(item.drum, item.cell);
          const bag = nextBars[item.barIndex].cellTechniques!;
          if (item.technique === null) delete bag[key];
          else bag[key] = item.technique;
        }
        return { ...prev, bars: nextBars };
      }, true);
      return { ok: true, applied: validated.length };
    }

    case "edit_sticking": {
      const song = assertSongLoaded(ctx);
      if (!Array.isArray(cmd.edits) || cmd.edits.length === 0) {
        throw new Error("edit_sticking requires a non-empty edits array");
      }
      ctx.mutateSong((prev) => {
        const nextBars = prev.bars.map((b) => ({
          ...b,
          tuplets: cloneTuplets(b.tuplets) ?? [],
          sticking: b.sticking ? { ...b.sticking } : undefined,
        }));
        for (const raw of cmd.edits!) {
          const barIndex = assertValidBarIndex(raw.barIndex, prev.total);
          const handRaw = raw.hand;
          if (typeof raw.tupletIndex === "number" && Number.isInteger(raw.tupletIndex)) {
            const tups = nextBars[barIndex].tuplets || [];
            const tup = tups[raw.tupletIndex];
            if (!tup) throw new Error(`Invalid tupletIndex ${raw.tupletIndex} in bar ${barIndex}`);
            const slot = Number(raw.slot);
            if (!Number.isInteger(slot) || slot < 0 || slot >= tup.count) {
              throw new Error(`Invalid tuplet slot ${String(raw.slot)}`);
            }
            const hit = tup.hits.find((h) => h.slot === slot);
            if (!hit) throw new Error(`No hit at tuplet slot ${slot}`);
            const targetDrum = typeof raw.drum === "string" && raw.drum ? raw.drum : Object.keys(hit.drums)[0];
            if (!targetDrum || !(targetDrum in hit.drums)) {
              throw new Error(`No matching drum '${String(raw.drum ?? "")}' at tuplet slot ${slot}`);
            }
            if (handRaw === null || handRaw === undefined || handRaw === "") {
              if (hit.sticking) {
                delete hit.sticking[targetDrum];
                if (Object.keys(hit.sticking).length === 0) delete hit.sticking;
              }
            } else if (isValidHand(handRaw)) {
              hit.sticking = { ...(hit.sticking ?? {}), [targetDrum]: handRaw };
            } else {
              throw new Error(`Invalid sticking hand '${String(handRaw)}' (expected R, L, r, l, or null)`);
            }
            continue;
          }

          const drum = String(raw.drum || "");
          const drumIdx = prev.drums.indexOf(drum);
          if (drumIdx < 0) throw new Error(`Unknown drum '${drum}'`);
          const width = barSteps(prev, barIndex);
          const cell = Number(raw.cell);
          if (!Number.isInteger(cell) || cell < 0 || cell >= width) {
            throw new Error(`Invalid cell index ${String(raw.cell)}`);
          }
          const state = prev.grid[drumIdx][barIndex * prev.cellsPerBar + cell] ?? CELL_OFF;
          const tech = nextBars[barIndex].cellTechniques?.[techniqueKey(drum, cell)];
          if (!canHaveSticking(drum, tech)) {
            throw new Error(`Sticking is not allowed on '${drum}'${tech ? ` (${tech})` : ""}`);
          }
          if (state === CELL_OFF && handRaw) {
            throw new Error(`There is no note at (${barIndex}, ${drum}, ${cell}); add it with edit_score_notes (op="cells") first`);
          }
          if (handRaw === null || handRaw === undefined || handRaw === "") {
            nextBars[barIndex].sticking = clearBarStickingAt(nextBars[barIndex].sticking, drum, cell);
          } else if (typeof handRaw === "string" && handRaw.length === 2) {
            const masked = handMask(state, handRaw);
            if (!masked) throw new Error(`Sticking '${handRaw}' does not match cell state ${state}`);
            nextBars[barIndex].sticking = {
              ...(nextBars[barIndex].sticking ?? {}),
              [stickingKey(drum, cell)]: masked,
            };
          } else if (isValidHand(handRaw)) {
            const part: 0 | 1 = raw.part === 1 ? 1 : 0;
            // Set deterministically (not toggle off if same value already set)
            const cur = nextBars[barIndex].sticking?.[stickingKey(drum, cell)];
            if (cur?.[part] !== handRaw) {
              nextBars[barIndex].sticking = toggleBarSticking(
                nextBars[barIndex].sticking,
                drum,
                cell,
                state,
                part,
                handRaw as Hand,
                tech,
              );
            }
          } else {
            throw new Error(`Invalid sticking hand '${String(handRaw)}'`);
          }
        }
        return { ...prev, bars: nextBars };
      }, true);
      return { ok: true, applied: cmd.edits.length };
    }

    case "edit_dynamics": {
      const song = assertSongLoaded(ctx);
      const action = cmd.action;
      const totalCells = song.total * song.cellsPerBar;
      if (action === "clear") {
        ctx.mutateSong((prev) => ({ ...prev, dynamics: [] }), true);
        return { ok: true, dynamicsCount: 0 };
      }
      if (action === "set") {
        const incoming = Array.isArray(cmd.dynamics) ? cmd.dynamics : [];
        const validated: PatternDynamics[] = incoming.map((d) => {
          const normMode = normalizeDynamicsMode(d.mode);
          if (!normMode) {
            throw new Error(`Invalid dynamics mode '${String(d.mode)}'`);
          }
          if (!Number.isInteger(d.start) || d.start < 0 || !Number.isInteger(d.len) || d.len < 1 || d.start + d.len > totalCells) {
            throw new Error(`Invalid dynamics range start=${d.start} len=${d.len}`);
          }
          if (d.rows) {
            for (const r of d.rows) {
              if (!song.drums.includes(r)) throw new Error(`Unknown drum '${r}' in dynamics rows`);
            }
          }
          return { start: d.start, len: d.len, mode: normMode, ...(d.rows?.length ? { rows: [...d.rows] } : {}) };
        });
        ctx.mutateSong((prev) => ({ ...prev, dynamics: validated }), true);
        return { ok: true, dynamicsCount: validated.length };
      }
      const start =
        cmd.startBar !== undefined
          ? assertValidBarIndex(cmd.startBar, song.total, "startBar") * song.cellsPerBar + (cmd.startCell ?? 0)
          : (cmd.startCell ?? 0);
      const len = Number(cmd.len);
      if (!Number.isInteger(start) || start < 0 || !Number.isInteger(len) || len < 1 || start + len > totalCells) {
        throw new Error(`Invalid dynamics span start=${start} len=${len}`);
      }
      const rows = Array.isArray(cmd.rows) && cmd.rows.length > 0 ? cmd.rows : undefined;
      if (rows) {
        for (const r of rows) {
          if (!song.drums.includes(r)) throw new Error(`Unknown drum '${r}' in dynamics rows`);
        }
      }
      if (action === "remove") {
        const probe: PatternDynamics = { start, len, mode: "cresc", ...(rows ? { rows } : {}) };
        let nextCount = 0;
        ctx.mutateSong((prev) => {
          const filtered = (prev.dynamics || []).filter((d) => !normalizeDynamicsOverlap(d, probe));
          nextCount = filtered.length;
          return { ...prev, dynamics: filtered };
        }, true);
        return { ok: true, dynamicsCount: nextCount };
      }
      const normMode = normalizeDynamicsMode(cmd.mode);
      if (!normMode) {
        throw new Error(`edit_dynamics add requires mode="cresc"/"crescendo" or "dim"/"diminuendo"`);
      }
      const nextEntry: PatternDynamics = { start, len, mode: normMode, ...(rows ? { rows } : {}) };
      let nextCount = 0;
      ctx.mutateSong((prev) => {
        const filtered = (prev.dynamics || []).filter((d) => !normalizeDynamicsOverlap(d, nextEntry));
        const nextList = [...filtered, nextEntry].sort((a, b) => a.start - b.start);
        nextCount = nextList.length;
        return { ...prev, dynamics: nextList };
      }, true);
      return { ok: true, dynamicsCount: nextCount };
    }

    case "edit_score_layout": {
      const song = assertSongLoaded(ctx);
      const marks = cmd.sectionMarks;
      const badMark = marks && Object.entries(marks).find(([bar, text]) =>
        !/^[1-9]\d*$/.test(bar) || Number(bar) > song.total || typeof text !== "string");
      if (badMark) throw new Error(`Invalid section mark bar '${badMark[0]}' (expected 1..${song.total} with text)`);
      ctx.mutateSong((prev) => {
        const next = { ...prev };
        if (marks) {
          next.sectionMarks = Object.fromEntries(Object.entries(marks)
            .map(([bar, text]) => [bar, text.trim().slice(0, 24)]).filter(([, text]) => text));
        }
        if (typeof cmd.scoreTitle === "string") next.scoreTitle = cmd.scoreTitle.trim().slice(0, 120);
        if (typeof cmd.subtitle === "string") next.subtitle = cmd.subtitle.trim().slice(0, 120);
        if (typeof cmd.author === "string") next.author = cmd.author.trim().slice(0, 120);
        if (Array.isArray(cmd.systemBreaks)) {
          next.systemBreaks = Array.from(
            new Set(cmd.systemBreaks.filter((b) => Number.isInteger(b) && b >= 1 && b <= prev.total)),
          ).sort((a, b) => a - b);
        }
        if (typeof cmd.toggleSystemBreakBar === "number" && Number.isInteger(cmd.toggleSystemBreakBar)) {
          const b = cmd.toggleSystemBreakBar;
          if (b < 1 || b > prev.total) throw new Error(`Invalid system break bar ${b} (expected 1..${prev.total})`);
          const cur = new Set(next.systemBreaks || []);
          if (cur.has(b)) cur.delete(b);
          else cur.add(b);
          next.systemBreaks = Array.from(cur).sort((a, b2) => a - b2);
        }
        if (cmd.sourceTempo !== undefined) {
          if (cmd.sourceTempo === null) {
            next.sourceTempo = undefined;
          } else {
            const bpm = Number(cmd.sourceTempo.bpm);
            if (!Number.isFinite(bpm) || bpm < 20 || bpm > 360) {
              throw new Error(`Invalid sourceTempo.bpm ${String(cmd.sourceTempo.bpm)}`);
            }
            next.sourceTempo = {
              bpm,
              barBpmOverrides: cmd.sourceTempo.barBpmOverrides ? { ...cmd.sourceTempo.barBpmOverrides } : {},
            };
          }
        }
        if (typeof cmd.trimToDrums === "boolean") {
          next.trimToDrums = cmd.trimToDrums;
        }
        return next;
        // Titles and credits are not in editor snapshots. An Undo step that restores nothing would hide a real one.
      }, Boolean(marks || cmd.systemBreaks || cmd.toggleSystemBreakBar !== undefined || cmd.sourceTempo !== undefined));
      return { ok: true, name: song.name };
    }

    case "set_playback": {
      const hasSettings =
        cmd.playRate !== undefined ||
        cmd.drumVolume !== undefined ||
        cmd.backingVolume !== undefined;
      if (hasSettings) {
        const patch: { playRate?: number; drumVolume?: number; backingVolume?: number } = {};
        if (cmd.playRate !== undefined) {
          if (typeof cmd.playRate !== "number" || !Number.isFinite(cmd.playRate) || cmd.playRate < 0.25 || cmd.playRate > 2.0) {
            throw new Error(`Invalid playRate ${String(cmd.playRate)} (expected 0.25..2.0)`);
          }
          patch.playRate = cmd.playRate;
        }
        if (cmd.drumVolume !== undefined) {
          if (typeof cmd.drumVolume !== "number" || !Number.isFinite(cmd.drumVolume) || cmd.drumVolume < 0 || cmd.drumVolume > 1.5) {
            throw new Error(`Invalid drumVolume ${String(cmd.drumVolume)} (expected 0..1.5)`);
          }
          patch.drumVolume = cmd.drumVolume;
        }
        if (cmd.backingVolume !== undefined) {
          if (typeof cmd.backingVolume !== "number" || !Number.isFinite(cmd.backingVolume) || cmd.backingVolume < 0 || cmd.backingVolume > 1.5) {
            throw new Error(`Invalid backingVolume ${String(cmd.backingVolume)} (expected 0..1.5)`);
          }
          patch.backingVolume = cmd.backingVolume;
        }
        ctx.setPlaybackSettings?.(patch);
      }

      if (cmd.listenFocus !== undefined) {
        if (!LISTEN_FOCUS.includes(cmd.listenFocus)) {
          throw new Error(`Invalid listenFocus '${cmd.listenFocus}' (expected ${LISTEN_FOCUS.filter(Boolean).join(", ")} or "")`);
        }
        ctx.setListenFocus?.(cmd.listenFocus as ListenFocus);
      }

      if (cmd.auditionBar === null && cmd.action === undefined) {
        if (ctx.getPlayback().auditionBar !== null) await ctx.controlPlayback("stop");
        return { ok: true, action: "audition", auditionBar: null };
      }

      if (typeof cmd.auditionBar === "number") {
        const song = assertSongLoaded(ctx);
        const bi = assertValidBarIndex(cmd.auditionBar, song.total, "auditionBar");
        let loopCells: [number, number] | undefined;
        if (cmd.auditionBeat !== undefined) {
          const beats = Math.ceil(barSteps(song, bi) / 4);
          if (!Number.isInteger(cmd.auditionBeat) || cmd.auditionBeat < 1 || cmd.auditionBeat > beats) {
            throw new Error(`Invalid auditionBeat ${String(cmd.auditionBeat)} (expected 1..${beats})`);
          }
          const start = (cmd.auditionBeat - 1) * 4;
          loopCells = [start, Math.min(4, barSteps(song, bi) - start)];
        }
        if (ctx.auditionBar) await ctx.auditionBar(bi, loopCells);
        else await ctx.controlPlayback("play", bi, 0);
        return { ok: true, action: "audition", auditionBar: bi };
      }

      if (cmd.action !== undefined) {
        let resolvedAction = cmd.action;
        if (resolvedAction === "toggle") {
          resolvedAction = ctx.getPlayback().playing ? "pause" : "play";
        }
        if (resolvedAction !== "play" && resolvedAction !== "pause" && resolvedAction !== "stop") {
          throw new Error(`Invalid playback action: ${String(cmd.action)}`);
        }
        if (resolvedAction === "play") {
          assertSongLoaded(ctx);
        }
        await ctx.controlPlayback(resolvedAction, cmd.barIndex, cmd.cellIndex);
        return { ok: true, action: resolvedAction };
      }

      if (!hasSettings && cmd.listenFocus === undefined) {
        throw new Error("set_playback requires action, auditionBar, playRate, drumVolume, backingVolume, or listenFocus");
      }
      return { ok: true, ...(ctx.getPlaybackSettings?.() ?? {}) };
    }

    case "configure_practice": {
      if (cmd.backingStem !== undefined) {
        const stem = cmd.backingStem === "mix" ? "" : cmd.backingStem;
        if (!BACKING_STEMS.includes(stem)) {
          throw new Error(`Unknown stem '${String(cmd.backingStem)}' (expected "" for the full mix, ${BACKING_STEMS.filter(Boolean).join(", ")})`);
        }
        assertSongLoaded(ctx);
        await ctx.selectBackingStem?.(stem);
      }
      if (cmd.loopRange !== undefined) {
        const song = assertSongLoaded(ctx);
        if (cmd.loopRange === null) {
          ctx.mutateSong((prev) => ({ ...prev, loopRange: undefined }), true);
        } else if (
          Array.isArray(cmd.loopRange) &&
          cmd.loopRange.length === 2 &&
          Number.isInteger(cmd.loopRange[0]) &&
          Number.isInteger(cmd.loopRange[1]) &&
          cmd.loopRange[0] >= 0 &&
          cmd.loopRange[1] >= cmd.loopRange[0] &&
          cmd.loopRange[1] < song.total
        ) {
          const nextRange: [number, number] = [cmd.loopRange[0], cmd.loopRange[1]];
          ctx.mutateSong((prev) => ({ ...prev, loopRange: nextRange }), true);
        } else {
          throw new Error(`Invalid loopRange ${String(cmd.loopRange)} (expected [0..${song.total - 1}])`);
        }
      }

      const patch: PracticeOptions = {};
      if (typeof cmd.metronome === "boolean") patch.metronome = cmd.metronome;
      if (typeof cmd.clickLevel === "number" && Number.isFinite(cmd.clickLevel)) {
        patch.clickLevel = Math.max(0, Math.min(1.5, cmd.clickLevel));
      }
      if (cmd.subdivisions === 1 || cmd.subdivisions === 2 || cmd.subdivisions === 3 || cmd.subdivisions === 4) {
        patch.subdivisions = cmd.subdivisions;
      }
      if (Array.isArray(cmd.accents)) patch.accents = cmd.accents;
      if (typeof cmd.countIn === "number" && Number.isInteger(cmd.countIn)) {
        patch.countIn = Math.max(0, Math.min(4, cmd.countIn));
      }
      if (cmd.gap !== undefined) patch.gap = cmd.gap ?? undefined;
      if (cmd.speedLadder !== undefined) patch.speedLadder = cmd.speedLadder ?? undefined;
      if (Array.isArray(cmd.queue)) patch.queue = cmd.queue;
      if (typeof cmd.repeatQueue === "boolean") patch.repeatQueue = cmd.repeatQueue;

      ctx.updatePractice?.(patch, cmd.reset === true);
      return { ok: true, practice: ctx.getPractice?.() ?? patch, loopRange: ctx.getSong()?.loopRange ?? null };
    }

    case "configure_drum_kit": {
      if (cmd.drumKit !== undefined && !isDrumKitId(cmd.drumKit)) {
        throw new Error(`Unknown drum kit '${String(cmd.drumKit)}'`);
      }
      await ctx.configureDrumKit?.({
        ...(cmd.drumKit !== undefined ? { drumKit: cmd.drumKit as DrumKitId } : {}),
        ...(cmd.resetVariants === true ? { resetVariants: true } : {}),
        ...(cmd.drumVariants !== undefined ? { drumVariants: cmd.drumVariants } : {}),
        ...(cmd.drumMix !== undefined ? { drumMix: sanitizeDrumMix(cmd.drumMix) } : {}),
        ...(cmd.previewDrum !== undefined
          ? {
              previewDrum: {
                drum: cmd.previewDrum.drum,
                layer: cmd.previewDrum.layer,
                technique: cmd.previewDrum.technique as DrumTechnique | undefined,
              },
            }
          : {}),
        ...(cmd.previewKitGroove === true ? { previewKitGroove: true } : {}),
      });
      return { ok: true, sound: ctx.getSoundSettings?.() ?? null };
    }

    case "control_workbench_view": {
      ctx.controlView?.({
        ...(typeof cmd.showNotation === "boolean" ? { showNotation: cmd.showNotation } : {}),
        ...(typeof cmd.naturalSpacing === "boolean" ? { naturalSpacing: cmd.naturalSpacing } : {}),
        ...(typeof cmd.showSource === "boolean" ? { showSource: cmd.showSource } : {}),
        ...(typeof cmd.showDrumLabels === "boolean" ? { showDrumLabels: cmd.showDrumLabels } : {}),
        ...(cmd.barsPerRow !== undefined ? { barsPerRow: cmd.barsPerRow } : {}),
        ...(cmd.cursorStep !== undefined ? { cursorStep: cmd.cursorStep } : {}),
        ...(typeof cmd.sidebarOpen === "boolean" ? { sidebarOpen: cmd.sidebarOpen } : {}),
        ...(typeof cmd.agentDockOpen === "boolean" ? { agentDockOpen: cmd.agentDockOpen } : {}),
        ...(typeof cmd.themeName === "string" ? { themeName: cmd.themeName } : {}),
        ...(typeof cmd.lang === "string" ? { lang: cmd.lang } : {}),
        ...(cmd.selectCell !== undefined ? { selectCell: cmd.selectCell } : {}),
        ...(cmd.goHome === true ? { goHome: true } : {}),
        ...(cmd.openModal !== undefined ? { openModal: cmd.openModal } : {}),
      });
      return { ok: true, view: ctx.getViewState?.() ?? null };
    }

    case "save_current_song": {
      const song = assertSongLoaded(ctx);
      const ok = await ctx.persistCurrentSong();
      if (!ok) {
        throw new Error(`Failed to save song '${song.name}'`);
      }
      return { ok: true, name: song.name };
    }

    case "undo_editor": {
      assertSongLoaded(ctx);
      ctx.undo();
      return { ok: true };
    }

    case "redo_editor": {
      assertSongLoaded(ctx);
      ctx.redo();
      return { ok: true };
    }

    default: {
      throw new Error(`Unsupported workbench command: ${String((cmd as { type?: unknown }).type)}`);
    }
  }
}
