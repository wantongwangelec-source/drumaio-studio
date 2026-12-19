import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { evaluateExpression, evalBoolean } from "./expression";
import {
  applyOverlayThemeTokens,
  clearOverlayThemeTokens,
  OverlayErrorBoundary,
  OverlaySlot,
} from "./OverlayRenderer";
import type { WorkspaceUISpec, WorkbenchCommand } from "./types";
import {
  executeWorkbenchCommand,
  type WorkbenchCommandContext,
} from "../agent/commandBus";
import { cellOffsetInBeats } from "../audio/engine";
import {
  BoundedHistory,
  cloneSnapshot,
  type EditorSnapshot,
} from "../editor/history";
import type { SongPayload } from "../api/client";
import { CELL_ACCENT, CELL_NORMAL, CELL_OFF, type CellState } from "../../drummer-shared/types/pattern";

function makeBaseSpec(overrides: Partial<WorkspaceUISpec> = {}): WorkspaceUISpec {
  return {
    schemaVersion: 1,
    density: "default",
    themeTokens: {},
    slots: {
      "topbar.extra": { nodeIds: [], hiddenControls: [] },
      "toolbar.extra": { nodeIds: [], hiddenControls: [] },
      "workspace.top": { nodeIds: [], hiddenControls: [] },
      "rightDock.widgets": { nodeIds: [], hiddenControls: [] },
    },
    nodes: {},
    state: {},
    computed: {},
    shortcuts: {},
    macros: {},
    widgets: {},
    ...overrides,
  };
}

function makeTestSong(overrides: Partial<SongPayload> = {}): SongPayload {
  const cpb = 16;
  const total = 2;
  const drums = ["Snare", "Kick"];
  return {
    name: "TestSong",
    drums,
    grid: [
      Array<CellState>(total * cpb).fill(CELL_OFF),
      Array<CellState>(total * cpb).fill(CELL_OFF),
    ],
    total,
    ts: 4,
    meter: [4, 4],
    cellsPerBar: cpb,
    bpm: 120,
    offsetMs: 0,
    barBpm: {},
    bars: [
      { bar: 1, imgBar: 1, tuplets: [] },
      { bar: 2, imgBar: 2, tuplets: [] },
    ],
    dynamics: [],
    systemBreaks: [],
    hasAudio: true,
    hasVideo: false,
    hasFullScore: false,
    warnings: [],
    scoreTitle: "Test Song",
    subtitle: "",
    author: "",
    ...overrides,
  };
}

