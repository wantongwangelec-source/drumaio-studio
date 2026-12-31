import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CellState } from "../../drummer-shared/types/pattern";
import type { SongPayload } from "../api/client";
import type { WorkbenchCommand } from "../ui-overlay/types";
import { executeWorkbenchCommand, type WorkbenchCommandContext } from "./commandBus";

const DRUMS = ["Hi-Hat Closed", "Snare", "Kick"];
let song: SongPayload;
let ctx: WorkbenchCommandContext;
let history: SongPayload[];

const run = (cmd: Partial<WorkbenchCommand>) =>
  executeWorkbenchCommand({ requestId: "r", ...cmd } as WorkbenchCommand, ctx);
const at = (drum: string, bar: number, cell: number) => song.grid[song.drums.indexOf(drum)][bar * 16 + cell];

beforeEach(() => {
  history = [];
  song = {
    name: "Live", drums: DRUMS, grid: DRUMS.map(() => Array<CellState>(32).fill(0)), total: 2, ts: 4, meter: [4, 4],
    cellsPerBar: 16, bpm: 120, offsetMs: 0, barBpm: {}, bars: [{ bar: 1, imgBar: 0 }, { bar: 2, imgBar: 0 }],
    dynamics: [], systemBreaks: [], hasAudio: true, hasVideo: false, hasFullScore: false, warnings: [],
    scoreTitle: "", subtitle: "", author: "",
  };
  song.grid[1][4] = 1;
  ctx = {
    getSong: () => song, getDirty: () => true, getSelectedCell: () => null, getMarquee: () => null,
    getPlayback: () => ({ playing: true, barIndex: 0, cellIndex: 0, auditionBar: 0 }),
    getLang: () => "en", getThemeName: () => "Light",
    loadSongByName: vi.fn(async () => {}),
    mutateSong: (update) => { const next = update(song); history.push(song); song = next; },
    controlPlayback: vi.fn(), persistCurrentSong: async () => true, undo: () => {}, redo: () => {},
  };
});

describe("commands never report work they did not do", () => {
  it("rejects open_song when the song did not open", async () => {
    await expect(run({ type: "open_song", name: "Other" })).rejects.toThrow(/Other/);
    await expect(run({ type: "open_song", name: "Live" })).resolves.toEqual({ ok: true, name: "Live" });
  });

  it("rejects techniques and sticking on empty cells before touching history", async () => {
    await expect(run({ type: "edit_techniques", edits: [{ barIndex: 0, drum: "Snare", cell: 5, technique: "snare-rimshot" }] }))
      .rejects.toThrow(/no note/i);
    await expect(run({ type: "edit_sticking", edits: [{ barIndex: 0, drum: "Snare", cell: 5, hand: "R" }] }))
      .rejects.toThrow(/no note/i);
    expect(history).toHaveLength(0);
    await run({ type: "edit_techniques", edits: [{ barIndex: 0, drum: "Snare", cell: 4, technique: "snare-rimshot" }] });
    expect(song.bars[0].cellTechniques).toEqual({ "Snare:4": "snare-rimshot" });
  });

  it("refuses reflow:false because meter changes always keep the music in place", async () => {
    await expect(run({ type: "edit_bar_meter", meter: [3, 4], reflow: false })).rejects.toThrow(/reflow/);
  });

  it("ends an audition with auditionBar null", async () => {
    await expect(run({ type: "set_playback", auditionBar: null })).resolves.toMatchObject({ ok: true });
    expect(ctx.controlPlayback).toHaveBeenCalledWith("stop");
  });

  it("only accepts stems the separator can produce and surfaces a missing stem", async () => {
    const selectStem = vi.fn(async (stem: string) => { if (stem === "kick") throw new Error("not separated"); });
    ctx.selectBackingStem = selectStem;
    await expect(run({ type: "configure_practice", backingStem: "vocals" })).rejects.toThrow(/vocals/);
    await expect(run({ type: "configure_practice", backingStem: "kick" })).rejects.toThrow(/not separated/);
    await run({ type: "configure_practice", backingStem: "no_drums" });
    expect(selectStem).toHaveBeenLastCalledWith("no_drums");
  });
});

