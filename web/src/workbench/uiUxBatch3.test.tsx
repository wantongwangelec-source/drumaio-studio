import React from "react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { EXPORT_FORMATS, formatExportLabel } from "./components/exportFormats";
import { ONBOARDING_STEPS } from "./onboarding/steps";
import { ImportHub } from "./components/ImportHub";
import { PerformanceModal } from "./components/modals/PerformanceModal";
import { SampleRecorder } from "./components/modals/SampleRecorder";
import { DrumSoundsPanel } from "./components/modals/WorkbenchModals";
import { ScoreCheckPanel } from "./components/ScoreCheckPanel";
import { DraftModal } from "./components/modals/DraftModal";
import { validateOpenAiConfig } from "./components/AIConfigForm";
import { AgentDock, buildExternalMcpPrompt } from "./components/AgentDock";
import { DEFAULT_PLAYER } from "./editor/player";
import { tr } from "./i18n";
import { SplitExportButton } from "./components/SplitExportButton";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { studioApi, type SongPayload } from "./api/client";
import { CELL_OFF } from "../drummer-shared/types/pattern";

function makeSong(): SongPayload {
  return {
    name: "Batch3Demo",
    drums: ["Snare", "Kick"],
    grid: [Array(32).fill(CELL_OFF), Array(32).fill(CELL_OFF)],
    total: 2,
    ts: 4,
    meter: [4, 4],
    cellsPerBar: 16,
    bpm: 120,
    offsetMs: 0,
    barBpm: {},
    bars: [
      { bar: 1, imgBar: 1, tuplets: [] },
      { bar: 2, imgBar: 2, tuplets: [] },
    ],
    dynamics: [],
    systemBreaks: [],
    hasAudio: false,
    hasVideo: false,
    hasFullScore: false,
    warnings: [],
    scoreTitle: "Batch3Demo",
    subtitle: "",
    author: "",
  };
}