describe("Track D1: Safe Expression Evaluator (expression.ts)", () => {
  const scope = {
    song: { bpm: 128, total: 8, name: "Groove \"A\"" },
    state: { count: 3, enabled: true, empty: null, missing: undefined },
    computed: { tempoLabel: "128 BPM" },
    selectedCell: { bar: 2, drum: 0, cell: 4 },
    items: ["a", "b", "c"],
  };

  it("evaluates literals, identifiers, and dotted member access", () => {
    expect(evaluateExpression("42", scope)).toBe(42);
    expect(evaluateExpression("3.14", scope)).toBe(3.14);
    expect(evaluateExpression("'hello\\nworld'", scope)).toBe("hello\nworld");
    expect(evaluateExpression('"quoted \\"ok\\""', scope)).toBe('quoted "ok"');
    expect(evaluateExpression("true", scope)).toBe(true);
    expect(evaluateExpression("false", scope)).toBe(false);
    expect(evaluateExpression("null", scope)).toBeNull();
    expect(evaluateExpression("undefined", scope)).toBeUndefined();
    expect(evaluateExpression("song.bpm", scope)).toBe(128);
    expect(evaluateExpression("state.count", scope)).toBe(3);
    expect(evaluateExpression("computed.tempoLabel", scope)).toBe("128 BPM");
    expect(evaluateExpression("selectedCell.bar", scope)).toBe(2);
    expect(evaluateExpression("items.length", scope)).toBe(3);
  });

  it("evaluates arithmetic, comparison, logical, unary, ternary, and parentheses with precedence", () => {
    expect(evaluateExpression("1 + 2 * 3", scope)).toBe(7);
    expect(evaluateExpression("(1 + 2) * 3", scope)).toBe(9);
    expect(evaluateExpression("10 - 3 - 2", scope)).toBe(5);
    expect(evaluateExpression("10 % 3", scope)).toBe(1);
    expect(evaluateExpression("-state.count + +5", scope)).toBe(2);
    expect(evaluateExpression("!state.enabled", scope)).toBe(false);
    expect(evaluateExpression("!!state.count", scope)).toBe(true);
    expect(evaluateExpression("song.bpm + ' BPM'", scope)).toBe("128 BPM");
    expect(evaluateExpression("song.bpm >= 120 && state.count === 3", scope)).toBe(true);
    expect(evaluateExpression("song.bpm < 100 || state.enabled", scope)).toBe(true);
    expect(evaluateExpression("state.empty == undefined", scope)).toBe(true);
    expect(evaluateExpression("state.empty === undefined", scope)).toBe(false);
    expect(evaluateExpression("state.empty !== null", scope)).toBe(false);
    expect(evaluateExpression("song.bpm > 120 ? 'fast' : 'slow'", scope)).toBe("fast");
    expect(evalBoolean("song.bpm > 120 && selectedCell.bar === 2", scope)).toBe(true);
    expect(evalBoolean("song.bpm < 100", scope)).toBe(false);
  });

  it("short-circuits logical &&, ||, and ternary branches", () => {
    const partialScope = { flag: false, obj: null as null | { x: number } };
    expect(evaluateExpression("obj && obj.x", partialScope)).toBeNull();
    expect(evaluateExpression("flag ? obj.x : 99", partialScope)).toBe(99);
    expect(evaluateExpression("true || obj.x", partialScope)).toBe(true);
  });

  it("strictly blocks __proto__, constructor, prototype, and function calls", () => {
    expect(evaluateExpression("__proto__", scope)).toBeUndefined();
    expect(evaluateExpression("constructor", scope)).toBeUndefined();
    expect(evaluateExpression("prototype", scope)).toBeUndefined();
    expect(evaluateExpression("song.__proto__", scope)).toBeUndefined();
    expect(evaluateExpression("song.constructor", scope)).toBeUndefined();
    expect(evaluateExpression("song.prototype", scope)).toBeUndefined();
    expect(evaluateExpression("items.constructor", scope)).toBeUndefined();
    expect(evaluateExpression("alert(1)", scope)).toBeUndefined();
    expect(evaluateExpression("song.name.toUpperCase()", scope)).toBeUndefined();
    expect(evaluateExpression("1 + * 2", scope)).toBeUndefined();

    expect(() => evaluateExpression("song.constructor", scope, { strict: true })).toThrow();
    expect(() => evaluateExpression("song.__proto__", scope, { strict: true })).toThrow();
    expect(() => evaluateExpression("song.prototype", scope, { strict: true })).toThrow();
    expect(() => evaluateExpression("foo(1, 2)", scope, { strict: true })).toThrow();
    expect(() => evaluateExpression("1 + * 2", scope, { strict: true })).toThrow();
  });
});