describe("edit_tuplet keeps notes and produces a savable bar", () => {
  const hits = [{ slot: 0, drums: { Snare: 1 as const } }];
  it.each([
    [{ hits: [{ slot: 3, drums: { Snare: 1 } }] }, /slot/],
    [{ hits: [{ slot: 0, drums: { Cowbell: 1 } }] }, /Cowbell/],
    [{ hits: [{ slot: 0, drums: { Snare: 9 } }] }, /Snare/],
    [{ hits: [{ slot: 1, drums: { Snare: 1 } }, { slot: 1, drums: { Kick: 1 } }] }, /slot/],
    [{ rows: ["Kick"], hits }, /rows/],
    [{ hits: [{ slot: 0, drums: {} }] }, /drum/],
  ])("rejects invalid hits %#", async (extra, message) => {
    await expect(run({ type: "edit_tuplet", barIndex: 0, start: 8, len: 4, count: 3, ...extra } as Partial<WorkbenchCommand>))
      .rejects.toThrow(message as RegExp);
    expect(history).toHaveLength(0);
  });

  it("refuses a time overlap on other rows instead of deleting that tuplet", async () => {
    await run({ type: "edit_tuplet", barIndex: 0, start: 8, len: 4, count: 3, rows: ["Snare"], hits });
    await expect(run({ type: "edit_tuplet", barIndex: 0, start: 8, len: 4, count: 5, rows: ["Kick"], hits: [] }))
      .rejects.toThrow(/overlap/i);
    expect(song.bars[0].tuplets).toHaveLength(1);
  });

  it("requires explicit hits before replacing a tuplet that has notes", async () => {
    await run({ type: "edit_tuplet", barIndex: 0, start: 8, len: 4, count: 3, hits });
    await expect(run({ type: "edit_tuplet", barIndex: 0, start: 8, len: 4, count: 5 })).rejects.toThrow(/hits/);
    await run({ type: "edit_tuplet", barIndex: 0, start: 8, len: 4, count: 5, hits });
    expect(song.bars[0].tuplets?.[0].count).toBe(5);
  });

  it("reports how many strokes moved when a tuplet is flattened", async () => {
    await run({ type: "edit_tuplet", barIndex: 0, start: 8, len: 4, count: 3,
      hits: [...hits, { slot: 1, drums: { Snare: 1 } }] });
    await expect(run({ type: "edit_tuplet", barIndex: 0, start: 8, len: 4, count: 0, restoreNotes: true }))
      .resolves.toMatchObject({ movedStrokes: 1 });
  });
});