describe("Batch 3 UI & interaction refactor checks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("localizes ZIP (.zip) and provides lossless / compression hints in exportFormats", () => {
    const zip = EXPORT_FORMATS.find((f) => f.value === "zip")!;
    expect(zip.label).toContain(".zip");
    expect(formatExportLabel(zip, "zh")).toContain(".zip");
    expect(formatExportLabel(zip, "zh")).not.toContain("legacy");
    expect(formatExportLabel(EXPORT_FORMATS.find((f) => f.value === "dmo")!, "zh")).toContain("无损");
    expect(formatExportLabel(EXPORT_FORMATS.find((f) => f.value === "mxl")!, "en").toLowerCase()).toContain("compress");
  });

  it("keeps onboarding/steps.ts aligned with live button names, speed range, 8 kits, and Agent 工作台", () => {
    const zhDump = ONBOARDING_STEPS.map((s) => `${s.title.zh} ${s.highlights.map((h) => h.text.zh).join(" ")}`).join("\n");
    expect(zhDump).not.toContain("0.5x–1.25x");
    expect(zhDump).not.toContain("Agent 工坊");
    expect(zhDump).not.toContain("点「AI 扒谱」");
    expect(zhDump).toContain("0.25x–2.0x");
    expect(zhDump).toContain("Agent 工作台");
    expect(zhDump).toContain("Studio Rock");
    expect(zhDump).toContain("Club Jazz");
  });

  it("clarifies ImportHub empty-URL analyze button and labels active job cancel distinctly", () => {
    render(
      <ImportHub
        lang="zh"
        step={4}
        route="auto"
        busy={false}
        onRouteChange={vi.fn()}
        onFetchUrl={vi.fn()}
        onUploadFile={vi.fn()}
        onOpenAIImport={vi.fn()}
        onCancelJob={vi.fn()}
        activeJob={{ name: "Song", stage: "Demucs", pct: 40, status: "running" }}
      />,
    );
    expect(document.getElementById("aiImportBtn")?.textContent?.trim()).toBe("开始分析");
    const cancelBtn = document.getElementById("importCancelBtn")!;
    expect(cancelBtn.textContent).toContain("取消");
  });

  it("aligns PerformanceModal spacing toggle wording with Natural Spacing and bars", () => {
    render(
      <PerformanceModal
        lang="en"
        song={makeSong()}
        onSystemBreakChange={vi.fn()}
        onPlayback={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const btn = document.getElementById("perfAutoLayoutBtn")!;
    expect(btn.textContent).toContain("Natural Spacing");
    expect(btn.getAttribute("title")).not.toMatch(/\bmeasure\b/i);
  });

  it("closes DrumSoundsPanel color swatch popover on outside pointerdown", async () => {
    vi.spyOn(studioApi, "listSoundCatalog").mockResolvedValue({
      sounds: { Snare: [{ id: "kit:rock", origin: "builtin" }] },
      kits: ["rock"],
    });
    render(
      <div>
        <button type="button">Outside</button>
        <DrumSoundsPanel
          lang="en"
          drumKit="rock"
          drumVariants={{}}
          drumMix={{}}
          onSelectDrumKit={vi.fn()}
          onSelectVariant={vi.fn()}
          onChangeDrumMix={vi.fn()}
          onPreviewDrum={vi.fn()}
          onPreviewKitGroove={vi.fn()}
        />
      </div>,
    );
    const colorBtn = await screen.findByRole("button", { name: "Set Snare color" });
    fireEvent.click(colorBtn);
    expect(screen.getByRole("radiogroup", { name: "Snare preset colors" })).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("radiogroup", { name: "Snare preset colors" })).not.toBeInTheDocument();
  });

  it("adds a sync-to-selected-bar button in ScoreCheckPanel Arrange tab", () => {
    render(
      <ScoreCheckPanel
        lang="zh"
        song={makeSong()}
        selectedBar={1}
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
    fireEvent.click(screen.getByRole("tab", { name: "编排" }));
    expect(within(document.getElementById("scoreCheckPanel")!).getByRole("button", { name: "用当前小节" })).toBeInTheDocument();
  });

  it("shows live recording timer and confirms discarding an unsaved take in SampleRecorder", async () => {
    const mockStop = vi.fn();
    let onData: ((e: { data: Blob }) => void) | undefined;
    let onStop: (() => void) | undefined;
    class MockRecorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable?: (e: { data: Blob }) => void;
      onstop?: () => void;
      onerror?: () => void;
      start() {
        this.state = "recording";
        onData = this.ondataavailable;
        onStop = this.onstop;
      }
      stop() {
        this.state = "inactive";
        mockStop();
        onData?.({ data: new Blob(["abc"], { type: "audio/webm" }) });
        onStop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", MockRecorder);
    const prevCreateObjectURL = URL.createObjectURL;
    const prevRevokeObjectURL = URL.revokeObjectURL;
    Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: () => "blob:mock" });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: () => {} });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }) },
    });
    const onClose = vi.fn();
    const { unmount } = render(<SampleRecorder drum="Snare" lang="en" onApply={async () => {}} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    expect(await screen.findByText(/00:00 \/ 00:15/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    expect(await screen.findByRole("button", { name: "Save and use" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard take" }));
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    if (prevCreateObjectURL === undefined) delete (URL as Partial<typeof URL>).createObjectURL;
    else Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: prevCreateObjectURL });
    if (prevRevokeObjectURL === undefined) delete (URL as Partial<typeof URL>).revokeObjectURL;
    else Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: prevRevokeObjectURL });
  });

  it("validates OpenAI-compatible endpoints and model names in AIConfigForm", () => {
    expect(validateOpenAiConfig("https://api.openai.com/v1/chat/completions", "gpt-4o", "en")).toEqual({
      ok: true,
      endpoint: "https://api.openai.com/v1/chat/completions",
      model: "gpt-4o",
    });
    expect(validateOpenAiConfig("ftp://bad.example/v1", "gpt-4o", "en").ok).toBe(false);
    expect(validateOpenAiConfig("not-a-url", "gpt-4o", "zh").ok).toBe(false);
    expect(validateOpenAiConfig("https://example.com/v1", "   ", "zh").ok).toBe(false);
  });

  it("blocks invalid endpoint submission in AgentDock and preserves split re-exports", async () => {
    expect(buildExternalMcpPrompt(null, "en")).toContain("drumaio");
    const writeAgentSettings = vi.fn();
    render(
      <AgentDock
        lang="en"
        open
        bridge={{
          readAgentSettings: async () => ({
            provider: "openai-compatible",
            endpoint: "",
            model: "",
            hasKey: false,
            cliPreset: "claude",
            cliCommand: "",
            cliArgs: "",
            cliModel: "",
            cliEffort: "",
            mcpEnabled: true,
            activeSkills: [],
          }),
          writeAgentSettings,
        }}
      />,
    );
    const pill = await screen.findByRole("button", { name: /Configure AI/i });
    fireEvent.click(pill);
    fireEvent.change(await screen.findByLabelText("Endpoint URL"), { target: { value: "ftp://bad" } });
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "test-model" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Settings" }));
    expect(await screen.findByText(/HTTP\(S\)/i)).toBeInTheDocument();
    expect(writeAgentSettings).not.toHaveBeenCalled();
  });

  it("labels DraftModal multi-bar rhythm preview as Bar 1 preview", async () => {
    vi.spyOn(studioApi, "listRhythmPacks").mockResolvedValue([
      {
        id: "rock",
        name: "Rock",
        description: "Rock rhythms",
        chapters: [
          {
            id: "basic",
            name: "Basic",
            items: [
              { id: "r1", name: "4-Bar Groove", bpm: 110, bars: 4, timeSignature: [4, 4] },
            ],
          },
        ],
      },
    ]);
    vi.spyOn(studioApi, "previewRhythm").mockResolvedValue(makeSong());
    render(
      <DraftModal
        lang="zh"
        locale="zh"
        onCreated={vi.fn()}
        onPreview={vi.fn()}
        onStopPreview={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(await screen.findByText("第 1 小节预览")).toBeInTheDocument();
  });

  it("shows discovered CLI default model in AgentDock pill even when cliModel is blank", async () => {
    render(
      <AgentDock
        lang="zh"
        open
        bridge={{
          readAgentSettings: async () => ({
            provider: "local-cli",
            endpoint: "",
            model: "",
            hasKey: false,
            cliPreset: "codex",
            cliCommand: "",
            cliArgs: "",
            cliModel: "",
            cliEffort: "",
            mcpEnabled: true,
            activeSkills: [],
          }),
          detectLocalClis: async () => [{ id: "codex", available: true, command: "/usr/local/bin/codex" }],
          discoverCliModels: async () => ({
            preset: "codex",
            source: "cache",
            models: [{ id: "gpt-6.3-astra", label: "GPT-6.3-Astra" }],
            defaultModel: "gpt-6.3-astra",
            efforts: [],
            supportsEffort: false,
          }),
        }}
      />,
    );
    const pill = await screen.findByRole("button", { name: /配置 AI 服务/ });
    expect(pill).toHaveTextContent("GPT-6.3-Astra");
  });

  it("keeps SplitExportButton popup sized to content, widens ScoreCheckPanel, and removes beat-cell borders", () => {
    const wbCss = readFileSync(resolve(process.cwd(), "web/src/workbench/styles/workbench.css"), "utf8");
    const popupRule = /\.wb-split-btn-popup\s*\{([^}]*)\}/.exec(wbCss)?.[1] ?? "";
    expect(popupRule).not.toMatch(/min-width:\s*100%/);
    expect(wbCss).toMatch(/\.wb-split-btn-item\s*\{[^}]*justify-content:\s*flex-start;/);
    expect(wbCss).toMatch(/\.wb-score-check\s*\{[^}]*flex:\s*1\s+1\s+0%/);
    expect(wbCss).not.toMatch(/\.wb-score-check\s*\{[^}]*position:\s*fixed/);
    expect(wbCss).toMatch(/\.wb-score-check\s+\.ui-tabs-panel\s*\{[^}]*scrollbar-gutter:\s*stable/);
    expect(wbCss).toMatch(/\.wb-score-check\s+\.ui-tabs-panel\s*\{[^}]*overflow-x:\s*hidden/);
    expect(wbCss).toMatch(/\.wb-score-check\s+\.ui-tabs-panel\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(wbCss).toMatch(/\.wb-check-card\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(wbCss).toMatch(/\.wb-check-subtabs\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
    expect(wbCss).toMatch(/\.wb-score-check\s+\.ui-tabs-panel\s*\{[^}]*padding:\s*0 3px 18px 10px;/);
    expect(wbCss).toMatch(/\.wb-check-subtabs\s*\{[^}]*height:\s*28px;/);
    const uiCss = readFileSync(resolve(process.cwd(), "web/src/workbench/styles/ui.css"), "utf8");
    expect(uiCss).toMatch(/\.ui-tabs-list\s*\{[^}]*height:\s*28px;/);
    expect(uiCss).toMatch(/\.ui-tabs-list\s*\{[^}]*margin:\s*5px 10px;/);
    expect(uiCss).toMatch(/\.ui-tabs-trigger\s*\{[^}]*height:\s*22px;/);
    expect(wbCss).toMatch(/\.wb-dock-mode-btn\s*\{[^}]*font-weight:\s*600;/);
    expect(wbCss).toMatch(/\.wb-toolbar-transport-row\s*\{[^}]*border-bottom:\s*1px solid var\(--ui-border-subtle\);/);
    const ribbonRule = /\.wb-action-ribbon\s*\{([^}]*)\}/.exec(wbCss)?.[1] ?? "";
    expect(ribbonRule).not.toMatch(/border-top:/);
    expect(wbCss).toMatch(/\.wb-sidebar-resizer\s*\{[^}]*z-index:\s*calc\(var\(--z-topbar\)\s*\+\s*5\);/);
    expect(wbCss).toMatch(/\.vexflow-stave-playhead\s*\{[^}]*will-change:\s*transform;/);
    expect(tr("zh", "notationToggle")).toBe("对齐");
    const toolbarTsx = readFileSync(resolve(process.cwd(), "web/src/workbench/components/EditorToolbar.tsx"), "utf8");
    expect(toolbarTsx).toMatch(/id="barNotationBtn"[\s\S]*?<AlignHorizontalSpaceAround[\s\S]*?id="naturalSpacingBtn"[\s\S]*?<Music2/);
    const cellCss = readFileSync(resolve(process.cwd(), "web/src/drummer-shared/components/GridCell/GridCell.css"), "utf8");
    const cellTsx = readFileSync(resolve(process.cwd(), "web/src/drummer-shared/components/GridCell/GridCell.tsx"), "utf8");
    expect(cellCss).toMatch(/\.grid-cell\s+\.cell-accent-mark\s*\{[^}]*color:\s*#fff;/);
    expect(cellCss).not.toMatch(/\.grid-cell\.accent::before\s*\{[^}]*box-shadow:/);
    expect(cellTsx).toMatch(/cell-accent-mark/);
    const gridCss = readFileSync(resolve(process.cwd(), "web/src/drummer-shared/components/DrumGrid/DrumGrid.css"), "utf8");
    expect(gridCss).toMatch(/\.drum-grid-beat-cell\s*\{[^}]*transition:\s*none;/);
    expect(gridCss).not.toMatch(/\.drum-grid-beat-cell\.playing/);
    expect(gridCss).toMatch(/\.drum-grid-beat-cell\s*\{[^}]*border:\s*none;/);
    expect(gridCss).toMatch(/\.drum-grid-label\s*\{[^}]*border:\s*none;/);
    const { container } = render(<SplitExportButton lang="zh" onExport={vi.fn()} />);
    fireEvent.click(container.querySelector("#convertScoreMenuBtn")!);
    const popup = document.querySelector(".wb-split-btn-popup")!;
    expect(popup).toBeInTheDocument();
    expect(within(popup as HTMLElement).getAllByRole("menuitem").length).toBe(EXPORT_FORMATS.length);
  });
});
