import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import {
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_GHOST,
  CELL_GHOST_DOUBLE_32,
  CELL_GRACE,
  CELL_NORMAL,
  CELL_OFF,
  CELL_ROLL,
  CELL_SECOND_32,
  type CellState,
  type PatternTuplet,
} from "./types/pattern";
import { themes, lightTheme, draculaTheme, applyTheme, getThemeByName } from "./styles/themes";
import {
  getCellVolumeMultiplier,
  nextDoubleClickCellState,
  nextLongPressCellState,
  rollSpanAt,
  dynamicsFactorAt,
  cycleDynamicsList,
  hasLossyTupletSourceStates,
  migrateRangeGridToTuplet,
} from "./utils/specialNotes";
import {
  buildVoiceTimeline,
  gridToVexflowEvents,
  tupletNotationSpec,
  prepareTupletGrid,
  type TimelineItem,
  type VexflowNoteEvent,
} from "./utils/vexflowNotation";
import {
  renderBarNotation,
  renderScoreLegend,
  renderScoreSystem,
  cursorFractionForBarMetrics,
  type BarNotationMetrics,
} from "./utils/vexflowRenderer";
import { createStarterGrooveSong } from "../workbench/onboarding/steps";
import { VexFlowStave } from "./components/VexFlowStave/VexFlowStave";
import { handMask, pruneBarSticking, toggleBarSticking } from "./domain/sticking";
import { reflowSongMeter } from "./domain/meterReflow";
import { DRUM_COLOR_PALETTE, getDrumColor, getDrumVolumeGain, sanitizeDrumMix } from "./domain/drumMix";
import { collectBarNoteOnsets, snapCursorCell } from "./utils/cursor";
import { GridCell } from "./components/GridCell/GridCell";
import { DrumGrid } from "./components/DrumGrid/DrumGrid";

describe("drummer-shared themes", () => {
  it("provides 15 themes with 5 light themes before Dracula and Light as default", () => {
    expect(themes).toHaveLength(15);
    expect(themes.slice(0, 6).map((t) => t.name)).toEqual([
      "Light",
      "Paper",
      "Sage",
      "Mist",
      "Peach",
      "Dracula",
    ]);
    expect(getThemeByName("Nord").name).toBe("Nord");
    expect(getThemeByName("Paper").name).toBe("Paper");
    expect(getThemeByName("unknown-theme")).toEqual(lightTheme);
  });

  it("applies Light, new light & dark theme CSS variables and colorScheme cleanly", () => {
    applyTheme(lightTheme);
    expect(document.documentElement.style.getPropertyValue("--bg-color")).toBe("#F7F7F7");
    expect(document.documentElement.style.getPropertyValue("--color-primary")).toBe("#0171E3");
    expect(document.documentElement.style.getPropertyValue("--color-secondary")).toBe("#176E3B");
    expect(document.documentElement.style.getPropertyValue("--save-green")).toBe("#1E7E43");
    expect(document.documentElement.style.getPropertyValue("--score-paper")).toBe("#FFFFFF");
    expect(document.documentElement.style.colorScheme).toBe("light");

    for (const name of ["Paper", "Sage", "Mist", "Peach"]) {
      applyTheme(getThemeByName(name));
      expect(document.documentElement.dataset.theme).toBe(name);
      expect(document.documentElement.style.colorScheme).toBe("light");
    }

    applyTheme(draculaTheme);
    expect(document.documentElement.style.getPropertyValue("--bg-color")).toBe("#282a36");
    expect(document.documentElement.style.getPropertyValue("--color-primary")).toBe("#bd93f9");
    expect(document.documentElement.style.getPropertyValue("--color-secondary")).toBe("#50fa7b");
    expect(document.documentElement.style.getPropertyValue("--grid-cell-bg")).toBe("#1a3a2a");
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });
});

