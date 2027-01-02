import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { useState } from "react";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { App } from "../App";
import { BarCard } from "./components/BarCard";
import { BarSourceVideo } from "./components/BarSourceVideo";
import {
  CELL_ACCENT,
  CELL_ACCENT_FIRST_32,
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_GHOST,
  CELL_GHOST_DOUBLE_32,
  CELL_NORMAL,
  CELL_OFF,
  type CellState,
  canonicalizeDrumOrder,
} from "../drummer-shared/types/pattern";
import { buildSavePayload, type SongPayload } from "./api/client";
import { WorkbenchAudioEngine, type PlaybackState } from "./audio/engine";
import {
  clearBarAt,
  duplicateBarAfter,
  fillDrumRowInBar,
  insertBarBefore,
  transformDrumRowInBar,
} from "./editor/history";
import {
  applyBatchStateToMarquee,
  extendMarqueeFromKeyboard,
  moveCellCursor,
  toggleAccentPreserving32,
  toggleGhostPreserving32,
} from "./editor/keyboard";
import { DrumGrid } from "../drummer-shared/components/DrumGrid/DrumGrid";
import { ContextMenu } from "./components/ContextMenu";
import { EditorToolbar } from "./components/EditorToolbar";
import { ImportHub } from "./components/ImportHub";
import { LibrarySidebar } from "./components/LibrarySidebar";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { TopBar } from "./components/TopBar";
import { SettingsModal } from "./components/modals/WorkbenchModals";
import { PerformanceScoreHeader } from "./components/modals/PerformanceScore";
import { WheelSelect } from "./components/WheelSelect";
import { tr } from "./i18n";
import { PortalContainerProvider } from "./ui";

/**
 * JSDOM has no layout engine, so "does this flex row wrap?" cannot be observed by rendering. These
 * guards read the stylesheet source instead and return the declaration block of one exact selector.
 */
const cssRule = (selector: string, file = "workbench.css"): string => {
  // JSDOM remaps `import.meta.url`, so anchor on the runner's cwd (repo root) instead.
  const source = readFileSync(
    resolve(process.cwd(), "web/src/workbench/styles", file),
    "utf8",
  );
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "m").exec(source);
  if (!match) throw new Error(`No rule for selector "${selector}" in ${file}`);
  return match[1];
};

function makeSongFixture(): SongPayload {
  return {
    name: "DemoBeat",
    drums: ["Snare", "Kick"],
    grid: [
      [0, 0, 0, 0, CELL_NORMAL, 0, 0, 0, 0, 0, 0, 0, CELL_NORMAL, 0, 0, 0, ...Array(16).fill(0)],
      [CELL_NORMAL, 0, 0, 0, 0, 0, 0, 0, CELL_NORMAL, 0, 0, 0, 0, 0, 0, 0, ...Array(16).fill(0)],
    ],
    total: 2,
    ts: 4,
    meter: [4, 4],
    cellsPerBar: 16,
    bpm: 120,
    offsetMs: -150,
    barBpm: { "2": 132 },
    dynamics: [{ start: 16, len: 8, mode: "cresc" }],
    systemBreaks: [2],
    bars: [
      { bar: 1, imgBar: 10, img: true, mr: 0, ins: false, tuplets: [] },
      { bar: 2, imgBar: 11, img: true, mr: 0, ins: false, tuplets: [] },
    ],
    hasAudio: true,
    hasVideo: false,
    hasFullScore: false,
    warnings: [],
    scoreTitle: "Demo Beat",
    subtitle: "Test Sub",
    author: "Drumaio",
  };
}

// File-wide guard: a `fetch` stub left behind by one test must never satisfy (or break) the next one.
// Every test that renders something which calls the API stubs `fetch` itself.
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("keyboard & history pure helpers", () => {
  it("navigates cell cursor with auto-select, cross-bar wrap, beat tab, and bar jumps", () => {
    expect(moveCellCursor(null, "ArrowRight", 2, 2, 16)).toEqual({ bar: 0, drum: 0, cell: 0 });
    expect(moveCellCursor({ bar: 0, drum: 0, cell: 15 }, "ArrowRight", 2, 2, 16)).toEqual({
      bar: 1,
      drum: 0,
      cell: 0,
    });
    expect(moveCellCursor({ bar: 1, drum: 0, cell: 0 }, "ArrowLeft", 2, 2, 16)).toEqual({
      bar: 0,
      drum: 0,
      cell: 15,
    });
    expect(moveCellCursor({ bar: 0, drum: 0, cell: 2 }, "Tab", 2, 2, 16)).toEqual({
      bar: 0,
      drum: 0,
      cell: 4,
    });
    expect(moveCellCursor({ bar: 0, drum: 0, cell: 13 }, "Tab", 2, 2, 16)).toEqual({
      bar: 1,
      drum: 0,
      cell: 0,
    });
    expect(moveCellCursor({ bar: 1, drum: 1, cell: 4 }, "ShiftTab", 2, 2, 16)).toEqual({
      bar: 1,
      drum: 1,
      cell: 0,
    });
    expect(moveCellCursor({ bar: 0, drum: 0, cell: 3 }, "BarNext", 2, 2, 16)).toEqual({
      bar: 1,
      drum: 0,
      cell: 3,
    });
    expect(moveCellCursor({ bar: 1, drum: 0, cell: 3 }, "BarPrev", 2, 2, 16)).toEqual({
      bar: 0,
      drum: 0,
      cell: 3,
    });
    expect(moveCellCursor({ bar: 0, drum: 0, cell: 7 }, "End", 2, 2, 16)).toEqual({
      bar: 0,
      drum: 0,
      cell: 15,
    });
    expect(moveCellCursor({ bar: 0, drum: 1, cell: 7 }, "CtrlEnd", 2, 2, 16)).toEqual({
      bar: 1,
      drum: 1,
      cell: 15,
    });
    expect(moveCellCursor({ bar: 1, drum: 1, cell: 7 }, "CtrlHome", 2, 2, 16)).toEqual({
      bar: 0,
      drum: 1,
      cell: 0,
    });
  });

  it("extends marquee range on Shift+Arrow and toggles ghost/accent while preserving 32nds", () => {
    const first = extendMarqueeFromKeyboard(
      null,
      { bar: 0, drum: 0, cell: 2 },
      "ArrowRight",
      2,
      16,
    );
    expect(first).toEqual({
      marquee: { barIndex: 0, startCell: 2, endCell: 3, startDrum: 0, endDrum: 0 },
      cursor: { bar: 0, drum: 0, cell: 3 },
    });
    const second = extendMarqueeFromKeyboard(
      first.marquee,
      first.cursor,
      "ArrowDown",
      2,
      16,
    );
    expect(second).toEqual({
      marquee: { barIndex: 0, startCell: 2, endCell: 3, startDrum: 0, endDrum: 1 },
      cursor: { bar: 0, drum: 1, cell: 3 },
    });

    expect(toggleGhostPreserving32(CELL_DOUBLE_32)).toBe(CELL_GHOST_DOUBLE_32);
    expect(toggleGhostPreserving32(CELL_GHOST_DOUBLE_32)).toBe(CELL_DOUBLE_32);
    expect(toggleGhostPreserving32(CELL_NORMAL)).toBe(CELL_GHOST);
    expect(toggleAccentPreserving32(CELL_FIRST_32)).toBe(CELL_ACCENT_FIRST_32);
    expect(toggleAccentPreserving32(CELL_ACCENT_FIRST_32)).toBe(CELL_FIRST_32);
    expect(toggleAccentPreserving32(CELL_NORMAL)).toBe(CELL_ACCENT);

    const grid: CellState[][] = [Array(16).fill(CELL_OFF), Array(16).fill(CELL_OFF)];
    grid[0][2] = CELL_NORMAL;
    grid[0][3] = CELL_DOUBLE_32;
    const patched = applyBatchStateToMarquee(
      grid,
      { barIndex: 0, startCell: 2, endCell: 3, startDrum: 0, endDrum: 0 },
      16,
      toggleGhostPreserving32,
    );
    expect(patched[0][2]).toBe(CELL_GHOST);
    expect(patched[0][3]).toBe(CELL_GHOST_DOUBLE_32);
  });

  it("inserts before, duplicates, clears, fills, and transforms drum rows atomically", () => {
    const song = makeSongFixture();

    const before = insertBarBefore(song, 0);
    expect(before.total).toBe(3);
    expect(before.bars.map((b) => b.imgBar)).toEqual([0, 10, 11]);
    expect(before.barBpm).toEqual({ "3": 132 });
    expect(before.dynamics).toEqual([{ start: 32, len: 8, mode: "cresc" }]);

    const dup = duplicateBarAfter(song, 0);
    expect(dup.total).toBe(3);
    expect(dup.bars[1].imgBar).toBe(0);
    expect(dup.bars[1].ins).toBe(true);
    expect(dup.grid[0].slice(16, 32)).toEqual(song.grid[0].slice(0, 16));
    expect(dup.barBpm).toEqual({ "3": 132 });

    const filled = fillDrumRowInBar(song, 0, 0, 2, CELL_NORMAL);
    expect(filled.grid[0].slice(0, 16)).toEqual([
      1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0,
    ]);

    const accented = transformDrumRowInBar(filled, 0, 0, "accent");
    expect(accented.grid[0][0]).toBe(CELL_ACCENT);

    const cleared = clearBarAt(accented, 0);
    expect(cleared.grid[0].slice(0, 16).every((c) => c === 0)).toBe(true);
    expect(cleared.grid[1].slice(0, 16).every((c) => c === 0)).toBe(true);
  });
});

describe("ContextMenu component", () => {
  it("supports keyboard navigation, executes enabled items, and closes on Escape", () => {
    const onGhost = vi.fn();
    const onDisabled = vi.fn();
    const onClose = vi.fn();
    const { getByRole, getByText } = render(
      <ContextMenu
        x={120}
        y={140}
        onClose={onClose}
        items={[
          { id: "normal", label: "Normal hit", shortcut: "1", onSelect: vi.fn() },
          { id: "disabled", label: "Disabled option", disabled: true, onSelect: onDisabled },
          { id: "div", label: "", divider: true },
          { id: "ghost", label: "Ghost hit", shortcut: "G", onSelect: onGhost },
        ]}
      />,
    );

    const menu = getByRole("menu");
    expect(menu).toBeInTheDocument();
    fireEvent.click(getByText("Disabled option"));
    expect(onDisabled).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onGhost).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();

    onClose.mockClear();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("clamps bottom-right overflow to viewport bounds and survives post-layout effects", () => {
    const origW = window.innerWidth;
    const origH = window.innerHeight;
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        width: 240,
        height: 320,
        top: 0,
        left: 0,
        right: 240,
        bottom: 320,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    try {
      const { getByRole } = render(
        <ContextMenu
          x={790}
          y={590}
          onClose={vi.fn()}
          items={[{ id: "a", label: "Item A", onSelect: vi.fn() }]}
        />,
      );
      const menu = getByRole("menu");
      const left = parseFloat(menu.style.left);
      const top = parseFloat(menu.style.top);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left + 240).toBeLessThanOrEqual(800 - 8);
      expect(top).toBeGreaterThanOrEqual(8);
      expect(top + 320).toBeLessThanOrEqual(600 - 8);
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: origW });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: origH });
    }
  });

  it("clamps tall mid-screen menus so the bottom stays inside the viewport", () => {
    const origW = window.innerWidth;
    const origH = window.innerHeight;
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        width: 220,
        height: 420,
        top: 0,
        left: 0,
        right: 220,
        bottom: 420,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    try {
      const { getByRole } = render(
        <ContextMenu
          x={100}
          y={300}
          onClose={vi.fn()}
          items={[{ id: "a", label: "Item A", onSelect: vi.fn() }]}
        />,
      );
      const menu = getByRole("menu");
      expect(parseFloat(menu.style.top)).toBe(172);
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: origW });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: origH });
    }
  });

  it("ignores internal menu scroll while closing on external scroll", () => {
    const onClose = vi.fn();
    const { getByRole } = render(
      <ContextMenu
        x={100}
        y={100}
        onClose={onClose}
        items={[{ id: "a", label: "Item A", onSelect: vi.fn() }]}
      />,
    );
    const menu = getByRole("menu");
    fireEvent.scroll(menu);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.scroll(window);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

it("seeks a muted bar video to the source time and falls back to the original image on error", () => {
  const { container } = render(<BarSourceVideo src="/test.mp4" poster="/bar.png" label="Bar 2 original"
    unavailable="Media unavailable" startTime={4.25} playbackRate={1} />);
  const video = container.querySelector("video")!;
  Object.defineProperties(video, { readyState: { value: 1 }, duration: { value: 10 } });
  fireEvent.loadedMetadata(video);
  expect(video.muted).toBe(true);
  expect(video.currentTime).toBe(4.25);
  fireEvent.error(video);
  expect(container.querySelector("img")).toHaveAttribute("src", "/bar.png");
});

describe("Desktop right-click & keyboard workflow integration", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({
              videos: [
                {
                  name: "DemoBeat",
                  bars: 2,
                  annotated: true,
                  hasAudio: true,
                  hasVideo: false,
                  source: "score",
                  canRestore: true,
                  job: null,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/song")) {
          const song = makeSongFixture();
          return new Response(
            JSON.stringify({
              name: song.name,
              total: song.total,
              drums: song.drums,
              cellsPerBar: song.cellsPerBar,
              hasAudio: song.hasAudio,
              source: "score",
              tempo: { bpm: song.bpm, ts: song.ts, offsetMs: song.offsetMs },
              barBpm: song.barBpm,
              dynamics: song.dynamics,
              systemBreaks: song.systemBreaks,
              bars: song.bars.map((b, bi) => ({
                ...b,
                grid: song.grid.map((r) => r.slice(bi * 16, (bi + 1) * 16)),
              })),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens cell, drum label, bar header, and song context menus on right click", async () => {
    localStorage.setItem("drumaio.showDrumLabels", "1");
    const { container, findByText, getByRole, queryByRole } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    // 1. Right-click a Snare GridCell (has techniques) -> separator sits between technique options and hit variations
    const cell = container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="2"]')!;
    fireEvent.contextMenu(cell, { clientX: 200, clientY: 220 });
    const snareMenu = getByRole("menu");
    expect(snareMenu).toBeInTheDocument();
    const menuChildren = Array.from(snareMenu.children);
    const firstSepIdx = menuChildren.findIndex((el) => el.getAttribute("role") === "separator");
    expect(firstSepIdx).toBeGreaterThan(0);
    expect(menuChildren[firstSepIdx - 1]).toHaveTextContent(/边击|Rimshot/);
    expect(menuChildren[firstSepIdx + 1]).toHaveTextContent(/普通击打|Normal Hit/);
    fireEvent.click(await findByText(/鬼音|Ghost/));
    expect(cell.getAttribute("data-state")).toBe(String(CELL_GHOST));
    expect(queryByRole("menu")).not.toBeInTheDocument();

    // Right-click a Kick GridCell (no techniques) -> starts directly with hit variations, no leading separator
    const kickCell = container.querySelector('[data-bar-idx="0"][data-drum-idx="1"][data-cell-idx="2"]')!;
    fireEvent.contextMenu(kickCell, { clientX: 200, clientY: 220 });
    const kickMenu = getByRole("menu");
    expect(kickMenu.firstElementChild).toHaveTextContent(/普通击打|Normal Hit/);
    fireEvent.keyDown(window, { key: "Escape" });

    // 2. Right-click a drum row label and fill 8th notes
    const snareLabel = container.querySelector(".wb-bar-card .drum-grid-label")!;
    fireEvent.contextMenu(snareLabel, { clientX: 80, clientY: 240 });
    expect(getByRole("menu")).toBeInTheDocument();
    fireEvent.click(await findByText(/每 8 分音符|Fill 8th/));
    expect(
      container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="0"]')?.getAttribute("data-state"),
    ).toBe("1");
    expect(
      container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="6"]')?.getAttribute("data-state"),
    ).toBe("1");

    // 3. Right-click bar header and duplicate bar
    const barHead = container.querySelector(".wb-bar-head")!;
    fireEvent.contextMenu(barHead, { clientX: 300, clientY: 160 });
    expect(getByRole("menu")).toBeInTheDocument();
    fireEvent.click(await findByText(/复制并插入|Duplicate Bar/));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(3));

    // 4. Right-click library song item (already open -> omits "Open Score", keeps Rename)
    const songCard = container.querySelector(".wb-song-item")!;
    fireEvent.contextMenu(songCard, { clientX: 60, clientY: 180 });
    expect(getByRole("menu")).toBeInTheDocument();
    expect(queryByRole("menuitem", { name: /打开鼓谱|Open Score/ })).not.toBeInTheDocument();
    expect(getByRole("menuitem", { name: /重命名|Rename/ })).toBeInTheDocument();
  });

  it("supports keyboard auto-select, Shift+Arrow marquee, batch ghost, Ctrl+K palette, and ? shortcuts", async () => {
    const { container, findByText, queryByRole } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    // ArrowRight with no active cell auto-selects bar 0 cell 0
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(container.querySelector(".wb-bar-card.focused")).toBeInTheDocument();

    // Shift+ArrowRight extends marquee and G switches active/selected cells to Ghost
    fireEvent.keyDown(window, { key: "Shift" });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(container.querySelector(".tuplet-marquee-mask")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "g" });
    expect(
      container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="0"]')?.getAttribute("data-state"),
    ).toBe(String(CELL_GHOST));
    expect(
      container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="1"]')?.getAttribute("data-state"),
    ).toBe(String(CELL_GHOST));

    // Ctrl+K opens Command Palette and filters actions
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => expect(container.querySelector("#commandPalette")).toBeInTheDocument());
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(queryByRole("dialog")).not.toBeInTheDocument());

    // ? opens Shortcuts cheat-sheet
    fireEvent.keyDown(window, { key: "?" });
    await waitFor(() => expect(container.querySelector("#shortcutsModal")).toBeInTheDocument());
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(container.querySelector("#shortcutsModal")).not.toBeInTheDocument());
  });

  it("re-flows the score to 6/8 from the Beat Dots picker, keeping every note where it sounds", async () => {
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    const dots = container.querySelector(".wb-beat-dots") as HTMLButtonElement;
    expect(dots).toHaveAttribute("aria-label", "Time signature 4/4");
    expect(container.querySelectorAll(".wb-beat-dot")).toHaveLength(4);
    const snareBefore = container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="4"]');
    expect(snareBefore?.getAttribute("data-state")).toBe(String(CELL_NORMAL));

    fireEvent.click(dots);
    const wheels = Array.from(
      container.querySelectorAll<HTMLSelectElement>(".wb-meter-popover .wb-wheel-select select"),
    );
    expect(wheels.map((w) => w.value)).toEqual(["4", "4"]);
    fireEvent.change(wheels[0], { target: { value: "6" } });
    fireEvent.change(wheels[1], { target: { value: "8" } });
    fireEvent.click(container.querySelector(".wb-meter-apply") as HTMLButtonElement);

    await waitFor(() =>
      expect(container.querySelector(".wb-beat-dots")).toHaveAttribute("aria-label", "Time signature 6/8"),
    );
    expect(container.querySelectorAll(".wb-beat-dot")).toHaveLength(6);
    expect(container.querySelector(".wb-meter-popover")).toBeNull();

    // 32 sixteenth columns of 4/4 become 6/8 bars of 12 cells. DemoBeat's bar 2 carries its own
    // tempo (132), and drummer never merges bars across a tempo boundary, so each 4/4 bar is
    // re-cut on its own into a full 6/8 bar plus the 4 remaining columns. Those leftovers stay a
    // full-width 6/8 bar whose music simply does not fill it — drummer's rule, not a 4-cell bar.
    const cards = container.querySelectorAll(".wb-bar-card");
    expect(cards).toHaveLength(4);
    const cellsPerBar = Array.from(cards).map(
      (card) => card.querySelectorAll(".drum-grid-row:first-of-type .grid-cell").length,
    );
    expect(cellsPerBar).toEqual([12, 12, 12, 12]);
    // The stride is 12 now, so no bar needs padding spacers.
    expect(container.querySelectorAll(".drum-grid-row > .drum-grid-cell-padding")).toHaveLength(0);

    // Bar 1 keeps its hits on the same sixteenth columns: kick on 0 and 8, snare on 4.
    const state = (bar: number, drum: number, cell: number) =>
      container.querySelector(`[data-bar-idx="${bar}"][data-drum-idx="${drum}"][data-cell-idx="${cell}"]`)
        ?.getAttribute("data-state");
    expect(state(0, 0, 4)).toBe(String(CELL_NORMAL));
    expect(state(0, 1, 0)).toBe(String(CELL_NORMAL));
    expect(state(0, 1, 8)).toBe(String(CELL_NORMAL));

    // Every bar is 6/8: beats numbered in eighth notes, 1..6, two cells apart.
    for (const card of Array.from(cards)) {
      const labels = Array.from(card.querySelectorAll(".drum-grid-beat-cell"))
        .map((el) => el.textContent ?? "")
        .filter((t) => /^\d+$/.test(t));
      expect(labels).toEqual(["1", "2", "3", "4", "5", "6"]);
    }

    // The tempo override stayed with its bar: source bar 2 is now bar 3.
    const bar3Bpm = cards[2].querySelector(".wb-bar-bpm-input") as HTMLInputElement;
    expect(bar3Bpm.value).toBe("132");
    expect((cards[1].querySelector(".wb-bar-bpm-input") as HTMLInputElement).value).toBe("");

    // Undo restores 4/4 with its original four beats and two bars.
    fireEvent.click(container.querySelector("#undoEdit") as HTMLButtonElement);
    await waitFor(() =>
      expect(container.querySelector(".wb-beat-dots")).toHaveAttribute("aria-label", "Time signature 4/4"),
    );
    expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2);
  });

  it("defaults App theme to Light when no preference is saved", async () => {
    localStorage.clear();
    render(<App />);
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue("--bg-color")).toBe("#F7F7F7");
      expect(document.documentElement.style.getPropertyValue("--color-primary")).toBe("#0171E3");
    });
  });
});

