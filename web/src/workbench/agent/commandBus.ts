import { CELL_OFF, type CellState, type PatternTuplet, type TupletHitKind } from "../../drummer-shared/types/pattern";
import {
  findCoveringTuplet,
  hasLossyTupletSourceStates,
  migrateRangeGridToTuplet,
  tupletRangeOf,
} from "../../drummer-shared/utils/specialNotes";
import type { MarqueeRange } from "../../drummer-shared/components/DrumGrid/DrumGrid";
import type { SongPayload } from "../api/client";
import type { PlaybackState } from "../audio/engine";
import { deleteBarAt, insertBarAfter } from "../editor/history";
import type { Lang } from "../i18n";
import type { WorkbenchCommand } from "../ui-overlay/types";

export interface WorkbenchCommandContext {
  getSong: () => SongPayload | null;
  getDirty: () => boolean;
  getSelectedCell: () => { bar: number; drum: number; cell: number } | null;
  getMarquee: () => MarqueeRange | null;
  getPlayback: () => PlaybackState;
  getLang: () => Lang;
  getThemeName: () => string;
  getNaturalSpacing?: () => boolean;
  loadSongByName: (name: string, skipDirtyPrompt?: boolean) => Promise<void>;
  mutateSong: (updater: (prev: SongPayload) => SongPayload, pushHistory?: boolean) => void;
  controlPlayback: (
    action: "play" | "pause" | "stop",
    barIndex?: number,
    cellIndex?: number,
  ) => void | Promise<void>;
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
      return {
        hasSong: Boolean(song),
        song: song
          ? {
              name: song.name,
              total: song.total,
              bpm: song.bpm,
              ts: song.ts,
              cellsPerBar: song.cellsPerBar,
              offsetMs: song.offsetMs,
              grooveFeel: song.grooveFeel || "straight",
              drums: song.drums,
              barBpm: song.barBpm,
              bars: song.bars,
              reviewStatus: song.reviewStatus,
              warnings: song.warnings,
            }
          : null,
        dirty: ctx.getDirty(),
        selectedCell: ctx.getSelectedCell(),
        marquee: ctx.getMarquee(),
        playback: ctx.getPlayback(),
        lang: ctx.getLang(),
        themeName: ctx.getThemeName(),
        naturalSpacing: ctx.getNaturalSpacing ? ctx.getNaturalSpacing() : false,
      };
    }

    case "open_song": {
      if (typeof cmd.name !== "string" || cmd.name.trim() === "") {
        throw new Error("open_song requires a non-empty song name");
      }
      await ctx.loadSongByName(cmd.name);
      return { ok: true, name: ctx.getSong()?.name ?? cmd.name };
    }

    case "edit_cells": {
      const song = assertSongLoaded(ctx);
      const barIndex = assertValidBarIndex(cmd.barIndex, song.total);
      if (!Array.isArray(cmd.edits)) {
        throw new Error("edit_cells requires an edits array");
      }

      const tuplets = song.bars[barIndex]?.tuplets;
      const resolvedEdits: Array<{ drumIdx: number; cell: number; state: CellState }> = [];

      for (const edit of cmd.edits) {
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
          edit.cell >= song.cellsPerBar
        ) {
          throw new Error(
            `Invalid cell index ${String(edit.cell)} (expected 0..${song.cellsPerBar - 1})`,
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
        if (findCoveringTuplet(tuplets, edit.cell, edit.drum, song.cellsPerBar)) {
          throw new Error(
            `Cell (${barIndex}, ${edit.drum}, ${edit.cell}) is covered by a tuplet overlay`,
          );
        }
        resolvedEdits.push({
          drumIdx,
          cell: edit.cell,
          state: edit.state as CellState,
        });
      }

      if (resolvedEdits.length > 0) {
        ctx.mutateSong((prev) => {
          const nextGrid = prev.grid.map((row) => [...row]);
          for (const item of resolvedEdits) {
            nextGrid[item.drumIdx][barIndex * prev.cellsPerBar + item.cell] = item.state;
          }
          return { ...prev, grid: nextGrid };
        }, true);
      }

      return { ok: true, applied: resolvedEdits.length };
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
      const cpb = song.cellsPerBar;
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

      if (
        count >= 2 &&
        !Array.isArray(cmd.hits) &&
        hasLossyTupletSourceStates(song.grid, song.drums, barIndex, start, len, rows, cpb)
      ) {
        throw new Error("Range contains 32nd/flam/roll notes that cannot losslessly convert to a tuplet");
      }

      ctx.mutateSong((prev) => {
        const nextGrid = prev.grid.map((r) => [...r]);
        const filtered = (prev.bars[barIndex]?.tuplets || []).filter((t) => {
          const r = tupletRangeOf(t, prev.cellsPerBar);
          return !(r && r.start < start + len && start < r.start + r.len);
        });

        if (count >= 2) {
          let nextTuplet: PatternTuplet;
          if (Array.isArray(cmd.hits)) {
            nextTuplet = {
              start,
              len,
              count,
              ...(rows ? { rows } : {}),
              hits: cmd.hits.map((h) => ({
                slot: Number(h.slot),
                drums: { ...(h.drums as Record<string, TupletHitKind>) },
              })),
            };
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

      return { ok: true, barIndex, start, len, count };
    }

    case "set_playback": {
      if (cmd.action !== "play" && cmd.action !== "pause" && cmd.action !== "stop") {
        throw new Error(`Invalid playback action: ${String(cmd.action)}`);
      }
      if (cmd.action === "play") {
        assertSongLoaded(ctx);
      }
      await ctx.controlPlayback(cmd.action, cmd.barIndex, cmd.cellIndex);
      return { ok: true, action: cmd.action };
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

    default:
      throw new Error(`Unknown workbench command: ${String((cmd as { type?: unknown }).type)}`);
  }
}