describe("drummer-shared specialNotes", () => {
  it("matches drummer long-press and double-click state cycles", () => {
    expect(nextLongPressCellState(CELL_NORMAL)).toBe(CELL_GHOST);
    expect(nextLongPressCellState(CELL_GHOST)).toBe(CELL_GRACE);
    expect(nextLongPressCellState(CELL_GRACE)).toBe(CELL_ACCENT);
    expect(nextLongPressCellState(CELL_ACCENT)).toBe(CELL_ROLL);
    expect(nextLongPressCellState(CELL_ROLL)).toBe(CELL_NORMAL);
    expect(nextLongPressCellState(CELL_DOUBLE_32)).toBe(CELL_GHOST_DOUBLE_32);

    expect(nextDoubleClickCellState(CELL_OFF)).toBe(CELL_DOUBLE_32);
    expect(nextDoubleClickCellState(CELL_DOUBLE_32)).toBe(CELL_FIRST_32);
    expect(nextDoubleClickCellState(CELL_FIRST_32)).toBe(CELL_SECOND_32);
    expect(nextDoubleClickCellState(CELL_SECOND_32)).toBe(CELL_NORMAL);
    expect(nextDoubleClickCellState(CELL_GHOST)).toBe(CELL_GHOST_DOUBLE_32);
  });

  it("computes volume multiplier, roll span, dynamics and lossy tuplet detection", () => {
    expect(getCellVolumeMultiplier(CELL_NORMAL)).toBe(1);
    expect(getCellVolumeMultiplier(CELL_GHOST)).toBe(0.3);
    expect(getCellVolumeMultiplier(CELL_ACCENT)).toBe(1.2);

    const grid: CellState[][] = [
      [CELL_ROLL, 0, 0, 0, CELL_NORMAL, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ];
    expect(rollSpanAt(grid, 0, 0, 4)).toBe(4);
    expect(hasLossyTupletSourceStates(grid, ["Snare"], 0, 0, 4)).toBe(true);
    expect(hasLossyTupletSourceStates(grid, ["Snare"], 0, 4, 4)).toBe(false);

    const dyn1 = cycleDynamicsList([], { start: 0, len: 8 });
    expect(dyn1).toEqual([{ start: 0, len: 8, mode: "cresc" }]);
    expect(dynamicsFactorAt(dyn1, 0, "Snare")).toBeCloseTo(0.1, 2);
    expect(dynamicsFactorAt(dyn1, 7, "Snare")).toBeCloseTo(1.2, 2);

    const migrated = migrateRangeGridToTuplet(
      [[CELL_ACCENT, 0, CELL_NORMAL, 0]],
      ["Snare"],
      0,
      0,
      4,
      3,
    );
    expect(migrated.hits.length).toBeGreaterThan(0);
    expect(migrated.hits[0].drums.Snare).toBe(3);
  });
});

describe("drummer-shared vexflowNotation & renderer", () => {
  it("converts grid hits including China and 5/4 cells into upper/lower events", () => {
    const drums = ["China", "Snare", "Kick"];
    const grid: CellState[][] = [
      Array(20).fill(0),
      Array(20).fill(0),
      Array(20).fill(0),
    ];
    grid[0][0] = CELL_NORMAL;
    grid[1][16] = CELL_ACCENT;
    grid[2][0] = CELL_NORMAL;
    const { upper, lower } = gridToVexflowEvents(grid, drums);
    expect(upper.some((e) => e.subdivision === 0 && e.drums.some((d) => d.drum === "China"))).toBe(true);
    expect(upper.some((e) => e.subdivision === 16 && e.kind === "accent")).toBe(true);
    expect(lower.some((e) => e.subdivision === 0 && e.drums.some((d) => d.drum === "Kick"))).toBe(true);
  });

  it("renders a row-scoped tuplet placed after beat 1 without losing lower voice notes", () => {
    expect(tupletNotationSpec(3, 4)).toEqual({ duration: "8", notesOccupied: 2 });
    expect(tupletNotationSpec(6, 4)).toEqual({ duration: "16", notesOccupied: 4 });
    const drums = ["Snare", "Kick"];
    const barGrid: CellState[][] = [
      [CELL_NORMAL, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [CELL_NORMAL, 0, 0, 0, 0, 0, 0, 0, CELL_NORMAL, 0, 0, 0, 0, 0, 0, 0],
    ];
    const tuplets = [
      {
        start: 8,
        len: 4,
        count: 3,
        rows: ["Snare"],
        hits: [
          { slot: 0, drums: { Snare: 3 as const } },
          { slot: 1, drums: { Snare: 2 as const } },
          { slot: 2, drums: { Snare: 1 as const } },
        ],
      },
    ];
    const cleaned = prepareTupletGrid(barGrid, drums, tuplets);
    expect(cleaned[1][8]).toBe(CELL_NORMAL); // Kick is unscoped and preserved

    const host = document.createElement("div");
    renderBarNotation(host, barGrid, drums, { tuplets, timeSignature: [4, 4], width: 480 });
    expect(host.querySelector("svg")).not.toBeNull();
  });

  it("supports both strict 16th-grid and natural optical spacing modes", () => {
    const drums = ["Snare", "Kick"];
    const barGrid: CellState[][] = [
      [CELL_NORMAL, 0, 0, 0, CELL_NORMAL, CELL_NORMAL, CELL_NORMAL, CELL_NORMAL, 0, 0, 0, 0, 0, 0, 0, 0],
      [CELL_NORMAL, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ];

    const gridHost = document.createElement("div");
    renderBarNotation(gridHost, barGrid, drums, {
      timeSignature: [4, 4],
      width: 368,
      spacingMode: "grid",
    });
    const natHost = document.createElement("div");
    renderBarNotation(natHost, barGrid, drums, {
      timeSignature: [4, 4],
      width: 368,
      showClef: true,
      showTimeSignature: true,
      spacingMode: "natural",
    });

    const gridSvg = gridHost.querySelector("svg");
    const natSvg = natHost.querySelector("svg");
    expect(gridSvg).not.toBeNull();
    expect(natSvg).not.toBeNull();
    expect(gridSvg!.getAttribute("viewBox")).toBe("0 0 368 130");
    expect(natSvg!.getAttribute("viewBox")).toBe("0 0 368 130");
    // Grid mode strips clef/time-sig and left/right barlines for full-bleed staff lines aligned with cells
    expect(gridSvg!.querySelector(".vf-clef")).toBeNull();
    expect(gridSvg!.querySelector(".vf-timeSig, .vf-timesignature")).toBeNull();
    expect(gridSvg!.querySelectorAll(".vf-stavebarline rect")).toHaveLength(0);
    expect(gridSvg!.querySelectorAll(".vf-stavenote").length).toBeGreaterThan(0);
    expect(natSvg!.querySelectorAll(".vf-stavenote").length).toBeGreaterThan(0);
    expect(gridHost.innerHTML).not.toBe(natHost.innerHTML);
  });

  it("keeps the lower-voice kick triplet bracket and its number within the card and score SVGs", () => {
    const drums = ["Hi-Hat Closed", "Kick"];
    const grid = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    grid[0][6] = CELL_NORMAL;
    grid[1][8] = CELL_NORMAL;
    const tuplets = [{ start: 6, len: 2, count: 3, rows: ["Kick"], hits: [{ slot: 2, drums: { Kick: 1 as const } }] }];
    const card = document.createElement("div");
    const score = document.createElement("div");
    renderBarNotation(card, grid, drums, { tuplets, timeSignature: [4, 4], width: 460, height: 130 });
    renderScoreSystem(score, [{ startBar: 0, endBar: 0, grid, meter: [4, 4], tuplets, width: 460,
      showTimeSignature: true, isLastBar: false }], drums, { width: 518, height: 130, spacingMode: "natural" });

    for (const host of [card, score]) {
      const svg = host.querySelector("svg")!;
      const triplet = svg.querySelector(".vf-tuplet")!;
      expect(triplet).toHaveTextContent("\uE883");
      const [, top, , height] = svg.getAttribute("viewBox")!.split(" ").map(Number);
      const bracketY = Math.max(...Array.from(triplet.querySelectorAll("rect"), rect => Number(rect.getAttribute("y"))));
      expect(bracketY).toBeGreaterThan(90);
      expect(top + height).toBeGreaterThan(bracketY + 6);
    }
  });

  it("engraves upper and lower tuplet voices independently and omits redundant even-subdivision labels", () => {
    const drums = ["Hi-Hat Closed", "Snare", "Kick"];
    const grid = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    grid[0][6] = CELL_NORMAL;
    const host = document.createElement("div");
    const mixed: PatternTuplet = { start: 6, len: 2, count: 3, rows: ["Snare", "Kick"],
      hits: [{ slot: 1, drums: { Kick: 1 as const } }, { slot: 2, drums: { Snare: 3 as const } }] };
    renderBarNotation(host, grid, drums, { tuplets: [mixed] });
    const brackets = [...host.querySelectorAll(".vf-tuplet")];
    expect(brackets).toHaveLength(2);
    expect(brackets.every((bracket) => bracket.textContent?.includes("\uE883"))).toBe(true);
    expect(tupletNotationSpec(4, 4)).toEqual({ duration: "16", notesOccupied: 4 });
    renderBarNotation(host, grid, drums, { tuplets: [{ ...mixed, start: 8, len: 4, count: 4 }] });
    expect(host.querySelector(".vf-tuplet")).toBeNull();
    expect(host.querySelectorAll(".vf-notehead text").length).toBeGreaterThanOrEqual(3);
  });

  describe("fixed-sixteenth meter model", () => {
    /** Total duration of a timeline in 32nd units. */
    const spanOf = (items: TimelineItem[]) =>
      items.reduce((sum, item) => sum + item.duration.units32, 0);
    const snareHit: VexflowNoteEvent = {
      subdivision: 0,
      subPosition: 0,
      drums: [{ drum: "Snare", cellState: CELL_NORMAL, kind: "normal" }],
      is32nd: false,
      kind: "normal",
    };

    it("fills a 6/8 bar with twelve cells, not the sixteen of its layout stride", () => {
      // One hit on the first cell; the rest of the bar is rests up to the bar line.
      const items = buildVoiceTimeline([snareHit], 12);
      expect(spanOf(items)).toBe(24); // 12 sixteenths
    });

    it("limits each note to the next onset in its own voice, leaving no overlapping ticks", () => {
      const events = Array.from({ length: 8 }, (_, index) => ({ ...snareHit, subdivision: index * 2 }));
      const items = buildVoiceTimeline(events, 16);
      expect(items.map(({ startUnits32, duration }) => [startUnits32, duration.units32]))
        .toEqual(events.map((event) => [event.subdivision * 2, 4]));
      expect(spanOf(items)).toBe(32);
    });

    it("splits rests where a half-beat tuplet takes over the voice", () => {
      const items = buildVoiceTimeline([snareHit], 16, new Set([6, 7]));
      expect(items.slice(0, 3).map(({ startUnits32, duration }) => [startUnits32, duration.units32]))
        .toEqual([[0, 8], [8, 4], [12, 4]]);
      expect(spanOf(items)).toBe(32);
    });

    it("breaks rests on eighth-note beats in an x/8 meter, like drummer's compound meter", () => {
      // A hit on cell 0 then nothing: in 6/8 the rests group per eighth-note beat (2 cells),
      // so rest boundaries fall on cells 2, 4, 6... not on the quarter-note cells 4, 8, 12.
      const items = buildVoiceTimeline([snareHit], 12, undefined, 8);
      const starts = items.map((item) => item.startUnits32);
      expect(starts.slice(0, 4)).toEqual([0, 4, 8, 12]); // every 2 cells (one eighth-note beat)
    });

    it("renders a 6/8 bar inside a 16-column stride without a phantom tail of rests", () => {
      const drums = ["Snare", "Kick"];
      // The score's stride is 16; this bar only uses its first 12 cells.
      const barGrid: CellState[][] = [Array(16).fill(0), Array(16).fill(0)];
      barGrid[0][0] = CELL_NORMAL;
      barGrid[1][0] = CELL_NORMAL;
      const host = document.createElement("div");
      renderBarNotation(host, barGrid, drums, { timeSignature: [6, 8], width: 480 });
      expect(host.querySelector("svg")).not.toBeNull();
      // Every voice adds up to exactly 6/8 = 12 sixteenths = 24 thirty-seconds.
      const { upper, lower } = gridToVexflowEvents(barGrid, drums);
      expect(spanOf(buildVoiceTimeline(upper, 12))).toBe(24);
      expect(spanOf(buildVoiceTimeline(lower, 12))).toBe(24);
    });
  });

  it("beams all four eighth notes across two beats and keeps the high cymbal stem inside the beam", () => {
    const drums = ["Hi-Hat Closed", "Crash 2", "Snare", "Kick"];
    const grid = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    for (const cell of [0, 2, 6, 8, 10, 12]) grid[0][cell] = CELL_NORMAL;
    for (const cell of [4, 12]) grid[1][cell] = CELL_NORMAL;
    for (const cell of [14, 15]) grid[2][cell] = CELL_NORMAL;
    for (const cell of [0, 8]) grid[3][cell] = CELL_NORMAL;

    for (const spacingMode of ["grid", "natural"] as const) {
      const card = document.createElement("div");
      renderBarNotation(card, grid, drums, { width: 420, spacingMode });
      const system = document.createElement("div");
      renderScoreSystem(system, [{ startBar: 0, endBar: 0, grid, meter: [4, 4], width: 380, showTimeSignature: true, isLastBar: true }],
        drums, { width: 460, height: 130, spacingMode });
      for (const host of [card, system]) {
        const beam = host.querySelector(".vf-beam")!;
        const stemPaths = [...beam.querySelectorAll(".vf-stem path")];
        expect(stemPaths).toHaveLength(4);
        const yValues = beam.querySelector(":scope > path")!.getAttribute("d")!
          .match(/-?[\d.]+/g)!.map(Number).filter((_, index) => index % 2 === 1);
        for (const stem of stemPaths) {
          const tip = Number(stem.getAttribute("d")!.match(/-?[\d.]+/g)!.at(-1));
          expect(tip).toBeGreaterThanOrEqual(Math.min(...yValues));
          expect(tip).toBeLessThanOrEqual(Math.max(...yValues));
        }
      }
    }
  });

  it.each(["grid", "natural"] as const)("keeps open hi-hat rings above their own heads and stems in %s spacing", (spacingMode) => {
    const drums = ["Snare", "Hi-Hat Open", "Kick"];
    const grid = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    grid[0][4] = CELL_NORMAL;
    grid[0][12] = CELL_NORMAL;
    grid[1][4] = CELL_NORMAL;
    grid[1][6] = CELL_NORMAL;
    grid[1][12] = CELL_NORMAL;
    grid[2][14] = CELL_NORMAL;
    const card = document.createElement("div");
    const score = document.createElement("div");
    renderBarNotation(card, grid, drums, { width: 368, spacingMode });
    renderScoreSystem(score, [{ startBar: 0, endBar: 0, grid, meter: [4, 4], width: 430, showTimeSignature: true, isLastBar: true }],
      drums, { width: 500, height: 130, spacingMode });

    for (const host of [card, score]) {
      const heads = [...host.querySelectorAll(".vf-notehead > text")].filter((head) => head.textContent === "\ue0a9");
      const rings = [...host.querySelectorAll(".vf-open-hihat-marker")];
      expect(rings).toHaveLength(3);
      for (const [i, ring] of rings.entries()) {
        const head = heads[i];
        expect(Number(ring.getAttribute("cx"))).toBeCloseTo(Number(head.getAttribute("x")) + 5.8, 1);
        expect(Number(ring.getAttribute("cy"))).toBeLessThan(Number(head.getAttribute("y")) - 27);
      }
    }
  });

  it.each(["grid", "natural"] as const)("draws vector grace notes in ink on the parent drum line without shifting the main chord in %s spacing", (spacingMode) => {
    const drums = ["Hi-Hat Closed", "Snare", "Kick"];
    const grid = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    grid[0][8] = CELL_NORMAL;
    grid[1][8] = CELL_GRACE;
    const plain = grid.map((row) => row.map((cell) => cell === CELL_GRACE ? CELL_NORMAL : cell));
    const host = document.createElement("div");
    const reference = document.createElement("div");
    const opts = { width: 368, spacingMode, inkColor: "#1f1e1b" };
    const metrics = renderBarNotation(host, grid, drums, opts);
    const plainMetrics = renderBarNotation(reference, plain, drums, opts);
    const grace = host.querySelector(".vf-grace-marker");
    const heads = (surface: HTMLElement) => [...surface.querySelectorAll(".vf-notehead > text")];
    expect(grace).not.toBeNull();
    // Never emit U+266A "♪" text (missing from Bravura; triggers colored OS emoji fallback on macOS).
    expect(grace?.textContent ?? "").not.toContain("♪");
    expect(grace?.querySelector(".vf-grace-head")).not.toBeNull();
    expect(grace?.querySelector(".vf-grace-stem")).not.toBeNull();
    expect(grace?.querySelector(".vf-grace-flag")).not.toBeNull();
    expect(grace?.querySelector(".vf-grace-slash")).not.toBeNull();
    // No extra slur arc under grace notes (keep the acciaccatura stem slash only).
    expect(grace?.querySelector(".vf-grace-slur")).toBeNull();
    expect(grace?.querySelector(".vf-grace-head")?.getAttribute("fill")).toBe("#1f1e1b");
    expect(heads(host).map((head) => head.textContent)).toEqual(heads(reference).map((head) => head.textContent));
    expect(metrics.anchors.map(({ cell }) => cell)).toEqual(plainMetrics.anchors.map(({ cell }) => cell));
    const snare = heads(host).find((head) => head.textContent === "\ue0a4")!;
    const gx = Number(grace?.getAttribute("data-x"));
    const gy = Number(grace?.getAttribute("data-y"));
    expect(Number(snare.getAttribute("x")) - gx).toBeGreaterThanOrEqual(6);
    // Grace notehead sits on the exact same vertical staff line/space as its parent Snare notehead.
    expect(gy).toBeCloseTo(Number(snare.getAttribute("y")), 1);
  });

  it("keeps first-column grace notes visible on their exact pitch lines for both voices", () => {
    const grid = [Array<CellState>(16).fill(CELL_OFF), Array<CellState>(16).fill(CELL_OFF)];
    grid[0][0] = CELL_GRACE;
    grid[1][0] = CELL_GRACE;
    const host = document.createElement("div");
    renderBarNotation(host, grid, ["Snare", "Kick"], { width: 368 });
    const graces = [...host.querySelectorAll(".vf-grace-marker")];
    const heads = [...host.querySelectorAll(".vf-notehead > text")].filter((h) => h.textContent === "\ue0a4");
    expect(graces).toHaveLength(2);
    expect(graces.every((grace) => Number(grace.getAttribute("data-x")) >= -7)).toBe(true);
    expect(new Set(graces.map((grace) => grace.getAttribute("data-y"))).size).toBe(2);
    // Snare and Kick first-column flams stay on their own vertical drum lines rather than lifting 10px upward.
    for (let i = 0; i < 2; i++) {
      expect(Number(graces[i].getAttribute("data-y"))).toBeCloseTo(Number(heads[i].getAttribute("y")), 1);
      expect(Number(graces[i].getAttribute("data-x"))).toBeLessThan(Number(heads[i].getAttribute("x")));
    }
  });

  it.each(["grid", "natural"] as const)("renders the onboarding Starter Groove with aligned non-overlapping accents and paired ghost parentheses in %s spacing", (spacingMode) => {
    const song = createStarterGrooveSong("zh");
    for (const barIdx of [0, 1]) {
      const barGrid = song.grid.map((row) => row.slice(barIdx * 16, (barIdx + 1) * 16));
      const host = document.createElement("div");
      renderBarNotation(host, barGrid, song.drums, { width: 368, height: 168, spacingMode, ghostNoteStyle: "paren-gray" });
      const svg = host.querySelector("svg")!;
      // No drifted VexFlow U+E4A0/U+E4A1 articulations or drifted U+28 ghost accidentals left behind.
      const vfTexts = [...svg.querySelectorAll(".vf-notehead > text")];
      expect(vfTexts.some((t) => t.textContent === "\ue4a0" || t.textContent === "\ue4a1")).toBe(false);
      expect(vfTexts.some((t) => t.textContent === "(")).toBe(false);

      const accents = [...svg.querySelectorAll(".vf-accent-marker")];
      expect(accents).toHaveLength(3);
      // Every accent must sit strictly above its beam/stem top and never overlap open hi-hat rings or another accent.
      const beamTops = [...svg.querySelectorAll(".vf-beam > path")]
        .map((p) => {
          const ys = (p.getAttribute("d") || "").match(/-?[\d.]+/g)?.map(Number).filter((_, idx) => idx % 2 === 1) ?? [];
          return ys.length ? Math.min(...ys) : Infinity;
        });
      const openRing = svg.querySelector(".vf-open-hihat-marker");
      const accentCoords = accents.map((a) => ({
        x: Number(a.getAttribute("data-x")),
        y: Number(a.getAttribute("data-y")),
      }));
      // Distinct X columns, well-separated horizontally, all inside viewBox
      const vb = (svg.getAttribute("viewBox") || "0 0 368 168").split(/\s+/).map(Number);
      for (let i = 0; i < accentCoords.length; i++) {
        expect(accentCoords[i].y).toBeGreaterThanOrEqual(vb[1] + 2);
        if (openRing) {
          const rx = Number(openRing.getAttribute("cx"));
          const ry = Number(openRing.getAttribute("cy"));
          const dist = Math.hypot(accentCoords[i].x - rx, accentCoords[i].y - ry);
          expect(dist).toBeGreaterThan(8);
        }
        for (let j = i + 1; j < accentCoords.length; j++) {
          expect(Math.abs(accentCoords[i].x - accentCoords[j].x)).toBeGreaterThan(10);
        }
      }
      // On bar 2 beats 3-4 (16th-note beams at y~44 and y~49), accents must sit clearly above their beams, not inside them.
      if (barIdx === 1) {
        const minBeamY = Math.min(...beamTops);
        expect(accentCoords.every((c) => c.y < minBeamY + 18)).toBe(true);
        // Tom 3 accent on cell 14 (last accent) sits above its own beam (y ~ 49), not at y = 52 inside the beam!
        expect(accentCoords[2].y).toBeLessThan(46);
      }
      // Bar 1 has a ghost Snare at cell 7 -> must have matched ( ) parentheses tightly hugging the Snare head.
      if (barIdx === 0) {
        const ghostGroups = [...svg.querySelectorAll(".vf-ghost-parens")];
        expect(ghostGroups).toHaveLength(1);
        const leftX = Number(ghostGroups[0].getAttribute("data-left-x"));
        const rightX = Number(ghostGroups[0].getAttribute("data-right-x"));
        const ghostY = Number(ghostGroups[0].getAttribute("data-y"));
        const ghostHead = vfTexts.find((t) => Boolean(t.getAttribute("transform")))!;
        const headX = Number(ghostHead.getAttribute("x"));
        expect(leftX).toBeLessThan(headX + 2);
        expect(rightX).toBeGreaterThan(headX + 6);
        expect(ghostY).toBeCloseTo(Number(ghostHead.getAttribute("y")), 1);
      }
    }
  });

  it("stacks open hi-hat, above-staff techniques, accents, tuplets, and hairpins without collisions across all note combinations", () => {
    const drums = ["China", "Crash 1", "Hi-Hat Open", "Hi-Hat Closed", "Ride", "Tom 1", "Snare", "Tom 3", "Kick"];
    const grid = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    // Beat 1: upper triplet (Snare accent + Open Hi-Hat, Snare ghost, Snare accent)
    // Beat 2: 16th note roll + techniques + accents
    grid[drums.indexOf("Snare")][4] = CELL_ROLL;
    grid[drums.indexOf("Hi-Hat Closed")][5] = CELL_ACCENT;
    grid[drums.indexOf("Ride")][6] = CELL_ACCENT;
    grid[drums.indexOf("Crash 1")][7] = CELL_ACCENT;
    grid[drums.indexOf("Snare")][7] = CELL_NORMAL;
    // Beat 3: accented 32nd pair + ghost 32nd pair + mixed chord (Hi-Hat Open Accent + Snare Ghost)
    grid[drums.indexOf("Snare")][8] = CELL_ACCENT_DOUBLE_32;
    grid[drums.indexOf("Snare")][9] = CELL_GHOST_DOUBLE_32;
    grid[drums.indexOf("Hi-Hat Open")][10] = CELL_ACCENT;
    grid[drums.indexOf("Snare")][10] = CELL_GHOST;
    // Beat 4: lower Kick triplet with accents + upper Snare flam
    grid[drums.indexOf("Snare")][12] = CELL_GRACE;

    const tuplets: PatternTuplet[] = [
      {
        start: 0, len: 4, count: 3, rows: ["Snare", "Hi-Hat Open"],
        hits: [
          { slot: 0, drums: { Snare: 3, "Hi-Hat Open": 1 } },
          { slot: 1, drums: { Snare: 2 } },
          { slot: 2, drums: { Snare: 3 } },
        ],
      },
      {
        start: 12, len: 4, count: 3, rows: ["Kick"],
        hits: [
          { slot: 0, drums: { Kick: 3 } },
          { slot: 1, drums: { Kick: 1 } },
          { slot: 2, drums: { Kick: 3 } },
        ],
      },
    ];
    const cellTechniques = {
      "Hi-Hat Closed:5": "hihat-half" as const,
      "Ride:6": "ride-bell" as const,
      "Crash 1:7": "cymbal-choke" as const,
      "Snare:7": "snare-rimshot" as const,
    };
    const dynamics = [{ start: 0, len: 16, mode: "cresc" as const }];

    const host = document.createElement("div");
    renderBarNotation(host, grid, drums, {
      width: 420,
      height: 168,
      tuplets,
      cellTechniques,
      dynamics,
      spacingMode: "grid",
      ghostNoteStyle: "paren-gray",
    });
    const svg = host.querySelector("svg")!;
    const vb = (svg.getAttribute("viewBox") || "0 0 420 168").split(/\s+/).map(Number);

    // 1. Open Hi-Hat + Accent on same column: Accent strictly ABOVE the open hi-hat ring.
    const rings = [...svg.querySelectorAll(".vf-open-hihat-marker")];
    const accents = [...svg.querySelectorAll(".vf-accent-marker")];
    expect(rings).toHaveLength(2);
    for (const ring of rings) {
      const rx = Number(ring.getAttribute("cx"));
      const ry = Number(ring.getAttribute("cy"));
      const pairedAccent = accents.find((a) => Math.abs(Number(a.getAttribute("data-x")) - rx) < 4);
      expect(pairedAccent).toBeTruthy();
      expect(Number(pairedAccent!.getAttribute("data-y"))).toBeLessThan(ry - 5);
    }

    // 2. Above-staff techniques (hihat-half, cymbal-choke) sit ABOVE their stem top, below their paired accent.
    for (const tech of ["hihat-half", "cymbal-choke"] as const) {
      const el = svg.querySelector(`.vf-technique-${tech}`)!;
      expect(el).not.toBeNull();
      const tx = Number(el.getAttribute("data-x"));
      const ty = Number(el.getAttribute("data-y"));
      // Must be above the top staff line (69.5) and stem/beam (~24-45), not down on the notehead (54-69).
      expect(ty).toBeLessThan(40);
      const pairedAccent = accents.find((a) => Math.abs(Number(a.getAttribute("data-x")) - tx) < 4);
      expect(pairedAccent).toBeTruthy();
      expect(Number(pairedAccent!.getAttribute("data-y"))).toBeLessThan(ty - 4);
    }
    // cymbal-choke matches Drummer's filled vertical apostrophe/comma (not a '+' cross).
    const choke = svg.querySelector(".vf-technique-cymbal-choke")!;
    expect(choke.getAttribute("fill")).toBe("#1f1e1b");
    expect(choke.getAttribute("stroke")).toBe("none");

    // ride-bell replaces the Ride 'x' notehead directly on the Ride line with a filled parallelogram (Drummer parity)
    // while keeping its paired accent centered above the stem.
    const rideBell = svg.querySelector(".vf-technique-ride-bell")!;
    expect(rideBell).not.toBeNull();
    expect(rideBell.tagName.toLowerCase()).toBe("polygon");
    expect(rideBell.getAttribute("fill")).toBe("#1f1e1b");
    const rideBellX = Number(rideBell.getAttribute("data-x"));
    const rideBellY = Number(rideBell.getAttribute("data-y"));
    expect(rideBellY).toBeGreaterThan(45);
    expect(rideBell.closest(".vf-notehead")?.querySelector("text")).toBeNull();
    const rideBellAccent = accents.find((a) => Math.abs(Number(a.getAttribute("data-x")) - rideBellX) < 4);
    expect(rideBellAccent).toBeTruthy();
    expect(Number(rideBellAccent!.getAttribute("data-y"))).toBeLessThan(40);

    // snare-rimshot stays centered on the Snare notehead (y ~ 84).
    const rimshot = svg.querySelector(".vf-technique-snare-rimshot")!;
    expect(Number(rimshot.getAttribute("data-y"))).toBeGreaterThan(75);

    // 3. Upper tuplet number stays clear above its accented notes; lower tuplet stays clear below lower Kick accents.
    const lowerAccents = accents.filter((a) => a.getAttribute("data-voice") === "lower");
    expect(lowerAccents).toHaveLength(2);
    const maxLowerAccentY = Math.max(...lowerAccents.map((a) => Number(a.getAttribute("data-y"))));
    const lowerTupletText = [...svg.querySelectorAll(".vf-tuplet text")].find((t) => Number(t.getAttribute("y")) > 120)!;
    expect(Number(lowerTupletText.getAttribute("y"))).toBeGreaterThan(maxLowerAccentY + 8);

    // 4. Dynamics hairpin sits cleanly BELOW the lower Kick accents AND lower tuplet label (never cutting through Kick beam!).
    const hairpin = svg.querySelector(".vf-dynamics-cresc")!;
    const hairpinYs = (hairpin.getAttribute("d") || "").match(/-?[\d.]+/g)!.map(Number).filter((_, idx) => idx % 2 === 1);
    expect(Math.min(...hairpinYs)).toBeGreaterThan(Number(lowerTupletText.getAttribute("y")));
    // ViewBox expanded so nothing clips at top or bottom.
    expect(Math.max(...hairpinYs)).toBeLessThanOrEqual(vb[1] + vb[3]);
    expect(Math.min(...accents.map((a) => Number(a.getAttribute("data-y"))))).toBeGreaterThanOrEqual(vb[1] + 2);

    // 5. Ghost 32nd pair + mixed chord ghost + tuplet ghost all receive paired ghost parentheses.
    expect(svg.querySelectorAll(".vf-ghost-parens").length).toBeGreaterThanOrEqual(4);
  });

  it("renders accents, paired ghost parens, vector flams, and open hi-hat consistently in renderScoreLegend", () => {
    const host = document.createElement("div");
    renderScoreLegend(
      host,
      [
        { drum: "Snare", variant: "accent", label: "Accent" },
        { drum: "Snare", variant: "ghost", label: "Ghost" },
        { drum: "Snare", variant: "grace", label: "Flam" },
        { drum: "Hi-Hat Open", variant: "normal", label: "Open HH" },
      ],
      420,
      72,
      "paren-gray",
    );
    expect(host.querySelectorAll(".vf-accent-marker")).toHaveLength(1);
    expect(host.querySelectorAll(".vf-ghost-parens")).toHaveLength(1);
    expect(host.querySelectorAll(".vf-grace-marker")).toHaveLength(1);
    expect(host.querySelector(".vf-grace-marker")?.textContent ?? "").not.toContain("♪");
    expect(host.querySelectorAll(".vf-open-hihat-marker")).toHaveLength(1);
  });

  it("renders ghost noteheads and parentheses in gray for both solo ghost notes and mixed chords while keeping normal hits dark", () => {
    const drums = ["Hi-Hat Closed", "Snare", "Kick"];
    const grid = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    // Beat 1 (cell 0): mixed chord — normal Hi-Hat Closed + ghost Snare
    grid[0][0] = CELL_NORMAL;
    grid[1][0] = CELL_GHOST;
    // Beat 2 (cell 4): solo ghost Snare
    grid[1][4] = CELL_GHOST;

    const host = document.createElement("div");
    renderBarNotation(host, grid, drums, { width: 380, height: 140, spacingMode: "grid", inkColor: "#1f1e1b", ghostNoteStyle: "paren-gray" });
    const svg = host.querySelector("svg")!;

    // Both ghost notes (mixed chord + solo) get gray parentheses (never pure black ink)
    const parens = [...svg.querySelectorAll(".vf-ghost-parens")];
    expect(parens).toHaveLength(2);
    for (const group of parens) {
      for (const arc of group.querySelectorAll("path")) {
        expect(arc.getAttribute("stroke")).toBe("#7d808a");
      }
    }

    // Both ghost notehead glyphs are explicitly colored gray (#7d808a), while normal Hi-Hat stays dark
    const noteheadCodes = new Set([57506, 57507, 57508, 57513]);
    const heads = [...svg.querySelectorAll(".vf-notehead > text")].filter((h) =>
      noteheadCodes.has((h.textContent ?? "").charCodeAt(0)),
    );
    const ghostHeads = heads.filter((h) => Boolean(h.getAttribute("transform")));
    const normalHeads = heads.filter((h) => !h.getAttribute("transform"));
    expect(ghostHeads.length).toBe(2);
    expect(normalHeads.length).toBe(1);
    for (const gh of ghostHeads) {
      expect(gh.getAttribute("fill")).toBe("#7d808a");
    }
    const normalFill =
      normalHeads[0].getAttribute("fill") ||
      normalHeads[0].closest("[fill]")?.getAttribute("fill");
    expect(normalFill).toBe("#1f1e1b");

    // Legend ghost entry also uses gray notehead and gray parentheses
    const legendHost = document.createElement("div");
    renderScoreLegend(legendHost, [{ drum: "Snare", variant: "ghost", label: "Ghost" }], 160, 72, "paren-gray");
    const legendParen = legendHost.querySelector(".vf-ghost-parens path")!;
    expect(legendParen.getAttribute("stroke")).toBe("#7d808a");
    const legendHead = legendHost.querySelector(".vf-notehead > text")!;
    expect(legendHead.getAttribute("fill")).toBe("#7d808a");
  });

  it("places per-bar custom BPM labels cleanly above high cymbals, stems, beams, accents, and tuplets inside the viewBox", () => {
    const drums = ["Crash 1", "Hi-Hat Open", "Hi-Hat Closed", "Snare", "Kick"];
    const bar1 = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    bar1[0][0] = CELL_ACCENT; // Crash 1 accent on beat 1
    bar1[1][1] = CELL_NORMAL; // Open Hi-Hat on cell 1
    bar1[2][2] = CELL_NORMAL;
    bar1[2][3] = CELL_NORMAL;
    bar1[3][4] = CELL_NORMAL;
    bar1[4][0] = CELL_NORMAL;

    const bar2 = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    bar2[0][4] = CELL_NORMAL;
    bar2[2][6] = CELL_NORMAL;
    const bar2Tuplets: PatternTuplet[] = [
      {
        start: 0,
        len: 4,
        count: 3,
        rows: ["Crash 1", "Snare"],
        hits: [
          { slot: 0, drums: { "Crash 1": 3, Snare: 1 } },
          { slot: 1, drums: { Snare: 1 } },
          { slot: 2, drums: { "Crash 1": 1 } },
        ],
      },
    ];

    const host = document.createElement("div");
    renderScoreSystem(
      host,
      [
        {
          startBar: 0,
          endBar: 0,
          grid: bar1,
          meter: [4, 4],
          bpmChange: 128,
          width: 360,
          showTimeSignature: true,
          isLastBar: false,
        },
        {
          startBar: 1,
          endBar: 1,
          grid: bar2,
          meter: [4, 4],
          tuplets: bar2Tuplets,
          bpmChange: 146,
          width: 360,
          showTimeSignature: false,
          isLastBar: true,
        },
      ],
      drums,
      { width: 778, height: 150, spacingMode: "grid" },
    );

    const svg = host.querySelector("svg")!;
    const vb = (svg.getAttribute("viewBox") || "0 0 778 150").split(/\s+/).map(Number);
    const measures = [...svg.querySelectorAll(".vf-score-measure")];
    expect(measures).toHaveLength(2);

    for (const [idx, expectedText] of ["♩ = 128", "♩ = 146"].entries()) {
      const group = measures[idx];
      const bpmEl = group.querySelector(".vf-bpm-change")!;
      expect(bpmEl).not.toBeNull();
      expect(bpmEl.textContent).toBe(expectedText);
      const bpmY = Number(bpmEl.getAttribute("y"));

      // Must sit inside expanded viewBox without clipping ascenders
      expect(bpmY - 10).toBeGreaterThanOrEqual(vb[1]);

      // Must sit strictly above EVERY notehead, stem top, accent, open hi-hat ring, and upper tuplet in this measure
      const headYs = [...group.querySelectorAll(".vf-notehead > text")].map((el) => Number(el.getAttribute("y")) - 5);
      const stemTops = [...group.querySelectorAll(".vf-stem path")]
        .map((p) => {
          const m = /^M[\d.+-]+ ([\d.+-]+)L[\d.+-]+ ([\d.+-]+)$/.exec(p.getAttribute("d") || "");
          return m ? Math.min(Number(m[1]), Number(m[2])) : Infinity;
        })
        .filter(Number.isFinite);
      const accentYs = [...group.querySelectorAll(".vf-accent-marker")].map((el) => Number(el.getAttribute("data-y")) - 3);
      const ringYs = [...group.querySelectorAll(".vf-open-hihat-marker")].map((el) => Number(el.getAttribute("cy")) - 3);
      const tupletYs = [...group.querySelectorAll(".vf-tuplet text")]
        .map((el) => Number(el.getAttribute("y")) - 9)
        .filter((y) => y < 70);

      const highestNotationY = Math.min(...headYs, ...stemTops, ...accentYs, ...ringYs, ...tupletYs);
      expect(bpmY).toBeLessThanOrEqual(highestNotationY - 6);
    }
  });

  it("keeps score systems un-squashed with uniform unobstructed BPM markers", () => {
    const drums = ["China", "Crash 1", "Hi-Hat Open", "Snare", "Kick"];
    const bar0 = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    bar0[0][0] = CELL_NORMAL;
    bar0[1][0] = CELL_NORMAL;
    bar0[2][4] = CELL_NORMAL;
    bar0[4][0] = CELL_NORMAL;
    const bar1 = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
    bar1[2][0] = CELL_NORMAL;
    bar1[3][4] = CELL_NORMAL;
    const bar2 = drums.map(() => Array<CellState>(16).fill(CELL_OFF));

    const host = document.createElement("div");
    renderScoreSystem(
      host,
      [
        {
          startBar: 0,
          endBar: 0,
          grid: bar0,
          meter: [4, 4],
          tuplets: [{ start: 8, len: 4, count: 3, rows: ["Kick"], hits: [{ slot: 0, drums: { Kick: 1 } }, { slot: 2, drums: { Kick: 1 } }] }],
          dynamics: [{ start: 0, len: 16, mode: "cresc" }],
          width: 376,
          bpmChange: 120,
          showTimeSignature: true,
          isLastBar: false,
        },
        {
          startBar: 1,
          endBar: 1,
          grid: bar1,
          meter: [4, 4],
          tuplets: [{
            start: 8,
            len: 4,
            count: 3,
            rows: ["Hi-Hat Open", "Snare"],
            hits: [
              { slot: 0, drums: { "Hi-Hat Open": 1 } },
              { slot: 1, drums: { Snare: 1 } },
              { slot: 2, drums: { "Hi-Hat Open": 1 } },
            ],
          }],
          width: 376,
          bpmChange: 145,
          showTimeSignature: false,
          isLastBar: false,
        },
        {
          startBar: 2,
          endBar: 2,
          grid: bar2,
          meter: [4, 4],
          width: 376,
          bpmChange: 96,
          showTimeSignature: false,
          isLastBar: true,
        },
      ],
      drums,
      { width: 1188, height: 160, spacingMode: "natural" },
    );

    const svg = host.querySelector("svg")!;
    expect(svg.getAttribute("preserveAspectRatio")).toBe("xMinYMid meet");
    const [, vy, vw, vh] = svg.getAttribute("viewBox")!.trim().split(/\s+/).map(Number);
    expect(Number(svg.getAttribute("height"))).toBe(vh);
    if (svg.style.aspectRatio) {
      expect(svg.style.aspectRatio.replace(/\s+/g, "")).toBe(`${vw}/${vh}`);
    }

    const bpmLabels = [...svg.querySelectorAll(".vf-bpm-change")];
    expect(bpmLabels.map((el) => el.textContent)).toEqual(["♩ = 120", "♩ = 145", "♩ = 96"]);
    const bpmYs = bpmLabels.map((el) => Number(el.getAttribute("y")));
    const bpmY = bpmYs[0];
    expect(new Set(bpmYs).size).toBe(1);
    expect(bpmY).toBeGreaterThanOrEqual(vy + 9);

    const openHats = [...svg.querySelectorAll(".vf-open-hihat-marker")];
    expect(openHats.length).toBeGreaterThan(0);
    for (const circle of openHats) {
      const top = Number(circle.getAttribute("cy")) - Number(circle.getAttribute("r"));
      expect(bpmY).toBeLessThan(top);
    }

    const stems = [...svg.querySelectorAll(".vf-stem path")];
    expect(stems.length).toBeGreaterThan(0);
    for (const stem of stems) {
      const m = stem.getAttribute("d")?.match(/^M([\d.+-]+) ([\d.+-]+)L([\d.+-]+) ([\d.+-]+)$/);
      if (!m) continue;
      const top = Math.min(Number(m[2]), Number(m[4]));
      expect(bpmY).toBeLessThan(top);
    }
  });
});

describe("drummer-shared GridCell & DrumGrid", () => {
  it("keeps single-click and double-click mutually exclusive without clobbering ghost state", () => {
    vi.useFakeTimers();
    try {
      const onToggle = vi.fn();
      const onCycleAttr = vi.fn();
      const onCycle32 = vi.fn();
      const { container } = render(
        <GridCell
          cellState={CELL_GHOST}
          rowToneAlt
          subdivisionIndex={4}
          onToggle={onToggle}
          onCycleAttr={onCycleAttr}
          onCycle32={onCycle32}
        />,
      );
      const btn = container.querySelector("button")!;
      // Rapid double click triggers onCycle32 ONLY (never fires onToggle first!)
      fireEvent.click(btn);
      fireEvent.click(btn);
      vi.advanceTimersByTime(250);
      expect(onCycle32).toHaveBeenCalledTimes(1);
      expect(onToggle).not.toHaveBeenCalled();

      // Single click fires after double-click window
      fireEvent.click(btn);
      vi.advanceTimersByTime(200);
      expect(onToggle).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders tuplet slots and dynamics overlays inside DrumGrid", () => {
    vi.useFakeTimers();
    try {
      const onCellChange = vi.fn();
      const drums = ["Snare", "Kick"];
      const barGrid: CellState[][] = [Array(16).fill(0), Array(16).fill(0)];
      barGrid[1][0] = CELL_NORMAL;
      const { container } = render(
        <DrumGrid
          barIndex={0}
          drums={drums}
          barGrid={barGrid}
          cellsPerBar={16}
          tuplets={[{ start: 4, len: 4, count: 3, hits: [{ slot: 0, drums: { Snare: 1 } }] }]}
          dynamics={[{ start: 0, len: 8, mode: "cresc" }]}
          onCellChange={onCellChange}
          onTupletSlotChange={() => {}}
        />,
      );
      expect(container.querySelectorAll(".tuplet-slot").length).toBe(6);
      expect(container.querySelectorAll(".dynamics-overlay").length).toBe(2);
      const kickCell = container.querySelector('[data-drum-idx="1"][data-cell-idx="0"]')!;
      fireEvent.click(kickCell);
      vi.advanceTimersByTime(200);
      expect(onCellChange).toHaveBeenCalledWith(1, 0, CELL_OFF);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("fixed-sixteenth meter model", () => {
    const drums = ["Snare", "Kick"];
    const beatLabels = (container: HTMLElement) =>
      Array.from(container.querySelectorAll(".drum-grid-beat-cell")).map((el) => el.textContent);

    it("numbers beats by the bar's own note value: 6/8 is six eighth-note beats", () => {
      // Laid out with a 16-column stride, but only twelve cells belong to this 6/8 bar.
      const barGrid: CellState[][] = [Array(16).fill(0), Array(16).fill(0)];
      const { container } = render(
        <DrumGrid
          barIndex={0}
          drums={drums}
          barGrid={barGrid}
          cellsPerBar={16}
          meter={[6, 8]}
          onCellChange={() => {}}
          onTupletSlotChange={() => {}}
        />,
      );
      const labels = beatLabels(container);
      // Six numbered beats, each two cells wide; cells 12–15 are padding and carry no number.
      expect(labels.filter((l) => /^\d+$/.test(l ?? ""))).toEqual(["1", "2", "3", "4", "5", "6"]);
      expect(labels.slice(12)).toEqual(["", "", "", ""]);
      expect(labels[1]).toBe("·");
    });

    it("keeps 4/4 on four quarter-note beats when no meter is given", () => {
      const { container } = render(
        <DrumGrid
          barIndex={0}
          drums={drums}
          barGrid={[Array(16).fill(0), Array(16).fill(0)]}
          cellsPerBar={16}
          onCellChange={() => {}}
          onTupletSlotChange={() => {}}
        />,
      );
      expect(beatLabels(container).filter((l) => /^\d+$/.test(l ?? ""))).toEqual(["1", "2", "3", "4"]);
    });

    it("never renders a padded column as an editable cell", () => {
      const barGrid: CellState[][] = [Array(16).fill(0), Array(16).fill(0)];
      const { container } = render(
        <DrumGrid
          barIndex={0}
          drums={drums}
          barGrid={barGrid}
          cellsPerBar={16}
          meter={[6, 8]}
          onCellChange={() => {}}
          onTupletSlotChange={() => {}}
        />,
      );
      const cells = Array.from(container.querySelectorAll(".drum-grid-row > .grid-cell"));
      expect(cells).toHaveLength(24); // 2 drums × 12 real cells
      for (const cell of cells) {
        expect(Number(cell.getAttribute("data-cell-idx"))).toBeLessThan(12);
      }
      // The layout keeps its stride: the beat ruler pads one cell at a time, each drum row with
      // one spacer as wide as the whole padding.
      const padding = container.querySelectorAll(".drum-grid-cell-padding");
      expect(padding).toHaveLength(6); // 4 ruler cells + 2 row spacers
      expect(Array.from(padding).every((el) => el.getAttribute("aria-hidden") === "true")).toBe(true);
      for (const el of padding) expect(el).not.toHaveAttribute("data-cell-idx");
    });

    it("does not alternate beat shading in the middle of an eighth-note beat", () => {
      const { container } = render(
        <DrumGrid
          barIndex={0}
          drums={drums}
          barGrid={[Array(16).fill(0), Array(16).fill(0)]}
          cellsPerBar={16}
          meter={[4, 8]}
          onCellChange={() => {}}
          onTupletSlotChange={() => {}}
        />,
      );
      const row = container.querySelector(".drum-grid-row")!;
      const starts = Array.from(row.querySelectorAll(".grid-cell.beat-start")).map((el) =>
        el.getAttribute("data-cell-idx"),
      );
      expect(starts).toEqual(["2", "4", "6"]);
      const alt = Array.from(row.querySelectorAll(".grid-cell.alt-beat")).map((el) =>
        el.getAttribute("data-cell-idx"),
      );
      expect(alt).toEqual(["2", "3", "6", "7"]);
    });
  });

  it("renders drawn drum SVG icons with full hover names and inline marquee action bar", () => {
    const onApplyTuplet = vi.fn();
    const onApplyDynamics = vi.fn();
    const allDrums = ["China", "Snare", "Kick"];
    const grid = [Array(16).fill(0), Array(16).fill(0), Array(16).fill(0)] as CellState[][];
    const { container } = render(
      <DrumGrid
        barIndex={0}
        drums={allDrums}
        barGrid={grid}
        cellsPerBar={16}
        playingCell={4}
        marquee={{ barIndex: 0, startCell: 4, endCell: 7, startDrum: 1, endDrum: 1 }}
        onCellChange={() => {}}
        onTupletSlotChange={() => {}}
        onApplyTuplet={onApplyTuplet}
        onApplyDynamics={onApplyDynamics}
      />,
    );

    const playhead = container.querySelector(".drum-grid-rows .drum-grid-playhead");
    expect(playhead).toBeInTheDocument();
    expect(playhead).toHaveStyle({ transform: "translateX(400%)" });

    const labels = Array.from(container.querySelectorAll<HTMLElement>(".drum-grid-label"));
    expect(labels).toHaveLength(3);
    expect(labels[0]).toHaveAttribute("title", "China");
    expect(labels[0].querySelector(".drum-grid-icon svg")).toBeInTheDocument();
    expect(labels[0].querySelectorAll(".drum-grid-icon svg ellipse").length).toBeGreaterThanOrEqual(1);
    expect(labels[0].textContent?.trim()).toBe("");

    const bar = container.querySelector("#marqueeActionBar")!;
    expect(bar).toBeInTheDocument();
    expect(bar.querySelectorAll("button")).toHaveLength(6);
    expect(bar.querySelectorAll(".wb-marquee-sep")).toHaveLength(1);
    fireEvent.click(bar.querySelector('[data-action="tuplet3"]')!);
    expect(onApplyTuplet).toHaveBeenCalledWith(3);
    fireEvent.click(bar.querySelector('[data-action="cresc"]')!);
    expect(onApplyDynamics).toHaveBeenCalledWith("cresc");

    const fullSpan = render(
      <DrumGrid
        barIndex={0}
        drums={allDrums}
        barGrid={grid}
        cellsPerBar={16}
        marquee={{ barIndex: 0, startCell: 0, endCell: 3, startDrum: 0, endDrum: 2 }}
        onCellChange={() => {}}
        onTupletSlotChange={() => {}}
        onApplyTuplet={onApplyTuplet}
        onApplyDynamics={onApplyDynamics}
      />,
    );
    const fullBar = fullSpan.container.querySelector("#marqueeActionBar") as HTMLElement;
    expect(fullBar.style.top).toBe("4px");
    fullSpan.unmount();
  });

  it("renders VexFlowStave playhead cursor in grid & natural spacing and joins stems to heads", () => {
    const grid: CellState[][] = [Array(16).fill(0), Array(16).fill(0), Array(16).fill(0)];
    grid[0][0] = CELL_NORMAL; // Hi-Hat Closed at beat 1 (X head)
    grid[1][4] = CELL_NORMAL; // Snare at beat 2
    grid[2][0] = CELL_NORMAL; // Kick at beat 1

    const host = document.createElement("div");
    const metrics: BarNotationMetrics = renderBarNotation(
      host,
      grid,
      ["Hi-Hat Closed", "Snare", "Kick"],
      { width: 420, height: 130, spacingMode: "natural", showClef: true, showTimeSignature: true },
    );
    expect(metrics.width).toBe(420);
    expect(metrics.anchors.length).toBeGreaterThanOrEqual(2);
    expect(cursorFractionForBarMetrics({ ...metrics, spacingMode: "grid" }, 4, 16)).toBeCloseTo(4.5 / 16, 4);
    const natFrac = cursorFractionForBarMetrics(metrics, 4, 16);
    expect(natFrac).toBeGreaterThan(0);
    expect(natFrac).toBeLessThan(1);

    const { container, rerender } = render(
      <VexFlowStave
        barGrid={grid}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        cellsPerBar={16}
        cursorCell={4}
        spacingMode="grid"
      />,
    );
    const staveCursor = container.querySelector(".vexflow-stave-playhead") as HTMLElement;
    expect(staveCursor).toBeInTheDocument();
    expect(staveCursor.style.left).toMatch(/%$/);
    expect(staveCursor.style.width).toBe("6.25%");
    expect(cursorFractionForBarMetrics({ ...metrics, spacingMode: "grid" }, 4.5, 16)).toBeCloseTo(5 / 16, 4);

    // Beat step mode snaps both DrumGrid and VexFlowStave cursors to the beat boundary
    const beatStave = render(
      <VexFlowStave
        barGrid={grid}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        cellsPerBar={16}
        cursorCell={6}
        cursorStep="beat"
        spacingMode="grid"
      />,
    );
    expect((beatStave.container.querySelector(".vexflow-stave-playhead") as HTMLElement).style.left).toBe("25%");

    // In non-natural (grid) spacing, fractional cursorCell snaps to the integer cell so stave & DrumGrid stay locked
    const gridFracStave = render(
      <VexFlowStave
        barGrid={grid}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        cellsPerBar={16}
        cursorCell={4.75}
        cursorStep="sixteenth"
        spacingMode="grid"
      />,
    );
    expect((gridFracStave.container.querySelector(".vexflow-stave-playhead") as HTMLElement).style.left).toBe("25%");

    // In natural spacing too, sixteenth cursorStep snaps fractional cursorCell to the integer 16th-note position
    const naturalExact = render(
      <VexFlowStave
        barGrid={grid}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        cellsPerBar={16}
        cursorCell={4}
        cursorStep="sixteenth"
        spacingMode="natural"
      />,
    );
    const naturalFrac = render(
      <VexFlowStave
        barGrid={grid}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        cellsPerBar={16}
        cursorCell={4.75}
        cursorStep="sixteenth"
        spacingMode="natural"
      />,
    );
    expect((naturalFrac.container.querySelector(".vexflow-stave-playhead") as HTMLElement).style.left).toBe(
      (naturalExact.container.querySelector(".vexflow-stave-playhead") as HTMLElement).style.left,
    );

    const beatGrid = render(
      <DrumGrid
        barIndex={0}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        barGrid={grid}
        cellsPerBar={16}
        meter={[6, 8]}
        playingCell={5}
        cursorStep="beat"
        onCellChange={() => {}}
        onTupletSlotChange={() => {}}
      />,
    );
    expect(beatGrid.container.querySelector(".drum-grid-playhead")).toHaveStyle({ transform: "translateX(400%)" });

    // Unified live cursor updaters drive both VexFlowStave and DrumGrid via GPU transform in lockstep
    let staveUpdate: ((cell: number | null) => void) | null = null;
    let gridUpdate: ((cell: number | null) => void) | null = null;
    const liveStave = render(
      <VexFlowStave
        barGrid={grid}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        cellsPerBar={16}
        cursorCell={0}
        cursorStep="sixteenth"
        spacingMode="grid"
        registerCursorUpdater={(fn) => { staveUpdate = fn; }}
      />,
    );
    const liveGrid = render(
      <DrumGrid
        barIndex={0}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        barGrid={grid}
        cellsPerBar={16}
        playingCell={0}
        cursorStep="sixteenth"
        registerCursorUpdater={(fn) => { gridUpdate = fn; }}
        onCellChange={() => {}}
        onTupletSlotChange={() => {}}
      />,
    );
    expect(staveUpdate).toBeTypeOf("function");
    expect(gridUpdate).toBeTypeOf("function");
    staveUpdate!(4.75);
    gridUpdate!(4.75);
    expect((liveStave.container.querySelector(".vexflow-stave-playhead") as HTMLElement).style.transform).toBe("translateX(400.000%)");
    expect((liveGrid.container.querySelector(".drum-grid-playhead") as HTMLElement).style.transform).toBe("translateX(400%)");
    expect(liveGrid.container.querySelector(".drum-grid-beat-cell.playing")).toBeNull();

    // Stopping live cursor mode clears imperative transform on VexFlowStave so the resting cursor is exact
    liveStave.rerender(
      <VexFlowStave
        barGrid={grid}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        cellsPerBar={16}
        cursorCell={0}
        cursorStep="sixteenth"
        spacingMode="grid"
      />,
    );
    const stoppedStaveCursor = liveStave.container.querySelector(".vexflow-stave-playhead") as HTMLElement;
    expect(stoppedStaveCursor.style.left).toBe("0%");
    expect(stoppedStaveCursor.style.transform).toBe("");

    rerender(
      <VexFlowStave
        barGrid={grid}
        drums={["Hi-Hat Closed", "Snare", "Kick"]}
        cellsPerBar={16}
        cursorCell={null}
        spacingMode="grid"
      />,
    );
    expect(container.querySelector(".vexflow-stave-playhead")).toBeNull();
  });

  describe("Drummer 1.8.7 sticking, per-drum mix, and played-note cursor", () => {
    it("validates, toggles, prunes, and meter-reflows sticking while disallowing Kick and hihat-pedal", () => {
      expect(handMask(CELL_NORMAL, "R")).toBe("R");
      expect(handMask(CELL_DOUBLE_32, "RL")).toBe("RL");
      expect(handMask(CELL_SECOND_32, "-l")).toBe("-l");
      expect(handMask(CELL_FIRST_32, "RL")).toBe("R");
      expect(handMask(CELL_OFF, "R")).toBe("");

      let barSticking = toggleBarSticking(undefined, "Snare", 0, CELL_NORMAL, 0, "R");
      expect(barSticking["Snare:0"]).toBe("R");
      barSticking = toggleBarSticking(barSticking, "Snare", 0, CELL_NORMAL, 0, "R");
      expect(barSticking["Snare:0"]).toBeUndefined();

      // Double 32nd independent attack slots
      barSticking = toggleBarSticking(undefined, "Snare", 2, CELL_DOUBLE_32, 0, "R");
      barSticking = toggleBarSticking(barSticking, "Snare", 2, CELL_DOUBLE_32, 1, "l");
      expect(barSticking["Snare:2"]).toBe("Rl");

      // Kick and hihat-pedal rejected
      expect(toggleBarSticking(undefined, "Kick", 0, CELL_NORMAL, 0, "R")).toEqual({});
      expect(toggleBarSticking(undefined, "Hi-Hat Closed", 0, CELL_NORMAL, 0, "R", "hihat-pedal")).toEqual({});

      // Prune removes stale sticking when cell cleared or turned into hihat-pedal
      const barGrid: CellState[][] = [Array(16).fill(0), Array(16).fill(0)];
      barGrid[0][0] = CELL_NORMAL;
      barGrid[1][2] = CELL_FIRST_32;
      const pruned = pruneBarSticking(
        { "Hi-Hat Closed:0": "R", "Snare:2": "RL", "Snare:5": "L" },
        barGrid,
        ["Hi-Hat Closed", "Snare"],
        16,
        { "Hi-Hat Closed:0": "hihat-pedal" },
      );
      expect(pruned).toEqual({ "Snare:2": "R" });

      // Meter reflow remaps sticking into the new bar's local cell index
      const score = {
        grid: [Array<CellState>(16).fill(CELL_OFF)],
        total: 1,
        ts: 4,
        meter: [4, 4] as [number, number],
        cellsPerBar: 16,
        barBpm: {},
        bars: [{ sticking: { "Snare:12": "L" } }],
        dynamics: [],
        systemBreaks: [],
      };
      score.grid[0][12] = CELL_NORMAL;
      const reflowed = reflowSongMeter(score, [3, 4]);
      expect(reflowed.total).toBe(2);
      expect(reflowed.bars[0].sticking).toBeUndefined();
      expect(reflowed.bars[1].sticking).toEqual({ "Snare:0": "L" });
    });

    it("renders vector sticking marks (R/L/r/l, grace prefix, double-32nd, tuplet) cleanly below lower voice and hairpins", () => {
      const drums = ["Snare", "Kick"];
      const grid = drums.map(() => Array<CellState>(16).fill(CELL_OFF));
      grid[0][0] = CELL_GRACE;     // Flam with sticking R -> renders lR
      grid[0][2] = CELL_DOUBLE_32; // Double 32nd with sticking Rl
      grid[0][4] = CELL_GHOST;     // Ghost snare with soft sticking r
      grid[1][0] = CELL_NORMAL;    // Kick lower voice
      grid[1][4] = CELL_NORMAL;
      const tuplets: PatternTuplet[] = [
        {
          start: 8,
          len: 4,
          count: 3,
          rows: ["Snare"],
          hits: [
            { slot: 0, drums: { Snare: 1 }, sticking: { Snare: "R" } },
            { slot: 1, drums: { Snare: 1 }, sticking: { Snare: "L" } },
            { slot: 2, drums: { Snare: 1 }, sticking: { Snare: "R" } },
          ],
        },
      ];
      const host = document.createElement("div");
      renderBarNotation(host, grid, drums, {
        width: 420,
        height: 150,
        tuplets,
        sticking: { "Snare:0": "R", "Snare:2": "Rl", "Snare:4": "r" },
        dynamics: [{ start: 0, len: 16, mode: "cresc" }],
        spacingMode: "grid",
      });
      const svg = host.querySelector("svg")!;
      const marks = [...svg.querySelectorAll(".vf-sticking-mark")];
      // Grace flam (R + l prefix = 2) + double 32nd (R, l = 2) + ghost (r = 1) + triplet (R, L, R = 3) = 8 paths
      expect(marks.length).toBe(8);
      expect(marks.some((m) => m.getAttribute("data-hand") === "l" && m.getAttribute("data-grace") === "true")).toBe(true);
      expect(marks.filter((m) => m.getAttribute("data-hand") === "r").length).toBeGreaterThanOrEqual(1);

      // Every sticking mark must sit strictly BELOW the dynamics hairpin and inside the expanded viewBox
      const hairpin = svg.querySelector(".vf-dynamics-cresc")!;
      const hairpinYs = (hairpin.getAttribute("d") || "").match(/-?[\d.]+/g)!.map(Number).filter((_, idx) => idx % 2 === 1);
      const maxHairpinY = Math.max(...hairpinYs);
      const minStickingY = Math.min(...marks.map((m) => Number(m.getAttribute("data-y"))));
      expect(minStickingY).toBeGreaterThan(maxHairpinY);
      const vb = (svg.getAttribute("viewBox") || "0 0 420 150").split(/\s+/).map(Number);
      expect(Math.max(...marks.map((m) => Number(m.getAttribute("data-y")))) + 9).toBeLessThanOrEqual(vb[1] + vb[3]);
    });

    it("sanitizes per-drum mix preferences and applies custom colors to DrumGrid rows", () => {
      const clean = sanitizeDrumMix({
        Kick: { volume: 150, color: 3 },
        Snare: { volume: 100, color: 5 }, // default vol & default Snare color -> omitted
        China: { volume: 0, color: -1 },
        Unknown: { volume: 200, color: 1 },
      });
      expect(clean).toEqual({
        Kick: { volume: 150, color: 3 },
        China: { volume: 0, color: -1 },
      });
      expect(getDrumVolumeGain(clean, "Kick")).toBeCloseTo(1.5);
      expect(getDrumVolumeGain(clean, "China")).toBe(0);
      expect(getDrumVolumeGain(clean, "Snare")).toBe(1);
      expect(getDrumColor(clean, "Kick")).toBe(DRUM_COLOR_PALETTE[3]);

      const grid: CellState[][] = [Array(16).fill(CELL_OFF)];
      grid[0][0] = CELL_NORMAL;
      const { container } = render(
        <DrumGrid
          barIndex={0}
          drums={["Kick"]}
          barGrid={grid}
          cellsPerBar={16}
          drumMix={clean}
          onCellChange={() => {}}
          onTupletSlotChange={() => {}}
        />,
      );
      const row = container.querySelector(".drum-grid-row") as HTMLElement;
      expect(row.style.getPropertyValue("--drum-color")).toBe(DRUM_COLOR_PALETTE[3]);
    });

    it("collects played-note cursor onsets (32nds, tuplets, whole-bar rests) and snaps DrumGrid & VexFlowStave in note mode", () => {
      const grid: CellState[][] = [Array(16).fill(CELL_OFF)];
      grid[0][0] = CELL_NORMAL;
      grid[0][4] = CELL_DOUBLE_32;
      const tuplets: PatternTuplet[] = [
        { start: 8, len: 4, count: 3, hits: [{ slot: 0, drums: { Snare: 1 } }, { slot: 2, drums: { Snare: 1 } }] },
      ];
      const onsets = collectBarNoteOnsets(grid, 16, tuplets);
      expect(onsets).toEqual([0, 4, 4.5, 8, 8 + (2 * 4) / 3]);
      expect(snapCursorCell(3.2, 4, "note", onsets)).toBe(0);
      expect(snapCursorCell(4.6, 4, "note", onsets)).toBe(4.5);
      expect(snapCursorCell(9.1, 4, "note", onsets)).toBe(8);
      expect(snapCursorCell(11.0, 4, "note", onsets)).toBeCloseTo(8 + 8 / 3);

      // Whole-bar rest still tracks bar start (0)
      const emptyOnsets = collectBarNoteOnsets([Array(16).fill(CELL_OFF)], 16);
      expect(emptyOnsets).toEqual([0]);
      expect(snapCursorCell(10, 4, "note", emptyOnsets)).toBe(0);

      // DrumGrid snaps cell 3 back to note onset at cell 0 in "note" cursor mode
      const { container } = render(
        <DrumGrid
          barIndex={0}
          drums={["Snare"]}
          barGrid={grid}
          cellsPerBar={16}
          playingCell={3}
          cursorStep="note"
          onCellChange={() => {}}
          onTupletSlotChange={() => {}}
        />,
      );
      expect(container.querySelector(".drum-grid-playhead")).toHaveStyle({ transform: "translateX(0%)" });
    });

    it("uses a double-dotted 8th (units32: 7) for a solo second-32nd hit and renders ghost Ride Bell with sticking and BPM clearance", () => {
      const drums = ["Ride"];
      const grid: CellState[][] = [Array(16).fill(CELL_OFF)];
      grid[0][0] = CELL_SECOND_32;
      const { upper } = gridToVexflowEvents(grid, drums);
      const timeline = buildVoiceTimeline(upper, 16);
      const beat1Note = timeline.find((item) => item.type === "note")!;
      expect(beat1Note.duration).toEqual({ base: 8, dots: 2, units32: 7 });
      // No artificial 32nd rest after the solo second-32nd hit on beat 1
      expect(timeline.filter((item) => item.startUnits32 > 1 && item.startUnits32 < 8)).toHaveLength(0);

      // Ghost Ride Bell renders scaled gray parallelogram head, keeps sticking below, and keeps BPM label clear above
      const bellGrid: CellState[][] = [Array(16).fill(CELL_OFF)];
      bellGrid[0][0] = CELL_GHOST;
      const host = document.createElement("div");
      renderScoreSystem(
        host,
        [
          {
            startBar: 0,
            endBar: 0,
            grid: bellGrid,
            meter: [4, 4],
            cellTechniques: { "Ride:0": "ride-bell" },
            sticking: { "Ride:0": "R" },
            bpmChange: 136,
            width: 360,
            showTimeSignature: true,
            isLastBar: true,
          },
        ],
        drums,
        { width: 420, height: 130, spacingMode: "grid", ghostNoteStyle: "paren-gray" },
      );
      const poly = host.querySelector("polygon.vf-technique-ride-bell");
      expect(poly).not.toBeNull();
      expect(poly?.getAttribute("fill")).toBe("#7d808a");
      expect(host.querySelectorAll(".vf-sticking-mark")).toHaveLength(1);
      expect(host.querySelector(".vf-bpm-change")).not.toBeNull();
    });

    it("preserves graceDrums flams through tuplet migration/notation and dims lower kick tuplet brackets under sticking", () => {
      const drums = ["Snare", "Kick"];
      const grid: CellState[][] = [Array(16).fill(CELL_OFF), Array(16).fill(CELL_OFF)];
      grid[0][0] = CELL_GRACE;
      grid[1][0] = CELL_NORMAL;

      // CELL_GRACE is no longer lossy when migrating to a tuplet
      expect(hasLossyTupletSourceStates(grid, drums, 0, 0, 4)).toBe(false);
      const migrated = migrateRangeGridToTuplet(grid, drums, 0, 0, 4, 3);
      expect(migrated.hits[0].drums.Snare).toBe(1);
      expect(migrated.hits[0].graceDrums).toEqual(["Snare"]);

      // VexFlow tuplet engraving draws a grace marker for tuplet graceDrums and dims ONLY the lower kick tuplet under sticking
      const host = document.createElement("div");
      const emptyGrid: CellState[][] = [Array(16).fill(CELL_OFF), Array(16).fill(CELL_OFF)];
      const tuplets: PatternTuplet[] = [
        {
          start: 0,
          len: 4,
          count: 3,
          hits: [
            { slot: 0, drums: { Snare: 1, Kick: 1 }, graceDrums: ["Snare"] },
            { slot: 1, drums: { Snare: 2 } },
            { slot: 2, drums: { Snare: 2 } },
          ],
        },
        {
          start: 4,
          len: 4,
          count: 3,
          hits: [
            { slot: 0, drums: { Snare: 1, Kick: 1 }, sticking: { Snare: "R" } },
            { slot: 1, drums: { Snare: 2 }, sticking: { Snare: "l" } },
            { slot: 2, drums: { Snare: 2 }, sticking: { Snare: "r" } },
          ],
        },
      ];
      renderBarNotation(host, emptyGrid, drums, { tuplets, width: 460, height: 130 });
      expect(host.querySelectorAll(".vf-grace-marker").length).toBeGreaterThanOrEqual(1);

      const groups = Array.from(host.querySelectorAll(".vf-tuplet"));
      expect(groups).toHaveLength(4);
      const isDimmed = (g: Element) =>
        g.getAttribute("fill") === "#999999" || g.querySelector('[fill="#999999"]') !== null;
      // Beat 1: upper + lower (no sticking) -> neither dimmed. Beat 2: upper not dimmed, lower (kick) dimmed!
      expect(groups.map(isDimmed)).toEqual([false, false, false, true]);
    });
  });
});