describe("WheelSelect component", () => {
  it("cancels native scrolling, combines small deltas, and steps once per wheel notch", () => {
    const options = Array.from({ length: 8 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
    function Fixture() {
      const [value, setValue] = useState("2");
      return <WheelSelect id="precisionWheel" value={value} options={options} onChange={setValue} />;
    }
    const { container, getByRole } = render(<Fixture />);
    const proxy = container.querySelector<HTMLSelectElement>("#precisionWheel")!;
    const trigger = container.querySelector<HTMLButtonElement>(".wb-wheel-trigger")!;
    const wheel = (target: Element, deltaY: number, deltaMode = 0) => {
      const event = new WheelEvent("wheel", { deltaY, deltaMode, bubbles: true, cancelable: true });
      act(() => { target.dispatchEvent(event); });
      return event;
    };
    expect(wheel(trigger, 125).defaultPrevented).toBe(true);
    expect(proxy.value).toBe("3");

    fireEvent.click(trigger);
    const list = getByRole("listbox");
    expect(wheel(list, 8).defaultPrevented).toBe(true);
    wheel(list, 8);
    expect(proxy.value).toBe("3");
    wheel(list, 8);
    expect(proxy.value).toBe("4");
    wheel(list, 15);
    wheel(list, -12);
    expect(proxy.value).toBe("4");
    wheel(list, -12);
    expect(proxy.value).toBe("3");

    act(() => {
      list.dispatchEvent(new WheelEvent("wheel", { deltaY: 3, deltaMode: 1, bubbles: true, cancelable: true }));
      list.dispatchEvent(new WheelEvent("wheel", { deltaY: 3, deltaMode: 1, bubbles: true, cancelable: true }));
    });
    expect(proxy.value).toBe("5");
    expect(within(list).getByRole("option", { selected: true })).toHaveTextContent("5");
    expect(list.querySelector(".wb-wheel-column")?.scrollTop).toBe(144);
  });

  it("supports wheel stepping, popover listbox with dividers, keyboard nav, and native proxy sync", () => {
    const onChange = vi.fn();
    const { container, getByRole, queryByRole } = render(
      <WheelSelect
        id="rateWheel"
        ariaLabel="Rate"
        value="1"
        options={[
          { value: "0.75", label: "0.75x" },
          { value: "1", label: "1x" },
          { value: "1.25", label: "1.25x" },
        ]}
        onChange={onChange}
      />,
    );

    const proxy = container.querySelector("select#rateWheel") as HTMLSelectElement;
    expect(proxy).toBeInTheDocument();
    expect(proxy.value).toBe("1");

    const trigger = container.querySelector(".wb-wheel-trigger")!;
    expect(trigger).toHaveTextContent("1x");

    // Scrolling wheel down over trigger steps to next option ("1.25")
    fireEvent.wheel(trigger, { deltaY: 100 });
    expect(onChange).toHaveBeenLastCalledWith("1.25");

    // Click opens popover wheel with hairline dividers and listbox options
    fireEvent.click(trigger);
    expect(getByRole("listbox")).toBeInTheDocument();
    expect(container.querySelectorAll(".wb-wheel-divider")).toHaveLength(2);

    // Click an option selects it and closes popover
    fireEvent.click(within(getByRole("listbox")).getByRole("option", { name: "0.75x" }));
    expect(onChange).toHaveBeenLastCalledWith("0.75");
    expect(queryByRole("listbox")).not.toBeInTheDocument();

    // Open again and close on Escape
    fireEvent.click(trigger);
    expect(getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(queryByRole("listbox")).not.toBeInTheDocument();

    // Verify 36px option stride alignment on scrollTop when opened on option index 2 ("1.25")
    const { container: c2 } = render(
      <WheelSelect
        ariaLabel="Rate2"
        value="1.25"
        options={[
          { value: "0.75", label: "0.75x" },
          { value: "1", label: "1x" },
          { value: "1.25", label: "1.25x" },
        ]}
        onChange={onChange}
      />,
    );
    fireEvent.click(c2.querySelector(".wb-wheel-trigger")!);
    const col = c2.querySelector(".wb-wheel-column") as HTMLElement;
    expect(col.scrollTop).toBe(72);
  });
});

function stubFetchWithWarnings(warnings: string[], song = makeSongFixture()) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({
              videos: [
                {
                  name: "DemoBeat",
                  bars: 2,
                  annotated: true,
                  hasAudio: true,
                  hasVideo: false,
                  source: "score",
                  canRestore: true,
                  job: null,
                },
                {
                  name: "JazzWaltz",
                  bars: 12,
                  annotated: false,
                  hasAudio: false,
                  hasVideo: true,
                  source: "omr",
                  canRestore: false,
                  job: null,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/song")) {
          return new Response(
            JSON.stringify({
              name: song.name,
              total: song.total,
              drums: song.drums,
              cellsPerBar: song.cellsPerBar,
              hasAudio: song.hasAudio,
              hasVideo: song.hasVideo,
              source: song.source ?? "score",
              tempo: { bpm: song.bpm, ts: song.ts, offsetMs: song.offsetMs },
              barBpm: song.barBpm,
              dynamics: song.dynamics,
              systemBreaks: song.systemBreaks,
              expertReview: song.expertReview,
              expertDecisions: song.expertDecisions,
              warnings,
              bars: song.bars.map((b, bi) => ({
                ...b,
                grid: song.grid.map((r) => r.slice(bi * 16, (bi + 1) * 16)),
              })),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
  }

describe("Workbench layout, notices, library filter, lightbox, and wheel ergonomics", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("filters library songs via #libraryFilter and shows quick actions in empty state", async () => {
    localStorage.clear();
    stubFetchWithWarnings([]);
    const { container, findByText, queryByText } = render(<App />);

    await findByText("DemoBeat");
    await findByText("JazzWaltz");

    // Empty state preserves selectSongHint and provides quick-action buttons
    const emptyState = container.querySelector(".wb-empty-state")!;
    expect(emptyState).toBeInTheDocument();
    expect(emptyState.textContent).toMatch(/选择一首鼓谱|Select a score/);
    expect(emptyState.querySelectorAll("button").length).toBeGreaterThanOrEqual(2);

    // Filter library by query
    const filterInput = container.querySelector("#libraryFilter") as HTMLInputElement;
    expect(filterInput).toBeInTheDocument();
    expect(container.querySelector("#librarySort")).toBeInTheDocument();
    fireEvent.change(filterInput, { target: { value: "jazz" } });
    expect(queryByText("DemoBeat")).not.toBeInTheDocument();
    expect(container.querySelectorAll(".wb-song-item")).toHaveLength(1);

    // Clear filter via clear button
    const clearBtn = container.querySelector(".wb-library-search-clear") as HTMLButtonElement;
    expect(clearBtn).toBeInTheDocument();
    fireEvent.click(clearBtn);
    expect(container.querySelectorAll(".wb-song-item")).toHaveLength(2);

    // Sort selector reorders items deterministically
    const sortSel = container.querySelector("#librarySort") as HTMLSelectElement;
    fireEvent.change(sortSel, { target: { value: "name-desc" } });
    expect(Array.from(container.querySelectorAll(".wb-song-name")).map((el) => el.textContent)).toEqual([
      "JazzWaltz",
      "DemoBeat",
    ]);
    fireEvent.change(sortSel, { target: { value: "name-asc" } });
    expect(Array.from(container.querySelectorAll(".wb-song-name")).map((el) => el.textContent)).toEqual([
      "DemoBeat",
      "JazzWaltz",
    ]);
  });

  it("keeps practice arrangements separate, groups a phrase, confirms and restores its accents", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    song.source = "adt";
    song.drums.push("Hi-Hat Closed");
    song.grid = song.drums.map(() => Array(32).fill(0));
    song.expertReview = {
      total: 2, meter: [4, 4], bpm: 120, offsetMs: -150, barBpm: { "2": 132 }, grooveFeel: "straight",
      changes: [
        { bar: 1, cell: 1, before: [], after: ["Kick"] },
        { bar: 1, cell: 0, before: [], after: ["Hi-Hat Closed"], practice: "tambourine" },
        { bar: 2, cell: 4, before: [], after: ["Hi-Hat Closed"], practice: "tambourine", accent: true },
      ],
    };
    stubFetchWithWarnings(["ADT hi-hat [1]"], song);
    const { container, findByText } = render(<App />);
    const click = (selector: string) => fireEvent.click(document.querySelector(selector)!);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelector("#agentToggle")).toBeInTheDocument());
    click("#agentToggle");
    fireEvent.click(screen.getByRole("tab", { name: /校对清单|Checklist/ }));
    expect(container.querySelector(".wb-right-pane #scoreCheckPanel")).toBeInTheDocument();
    click("#expertSelectAll");
    click("#expertApply");
    expect(document.querySelector("#confirmActionModal")).toHaveTextContent(/1 处|1 position/);
    click("#confirmActionOk");
    await waitFor(() => expect(container.querySelector("#expertApplied")).toBeInTheDocument());
    click("#practiceTab");
    expect(container.querySelector(".wb-practice-section")).toHaveTextContent(/铃鼓|[Tt]ambourine/);
    expect(container.querySelector(".wb-practice-section")).toHaveTextContent(/闭镲|[Cc]losed/);
    expect(container.querySelector(".wb-practice-section")).toHaveTextContent(/重音|accent/);
    expect(container.querySelectorAll(".wb-practice-section")).toHaveLength(1);
    expect(container.querySelector("#practiceApply")).toBeDisabled();
    click(".wb-practice-section input");
    click("#practiceApply");
    const modal = document.querySelector("#confirmActionModal") as HTMLElement;
    expect(modal).toHaveTextContent(/2 处|2 positions/);
    expect(modal).toHaveTextContent(/编配|arrangement/i);
    fireEvent.click(within(modal).getByText(/取消|Cancel/));
    expect(container.querySelector(".wb-practice-section input")).toBeChecked();
    click("#practiceApply");
    click("#confirmActionOk");
    await waitFor(() => expect(container.querySelector("#practiceRevert")).toBeInTheDocument());
    click("#undoEdit");
    expect(container.querySelector("#practiceApply")).toBeInTheDocument();
    click("#redoEdit");
    click("#practiceSelectAll");
    click("#practiceRevert");
    click("#confirmActionOk");
    await waitFor(() => expect(container.querySelector("#practiceApply")).toBeInTheDocument());
    click("#practiceSelectAll");
    click("#practiceKeep");
    expect(container.querySelector(".wb-practice-section")).toBeNull();
    expect(container.querySelector("#expertApplied")).toBeInTheDocument();
  });

  it("still advertises practice rollback when a separate correction is pending on reopen", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    song.source = "adt";
    song.expertReview = {
      total: 2, meter: [4, 4], bpm: 120, offsetMs: -150, barBpm: { "2": 132 }, grooveFeel: "straight",
      changes: [
        { bar: 1, cell: 1, before: [], after: ["Kick"] },
        { bar: 1, cell: 4, before: [], after: ["Snare"], practice: "clap" },
      ],
    };
    song.expertDecisions = { "1:4": "applied" };
    stubFetchWithWarnings([], song);
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelector("#agentToggle")).toBeInTheDocument());
    fireEvent.click(container.querySelector("#agentToggle")!);
    fireEvent.click(screen.getByRole("tab", { name: /校对清单|Checklist/ }));
    fireEvent.click(container.querySelector("#practiceTab")!);
    expect(container.querySelector(".wb-practice-section")).toHaveTextContent(/拍手|handclaps/i);
    expect(container.querySelector("#practiceRevert")).toBeDisabled();
  });

  it("labels suggested edits consistently through confirmation, undo, redo and rollback", async () => {
    localStorage.clear();
    localStorage.setItem("drumaio.language", "zh-CN");
    const song = makeSongFixture();
    song.source = "adt";
    song.expertReview = {
      total: 2, meter: [4, 4], bpm: 120, offsetMs: -150, barBpm: { "2": 132 }, grooveFeel: "straight",
      changes: [
        { bar: 1, cell: 0, before: ["Kick"], after: [] },
        { bar: 2, cell: 4, before: [], after: ["Snare"] },
      ],
    };
    stubFetchWithWarnings([], song);
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    const rows = () => container.querySelectorAll(".wb-expert-row");
    const click = (selector: string) => fireEvent.click(document.querySelector(selector)!);
    await waitFor(() => expect(container.querySelector("#agentToggle")).toBeInTheDocument());
    click("#agentToggle");
    fireEvent.click(screen.getByRole("tab", { name: /校对清单|Checklist/ }));
    expect(container.querySelector(".wb-check-badge")).toHaveTextContent("2");
    expect(container.querySelector(".wb-expert-head strong")).toHaveTextContent("校对建议");
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent(/底鼓|Kick/);
    expect(rows()[1]).toHaveTextContent(/军鼓|Snare/);
    const target = container.querySelector('.wb-bar-card[data-bar="2"]')!;
    const scroll = vi.spyOn(target, "scrollIntoView");
    fireEvent.click(rows()[1].querySelector(".wb-jump-chip")!);
    expect(target).toHaveClass("focused");
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: "start" }));
    scroll.mockRestore();
    expect(container.querySelector("#expertApply")).toBeDisabled();
    fireEvent.click(rows()[1].querySelector("input")!);
    click("#expertApply");
    const modal = document.querySelector("#confirmActionModal") as HTMLElement;
    expect(modal).toHaveTextContent("应用选中的校对建议？");
    expect(modal).toHaveTextContent(/撤销|undo/i);
    fireEvent.click(within(modal).getByText(/取消|Cancel/));
    expect(container.querySelector(".wb-hud-dirty")).toBeNull();
    expect(rows()).toHaveLength(2);
    expect(rows()[1].querySelector("input")).toBeChecked();
    click("#expertApply");
    click("#confirmActionOk");
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveTextContent(/底鼓|Kick/);
    expect(container.querySelector(".wb-hud-dirty")).toBeInTheDocument();
    click("#undoEdit");
    expect(rows()).toHaveLength(2);
    expect(container.querySelector("#expertApplied")).toBeNull();
    click("#redoEdit");
    expect(rows()).toHaveLength(1);
    click("#expertApplied");
    expect(rows()[0]).toHaveTextContent(/军鼓|Snare/);
    click(".wb-expert-row input");
    click("#expertRevert");
    expect(document.querySelector("#confirmActionModal")).toHaveTextContent("回退选中的校对修改？");
    click("#confirmActionOk");
    await waitFor(() => expect(rows()).toHaveLength(2));
    click("#expertSelectAll");
    click("#expertKeep");
    expect(container.querySelector("#notices")).toBeNull();
    expect(container.querySelector(".wb-check-badge")).toBeNull();
    click("#undoEdit");
    expect(container.querySelector("#notices")).toBeInTheDocument();
    expect(container.querySelector(".wb-check-badge")).toHaveTextContent("2");
  });

  it("discards expert confirmation if the document changes under the dialog", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    song.source = "adt";
    song.expertReview = {
      total: 2, meter: [4, 4], bpm: 120, offsetMs: -150, barBpm: { "2": 132 }, grooveFeel: "straight",
      changes: [{ bar: 1, cell: 0, before: ["Kick"], after: [] }],
    };
    stubFetchWithWarnings(["ADT timing [2]"], song);
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelector("#agentToggle")).toBeInTheDocument());
    const click = (selector: string) => fireEvent.click(document.querySelector(selector)!);
    click("#agentToggle");
    fireEvent.click(screen.getByRole("tab", { name: /校对清单|Checklist/ }));
    click(".wb-notice-item .wb-notice-fix-btn");
    click("#expertSelectAll");
    click("#expertApply");
    expect(document.querySelector("#confirmActionModal")).toBeInTheDocument();
    click("#undoEdit");
    click("#confirmActionOk");
    await waitFor(() => expect(document.querySelector("#confirmActionModal")).toBeNull());
    expect(container.querySelector(".wb-notice-item")).toHaveTextContent(/核对节拍|Check timing/);
    expect(container.querySelector("#expertApply")).toBeInTheDocument();
    expect(container.querySelector("#expertApplied")).toBeNull();
  });

  it("keeps suggested edits separate from ordinary quick fixes", async () => {
    localStorage.clear();
    localStorage.setItem("drumaio.language", "en");
    const song = makeSongFixture();
    song.source = "adt";
    song.expertReview = {
      total: 2, meter: [4, 4], bpm: 120, offsetMs: -150, barBpm: { "2": 132 }, grooveFeel: "straight",
      changes: [{ bar: 1, cell: 0, before: ["Kick"], after: [] }],
    };
    stubFetchWithWarnings(["warning 1", "warning 2"], song);
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelector("#agentToggle")).toBeInTheDocument());
    fireEvent.click(container.querySelector("#agentToggle")!);
    fireEvent.click(screen.getByRole("tab", { name: /校对清单|Checklist/ }));
    expect(container.querySelector(".wb-check-badge")).toHaveTextContent("3");
    expect(container.querySelector(".wb-expert-head strong")).toHaveTextContent("Suggested edits");
    fireEvent.click(container.querySelector(".wb-notices-head .wb-notice-fix-btn")!);
    expect(container.querySelectorAll(".wb-notice-item")).toHaveLength(0);
    expect(container.querySelectorAll(".wb-expert-row")).toHaveLength(1);
    expect(container.querySelector("#expertApplied")).toBeNull();
  });

  it("lets the user jump to ADT checks and acknowledge them without applying a grid repair", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    song.source = "adt";
    stubFetchWithWarnings(["ADT timing [2]", "ADT hi-hat [1]"], song);
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelector("#agentToggle")).toBeInTheDocument());
    fireEvent.click(container.querySelector("#agentToggle")!);
    fireEvent.click(screen.getByRole("tab", { name: /校对清单|Checklist/ }));
    expect(container.querySelector("#notices")).toHaveTextContent(/核对节拍|Check timing/);
    expect(container.querySelector("#notices")).toHaveTextContent(/核对踩镲|Check hi-hat/);
    expect(container.querySelector("#notices")).not.toHaveTextContent(/一键修复|Quick fix|Fix all/);
    fireEvent.click(container.querySelector(".wb-jump-chip")!);
    expect(container.querySelector('.wb-bar-card[data-bar="2"]')).toHaveClass("focused");
    fireEvent.click(container.querySelector(".wb-notice-item button.wb-notice-fix-btn")!);
    await waitFor(() => expect(container.querySelectorAll(".wb-notice-item")).toHaveLength(1));
    expect(container.querySelector(".wb-jump-chip")).toHaveTextContent("#1");
  });

  it("hosts notices and checks inside the right dock Manual Review mode with no bottom-left yellow button", async () => {
    localStorage.clear();
    stubFetchWithWarnings(["1 个小节节奏识别损坏：[2]", "检测到 2 个连音符"]);
    const { container, findByText } = render(<App />);

    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    expect(container.querySelector("#scoreCheckBtn")).toBeNull();
    const toggleBtn = container.querySelector("#agentToggle") as HTMLButtonElement;
    expect(toggleBtn).toBeInTheDocument();
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelector("#notices .wb-notices-list")).not.toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("tab", { name: /校对清单|Checklist/ }));
    const notices = container.querySelector("#notices")!;
    expect(notices).toBeInTheDocument();
    expect(notices.querySelector(".wb-notices-list")).toBeInTheDocument();
    expect(notices.closest("#scoreCheckPanel")).toContainElement(container.querySelector("#reviewLevels"));

    // Clicking bar-jump chip #2 focuses bar 2
    const jumpChip = notices.querySelector(".wb-jump-chip") as HTMLButtonElement;
    expect(jumpChip).toHaveTextContent("#2");
    fireEvent.click(jumpChip);
    expect(container.querySelector('.wb-bar-card[data-bar="2"]')).toHaveClass("focused");

    fireEvent.click(toggleBtn);
    expect(container.querySelector("#notices .wb-notices-list")).not.toBeInTheDocument();

    // Status bar #barJumpInput jumps to bar 1 on Enter
    const barJumpInput = container.querySelector("#barJumpInput") as HTMLInputElement;
    expect(barJumpInput).toBeInTheDocument();
    fireEvent.change(barJumpInput, { target: { value: "1" } });
    fireEvent.keyDown(barJumpInput, { key: "Enter" });
    expect(container.querySelector('.wb-bar-card[data-bar="1"]')).toHaveClass("focused");

    // Typing "2" into #barJumpInput jumps back to bar 2
    fireEvent.change(barJumpInput, { target: { value: "2" } });
    fireEvent.keyDown(barJumpInput, { key: "Enter" });
    expect(container.querySelector('.wb-bar-card[data-bar="2"]')).toHaveClass("focused");
  });

  it("shows unmarked individual rest bars in the editor and a single multirest in the performance score", async () => {
    localStorage.clear();
    const fixture = makeSongFixture();
    const song: SongPayload = {
      ...fixture,
      total: 5,
      bars: Array.from({ length: 5 }, (_, i) => ({ bar: i + 1, imgBar: i + 1, mr: i === 0 ? 4 : 0 })),
      grid: fixture.grid.map((row) => [...Array<CellState>(64).fill(CELL_OFF), ...row.slice(0, 16)]),
      barBpm: {},
      systemBreaks: [],
      dynamics: [],
      hasAudio: false,
    };
    stubFetchWithWarnings([], song);
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(5));
    const headers = Array.from(container.querySelectorAll(".wb-bar-head")).slice(0, 4);
    expect(headers.map((header) => header.querySelector(".wb-bar-num-pill")?.textContent)).toEqual(["#1", "#2", "#3", "#4"]);
    headers.forEach((header) => expect(header).not.toHaveTextContent("×4"));

    fireEvent.click(container.querySelector("#performanceBtn")!);
    const rest = container.querySelector(".wb-performance-modal .vf-covered-bars-label");
    expect(rest).toHaveTextContent("1–4");
    expect(container.querySelectorAll(".wb-performance-modal svg .vf-score-measure")).toHaveLength(2);
  });

  it("keeps OMR bar crops visible when playing and enlarges the original image", async () => {
    const song = makeSongFixture();
    song.source = "omr";
    song.hasVideo = true;
    song.bars[1].img = false;
    stubFetchWithWarnings([], song);
    const startSpy = vi.spyOn(WorkbenchAudioEngine.prototype, "start")
      .mockImplementation(async (_song, barIndex, cellIndex, onTick, auditionBar = null) => {
        onTick({ playing: true, barIndex, cellIndex, auditionBar });
      });
    try {
      const { container, findByText, getByRole } = render(<App />);
      fireEvent.click(await findByText("DemoBeat"));
      const firstBar = await waitFor(() => {
        const bar = container.querySelector('.wb-bar-card[data-bar="1"]');
        expect(bar).toBeInTheDocument();
        return bar!;
      });
      const secondBar = container.querySelector('.wb-bar-card[data-bar="2"]')!;
      const originalFrame = firstBar.querySelector(".wb-bar-preview");
      fireEvent.click(firstBar.querySelector(".wb-bar-source-btn")!);
      fireEvent.click(firstBar.querySelector(".wb-bar-audition-btn")!);
      expect(firstBar).toHaveClass("playing");
      expect(firstBar.querySelector(".wb-bar-preview")).toBe(originalFrame);
      const image = firstBar.querySelector(".wb-source-img")!;
      expect(image).toBeInTheDocument();
      expect(firstBar.querySelector("video")).not.toBeInTheDocument();
      expect(secondBar.querySelector(".wb-bar-source-btn")).not.toBeInTheDocument();
      fireEvent.click(image);
      const dialog = getByRole("dialog", { name: /original image|原图/i });
      expect(dialog.querySelector("img")).toHaveAttribute("src", image.getAttribute("src"));
    } finally {
      startSpy.mockRestore();
    }
  });

  it("enlarges non-OMR video and preserves bar audition and wheel controls", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    song.source = "adt";
    song.hasVideo = true;
    stubFetchWithWarnings([], song);
    let activeOnTick: ((state: PlaybackState) => void) | null = null;
    const startSpy = vi
      .spyOn(WorkbenchAudioEngine.prototype, "start")
      .mockImplementation(async (_song, fromBar, fromCell, onTick, auditionBar = null) => {
        activeOnTick = onTick;
        onTick({ playing: true, barIndex: fromBar, cellIndex: fromCell, auditionBar });
      });
    const stopSpy = vi.spyOn(WorkbenchAudioEngine.prototype, "stop").mockImplementation(() => {
      activeOnTick?.({ playing: false, barIndex: 0, cellIndex: 0, auditionBar: null });
    });

    try {
      const { container, findByText, getByRole } = render(<App />);

      fireEvent.click(await findByText("DemoBeat"));
      await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

      // Click bar 2 header plays bar 2 once WITHOUT auto-selecting cell 0
      const bar2Head = container.querySelector('.wb-bar-card[data-bar="2"] .wb-bar-head')!;
      fireEvent.click(bar2Head);
      expect(container.querySelector('.wb-bar-card[data-bar="2"] .drum-cell.selected')).toBeNull();
      expect(startSpy).toHaveBeenLastCalledWith(
        expect.anything(),
        1,
        0,
        expect.any(Function),
        1,
        expect.objectContaining({ playOnce: true }),
      );
      await waitFor(() => expect(container.querySelector('.wb-bar-card[data-bar="2"]')).toHaveClass("playing"));

      // Clicking bar 2 header again before completion stops cleanly without leaving a playhead at the end
      fireEvent.click(bar2Head);
      await waitFor(() => {
        expect(container.querySelector('.wb-bar-card[data-bar="2"]')).not.toHaveClass("playing");
        expect(container.querySelector('.wb-bar-card[data-bar="2"] .drum-grid-playhead')).not.toBeInTheDocument();
        expect(container.querySelector('.wb-bar-card[data-bar="2"] .vexflow-stave-playhead')).not.toBeInTheDocument();
      });

      // Restart bar 2 once, then click the right-side loop button to switch into looping mode
      fireEvent.click(bar2Head);
      await waitFor(() => expect(container.querySelector('.wb-bar-card[data-bar="2"]')).toHaveClass("playing"));
      const bar2LoopBtn = container.querySelector('.wb-bar-card[data-bar="2"] .wb-bar-audition-btn')!;
      fireEvent.click(bar2LoopBtn);
      expect(startSpy).toHaveBeenLastCalledWith(
        expect.anything(),
        1,
        0,
        expect.any(Function),
        1,
        expect.not.objectContaining({ playOnce: true }),
      );
      await waitFor(() => expect(bar2LoopBtn).toHaveAttribute("aria-pressed", "true"));

      // Second click on the loop button toggles loop audition off
      fireEvent.click(bar2LoopBtn);
      await waitFor(() =>
        expect(container.querySelector('.wb-bar-card[data-bar="2"]')).not.toHaveClass("playing"),
      );

      // Clicking beat ruler cell seeks resting playhead cursor across grid and VexFlow stave without marking the bar as playing
      const beat3 = container.querySelectorAll('.wb-bar-card[data-bar="1"] .drum-grid-beat-cell')[8]!;
      fireEvent.click(beat3);
      expect(container.querySelector('.wb-bar-card[data-bar="1"] .drum-grid-playhead')).toBeInTheDocument();
      expect(container.querySelector('.wb-bar-card[data-bar="1"] .vexflow-stave-playhead')).toBeInTheDocument();
      expect(container.querySelector('.wb-bar-card[data-bar="1"]')).not.toHaveClass("playing");

      const bar2Beat3 = container.querySelectorAll('.wb-bar-card[data-bar="2"] .drum-grid-beat-cell')[8]!;
      fireEvent.click(bar2Beat3);
      // Status bar uses beat-count format (e.g. 3, 1&) and hides drum name outside keyboard navigation
      const hudFocus = container.querySelector(".wb-hud-focus")!;
      expect(hudFocus.tagName).toBe("BUTTON");
      expect(hudFocus.textContent).toMatch(/#2 · 3$/);
      expect(hudFocus.textContent).not.toMatch(/Hi-Hat|Snare|Kick|China/);
      // Half-beat cell shows 1& matching the bar ruler notation
      const bar2OneAnd = container.querySelectorAll('.wb-bar-card[data-bar="2"] .drum-grid-beat-cell')[2]!;
      fireEvent.click(bar2OneAnd);
      expect(container.querySelector(".wb-hud-focus")?.textContent).toMatch(/#2 · 1&$/);
      fireEvent.click(bar2Beat3);
      const scrollSpy = vi.fn();
      (container.querySelector('.wb-bar-card[data-bar="2"]') as HTMLElement).scrollIntoView = scrollSpy;
      fireEvent.click(hudFocus);
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      // Keyboard navigation adds the drum name AFTER the beat-count position
      fireEvent.keyDown(window, { key: "ArrowRight" });
      expect(container.querySelector(".wb-hud-focus")?.textContent).toMatch(/#\d+ · \d+(?:[ea&])? · .+/);
      fireEvent.pointerDown(window);
      expect(container.querySelector(".wb-hud-focus")?.textContent).toMatch(/#2 · 3$/);
      fireEvent.click(container.querySelector("#play")!);
      expect(startSpy).toHaveBeenLastCalledWith(expect.anything(), 1, 8, expect.any(Function), null, expect.objectContaining({ countIn: 0 }));
      fireEvent.click(container.querySelector("#stop")!);
      expect(container.querySelector('.wb-bar-card[data-bar="2"] .drum-grid-playhead')).not.toBeInTheDocument();
      expect(container.querySelector('.wb-bar-card[data-bar="1"] .drum-grid-playhead')).toBeInTheDocument();
      expect(container.querySelector('.wb-bar-card[data-bar="1"]')).not.toHaveClass("playing");
      fireEvent.click(container.querySelector("#play")!);
      expect(startSpy).toHaveBeenLastCalledWith(expect.anything(), 0, 0, expect.any(Function), null, expect.any(Object));
      fireEvent.click(container.querySelector("#stop")!);

      const firstBar = container.querySelector('.wb-bar-card[data-bar="1"]')!;
      const originalFrame = firstBar.querySelector(".wb-bar-preview");
      fireEvent.click(container.querySelector("#barVideoBtn")!);
      expect(firstBar.querySelector(".wb-source-video")).toBeInTheDocument();
      expect(firstBar.querySelector(".wb-source-img")).not.toBeInTheDocument();
      expect(firstBar.querySelector(".wb-bar-preview")).toBe(originalFrame);

      const firstAudition = firstBar.querySelector(".wb-bar-audition-btn")!;
      fireEvent.click(firstAudition);
      const inlineVideo = firstBar.querySelector("video")!;
      Object.defineProperty(inlineVideo, "readyState", { value: 1 });
      inlineVideo.currentTime = 0.65;
      fireEvent.click(inlineVideo);
      const videoDialog = getByRole("dialog", { name: /original video|原视频/i });
      const enlargedVideo = videoDialog.querySelector("video")!;
      expect(enlargedVideo).toHaveAttribute("controls");
      expect(enlargedVideo).toHaveAttribute("src", inlineVideo.getAttribute("src"));
      Object.defineProperty(enlargedVideo, "readyState", { value: 1 });
      Object.defineProperty(enlargedVideo, "duration", { value: 10 });
      const playSpy = vi.spyOn(enlargedVideo, "play").mockResolvedValue(undefined);
      fireEvent.loadedMetadata(enlargedVideo);
      expect(enlargedVideo.currentTime).toBeCloseTo(0.65);
      expect(playSpy).toHaveBeenCalled();
      // Hitting bar 1 end (bpm=120, offsetMs=-150 -> 0.15s..2.15s) wraps back to bar start
      enlargedVideo.currentTime = 2.15;
      fireEvent.timeUpdate(enlargedVideo);
      expect(enlargedVideo.currentTime).toBeCloseTo(0.15);
      playSpy.mockRestore();
      fireEvent.click(within(videoDialog).getByRole("button", { name: /Close|关闭/ }));
      fireEvent.click(firstAudition);

      // Opening enlarged video while paused still auto-plays and loops the bar range
      fireEvent.click(firstBar.querySelector(".wb-source-strip")!);
      const pausedDialog = getByRole("dialog", { name: /original video|原视频/i });
      const pausedVideo = pausedDialog.querySelector("video")!;
      const pausedPlaySpy = vi.spyOn(pausedVideo, "play").mockResolvedValue(undefined);
      Object.defineProperty(pausedVideo, "readyState", { value: 1 });
      Object.defineProperty(pausedVideo, "duration", { value: 10 });
      fireEvent.loadedMetadata(pausedVideo);
      expect(pausedVideo.currentTime).toBeCloseTo(0.15);
      expect(pausedPlaySpy).toHaveBeenCalled();
      pausedPlaySpy.mockRestore();
      fireEvent.click(within(pausedDialog).getByRole("button", { name: /Close|关闭/ }));

      // Mouse-wheel fine tuning on #bpmIn (120 -> 121 -> 126) and drum offset #offIn (150 -> 160 -> 110)
      const bpmIn = container.querySelector("#bpmIn") as HTMLInputElement;
      fireEvent.wheel(bpmIn, { deltaY: -100 });
      expect(Number(bpmIn.value)).toBe(121);
      fireEvent.wheel(bpmIn, { deltaY: -100, shiftKey: true });
      expect(Number(bpmIn.value)).toBe(126);

      const offIn = container.querySelector("#offIn") as HTMLInputElement;
      fireEvent.wheel(offIn, { deltaY: -100 });
      expect(Number(offIn.value)).toBe(160);
      fireEvent.wheel(offIn, { deltaY: 100, shiftKey: true });
      expect(Number(offIn.value)).toBe(110);
    } finally {
      startSpy.mockRestore();
      stopSpy.mockRestore();
    }
  });

  it("renders sidebar collapse beside library title, moves ingest controls to ImportHub, and supports 8-kit sounds in SettingsModal", async () => {
    localStorage.clear();
    stubFetchWithWarnings([]);

    const sidebarRender = render(
      <LibrarySidebar
        lang="zh"
        songs={[]}
        currentName={null}
        width={248}
        onToggleCollapse={vi.fn()}
        onSelectSong={vi.fn()}
        onProcessSong={vi.fn(async () => {})}
        onRenameSong={vi.fn(async () => {})}
        onDeleteSong={vi.fn(async () => {})}
        onRestoreOriginal={vi.fn(async () => {})}
      />,
    );

    expect(sidebarRender.container.querySelector(".wb-sidebar-head #libraryToggle")).toBeInTheDocument();
    expect(sidebarRender.container.querySelector(".wb-ingest")).toBeNull();

    const hubRender = render(
      <ImportHub
        embedded
        lang="zh"
        busy={false}
        onFetchUrl={vi.fn(async () => {})}
        onUploadFile={vi.fn(async () => {})}
        onOpenAIImport={vi.fn()}
      />,
    );

    const uploadBtn = hubRender.container.querySelector("#uploadBtn")!;
    const aiBtn = hubRender.container.querySelector("#aiImportBtn")!;
    expect(uploadBtn).toBeInTheDocument();
    expect(aiBtn).toBeInTheDocument();
    expect(hubRender.container.querySelector(".wb-route-group")).toBeNull();
    expect(hubRender.container.querySelector(".wb-omr-step-row")).toBeNull();
    expect(hubRender.container.querySelector("#fetchUrl")).toBeInTheDocument();
    expect(hubRender.container.querySelector("#fetchName")).toBeInTheDocument();
    expect(hubRender.container.querySelector("#fetchRoute")).toBeInTheDocument();
    expect(hubRender.container.querySelector("#aiImportBtn")).toBeInTheDocument();
    expect(hubRender.container.querySelector("#fetchBtn")).toBeNull();
    expect(hubRender.container.querySelector("#fileIn")).toBeInTheDocument();
    expect(hubRender.container.querySelector("details")).toBeNull();
    expect(hubRender.container.querySelector(".wb-ingest-hint")).toBeNull();
    expect(hubRender.queryByRole("button", { name: /曲库备份/ })).toBeNull();

    const settingsRender = render(
      <SettingsModal
        open
        initialTab="sounds"
        lang="zh"
        themeName="Light"
        drumKit="rock"
        drumVariants={{}}
        aiSettings={{ endpoint: "", model: "", key: "" }}
        updateState={{ status: "idle", currentVersion: "0.3.0", canInstall: false, loaded: true }}
        onChangeTheme={vi.fn()}
        onChangeLang={vi.fn()}
        onSelectDrumKit={vi.fn()}
        onSelectVariant={vi.fn()}
        onPreviewDrum={vi.fn()}
        onPreviewKitGroove={vi.fn()}
        onSaveAISettings={vi.fn()}
        onUpdateStateChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(settingsRender.baseElement.querySelectorAll(".wb-sound-row").length).toBeGreaterThanOrEqual(10);
    });
    expect(settingsRender.baseElement.querySelector("#drumKitSelect")).toBeInTheDocument();
    // general, sounds, ai, backup, updates + the diagnostics tab added for log export.
    expect(settingsRender.baseElement.querySelectorAll('.wb-settings-nav button').length).toBe(6);
    for (const row of Array.from(settingsRender.baseElement.querySelectorAll(".wb-sound-row"))) {
      // Each drum's sound is picked with the shared wheel control, not an OS-native <select>.
      expect(row.querySelector(".wb-wheel-select.wb-sound-select .wb-wheel-trigger")).toBeInTheDocument();
      expect(row.querySelector("select:not(.wb-wheel-native-proxy)")).toBeNull();
      expect(row.querySelector("button")).toBeInTheDocument();
      const uploadBtn = row.querySelector("button.wb-sound-upload-btn");
      expect(uploadBtn).toBeInTheDocument();
      expect(uploadBtn?.nextElementSibling).toMatchObject({ tagName: "INPUT", type: "file" });
    }
    settingsRender.unmount();
  });

  it("removes brand mark/subtitle, uses single settings trigger, supports 4 bars per row, and aligns DrumGrid lane colors", async () => {
    localStorage.clear();
    stubFetchWithWarnings([]);
    const { container, findByText } = render(<App />);

    expect(container.querySelector(".wb-topbar .wb-brand-mark")).toBeNull();
    expect(container.querySelector(".wb-topbar .wb-brand-sub")).toBeNull();
    expect(container.querySelector("#desktopSettings")).toBeInTheDocument();
    expect(container.querySelector("#save")).toBeInTheDocument();
    expect(container.querySelector("#convertScore")).toBeInTheDocument();

    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    const barsEl = container.querySelector("#bars")!;
    expect(barsEl).toHaveAttribute("data-bars-per-row", "auto");
    // Bars per row and drum icons are controlled from Settings.
    expect(container.querySelector("#editorToolbar #barsPerRowSelect")).toBeNull();
    expect(container.querySelector(".drum-grid-label-text")).toBeNull();
    expect(container.querySelector(".wb-bar-card .drum-grid-labels")).toBeNull();

    fireEvent.click(container.querySelector("#desktopSettings")!);
    const settingsDialog = await waitFor(() => {
      const d = document.querySelector("#desktopSettingsModal");
      expect(d).toBeInTheDocument();
      return d!;
    });
    const barsSelect = settingsDialog.querySelector("#barsPerRowSelect") as HTMLSelectElement;
    expect(barsSelect).toBeInTheDocument();
    fireEvent.change(barsSelect, { target: { value: "4" } });
    expect(barsEl).toHaveAttribute("data-bars-per-row", "4");

    fireEvent.change(barsSelect, { target: { value: "1" } });
    expect(barsEl).toHaveAttribute("data-bars-per-row", "1");

    const showIconsSwitch = within(settingsDialog as HTMLElement).getByRole("switch", { name: /^(Show Drum Icons|显示鼓件图标)$/ });
    expect(showIconsSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(showIconsSwitch);
    const drumLane = container.querySelector(".wb-bar-card .drum-grid-label")!;
    expect(drumLane.querySelector("svg")).toBeInTheDocument();
    expect(drumLane.textContent?.trim()).toBe("");
    expect(drumLane).toHaveAttribute("aria-label");
    fireEvent.click(showIconsSwitch);
    expect(container.querySelector(".wb-bar-card .drum-grid-labels")).toBeNull();

    const gridRender = render(
      <DrumGrid
        barIndex={0}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        barGrid={[Array(16).fill(0), Array(16).fill(0), Array(16).fill(0)]}
        cellsPerBar={16}
        onCellChange={vi.fn()}
        onTupletSlotChange={vi.fn()}
      />,
    );
    const rows = Array.from(gridRender.container.querySelectorAll(".drum-grid-row")) as HTMLElement[];
    expect(rows[0].style.getPropertyValue("--drum-color")).toBe("#60a5fa");
    expect(rows[1].style.getPropertyValue("--drum-color")).toBe("#22d3ee");
    expect(rows[2].style.getPropertyValue("--drum-color")).toBe("#a78bfa");
  });
});

describe("Narrow-viewport chrome alignment with Drummer header & transport", () => {
  function renderToolbar(overrides: Partial<React.ComponentProps<typeof EditorToolbar>> = {}) {
    const onPlayRateChange = vi.fn();
    const onBpmChange = vi.fn();
    const toolbar = (props: Partial<React.ComponentProps<typeof EditorToolbar>> = {}) => (
      <EditorToolbar
        lang="en"
        hasSong
        bpm={120}
        offsetMs={0}
        hasAudio
        hasFullScore={false}
        playing={false}
        playRate={1}
        drumVol={0.85}
        bgmVol={0.7}
        canUndo={false}
        canRedo={false}
        showNotation
        showSource={false}
        selectionLabel=""
        onBpmChange={onBpmChange}
        onApplyBpmAll={vi.fn()}
        onDetectTempo={vi.fn()}
        onOffsetChange={vi.fn()}
        onTogglePlay={vi.fn()}
        onStop={vi.fn()}
        onPlayRateChange={onPlayRateChange}
        onDrumVolChange={vi.fn()}
        onBgmVolChange={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onToggleNotation={vi.fn()}
        onToggleSource={vi.fn()}
        onOpenFullScore={vi.fn()}
        onOpenPerformance={vi.fn()}
        onAttachAudio={vi.fn()}
        onReplaceScore={vi.fn()}
        onSeparateStems={vi.fn()}
        onCycleTuplet={vi.fn()}
        onCycleDynamics={vi.fn()}
        onExport={vi.fn()}
        onSave={vi.fn()}
        {...overrides}
        {...props}
      />
    );
    const utils = render(toolbar());
    return { ...utils, rerenderToolbar: (props: Partial<React.ComponentProps<typeof EditorToolbar>>) => utils.rerender(toolbar(props)), onPlayRateChange, onBpmChange };
  }

  it("builds the first toolbar row in Drummer header order with the transport capsule last", () => {
    const { container } = renderToolbar();
    const row = container.querySelector(".wb-toolbar-row") as HTMLElement;

    // Drummer header: [◀ rate-] [− bpm-] [BPM readout] [+ bpm+] [▶ rate+]
    const order = Array.from(row.querySelectorAll<HTMLElement>("[data-toolbar-id]")).map(
      (el) => el.dataset.toolbarId,
    );
    expect(order.slice(0, 5)).toEqual(["rate-decrease", "bpm-decrease", "bpm-readout", "bpm-increase", "rate-increase"]);
    // The transport capsule is the last element of the row and is pushed to the trailing edge.
    const children = Array.from(row.children) as HTMLElement[];
    expect(children[children.length - 1]).toHaveClass("wb-transport-capsule");
    expect(children[children.length - 1]).toHaveAttribute("data-toolbar-id", "transport");
  });

  it("collapses row 1 labels when .wb-toolbar-lead overflows even though the outer row does not", () => {
    const { container, rerenderToolbar } = renderToolbar({ lang: "zh" });
    const row1 = container.querySelector(".wb-toolbar-transport-row") as HTMLElement;
    const lead1 = row1.querySelector(".wb-toolbar-lead") as HTMLElement;

    // Outer row never reports overflow because .wb-toolbar-lead has overflow-x: auto; flex: 1 1 0; min-width: 0.
    Object.defineProperty(row1, "clientWidth", { configurable: true, get: () => 1000 });
    Object.defineProperty(row1, "scrollWidth", { configurable: true, get: () => 1000 });

    let currentLang = "en";
    const leadWidthsByCollapse: Record<string, Record<string, number>> = {
      zh: { "0": 880, "1": 800, "2": 700, "3": 660, "4": 620 },
      en: { "0": 1150, "1": 980, "2": 860, "3": 800, "4": 740 },
    };
    Object.defineProperty(lead1, "clientWidth", { configurable: true, get: () => 900 });
    Object.defineProperty(lead1, "scrollWidth", {
      configurable: true,
      get: () => leadWidthsByCollapse[currentLang][row1.dataset.collapse ?? "0"] ?? 900,
    });

    currentLang = "en";
    rerenderToolbar({ lang: "en" });
    expect(row1.dataset.collapse).toBe("2");

    currentLang = "zh";
    rerenderToolbar({ lang: "zh" });
    expect(row1.dataset.collapse).toBe("0");
  });

  it("cycles both volume readouts through Drummer presets and omits the redundant Shuffle badge", () => {
    const onDrumVolChange = vi.fn();
    const onBgmVolChange = vi.fn();
    const { container, getByRole, queryByText } = renderToolbar({
      drumVol: 1, bgmVol: 0.3, grooveFeel: "shuffle-8", onDrumVolChange, onBgmVolChange,
    });
    fireEvent.click(getByRole("button", { name: /drum volume.*100%/i }));
    fireEvent.click(getByRole("button", { name: /backing track volume.*30%/i }));
    expect(onDrumVolChange).toHaveBeenCalledWith(0);
    expect(onBgmVolChange).toHaveBeenCalledWith(0.5);
    expect((container.querySelector("#grooveFeel") as HTMLSelectElement).value).toBe("shuffle-8");
    expect(queryByText(/Shuffle 𝅘𝅥𝅮𝅘𝅥𝅮=𝅘𝅥𝅘𝅥𝅮/)).toBeNull();
  });

  it("toggles drum and backing mute independently and restores their last audible levels", () => {
    const onBgmVolChange = vi.fn();
    const onDrumVolChange = vi.fn();
    const { getByRole, rerenderToolbar } = renderToolbar({ drumVol: 0.85, bgmVol: 0.8, onDrumVolChange, onBgmVolChange });
    const muteButton = getByRole("button", { name: "Mute BGM" });
    const drumMute = getByRole("button", { name: "Mute drums" });
    fireEvent.click(drumMute);
    expect(onDrumVolChange).toHaveBeenLastCalledWith(0);
    expect(onBgmVolChange).not.toHaveBeenCalled();
    rerenderToolbar({ drumVol: 0 });
    expect(drumMute).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(drumMute);
    expect(onDrumVolChange).toHaveBeenLastCalledWith(0.85);
    expect(muteButton).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(muteButton);
    expect(onBgmVolChange).toHaveBeenLastCalledWith(0);
    rerenderToolbar({ bgmVol: 0 });
    expect(muteButton).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(muteButton);
    expect(onBgmVolChange).toHaveBeenLastCalledWith(0.8);
  });

  it("replaces the #playRate select with a Drummer-aligned tempo group supporting ±0.05 stepping, click-to-cycle presets, and effective BPM display", () => {
    const { container, onPlayRateChange, rerenderToolbar } = renderToolbar({ bpm: 120, playRate: 1 });
    const group = container.querySelector("#playRate") as HTMLElement;
    expect(group).toBeInTheDocument();
    expect(group).toHaveAttribute("role", "group");
    expect(group).toHaveAttribute("aria-label", "Rate / BPM");
    expect(group).toHaveAttribute("data-value", "1");
    expect(container.querySelector("select#playRate")).toBeNull();

    const dec = group.querySelector('[data-toolbar-id="rate-decrease"]') as HTMLButtonElement;
    const inc = group.querySelector('[data-toolbar-id="rate-increase"]') as HTMLButtonElement;
    const cycleBtn = group.querySelector(".wb-bpm-rate-btn") as HTMLButtonElement;
    expect(dec).toHaveAttribute("aria-label", "Decrease rate");
    expect(inc).toHaveAttribute("aria-label", "Increase rate");
    expect(cycleBtn).toHaveTextContent("BPM");

    // <> steps smoothly by ±0.05 matching Drummer
    fireEvent.click(inc);
    expect(onPlayRateChange).toHaveBeenLastCalledWith(1.05);
    fireEvent.click(dec);
    expect(onPlayRateChange).toHaveBeenLastCalledWith(0.95);

    // Clicking the BPM / x<rate> toggle cycles Drummer presets 1 -> 0.75 -> 0.5 -> 1
    fireEvent.click(cycleBtn);
    expect(onPlayRateChange).toHaveBeenLastCalledWith(0.75);

    rerenderToolbar({ bpm: 120, playRate: 0.75 });
    expect((container.querySelector("#bpmIn") as HTMLInputElement).value).toBe("90");
    expect(container.querySelector(".wb-bpm-rate-btn")).toHaveTextContent("x0.75");
    fireEvent.click(container.querySelector(".wb-bpm-rate-btn")!);
    expect(onPlayRateChange).toHaveBeenLastCalledWith(0.5);

    rerenderToolbar({ bpm: 120, playRate: 0.5 });
    expect((container.querySelector("#bpmIn") as HTMLInputElement).value).toBe("60");
    expect(container.querySelector(".wb-bpm-rate-btn")).toHaveTextContent("x0.5");
    fireEvent.click(container.querySelector(".wb-bpm-rate-btn")!);
    expect(onPlayRateChange).toHaveBeenLastCalledWith(1);
  });

  it("clamps rate stepping at the engine bounds [0.25, 2.0] and places the offset icon before its clickable label", () => {
    const onOpenOffset = vi.fn();
    const { container, onPlayRateChange, rerenderToolbar } = renderToolbar({ playRate: 0.25, onOpenOffset });
    const group = container.querySelector("#playRate") as HTMLElement;
    const dec = group.querySelector('[data-toolbar-id="rate-decrease"]') as HTMLButtonElement;
    const inc = group.querySelector('[data-toolbar-id="rate-increase"]') as HTMLButtonElement;
    expect(dec).toBeDisabled();
    fireEvent.click(dec);
    expect(onPlayRateChange).not.toHaveBeenCalled();

    rerenderToolbar({ playRate: 2, onOpenOffset });
    expect(inc).toBeDisabled();

    // Backing offset icon sits before the Offset label inside one shared clickable trigger button
    const offsetBtn = container.querySelector("#backingOffsetWaveform") as HTMLButtonElement;
    expect(offsetBtn).toBeInTheDocument();
    const svg = offsetBtn.querySelector("svg")!;
    const label = offsetBtn.querySelector(".wb-field-label")!;
    expect(svg).toBeInTheDocument();
    expect(label).toBeInTheDocument();
    expect(Boolean(svg.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    fireEvent.click(label);
    expect(onOpenOffset).toHaveBeenCalledOnce();
  });

  it("keeps #bpmIn as a number input inside the borderless large readout", () => {
    const { container, onBpmChange } = renderToolbar();
    const bpmIn = container.querySelector("#bpmIn") as HTMLInputElement;
    expect(bpmIn).toHaveAttribute("type", "number");
    expect(bpmIn.closest(".wb-bpm-hero")).not.toBeNull();
    expect(bpmIn.closest(".wb-bpm-stepper")).toBeNull();

    fireEvent.wheel(bpmIn, { deltaY: -100 });
    expect(onBpmChange).toHaveBeenLastCalledWith(121);

    const dec = container.querySelector('[data-toolbar-id="bpm-decrease"]') as HTMLButtonElement;
    fireEvent.click(dec);
    expect(onBpmChange).toHaveBeenLastCalledWith(119);
  });

  it("keeps #play and #stop inside the capsule and disables them without a song", () => {
    const { container } = renderToolbar({ hasSong: false });
    expect(container.querySelector(".wb-transport-capsule #play")).toBeDisabled();
    expect(container.querySelector(".wb-transport-capsule #stop")).toBeDisabled();
    expect(container.querySelector('[data-toolbar-id="bpm-decrease"]')).toBeDisabled();
  });

  describe("Beat Dots meter popover", () => {
    const BEATS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16"];
    const VALUES = ["2", "4", "8", "16"];

    /** Opens the popover from the Beat Dots trigger and returns its two wheels. */
    function openMeter(overrides: Partial<React.ComponentProps<typeof EditorToolbar>> = {}) {
      const onMeterChange = vi.fn();
      const utils = renderToolbar({ meter: [4, 4], onMeterChange, ...overrides });
      const trigger = utils.container.querySelector(".wb-beat-dots") as HTMLButtonElement;
      fireEvent.click(trigger);
      const find = <T extends Element>(selector: string) =>
        utils.container.querySelector<T>(selector);
      const wheelsNow = () => Array.from(utils.container.querySelectorAll(".wb-meter-popover .wb-wheel-select"));
      const wheelValues = () =>
        wheelsNow().map((wheel) => (wheel.querySelector("select") as HTMLSelectElement).value);
      // Re-queried on every call: Apply closes the popover, and reopening builds new elements.
      const setWheel = (index: number, value: string) => {
        fireEvent.change(wheelsNow()[index].querySelector("select") as HTMLSelectElement, {
          target: { value },
        });
      };
      return { ...utils, onMeterChange, trigger, popover: () => utils.container.querySelector(".wb-meter-popover"), find, wheelValues, setWheel };
    }

    it("renders one dot per beat of the real meter, so 6/8 shows six dots, not three", () => {
      const { container } = renderToolbar({ meter: [6, 8] });
      expect(container.querySelectorAll(".wb-beat-dot")).toHaveLength(6);
    });

    it("is a real button named by the meter, not a decorative aria-hidden strip", () => {
      const { trigger } = openMeter();
      expect(trigger.tagName).toBe("BUTTON");
      expect(trigger).not.toHaveAttribute("aria-hidden");
      expect(trigger).toHaveAttribute("aria-label", "Time signature 4/4");
      expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    });

    it("stays disabled without a song", () => {
      const { trigger } = openMeter({ hasSong: false });
      expect(trigger).toBeDisabled();
    });

    it("opens with two wheels — beats and note value — pre-set to the current meter", () => {
      const { popover, wheelValues } = openMeter({ meter: [7, 8] });
      expect(popover()).toBeInTheDocument();
      expect(wheelValues()).toEqual(["7", "8"]);
    });

    it("offers Drummer's range: 1–16 beats over 2, 4, 8 and 16", () => {
      const { container } = openMeter();
      const [beats, value] = Array.from(
        container.querySelectorAll<HTMLSelectElement>(".wb-meter-popover .wb-wheel-select select"),
      );
      expect(Array.from(beats.options).map((o) => o.value)).toEqual(BEATS);
      expect(Array.from(value.options).map((o) => o.value)).toEqual(VALUES);
    });

    it("shows a separate engraving icon without adding glyphs to note value labels", () => {
      const { popover, getByRole } = openMeter();
      const noteValue = popover()!.querySelectorAll<HTMLButtonElement>(".wb-wheel-trigger")[1];
      expect(noteValue).toHaveAccessibleName(/Quarter note/);
      expect(noteValue.querySelector(".wb-meter-note-icon")).toHaveAttribute("aria-hidden", "true");
      expect(popover()!.querySelector(".wb-meter-slash")).toHaveAttribute("aria-hidden", "true");
      fireEvent.click(noteValue);
      const options = ["Half note", "Quarter note", "Eighth note", "Sixteenth note"];
      const icons = options.map((name) => getByRole("option", { name }).querySelector(".wb-meter-note-icon")?.textContent);
      expect(icons).toEqual(["\uE1D3", "\uE1D5", "\uE1D7", "\uE1D9"]);
    });

    it("applies a new meter only once both wheels agree, and reports a real [beats, value] pair", () => {
      const { onMeterChange, wheelValues, setWheel } = openMeter({ meter: [4, 4] });
      setWheel(0, "6");
      setWheel(1, "8");
      expect(wheelValues()).toEqual(["6", "8"]);
      fireEvent.click(document.querySelector(".wb-meter-apply") as HTMLButtonElement);
      expect(onMeterChange).toHaveBeenCalledTimes(1);
      expect(onMeterChange).toHaveBeenCalledWith([6, 8]);
    });

    it("submits from the keyboard and closes on Escape without applying", () => {
      const { onMeterChange, popover, setWheel } = openMeter({ meter: [4, 4] });
      setWheel(0, "5");
      fireEvent.keyDown(document.querySelector(".wb-meter-popover") as HTMLElement, { key: "Escape" });
      expect(popover()).toBeNull();
      expect(onMeterChange).not.toHaveBeenCalled();
    });

    it("never reports an invalid pair because every offered combination is valid", () => {
      const { find, onMeterChange, trigger, setWheel } = openMeter({ meter: [4, 4] }); // opened by the helper
      let opened = true;
      for (const b of BEATS) {
        for (const v of VALUES) {
          onMeterChange.mockClear();
          if (!opened) fireEvent.click(trigger); // Apply closes the popover; reopen it for the next pair.
          opened = false;
          setWheel(0, b);
          setWheel(1, v);
          fireEvent.click(find(".wb-meter-apply") as HTMLButtonElement);
          if (b === "4" && v === "4") {
            // Choosing the meter the score already has is a no-op, not an edit.
            expect(onMeterChange, `pair ${b}/${v}`).not.toHaveBeenCalled();
          } else {
            expect(onMeterChange, `pair ${b}/${v}`).toHaveBeenLastCalledWith([Number(b), Number(v)]);
          }
        }
      }
    });

    it("does not report a meter equal to the one already set", () => {
      const { find, onMeterChange, setWheel } = openMeter({ meter: [6, 8] });
      setWheel(0, "6");
      setWheel(1, "8");
      fireEvent.click(find(".wb-meter-apply") as HTMLButtonElement);
      expect(onMeterChange).not.toHaveBeenCalled();
    });
  });

  it("aligns the TopBar action groups to the trailing edge without wrapping", () => {
    const { container } = render(
      <TopBar
        lang="en"
        sidebarOpen
        updateState={{ status: "idle", currentVersion: "0.3.0", canInstall: false }}
        onToggleSidebar={vi.fn()}
        onToggleAgent={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenShortcuts={vi.fn()}
      />,
    );
    const topbar = container.querySelector(".wb-topbar") as HTMLElement;
    const actions = container.querySelector(".wb-topbar-actions") as HTMLElement;
    expect(topbar).toHaveClass("wb-topbar");
    expect(actions.parentElement).toBe(topbar);
    // Brand stays on the leading edge, every action group lives inside the trailing block.
    expect(topbar.firstElementChild).toHaveClass("wb-topbar-left");
    expect(topbar.lastElementChild).toBe(actions);
    // Two groups remain in the header: Agent, and Shortcuts + Settings. Export/Save moved to the
    // editor ribbon, AI Import to the home hub, and the palette trigger to the status bar.
    expect(actions.querySelectorAll(":scope > .wb-topbar-group")).toHaveLength(2);
    const groups = actions.querySelectorAll(":scope > .wb-topbar-group");
    expect(groups[0]).toContainElement(container.querySelector("#agentToggle"));
    expect(groups[1].lastElementChild).toHaveAttribute("id", "desktopSettings");
    // The bar never wraps: it is a single non-wrapping row and the actions block is pushed to the
    // trailing edge with an auto margin (auto margins are ignored inside a wrapping flex container).
    const bar = cssRule(".wb-topbar");
    expect(bar).toMatch(/flex-wrap:\s*nowrap/);
    const actionsRule = cssRule(".wb-topbar-actions");
    expect(actionsRule).toMatch(/flex-wrap:\s*nowrap/);
    expect(actionsRule).toMatch(/margin-left:\s*auto/);
  });

  it("keeps WheelSelect at control height regardless of how many options it has", () => {
    // Regression: the invisible sizer stacks one line per option, and used to stretch the trigger
    // to (options × 12px) — 60px for the 5-option "bars per row" picker, 144px for 12 formats.
    const { container } = render(
      <WheelSelect
        ariaLabel="Export format"
        value="dmo"
        options={Array.from({ length: 12 }, (_, i) => ({ value: `v${i}`, label: `Option ${i}` }))}
        onChange={vi.fn()}
      />,
    );
    const wrap = container.querySelector(".wb-wheel-select") as HTMLElement;
    const sizer = container.querySelector(".wb-wheel-sizer") as HTMLElement;
    const trigger = container.querySelector(".wb-wheel-trigger") as HTMLElement;
    expect(sizer.children).toHaveLength(12);
    const wrapCss = cssRule(".wb-wheel-select");
    // One grid cell shared by sizer and trigger: the track sizes to the widest label (width) while
    // the row is pinned to the control height, so the sizer can never contribute height.
    expect(wrapCss).toMatch(/display:\s*inline-grid/);
    expect(wrapCss).toMatch(/grid-template-rows:\s*28px/);
    expect(cssRule(".wb-wheel-select > *")).toMatch(/grid-area:\s*1\s*\/\s*1/);
    expect(cssRule(".wb-topbar .wb-wheel-select")).toMatch(/grid-template-rows:\s*30px/);
    expect(wrap).toContainElement(sizer);
    expect(wrap).toContainElement(trigger);
  });

  it("portals its popover past any clipping dialog so it is never clipped or mis-positioned", () => {
    // Regression: a `position: fixed` popover that lives inside a `ModalDialog` is positioned
    // against the dialog's transformed box and clipped by its `overflow: hidden`, so clicking the
    // trigger appeared to "do nothing" in the settings modal. The popover must therefore be
    // rendered into the workbench portal root (same place ModalDialog itself portals to): outside
    // the dialog, but still inside the themed `#drumaio-spa-ready` subtree so design tokens apply.
    const onChange = vi.fn();
    const portalRoot = document.createElement("div");
    document.body.appendChild(portalRoot);
    const { container } = render(
      <PortalContainerProvider container={portalRoot}>
        <div style={{ transform: "translate(10px, 10px)", overflow: "hidden" }}>
          <WheelSelect
            ariaLabel="Language"
            value="en"
            options={[
              { value: "zh", label: "中文" },
              { value: "en", label: "English" },
            ]}
            onChange={onChange}
          />
        </div>
      </PortalContainerProvider>,
    );
    fireEvent.click(container.querySelector(".wb-wheel-trigger")!);
    const popover = document.querySelector(".wb-wheel-popover") as HTMLElement;
    expect(popover).toBeInTheDocument();
    // Escaped the clipping trigger ancestry, into the shared portal root — not `document.body`,
    // which would lose the theme's CSS custom properties.
    expect(popover.parentElement).toBe(portalRoot);
    expect(container).not.toContainElement(popover);
    // Picking an option still reports the change and closes the menu.
    fireEvent.click(popover.querySelectorAll('[role="option"]')[0]);
    expect(onChange).toHaveBeenCalledWith("zh");
    expect(container.querySelector(".wb-wheel-trigger")).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector(".wb-wheel-popover")).toBeNull();
  });

  it("keeps every TopBar button identifiable when its text label is collapsed", () => {
    const { container } = render(
      <TopBar
        lang="en"
        sidebarOpen
        updateState={{ status: "idle", currentVersion: "0.3.0", canInstall: false }}
        onToggleSidebar={vi.fn()}
        onToggleAgent={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenShortcuts={vi.fn()}
      />,
    );
    // On a narrow window the stylesheet hides `.wb-btn-label`. The text is then the button's only
    // accessible name, so each collapsible button must carry its own `title` as a fallback.
    const collapsible = [
      ...container.querySelectorAll<HTMLButtonElement>(
        ".wb-topbar-group .ui-btn-md:not(:has(.wb-btn-label-keep))",
      ),
    ];
    expect(collapsible.length).toBeGreaterThan(0);
    for (const button of collapsible) {
      expect(button, `#${button.id} has no title`).toBeTruthy();
      expect(button!.getAttribute("title"), `#${button.id}`).toMatch(/\S/);
      expect(button!.querySelector(".wb-btn-label"), `#${button.id} label`).toHaveTextContent(/\S/);
    }
    // The shortcuts button is already icon-only, so it must have an accessible name up front.
    const shortcuts = container.querySelector("#shortcutsBtn")!;
    expect(shortcuts.getAttribute("aria-label")).toMatch(/\S/);
  });

  it("keeps LAN receive outside the import action row and leaves the drop hint focused on files", () => {
    const onOpenLanReceive = vi.fn();
    const { container } = render(
      <ImportHub
        embedded
        lang="en"
        busy={false}
        onOpenLanReceive={onOpenLanReceive}
        onFetchUrl={vi.fn(async () => {})}
        onUploadFile={vi.fn(async () => {})}
        onOpenAIImport={vi.fn()}
      />,
    );
    const actions = container.querySelector(".wb-import-actions") as HTMLElement;
    const aiBtn = container.querySelector("#aiImportBtn") as HTMLElement;
    expect(actions).toContainElement(aiBtn);
    expect(actions.lastElementChild).toHaveClass("wb-import-analyze-group");
    expect(actions.lastElementChild?.lastElementChild).toBe(aiBtn);
    expect(aiBtn).toHaveTextContent(/Start Analysis/);
    expect(container.querySelector(".wb-route-row")).toBeNull();
    expect(container.querySelector(".wb-omr-step-row")).toBeNull();
    expect(container.querySelector(".wb-lan-listen-hint")).toBeNull();
    expect(actions).not.toHaveTextContent(/Keyboard Shortcuts/);
    expect(container).not.toHaveTextContent(/Library backup/);
    const dropHint = container.querySelector(".wb-empty-drop-hint") as HTMLElement;
    expect(dropHint).toHaveTextContent(/^Drop DMO, MIDI/);
    const receive = within(container).getByRole("button", { name: "Receive LAN score" });
    expect(actions).not.toContainElement(receive);
    fireEvent.click(receive);
    expect(onOpenLanReceive).toHaveBeenCalledOnce();
  });

  it("sizes WheelSelect to its widest label so the active label is never clipped", () => {
    const { container } = render(
      <WheelSelect
        ariaLabel="Feel"
        value="straight"
        options={[
          { value: "straight", label: "Straight" },
          { value: "shuffle-8", label: "Shuffle (2:1)" },
        ]}
        onChange={vi.fn()}
      />,
    );
    const sizer = container.querySelector(".wb-wheel-sizer") as HTMLElement;
    expect(sizer).toBeInTheDocument();
    expect(sizer).toHaveTextContent("Shuffle (2:1)");
    const label = container.querySelector(".wb-wheel-trigger-label") as HTMLElement;
    expect(label).toHaveTextContent("Straight");
    expect(label).not.toHaveStyle({ textOverflow: "ellipsis" });
  });
});

describe("Home hub, header trimming & export split button", () => {
  function renderHub(overrides: Partial<React.ComponentProps<typeof ImportHub>> = {}) {
    return render(
      <ImportHub
        embedded
        lang="en"
        busy={false}
        route="auto"
        step={8}
        onStepChange={vi.fn()}
        onRouteChange={vi.fn()}
        onFetchUrl={vi.fn(async () => {})}
        onUploadFile={vi.fn(async () => {})}
        onOpenAIImport={vi.fn()}
        {...overrides}
      />,
    );
  }

  type ToolbarProps = React.ComponentProps<typeof EditorToolbar>;
  function renderToolbar(overrides: Partial<ToolbarProps> = {}) {
    const props: ToolbarProps = {
      lang: "en",
      hasSong: true,
      bpm: 120,
      offsetMs: -120,
      hasAudio: true,
      hasFullScore: false,
      playing: false,
      playRate: 1,
      drumVol: 0.85,
      bgmVol: 0.7,
      canUndo: true,
      canRedo: true,
      showNotation: true,
      showSource: false,
      selectionLabel: "",
      onBpmChange: vi.fn(),
      onApplyBpmAll: vi.fn(),
      onDetectTempo: vi.fn(),
      onOffsetChange: vi.fn(),
      onTogglePlay: vi.fn(),
      onStop: vi.fn(),
      onPlayRateChange: vi.fn(),
      onDrumVolChange: vi.fn(),
      onBgmVolChange: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onToggleNotation: vi.fn(),
      onToggleSource: vi.fn(),
      onOpenFullScore: vi.fn(),
      onOpenPerformance: vi.fn(),
      onAttachAudio: vi.fn(),
      onReplaceScore: vi.fn(),
      onSeparateStems: vi.fn(),
      onCycleTuplet: vi.fn(),
      onCycleDynamics: vi.fn(),
      onExport: vi.fn(),
      onSave: vi.fn(),
      ...overrides,
    };
    return render(<EditorToolbar {...props} />);
  }

  it("defaults normal URL fetch and upload to ADT", async () => {
    const onFetchUrl = vi.fn(async () => true);
    const onUploadFile = vi.fn(async () => {});
    const { container } = renderHub({
      onFetchUrl,
      onUploadFile,
    });
    expect(container.querySelector(".wb-empty-drop-hint")).toHaveTextContent(/Drop DMO, MIDI.*PDF/);
    expect(container.querySelector("#fileIn")?.getAttribute("accept")).toContain(".pdf");

    fireEvent.change(container.querySelector("#fetchUrl")!, { target: { value: "https://example.com/v" } });
    fireEvent.click(container.querySelector("#aiImportBtn")!);
    await waitFor(() => expect(onFetchUrl).toHaveBeenCalledWith("https://example.com/v", "", "auto", 8));

    const file = new File(["audio"], "beat.mp3", { type: "audio/mpeg" });
    fireEvent.change(container.querySelector("#fileIn")!, { target: { files: [file] } });
    await waitFor(() => expect(onUploadFile).toHaveBeenCalledWith(file, 8, "auto"));
  });

  it("uses a neutral URL placeholder without naming specific platforms", () => {
    const { container } = renderHub();
    const placeholder = container.querySelector("#fetchUrl")!.getAttribute("placeholder") || "";
    expect(placeholder).toMatch(/^Paste .*URL$/i);
    expect(placeholder).not.toMatch(/bilibili|youtube/i);
  });

  it("does not render the decorative icon above the home hub heading", () => {
    const { container } = renderHub();
    expect(container.querySelector(".wb-empty-icon")).toBeNull();
    expect(container.querySelector(".wb-empty-state p")).toHaveTextContent(/Select a score/);
  });

  it("drops the sidebar Import button because the home hub owns importing", () => {
    const { container } = render(
      <LibrarySidebar
        lang="en"
        songs={[]}
        currentName={null}
        width={248}
        onToggleCollapse={vi.fn()}
        onSelectSong={vi.fn()}
        onProcessSong={vi.fn(async () => {})}
        onRenameSong={vi.fn(async () => {})}
        onDeleteSong={vi.fn(async () => {})}
        onRestoreOriginal={vi.fn(async () => {})}
      />,
    );
    expect(container.querySelector("#sidebarImportBtn")).toBeNull();
    expect(container.querySelector(".wb-sidebar-head #libraryToggle")).toBeInTheDocument();
  });

  it("removes AI Import, the command-palette trigger and the format picker from the header", () => {
    const { container } = render(
      <TopBar
        lang="en"
        sidebarOpen
        updateState={{ status: "idle", currentVersion: "0.3.0", canInstall: false }}
        onToggleSidebar={vi.fn()}
        onToggleAgent={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenShortcuts={vi.fn()}
      />,
    );
    // All three live elsewhere: AI Import on the home hub, the palette in the bottom status bar,
    // Export/Save on the editor ribbon.
    expect(container.querySelector("#aiImport")).toBeNull();
    expect(container.querySelector("#commandPaletteBtn")).toBeNull();
    expect(container.querySelector("#convertFormat")).toBeNull();
    expect(container.querySelector("#convertScore")).toBeNull();
    expect(container.querySelector("#save")).toBeNull();
    // Settings and the shortcuts trigger stay in the header.
    expect(container.querySelector("#desktopSettings")).toBeInTheDocument();
    expect(container.querySelector("#shortcutsBtn")).toBeInTheDocument();
  });

  it("moves Undo/Redo, Save and Export to the trailing end of the action ribbon in [Undo, Redo, Save, Export] order", () => {
    const onExport = vi.fn();
    const { container } = renderToolbar({ onExport });
    const ribbon = container.querySelector(".wb-action-ribbon") as HTMLElement;
    expect(ribbon).toBeInTheDocument();
    expect(ribbon.querySelector('button[title="Score Info"]')).toBeNull();
    expect(ribbon.querySelector("#undoEdit")).toBeInTheDocument();
    expect(ribbon.querySelector("#redoEdit")).toBeInTheDocument();

    // No standalone format picker anywhere in the toolbar.
    expect(container.querySelector("#convertFormat")).toBeNull();

    const exportBtn = ribbon.querySelector("#convertScore") as HTMLButtonElement;
    expect(exportBtn).toBeInTheDocument();
    const split = exportBtn.closest(".wb-split-btn") as HTMLElement;
    expect(split).toBeInTheDocument();
    expect(split).toHaveClass("wb-split-btn-filled");

    // Undo/Redo sit directly before Save and Export in the trailing group; Save precedes Export split button.
    const tail = ribbon.querySelector(".wb-ribbon-tail") as HTMLElement;
    expect(tail).toBe(ribbon.lastElementChild);
    expect(tail).toContainElement(ribbon.querySelector("#undoEdit")!);
    expect(tail).toContainElement(ribbon.querySelector("#redoEdit")!);
    const exportWrap = tail.querySelector(".wb-ribbon-export") as HTMLElement;
    expect(exportWrap).toBe(tail.lastElementChild);
    expect(exportWrap.firstElementChild).toHaveAttribute("id", "save");
    expect(exportWrap.lastElementChild).toBe(split);
    expect(
      ribbon.querySelector("#redoEdit")!.compareDocumentPosition(exportWrap) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // The main part exports the default format.
    fireEvent.click(exportBtn);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(onExport).toHaveBeenLastCalledWith("dmo");
  });

  it("offers every export format and places LAN sharing between save and export", () => {
    const onExport = vi.fn();
    const onBroadcastLan = vi.fn();
    const { container } = renderToolbar({ onExport, onBroadcastLan });
    const toggle = container.querySelector("#convertScoreMenuBtn") as HTMLButtonElement;
    expect(toggle).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-haspopup", "menu");
    fireEvent.click(toggle);

    const menu = container.querySelector('[role="menu"]') as HTMLElement;
    expect(menu).toBeInTheDocument();
    expect(menu).toHaveAttribute("aria-label", "Export format");
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    expect(items.map((i) => i.getAttribute("data-format"))).toEqual([
      "dmo", "gp", "gpx", "gp5", "gp4", "gp3", "gtp", "musicxml", "mxl", "mid", "json", "zip",
    ]);
    // Direct-download format actions do not render radio checkmarks.
    expect(menu.querySelectorAll(".wb-split-btn-check")).toHaveLength(0);
    expect(items[0]).not.toHaveAttribute("aria-checked");

    expect(menu.querySelector("#broadcastLanBtn")).toBeNull();
    const lanItem = container.querySelector("#broadcastLanBtn") as HTMLButtonElement;
    expect(lanItem).toBeInTheDocument();
    expect(lanItem.previousElementSibling).toHaveAttribute("id", "save");
    expect(lanItem.nextElementSibling).toHaveClass("wb-split-btn");
    fireEvent.keyDown(menu, { key: "Escape" });
    fireEvent.click(lanItem);
    expect(onBroadcastLan).toHaveBeenCalledTimes(1);

    fireEvent.click(toggle);
    const itemsReopened = [...container.querySelectorAll('[role="menu"] [role="menuitem"]')];
    fireEvent.click(itemsReopened[9]);
    expect(onExport).toHaveBeenLastCalledWith("mid");
  });

  it("shows a shuffle compatibility expansion toggle in the export menu only for shuffle-8 scores", () => {
    const onExport = vi.fn();
    const straight = renderToolbar({ onExport, grooveFeel: "straight" });
    fireEvent.click(straight.container.querySelector("#convertScoreMenuBtn") as HTMLButtonElement);
    expect(straight.container.querySelector("#exportExpandShuffle")).toBeNull();
    straight.unmount();

    const { container } = renderToolbar({ onExport, grooveFeel: "shuffle-8" });
    fireEvent.click(container.querySelector("#convertScoreMenuBtn") as HTMLButtonElement);
    const toggle = container.querySelector("#exportExpandShuffle") as HTMLButtonElement;
    expect(toggle).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    const zipItem = container.querySelector('[role="menuitem"][data-format="zip"]') as HTMLButtonElement;
    fireEvent.click(zipItem);
    expect(onExport).toHaveBeenLastCalledWith("zip", { expandShuffle: true });
  });

  it("renders a Shuffle feel cue in PerformanceScoreHeader only when grooveFeel is shuffle-8", () => {
    const baseSong = {
      name: "Demo",
      drums: ["Kick"],
      grid: [Array<CellState>(16).fill(CELL_OFF)],
      total: 1,
      meter: [4, 4] as [number, number],
      ts: 4,
      cellsPerBar: 16,
      bpm: 92,
      offsetMs: 0,
      barBpm: {},
      bars: [{ bar: 1, imgBar: 0, img: false, mr: 0, ins: false, tuplets: [] }],
      dynamics: [],
      systemBreaks: [],
      hasAudio: false,
      hasVideo: false,
      hasFullScore: false,
      warnings: [],
      scoreTitle: "Demo",
      subtitle: "",
      author: "Drumaio",
    };
    const { container, rerender } = render(
      <PerformanceScoreHeader song={{ ...baseSong, grooveFeel: "straight" }} legend={[]} lang="zh" />,
    );
    expect(container.querySelector(".wb-score-feel")).toBeNull();

    rerender(
      <PerformanceScoreHeader song={{ ...baseSong, grooveFeel: "shuffle-8" }} legend={[]} lang="zh" />,
    );
    expect(container.querySelector(".wb-score-feel")).toHaveTextContent("Shuffle");
  });

  it("places Offset (ms) before the volume sliders inside a right-aligned mix group", () => {
    const { container } = renderToolbar();
    const offset = container.querySelector("#offIn")!.closest(".wb-field") as HTMLElement;
    const mixGroup = offset.parentElement!;
    expect(mixGroup).toHaveClass("wb-toolbar-mix");
    const fields = [...mixGroup.children] as HTMLElement[];
    expect(fields[0]).toBe(offset);
    expect(fields[1]).toHaveTextContent(/Drum/);
    expect(fields[2]).toHaveTextContent(/BGM/);
    // First row secondary buttons include icons
    expect(container.querySelector("#autoBpm svg")).toBeInTheDocument();
    expect(container.querySelector("#applyBpmAll svg")).toBeInTheDocument();
  });

  it("uses the page corner radius for the tempo step buttons", () => {
    expect(cssRule(".wb-tempo-btn")).toMatch(/border-radius:\s*var\(--ui-radius-control\)/);
  });

  it("turns the brand title into a home button", () => {
    const onGoHome = vi.fn();
    const { container } = render(
      <TopBar
        lang="en"
        sidebarOpen
        updateState={{ status: "idle", currentVersion: "0.3.0", canInstall: false }}
        onToggleSidebar={vi.fn()}
        onOpenSettings={vi.fn()}
        onGoHome={onGoHome}
      />,
    );
    const brand = container.querySelector(".wb-brand-title") as HTMLElement;
    expect(brand.tagName).toBe("BUTTON");
    fireEvent.click(brand);
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });

  it("renames the shortcuts entry to a plain keyboard-shortcuts label", () => {
    const lang = "en" as const;
    // The modal renders through a portal, so assert on `document.body` rather than `container`.
    render(<ShortcutsModal open lang={lang} onClose={vi.fn()} />);
    expect(document.body).toHaveTextContent(/Keyboard Shortcuts/);
    expect(document.body).not.toHaveTextContent(/Mouse Guide/);
    // Same wording on the status-bar entry that opens this guide.
    expect(tr(lang, "shortcutsTitle")).toBe("Keyboard Shortcuts");
  });

  it("replaces native selects and checkboxes in the settings with wheel pickers and switches", () => {
    stubFetchWithWarnings([]);
    const { container } = render(
      <SettingsModal
        open
        initialTab="sounds"
        lang="en"
        themeName="Light"
        drumKit="rock"
        drumVariants={{}}
        aiSettings={{ endpoint: "https://example.com/v1/chat/completions", model: "m", key: "" }}
        updateState={{ status: "idle", currentVersion: "0.3.0", canInstall: false }}
        onChangeTheme={vi.fn()}
        onChangeLang={vi.fn()}
        onSelectDrumKit={vi.fn()}
        onSelectVariant={vi.fn()}
        onPreviewDrum={vi.fn()}
        onPreviewKitGroove={vi.fn()}
        onSaveAISettings={vi.fn()}
        onUpdateStateChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    // The modal portals into the workbench root, so query the whole document.
    const all = <T extends Element>(sel: string) => [...document.querySelectorAll<T>(sel)];

    // No OS-native dropdowns anywhere in the settings modal (the WheelSelect keeps a visually
    // hidden <select class="wb-wheel-native-proxy"> purely as an accessible/automation proxy).
    const nativeSelects = all<HTMLSelectElement>("select").filter(
      (s) => !s.classList.contains("wb-wheel-native-proxy"),
    );
    expect(nativeSelects).toHaveLength(0);
    expect(document.getElementById("drumKitSelect")!.closest(".wb-wheel-select")).toBeInTheDocument();

    // Switch to the Updates tab the way a user does: by clicking its nav entry.
    const nav = document.querySelector(".wb-settings-nav") as HTMLElement;
    fireEvent.click([...nav.querySelectorAll("button")].find((b) => /Updates/.test(b.textContent!))!);

    const autoCheck = document.getElementById("updateAutoCheck");
    expect(autoCheck).toBeInTheDocument();
    // Base UI renders the preference as a `role="switch"` control and keeps a visually-hidden
    // native checkbox beside it purely for form semantics; the switch is what the user sees.
    expect(autoCheck).toHaveAttribute("type", "checkbox");
    expect(autoCheck).toHaveAttribute("aria-hidden", "true");
    const switchEl = autoCheck!.previousElementSibling as HTMLElement;
    expect(switchEl).toHaveAttribute("role", "switch");
    expect(switchEl).toHaveAttribute("aria-checked", "true");
    // Clicking the switch toggles the preference — exactly once. Base UI's switch is driven by the
    // root's `click` handler: it calls preventDefault() (which also stops a wrapping <label> from
    // forwarding a second click) and then dispatches to a hidden checkbox. A real mouse click has
    // `detail > 0`; `detail === 0` is treated as a keyboard-synthesised click.
    const click = (el: Element) => fireEvent.click(el, { detail: 1, button: 0 });
    const switchState = () =>
      (document.getElementById("updateAutoCheck")!.previousElementSibling as HTMLElement).getAttribute(
        "aria-checked",
      );
    click(switchEl);
    expect(switchState()).toBe("false");
    // No VISIBLE native checkboxes: every one is the hidden form twin of a switch.
    for (const input of all<HTMLInputElement>('input[type="checkbox"]')) {
      expect(input).toHaveAttribute("aria-hidden", "true");
      expect(input.closest(".ui-switch, .wb-form-check")).not.toBeNull();
    }
    expect(container).toBeInTheDocument();
  });

  it("turns the bottom status bar into the system status area and drops the redundant HUD badges", async () => {
    localStorage.clear();
    stubFetchWithWarnings([]);
    const { container, baseElement, findByText } = render(<App />);
    // Let the library request (fired on mount) settle so no state update lands after the test.
    await findByText("DemoBeat");
    const bar = baseElement.querySelector("#workbenchStatusBar") as HTMLElement;
    expect(bar).toBeInTheDocument();
    const left = bar.querySelector(".wb-statusbar-left") as HTMLElement;

    // The three badges duplicated controls that already live on the toolbar / home hub.
    expect(left).not.toHaveTextContent(/16th Grid|Natural Spacing/);
    expect(left).not.toHaveTextContent(/\bAUTO\b|\bOMR\b|\bADT\b/);
    expect(left.querySelector(".ui-badge")).toBeNull();
    // With nothing open the line reads as a neutral "ready" hint, not the brand subtitle.
    expect(left).toHaveTextContent(/Ready/);
    expect(left).not.toHaveTextContent(/Score Workbench/);

    // The status LED is a real state indicator, not decoration: idle vs. busy.
    const led = left.querySelector(".wb-hud-dot") as HTMLElement;
    expect(led).toBeInTheDocument();
    expect(led).not.toHaveClass("live");

    // The status message (progress / result / error) is announced here, with a role so assistive
    // technology hears async updates, and it is the ONLY place the message is shown — not the top bar.
    const msg = left.querySelector('[role="status"]') as HTMLElement;
    expect(msg).toBeInTheDocument();
    expect(container.querySelector(".wb-topbar .wb-status-pill")).toBeNull();
    expect(msg).toHaveAttribute("aria-live", "polite");

    // The bar keeps its existing visual language (LED + text + kbd chips), and both entry points.
    expect(bar.querySelector(".wb-statusbar-right .wb-status-btn")).toBeInTheDocument();
    expect(baseElement.querySelector(".wb-statusbar-right")).toHaveTextContent(/Ctrl\+K/);
    expect(baseElement.querySelector(".wb-statusbar-right")).toHaveTextContent(/Keyboard Shortcuts/);
  });

  it("surfaces an async failure in the status bar as an error, not only as a modal alert", async () => {
    localStorage.clear();
    stubFetchWithWarnings([]);
    // Keep a handle on the library stub so the override below can still serve every other route.
    const stubbedFetch = globalThis.fetch;
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    try {
      const { baseElement } = render(<App />);
      const hub = baseElement.querySelector("#fetchUrl") as HTMLInputElement;
      fireEvent.change(hub, { target: { value: "https://example.com/not-a-real-video" } });

      // Fail the fetch endpoint the way the backend reports user-facing errors (JSON `{error}`).
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: RequestInfo | URL) => {
          if (String(url).includes("/api/fetch-url")) {
            return new Response(JSON.stringify({ error: "Unsupported URL / 不支持的链接" }), {
              status: 400,
              headers: { "Content-Type": "application/json" },
            });
          }
          return stubbedFetch(url);
        }),
      );

      fireEvent.click(baseElement.querySelector("#aiImportBtn")!);
      const status = baseElement.querySelector('#workbenchStatusBar [role="status"]') as HTMLElement;
      await waitFor(() => expect(baseElement.querySelector("#importErrorBanner")).toBeInTheDocument());
      expect(baseElement.querySelector("#importErrorBanner")).toHaveTextContent(/Unsupported URL/);
      expect(alert).not.toHaveBeenCalled();
      expect(status).toHaveTextContent(/Unsupported URL/);
      expect(status).toHaveAttribute("data-kind", "error");
    } finally {
      alert.mockRestore();
    }
  });

  it("puts rhythm and drum-editing commands first in the palette and targets the active selection", async () => {
    localStorage.clear();
    stubFetchWithWarnings([]);
    const { container, baseElement, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    const openPalette = async () => {
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      await waitFor(() => expect(baseElement.querySelector("#commandPalette")).toBeInTheDocument());
      return [...baseElement.querySelectorAll<HTMLButtonElement>(".wb-cmd-item")];
    };
    const cell = (bar: number, drum: number, c: number) =>
      container.querySelector(`[data-bar-idx="${bar}"][data-drum-idx="${drum}"][data-cell-idx="${c}"]`)?.getAttribute("data-state");

    const items = await openPalette();
    const labels = items.map((b) => b.querySelector(".wb-cmd-label")!.textContent!);
    const indexOf = (re: RegExp) => labels.findIndex((l) => re.test(l));

    // Editing is what the palette is for: the cell commands come first, ahead of transport and app
    // commands. Theme switching is a setting, not an edit, so it is not a palette command at all —
    // the "Settings" command leads to it.
    expect(indexOf(/Ghost Note/)).toBeGreaterThan(-1);
    expect(indexOf(/Ghost Note/)).toBeLessThan(indexOf(/\bPlay\b|\bPause\b/));
    expect(labels.some((l) => /^Theme:/i.test(l))).toBe(false);
    for (const expected of [/Accent Note/, /Flam/, /Roll/, /Double 32nd/, /Tuplet/, /Dynamics/, /Clear Cell/]) {
      expect(labels.some((l) => expected.test(l)), `missing ${expected}`).toBe(true);
    }

    // Every edit names its target, so the user knows what they are about to change before running it.
    const details = items.map((b) => b.querySelector(".wb-cmd-detail")?.textContent ?? "");
    expect(details[indexOf(/Ghost Note/)]).toMatch(/^Snare · Bar 1$/);
    expect(details[indexOf(/Fill 16th notes/)]).toMatch(/^Snare · Bar 1$/);
    expect(details[indexOf(/Duplicate Bar After/)]).toBe("Bar 1");

    // Nothing is selected yet, so — like the arrow keys — the palette starts from the score's origin
    // instead of showing a greyed-out list. "Ghost Note" edits that cell (the same thing G does).
    const before = cell(0, 0, 0);
    fireEvent.click(items[indexOf(/Ghost Note/)]);
    await waitFor(() => expect(baseElement.querySelector("#commandPalette")).not.toBeInTheDocument());
    await waitFor(() => expect(cell(0, 0, 0)).toBe(String(CELL_GHOST)));
    expect(before).not.toBe(String(CELL_GHOST));
    // A single cell is an OFF -> GHOST toggle, exactly like the key: no neighbour was touched.
    expect(cell(0, 0, 1)).toBe("0");

    // The implied target became the real selection, so the score now shows where the edit landed.
    const anchored = await openPalette();
    expect(anchored[indexOf(/Clear Cell/)].querySelector(".wb-cmd-detail")?.textContent).toBe("Snare · Bar 1");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(baseElement.querySelector("#commandPalette")).not.toBeInTheDocument());

    // Move the cursor (ArrowRight: cell 1, ArrowDown: Kick row — still bar 1): the targets follow it.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    const moved = await openPalette();
    const movedIdx = (re: RegExp) =>
      moved.findIndex((b) => re.test(b.querySelector(".wb-cmd-label")?.textContent || ""));
    expect(moved[movedIdx(/Fill 16th notes/)].querySelector(".wb-cmd-detail")?.textContent).toBe("Kick · Bar 1");
    expect(moved[movedIdx(/Duplicate Bar After/)].querySelector(".wb-cmd-detail")?.textContent).toBe("Bar 1");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(baseElement.querySelector("#commandPalette")).not.toBeInTheDocument());

    // With a marquee, the same command applies to every selected cell and names the selection.
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    await waitFor(() => expect(container.querySelector(".tuplet-marquee-mask")).toBeInTheDocument());
    const batch = await openPalette();
    const batchIdx = (re: RegExp) =>
      batch.findIndex((b) => re.test(b.querySelector(".wb-cmd-label")?.textContent || ""));
    expect(batch[batchIdx(/Accent Note/)].querySelector(".wb-cmd-detail")?.textContent).toBe("Selection · Bar 1");
    fireEvent.click(batch[batchIdx(/Accent Note/)]);
    // Cells 1 and 2 of the Kick row (bar 1) are both inside the marquee; cell 0 is outside it.
    await waitFor(() => expect(cell(0, 1, 1)).toBe(String(CELL_ACCENT)));
    await waitFor(() => expect(cell(0, 1, 2)).toBe(String(CELL_ACCENT)));
    expect(cell(0, 1, 0)).not.toBe(String(CELL_ACCENT));

    // A drum-row command rewrites the whole lane of that bar — not just the selected cells.
    // ArrowUp leaves the Kick row for Snare (and, as in the app, a plain arrow drops the marquee).
    fireEvent.keyDown(window, { key: "ArrowUp" });
    await waitFor(() => expect(container.querySelector(".tuplet-marquee-mask")).not.toBeInTheDocument());
    // Bar 1's Snare lane holds hits at cells 4 and 12 — see the fixture.
    const lane = await openPalette();
    const laneIdx = (re: RegExp) =>
      lane.findIndex((b) => re.test(b.querySelector(".wb-cmd-label")?.textContent || ""));
    expect(lane[laneIdx(/Row hits -> Ghost/)].querySelector(".wb-cmd-detail")?.textContent).toBe("Snare · Bar 1");
    fireEvent.click(lane[laneIdx(/Row hits -> Ghost/)]);
    await waitFor(() => expect(baseElement.querySelector("#commandPalette")).not.toBeInTheDocument());
    // Both hits of the lane became ghosts; the rests in between stayed rests.
    await waitFor(() => expect(cell(0, 0, 4)).toBe(String(CELL_GHOST)));
    expect(cell(0, 0, 12)).toBe(String(CELL_GHOST));
    expect(cell(0, 0, 5)).toBe("0");
  });

  it("hides score-dependent edits from the palette while no score is open", async () => {
    localStorage.clear();
    stubFetchWithWarnings([]);
    const { baseElement, findByText } = render(<App />);
    await findByText("DemoBeat");

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => expect(baseElement.querySelector("#commandPalette")).toBeInTheDocument());
    const items = [...baseElement.querySelectorAll<HTMLButtonElement>(".wb-cmd-item")];
    const labels = items.map((b) => b.querySelector(".wb-cmd-label")?.textContent || "");

    // On the home screen every edit would be a dead click, so none of them are listed at all —
    // the palette must not open onto a wall of greyed-out rows. Nothing is disabled, either.
    for (const re of [/Ghost Note/, /Fill 16th notes/, /Duplicate Bar After/, /^Play$|^Pause$/, /Save/]) {
      expect(labels.some((l) => re.test(l)), `${re} should be hidden`).toBe(false);
    }
    expect(items.filter((b) => b.disabled)).toHaveLength(0);
    // What is left is what actually works without a score — and nothing that is merely a setting
    // (theme switching lives in Settings), so the list is short and every row is meaningful.
    expect(labels).toEqual(
      expect.arrayContaining(["Toggle Library", "Agent", "Drum Sounds", "Library Backup", "Settings", "Keyboard Shortcuts"]),
    );
    expect(labels.some((l) => /^Theme:/i.test(l))).toBe(false);
    // Every row is either an app command or a library song (navigation) — nothing else.
    for (const b of items) {
      expect(["Action", "Library", "曲库"]).toContain(b.querySelector(".wb-cmd-group")?.textContent);
    }
    expect(labels).toHaveLength(6 + 2); // 6 app commands + the fixture's two library songs
    // The keyboard highlight is on the first row, which is runnable.
    expect(items[0]).toHaveClass("active");
    expect(items[0]).toBeEnabled();
  });

  it("keeps an edit listed but disabled when only its own precondition is missing", async () => {
    localStorage.clear();
    stubFetchWithWarnings([]);
    const { container, baseElement, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => expect(baseElement.querySelector("#commandPalette")).toBeInTheDocument());
    const items = [...baseElement.querySelectorAll<HTMLButtonElement>(".wb-cmd-item")];
    const byLabel = (re: RegExp) => items.find((b) => re.test(b.querySelector(".wb-cmd-label")?.textContent || ""))!;

    // A score is open, so the edits are listed. Paste needs the clipboard, so it alone is disabled
    // — and says why, so the row explains itself instead of looking broken.
    expect(byLabel(/Ghost Note/)).toBeEnabled();
    expect(byLabel(/^Paste$/)).toBeDisabled();
    expect(byLabel(/Export DMO \(\.dmo\)/)).toBeEnabled();
    expect(byLabel(/Export ZIP \(\.zip\)/)).toBeEnabled();
    expect(byLabel(/^Go Home$/)).toBeEnabled();
    expect(byLabel(/^Undo$/)).toBeDisabled();
    expect(byLabel(/^Redo$/)).toBeDisabled();
    // Copying a bar satisfies it.
    fireEvent.click(byLabel(/^Copy$/));
    await waitFor(() => expect(baseElement.querySelector("#commandPalette")).not.toBeInTheDocument());

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => expect(baseElement.querySelector("#commandPalette")).toBeInTheDocument());
    const again = [...baseElement.querySelectorAll<HTMLButtonElement>(".wb-cmd-item")];
    const paste = again.find((b) => /^Paste$/.test(b.querySelector(".wb-cmd-label")?.textContent || ""))!;
    expect(paste).toBeEnabled();
  });

  it("shows live import progress in ImportHub, locks concurrent imports until done, and opens finished song", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    let stage: "empty" | "running" | "done" = "empty";
    let pollCount = 0;
    let uploadCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          if (stage === "running") {
            pollCount += 1;
            if (pollCount >= 2) stage = "done";
          }
          if (stage === "empty") {
            return new Response(JSON.stringify({ videos: [] }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (stage === "running") {
            return new Response(
              JSON.stringify({
                videos: [
                  {
                    name: "Lemon",
                    bars: null,
                    annotated: false,
                    processed: false,
                    hasAudio: false,
                    hasVideo: false,
                    source: null,
                    job: { stage: "下载视频中（B站直连）", pct: 42, error: null },
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({
              videos: [
                {
                  name: "Lemon",
                  bars: 2,
                  annotated: false,
                  processed: true,
                  hasAudio: true,
                  hasVideo: true,
                  source: "omr_studio",
                  job: { stage: "完成", pct: 100, error: null },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/fetch-url")) {
          stage = "running";
          return new Response(JSON.stringify({ ok: true, name: "Lemon", route: "auto" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("/api/upload") || url.startsWith("/api/import-score")) {
          uploadCalls += 1;
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (url.startsWith("/api/song")) {
          return new Response(
            JSON.stringify({
              name: "Lemon",
              drums: song.drums,
              bpm: 120,
              ts: 4,
              timeSignature: [4, 4],
              total: song.total,
              cellsPerBar: 16,
              grid: song.grid,
              bars: song.bars,
              warnings: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/sounds")) {
          return new Response(JSON.stringify({ sounds: {}, kits: [] }), { status: 200 });
        }
        return new Response("{}", { status: 200 });
      }),
    );

    const { container, baseElement } = render(<App />);
    const urlInput = baseElement.querySelector("#fetchUrl") as HTMLInputElement;
    const nameInput = baseElement.querySelector("#fetchName") as HTMLInputElement;
    const analyzeBtn = baseElement.querySelector("#aiImportBtn") as HTMLButtonElement;
    const uploadBtn = baseElement.querySelector("#uploadBtn") as HTMLButtonElement;

    fireEvent.change(urlInput, { target: { value: "https://www.bilibili.com/video/BV1test" } });
    fireEvent.change(nameInput, { target: { value: "Lemon" } });
    fireEvent.click(analyzeBtn);

    await waitFor(() => expect(baseElement.querySelector("#importProgress")).toBeInTheDocument());
    const progressEl = baseElement.querySelector("#importProgress") as HTMLElement;
    expect(progressEl).toHaveAttribute("data-status", "running");
    expect(progressEl).toHaveTextContent(/Lemon/);
    expect(progressEl).toHaveTextContent(/42%/);
    // Percentage sits below the progress track inside .wb-import-progress-footer, not beside Cancel
    const actionsEl = progressEl.querySelector(".wb-import-progress-actions")!;
    const footerEl = progressEl.querySelector(".wb-import-progress-footer")!;
    expect(actionsEl.querySelector(".wb-import-progress-pct")).toBeNull();
    expect(footerEl.querySelector(".wb-import-progress-pct")).toHaveTextContent("42%");

    // Other import actions are disabled while an import job is running
    expect(urlInput).toBeDisabled();
    expect(nameInput).toBeDisabled();
    expect(analyzeBtn).toBeDisabled();
    expect(uploadBtn).toBeDisabled();

    // Polling sees running job -> sidebar does NOT show inline process progress bars
    expect(container.querySelector("#songList .wb-job-progress")).toBeNull();

    // Drag-and-drop upload is also blocked while locked
    const file = new File(["midi"], "extra.mid", { type: "audio/midi" });
    fireEvent.drop(container.querySelector("#drumaio-spa-ready")!, {
      dataTransfer: { types: ["Files"], files: [file] },
    });
    expect(uploadCalls).toBe(0);

    // Polling sees completion -> automatically opens the recognized score into the editor
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2), {
      timeout: 3000,
    });
    fireEvent.click(container.querySelector("#brandHome")!);
    await waitFor(() => {
      expect(baseElement.querySelector("#uploadBtn")).toBeEnabled();
      expect(baseElement.querySelector("#fetchUrl")).toBeEnabled();
    });
  });

  it("shows background job failures in ImportHub and preserves failed URL inputs for retry", async () => {
    localStorage.clear();
    let mode: "failFetch" | "failJob" = "failFetch";
    let fetchCalled = false;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          if (mode === "failJob" && fetchCalled) {
            return new Response(
              JSON.stringify({
                videos: [
                  {
                    name: "Lemon",
                    bars: null,
                    processed: false,
                    job: { stage: "下载失败", pct: 100, error: "yt-dlp failed" },
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response(JSON.stringify({ videos: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("/api/fetch-url")) {
          fetchCalled = true;
          if (mode === "failFetch") {
            return new Response(JSON.stringify({ error: "Unsupported URL" }), { status: 400 });
          }
          return new Response(JSON.stringify({ ok: true, name: "Lemon", route: "auto" }), { status: 200 });
        }
        return new Response("{}", { status: 200 });
      }),
    );

    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    try {
      const { baseElement } = render(<App />);
      const urlInput = baseElement.querySelector("#fetchUrl") as HTMLInputElement;
      const nameInput = baseElement.querySelector("#fetchName") as HTMLInputElement;

      fireEvent.change(urlInput, { target: { value: "https://example.com/bad" } });
      fireEvent.change(nameInput, { target: { value: "Lemon" } });
      fireEvent.click(baseElement.querySelector("#aiImportBtn")!);

      await waitFor(() => expect(baseElement.querySelector("#importErrorBanner")).toBeInTheDocument());
      expect(baseElement.querySelector("#importErrorBanner")).toHaveTextContent(/Unsupported URL/);
      expect(alert).not.toHaveBeenCalled();
      // Inputs remain populated after a failed submit so user can adjust and retry
      expect(urlInput.value).toBe("https://example.com/bad");
      expect(nameInput.value).toBe("Lemon");

      mode = "failJob";
      fireEvent.change(urlInput, { target: { value: "https://www.bilibili.com/video/BV1test" } });
      fireEvent.click(baseElement.querySelector("#aiImportBtn")!);

      await waitFor(() =>
        expect(baseElement.querySelector("#importProgress")).toHaveAttribute("data-status", "error"),
      );
      expect(baseElement.querySelector("#importProgress")).toHaveTextContent(/yt-dlp failed/);
      expect(baseElement.querySelector("#uploadBtn")).toBeEnabled();
    } finally {
      alert.mockRestore();
    }
  });

  it("surfaces an interrupted analysis after a backend restart and retries it without re-uploading", async () => {
    localStorage.clear();
    // The backend died mid-analysis (JOBS lost in memory). After "重新加载" the library must
    // list the orphan with its error instead of showing 0 songs, and Retry must re-run ADT on
    // the audio that is already on disk ("曲库为 0 但提示重复" loop).
    let retried = false;
    const processCalls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({
              videos: retried
                ? [{ name: "Crashed Song", bars: null, processed: false, hasAudio: true, job: { stage: "排队中（ADT）", pct: 1, error: null } }]
                : [
                    {
                      name: "Crashed Song",
                      bars: null,
                      processed: false,
                      hasAudio: true,
                      job: { stage: "分离鼓轨（Demucs）", pct: 25, error: "上次分析未完成（后台服务意外退出），请重试或删除" },
                    },
                  ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/process")) {
          processCalls.push(JSON.parse(String(init?.body)));
          retried = true;
          return new Response(JSON.stringify({ ok: true, name: "Crashed Song", route: "adt" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("/api/upload")) {
          throw new Error("retry must not re-upload the file");
        }
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );

    const { baseElement } = render(<App />);
    await waitFor(() => expect(baseElement.querySelector("#songList")).toHaveTextContent("Crashed Song"));
    await waitFor(() =>
      expect(baseElement.querySelector("#importProgress")).toHaveAttribute("data-status", "error"),
    );
    expect(baseElement.querySelector("#importProgress")).toHaveTextContent(/上次分析未完成/);
    // An interrupted job is NOT running: imports are not locked.
    expect(baseElement.querySelector("#uploadBtn")).toBeEnabled();

    fireEvent.click(baseElement.querySelector("#importRetryBtn")!);
    await waitFor(() => expect(processCalls).toEqual([{ name: "Crashed Song", step: 8, route: "adt" }]));
    await waitFor(() =>
      expect(baseElement.querySelector("#importProgress")).toHaveAttribute("data-status", "running"),
    );
  });

  it("shows dismissible low-memory notices on startup, before audio transcription, and after OOM recovery", async () => {
    localStorage.clear();
    const prevBridge = window.drumaio;
    window.drumaio = {
      ...prevBridge,
      readSystemStatus: async () => ({
        platform: "darwin",
        arch: "arm64",
        osRelease: "22.6.0",
        totalMemBytes: 8 * 1024 ** 3,
        availableMemBytes: 1.1 * 1024 ** 3,
        lowMemory: true,
        lowMemoryReason: "low-total",
        safeModeRecovered: false,
      }),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(JSON.stringify({ videos: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );

    const view = render(<App />);
    await waitFor(() => expect(view.baseElement.querySelector("#lowMemoryNotice")).toBeTruthy());
    expect(view.baseElement.querySelector("#lowMemoryNotice")).toHaveTextContent(/内存|memory/i);
    // ImportHub also surfaces a non-blocking pre-transcription hint while on auto/adt route.
    expect(view.baseElement.querySelector("#importMemoryNotice")).toBeTruthy();
    expect(view.baseElement.querySelector("#uploadBtn")).toBeEnabled();

    // Both notices can be dismissed without blocking import actions.
    fireEvent.click(view.baseElement.querySelector("#lowMemoryNotice button")!);
    expect(view.baseElement.querySelector("#lowMemoryNotice")).toBeNull();
    fireEvent.click(view.baseElement.querySelector("#importMemoryNotice button")!);
    expect(view.baseElement.querySelector("#importMemoryNotice")).toBeNull();
    view.unmount();

    // After an automatic OOM safe-mode relaunch, the stronger recovery banner appears.
    window.drumaio = {
      ...prevBridge,
      readSystemStatus: async () => ({
        platform: "darwin",
        arch: "arm64",
        osRelease: "22.6.0",
        totalMemBytes: 8 * 1024 ** 3,
        availableMemBytes: 2.5 * 1024 ** 3,
        lowMemory: true,
        lowMemoryReason: "low-total",
        safeModeRecovered: true,
      }),
    };
    const recoveredView = render(<App />);
    await waitFor(() => expect(recoveredView.baseElement.querySelector("#oomRecoveredNotice")).toBeTruthy());
    expect(recoveredView.baseElement.querySelector("#oomRecoveredNotice")).toHaveTextContent(/分块|chunked/i);
    fireEvent.click(recoveredView.baseElement.querySelector("#oomRecoveredNotice button")!);
    expect(recoveredView.baseElement.querySelector("#oomRecoveredNotice")).toBeNull();
    window.drumaio = prevBridge;
  });

  it("places a barline shift control right after the offset field and shifts barlines by 1 beat or half a beat", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    song.bpm = 100;
    song.offsetMs = -1800;
    song.total = 2;
    song.grid = song.drums.map(() => Array(32).fill(0) as CellState[]);
    const snareIdx = song.drums.indexOf("Snare");
    const kickIdx = song.drums.indexOf("Kick");
    song.grid[snareIdx][0] = CELL_NORMAL;
    song.grid[kickIdx][4] = CELL_ACCENT;
    song.bars = [
      { bar: 1, imgBar: 0 },
      { bar: 2, imgBar: 0 },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({ videos: [{ name: song.name, bars: 2, processed: true, hasAudio: true }] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/song")) {
          return new Response(JSON.stringify(song), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );

    const view = render(<App />);
    await waitFor(() => expect(view.baseElement.querySelector("#songList")).toHaveTextContent(song.name));
    fireEvent.click(view.getByText(song.name));
    await waitFor(() => expect(view.baseElement.querySelector("#barlineShiftBtn")).toBeTruthy());

    // Confirm DOM placement: immediately after .wb-offset-field inside the same toolbar group.
    const offsetField = view.baseElement.querySelector(".wb-offset-field") as HTMLElement;
    const shiftBtn = view.baseElement.querySelector("#barlineShiftBtn") as HTMLButtonElement;
    expect(offsetField.nextElementSibling?.contains(shiftBtn)).toBe(true);

    // Open popover and shift barlines +1 beat (later) so kick at cell 4 becomes bar 2 beat 1 (cell 16).
    fireEvent.click(shiftBtn);
    await waitFor(() => expect(view.baseElement.querySelector("#barlineShiftForwardBeat")).toBeTruthy());
    fireEvent.click(view.baseElement.querySelector("#barlineShiftLaterBeat")!);
    // Drum offset display = -stored offsetMs. Content shifted +12 cells * 150ms = +1800ms -> stored 0 -> display 0.
    await waitFor(() => expect((view.baseElement.querySelector("#offIn") as HTMLInputElement).value).toBe("0"));
  });

  it("places a minus-drums toggle immediately after BGM volume, supports separating on demand, and toggles removeDrumsFromBgm", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    song.hasAudio = true;
    song.removeDrumsFromBgm = false;
    let hasNoDrums = false;
    const sepCalls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return Response.json({ videos: [{ name: song.name, bars: song.total, processed: true, hasAudio: true }] });
        }
        if (url.startsWith("/api/song")) return Response.json(song);
        if (url.startsWith("/api/stem-status")) {
          return Response.json({ stems: hasNoDrums ? ["drums", "no_drums"] : ["drums"] });
        }
        if (url.startsWith("/api/separate-stems")) {
          sepCalls.push(JSON.parse(String(init?.body)));
          hasNoDrums = true;
          return Response.json({ ok: true, name: song.name, cached: true });
        }
        return Response.json({});
      }),
    );

    const view = render(<App />);
    await waitFor(() => expect(view.baseElement.querySelector("#songList")).toHaveTextContent(song.name));
    fireEvent.click(view.getByText(song.name));
    await waitFor(() => expect(view.baseElement.querySelector("#removeBgmDrumsBtn")).toBeTruthy());

    const btn = view.baseElement.querySelector("#removeBgmDrumsBtn") as HTMLButtonElement;
    // Immediately follows the BGM ChannelVolume control inside .wb-toolbar-mix.
    const prev = btn.previousElementSibling;
    expect(prev?.textContent).toMatch(/BGM/);
    expect(btn.getAttribute("aria-pressed")).toBe("false");

    // Clicking when no_drums isn't cached triggers separation for no_drums (producing both no_drums & drums).
    fireEvent.click(btn);
    await waitFor(() => expect(sepCalls).toEqual([{ name: song.name, stem: "no_drums" }]));
    await waitFor(() => expect(btn.getAttribute("aria-pressed")).toBe("true"));
    expect(btn).toHaveAttribute("data-bgm-stem", "no_drums");

    // Clicking again cycles to drums-only without re-separating.
    fireEvent.click(btn);
    await waitFor(() => expect(btn).toHaveAttribute("data-bgm-stem", "drums"));
    expect(btn.getAttribute("aria-pressed")).toBe("true");

    // Clicking a third time cycles back to original audio without re-separating.
    fireEvent.click(btn);
    await waitFor(() => expect(btn).toHaveAttribute("data-bgm-stem", ""));
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(sepCalls).toHaveLength(1);

    // Clicking the bar header / number pill / 3-dot menu must NOT auto-select cell 0.
    const bar2Card = view.baseElement.querySelector('.wb-bar-card[data-bar="2"]')!;
    fireEvent.click(bar2Card.querySelector(".wb-bar-num-pill")!);
    expect(bar2Card.querySelector(".drum-cell.selected")).toBeNull();
    fireEvent.click(bar2Card.querySelector(".wb-bar-menu-btn")!);
    expect(bar2Card.querySelector(".drum-cell.selected")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });

    // Count-in and Metronome (Click) toggles sit in .wb-toolbar-mix and toggle independently.
    const countInBtn = view.baseElement.querySelector("#countInToggleBtn") as HTMLButtonElement;
    const metroBtn = view.baseElement.querySelector("#metronomeToggleBtn") as HTMLButtonElement;
    expect(countInBtn).toBeTruthy();
    expect(metroBtn).toBeTruthy();
    expect(countInBtn.getAttribute("aria-pressed")).toBe("false");
    expect(metroBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(countInBtn);
    expect(countInBtn.getAttribute("aria-pressed")).toBe("true");
    expect(metroBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(countInBtn);
    fireEvent.click(metroBtn);
    expect(countInBtn.getAttribute("aria-pressed")).toBe("false");
    expect(metroBtn.getAttribute("aria-pressed")).toBe("true");
  });

  it("orders China first, keeps LibrarySidebar rows constant height, toggles Source/Notation exclusively, and uses Drummer marquee bar", async () => {
    localStorage.clear();
    localStorage.setItem("drumaio.showDrumLabels", "1");
    const backendDrums = [
      "Crash 1", "Crash 2", "Hi-Hat Open", "Hi-Hat Closed", "Ride",
      "Tom 1", "Tom 2", "Snare", "Tom 3", "Kick", "China",
    ];
    const song = makeSongFixture();
    const rawGrid = backendDrums.map((_, idx) => {
      const row = Array(32).fill(0) as CellState[];
      if (idx === 10) row[0] = CELL_ACCENT; // China hit at backend index 10
      if (idx === 9) row[0] = CELL_NORMAL; // Kick hit at backend index 9
      return row;
    });

    // 1. Canonicalization puts China at row 0 and round-trips cleanly back to backend order on save
    const canon = canonicalizeDrumOrder(backendDrums, rawGrid);
    expect(canon.drums[0]).toBe("China");
    expect(canon.grid[0][0]).toBe(CELL_ACCENT);
    const saveBack = buildSavePayload({
      ...song,
      name: "Lemon",
      drums: canon.drums,
      storageDrums: backendDrums,
      grid: canon.grid,
    });
    expect(saveBack.grid[10][0]).toBe(CELL_ACCENT);

    // 2. Live UI integration checks
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({
              videos: [
                {
                  name: "Lemon",
                  bars: 2,
                  annotated: true,
                  hasAudio: true,
                  hasVideo: true,
                  source: "omr",
                  job: null,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/song")) {
          return new Response(
            JSON.stringify({
              name: "Lemon",
              total: 2,
              drums: backendDrums,
              cellsPerBar: 16,
              hasAudio: true,
              hasVideo: true,
              source: "omr",
              tempo: { bpm: 120, ts: 4, offsetMs: 0 },
              bars: [
                { bar: 1, imgBar: 1, img: true, grid: rawGrid.map((r) => r.slice(0, 16)) },
                { bar: 2, imgBar: 2, img: true, grid: rawGrid.map((r) => r.slice(16, 32)) },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    const { container, findByText, getByRole } = render(<App />);
    const songRow = (await findByText("Lemon")).closest(".wb-song-item") as HTMLElement;
    fireEvent.click(songRow);
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    // Sidebar item keeps single-line fixed-height row without meta row or OMR/Audio/Video badges
    const topRight = songRow.querySelector(".wb-song-top-right")!;
    expect(topRight).toBeInTheDocument();
    expect(topRight).not.toHaveTextContent(/2\s*(小节|bars)/);
    expect(songRow.querySelector(".wb-song-meta")).toBeNull();
    expect(songRow).not.toHaveTextContent(/\b(OMR|ADT|Audio|Video)\b/);
    expect(songRow).not.toHaveTextContent(/\b2b\b/);
    expect(songRow.querySelector(".wb-song-actions")).toBeNull();
    const menuBtn = topRight.querySelector(".wb-song-menu-btn") as HTMLButtonElement;
    expect(menuBtn).toBeInTheDocument();
    fireEvent.click(menuBtn);
    expect(getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    // Toolbar drops selection readout and standalone Tuplet/Dynamics buttons
    expect(container.querySelector("#selectionReadout")).toBeNull();
    expect(container.querySelector(".wb-action-ribbon")).not.toHaveTextContent(/Tuplet \(T\)|连音 \(T\)|Dynamics \(D\)|渐强弱 \(D\)/);

    // Logical grouping: autoBpm & applyBpmAll have icons, mix cluster sits inside scrollable lead, while followPlayBtn + transport stay pinned outside lead
    const row1 = container.querySelector(".wb-toolbar-transport-row")!;
    const lead1 = row1.querySelector(".wb-toolbar-lead")!;
    const followBtn = row1.querySelector("#followPlayBtn")!;
    expect(followBtn).toBeInTheDocument();
    expect(lead1.contains(followBtn)).toBe(false);
    expect(row1.querySelector("#autoBpm svg")).toBeInTheDocument();
    expect(row1.querySelector("#applyBpmAll svg")).toBeInTheDocument();
    expect(lead1.querySelector(".wb-toolbar-mix")).toBeInTheDocument();
    expect((row1.lastElementChild as HTMLElement).classList.contains("wb-transport-capsule")).toBe(true);

    // Settings modal uses compact width (not .wide) and supports Follow System + 24 Drummer languages
    fireEvent.click(container.querySelector("#desktopSettings")!);
    const settingsPopup = document.querySelector("#desktopSettingsModal") as HTMLElement;
    expect(settingsPopup).toBeInTheDocument();
    expect(settingsPopup).not.toHaveClass("wide");
    expect(settingsPopup).toHaveClass("wb-settings-modal");
    expect(cssRule(".ui-dialog-popup.wb-settings-modal")).toMatch(/height:\s*min\(760px,\s*90vh\)/);
    expect(cssRule(".ui-dialog-popup.wb-settings-modal .ui-dialog-body")).toMatch(/overflow:\s*hidden/);
    expect(cssRule(".ui-dialog-popup.wb-settings-modal .ui-dialog-body")).toMatch(/min-height:\s*0/);
    expect(cssRule(".wb-settings-layout")).toMatch(/flex-direction:\s*column/);
    expect(cssRule(".wb-settings-nav")).toMatch(/flex-direction:\s*row/);
    expect(cssRule(".wb-settings-nav")).toMatch(/border-bottom:/);
    expect(cssRule(".wb-settings-panel")).toMatch(/overflow-y:\s*auto/);
    expect(cssRule(".wb-settings-panel")).toMatch(/min-height:\s*0/);
    expect(cssRule(".wb-agent-dock textarea, .wb-agent-composer textarea")).toMatch(/box-sizing:\s*border-box/);
    expect(cssRule(".wb-agent-dock-body .ui-tabs-panel")).toMatch(/overflow:\s*visible/);
    const langSel = document.querySelector("#desktopLanguage") as HTMLSelectElement;
    const langOpts = Array.from(langSel.options).map((o) => o.value);
    expect(langOpts[0]).toBe("system");
    expect(langOpts).toHaveLength(25); // system + 24 Drummer languages
    expect(langOpts).toContain("zh-CN");
    expect(langOpts).toContain("ja");
    fireEvent.click(within(settingsPopup).getAllByRole("button", { name: /Close|关闭/ })[0]);

    // 3-way mutual exclusion: grid notation vs natural spacing vs source/video
    const barNotationBtn = container.querySelector("#barNotationBtn")!;
    const naturalSpacingBtn = container.querySelector("#naturalSpacingBtn")!;
    const barVideoBtn = container.querySelector("#barVideoBtn")!;
    expect(barNotationBtn).toHaveAttribute("data-active", "true");
    expect(naturalSpacingBtn).toHaveAttribute("aria-pressed", "false");
    expect(barVideoBtn).toHaveAttribute("aria-pressed", "false");

    const firstBar = container.querySelector<HTMLElement>('.wb-bar-card[data-bar="1"]')!;
    const secondBar = container.querySelector<HTMLElement>('.wb-bar-card[data-bar="2"]')!;
    const sourceToggle = firstBar.querySelector(".wb-bar-source-btn")!;
    expect(sourceToggle.querySelector("svg")?.getAttribute("class"))
      .toBe(barVideoBtn.querySelector("svg")?.getAttribute("class"));
    expect(firstBar.querySelector(".wb-bar-timing .wb-bar-bpm-input")).toBeInTheDocument();
    expect(firstBar.querySelector(".wb-bar-timing .wb-bar-meter-btn")).toBeInTheDocument();
    expect(sourceToggle.nextElementSibling).toHaveClass("wb-bar-audition-btn");
    const previewFrame = firstBar.querySelector(".wb-bar-preview");
    fireEvent.click(sourceToggle);
    expect(sourceToggle).toHaveAttribute("aria-pressed", "true");
    expect(firstBar.querySelector(".wb-bar-preview")).toBe(previewFrame);
    expect(firstBar.querySelector(".wb-source-strip img")).toBeInTheDocument();
    expect(secondBar.querySelector(".wb-notation-surface")).toBeInTheDocument();
    expect(secondBar.querySelector(".wb-source-strip")).toBeNull();
    fireEvent.click(sourceToggle);
    expect(firstBar.querySelector(".wb-notation-surface")).toBeInTheDocument();

    const gridAspect = firstBar.querySelector(".wb-bar-preview")!.getAttribute("style");
    const gridViewBox = firstBar.querySelector(".wb-notation-surface svg")?.getAttribute("viewBox");

    fireEvent.click(naturalSpacingBtn);
    expect(naturalSpacingBtn).toHaveAttribute("aria-pressed", "true");
    expect(barNotationBtn).toHaveAttribute("aria-pressed", "false");
    expect(barVideoBtn).toHaveAttribute("aria-pressed", "false");
    // Re-clicking an active view button must keep it active (at least one mode always stays selected)
    fireEvent.click(naturalSpacingBtn);
    expect(naturalSpacingBtn).toHaveAttribute("aria-pressed", "true");
    expect(firstBar.querySelector(".wb-bar-preview")!.getAttribute("style")).toBe(gridAspect);
    expect(firstBar.querySelector(".wb-notation-surface svg")?.getAttribute("viewBox")).toBe(gridViewBox);
    expect(cssRule(".wb-bar-preview")).toMatch(/padding:\s*2px 6px/);
    expect(cssRule(".wb-bar-preview")).toMatch(/box-shadow:\s*inset 0 0 0 1px var\(--ui-border-subtle\)/);
    expect(cssRule(".wb-notation-surface svg")).toMatch(/height:\s*100%/);

    fireEvent.click(barVideoBtn);
    expect(barVideoBtn).toHaveAttribute("data-active", "true");
    expect(barNotationBtn).toHaveAttribute("aria-pressed", "false");
    expect(naturalSpacingBtn).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelector(".wb-source-strip")).toBeInTheDocument();
    expect(container.querySelector(".wb-notation-surface")).toBeNull();
    fireEvent.click(barVideoBtn);
    expect(barVideoBtn).toHaveAttribute("data-active", "true");

    fireEvent.click(barNotationBtn);
    expect(barNotationBtn).toHaveAttribute("data-active", "true");
    expect(naturalSpacingBtn).toHaveAttribute("aria-pressed", "false");
    expect(barVideoBtn).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelector(".wb-notation-surface")).toBeInTheDocument();
    expect(container.querySelector(".wb-source-strip")).toBeNull();
    fireEvent.click(barNotationBtn);
    expect(barNotationBtn).toHaveAttribute("data-active", "true");

    // Per-bar custom time signature on Bar #2 -> 3/4 -> reset back to 4/4
    const bar2MeterBtn = container.querySelector('.wb-bar-card[data-bar="2"] .wb-bar-meter-btn') as HTMLButtonElement;
    expect(bar2MeterBtn).toHaveTextContent("4/4");
    fireEvent.click(bar2MeterBtn);
    const meterDialog = getByRole("dialog", { name: /拍号|Time signature/ });
    const [beatsWheel, valueWheel] = Array.from(meterDialog.querySelectorAll<HTMLButtonElement>(".wb-wheel-trigger"));
    fireEvent.click(beatsWheel);
    const opt3 = getByRole("option", { name: "3" });
    fireEvent.mouseDown(opt3);
    fireEvent.click(opt3);
    // Clicking an option in the portaled WheelSelect menu must NOT dismiss MeterPopover
    expect(meterDialog.querySelector(".wb-meter-apply")).toBeInTheDocument();
    fireEvent.click(valueWheel);
    const opt4 = getByRole("option", { name: /4|四分|Quarter/ });
    fireEvent.mouseDown(opt4);
    fireEvent.click(opt4);
    fireEvent.click(meterDialog.querySelector(".wb-meter-apply")!);
    await waitFor(() => {
      expect(container.querySelector('.wb-bar-card[data-bar="2"] .wb-bar-meter-btn')).toHaveTextContent("3/4");
    });
    expect(container.querySelector('.wb-bar-card[data-bar="1"] .wb-bar-meter-btn')).toHaveTextContent("4/4");
    expect(container.querySelector(".wb-notation-gutter")).not.toBeInTheDocument();
    // Reset Bar #2 back to score default 4/4
    fireEvent.click(container.querySelector('.wb-bar-card[data-bar="2"] .wb-bar-meter-btn')!);
    fireEvent.click(container.querySelector(".wb-meter-reset")!);
    await waitFor(() => {
      expect(container.querySelector('.wb-bar-card[data-bar="2"] .wb-bar-meter-btn')).toHaveTextContent("4/4");
    });

    // First row in grid is China.
    expect(container.querySelector(".wb-bar-card .drum-grid-label")).toHaveAttribute("title", "China");

    // Shift+ArrowRight marquee pops up #marqueeActionBar and toggles tuplet3 & cresc
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    const marqueeBar = await waitFor(() => {
      const el = container.querySelector("#marqueeActionBar");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(marqueeBar.querySelector('[data-action="tuplet3"]')!);
    await waitFor(() => expect(container.querySelectorAll(".tuplet-row-overlay .tuplet-slot")).toHaveLength(3));
    expect(container.querySelector(".tuplet-badge")).not.toBeInTheDocument();
    fireEvent.click(marqueeBar.querySelector('[data-action="cresc"]')!);
    await waitFor(() => expect(container.querySelector('.dynamics-overlay[data-mode="cresc"]')).toBeInTheDocument());
  }, 15_000);

  it("returns home on brand title click without posting /api/save when clean and offers OMR+ADT fallback in song menu", async () => {
    const drums = ["China", "Kick", "Snare"];
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/videos")) {
        return Response.json({
          videos: [
            { name: "RockTrack", bars: 1, annotated: false, hasAudio: true, hasVideo: true, source: "adt", job: null },
          ],
        });
      }
      if (url.startsWith("/api/song")) {
        return Response.json({
          name: "RockTrack",
          total: 1,
          drums,
          cellsPerBar: 16,
          hasAudio: true,
          hasVideo: true,
          source: "adt",
          tempo: { bpm: 120, ts: 4, offsetMs: 0 },
          bars: [{ bar: 1, imgBar: 1, img: false, grid: drums.map(() => Array(16).fill(0)) }],
        });
      }
      if (url === "/api/save") {
        return Response.json({ ok: false, error: "should not be called when clean" }, { status: 400 });
      }
      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const { container, findByText, getByRole } = render(<App />);
    const songRow = (await findByText("RockTrack")).closest(".wb-song-item") as HTMLElement;
    fireEvent.click(songRow);
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(1));

    // Context menu exposes both OMR and ADT fallback re-run items for video songs
    fireEvent.click(songRow.querySelector(".wb-song-menu-btn")!);
    const menu = getByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: /OMR/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /ADT/ })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    // Clicking brand title returns to home hub without hitting /api/save
    fireEvent.click(container.querySelector(".wb-brand-title")!);
    await waitFor(() => expect(container.querySelector("#uploadBtn")).toBeInTheDocument());
    expect(fetchSpy.mock.calls.some(([u]) => String(u) === "/api/save")).toBe(false);
  });

  it("shows updater install mode, public-repo blank token guidance, and Applications move hint in Settings", async () => {
    localStorage.clear();
    const { baseElement, rerender } = render(
      <SettingsModal
        open
        initialTab="updates"
        lang="en"
        themeName="Light"
        drumKit="rock"
        drumVariants={{}}
        aiSettings={{ endpoint: "", model: "", key: "" }}
        updateState={{
          status: "available",
          currentVersion: "0.3.0",
          availableVersion: "0.3.1",
          canInstall: true,
          installMode: "mac-zip",
          repo: "wantongwangelec-source/drumaio-studio",
          loaded: true,
        }}
        onChangeTheme={vi.fn()}
        onChangeLang={vi.fn()}
        onSelectDrumKit={vi.fn()}
        onSelectVariant={vi.fn()}
        onPreviewDrum={vi.fn()}
        onPreviewKitGroove={vi.fn()}
        onSaveAISettings={vi.fn()}
        onUpdateStateChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(baseElement.querySelector("#updateToken")).not.toBeInTheDocument();
    expect(baseElement.querySelector("#updateClearToken")).not.toBeInTheDocument();
    expect(baseElement.querySelector("#updateCheck")).toBeInTheDocument();
    expect(baseElement.querySelector("#updateDownload")).toBeInTheDocument();
    expect(baseElement.querySelector("#desktopSettingsModal")).toHaveTextContent(/wantongwangelec-source\/drumaio-studio/);
    expect(baseElement.querySelector("#desktopSettingsModal")).not.toHaveTextContent(/regional CDN/i);

    rerender(
      <SettingsModal
        open
        initialTab="updates"
        lang="en"
        themeName="Light"
        drumKit="rock"
        drumVariants={{}}
        aiSettings={{ endpoint: "", model: "", key: "" }}
        updateState={{
          status: "available",
          currentVersion: "0.3.0",
          availableVersion: "0.3.1",
          canInstall: false,
          installMode: "manual",
          manualReason: "move-to-applications",
          repo: "wantongwangelec-source/drumaio-studio",
          loaded: true,
        }}
        onChangeTheme={vi.fn()}
        onChangeLang={vi.fn()}
        onSelectDrumKit={vi.fn()}
        onSelectVariant={vi.fn()}
        onPreviewDrum={vi.fn()}
        onPreviewKitGroove={vi.fn()}
        onSaveAISettings={vi.fn()}
        onUpdateStateChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(baseElement.querySelector("#desktopSettingsModal")).toHaveTextContent(/Applications/i);
    expect(baseElement.querySelector("#updateDownload")).toBeNull();
  });

  it("groups BarCard actions into a 3-dot menu, removes notation gutter, exposes cursorStep in Settings, and enforces rectangular smooth playhead & card-hover CSS", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({
              videos: [{ name: "DemoBeat", bars: 2, annotated: true, hasAudio: true, hasVideo: false, source: "omr", job: null }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/song")) {
          return new Response(
            JSON.stringify({
              name: song.name,
              total: song.total,
              drums: song.drums,
              cellsPerBar: song.cellsPerBar,
              hasAudio: song.hasAudio,
              source: "omr",
              tempo: { bpm: song.bpm, ts: song.ts, offsetMs: song.offsetMs },
              barBpm: song.barBpm,
              dynamics: song.dynamics,
              systemBreaks: song.systemBreaks,
              bars: song.bars.map((b, bi) => ({ ...b, grid: song.grid.map((r) => r.slice(bi * 16, (bi + 1) * 16)) })),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );
    const writePreferences = vi.fn(async (p) => p);
    window.drumaio = {
      readPreferences: async () => ({ language: "zh", theme: "Light", cursorStep: "sixteenth" }),
      writePreferences,
      readAISettings: async () => ({ endpoint: "", model: "", key: "" }),
    };

    try {
      const { container, findByText, getByRole } = render(<App />);
      fireEvent.click(await findByText("DemoBeat"));
      await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));

      // No left clef/meter gutter on BarCard notation; top-right 3-dot menu groups bar actions
      expect(container.querySelector(".wb-notation-gutter")).not.toBeInTheDocument();
      const menuBtn = container.querySelector('.wb-bar-card[data-bar="1"] .wb-bar-menu-btn')!;
      expect(menuBtn).toBeInTheDocument();
      expect(Array.from(container.querySelectorAll('.wb-bar-card[data-bar="1"] .wb-bar-tools button'))
        .map((button) => button.className.match(/wb-bar-(source|audition|menu)-btn/)?.[1]))
        .toEqual(["source", "audition", "menu"]);
      fireEvent.click(menuBtn);
      expect(getByRole("menu")).toBeInTheDocument();
      expect(getByRole("menuitem", { name: /Ctrl\+C/ })).toBeInTheDocument();
      expect(getByRole("menuitem", { name: /Ctrl\+Back/ })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });

      // Settings exposes cursorStep selector and persists change
      fireEvent.click(container.querySelector("#desktopSettings")!);
      const cursorSel = document.querySelector("#cursorStepSelect") as HTMLSelectElement;
      expect(cursorSel).toBeInTheDocument();
      expect(cursorSel.value).toBe("sixteenth");
      fireEvent.change(cursorSel, { target: { value: "beat" } });
      await waitFor(() => {
        expect(localStorage.getItem("drumaio.cursorStep")).toBe("beat");
        expect(writePreferences).toHaveBeenCalledWith({ cursorStep: "beat" });
      });

      // CSS contracts for rectangular smooth cursors, full-width cells, and whole-card hover
      const wbCss = readFileSync(resolve(process.cwd(), "web/src/workbench/styles/workbench.css"), "utf8");
      const gridCss = readFileSync(resolve(process.cwd(), "web/src/drummer-shared/components/DrumGrid/DrumGrid.css"), "utf8");
      const cellCss = readFileSync(resolve(process.cwd(), "web/src/drummer-shared/components/GridCell/GridCell.css"), "utf8");

      expect(wbCss).not.toMatch(/\.wb-bar-head:hover\s*\{/);
      expect(cssRule(".wb-bar-card:hover")).toMatch(/border-color/);

      const stavePlayhead = cssRule(".vexflow-stave-playhead");
      expect(stavePlayhead).not.toMatch(/width:\s*2px/);
      expect(stavePlayhead).not.toMatch(/transition:/);

      const gridPlayhead = cssRule(".drum-grid-playhead", "../../drummer-shared/components/DrumGrid/DrumGrid.css");
      expect(gridPlayhead).not.toMatch(/border-left/);
      expect(gridPlayhead).not.toMatch(/transition:/);
      expect(gridCss).not.toMatch(/\.drum-grid-beat-cell\.playing[\s\S]*?transition:/);

      expect(cellCss).not.toMatch(/max-width:\s*var\(--grid-cell-real-size\)/);

      // CSS performance contracts: content-visibility containment, no card hover shadow repaint, no grid-cell transitions
      const barCardRule = cssRule(".wb-bar-card");
      expect(barCardRule).toMatch(/content-visibility:\s*auto/);
      expect(barCardRule).toMatch(/contain:\s*layout style paint/);
      expect(cssRule(".wb-bar-card:hover")).not.toMatch(/box-shadow/);
      const gridCellRule = cssRule(".grid-cell", "../../drummer-shared/components/GridCell/GridCell.css");
      expect(gridCellRule).toMatch(/transition:\s*none/);
      const techMarkRule = cssRule(".grid-cell .cell-technique-mark", "../../drummer-shared/components/GridCell/GridCell.css");
      expect(techMarkRule).toMatch(/z-index:\s*3/);
      const gridCellAfterRule = cssRule(".grid-cell::after", "../../drummer-shared/components/GridCell/GridCell.css");
      expect(gridCellAfterRule).not.toMatch(/transition:/);
      // Toolbar stacking context must sit above bar-card stacking contexts so Export menu is never occluded
      expect(cssRule(".wb-editor-toolbar")).toMatch(/z-index:\s*20/);
      expect(cssRule(".wb-bars-scroll")).toMatch(/z-index:\s*1\b/);
    } finally {
      delete window.drumaio;
    }
  });

  it("opens LAN sockets only while a receive or send dialog is open", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    let offerSent = true;
    let importedSong: { offerId: string; name: string; sender: string } | null = null;
    const calls: string[] = [];
    const startDialogs: Array<string | null> = [];
    let broadcastPolls = 0;
    let broadcastStarts = 0;
    let finishSecondStart!: () => void;
    const secondStart = new Promise<void>((resolve) => { finishSecondStart = resolve; });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push(url);
        if (url.startsWith("/api/videos")) {
          const videos = importedSong
            ? [{ name: "LanSong", bars: 2, annotated: true, hasAudio: false, hasVideo: false, source: "score", job: null }]
            : [];
          return new Response(JSON.stringify({ videos }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.startsWith("/api/lan/receive/start")) {
          startDialogs.push(document.querySelector("[role=dialog]")?.id ?? null);
          return new Response(JSON.stringify({ listening: true, deviceName: "StudioBox", port: 45001, token: "0123456789abcdef0123" }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("/api/lan/receive/status")) {
          return new Response(JSON.stringify({
            listening: true,
            deviceName: "StudioBox",
            state: importedSong ? "idle" : offerSent ? "offering" : "idle",
            offer: offerSent ? { id: "offer-1", name: "LanSong", sender: "Phone", size: 2048 } : null,
            imported: importedSong,
            error: null,
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.startsWith("/api/lan/receive/respond")) {
          const body = JSON.parse(String(init?.body || "{}"));
          if (body.accept) {
            offerSent = false;
            importedSong = { offerId: "offer-1", name: "LanSong", sender: "Phone" };
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.startsWith("/api/lan/receive/stop")) {
          return new Response(JSON.stringify({ listening: false }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.startsWith("/api/song")) {
          return new Response(
            JSON.stringify({
              name: "LanSong",
              total: song.total,
              drums: song.drums,
              cellsPerBar: song.cellsPerBar,
              hasAudio: false,
              source: "score",
              tempo: { bpm: song.bpm, ts: song.ts, offsetMs: 0 },
              barBpm: {},
              dynamics: [],
              systemBreaks: [],
              bars: song.bars.map((b, bi) => ({ ...b, grid: song.grid.map((r) => r.slice(bi * 16, (bi + 1) * 16)) })),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/lan/broadcast/start")) {
          startDialogs.push(document.querySelector("[role=dialog]")?.id ?? null);
          const id = ++broadcastStarts;
          if (id === 2) await secondStart;
          return new Response(JSON.stringify({ jobId: `bc-${id}`, state: "searching", peers: [], sent: 0, failed: 0 }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("/api/lan/broadcast/status")) {
          const sent = ++broadcastPolls > 1;
          return new Response(JSON.stringify({
            jobId: "bc-1",
            state: sent ? "done" : "sending",
            peers: [{ id: "p1", name: "iPad", status: sent ? "done" : "waiting" }],
            sent: sent ? 1 : 0,
            failed: 0,
            error: null,
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );

    const { container, findByRole, getByRole } = render(<App />);
    await waitFor(() => expect(calls).toContain("/api/videos"));
    expect(calls.filter((url) => url.startsWith("/api/lan/"))).toEqual([]);
    const receiveButton = () => getByRole("button", { name: /接收局域网鼓谱|Receive LAN score/i });
    fireEvent.click(receiveButton());
    const receiveDialog = await findByRole("dialog", { name: /接收局域网鼓谱|Receive LAN score/i });
    await waitFor(() => expect(receiveDialog).toHaveTextContent("LanSong"));
    expect(receiveDialog).toHaveTextContent("Phone");
    fireEvent.click(within(receiveDialog).getByRole("button", { name: /停止接收|Stop receiving/i }));
    await waitFor(() => expect(calls.filter((url) => url === "/api/lan/receive/stop")).toHaveLength(1));
    expect(document.querySelector("#lanReceiveModal")).toBeNull();

    fireEvent.click(receiveButton());
    fireEvent.click(await findByRole("button", { name: /接收并导入|Accept & Import/ }));

    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2), { timeout: 3000 });
    await waitFor(() => expect(calls.filter((url) => url === "/api/lan/receive/stop")).toHaveLength(2));
    expect(document.querySelector("#lanReceiveModal")).toBeNull();
    expect(calls).not.toContain("/api/lan/broadcast/start");
    expect(container.querySelector(".wb-hud-status")).not.toHaveTextContent(/LanSong.*BPM/);
    expect(container.querySelector(".wb-bar-preview")).toHaveAttribute("style", expect.stringContaining("/ 168"));

    fireEvent.click(container.querySelector("#broadcastLanBtn")!);
    await waitFor(() => expect(document.querySelector("#lanBroadcastModal")).toHaveTextContent(/等待对方确认|Waiting consent/));
    await waitFor(() => expect(document.querySelector("#lanBroadcastModal")).toHaveTextContent(/发送完成|Completed: 1 sent/));
    expect(startDialogs).toEqual(["lanReceiveModal", "lanReceiveModal", "lanBroadcastModal"]);
    const sendDialog = () => getByRole("dialog", { name: /分享到局域网|Share on LAN/ });
    fireEvent.click(within(sendDialog()).getAllByRole("button", { name: /^关闭$|^Close$/i }).at(-1)!);
    fireEvent.click(container.querySelector("#broadcastLanBtn")!);
    await waitFor(() => expect(broadcastStarts).toBe(2));
    fireEvent.click(within(sendDialog()).getByRole("button", { name: /取消发送|^Cancel$/i }));
    finishSecondStart();
    await waitFor(() => expect(calls.filter((url) => url === "/api/lan/broadcast/cancel")).toHaveLength(1));
    expect(document.querySelector("#lanBroadcastModal")).toBeNull();
  });

  it("lets users choose Drummer compatibility tuplet expansion before LAN-broadcasting a shuffle-8 score", async () => {
    const startPayloads: Array<Record<string, unknown>> = [];
    const shuffleSong = {
      name: "SwingLan",
      drums: ["Kick", "Hi-Hat Closed"],
      grid: [
        [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        [1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      ],
      total: 1,
      ts: 4,
      timeSignature: [4, 4],
      cellsPerBar: 16,
      bpm: 96,
      offsetMs: 0,
      grooveFeel: "shuffle-8",
      barBpm: {},
      bars: [{ bar: 1, imgBar: 0, img: false, mr: 0, ins: false, tuplets: [] }],
      dynamics: [],
      systemBreaks: [],
      hasAudio: false,
      hasVideo: false,
      hasFullScore: false,
      warnings: [],
      scoreTitle: "SwingLan",
      subtitle: "",
      author: "Drumaio",
      source: "score",
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/videos") {
          return Response.json([{ name: "SwingLan", total: 1, bpm: 96, ts: 4, hasAudio: false, source: "score" }]);
        }
        if (url.startsWith("/api/song?")) {
          return Response.json({
            ...shuffleSong,
            tempo: { bpm: 96, offsetMs: 0 },
          });
        }
        if (url.startsWith("/api/grid?")) {
          return Response.json({
            grid: shuffleSong.grid,
            total: 1,
            drums: shuffleSong.drums,
            cellsPerBar: 16,
            source: "score",
            bars: [{ bar: 1, grid: shuffleSong.grid, tuplets: [] }],
          });
        }
        if (url === "/api/lan/broadcast/start") {
          startPayloads.push(JSON.parse(String(init?.body || "{}")));
          return Response.json({ jobId: "bc-swing", state: "done", peers: [], sent: 1, failed: 0, error: null });
        }
        return Response.json({ ok: true });
      }),
    );

    const { container, findByRole } = render(<App />);
    await waitFor(() => expect(container.querySelector(".wb-song-item")).toBeInTheDocument());
    fireEvent.click(container.querySelector(".wb-song-item")!);
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(1));

    fireEvent.click(container.querySelector("#broadcastLanBtn")!);
    const modal = await findByRole("dialog", { name: /分享到局域网|Share on LAN/ });
    const compatCheck = modal.querySelector("#lanExpandShuffle") as HTMLInputElement;
    expect(compatCheck).toBeInTheDocument();
    expect(compatCheck.checked).toBe(true);
    // Must wait for explicit send on shuffle-8 scores
    expect(startPayloads).toHaveLength(0);

    const sendBtn = modal.querySelector("#lanBroadcastSendBtn") as HTMLButtonElement;
    expect(sendBtn).toBeInTheDocument();
    fireEvent.click(sendBtn);

    await waitFor(() => expect(startPayloads).toHaveLength(1));
    expect(startPayloads[0]).toEqual({ name: "SwingLan", expandShuffle: true });
    // Auto-closes the dialog after a clean send finishes and reports confirmation in status bar
    await waitFor(() => expect(document.querySelector("#lanBroadcastModal")).toBeNull(), { timeout: 2500 });
    expect(container.querySelector(".wb-hud-status")).toHaveTextContent(/SwingLan/);
  });

  it("keeps the LAN broadcast dialog open when no device received the score or a transfer failed", async () => {
    const song = makeSongFixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/videos") {
          return Response.json([{ name: song.name, total: 1, bpm: 120, ts: 4, hasAudio: false, source: "score" }]);
        }
        if (url.startsWith("/api/song?")) {
          return Response.json({ ...song, tempo: { bpm: 120, offsetMs: 0 } });
        }
        if (url.startsWith("/api/grid?")) {
          return Response.json({
            grid: song.grid,
            total: 1,
            drums: song.drums,
            cellsPerBar: 16,
            source: "score",
            bars: [{ bar: 1, grid: song.grid, tuplets: [] }],
          });
        }
        if (url === "/api/lan/broadcast/start") {
          return Response.json({ jobId: "bc-fail", state: "done", peers: [], sent: 1, failed: 1, error: null });
        }
        return Response.json({ ok: true });
      }),
    );

    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".wb-song-item")).toBeInTheDocument());
    fireEvent.click(container.querySelector(".wb-song-item")!);
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(song.total));

    fireEvent.click(container.querySelector("#broadcastLanBtn")!);
    await waitFor(() => expect(document.querySelector("#lanBroadcastModal")).toHaveTextContent(/未完成 1|1 failed/i));
    await new Promise((r) => setTimeout(r, 1150));
    expect(document.querySelector("#lanBroadcastModal")).toBeInTheDocument();
  });
});

describe("Save button state", () => {
  type ToolbarProps = React.ComponentProps<typeof EditorToolbar>;
  function renderToolbarSave(overrides: Partial<ToolbarProps> = {}) {
    const props: ToolbarProps = {
      lang: "en",
      hasSong: true,
      bpm: 120,
      offsetMs: 0,
      hasAudio: false,
      hasFullScore: false,
      playing: false,
      playRate: 1,
      drumVol: 0.85,
      bgmVol: 0.7,
      canUndo: false,
      canRedo: false,
      showNotation: false,
      showSource: false,
      onBpmChange: vi.fn(),
      onApplyBpmAll: vi.fn(),
      onDetectTempo: vi.fn(),
      onOffsetChange: vi.fn(),
      onTogglePlay: vi.fn(),
      onStop: vi.fn(),
      onPlayRateChange: vi.fn(),
      onDrumVolChange: vi.fn(),
      onBgmVolChange: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onToggleNotation: vi.fn(),
      onToggleSource: vi.fn(),
      onOpenFullScore: vi.fn(),
      onOpenPerformance: vi.fn(),
      onAttachAudio: vi.fn(),
      onReplaceScore: vi.fn(),
      onSeparateStems: vi.fn(),
      onExport: vi.fn(),
      onSave: vi.fn(),
      ...overrides,
    };
    return render(<EditorToolbar {...props} />);
  }

  it("is disabled and neutral when clean, green when dirty, and immediately disabled without loading text while saving", () => {
    const clean = renderToolbarSave({ dirty: false, saving: false, lang: "zh" });
    const cleanBtn = clean.container.querySelector("#save") as HTMLButtonElement;
    expect(cleanBtn).toBeDisabled();
    expect(cleanBtn).toHaveAttribute("data-variant", "default");
    expect(cleanBtn).not.toHaveClass("save-btn");
    expect(cleanBtn).toHaveTextContent("保存");
    clean.unmount();

    const dirtyView = renderToolbarSave({ dirty: true, saving: false, lang: "en" });
    const dirtyBtn = dirtyView.container.querySelector("#save") as HTMLButtonElement;
    expect(dirtyBtn).toBeEnabled();
    expect(dirtyBtn).toHaveAttribute("data-variant", "save");
    expect(dirtyBtn).toHaveClass("save-btn");
    expect(dirtyBtn).toHaveTextContent("Save");
    dirtyView.unmount();

    const savingView = renderToolbarSave({ dirty: true, saving: true, lang: "zh" });
    const savingBtn = savingView.container.querySelector("#save") as HTMLButtonElement;
    expect(savingBtn).toBeDisabled();
    expect(savingBtn).toHaveAttribute("data-variant", "default");
    expect(savingBtn).not.toHaveClass("save-btn");
    expect(savingBtn).toHaveTextContent("保存");
    expect(savingBtn).not.toHaveTextContent(/保存中|Saving/);
  });
});

describe("Playback follow scroll alignment", () => {
  it("aligns the active playing bar to the top row while keeping selection scroll nearest", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    stubFetchWithWarnings([], song);
    let activeOnTick: ((state: PlaybackState) => void) | null = null;
    const startSpy = vi
      .spyOn(WorkbenchAudioEngine.prototype, "start")
      .mockImplementation(async (_song, fromBar, fromCell, onTick, auditionBar = null) => {
        activeOnTick = onTick;
        onTick({ playing: true, barIndex: fromBar, cellIndex: fromCell, auditionBar });
      });
    const stopSpy = vi.spyOn(WorkbenchAudioEngine.prototype, "stop").mockImplementation(() => {
      activeOnTick?.({ playing: false, barIndex: 0, cellIndex: 0, auditionBar: null });
    });
    const scrollCalls: Array<{ bar: string | null; options: unknown }> = [];
    const scrollSpy = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(function (this: Element, options?: boolean | ScrollIntoViewOptions) {
        if (this.classList.contains("wb-bar-card")) {
          scrollCalls.push({ bar: this.getAttribute("data-bar"), options });
        }
      });

    try {
      const { container, findByText } = render(<App />);
      fireEvent.click(await findByText("DemoBeat"));
      await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));

      scrollCalls.length = 0;
      const bar2Cell = container.querySelector('[data-bar-idx="1"][data-drum-idx="0"][data-cell-idx="0"]')!;
      fireEvent.pointerDown(bar2Cell);
      fireEvent.pointerUp(bar2Cell);
      await waitFor(() => expect(scrollCalls.length).toBeGreaterThan(0));
      expect(scrollCalls[scrollCalls.length - 1]).toEqual({
        bar: "2",
        options: { block: "nearest" },
      });

      scrollCalls.length = 0;
      fireEvent.click(container.querySelector("#play")!);
      await waitFor(() => expect(startSpy).toHaveBeenCalled());
      expect(scrollCalls).toContainEqual({
        bar: "2",
        options: { block: "start", behavior: "smooth" },
      });

      scrollCalls.length = 0;
      fireEvent.click(container.querySelector("#stop")!);
      await waitFor(() => expect(stopSpy).toHaveBeenCalled());
      expect(scrollCalls).toContainEqual({
        bar: "1",
        options: { block: "start" },
      });
    } finally {
      startSpy.mockRestore();
      stopSpy.mockRestore();
      scrollSpy.mockRestore();
    }
  });
});

describe("Marquee & selection blank-area dismiss", () => {
  it("clears marquee and selected cell when left-clicking blank space while keeping toolbar interactions", async () => {
    localStorage.clear();
    stubFetchWithWarnings([], makeSongFixture());
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));

    const firstCell = container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="0"]')!;
    fireEvent.pointerDown(firstCell, { button: 0 });
    fireEvent.pointerUp(firstCell, { button: 0 });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });

    await waitFor(() => expect(container.querySelector("#marqueeActionBar")).toBeInTheDocument());
    expect(container.querySelector(".tuplet-marquee-mask")).toBeInTheDocument();
    expect(container.querySelector(".grid-cell.selected")).toBeInTheDocument();

    // PointerDown inside the floating marquee toolbar must NOT dismiss selection
    const sep = container.querySelector("#marqueeActionBar .wb-marquee-sep")!;
    fireEvent.pointerDown(sep, { button: 0 });
    expect(container.querySelector("#marqueeActionBar")).toBeInTheDocument();

    // Non-left pointerDown on blank canvas must NOT dismiss selection
    const barsScroll = container.querySelector(".wb-bars-scroll")!;
    fireEvent.pointerDown(barsScroll, { button: 2 });
    expect(container.querySelector("#marqueeActionBar")).toBeInTheDocument();

    // Left pointerDown on blank canvas clears both marquee and cell selection
    fireEvent.pointerDown(barsScroll, { button: 0 });
    await waitFor(() => expect(container.querySelector("#marqueeActionBar")).not.toBeInTheDocument());
    expect(container.querySelector(".tuplet-marquee-mask")).not.toBeInTheDocument();
    expect(container.querySelector(".grid-cell.selected")).not.toBeInTheDocument();

    // Left pointerDown on blank bar preview area clears selection
    fireEvent.pointerDown(firstCell, { button: 0 });
    fireEvent.pointerUp(firstCell, { button: 0 });
    await waitFor(() => expect(container.querySelector(".grid-cell.selected")).toBeInTheDocument());
    const preview = container.querySelector(".wb-bar-preview")!;
    fireEvent.pointerDown(preview, { button: 0 });
    await waitFor(() => expect(container.querySelector(".grid-cell.selected")).not.toBeInTheDocument());

    // Clicking a toolbar control preserves selection
    fireEvent.pointerDown(firstCell, { button: 0 });
    fireEvent.pointerUp(firstCell, { button: 0 });
    await waitFor(() => expect(container.querySelector(".grid-cell.selected")).toBeInTheDocument());
    fireEvent.pointerDown(container.querySelector("#followPlayBtn")!, { button: 0 });
    expect(container.querySelector(".grid-cell.selected")).toBeInTheDocument();
  });

  it("disables the Original/Video (#barVideoBtn) view toggle when a score has no source images or video", async () => {
    const onToggleSource = vi.fn();
    const { container, rerender } = render(
      <EditorToolbar
        lang="zh"
        hasSong
        bpm={120}
        offsetMs={0}
        hasAudio={false}
        hasFullScore={false}
        hasSource={false}
        playing={false}
        playRate={1}
        drumVol={0.85}
        bgmVol={0.7}
        canUndo={false}
        canRedo={false}
        showNotation
        showSource={false}
        onBpmChange={vi.fn()}
        onApplyBpmAll={vi.fn()}
        onDetectTempo={vi.fn()}
        onOffsetChange={vi.fn()}
        onTogglePlay={vi.fn()}
        onStop={vi.fn()}
        onPlayRateChange={vi.fn()}
        onDrumVolChange={vi.fn()}
        onBgmVolChange={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onToggleNotation={vi.fn()}
        onToggleSource={onToggleSource}
        onOpenFullScore={vi.fn()}
        onOpenPerformance={vi.fn()}
        onAttachAudio={vi.fn()}
        onReplaceScore={vi.fn()}
        onSeparateStems={vi.fn()}
        onExport={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    const btn = container.querySelector("#barVideoBtn") as HTMLButtonElement;
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(onToggleSource).not.toHaveBeenCalled();

    rerender(
      <EditorToolbar
        lang="zh"
        hasSong
        bpm={120}
        offsetMs={0}
        hasAudio={false}
        hasFullScore={false}
        hasSource
        playing={false}
        playRate={1}
        drumVol={0.85}
        bgmVol={0.7}
        canUndo={false}
        canRedo={false}
        showNotation
        showSource={false}
        onBpmChange={vi.fn()}
        onApplyBpmAll={vi.fn()}
        onDetectTempo={vi.fn()}
        onOffsetChange={vi.fn()}
        onTogglePlay={vi.fn()}
        onStop={vi.fn()}
        onPlayRateChange={vi.fn()}
        onDrumVolChange={vi.fn()}
        onBgmVolChange={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onToggleNotation={vi.fn()}
        onToggleSource={onToggleSource}
        onOpenFullScore={vi.fn()}
        onOpenPerformance={vi.fn()}
        onAttachAudio={vi.fn()}
        onReplaceScore={vi.fn()}
        onSeparateStems={vi.fn()}
        onExport={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    expect(btn).not.toBeDisabled();
    fireEvent.click(btn);
    expect(onToggleSource).toHaveBeenCalledOnce();
  });

  it("centers performance score system rows without squashing and keeps measure hitboxes flush without click shrink", () => {
    const printSvgRule = cssRule(".wb-print-system svg");
    expect(printSvgRule).toMatch(/aspect-ratio:\s*var\(--score-system-aspect,\s*1188\s*\/\s*160\)/);
    const stageRule = cssRule(".wb-performance-stage");
    expect(stageRule).not.toMatch(/--score-system-aspect:\s*1188\s*\/\s*114/);
    const measureBtnRule = cssRule(".wb-print-measures button");
    expect(measureBtnRule).toMatch(/padding:\s*0/);
    expect(measureBtnRule).toMatch(/border-radius:\s*0/);
    const measureActiveRule = cssRule(".wb-print-measures button:active:not(:disabled)");
    expect(measureActiveRule).toMatch(/transform:\s*none/);
    const measureSelectedRule = cssRule('.wb-print-measures button[aria-pressed="true"]');
    expect(measureSelectedRule).toMatch(/background:/);
  });

  it("keeps customized per-bar BPM and meter always visible and steps per-bar BPM by 1 on mouse wheel", () => {
    const onBarBpmChange = vi.fn();
    const { container, rerender } = render(
      <BarCard
        lang="zh"
        songName="Demo"
        barIndex={2}
        barMeta={{ bar: 3, imgBar: 0, img: false, mr: 0, ins: false, tuplets: [] }}
        drums={["Kick"]}
        barGrid={[Array(16).fill(0)]}
        cellsPerBar={16}
        timeSignature={[7, 8]}
        hasMeterOverride
        globalBpm={120}
        barBpm={undefined}
        dynamics={[]}
        showNotation={false}
        showSource={false}
        playingCell={null}
        auditioning={false}
        selectedCell={null}
        marquee={null}
        onBarBpmChange={onBarBpmChange}
        onBarMeterChange={vi.fn()}
        onAuditionBar={vi.fn()}
        onCellChange={vi.fn()}
        onTupletSlotChange={vi.fn()}
        onSelectCell={vi.fn()}
        onMarqueeChange={vi.fn()}
        onPreviewDrum={vi.fn()}
        onSeekCell={vi.fn()}
      />,
    );

    const meterWrap = container.querySelector(".wb-bar-timing-controls .wb-meter-picker")!;
    const bpmWrap = container.querySelector(".wb-bar-timing-controls .wb-bar-bpm-wrap")!;
    const bpmInput = container.querySelector(".wb-bar-bpm-input") as HTMLInputElement;
    expect(meterWrap).toHaveClass("is-override");
    expect(bpmWrap).not.toHaveClass("is-override");
    expect(bpmInput.getAttribute("step")).toBe("0.5");

    // Mouse wheel up from default globalBpm (120) steps by +1 BPM -> 121
    fireEvent.wheel(bpmInput, { deltaY: -100 });
    expect(onBarBpmChange).toHaveBeenLastCalledWith(2, 121);

    // When custom barBpm is set, BPM wrap gains is-override so it stays permanently visible, and wheel down steps by -1 -> 137
    rerender(
      <BarCard
        lang="zh"
        songName="Demo"
        barIndex={2}
        barMeta={{ bar: 3, imgBar: 0, img: false, mr: 0, ins: false, tuplets: [] }}
        drums={["Kick"]}
        barGrid={[Array(16).fill(0)]}
        cellsPerBar={16}
        timeSignature={[4, 4]}
        hasMeterOverride={false}
        globalBpm={120}
        barBpm={138}
        dynamics={[]}
        showNotation={false}
        showSource={false}
        playingCell={null}
        auditioning={false}
        selectedCell={null}
        marquee={null}
        onBarBpmChange={onBarBpmChange}
        onBarMeterChange={vi.fn()}
        onAuditionBar={vi.fn()}
        onCellChange={vi.fn()}
        onTupletSlotChange={vi.fn()}
        onSelectCell={vi.fn()}
        onMarqueeChange={vi.fn()}
        onPreviewDrum={vi.fn()}
        onSeekCell={vi.fn()}
      />,
    );
    expect(container.querySelector(".wb-bar-timing-controls .wb-meter-picker")).not.toHaveClass("is-override");
    expect(container.querySelector(".wb-bar-timing-controls .wb-bar-bpm-wrap")).toHaveClass("is-override");
    expect(container.querySelector(".wb-bar-bpm-input")).toHaveClass("is-override");
    fireEvent.wheel(container.querySelector(".wb-bar-bpm-input")!, { deltaY: 100 });
    expect(onBarBpmChange).toHaveBeenLastCalledWith(2, 137);

    // CSS contract: non-override items hide until hover, while .is-override items stay permanently visible WITHOUT reordering BPM behind meter
    expect(cssRule(".wb-bar-timing-controls > *")).toMatch(/opacity:\s*0/);
    const overrideRule = cssRule(".wb-bar-timing-controls > .is-override");
    expect(overrideRule).toMatch(/opacity:\s*1/);
    expect(overrideRule).toMatch(/pointer-events:\s*auto/);
    expect(overrideRule).not.toMatch(/order:\s*-1/);
  });

  it("allows dragging the Agent dock left edge to resize width and persists drumaio.agentDockWidth", async () => {
    localStorage.clear();
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    localStorage.setItem("drumaio.agentDockWidth", "440");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(JSON.stringify({ videos: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector("#agentToggle")).toBeInTheDocument());
    fireEvent.click(container.querySelector("#agentToggle")!);

    const rightPane = await waitFor(() => {
      const pane = container.querySelector<HTMLElement>(".wb-right-pane");
      expect(pane).not.toBeNull();
      return pane!;
    });
    expect(rightPane.style.width).toBe("440px");

    const resizer = container.querySelector<HTMLElement>(".wb-right-resizer")!;
    expect(resizer).toBeInTheDocument();
    expect(resizer).toHaveAttribute("role", "separator");

    // Drag left by 80px -> widens right pane from 440px to 520px and persists on pointerup
    fireEvent.pointerDown(resizer, { clientX: 800 });
    fireEvent.pointerMove(window, { clientX: 720 });
    expect(rightPane.style.width).toBe("520px");
    fireEvent.pointerUp(window, { clientX: 720 });
    expect(localStorage.getItem("drumaio.agentDockWidth")).toBe("520");

    // Drag far right -> clamps to minimum 300px
    fireEvent.pointerDown(resizer, { clientX: 720 });
    fireEvent.pointerMove(window, { clientX: 1100 });
    expect(rightPane.style.width).toBe("300px");
    fireEvent.pointerUp(window, { clientX: 1100 });
    expect(localStorage.getItem("drumaio.agentDockWidth")).toBe("300");

    // CSS allows right pane to widen beyond the old 460px cap
    expect(cssRule(".wb-right-pane")).toMatch(/max-width:\s*min\(720px,\s*60vw\)/);
  });

  it("opens the score check, and refuses a second tuplet in the same time range that could not be saved", async () => {
    localStorage.clear();
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    localStorage.setItem("drumaio.language", "en");
    const fixture = makeSongFixture();
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    const checks: Array<{ song: { drums: string[]; bars: Array<{ tuplets?: unknown[] }> } }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/videos")) return json({ videos: [{ name: fixture.name, bars: 2, annotated: true }] });
      if (url.startsWith("/api/song")) return json(fixture);
      if (url === "/api/score-tools/check") {
        checks.push(JSON.parse(String(init?.body)));
        return json({ ok: true, summary: { error: 0, warning: 0, info: 0 }, findings: [], truncated: false,
          structure: { sections: [], fills: [] }, kit: { pieces: {}, toms: 0 }, layers: {} });
      }
      return json({ ok: true });
    }));
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".wb-song-item")).toBeInTheDocument());
    fireEvent.click(container.querySelector(".wb-song-item")!);
    await waitFor(() => expect(container.querySelectorAll(".grid-cell").length).toBeGreaterThan(0));
    fireEvent.click(container.querySelector("#agentToggle")!);
    fireEvent.click(screen.getByRole("tab", { name: /校对清单|Checklist/ }));
    await waitFor(() => expect(container.querySelector("#scoreCheckSummary")).toHaveTextContent("No limb conflicts found"));
    expect(checks[0].song.drums).toEqual(fixture.drums);

    const selectAndConvert = async () => {
      for (let i = 0; i < 3; i++) fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
      const bar = await waitFor(() => {
        const el = container.querySelector("#marqueeActionBar");
        expect(el).toBeInTheDocument();
        return el!;
      });
      fireEvent.click(bar.querySelector('[data-action="tuplet3"]')!);
    };
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await selectAndConvert();
    await waitFor(() => expect(container.querySelectorAll(".tuplet-row-overlay .tuplet-slot")).toHaveLength(3));
    // The panel follows the unsaved edit.
    await waitFor(() => expect(checks.at(-1)!.song.bars[0].tuplets).toHaveLength(1));
    fireEvent.pointerDown(container.querySelector(".wb-main")!);
    await waitFor(() => expect(container.querySelector("#marqueeActionBar")).not.toBeInTheDocument());

    // The blank click cleared the selection: the first arrow selects the snare cell, the second moves to the kick.
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "ArrowDown" });
    await selectAndConvert();
    await waitFor(() => expect(container.querySelector("#workbenchStatusBar")).toHaveTextContent("Only one tuplet fits a time range"));
    expect(container.querySelectorAll(".tuplet-row-overlay .tuplet-slot")).toHaveLength(3);
  });

  it.each([false, true])("shows a finished recognition of the open song, and asks first when there are unsaved edits (dirty=%s)", async (dirty) => {
    localStorage.clear();
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    localStorage.setItem("drumaio.language", "en");
    const fixture = makeSongFixture();
    let at = 1000;
    let loads = 0;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/videos")) return json({ videos: [{ name: fixture.name, bars: 2, hasAudio: true, processed: true, transcribedAt: at }] });
      if (url.startsWith("/api/song?")) { loads++; return json({ ...fixture, transcribedAt: at }); }
      if (url.startsWith("/api/process")) at = 2000;
      return json({ ok: true });
    }));
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".wb-song-item")).toBeInTheDocument());
    fireEvent.click(container.querySelector(".wb-song-item")!);
    await waitFor(() => expect(container.querySelectorAll(".grid-cell").length).toBeGreaterThan(0));
    await act(async () => {});
    expect(loads).toBe(1);
    if (dirty) {
      const bpm = container.querySelector("#bpmIn") as HTMLInputElement;
      fireEvent.focus(bpm);
      fireEvent.change(bpm, { target: { value: "135" } });
      fireEvent.blur(bpm);
      expect(container.querySelector(".wb-hud-dirty")).toBeInTheDocument();
    }
    fireEvent.click(container.querySelector(".wb-song-menu-btn")!);
    fireEvent.click(screen.getByRole("menuitem", { name: /ADT/ }));
    if (dirty) {
      fireEvent.click(await screen.findByText("Keep editing"));
      await act(async () => {});
      expect(loads).toBe(1);
      expect((container.querySelector("#bpmIn") as HTMLInputElement).value).toBe("135");
    } else {
      await waitFor(() => expect(loads).toBe(2));
    }
  });

  it("answers each Agent score tool from its own endpoint, and asks before a version replaces the score", async () => {
    localStorage.clear();
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    localStorage.setItem("drumaio.language", "en");
    const fixture = makeSongFixture();
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    const posted: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/videos")) return json({ videos: [{ name: fixture.name, bars: 2, annotated: true }] });
      if (url.startsWith("/api/song")) return json(fixture);
      if (url.startsWith("/api/versions") && !init?.body) return json({ versions: [{ version: "before-detail", savedAt: 1 }] });
      if (init?.body) posted.push({ url, body: JSON.parse(String(init.body)) });
      if (url.startsWith("/api/score-tools/")) {
        return json({ ok: true, from: url, families: {}, edits: [], cells: [], tupletHits: [], counts: {}, summary: { error: 0, warning: 0, info: 0 },
          findings: [], truncated: false, structure: { sections: [], fills: [] }, kit: { pieces: {}, toms: 0 }, layers: {} });
      }
      return json({ ok: true });
    }));
    let command: (cmd: Record<string, unknown>) => void = () => {};
    const results: Array<Record<string, unknown>> = [];
    vi.stubGlobal("drumaio", {
      onWorkbenchCommand: (cb: typeof command) => { command = cb; return () => {}; },
      sendWorkbenchCommandResult: (result: Record<string, unknown>) => { results.push(result); },
    });
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".wb-song-item")).toBeInTheDocument());
    fireEvent.click(container.querySelector(".wb-song-item")!);
    await waitFor(() => expect(container.querySelectorAll(".grid-cell").length).toBeGreaterThan(0));
    for (const action of ["evidence", "check", "audio", "sticking", "simplify", "timbre", "groove", "spectrogram"]) {
      command({ type: "score_tool", requestId: action, action, startBar: 1, endBar: 2, options: ["ghosts"] });
      await waitFor(() => expect(results.some((r) => r.requestId === action)).toBe(true));
      expect(JSON.stringify(results.find((r) => r.requestId === action))).toContain(`/api/score-tools/${action}`);
    }
    expect(posted.find((p) => p.url.endsWith("/evidence"))!.body).toMatchObject({ startBar: 1, endBar: 2 });

    const restores = () => posted.filter((p) => p.url === "/api/versions" && p.body.action === "restore");
    fireEvent.click(container.querySelector("#agentToggle")!);
    fireEvent.click(screen.getByRole("tab", { name: /校对清单|Checklist/ }));
    fireEvent.click(await screen.findByRole("tab", { name: "Overview" }));
    fireEvent.click(await screen.findByText("Before"));
    fireEvent.click(await screen.findByText("Keep current"));
    await waitFor(() => expect(screen.queryByText("Keep current")).toBeNull());
    expect(restores()).toHaveLength(0);
    fireEvent.click(screen.getByText("Before"));
    const keep = await screen.findByText("Keep current");
    fireEvent.click(within(keep.closest<HTMLElement>('[role="alertdialog"], [role="dialog"]')!).getByText("Replace"));
    await waitFor(() => expect(restores()).toHaveLength(1));
  }, 15000);

  it("supports right-click context menu, Shift/drag re-selection, flam/sticking edits, and direct cancellation on tuplet cells", async () => {
    localStorage.clear();
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    const songFixture = makeSongFixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({
              videos: [{ name: songFixture.name, bars: songFixture.total, annotated: true }],
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          );
        }
        if (url.startsWith("/api/song")) {
          return new Response(JSON.stringify(songFixture), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    const { container } = render(<App />);
    const songItem = await waitFor(() => {
      const el = container.querySelector(".wb-song-item");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(songItem);
    await waitFor(() => expect(container.querySelectorAll(".grid-cell").length).toBeGreaterThan(0));

    const snareRow = 0; // DEMO_SONG has ["Snare", "Kick"]
    // 1. Select cells 0..3 on Snare via ArrowRight + 3x Shift+ArrowRight and apply 3-tuplet
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    const marqueeBar = await waitFor(() => {
      const el = container.querySelector("#marqueeActionBar");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(marqueeBar.querySelector('[data-action="tuplet3"]')!);
    await waitFor(() => expect(container.querySelectorAll(".tuplet-row-overlay .tuplet-slot")).toHaveLength(3));

    // Dismiss marquee by clicking blank canvas
    fireEvent.pointerDown(container.querySelector(".wb-main")!);
    await waitFor(() => expect(container.querySelector("#marqueeActionBar")).not.toBeInTheDocument());

    // 2. Tuplet slots carry grid coordinates so users can right-click them directly for a desktop context menu
    const slots = () => container.querySelectorAll<HTMLElement>(".tuplet-row-overlay .tuplet-slot");
    expect(slots()[0]).toHaveAttribute("data-bar-idx", "0");
    expect(slots()[0]).toHaveAttribute("data-drum-idx", "0");
    expect(slots()[0]).toHaveAttribute("data-cell-idx", "0");
    expect(slots()[2]).toHaveAttribute("data-cell-idx", "3");

    // 2b. Left-dragging from slot 0 across to slot 2 re-selects cells 0..3 without toggling notes!
    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn(() => slots()[2]);
    try {
      fireEvent.pointerDown(slots()[0], { button: 0, pointerId: 2, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(window, { pointerId: 2, clientX: 80, clientY: 10 });
      fireEvent.pointerUp(window, { pointerId: 2, clientX: 80, clientY: 10 });
      const draggedBar = await waitFor(() => {
        const el = container.querySelector("#marqueeActionBar");
        expect(el).toBeInTheDocument();
        return el!;
      });
      expect(draggedBar.querySelector('[data-action="tuplet3"]')).toHaveAttribute("aria-pressed", "true");
    } finally {
      document.elementFromPoint = origElementFromPoint;
    }
    fireEvent.pointerDown(container.querySelector(".wb-main")!);
    await waitFor(() => expect(container.querySelector("#marqueeActionBar")).not.toBeInTheDocument());

    // Right-click slot 0 -> opens context menu with Flam, Accent, Sticking, Select Tuplet Range, and Remove Tuplet
    fireEvent.contextMenu(slots()[0], { clientX: 120, clientY: 160 });
    const menu = await waitFor(() => {
      const el = container.querySelector(".wb-context-menu");
      expect(el).toBeInTheDocument();
      return el!;
    });
    expect(within(menu as HTMLElement).getByText(/倚音|Grace|Flam/i)).toBeInTheDocument();
    expect(within(menu as HTMLElement).getByText(/取消连音|Remove Tuplet/i)).toBeInTheDocument();

    // Set slot 0 to Flam via right-click menu
    fireEvent.click(within(menu as HTMLElement).getByText(/倚音|Grace|Flam/i));
    await waitFor(() => expect(slots()[0]).toHaveClass("grace"));

    // 3. Shift+click any tuplet slot re-selects the full tuplet range and brings back #marqueeActionBar with 3-tuplet active
    fireEvent.pointerDown(slots()[1], { button: 0, shiftKey: true, pointerId: 1, clientX: 40, clientY: 20 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    const reselectedBar = await waitFor(() => {
      const el = container.querySelector("#marqueeActionBar");
      expect(el).toBeInTheDocument();
      return el!;
    });
    expect(reselectedBar.querySelector('[data-action="tuplet3"]')).toHaveAttribute("aria-pressed", "true");

    // Clicking active 3-tuplet cancels the tuplet and restores the flam hit back onto grid cell 0!
    fireEvent.click(reselectedBar.querySelector('[data-action="tuplet3"]')!);
    await waitFor(() => expect(container.querySelectorAll(".tuplet-row-overlay .tuplet-slot")).toHaveLength(0));
    expect(
      container.querySelector(`.grid-cell[data-bar-idx="0"][data-drum-idx="${snareRow}"][data-cell-idx="0"]`),
    ).toHaveAttribute("data-state", "3");

    // 4. Recreate 3-tuplet, dismiss marquee, and cancel directly via right-click -> Remove Tuplet
    fireEvent.click(reselectedBar.querySelector('[data-action="tuplet3"]')!);
    await waitFor(() => expect(container.querySelectorAll(".tuplet-row-overlay .tuplet-slot")).toHaveLength(3));
    fireEvent.pointerDown(container.querySelector(".wb-main")!);
    await waitFor(() => expect(container.querySelector("#marqueeActionBar")).not.toBeInTheDocument());

    fireEvent.contextMenu(slots()[0], { clientX: 140, clientY: 160 });
    const menu2 = await waitFor(() => {
      const el = container.querySelector(".wb-context-menu");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(within(menu2 as HTMLElement).getByText(/取消连音|Remove Tuplet/i));
    await waitFor(() => expect(container.querySelectorAll(".tuplet-row-overlay .tuplet-slot")).toHaveLength(0));
    expect(
      container.querySelector(`.grid-cell[data-bar-idx="0"][data-drum-idx="${snareRow}"][data-cell-idx="0"]`),
    ).toHaveAttribute("data-state", "3");
  });

  it("opens the tuplet slot menu even inside a marquee and subdivides a 3-tuplet slot into double 6-tuplet hits", async () => {
    localStorage.clear();
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    const songFixture = makeSongFixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return Response.json({ videos: [{ name: songFixture.name, bars: songFixture.total, annotated: true }] });
        }
        if (url.startsWith("/api/song")) {
          return Response.json(songFixture);
        }
        return Response.json({ ok: true });
      }),
    );

    const { container } = render(<App />);
    const songItem = await waitFor(() => {
      const el = container.querySelector(".wb-song-item");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(songItem);
    await waitFor(() => expect(container.querySelectorAll(".grid-cell").length).toBeGreaterThan(0));

    // Select beat 0 on Snare and create a 3-tuplet (keeping marquee active!)
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    const marqueeBar = await waitFor(() => {
      const el = container.querySelector("#marqueeActionBar");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(marqueeBar.querySelector('[data-action="tuplet3"]')!);
    const slots = () => container.querySelectorAll<HTMLElement>(".tuplet-row-overlay .tuplet-slot");
    await waitFor(() => expect(slots()).toHaveLength(3));

    // Right-click slot 0 while marquee is STILL active -> must show tuplet slot menu, NOT straight-grid batch menu
    fireEvent.contextMenu(slots()[0], { clientX: 100, clientY: 140 });
    const menu = await waitFor(() => {
      const el = container.querySelector(".wb-context-menu");
      expect(el).toBeInTheDocument();
      return el!;
    });
    expect(within(menu as HTMLElement).getByText(/倚音|Grace|Flam/i)).toBeInTheDocument();
    expect(within(menu as HTMLElement).queryByText(/框选设为双 32 分|Selection -> Double 32nd/i)).toBeNull();
    fireEvent.click(within(menu as HTMLElement).getByText(/倚音|Grace|Flam/i));
    await waitFor(() => expect(slots()[0]).toHaveClass("grace"));

    // Split slot 1 into double 6-tuplet hits (3→6) while preserving slot 0 flam
    fireEvent.contextMenu(slots()[1], { clientX: 130, clientY: 140 });
    const menuSplit = await waitFor(() => {
      const el = container.querySelector(".wb-context-menu");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(within(menuSplit as HTMLElement).getByText(/拆分为双击 \(3→6\)|Split Double \(3→6\)/));
    await waitFor(() => expect(slots()).toHaveLength(6));
    expect(slots()[0]).toHaveClass("grace");
    expect(slots()[2]).toHaveClass("active");
    expect(slots()[3]).toHaveClass("active");

    // Switching to 7-tuplet disables further ×2 subdivision (max 12)
    fireEvent.contextMenu(slots()[0], { clientX: 130, clientY: 140 });
    const menuToSeven = await waitFor(() => {
      const el = container.querySelector(".wb-context-menu");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(within(menuToSeven as HTMLElement).getByText(/7 连音|7-Tuplet/));
    await waitFor(() => expect(slots()).toHaveLength(7));
    fireEvent.contextMenu(slots()[0], { clientX: 130, clientY: 140 });
    const menuSeven = await waitFor(() => {
      const el = container.querySelector(".wb-context-menu");
      expect(el).toBeInTheDocument();
      return el!;
    });
    const maxHint = within(menuSeven as HTMLElement).getByText(/上限 12 连音|max 12-tuplet/i).closest("button");
    expect(maxHint).toBeDisabled();
  });

  it("restores triplet slot 2 to cell 2 in shuffle-8 mode and collapses compatible tuplets via Command Palette", async () => {
    localStorage.clear();
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    const songFixture = makeSongFixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return Response.json({ videos: [{ name: songFixture.name, bars: songFixture.total, annotated: true }] });
        }
        if (url.startsWith("/api/song")) {
          return Response.json(songFixture);
        }
        return Response.json({ ok: true });
      }),
    );

    const { container, baseElement } = render(<App />);
    const songItem = await waitFor(() => {
      const el = container.querySelector(".wb-song-item");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(songItem);
    await waitFor(() => expect(container.querySelectorAll(".grid-cell").length).toBeGreaterThan(0));

    // Create a 3-tuplet on Snare (row 0), beat 0, and activate slot 2 (2/3 beat)
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    const marqueeBar = await waitFor(() => {
      const el = container.querySelector("#marqueeActionBar");
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.click(marqueeBar.querySelector('[data-action="tuplet3"]')!);
    const slots = () => container.querySelectorAll<HTMLElement>(".tuplet-row-overlay .tuplet-slot");
    await waitFor(() => expect(slots()).toHaveLength(3));
    fireEvent.click(slots()[2]);
    await waitFor(() => expect(slots()[2]).toHaveClass("active"));

    // Run Ctrl+K -> Collapse Compatible Tuplets to Shuffle
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => expect(baseElement.querySelector("#commandPalette")).toBeInTheDocument());
    const collapseBtn = within(baseElement.querySelector("#commandPalette") as HTMLElement)
      .getByText(/折叠为 Shuffle|Collapse Compatible Tuplets to Shuffle/i)
      .closest("button")!;
    fireEvent.click(collapseBtn);

    await waitFor(() => expect(slots()).toHaveLength(0));
    expect((container.querySelector("#grooveFeel") as HTMLSelectElement).value).toBe("shuffle-8");
    // slot 2 MUST land on cell 2 (2/3 beat), NOT cell 3 (5/6 beat)!
    expect(container.querySelector('.grid-cell[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="2"]')).toHaveAttribute("data-state", "1");
    expect(container.querySelector('.grid-cell[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="3"]')).toHaveAttribute("data-state", "0");

    // Undo restores the 3-tuplet and straight feel cleanly; switching to Shuffle and removing restores to cell 2 too!
    fireEvent.click(container.querySelector("#undoEdit")!);
    await waitFor(() => expect(slots()).toHaveLength(3));
    fireEvent.change(container.querySelector("#grooveFeel") as HTMLSelectElement, { target: { value: "shuffle-8" } });
    fireEvent.contextMenu(slots()[2], { clientX: 140, clientY: 160 });
    const menu = await waitFor(() => container.querySelector(".wb-context-menu") as HTMLElement);
    fireEvent.click(within(menu).getByText(/取消连音|Remove Tuplet/i));
    await waitFor(() => expect(slots()).toHaveLength(0));
    expect(container.querySelector('.grid-cell[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="2"]')).toHaveAttribute("data-state", "1");
    expect(container.querySelector('.grid-cell[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="3"]')).toHaveAttribute("data-state", "0");
  });

  it("keeps URL fetch row on top above divider and supports unified intake (image->AI, MIDI conflict, drop audio, unsupported error)", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    const importedScores: string[] = [];
    const fetchPayloads: Array<Record<string, unknown>> = [];
    const attachAudioCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/videos") {
          return Response.json({ videos: [{ name: "DemoBeat", bars: 2, hasVideo: true, hasAudio: true, source: "omr" }] });
        }
        if (url.startsWith("/api/song")) {
          return Response.json({
            ...song,
            timeSignature: song.meter,
            tempo: { bpm: song.bpm, ts: song.ts, offsetMs: song.offsetMs },
            bars: song.bars.map((b, bi) => ({ ...b, grid: song.grid.map((r) => r.slice(bi * 16, bi * 16 + 16)) })),
          });
        }
        if (url === "/api/import-score") {
          const form = init?.body as FormData;
          importedScores.push(String(form.get("name") || ""));
          return Response.json({ ok: true, name: String(form.get("name") || "") });
        }
        if (url === "/api/fetch-url") {
          fetchPayloads.push(JSON.parse(String(init?.body || "{}")));
          return Response.json({ ok: true, name: "BV1xx411c7mD", route: "omr" });
        }
        if (url === "/api/upload-audio") {
          attachAudioCalls.push(String((init?.body as FormData).get("name") || ""));
          return Response.json({ ok: true });
        }
        return Response.json({ ok: true });
      }),
    );

    const { container, getByRole, queryByRole, findByText } = render(<App />);
    await findByText("DemoBeat");

    // URL fetch row stays ABOVE divider and primary action row
    const rows = Array.from(container.querySelectorAll(".wb-import-hub-panel > *"));
    const urlRowIdx = rows.findIndex((el) => el.classList.contains("wb-import-url-row"));
    const dividerIdx = rows.findIndex((el) => el.classList.contains("wb-import-divider"));
    const actionsIdx = rows.findIndex((el) => el.classList.contains("wb-import-actions"));
    expect(urlRowIdx).toBeGreaterThanOrEqual(0);
    expect(dividerIdx).toBeGreaterThan(urlRowIdx);
    expect(actionsIdx).toBeGreaterThan(dividerIdx);

    // Video song context menu offers multimodal AI transcription (not vision-only)
    fireEvent.click(container.querySelector(".wb-song-menu-btn")!);
    expect(getByRole("menuitem", { name: /重新识别（AI 扒谱）|Re-run Recognition \(AI\)/ })).toBeInTheDocument();
    expect(queryByRole("menuitem", { name: /视觉/ })).toBeNull();
    // It prepares a prompt in the Agent panel instead of opening a dialog.
    fireEvent.click(getByRole("menuitem", { name: /重新识别（AI 扒谱）|Re-run Recognition \(AI\)/ }));
    const composer = await waitFor(() => {
      const el = container.querySelector<HTMLTextAreaElement>(".wb-agent-composer textarea");
      expect(el?.value).toContain("DemoBeat");
      return el!;
    });
    expect(composer.value).toMatch(/route: omr[\s\S]*route: adt/);
    expect(document.querySelector("#aiImportModal")).toBeNull();

    // Image upload opens AIImportModal directly
    const img = new File(["png"], "sheet.png", { type: "image/png" });
    fireEvent.change(container.querySelector("#fileIn")!, { target: { files: [img] } });
    await waitFor(() => expect(document.querySelector("#aiImportModal")).toBeInTheDocument());
    fireEvent.keyDown(window, { key: "Escape" });

    // Unsupported file displays #importErrorBanner
    const badFile = new File(["x"], "notes.txt", { type: "text/plain" });
    fireEvent.change(container.querySelector("#fileIn")!, { target: { files: [badFile] } });
    await waitFor(() => expect(container.querySelector("#importErrorBanner")).toBeInTheDocument());

    // MIDI name conflict opens intake modal for rename
    const midi = new File(["MThd"], "DemoBeat.mid", { type: "audio/midi" });
    fireEvent.change(container.querySelector("#fileIn")!, { target: { files: [midi] } });
    await waitFor(() => expect(document.querySelector("#importIntakeModal")).toBeInTheDocument());
    expect(document.querySelector("#intakeNameIn")).toHaveAttribute("value", "DemoBeat (2)");
    fireEvent.change(document.querySelector("#intakeNameIn")!, { target: { value: "DemoBeat v2" } });
    fireEvent.click(document.querySelector("#intakeSubmitBtn")!);
    await waitFor(() => expect(importedScores).toEqual(["DemoBeat v2"]));

    // URL fetch route picker allows selecting OMR with blank name
    fireEvent.click(container.querySelector("#brandHome")!);
    await waitFor(() => expect(container.querySelector("#fetchRoute")).toBeInTheDocument());
    fireEvent.change(container.querySelector("#fetchRoute")!, { target: { value: "omr" } });
    fireEvent.change(container.querySelector("#fetchUrl")!, { target: { value: "https://www.bilibili.com/video/BV1xx411c7mD" } });
    fireEvent.click(container.querySelector("#aiImportBtn")!);
    await waitFor(() =>
      expect(fetchPayloads).toEqual([
        { url: "https://www.bilibili.com/video/BV1xx411c7mD", name: "", route: "omr", step: 8 },
      ]),
    );

    // Drop audio onto open score disambiguates Attach Backing vs New ADT
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));
    const mp3 = new File(["mp3"], "backing.mp3", { type: "audio/mpeg" });
    fireEvent.drop(container.querySelector("#drumaio-spa-ready")!, {
      dataTransfer: { types: ["Files"], files: [mp3] },
    });
    await waitFor(() => expect(document.querySelector("#intakeAttachAudioBtn")).toBeInTheDocument());
    fireEvent.click(document.querySelector("#intakeAttachAudioBtn")!);
    await waitFor(() => expect(document.querySelector("#confirmActionOk")).toBeInTheDocument());
    fireEvent.click(document.querySelector("#confirmActionOk")!);
    await waitFor(() => expect(attachAudioCalls).toEqual(["DemoBeat"]));
  });

  it("places BPM before meter with clear button, allows typing 135 without snapping to 20, supports quick-fix warnings, and shows single unsaved pill", async () => {
    localStorage.clear();
    const song = makeSongFixture();
    song.warnings = ["第 [2] 小节存在无法精确表示的音符：Snare@4"];
    song.bars[1].rhythmBroken = true;
    stubFetchWithWarnings(song.warnings, song);

    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));

    // BPM draft typing "1" -> "13" -> "135" never snaps to 20
    const bpmIn = container.querySelector("#bpmIn") as HTMLInputElement;
    fireEvent.focus(bpmIn);
    fireEvent.change(bpmIn, { target: { value: "1" } });
    expect(bpmIn.value).toBe("1");
    fireEvent.change(bpmIn, { target: { value: "135" } });
    fireEvent.blur(bpmIn);
    expect(bpmIn.value).toBe("135");

    // Only one unsaved indicator in status bar (no duplicate in status text)
    expect(container.querySelectorAll(".wb-hud-dirty")).toHaveLength(1);
    expect(container.querySelector('#workbenchStatusBar [role="status"]')?.textContent ?? "").not.toMatch(/Unsaved|未保存/);

    // Bar 2 warning icon sits in right .wb-bar-tools and BPM sits before Meter
    const bar2 = container.querySelector('.wb-bar-card[data-bar="2"]')!;
    const controls = Array.from(bar2.querySelectorAll(".wb-bar-timing-controls > *"));
    expect(controls[0]).toHaveClass("wb-bar-bpm-wrap");
    expect(controls[1]).toHaveClass("wb-meter-picker");
    expect(bar2.querySelector(".wb-bar-tools .wb-bar-warn-btn")).toBeInTheDocument();

    // Quick fix removes warning & rhythmBroken flag
    fireEvent.click(bar2.querySelector(".wb-bar-tools .wb-bar-warn-btn")!);
    const fixBtn = await waitFor(() => {
      const btn = container.querySelector(".wb-notice-fix-btn") as HTMLButtonElement;
      expect(btn).toBeInTheDocument();
      return btn;
    });
    expect(container.querySelector(".wb-jump-group")).toBeInTheDocument();
    fireEvent.click(fixBtn);
    await waitFor(() => expect(bar2.querySelector(".wb-bar-warn-btn")).not.toBeInTheDocument());

    // Clicking beat ruler seeks column without selecting drum row 0
    const beatCell = container.querySelectorAll('.wb-bar-card[data-bar="1"] .drum-grid-beat-cell')[4]!;
    fireEvent.click(beatCell);
    expect(container.querySelector(".grid-cell.selected")).not.toBeInTheDocument();
  });

  it("right-aligns the system-break marker inside .wb-bar-tools alongside warning icons and lets users click to cancel it", () => {
    const song = makeSongFixture();
    const barGrid = song.grid.map((row) => row.slice(0, 16));
    const onToggleSystemBreak = vi.fn();
    const { container } = render(
      <BarCard
        lang="zh"
        songName={song.name}
        barIndex={1}
        barMeta={{ ...song.bars[1], rhythmBroken: true }}
        drums={song.drums}
        barGrid={barGrid}
        cellsPerBar={16}
        timeSignature={[4, 4]}
        globalBpm={song.bpm}
        dynamics={[]}
        showNotation={false}
        showSource={false}
        playingCell={null}
        auditioning={false}
        selectedCell={null}
        marquee={null}
        hasSystemBreak
        onBarBpmChange={vi.fn()}
        onToggleSystemBreak={onToggleSystemBreak}
        onAuditionBar={vi.fn()}
        onCellChange={vi.fn()}
        onTupletSlotChange={vi.fn()}
        onSelectCell={vi.fn()}
        onMarqueeChange={vi.fn()}
        onPreviewDrum={vi.fn()}
        onSeekCell={vi.fn()}
      />,
    );
    const title = container.querySelector(".wb-bar-title")!;
    const tools = container.querySelector(".wb-bar-tools")!;
    expect(title.querySelector(".wb-bar-system-break")).toBeNull();
    const marker = tools.querySelector("button.wb-bar-system-break")!;
    expect(marker).toBeInTheDocument();
    expect(marker).toHaveAttribute("title", "点击取消强制换行（演奏谱恢复自动换行）");
    expect(tools.querySelector(".wb-bar-warn-btn")).toBeInTheDocument();
    fireEvent.click(marker);
    expect(onToggleSystemBreak).toHaveBeenCalledWith(1, false);
  });

  it("shows live job progress inside the LibrarySidebar row without changing row height, and shows pct in status bar only when editing a song", async () => {
    const song = makeSongFixture();
    let openSong = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({
              videos: [
                {
                  name: "DemoBeat",
                  hasAudio: true,
                  processed: true,
                  author: "Drumaio",
                  job: { stage: "ADT 识别中", pct: 42, error: null },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/song")) {
          openSong = true;
          return new Response(
            JSON.stringify({
              name: song.name,
              drums: song.drums,
              bpm: song.bpm,
              ts: song.ts,
              timeSignature: song.meter,
              total: song.total,
              cellsPerBar: song.cellsPerBar,
              hasAudio: song.hasAudio,
              source: "adt",
              tempo: { bpm: song.bpm, ts: song.ts, offsetMs: song.offsetMs },
              barBpm: song.barBpm,
              dynamics: song.dynamics,
              systemBreaks: song.systemBreaks,
              bars: song.bars.map((b, bi) => ({ ...b, grid: song.grid.map((r) => r.slice(bi * 16, (bi + 1) * 16)) })),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/sounds")) {
          return new Response(JSON.stringify({ sounds: {}, kits: [] }), { status: 200 });
        }
        return new Response("{}", { status: 200 });
      }),
    );

    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".wb-song-item")).toBeInTheDocument());
    const row = container.querySelector(".wb-song-item")!;
    expect(row.querySelector(".wb-song-progress")).toHaveTextContent("42%");
    expect(row.querySelector(".wb-song-author")).toHaveTextContent("ADT 识别中");
    expect((row.querySelector(".wb-song-progress-fill") as HTMLElement).style.width).toBe("42%");
    // Home view keeps status bar concise (ImportHub already shows the percentage)
    await waitFor(() => expect(container.querySelector(".wb-hud-status")).toHaveTextContent("DemoBeat: ADT 识别中"));
    expect(container.querySelector(".wb-hud-status")).not.toHaveTextContent("42%");

    // Once editing a song (ImportHub is unmounted), status bar includes the percentage too
    fireEvent.click(row);
    await waitFor(() => expect(openSong).toBe(true));
    await waitFor(() => expect(container.querySelector(".wb-hud-status")).toHaveTextContent("DemoBeat: ADT 识别中 (42%)"));
  });
});