describe("score tools work on the live score", () => {
  it("returns the unsaved score", async () => {
    song.grid[1][5] = 2;
    const live = await run({ type: "get_live_song" }) as { grid: number[][]; dirty: boolean };
    expect(live.grid[1][5]).toBe(2);
    expect(live.dirty).toBe(true);
  });

  it("applies fresh fixes as one undoable edit and refuses stale fix IDs", async () => {
    song.grid[0][4] = 1;
    const finding = { id: "hands:1:1/1", code: "hands", severity: "error", bar: 1, q: "1/1", drums: [], message: { zh: "", en: "" },
      fix: { cells: [{ barIndex: 0, drum: "Hi-Hat Closed", cell: 4, state: 0 }], techniques: [] } };
    ctx.scoreTool = vi.fn(async () => ({ ok: true, findings: [finding], summary: { error: 1, warning: 0, info: 0 } }));
    await expect(run({ type: "score_tool", action: "check", applyFixes: ["gone"] })).rejects.toThrow(/gone/);
    expect(history).toHaveLength(0);
    await run({ type: "score_tool", action: "check", applyFixes: [finding.id] });
    expect(at("Hi-Hat Closed", 0, 4)).toBe(0);
    expect(history).toHaveLength(1);
  });

  it("does not raise audio reports the user rejected", async () => {
    song.audioReview = { "missing:Snare:1:9": "kept" };
    ctx.scoreTool = vi.fn(async () => ({ ok: true, timing: {}, families: { snare: { matched: 1, written: 1, extra: [],
      missing: [{ bar: 1, cell: 9, sec: 1, drum: "Snare" }, { bar: 2, cell: 9, sec: 3, drum: "Snare" }] } } }));
    const out = await run({ type: "score_tool", action: "audio" }) as { judged: number; families: { snare: { missing: Array<{ bar: number }> } } };
    expect(out.judged).toBe(1);
    expect(out.families.snare.missing.map((m) => m.bar)).toEqual([2]);
  });

  it("records an Agent judgement only for a stroke in the state it describes", async () => {
    await run({ type: "judge_strokes", items: [{ kind: "extra", drum: "Snare", bar: 1, cell: 4 }] });
    expect(song.audioReview).toEqual({ "extra:Snare:1:4": "agent" });
    await expect(run({ type: "judge_strokes", items: [{ kind: "missing", drum: "Snare", bar: 1, cell: 4 }] })).rejects.toThrow(/written/);
    expect(history).toHaveLength(1);
  });

  it("writes sticking and simplification only when asked", async () => {
    ctx.scoreTool = vi.fn(async (action: string) => action === "sticking"
      ? { ok: true, playable: true, unplayableBars: [], edits: [{ barIndex: 0, drum: "Snare", cell: 4, hand: "L" }] }
      : { ok: true, cells: [{ barIndex: 0, drum: "Snare", cell: 4, state: 0 }], tupletHits: [], counts: { ghosts: 1 } });
    await run({ type: "score_tool", action: "sticking", startBar: 1, endBar: 1 });
    expect(history).toHaveLength(0);
    await run({ type: "score_tool", action: "sticking", startBar: 1, endBar: 1, apply: true });
    expect(song.bars[0].sticking).toEqual({ "Snare:4": "L" });
    await run({ type: "score_tool", action: "simplify", options: ["ghosts"], apply: true });
    expect(at("Snare", 0, 4)).toBe(0);
    expect(history).toHaveLength(2);
  });

  it("tracks layers, reports later changes and shows one to the user", async () => {
    ctx.setLayerView = vi.fn();
    await run({ type: "review_layers", done: ["skeleton"], show: "timeline", solo: true });
    expect(ctx.setLayerView).toHaveBeenCalledWith("timeline", true);
    song.grid[2][0] = 1;
    const { layers } = await run({ type: "review_layers" }) as { layers: Array<{ layer: string; done: boolean; changed: boolean }> };
    expect(layers[0]).toMatchObject({ layer: "skeleton", done: true, changed: true });
    await expect(run({ type: "review_layers", done: ["bass"] })).rejects.toThrow(/bass/);
  });

  it("auditions one beat and rejects a beat outside the bar", async () => {
    ctx.auditionBar = vi.fn();
    await run({ type: "set_playback", auditionBar: 1, auditionBeat: 3 });
    expect(ctx.auditionBar).toHaveBeenCalledWith(1, [8, 4]);
    await expect(run({ type: "set_playback", auditionBar: 1, auditionBeat: 5 })).rejects.toThrow(/1\.\.4/);
  });

  it("sets and clears rehearsal marks", async () => {
    await run({ type: "edit_score_layout", sectionMarks: { "1": "A", "2": " B " } });
    expect(song.sectionMarks).toEqual({ "1": "A", "2": "B" });
    await expect(run({ type: "edit_score_layout", sectionMarks: { "7": "X" } })).rejects.toThrow(/7/);
  });
});