describe("Track D2: OverlayRenderer (L1 Tokens, L2 Nodes/Cycles, ErrorBoundary, L3 Sandboxed Widget)", () => {
  afterEach(() => {
    clearOverlayThemeTokens(["--wb-accent", "--wb-bg-custom", "--wb-old"]);
  });

  it("applies valid --* CSS tokens and cleans up stale keys", () => {
    const active1 = applyOverlayThemeTokens(
      {
        "--wb-accent": "#ff79c6",
        "--wb-old": "10px",
        "invalid-no-prefix": "red",
      },
      [],
    );
    expect(active1).toEqual(["--wb-accent", "--wb-old"]);
    expect(document.documentElement.style.getPropertyValue("--wb-accent")).toBe("#ff79c6");
    expect(document.documentElement.style.getPropertyValue("--wb-old")).toBe("10px");
    expect(document.documentElement.style.getPropertyValue("invalid-no-prefix")).toBe("");

    const active2 = applyOverlayThemeTokens(
      {
        "--wb-accent": "#50fa7b",
        "--wb-bg-custom": "#111222",
      },
      active1,
    );
    expect(active2).toEqual(["--wb-accent", "--wb-bg-custom"]);
    expect(document.documentElement.style.getPropertyValue("--wb-accent")).toBe("#50fa7b");
    expect(document.documentElement.style.getPropertyValue("--wb-old")).toBe("");

    clearOverlayThemeTokens(active2);
    expect(document.documentElement.style.getPropertyValue("--wb-accent")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--wb-bg-custom")).toBe("");
  });

  it("renders L2 nodes, interpolations, computed values, visibleWhen, and handles interactive controls", () => {
    const onDispatchAction = vi.fn();
    const onRunMacro = vi.fn();
    const onUpdateState = vi.fn();

    const spec = makeBaseSpec({
      state: { showPanel: true, practiceMode: false, swingPct: 55 },
      computed: { tempoLabel: "song.bpm + ' BPM'" },
      slots: {
        "topbar.extra": { nodeIds: [], hiddenControls: [] },
        "toolbar.extra": { nodeIds: [], hiddenControls: [] },
        "workspace.top": { nodeIds: ["panel1", "hiddenNode"], hiddenControls: [] },
        "rightDock.widgets": { nodeIds: [], hiddenControls: [] },
      },
      nodes: {
        panel1: {
          id: "panel1",
          type: "panel",
          label: "Practice Bar",
          visibleWhen: "state.showPanel",
          children: ["row1"],
        },
        row1: {
          id: "row1",
          type: "row",
          children: ["badge1", "metric1", "btnMacro", "btnAction", "toggle1", "slider1"],
        },
        badge1: {
          id: "badge1",
          type: "badge",
          text: "{{computed.tempoLabel}}",
        },
        metric1: {
          id: "metric1",
          type: "metric",
          label: "Bars",
          text: "{{song.total}}",
        },
        btnMacro: {
          id: "btnMacro",
          type: "button",
          label: "Run Groove Macro",
          macroId: "groove_macro",
        },
        btnAction: {
          id: "btnAction",
          type: "button",
          label: "Save Now",
          action: "save_current_song",
          actionArgs: { force: true },
        },
        toggle1: {
          id: "toggle1",
          type: "toggle",
          label: "Practice",
          bindState: "practiceMode",
        },
        slider1: {
          id: "slider1",
          type: "slider",
          label: "Swing",
          bindState: "swingPct",
          props: { min: 50, max: 75, step: 1 },
        },
        hiddenNode: {
          id: "hiddenNode",
          type: "text",
          text: "Should not appear",
          visibleWhen: "song.bpm > 999",
        },
      },
    });

    render(
      <OverlaySlot
        slot="workspace.top"
        spec={spec}
        scope={{ song: { bpm: 124, total: 16 } }}
        lang="en"
        onDispatchAction={onDispatchAction}
        onRunMacro={onRunMacro}
        onUpdateState={onUpdateState}
      />,
    );

    expect(screen.getByText("Practice Bar")).toBeInTheDocument();
    expect(screen.getByText("124 BPM")).toBeInTheDocument();
    expect(screen.getByText("16")).toBeInTheDocument();
    expect(screen.queryByText("Should not appear")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Run Groove Macro" }));
    expect(onRunMacro).toHaveBeenCalledWith("groove_macro");

    fireEvent.click(screen.getByRole("button", { name: "Save Now" }));
    expect(onDispatchAction).toHaveBeenCalledWith("save_current_song", { force: true });

    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);
    expect(onUpdateState).toHaveBeenCalledWith("practiceMode", true);

    const slider = screen.getByRole("slider");
    fireEvent.change(slider, { target: { value: "62" } });
    expect(onUpdateState).toHaveBeenCalledWith("swingPct", 62);
  });

  it("prevents stack overflow on cyclic node children references", () => {
    const spec = makeBaseSpec({
      slots: {
        "topbar.extra": { nodeIds: ["nodeA"], hiddenControls: [] },
        "toolbar.extra": { nodeIds: [], hiddenControls: [] },
        "workspace.top": { nodeIds: [], hiddenControls: [] },
        "rightDock.widgets": { nodeIds: [], hiddenControls: [] },
      },
      nodes: {
        nodeA: { id: "nodeA", type: "column", children: ["nodeB", "leafText"] },
        nodeB: { id: "nodeB", type: "row", children: ["nodeA"] },
        leafText: { id: "leafText", type: "text", text: "Safe Leaf" },
      },
    });

    render(<OverlaySlot slot="topbar.extra" spec={spec} scope={{}} lang="en" />);
    expect(screen.getByText("Safe Leaf")).toBeInTheDocument();
  });

  it("catches render errors in OverlayErrorBoundary without crashing parent and exposes rollback/reset", () => {
    const spyErr = vi.spyOn(console, "error").mockImplementation(() => {});
    const onRollback = vi.fn();
    const onResetSafe = vi.fn();

    const Boom: React.FC = () => {
      throw new Error("Widget render explosion");
    };

    render(
      <div>
        <span>Parent Workbench Alive</span>
        <OverlayErrorBoundary onRollback={onRollback} onResetSafe={onResetSafe}>
          <Boom />
        </OverlayErrorBoundary>
      </div>,
    );

    expect(screen.getByText("Parent Workbench Alive")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Widget render explosion");

    const rollbackBtn = screen.getByRole("button", { name: /rollback/i });
    fireEvent.click(rollbackBtn);
    expect(onRollback).toHaveBeenCalledTimes(1);

    spyErr.mockRestore();
  });

  it("renders L3 widgets in sandboxed iframe WITHOUT allow-same-origin and handles postMessage from iframe source only", () => {
    const onDispatchAction = vi.fn();
    const onRunMacro = vi.fn();

    const spec = makeBaseSpec({
      widgets: {
        w1: {
          id: "w1",
          title: "Metronome Widget",
          slot: "rightDock.widgets",
          html: "<div id='w'>Hello Widget</div><script>/* widget */</script>",
          height: 180,
        },
      },
    });

    const { container } = render(
      <OverlaySlot
        slot="rightDock.widgets"
        spec={spec}
        scope={{}}
        lang="en"
        onDispatchAction={onDispatchAction}
        onRunMacro={onRunMacro}
      />,
    );

    const iframe = container.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe).not.toBeNull();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");

    const srcDoc = iframe.getAttribute("srcdoc") || "";
    expect(srcDoc).toContain("Content-Security-Policy");
    expect(srcDoc).toContain("default-src 'none'");
    expect(srcDoc).toContain("Hello Widget");

    // Message from unrelated source should be ignored
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          data: { type: "widget:dispatch", action: "set_tempo", args: { bpm: 180 } },
        }),
      );
    });
    expect(onDispatchAction).not.toHaveBeenCalled();

    // Message from iframe.contentWindow should be dispatched
    const fakeWindow = {} as Window;
    Object.defineProperty(iframe, "contentWindow", { value: fakeWindow, configurable: true });

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWindow,
          data: { type: "widget:dispatch", action: "set_tempo", args: { bpm: 145 } },
        }),
      );
    });
    expect(onDispatchAction).toHaveBeenCalledWith("set_tempo", { bpm: 145 });

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWindow,
          data: { type: "widget:dispatch", macroId: "fill_1" },
        }),
      );
    });
    expect(onRunMacro).toHaveBeenCalledWith("fill_1");
  });
});

