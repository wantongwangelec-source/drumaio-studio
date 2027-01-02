import React from "react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_PLAYER } from "./editor/player";
import { themes, isLightTheme } from "../drummer-shared/styles/themes";
import { DrumGrid } from "../drummer-shared/components/DrumGrid/DrumGrid";
import { CELL_GHOST, CELL_NORMAL, CELL_OFF } from "../drummer-shared/types/pattern";
import { renderBarNotation } from "../drummer-shared/utils/vexflowRenderer";
import { OverlayErrorBoundary, OverlaySlot } from "./ui-overlay/OverlayRenderer";
import { WheelSelect } from "./components/WheelSelect";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { CommandPalette } from "./components/CommandPalette";
import { EditorToolbar } from "./components/EditorToolbar";
import { ScoreCheckPanel } from "./components/ScoreCheckPanel";
import { BackingOffsetModal } from "./components/modals/BackingOffsetModal";
import { ensureLocaleLoaded, tPair, tr } from "./i18n";
import type { WorkspaceUISpec } from "./ui-overlay/types";
import type { SongPayload } from "./api/client";

function hexToRgb(h: string): [number, number, number] {
  const clean = h.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function mixHex(a: string, b: string, t: number): string {
  const [ra, ga, ba] = hexToRgb(a);
  const [rb, gb, bb] = hexToRgb(b);
  const ch = (x: number, y: number) => Math.round(x * t + y * (1 - t)).toString(16).padStart(2, "0");
  return `#${ch(ra, rb)}${ch(ga, gb)}${ch(ba, bb)}`;
}

function makeSong(overrides: Partial<SongPayload> = {}): SongPayload {
  return {
    name: "Demo",
    drums: ["Snare", "Kick"],
    grid: [Array(16).fill(CELL_OFF), Array(16).fill(CELL_OFF)],
    total: 1,
    ts: 4,
    meter: [4, 4],
    cellsPerBar: 16,
    bpm: 120,
    offsetMs: 0,
    barBpm: {},
    bars: [{ bar: 1, imgBar: 1, tuplets: [] }],
    dynamics: [],
    systemBreaks: [],
    hasAudio: true,
    hasVideo: false,
    hasFullScore: false,
    warnings: [],
    scoreTitle: "Demo",
    subtitle: "",
    author: "",
    ...overrides,
  };
}

describe("Batch 1+2 UI & UX regression checks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ensures every built-in theme passes WCAG AA contrast for textDim, textSecondary, warning, and filled button ink", () => {
    const uiCss = readFileSync(resolve(process.cwd(), "web/src/workbench/styles/ui.css"), "utf8");
    const darkBlock = /:root\[data-theme\]:not\([\s\S]*?\{([\s\S]*?)\}/.exec(uiCss)?.[1] ?? "";
    expect(darkBlock).toContain("--ui-on-primary: #0f172a");
    expect(darkBlock).toContain("--ui-on-secondary: #0f172a");
    expect(uiCss).toMatch(/\.ui-switch-checked\s+\.ui-switch-thumb\s*\{[^}]*var\(--ui-on-primary\)/);

    for (const theme of themes) {
      const c = theme.colors;
      const light = isLightTheme(theme);
      expect(contrast(c.textDim, c.bgColor), `${theme.name} textDim/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.textSecondary, c.cardBg), `${theme.name} textSecondary/card`).toBeGreaterThanOrEqual(4.5);
      const warnBg = light ? "#fff8e6" : mixHex(c.warning, c.bgColor, 0.12);
      const warnFg = light ? "#8a4b08" : c.warning;
      expect(contrast(warnFg, warnBg), `${theme.name} warning`).toBeGreaterThanOrEqual(4.5);
      const onPri = light ? "#ffffff" : "#0f172a";
      const onSec = light ? "#ffffff" : "#0f172a";
      const onSave = !light ? "#0f172a" : "#ffffff";
      expect(contrast(c.primary, onPri), `${theme.name} primary`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.secondary, onSec), `${theme.name} secondary`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c.saveGreen ?? c.secondary, onSave), `${theme.name} save`).toBeGreaterThanOrEqual(4.5);
    }
    expect(uiCss).not.toMatch(/:root\[data-theme="Light"\][\s\S]*?--ui-on-save:\s*#0f172a/);
  });

  it("uses cellsPerBeat for tuplet alt-beat shading in 6/8 and localizes marquee controls", () => {
    const { container } = render(
      <DrumGrid
        barIndex={0}
        drums={["Snare"]}
        barGrid={[Array(12).fill(CELL_OFF)]}
        cellsPerBar={12}
        meter={[6, 8]}
        tuplets={[{ start: 2, len: 2, count: 3, hits: [] }]}
        selectedCell={null}
        marquee={{ barIndex: 0, startCell: 0, endCell: 3, startDrum: 0, endDrum: 0 }}
        lang="zh"
        onCellChange={vi.fn()}
        onTupletSlotChange={vi.fn()}
        onApplyTuplet={vi.fn()}
        onApplyDynamics={vi.fn()}
      />,
    );
    const slot = container.querySelector(".tuplet-slot");
    expect(slot).toHaveClass("alt-beat");
    expect(screen.getByRole("toolbar")).toHaveAttribute("aria-label", expect.stringMatching(/[\u4e00-\u9fff]/));
  });

  it("localizes OverlayErrorBoundary for non-zh/en locales and injects theme tokens into SandboxedWidget srcDoc", async () => {
    await ensureLocaleLoaded("ja");
    const Boom = () => {
      throw new Error("boom");
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <OverlayErrorBoundary lang="ja" onRollback={vi.fn()} onResetSafe={vi.fn()}>
        <Boom />
      </OverlayErrorBoundary>,
    );
    spy.mockRestore();
    expect(screen.getByRole("alert").textContent).toContain("ロールバック");

    const spec: WorkspaceUISpec = {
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
      widgets: { wid: { id: "wid", title: "W", html: "<p>Hi</p>" } },
    };
    const { container } = render(
      <OverlaySlot slot="rightDock.widgets" spec={spec} scope={{}} lang="en" theme="Dracula" />,
    );
    const iframe = container.querySelector("iframe");
    expect(iframe?.getAttribute("srcdoc")).toContain("color-scheme:dark");
    expect(iframe?.getAttribute("srcdoc")).toContain("#f8f8f2");
  });

  it("exposes aria-label directly on WheelSelect trigger button", () => {
    render(
      <WheelSelect
        ariaLabel="Theme selector"
        value="Light"
        options={[{ value: "Light", label: "Light" }, { value: "Dracula", label: "Dracula" }]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /Theme selector/ })).toBeInTheDocument();
  });

  it("reflects pure Save in ShortcutsModal instead of Save & Export DMO", () => {
    render(<ShortcutsModal open lang="zh" onClose={vi.fn()} />);
    expect(screen.getByText(/打开命令面板 \/ 保存/)).toBeInTheDocument();
    expect(screen.queryByText(/保存并导出 DMO/)).not.toBeInTheDocument();
  });

  it("provides combobox/listbox semantics, searches author, and guards IME Enter in CommandPalette", () => {
    const onRun = vi.fn();
    const onSelectSong = vi.fn();
    const onClose = vi.fn();
    render(
      <CommandPalette
        open
        lang="en"
        actions={[{ id: "a", group: "Edit", label: "Save", run: onRun }]}
        songs={[{ name: "Groove 1", author: "Bonham", bars: 4 }]}
        totalBars={4}
        currentSongName={null}
        onSelectSong={onSelectSong}
        onJumpToBar={vi.fn()}
        onClose={onClose}
      />,
    );
    const input = screen.getByRole("combobox");
    expect(input).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true, keyCode: 229 });
    expect(onRun).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "Bonham" } });
    expect(screen.getByRole("option", { name: /Groove 1/ })).toBeInTheDocument();
  });

  it("keeps offIn draft stable during '-' typing in EditorToolbar and exposes aria-label on BPM buttons", () => {
    const onOffsetChange = vi.fn();
    render(
      <EditorToolbar
        lang="zh"
        hasSong
        bpm={120}
        offsetMs={0}
        playing={false}
        saving={false}
        dirty={false}
        showNotation
        showSource={false}
        naturalSpacing={false}
        hasFullScore={false}
        hasSource={false}
        hasAudio={false}
        canUndo={false}
        canRedo={false}
        bgmVol={1}
        drumVol={1}
        playRate={1}
        onTogglePlay={vi.fn()}
        onStop={vi.fn()}
        onBpmChange={vi.fn()}
        onOffsetChange={onOffsetChange}
        onApplyBpmAll={vi.fn()}
        onDetectTempo={vi.fn()}
        onToggleNotation={vi.fn()}
        onToggleNaturalSpacing={vi.fn()}
        onToggleSource={vi.fn()}
        onOpenFullScore={vi.fn()}
        onOpenPerformance={vi.fn()}
        onAttachAudio={vi.fn()}
        onReplaceScore={vi.fn()}
        onSeparateStems={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onSave={vi.fn()}
        onExport={vi.fn()}
        onBgmVolChange={vi.fn()}
        onDrumVolChange={vi.fn()}
        onPlayRateChange={vi.fn()}
      />,
    );
    const offIn = screen.getByLabelText(/偏移|offset/i);
    fireEvent.change(offIn, { target: { value: "-" } });
    expect(onOffsetChange).not.toHaveBeenCalled();
    fireEvent.change(offIn, { target: { value: "-25" } });
    fireEvent.keyDown(offIn, { key: "Enter" });
    expect(onOffsetChange).toHaveBeenCalledWith(25);
    expect(screen.getByRole("button", { name: "降低 BPM" })).toBeInTheDocument();
  });

  it("renames ScoreCheckPanel Playing tab to 可演奏 and replaces raw native select", () => {
    const song = makeSong();
    const { container } = render(
      <ScoreCheckPanel
        lang="zh"
        song={song}
        layer=""
        layerSolo={false}
        onLayer={vi.fn()}
        onLayerSolo={vi.fn()}
        onLayerDone={vi.fn()}
        player={DEFAULT_PLAYER}
        onPlayer={vi.fn()}
        playRate={1}
        listenFocus=""
        onListenFocus={vi.fn()}
        onPlayRate={vi.fn()}
        onAudition={vi.fn()}
        versions={[]}
        runningLevel={null}
        onRunLevel={vi.fn()}
        onRestoreVersion={vi.fn()}
        onJump={vi.fn()}
        onEdit={vi.fn()}
        onKeep={vi.fn()}
        onCompareBeat={vi.fn()}
        onSections={vi.fn()}
        onMark={vi.fn()}
        onOffset={vi.fn()}
        onSeparate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("tab", { name: "谱面" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "可演奏" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "听辨" }));
    expect(container.querySelector("select:not(.wb-wheel-native-proxy)")).toBeNull();
  });

  it("adds Cancel button to BackingOffsetModal and confirms confirmed terminology", () => {
    const onClose = vi.fn();
    render(
      <BackingOffsetModal
        lang="en"
        song={makeSong()}
        bar={0}
        starts={[0]}
        cells={[16]}
        loadAudio={async () => null}
        onApply={vi.fn()}
        onClose={onClose}
      />,
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(tr("zh", "agentDock")).toBe("Agent 工作台");
    expect(tr("zh", "separateStems")).toBe("分离鼓轨");
    expect(tPair("zh-TW", "视觉复用", "Copied bar")).not.toBe("已複製");
  });

  it("supports switching ghost note style between gray+parens, black+parens, and small black notehead (Drumaio App)", () => {
    const grid = [[CELL_GHOST, CELL_OFF, CELL_NORMAL, CELL_OFF, ...Array(12).fill(CELL_OFF)]];
    const drums = ["Snare"];
    const host = document.createElement("div");

    // Default (unspecified) matches Drumaio App: small black notehead, no parentheses.
    delete document.documentElement.dataset.ghostNoteStyle;
    renderBarNotation(host, grid, drums, { timeSignature: [4, 4] });
    expect(host.querySelectorAll(".vf-ghost-parens")).toHaveLength(0);
    const defaultGhostHead = [...host.querySelectorAll(".vf-notehead > text")].find((el) =>
      Boolean(el.getAttribute("transform")),
    );
    expect(defaultGhostHead?.getAttribute("fill")).toBe("#1f1e1b");

    renderBarNotation(host, grid, drums, { timeSignature: [4, 4], ghostNoteStyle: "paren-gray" });
    const grayParens = host.querySelectorAll(".vf-ghost-parens path");
    expect(grayParens.length).toBeGreaterThan(0);
    expect(grayParens[0].getAttribute("stroke")).toBe("#7d808a");

    renderBarNotation(host, grid, drums, { timeSignature: [4, 4], ghostNoteStyle: "paren" });
    const blackParens = host.querySelectorAll(".vf-ghost-parens path");
    expect(blackParens.length).toBeGreaterThan(0);
    expect(blackParens[0].getAttribute("stroke")).toBe("#1f1e1b");

    renderBarNotation(host, grid, drums, { timeSignature: [4, 4], ghostNoteStyle: "small" });
    expect(host.querySelectorAll(".vf-ghost-parens")).toHaveLength(0);
  });
});
