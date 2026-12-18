import React, { Profiler } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { App } from "../App";
import { DrumGrid } from "../drummer-shared/components/DrumGrid/DrumGrid";
import { VexFlowStave } from "../drummer-shared/components/VexFlowStave/VexFlowStave";
import * as vexflowRenderer from "../drummer-shared/utils/vexflowRenderer";
import { CELL_NORMAL, CELL_OFF, type CellState } from "../drummer-shared/types/pattern";

function stubSixBarSongFetch() {
  const total = 6;
  const drums = ["Hi-Hat Closed", "Snare", "Kick"];
  const bars = Array.from({ length: total }, (_, bi) => ({
    bar: bi + 1,
    imgBar: bi + 1,
    img: false,
    mr: 0,
    ins: false,
    tuplets: [],
    grid: [
      [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
      [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
      [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
    ],
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/videos")) {
        return new Response(
          JSON.stringify({
            videos: [{ name: "SixBarPerf", bars: total, annotated: true, hasAudio: false, hasVideo: false }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.startsWith("/api/song")) {
        return new Response(
          JSON.stringify({
            name: "SixBarPerf",
            total,
            drums,
            cellsPerBar: 16,
            hasAudio: false,
            source: "score",
            tempo: { bpm: 120, ts: 4, offsetMs: 0 },
            barBpm: {},
            dynamics: [],
            systemBreaks: [],
            scoreTitle: "SixBarPerf",
            subtitle: "",
            author: "",
            bars,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.startsWith("/api/lan/receive/start") || url.startsWith("/api/lan/receive/status")) {
        return new Response(
          JSON.stringify({
            listening: true,
            deviceName: "PerfHost",
            port: 54321,
            token: "tok",
            state: "idle",
            offer: null,
            imported: null,
            error: null,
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

describe("Dev server & workbench interaction responsiveness", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("editing one cell in Bar 1 does not re-engrave VexFlow notation for untouched bars", async () => {
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    stubSixBarSongFetch();
    const renderSpy = vi.spyOn(vexflowRenderer, "renderBarNotation");

    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("SixBarPerf"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(6));
    await waitFor(() => expect(renderSpy).toHaveBeenCalledTimes(6));

    renderSpy.mockClear();

    const cell = container.querySelector('[data-bar-idx="0"][data-drum-idx="1"][data-cell-idx="2"]')!;
    fireEvent.pointerDown(cell, { button: 0 });
    fireEvent.pointerUp(cell);
    fireEvent.keyDown(window, { key: "Enter" });

    await waitFor(() => expect(cell).toHaveAttribute("data-state", String(CELL_NORMAL)));
    // Only Bar 1 changed; Bars 2..6 must remain memoized and NOT re-engrave VexFlow SVGs.
    expect(renderSpy).toHaveBeenCalledTimes(1);
  });

  it("plain pointerDown/pointerUp inside DrumGrid does not trigger redundant DrumGrid re-renders", () => {
    const drums = ["Snare", "Kick"];
    const barGrid: CellState[][] = [Array(16).fill(CELL_OFF), Array(16).fill(CELL_OFF)];
    let gridCommits = 0;

    const { container } = render(
      <Profiler id="grid" onRender={() => { gridCommits += 1; }}>
        <DrumGrid
          barIndex={0}
          drums={drums}
          barGrid={barGrid}
          cellsPerBar={16}
          onCellChange={vi.fn()}
          onTupletSlotChange={vi.fn()}
        />
      </Profiler>,
    );

    expect(gridCommits).toBe(1);
    const cell = container.querySelector('[data-drum-idx="0"][data-cell-idx="0"]')!;
    fireEvent.pointerDown(cell, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(cell, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    // Plain press/release without marquee state updates must not re-render all 192 cells twice.
    expect(gridCommits).toBe(1);
  });

  it("defers VexFlowStave engraving when IntersectionObserver reports off-screen, then engraves on intersection or playback cursor", () => {
    const callbacks: Array<IntersectionObserverCallback> = [];
    const observe = vi.fn();
    const disconnect = vi.fn();
    class FakeObserver {
      constructor(cb: IntersectionObserverCallback) {
        callbacks.push(cb);
      }
      observe = observe;
      disconnect = disconnect;
      unobserve = vi.fn();
      takeRecords = () => [];
      root = null;
      rootMargin = "";
      thresholds = [];
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    const renderSpy = vi.spyOn(vexflowRenderer, "renderBarNotation");

    const grid: CellState[][] = [Array(16).fill(CELL_OFF), Array(16).fill(CELL_OFF)];
    grid[0][0] = CELL_NORMAL;

    const { rerender } = render(
      <VexFlowStave barGrid={grid} drums={["Snare", "Kick"]} cellsPerBar={16} cursorCell={null} />,
    );
    expect(observe).toHaveBeenCalledTimes(1);
    expect(renderSpy).not.toHaveBeenCalled();

    // Entering the viewport triggers engraving once
    act(() => {
      callbacks[0]([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
    expect(renderSpy).toHaveBeenCalledTimes(1);

    // A second off-screen stave immediately engraves as soon as playback cursor lands on it
    renderSpy.mockClear();
    const second = render(
      <VexFlowStave barGrid={grid} drums={["Snare", "Kick"]} cellsPerBar={16} cursorCell={null} />,
    );
    expect(renderSpy).not.toHaveBeenCalled();
    second.rerender(
      <VexFlowStave barGrid={grid} drums={["Snare", "Kick"]} cellsPerBar={16} cursorCell={2} />,
    );
    expect(renderSpy).toHaveBeenCalledTimes(1);
    second.unmount();
    rerender(<VexFlowStave barGrid={grid} drums={["Snare", "Kick"]} cellsPerBar={16} cursorCell={null} />);
  });
});