describe("Track D3: Workbench Command Bus (commandBus.ts)", () => {
  let song: SongPayload | null;
  let history: BoundedHistory<EditorSnapshot>;
  let dirty: boolean;
  let loadSongByNameMock: ReturnType<typeof vi.fn>;
  let controlPlaybackMock: ReturnType<typeof vi.fn>;
  let persistCurrentSongMock: ReturnType<typeof vi.fn>;
  let ctx: WorkbenchCommandContext;

  function makeSnap(s: SongPayload): EditorSnapshot {
    return cloneSnapshot({
      grid: s.grid,
      total: s.total,
      bpm: s.bpm,
      offsetMs: s.offsetMs,
      meter: s.meter,
      cellsPerBar: s.cellsPerBar,
      barBpm: s.barBpm,
      bars: s.bars,
      dynamics: s.dynamics,
      systemBreaks: s.systemBreaks,
    });
  }

  beforeEach(() => {
    song = makeTestSong({
      bars: [
        {
          bar: 1,
          imgBar: 1,
          tuplets: [
            {
              start: 4,
              len: 4,
              count: 3,
              rows: ["Snare"],
              hits: [{ slot: 0, drums: { Snare: 1 } }],
            },
          ],
        },
        { bar: 2, imgBar: 2, tuplets: [] },
      ],
    });
    history = new BoundedHistory<EditorSnapshot>(80);
    dirty = false;
    loadSongByNameMock = vi.fn(async (name: string) => {
      song = makeTestSong({ name });
      history.clear();
      dirty = false;
    });
    controlPlaybackMock = vi.fn();
    persistCurrentSongMock = vi.fn(async () => {
      dirty = false;
      return true;
    });

    ctx = {
      getSong: () => song,
      getDirty: () => dirty,
      getSelectedCell: () => ({ bar: 0, drum: 0, cell: 2 }),
      getMarquee: () => null,
      getPlayback: () => ({ playing: false, barIndex: 0, cellIndex: 0, auditionBar: null }),
      getLang: () => "en",
      getThemeName: () => "Dracula",
      loadSongByName: loadSongByNameMock,
      mutateSong: (updater, pushHistory = true) => {
        if (!song) return;
        const next = updater(song);
        if (next === song) return;
        if (pushHistory) history.push(makeSnap(song));
        song = next;
        dirty = true;
      },
      controlPlayback: controlPlaybackMock,
      persistCurrentSong: persistCurrentSongMock,
      undo: () => {
        if (!song) return;
        const prev = history.undo(makeSnap(song));
        if (prev) song = { ...song, ...prev };
      },
      redo: () => {
        if (!song) return;
        const next = history.redo(makeSnap(song));
        if (next) song = { ...song, ...next };
      },
    };
  });

  const cmd = (partial: Omit<WorkbenchCommand, "requestId">): WorkbenchCommand => ({
    requestId: "req-1",
    ...partial,
  });

  it("returns full workbench state on get_workbench_state", async () => {
    const state = (await executeWorkbenchCommand(cmd({ type: "get_workbench_state" }), ctx)) as Record<
      string,
      unknown
    >;
    expect(state.hasSong).toBe(true);
    expect((state.song as Record<string, unknown>).name).toBe("TestSong");
    expect((state.song as Record<string, unknown>).bpm).toBe(120);
    expect(state.lang).toBe("en");
    expect(state.themeName).toBe("Dracula");

    song = null;
    const emptyState = (await executeWorkbenchCommand(
      cmd({ type: "get_workbench_state" }),
      ctx,
    )) as Record<string, unknown>;
    expect(emptyState.hasSong).toBe(false);
    expect(emptyState.song).toBeNull();
  });

  it("edits cells, pushes onto undo history, and supports undo/redo", async () => {
    const res = await executeWorkbenchCommand(
      cmd({
        type: "edit_cells",
        barIndex: 0,
        edits: [
          { drum: "Snare", cell: 0, state: CELL_ACCENT },
          { drum: "Kick", cell: 5, state: CELL_NORMAL }, // Kick is NOT in Snare-only tuplet rows!
        ],
      }),
      ctx,
    );

    expect(res).toEqual({ ok: true, applied: 2 });
    expect(song!.grid[0][0]).toBe(CELL_ACCENT);
    expect(song!.grid[1][5]).toBe(CELL_NORMAL);
    expect(history.canUndo).toBe(true);
    expect(dirty).toBe(true);

    await executeWorkbenchCommand(cmd({ type: "undo_editor" }), ctx);
    expect(song!.grid[0][0]).toBe(CELL_OFF);
    expect(song!.grid[1][5]).toBe(CELL_OFF);

    await executeWorkbenchCommand(cmd({ type: "redo_editor" }), ctx);
    expect(song!.grid[0][0]).toBe(CELL_ACCENT);
    expect(song!.grid[1][5]).toBe(CELL_NORMAL);
  });

  it("rejects edit_cells touching a tuplet-covered cell without mutating song or history", async () => {
    await expect(
      executeWorkbenchCommand(
        cmd({
          type: "edit_cells",
          barIndex: 0,
          edits: [
            { drum: "Kick", cell: 0, state: CELL_NORMAL }, // valid edit in same batch
            { drum: "Snare", cell: 5, state: CELL_NORMAL }, // covered by Snare tuplet [4..8)
          ],
        }),
        ctx,
      ),
    ).rejects.toThrow(/tuplet/i);

    // Atomic: neither edit was applied and history was not pushed
    expect(song!.grid[1][0]).toBe(CELL_OFF);
    expect(song!.grid[0][5]).toBe(CELL_OFF);
    expect(history.canUndo).toBe(false);
    expect(dirty).toBe(false);
  });

  it("validates edit_cells bounds, drum names, and cell states", async () => {
    await expect(
      executeWorkbenchCommand(
        cmd({ type: "edit_cells", barIndex: 9, edits: [{ drum: "Snare", cell: 0, state: 1 }] }),
        ctx,
      ),
    ).rejects.toThrow();

    await expect(
      executeWorkbenchCommand(
        cmd({ type: "edit_cells", barIndex: 0, edits: [{ drum: "Cowbell", cell: 0, state: 1 }] }),
        ctx,
      ),
    ).rejects.toThrow();

    await expect(
      executeWorkbenchCommand(
        cmd({ type: "edit_cells", barIndex: 0, edits: [{ drum: "Snare", cell: 16, state: 1 }] }),
        ctx,
      ),
    ).rejects.toThrow();

    await expect(
      executeWorkbenchCommand(
        cmd({ type: "edit_cells", barIndex: 0, edits: [{ drum: "Snare", cell: 0, state: 99 }] }),
        ctx,
      ),
    ).rejects.toThrow();
  });

  it("handles edit_bar_bpm, insert_bar, delete_bar, set_tempo, open_song, set_playback, save_current_song", async () => {
    await executeWorkbenchCommand(cmd({ type: "edit_bar_bpm", barIndex: 1, bpm: 140 }), ctx);
    expect(song!.barBpm["2"]).toBe(140);

    await executeWorkbenchCommand(cmd({ type: "edit_bar_bpm", barIndex: 1, bpm: null }), ctx);
    expect(song!.barBpm["2"]).toBeUndefined();

    await executeWorkbenchCommand(cmd({ type: "insert_bar", afterBarIndex: 0 }), ctx);
    expect(song!.total).toBe(3);

    await executeWorkbenchCommand(cmd({ type: "delete_bar", barIndex: 1 }), ctx);
    expect(song!.total).toBe(2);

    // Cannot delete when only 1 bar remains
    await executeWorkbenchCommand(cmd({ type: "delete_bar", barIndex: 1 }), ctx);
    expect(song!.total).toBe(1);
    await expect(executeWorkbenchCommand(cmd({ type: "delete_bar", barIndex: 0 }), ctx)).rejects.toThrow();

    await executeWorkbenchCommand(cmd({ type: "set_tempo", bpm: 135, offsetMs: -25 }), ctx);
    expect(song!.bpm).toBe(135);
    expect(song!.offsetMs).toBe(-25);

    await expect(executeWorkbenchCommand(cmd({ type: "set_tempo", bpm: 999 }), ctx)).rejects.toThrow();
    await expect(executeWorkbenchCommand(cmd({ type: "set_tempo", bpm: null }), ctx)).rejects.toThrow();

    await executeWorkbenchCommand(
      cmd({ type: "set_playback", action: "play", barIndex: 0, cellIndex: 4 }),
      ctx,
    );
    expect(controlPlaybackMock).toHaveBeenCalledWith("play", 0, 4);

    await executeWorkbenchCommand(cmd({ type: "save_current_song" }), ctx);
    expect(persistCurrentSongMock).toHaveBeenCalledTimes(1);

    await executeWorkbenchCommand(cmd({ type: "open_song", name: "AnotherSong" }), ctx);
    expect(loadSongByNameMock).toHaveBeenCalledWith("AnotherSong");
    expect(song!.name).toBe("AnotherSong");
  });

  it("handles set_groove_feel, edit_tuplet (including lossy rejection), and cellOffsetInBeats shuffle timing", async () => {
    expect(cellOffsetInBeats(0, "straight")).toBe(0);
    expect(cellOffsetInBeats(2, "straight")).toBe(0.5);
    expect(cellOffsetInBeats(0, "shuffle-8")).toBe(0);
    expect(cellOffsetInBeats(1, "shuffle-8")).toBeCloseTo(1 / 3, 6);
    expect(cellOffsetInBeats(2, "shuffle-8")).toBeCloseTo(2 / 3, 6);
    expect(cellOffsetInBeats(3, "shuffle-8")).toBeCloseTo(5 / 6, 6);
    expect(cellOffsetInBeats(6, "shuffle-8")).toBeCloseTo(1 + 2 / 3, 6);

    await executeWorkbenchCommand(cmd({ type: "set_groove_feel", grooveFeel: "shuffle-8" }), ctx);
    expect(song!.grooveFeel).toBe("shuffle-8");

    await executeWorkbenchCommand(
      cmd({ type: "edit_cells", barIndex: 0, edits: [{ drum: "Snare", cell: 12, state: 1 }] }),
      ctx,
    );
    await executeWorkbenchCommand(
      cmd({
        type: "edit_tuplet",
        barIndex: 0,
        start: 12,
        len: 4,
        count: 3,
        rows: ["Snare"],
      }),
      ctx,
    );
    const snareIdx = song!.drums.indexOf("Snare");
    expect(song!.grid[snareIdx][12]).toBe(0);
    expect(song!.bars[0].tuplets?.some((t) => t.start === 12 && t.count === 3)).toBe(true);

    await executeWorkbenchCommand(
      cmd({ type: "edit_cells", barIndex: 1, edits: [{ drum: "Snare", cell: 0, state: 4 }] }),
      ctx,
    );
    await expect(
      executeWorkbenchCommand(
        cmd({ type: "edit_tuplet", barIndex: 1, start: 0, len: 4, count: 3, rows: ["Snare"] }),
        ctx,
      ),
    ).rejects.toThrow();

    await executeWorkbenchCommand(
      cmd({ type: "edit_tuplet", barIndex: 0, start: 12, len: 4, count: 0 }),
      ctx,
    );
    expect(song!.bars[0].tuplets?.some((t) => t.start === 12)).toBe(false);
  });

  it("executes full-workbench commands: multi-bar edit_cells, copy_bars, meter, techniques, sticking, dynamics, layout, practice, drum kit, and view", async () => {
    const playbackSettings = { playRate: 1, drumVolume: 0.85, backingVolume: 0.7 };
    const practiceState: Record<string, unknown> = {};
    const soundState = { drumKit: "rock" as const, drumVariants: {} as Record<string, string>, drumMix: {} };
    const viewCalls: unknown[] = [];
    const richCtx: WorkbenchCommandContext = {
      ...ctx,
      getPlaybackSettings: () => playbackSettings,
      getPractice: () => practiceState,
      getSoundSettings: () => soundState,
      setPlaybackSettings: (p) => Object.assign(playbackSettings, p),
      updatePractice: (p) => Object.assign(practiceState, p),
      configureDrumKit: (p) => {
        if (p.drumKit) (soundState as { drumKit: string }).drumKit = p.drumKit;
      },
      controlView: (p) => { viewCalls.push(p); },
    };

    // Multi-bar edit_cells in one undoable call (avoiding bar 0 Snare cells 4..7 which hold a tuplet in fixture)
    await executeWorkbenchCommand(
      cmd({
        type: "edit_cells",
        barEdits: [
          { barIndex: 0, edits: [{ drum: "Snare", cell: 2, state: 1 }, { drum: "Kick", cell: 0, state: 1 }] },
          { barIndex: 1, edits: [{ drum: "Snare", cell: 12, state: 10 }] },
        ],
      }),
      richCtx,
    );
    expect(song!.grid[0][2]).toBe(1);
    expect(song!.grid[0][16 + 12]).toBe(10);

    // Techniques & sticking
    await executeWorkbenchCommand(
      cmd({
        type: "edit_techniques",
        edits: [{ barIndex: 0, drum: "Snare", cell: 2, technique: "snare-rimshot" }],
      }),
      richCtx,
    );
    expect(song!.bars[0].cellTechniques?.["Snare:2"]).toBe("snare-rimshot");

    await executeWorkbenchCommand(
      cmd({
        type: "edit_sticking",
        edits: [{ barIndex: 0, drum: "Snare", cell: 2, hand: "R" }],
      }),
      richCtx,
    );
    expect(song!.bars[0].sticking?.["Snare:2"]).toBe("R");

    // Tuplet with graceDrums + restoreNotes on removal
    await executeWorkbenchCommand(
      cmd({
        type: "edit_tuplet",
        barIndex: 0,
        start: 8,
        len: 4,
        count: 3,
        rows: ["Snare"],
        hits: [{ slot: 0, drums: { Snare: 1 }, graceDrums: ["Snare"], sticking: "R" }],
      }),
      richCtx,
    );
    expect(song!.bars[0].tuplets?.find((t) => t.start === 8)?.hits[0]?.graceDrums).toEqual(["Snare"]);
    await executeWorkbenchCommand(
      cmd({ type: "edit_tuplet", barIndex: 0, start: 8, len: 4, count: 0, restoreNotes: true }),
      richCtx,
    );
    expect(song!.grid[0][8]).toBe(3); // restored as CELL_GRACE (flam)

    // copy_bars inserts cloned bars including techniques & sticking
    await executeWorkbenchCommand(
      cmd({ type: "copy_bars", sourceStartBar: 0, sourceEndBar: 0, mode: "insert", targetBarIndex: 1, repeatCount: 1 }),
      richCtx,
    );
    expect(song!.total).toBe(3);
    expect(song!.bars[2].cellTechniques?.["Snare:2"]).toBe("snare-rimshot");
    expect(song!.bars[2].sticking?.["Snare:2"]).toBe("R");

    // edit_bar_meter changes bar 1 to 6/8
    await executeWorkbenchCommand(
      cmd({ type: "edit_bar_meter", barIndex: 1, meter: [6, 8] }),
      richCtx,
    );
    expect(song!.bars[1].meter).toEqual([6, 8]);

    // edit_dynamics & edit_score_layout
    await executeWorkbenchCommand(
      cmd({ type: "edit_dynamics", action: "add", startBar: 0, startCell: 0, len: 16, mode: "crescendo" }),
      richCtx,
    );
    expect(song!.dynamics).toHaveLength(1);
    await executeWorkbenchCommand(
      cmd({ type: "edit_score_layout", scoreTitle: "Custom Title", subtitle: "Live", systemBreaks: [2] }),
      richCtx,
    );
    expect(song!.scoreTitle).toBe("Custom Title");
    expect(song!.systemBreaks).toEqual([2]);

    // Playback settings, practice, drum kit, and view control
    await executeWorkbenchCommand(cmd({ type: "set_playback", playRate: 0.75, drumVolume: 0.9 }), richCtx);
    expect(playbackSettings.playRate).toBe(0.75);
    await executeWorkbenchCommand(cmd({ type: "configure_practice", loopRange: [0, 1], metronome: true }), richCtx);
    expect(song!.loopRange).toEqual([0, 1]);
    expect(practiceState.metronome).toBe(true);
    await executeWorkbenchCommand(cmd({ type: "configure_drum_kit", drumKit: "jazz" }), richCtx);
    expect(soundState.drumKit).toBe("jazz");
    await executeWorkbenchCommand(cmd({ type: "control_workbench_view", openModal: "performance" }), richCtx);
    expect(viewCalls).toEqual([{ openModal: "performance" }]);
  });
});
