import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { studioApi } from "../../api/client";
import * as performanceRecording from "../../audio/performanceRecording";
import { CELL_GHOST_SECOND_32 } from "../../../drummer-shared/types/pattern";
import type { UpdateState } from "../../api/desktopBridge";
import { AIImportModal, DrumSoundsPanel, FullScoreModal, PerformanceModal, SettingsModal } from "./WorkbenchModals";
import { PerformanceScoreHeader, PerformanceScoreSystem } from "./PerformanceScore";
import { PracticeModal } from "./PracticeModal";
import { BackingOffsetModal } from "./BackingOffsetModal";
import type { SongPayload } from "../../api/client";
import { buildScoreSystems, SCORE_SYSTEM_HEIGHT, SCORE_SYSTEM_WIDTH } from "../../utils/scoreSystems";
import { getPerformanceRecordingLayout } from "../../audio/performanceRecording";
import { DRUM_STEM_TRACKS } from "../../audio/waveform";

const settings = { endpoint: "https://example.invalid/v1/chat", model: "vision", key: "fixture" };
const button = (name: string | RegExp) => screen.getByRole("button", { name });

function performanceSong(total = 1): SongPayload {
  return {
    name: "Demo", source: "score", drums: ["Kick"], grid: [Array(total * 16).fill(0)], total,
    bars: Array.from({ length: total }, (_, i) => ({ bar: i + 1, imgBar: 0, img: false, mr: 0, ins: false })),
    cellsPerBar: 16, ts: 4, meter: [4, 4],
    bpm: 120, offsetMs: 0, barBpm: {}, hasAudio: false, hasVideo: false, hasFullScore: false,
    scoreTitle: "Demo", subtitle: "", author: "", systemBreaks: [], dynamics: [],
    trimToDrums: false, warnings: [],
  };
}

it("offers dynamic score recording alongside PDF printing, shows status in bottom-left footer, and fits 6 stave rows at 1920x1080", () => {
  const song = performanceSong();
  render(<PerformanceModal lang="en" song={song} onClose={vi.fn()} />);
  expect(button("PDF pages")).toBeVisible();
  const statusEl = screen.getByRole("status");
  expect(statusEl).toHaveTextContent("Attach audio before recording a score video.");
  const modalFootLeft = document.querySelector(".wb-performance-modal .wb-modal-foot .wb-performance-foot-left");
  const modalBody = document.querySelector(".wb-performance-modal .wb-performance-body");
  expect(modalFootLeft).toContainElement(statusEl);
  expect(modalBody).not.toContainElement(statusEl);
  expect(button("Start recording")).toBeDisabled();

  const layout = getPerformanceRecordingLayout();
  expect(layout.width).toBe(1920);
  expect(layout.height).toBe(1080);
  expect(layout.verticalAspect).toBe(1);
  expect(layout.staveHeight).toBe(Math.round(SCORE_SYSTEM_HEIGHT * layout.scale));
  expect(layout.staveHeight).toBeLessThanOrEqual(layout.rowHeight);

  fireEvent.click(button("PDF pages"));
  expect(button("Print / PDF")).toBeVisible();
});

it("uses the chosen recording stem for live performance playback and limits options to 3 BGM modes", async () => {
  const score = { ...performanceSong(), hasAudio: true };
  vi.spyOn(studioApi, "stemStatus").mockResolvedValue({ stems: ["drums", "no_drums", "kick", "snare"], complete: true });
  const onPlayback = vi.fn();
  render(<PerformanceModal lang="en" song={score} onClose={vi.fn()} onPlayback={onPlayback} />);
  const selector = screen.getByRole("button", { name: /Original audio/ });
  fireEvent.click(selector);
  expect(await screen.findByRole("option", { name: "No drums (minus)" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "kick" })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "snare" })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("option", { name: "Separated drums" }));
  fireEvent.click(button("Play"));
  expect(onPlayback).toHaveBeenCalledWith("play", 0, 0, "drums");

  // Preview footer exposes independent Count-in and Click (Metronome) toggles beside volume controls.
  const perfCountIn = document.querySelector("#perfCountInBtn") as HTMLButtonElement;
  const perfMetro = document.querySelector("#perfMetronomeBtn") as HTMLButtonElement;
  expect(perfCountIn).toBeTruthy();
  expect(perfMetro).toBeTruthy();
  expect(perfCountIn.getAttribute("aria-pressed")).toBe("false");
  expect(perfMetro.getAttribute("aria-pressed")).toBe("false");
});

it("uses the legacy score header, cursor and numbering, and follows workbench spacing", () => {
  localStorage.clear();
  const song = { ...performanceSong(7), subtitle: "Subheading", author: "Arranger" };
  song.grid[0][0] = 1;
  song.drums.push("Hi-Hat Open");
  song.grid.push(Array.from({ length: song.total * song.cellsPerBar }, (_, index) => index === 4 ? 1 : 0));
  render(<PerformanceModal lang="en" song={song} naturalSpacing initialBar={4} onSystemBreakChange={vi.fn()} onPlayback={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByText("Subheading")).toBeVisible();
  expect(screen.getByText("Arranger")).toHaveClass("wb-score-author");
  const perfNatBtn = document.querySelector("#perfNaturalSpacingBtn") as HTMLButtonElement;
  expect(perfNatBtn).not.toBeInTheDocument();
  expect(document.querySelector(".wb-print-system")).toHaveAttribute("data-spacing", "natural");

  // Back button on the left of header; no top-right Close X; line-break controls in header; recording in footer
  const modalHead = document.querySelector(".wb-performance-modal .wb-modal-head")!;
  const modalFoot = document.querySelector(".wb-performance-modal .wb-modal-foot")!;
  expect(modalHead.querySelector(".wb-performance-back")).toBeInTheDocument();
  expect(modalHead.querySelector('button[aria-label="Close"]')).not.toBeInTheDocument();
  expect(modalHead.querySelector("#performanceBarIndex")).toBeInTheDocument();
  expect(modalHead.querySelector(".wb-performance-transport")).toBeInTheDocument();
  expect(modalFoot.querySelector(".wb-performance-record-controls")).toContainElement(button(/Start recording/));
  expect(modalFoot.querySelector('button[aria-label="Close"]')).not.toBeInTheDocument();

  expect(document.querySelector(".wb-performance-cursor")).toBeInTheDocument();
  expect(document.querySelector(".wb-print-system svg")).toHaveAttribute("viewBox", `0 0 ${SCORE_SYSTEM_WIDTH} ${SCORE_SYSTEM_HEIGHT}`);
  const number = document.querySelector(".vf-bar-number");
  expect(number).toHaveAttribute("x", "4");
  expect(number).toHaveAttribute("font-size", "10.5");
  const marker = document.querySelector(".wb-print-system .vf-open-hihat-marker");
  expect(Number(marker?.getAttribute("cy"))).toBeGreaterThan(3);
  fireEvent.click(button("Drum legend"));
  // Drum legend follows the configured app language (lang="en") with no separate ZH/EN toggle.
  expect(screen.queryByRole("button", { name: "中文" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "EN" })).not.toBeInTheDocument();
  expect(screen.getByText("Kick")).toBeVisible();
  expect(document.querySelector(".wb-score-legend .vf-open-hihat-marker")).toBeInTheDocument();
  fireEvent.click(button("PDF pages"));
  expect(screen.getByText("Kick")).toBeVisible();
  expect(document.querySelector(".wb-print-page")).toBeInTheDocument();
  expect(document.querySelector(".wb-performance-cursor")).not.toBeInTheDocument();
  localStorage.clear();
});

it("places a custom author in the subtitle slot and keeps Drumaio as the default right-corner credit", () => {
  const song = { ...performanceSong(4), subtitle: "", author: "ONE OK ROCK" };
  render(<PerformanceScoreHeader song={song} legend={[]} lang="en" />);
  expect(screen.getByText("ONE OK ROCK")).toHaveClass("wb-score-subtitle");
  expect(screen.getByText("Drumaio")).toHaveClass("wb-score-author");
});

it("allows freer optical natural spacing between sparse and dense bars without expanding an early short row", () => {
  const song = performanceSong(5);
  song.grid[0][0] = 1;
  for (let i = 16; i < 32; i++) song.grid[0][i] = 1;
  song.systemBreaks = [3];
  const grid = buildScoreSystems(song, false);
  const natural = buildScoreSystems(song, true);
  // Sparse bar 1 shrinks, dense 16-hit bar 2 expands freely beyond the old 1.22x cap
  expect(natural[0][0].width).toBeLessThan(grid[0][0].width);
  expect(natural[0][1].width).toBeGreaterThan(grid[0][1].width * 1.22);
  // Early short row before a manual break stays well short of full-page width while giving the 16-hit bar real room
  expect(natural[0].reduce((sum, bar) => sum + bar.width, 0)).toBeLessThan(SCORE_SYSTEM_WIDTH - 60);
});

it("edits the score header in the dynamic preview and shows the saved metadata in PDF", () => {
  const song = performanceSong();
  const onMetadataChange = vi.fn();
  const { rerender } = render(<PerformanceModal lang="en" song={song} onMetadataChange={onMetadataChange} onClose={vi.fn()} />);
  const title = screen.getByRole("textbox", { name: "Score title" });
  fireEvent.change(title, { target: { value: " Rehearsal score " } });
  fireEvent.blur(title);
  expect(onMetadataChange).toHaveBeenCalledWith("scoreTitle", "Rehearsal score");
  rerender(<PerformanceModal lang="en" song={{ ...song, scoreTitle: "Rehearsal score" }} onMetadataChange={onMetadataChange} onClose={vi.fn()} />);
  fireEvent.click(button("PDF pages"));
  expect(screen.getByRole("heading", { name: "Rehearsal score", level: 1 })).toBeVisible();
});

it("packs four bar units, widens 32nd-note bars and respects a break inside the leading rest", () => {
  const song = performanceSong(9);
  song.grid[0][4 * 16] = CELL_GHOST_SECOND_32;
  song.grid[0][5 * 16] = 1;
  song.systemBreaks = [3, 7];
  const systems = buildScoreSystems(song, false);
  expect(systems.map((system) => system.map(({ startBar, endBar }) => [startBar + 1, endBar + 1]))).toEqual([
    [[1, 2]], [[3, 4], [5, 5], [6, 6]], [[7, 7], [8, 8], [9, 9]],
  ]);
  expect(systems[1][1].width).toBe(systems[1][2].width * 2);
  expect(systems[0][0].width).toBe(systems[1][2].width);
});

it("joins staves in one SVG and edits manual line breaks with Enter and Backspace", async () => {
  const song = performanceSong(6);
  song.grid[0][0] = 1;
  const onSystemBreakChange = vi.fn();
  const { rerender } = render(<PerformanceModal lang="en" song={song} initialBar={2}
    onSystemBreakChange={onSystemBreakChange} onClose={vi.fn()} />);
  expect(document.querySelectorAll(".wb-print-system svg")).toHaveLength(2);
  const firstSvg = document.querySelector(".wb-print-system svg")!;
  const staves = firstSvg.querySelectorAll(".vf-stave");
  expect(staves).toHaveLength(4);
  const lineEnds = (stave: Element) => stave.querySelector("path")?.getAttribute("d")?.match(/-?[\d.]+/g)?.map(Number);
  const firstLine = lineEnds(staves[0])!;
  const secondLine = lineEnds(staves[1])!;
  expect(firstLine[2]).toBe(secondLine[0]);
  expect(firstLine[3]).toBe(secondLine[1]);
  fireEvent.keyDown(button("Bar 3"), { key: "Enter" });
  expect(onSystemBreakChange).toHaveBeenLastCalledWith(2, true);

  rerender(<PerformanceModal lang="en" song={{ ...song, systemBreaks: [3] }} initialBar={2}
    onSystemBreakChange={onSystemBreakChange} onClose={vi.fn()} />);
  expect(document.querySelector(".wb-print-system svg")?.querySelectorAll(".vf-stave")).toHaveLength(2);
  expect(button("Bar 3")).toHaveFocus();
  fireEvent.click(button("Bar 4"));
  fireEvent.keyDown(button("Bar 4"), { key: "Backspace" });
  expect(onSystemBreakChange).toHaveBeenLastCalledWith(2, false);
});

afterEach(() => {
  vi.restoreAllMocks();
  delete window.drumaio;
});

it("checks AI settings before persisting and supports session-only credentials", async () => {
  const save = vi.fn();
  const close = vi.fn();
  window.drumaio = { writeAISettings: vi.fn().mockRejectedValue(new Error("Key store locked")) };
  render(
    <SettingsModal
      open
      initialTab="ai"
      lang="en"
      themeName="Light"
      drumKit="rock"
      drumVariants={{}}
      aiSettings={{ endpoint: "file:///tmp", model: "", key: "" }}
      aiProvider="api"
      updateState={{ status: "idle", currentVersion: "0.5.14", canInstall: false, loaded: true }}
      onChangeTheme={vi.fn()}
      onChangeLang={vi.fn()}
      onSelectDrumKit={vi.fn()}
      onSelectVariant={vi.fn()}
      onPreviewDrum={vi.fn()}
      onPreviewKitGroove={vi.fn()}
      onSaveAISettings={save}
      onUpdateStateChange={vi.fn()}
      onClose={close}
    />,
  );
  const endpoint = screen.getByLabelText("Endpoint URL");
  const model = screen.getByLabelText("Model");
  fireEvent.click(button("Save"));
  expect(await screen.findByText("HTTP(S) endpoint required")).toBeVisible();
  fireEvent.change(endpoint, { target: { value: settings.endpoint } });
  fireEvent.click(button("Save"));
  expect(await screen.findByText("Model name required")).toBeVisible();
  fireEvent.change(model, { target: { value: " vision " } });
  fireEvent.change(screen.getByLabelText("API Key"), { target: { value: settings.key } });
  fireEvent.click(button("Save"));
  expect(await screen.findByText("Key store locked")).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("switch", { name: "Save key with OS encryption" }));
  fireEvent.click(button("Save"));
  await waitFor(() => expect(save).toHaveBeenCalledWith(settings));
  expect(window.drumaio.writeAISettings).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
});

it("prompts unconfigured users to configure AI with usage guide, defaults videos to direct AI Vision, and asks before switching on omr_suggested", async () => {
  const calls = {
    onBusyChange: vi.fn(),
    onImported: vi.fn(async () => {}),
    onOMRStarted: vi.fn(),
    onSwitchToLocalOMR: vi.fn(async () => {}),
    onSaveSettings: vi.fn(),
    onClose: vi.fn(),
  };
  const analyze = vi.spyOn(studioApi, "analyzeAI")
    .mockRejectedValueOnce(new Error("Network offline"))
    .mockResolvedValueOnce({
      ok: true,
      strategy: "vision",
      complete: true,
      token: "candidate",
      bars: 2,
      bpm: 110,
      events: 7,
      warnings: ["Review bar 2"],
    })
    .mockResolvedValueOnce({
      ok: true,
      strategy: "omr_suggested",
      name: "ChartVideo",
      reason: "Clean scrolling drum chart",
    })
    .mockResolvedValueOnce({
      ok: true,
      strategy: "vision",
      complete: true,
      token: "video-candidate",
      bars: 4,
      bpm: 120,
      events: 16,
      hasAudio: true,
      sampling: { mode: "smart_dedup", candidateFrames: 48, distinctFrames: 6, selectedFrames: 6, maxFrames: 24, truncated: false },
      warnings: [],
    });
  const commit = vi.spyOn(studioApi, "importAICandidate")
    .mockRejectedValueOnce(new Error("Name in use"))
    .mockResolvedValueOnce({ ok: true, name: "New take" });

  // Unconfigured: immediately shows setup guide + Endpoint/Model/API Key fields
  const { rerender } = render(<AIImportModal lang="en" settings={{ ...settings, model: "" }} {...calls} />);
  expect(screen.getByText(/local ADT/i)).toBeVisible();
  expect(screen.getByText(/OMR/i)).toBeVisible();
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "vision" } });
  fireEvent.click(screen.getByRole("switch", { name: "Save key with OS encryption" }));
  fireEvent.click(button(/Save & Continue/i));
  await waitFor(() => expect(calls.onSaveSettings).toHaveBeenCalledWith({
    endpoint: settings.endpoint,
    model: "vision",
    key: settings.key,
  }));

  // Configured: shows active model + edit toggle, and supports vision analyze & import
  rerender(<AIImportModal lang="en" settings={settings} {...calls} />);
  expect(screen.getByText(settings.model)).toBeVisible();
  expect(button(/Edit AI Settings/i)).toBeVisible();

  const analyzeButton = button(/^Analyze$/i);
  const importButton = button(/import candidate/i);
  expect(importButton).toBeDisabled();
  fireEvent.click(analyzeButton);
  expect(screen.getByText("Choose a source file")).toBeVisible();
  const file = new File(["source"], "First take.png");
  fireEvent.change(screen.getByLabelText("Source File"), { target: { files: [file] } });
  fireEvent.click(analyzeButton);
  expect(await screen.findByText("Network offline")).toBeVisible();
  expect(importButton).toBeDisabled();
  fireEvent.click(analyzeButton);
  expect(await screen.findByText(/Awaiting human review/)).toBeVisible();
  expect(screen.getByText(/Review bar 2/)).toBeVisible();
  expect(analyze).toHaveBeenLastCalledWith(
    file,
    settings.endpoint,
    settings.model,
    settings.key,
    "",
    "auto",
    { signal: expect.any(AbortSignal) },
  );
  const title = screen.getByDisplayValue("First take");
  fireEvent.change(title, { target: { value: " " } });
  fireEvent.click(importButton);
  expect(screen.getByText("Enter a score name")).toBeVisible();
  fireEvent.change(title, { target: { value: " New take " } });
  fireEvent.click(importButton);
  expect(await screen.findByText("Name in use")).toBeVisible();
  fireEvent.click(importButton);
  await waitFor(() => expect(calls.onImported).toHaveBeenCalledWith("New take"));
  expect(commit).toHaveBeenLastCalledWith("New take", "candidate");
  expect(calls.onClose).toHaveBeenCalledTimes(1);

  // Video file: defaults to Let AI Decide ("auto"), and NEVER silently closes on omr_suggested
  const video = new File(["video"], "ChartVideo.mp4", { type: "video/mp4" });
  fireEvent.change(screen.getByLabelText("Source File"), { target: { files: [video] } });
  fireEvent.click(screen.getByRole("button", { name: /Let AI Decide/i }));
  fireEvent.click(analyzeButton);

  expect(await screen.findByText(/Clean scrolling drum chart/i)).toBeVisible();
  expect(analyze).toHaveBeenLastCalledWith(
    video,
    settings.endpoint,
    settings.model,
    settings.key,
    "New take",
    "auto",
    { signal: expect.any(AbortSignal) },
  );
  expect(calls.onOMRStarted).not.toHaveBeenCalled();
  expect(calls.onSwitchToLocalOMR).not.toHaveBeenCalled();
  expect(calls.onClose).toHaveBeenCalledTimes(1);

  // User can force direct AI Vision instead of adopting OMR suggestion
  fireEvent.click(button(/Force AI Transcription/i));
  await waitFor(() =>
    expect(analyze).toHaveBeenLastCalledWith(
      video,
      settings.endpoint,
      settings.model,
      settings.key,
      "New take",
      "vision",
      { signal: expect.any(AbortSignal) },
    ),
  );
  expect(await screen.findByText(/^Backing audio ready$/i)).toBeVisible();
  expect(screen.getByText(/^Keyframes 6 \/ 6$/i)).toBeVisible();

  // Or adopt the recommendation explicitly when shown again
  analyze.mockResolvedValueOnce({
    ok: true,
    strategy: "omr_suggested",
    name: "ChartVideo",
    reason: "Clean scrolling drum chart",
  });
  fireEvent.click(screen.getByRole("button", { name: /Let AI Decide/i }));
  fireEvent.click(analyzeButton);
  expect(await screen.findByText(/Clean scrolling drum chart/i)).toBeVisible();
  fireEvent.click(button(/Switch to Local OMR/i));
  await waitFor(() => expect(calls.onSwitchToLocalOMR).toHaveBeenCalledWith(video, "New take"));
  expect(calls.onClose).toHaveBeenCalledTimes(2);
});

it("saves update preferences, downloads updates, and reports a declined restart in SettingsModal", async () => {
  const available: UpdateState = { status: "available", currentVersion: "0.3.0", availableVersion: "0.4.0",
    canInstall: true, loaded: true, hasToken: true, autoCheck: false, autoDownload: false };
  const ready: UpdateState = { ...available, status: "ready" };
  const writeUpdateSettings = vi.fn(async () => available);
  const checkUpdates = vi.fn(async () => available);
  window.drumaio = {
    readUpdateState: async () => available, writeUpdateSettings, checkUpdates,
    downloadUpdate: vi.fn(async () => ready), installUpdate: vi.fn(async () => false),
    openUpdateRelease: vi.fn(async () => {}),
  };
  const onStateChange = vi.fn();
  const onClose = vi.fn();
  const settingsProps = {
    open: true,
    initialTab: "updates" as const,
    lang: "en" as const,
    themeName: "Light",
    drumKit: "rock" as const,
    drumVariants: {},
    aiSettings: { endpoint: "", model: "", key: "" },
    onChangeTheme: vi.fn(),
    onChangeLang: vi.fn(),
    onSelectDrumKit: vi.fn(),
    onSelectVariant: vi.fn(),
    onPreviewDrum: vi.fn(),
    onPreviewKitGroove: vi.fn(),
    onSaveAISettings: vi.fn(),
    onUpdateStateChange: onStateChange,
    onClose,
  };
  const view = render(<SettingsModal {...settingsProps} updateState={available} />);
  fireEvent.click(screen.getByRole("switch", { name: /Check at startup/ }));
  fireEvent.click(screen.getByRole("switch", { name: /Download automatically/ }));
  expect(screen.queryByLabelText(/token/i)).not.toBeInTheDocument();
  await waitFor(() => expect(writeUpdateSettings).toHaveBeenCalledTimes(2));
  expect(writeUpdateSettings).toHaveBeenLastCalledWith({
    autoCheck: true, autoDownload: true, clearToken: false, token: "", mirror: "auto",
  });
  fireEvent.click(button("Check for updates"));
  await waitFor(() => expect(checkUpdates).toHaveBeenCalledOnce());
  fireEvent.click(button("Release page"));
  expect(window.drumaio.openUpdateRelease).toHaveBeenCalledOnce();
  fireEvent.click(button("Download update"));
  await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith(ready));
  view.rerender(<SettingsModal {...settingsProps} updateState={{ ...available, status: "downloading", progress: 42 }} />);
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "42");
  expect(document.querySelector("#updateStatus")).toHaveTextContent("Downloading · 0.4.0 · 42%");
  expect(button("Check for updates")).toBeDisabled();
  view.rerender(<SettingsModal {...settingsProps} updateState={ready} />);
  expect(document.querySelector("#updateReadyBanner strong")).toHaveTextContent("Update ready · 0.4.0");
  fireEvent.click(button("Restart to update"));
  expect(await screen.findByText(/Restart declined/)).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
});

it("uses the drum sound catalog and selects a custom variant only after its upload succeeds", async () => {
  const initial = { sounds: { Kick: [
    { id: "", origin: "builtin" as const },
    { id: "kit:rock", origin: "builtin" as const },
    { id: "old.wav", origin: "user" as const },
  ] }, kits: ["rock", "unknown"] };
  const catalog = vi.spyOn(studioApi, "listSoundCatalog").mockResolvedValue(initial);
  const upload = vi.spyOn(studioApi, "uploadSound")
    .mockRejectedValueOnce(new Error("Unsupported sample"))
    .mockResolvedValueOnce({ ok: true, drum: "Kick", variant: "new.wav" });
  const onSelectVariant = vi.fn(), onPreviewDrum = vi.fn(), onResetKitVariants = vi.fn(), onPreviewKitGroove = vi.fn();
  const { container } = render(<DrumSoundsPanel lang="en" drums={["Kick"]} drumKit="rock"
    drumVariants={{ Kick: "old.wav" }} {...{ onSelectVariant, onPreviewDrum, onResetKitVariants, onPreviewKitGroove }} />);
  await act(async () => {});
  expect(screen.getByText("Mixed")).toBeVisible();
  fireEvent.click(button("Preview Kick"));
  fireEvent.click(button("Audition Kit"));
  fireEvent.click(button("Reset to Kit"));
  expect(onPreviewDrum).toHaveBeenCalledWith("Kick");
  expect(onResetKitVariants).toHaveBeenCalledOnce();
  expect(onPreviewKitGroove).toHaveBeenCalledOnce();
  const file = new File(["sample"], "new.wav");
  const input = container.querySelector("input[type='file']")!;
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByText("Unsupported sample")).toBeVisible();
  expect(onSelectVariant).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(onSelectVariant).toHaveBeenCalledWith("Kick", "new.wav"));
  expect(upload).toHaveBeenLastCalledWith("Kick", file);
  expect(catalog).toHaveBeenCalledTimes(2);
});

it("opens the selected original score image", () => {
  const close = vi.fn();
  render(<FullScoreModal lang="en" songName="Practice & fills" onClose={close} />);
  expect(screen.getByRole("img", { name: "Practice & fills" })).toHaveAttribute("src", "/api/fullscore?name=Practice%20%26%20fills");
});

it("exposes Library Backup inside SettingsModal without native checkboxes", async () => {
  vi.spyOn(studioApi, "listSoundCatalog").mockResolvedValue({ sounds: {}, kits: ["rock"] });
  vi.spyOn(studioApi, "restoreLibrary").mockResolvedValue({
    songs: ["Demo"],
    sampleCount: 1,
    conflicts: [],
    preferences: { theme: "Dracula" },
  });
  const onRestoreLibrary = vi.fn();
  render(
    <SettingsModal
      open
      initialTab="backup"
      lang="en"
      themeName="Light"
      drumKit="rock"
      drumVariants={{}}
      aiSettings={{ endpoint: "", model: "", key: "" }}
      updateState={{ status: "idle", currentVersion: "0.3.0", canInstall: false, loaded: true }}
      backupPreferences={{ theme: "Light" }}
      onRestoreLibrary={onRestoreLibrary}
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
  const download = screen.getByRole("link", { name: /Download library backup/ });
  expect(download).toHaveAttribute("href", expect.stringContaining("/api/library-backup"));
  const file = new File(["zip"], "backup.zip", { type: "application/zip" });
  const input = document.querySelector(".wb-settings-panel input[type='file']") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByText(/1 scores · 1 samples/)).toBeVisible();
  const visibleCheckboxes = [...document.querySelectorAll('.wb-settings-panel input[type="checkbox"]')].filter(
    (el) => el.getAttribute("aria-hidden") !== "true",
  );
  expect(visibleCheckboxes).toHaveLength(0);
  expect(document.querySelector(".wb-settings-panel [role='switch']")).toBeInTheDocument();
});

it("offers Export logs in Settings → Diagnostics, showing where logs live and what is included", async () => {
  const previous = (window as unknown as { drumaio?: unknown }).drumaio;
  const exportDiagnostics = vi.fn(async () => ({ canceled: false, path: "/users/me/Documents/drumaio-logs-2026-12-23.md", bytes: 2048 }));
  (window as unknown as { drumaio?: unknown }).drumaio = {
    readDiagnosticsInfo: async () => ({ logsDir: "/users/me/Library/Application Support/Drumaio Studio/logs", system: "app version: 0.5.4\n" }),
    exportDiagnostics,
  };
  try {
    render(
      <SettingsModal
        open
        initialTab="diagnostics"
        lang="en"
        themeName="Light"
        drumKit="rock"
        drumVariants={{}}
        aiSettings={{ endpoint: "", model: "", key: "" }}
        updateState={{ status: "idle", currentVersion: "0.5.4", canInstall: false, loaded: true }}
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
    expect(button("Export logs")).toBeInTheDocument();
    // Privacy is stated up front: the user should know what leaves the machine before clicking.
    expect(document.querySelector(".wb-settings-panel")).toHaveTextContent(/No song audio, API keys|never includes (song|audio)/i);
    await waitFor(() => expect(document.querySelector(".wb-settings-panel")).toHaveTextContent(/Drumaio Studio\/logs/));
    fireEvent.click(button("Export logs"));
    await waitFor(() => expect(exportDiagnostics).toHaveBeenCalledWith());
    expect(await screen.findByText(/drumaio-logs-2026-12-23\.md/)).toBeVisible();
  } finally {
    (window as unknown as { drumaio?: unknown }).drumaio = previous;
  }
});

it("tells the user when Export logs is unavailable outside the desktop app", () => {
  const previous = (window as unknown as { drumaio?: unknown }).drumaio;
  delete (window as unknown as { drumaio?: unknown }).drumaio;
  try {
    render(
      <SettingsModal
        open
        initialTab="diagnostics"
        lang="en"
        themeName="Light"
        drumKit="rock"
        drumVariants={{}}
        aiSettings={{ endpoint: "", model: "", key: "" }}
        updateState={{ status: "idle", currentVersion: "0.5.4", canInstall: false, loaded: true }}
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
    expect(button("Export logs")).toBeDisabled();
    expect(document.querySelector(".wb-settings-panel")).toHaveTextContent(/desktop app/i);
  } finally {
    (window as unknown as { drumaio?: unknown }).drumaio = previous;
  }
});

it("renders PracticeModal in grouped cards with switches, wheel pickers, and slider", () => {
  const song = performanceSong(4);
  const onApply = vi.fn();
  const onClose = vi.fn();
  render(
    <PracticeModal
      lang="en"
      song={song}
      practice={{ countIn: 0, metronome: false, clickLevel: 1 }}
      songs={[{ name: "Demo", bars: 4 }, { name: "SecondSong", bars: 8 }]}
      onApply={onApply}
      onBpmChange={vi.fn()}
      onClose={onClose}
    />,
  );

  // Grouped card sections
  expect(document.querySelectorAll(".wb-practice-card")).toHaveLength(3);

  // No visible native checkboxes, selects, or raw range inputs
  const visibleCheckboxes = [...document.querySelectorAll('.wb-practice-modal-body input[type="checkbox"]')].filter(
    (el) => el.getAttribute("aria-hidden") !== "true",
  );
  expect(visibleCheckboxes).toHaveLength(0);
  const nativeSelects = [...document.querySelectorAll(".wb-practice-modal-body select")].filter(
    (s) => !s.classList.contains("wb-wheel-native-proxy"),
  );
  expect(nativeSelects).toHaveLength(0);
  expect(document.querySelector(".wb-practice-modal-body .ui-slider-root")).toBeInTheDocument();
  expect(screen.getByRole("slider", { name: "Click volume" })).toBeInTheDocument();

  // Practice queue visible when loop is off; toggling Loop bar range switches to bar range & speed ladder
  expect(screen.getByText("Practice queue")).toBeVisible();
  fireEvent.click(screen.getByRole("switch", { name: "Loop bar range" }));
  expect(screen.queryByText("Practice queue")).not.toBeInTheDocument();
  expect(screen.getByLabelText("First bar")).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Loop speed ladder" })).toBeInTheDocument();

  // Toggling Playback metronome reveals clicks per beat, gap click, and beat accents
  fireEvent.click(screen.getByRole("switch", { name: "Playback metronome" }));
  expect(screen.getByText("Clicks per beat")).toBeVisible();
  expect(screen.getByText(/Gap click/)).toBeVisible();
  expect(screen.getByRole("group", { name: "Beat accents" })).toBeInTheDocument();

  // Apply commits updated settings and loop range [0, 3]
  fireEvent.click(button("Apply"));
  expect(onApply).toHaveBeenCalledWith(
    expect.objectContaining({ countIn: 0, metronome: true, clickLevel: 1 }),
    [0, 3],
  );
  expect(onClose).toHaveBeenCalledOnce();
});

it("exposes per-drum volume & color mix in DrumSoundsPanel, played-note cursor option, and concise Updates tab", () => {
  const onChangeDrumMix = vi.fn();
  const onCursorStepChange = vi.fn();
  vi.spyOn(studioApi, "listSoundCatalog").mockResolvedValue({
    kits: ["rock"],
    sounds: { Kick: [{ id: "kit:rock", origin: "builtin" }] },
  });

  // 1. DrumSoundsPanel: mute toggle & hover color swatch popover (no "Default" button text, icon-only reset)
  const soundsView = render(
    <DrumSoundsPanel
      lang="en"
      drums={["Kick"]}
      drumMix={{}}
      onSelectVariant={vi.fn()}
      onChangeDrumMix={onChangeDrumMix}
      onPreviewDrum={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Kick volume 100%" }));
  expect(onChangeDrumMix).toHaveBeenLastCalledWith({ Kick: { volume: 0, color: -1 } });
  const colorBtn = screen.getByRole("button", { name: "Set Kick color" });
  fireEvent.mouseEnter(colorBtn.closest(".wb-sound-color-wrap")!);
  expect(screen.getByRole("radiogroup", { name: "Kick preset colors" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Default" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Red" }));
  expect(onChangeDrumMix).toHaveBeenLastCalledWith({ Kick: { volume: 100, color: 3 } });
  soundsView.rerender(
    <DrumSoundsPanel
      lang="en"
      drums={["Kick"]}
      drumMix={{ Kick: { volume: 100, color: 3 } }}
      onSelectVariant={vi.fn()}
      onChangeDrumMix={onChangeDrumMix}
      onPreviewDrum={vi.fn()}
    />,
  );
  const resetMixBtn = screen.getByRole("button", { name: "Reset Mix & Colors" });
  expect(resetMixBtn.textContent).toBe("");
  expect(resetMixBtn.querySelector("svg")).toBeInTheDocument();
  soundsView.unmount();

  // 2. SettingsModal: General tab offers "Played notes" cursor step; Updates tab omits long CDN text and GitHub token
  const settingsView = render(
    <SettingsModal
      open
      initialTab="general"
      lang="en"
      themeName="Light"
      drumKit="rock"
      drumVariants={{}}
      drumMix={{}}
      cursorStep="sixteenth"
      onCursorStepChange={onCursorStepChange}
      aiSettings={{ endpoint: "", model: "", key: "" }}
      updateState={{ status: "idle", currentVersion: "0.4.1", canInstall: false, loaded: true }}
      onChangeTheme={vi.fn()}
      onChangeLang={vi.fn()}
      onSelectDrumKit={vi.fn()}
      onSelectVariant={vi.fn()}
      onChangeDrumMix={onChangeDrumMix}
      onPreviewDrum={vi.fn()}
      onPreviewKitGroove={vi.fn()}
      onSaveAISettings={vi.fn()}
      onUpdateStateChange={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /1\/16 note/ }));
  fireEvent.click(screen.getByRole("option", { name: "Played notes" }));
  expect(onCursorStepChange).toHaveBeenCalledWith("note");

  fireEvent.click(screen.getByRole("button", { name: /Updates/i }));
  expect(document.querySelector("#updateStatus")).toHaveTextContent("Not checked");
  expect(screen.queryByLabelText(/token/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/regional CDN/i)).not.toBeInTheDocument();

  // Ready update state renders prominent restart banner right at top of Updates tab
  settingsView.rerender(
    <SettingsModal
      open
      initialTab="updates"
      lang="en"
      themeName="Light"
      drumKit="rock"
      drumVariants={{}}
      drumMix={{}}
      cursorStep="note"
      onCursorStepChange={onCursorStepChange}
      aiSettings={{ endpoint: "", model: "", key: "" }}
      updateState={{ status: "ready", currentVersion: "0.4.2", availableVersion: "0.4.3", canInstall: true, loaded: true }}
      onChangeTheme={vi.fn()}
      onChangeLang={vi.fn()}
      onSelectDrumKit={vi.fn()}
      onSelectVariant={vi.fn()}
      onChangeDrumMix={onChangeDrumMix}
      onPreviewDrum={vi.fn()}
      onPreviewKitGroove={vi.fn()}
      onSaveAISettings={vi.fn()}
      onUpdateStateChange={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  expect(document.querySelector("#updateReadyBanner strong")).toHaveTextContent("Update ready · 0.4.3");
  expect(document.querySelector(".wb-settings-panel")?.textContent?.match(/0\.4\.3/g)).toHaveLength(1);
  expect(document.querySelector("#updateStatus")).toBeNull();
  expect(document.querySelector("#updateReadyBanner .wb-note")).toBeNull();
  expect(document.querySelector("#updateRestart")).toBeInTheDocument();
  expect(document.querySelector("#updateRestart")?.textContent).toBe("Restart to update");
  expect(document.querySelector("#updateCheck")?.textContent).toBe("Check for updates");

  // Chinese labels: manual "检测更新" and ready "重启更新" (without "保存")
  settingsView.rerender(
    <SettingsModal
      open
      initialTab="updates"
      lang="zh"
      themeName="Light"
      drumKit="rock"
      drumVariants={{}}
      drumMix={{}}
      cursorStep="note"
      onCursorStepChange={onCursorStepChange}
      aiSettings={{ endpoint: "", model: "", key: "" }}
      updateState={{ status: "ready", currentVersion: "0.4.3", availableVersion: "0.4.4", canInstall: true, loaded: true }}
      onChangeTheme={vi.fn()}
      onChangeLang={vi.fn()}
      onSelectDrumKit={vi.fn()}
      onSelectVariant={vi.fn()}
      onChangeDrumMix={onChangeDrumMix}
      onPreviewDrum={vi.fn()}
      onPreviewKitGroove={vi.fn()}
      onSaveAISettings={vi.fn()}
      onUpdateStateChange={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  expect(document.querySelector("#updateReadyBanner strong")).toHaveTextContent("更新已就绪 · 0.4.4");
  expect(document.querySelector(".wb-settings-panel")?.textContent?.match(/0\.4\.4/g)).toHaveLength(1);
  expect(document.querySelector("#updateRestart")?.textContent).toBe("重启更新");
  expect(document.querySelector("#updateCheck")?.textContent).toBe("检测更新");
  settingsView.unmount();
});

it("keeps performance score SVGs full-width with preserveAspectRatio=none, aligns grid cursor to noteheads, and clicks the nearest bar/cell accurately", () => {
  const song = performanceSong(4);
  song.drums = ["Hi-Hat Open", "Snare", "Kick"];
  song.grid = [Array(64).fill(0), Array(64).fill(0), Array(64).fill(0)];
  song.grid[0][4] = 1; // bar 1 beat 2 open hi-hat
  song.grid[1][16 + 4] = 1; // bar 2 beat 2 snare
  song.grid[2][48 + 0] = 1; // bar 4 beat 1 kick
  song.barBpm = { "2": 132 }; // triggers fitNotationHeight on this system
  const onPlayback = vi.fn();

  render(
    <PerformanceModal
      lang="en"
      song={song}
      naturalSpacing={false}
      initialBar={0}
      initialCell={0}
      onPlayback={onPlayback}
      onSystemBreakChange={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  const svg = document.querySelector(".wb-print-system svg") as SVGSVGElement;
  expect(svg).toBeInTheDocument();
  expect(svg.getAttribute("preserveAspectRatio")).toBe("xMinYMid meet");

  // Clicking bar 4 near beat 1 selects bar 4 (index 3) and updates the active bar indicator.
  const bar4Btn = document.querySelector('[data-performance-bar="3"]') as HTMLButtonElement;
  expect(bar4Btn).toBeInTheDocument();
  const hostDiv = svg.parentElement!;
  vi.spyOn(hostDiv, "getBoundingClientRect").mockReturnValue({
    left: 100,
    top: 0,
    right: 1180,
    bottom: 104,
    width: 1080,
    height: 104,
    x: 100,
    y: 0,
    toJSON: () => ({}),
  });
  // Bar 4 starts at x = 904 (noteStartX = 916, cell 0 center ≈ 924.06 -> clientX ≈ 940; cell 1 center ≈ 940.19 -> clientX ≈ 955).
  fireEvent.click(bar4Btn, { detail: 1, clientX: 940 });
  expect(bar4Btn).toHaveAttribute("aria-pressed", "true");
  expect((document.querySelector("#performanceBarIndex") as HTMLInputElement).value).toBe("4");

  const cursor = document.querySelector(".wb-performance-cursor") as HTMLSpanElement;
  const cell0LeftPct = Number.parseFloat(cursor.style.left);
  expect(cell0LeftPct).toBeCloseTo((924.0625 * 100) / SCORE_SYSTEM_WIDTH, 1);

  // Clicking cell 1's center advances cursor precisely to cell 1's notehead center.
  fireEvent.click(bar4Btn, { detail: 1, clientX: 955 });
  const cell1LeftPct = Number.parseFloat(cursor.style.left);
  expect(cell1LeftPct).toBeGreaterThan(cell0LeftPct + 1);
  expect(cell1LeftPct).toBeCloseTo((940.1875 * 100) / SCORE_SYSTEM_WIDTH, 1);
});

it("syncs every individual drum row (including prior kit and custom overrides) when switching the full drum kit", async () => {
  vi.spyOn(studioApi, "listSoundCatalog").mockResolvedValue({
    kits: ["rock", "jazz", "funk"],
    sounds: {
      Kick: [
        { id: "kit:rock", origin: "builtin" },
        { id: "kit:jazz", origin: "builtin" },
        { id: "kit:funk", origin: "builtin" },
        { id: "custom-kick.wav", origin: "user" },
      ],
      Snare: [
        { id: "kit:rock", origin: "builtin" },
        { id: "kit:jazz", origin: "builtin" },
        { id: "kit:funk", origin: "builtin" },
      ],
    },
  });

  function Harness() {
    const [kit, setKit] = useState<"rock" | "jazz" | "funk">("rock");
    const [variants, setVariants] = useState<Record<string, string>>({ Kick: "custom-kick.wav" });
    return (
      <DrumSoundsPanel
        lang="en"
        drums={["Kick", "Snare"]}
        drumKit={kit}
        drumVariants={variants}
        onSelectDrumKit={(next) => {
          setKit(next as "rock" | "jazz" | "funk");
          setVariants({});
        }}
        onResetKitVariants={() => setVariants({})}
        onSelectVariant={(drum, v) => setVariants((prev) => ({ ...prev, [drum]: v }))}
        onPreviewDrum={vi.fn()}
      />
    );
  }

  render(<Harness />);
  await act(async () => {});

  // Override Snare individually to Jazz while Kick already has custom-kick.wav
  fireEvent.change(document.querySelector("#drumVariant_Snare")!, { target: { value: "kit:jazz" } });
  expect((document.querySelector("#drumVariant_Snare") as HTMLSelectElement).value).toBe("kit:jazz");
  expect((document.querySelector("#drumVariant_Kick") as HTMLSelectElement).value).toBe("custom-kick.wav");
  expect(screen.getByText("Mixed")).toBeVisible();

  // Switch the full drum kit preset to Funk -> BOTH Kick (custom) and Snare (localSelected kit:jazz) sync to kit:funk
  fireEvent.change(document.querySelector("#drumKitSelect")!, { target: { value: "funk" } });
  expect((document.querySelector("#drumVariant_Kick") as HTMLSelectElement).value).toBe("kit:funk");
  expect((document.querySelector("#drumVariant_Snare") as HTMLSelectElement).value).toBe("kit:funk");
  expect(screen.queryByText("Mixed")).not.toBeInTheDocument();
});

it("buildScoreSystems only emits bpmChange engraving marks on actual tempo transitions", () => {
  const song = performanceSong(5);
  song.bpm = 118;
  song.grid = [Array.from({ length: 5 * 16 }, (_, i) => (i % 16 === 0 ? 1 : 0))];
  song.barBpm = { "2": 115.8, "3": 115.8, "4": 115.8 };
  const flat = buildScoreSystems(song, false).flat();
  expect(flat.map((m) => m.bpmChange)).toEqual([undefined, 115.8, undefined, undefined, 118]);
});

it("BackingOffsetModal triggers auto-align section tempo and displays before/after drift summary", async () => {
  const song = performanceSong(4);
  const onAutoAlignTempo = vi.fn(async () => ({
    segmentsCount: 6,
    beforeMaxDriftMs: 1273,
    afterMaxDriftMs: 75,
  }));
  render(
    <BackingOffsetModal
      lang="en"
      song={song}
      bar={0}
      starts={[0, 2, 4, 6, 8]}
      cells={[16, 16, 16, 16]}
      loadAudio={async () => null}
      onAutoAlignTempo={onAutoAlignTempo}
      onApply={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(button(/Auto-align section tempo/i));
  await waitFor(() => {
    expect(onAutoAlignTempo).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Aligned 6 tempo sections.*1273ms.*75ms/i)).toBeVisible();
  });
});

it("displays drum offset with flipped sign, preserves stored offsetMs on apply, and renders colored per-drum stem lanes", async () => {
  const song = { ...performanceSong(2), offsetMs: -1758, hasAudio: true };
  const onApply = vi.fn();
  const onClose = vi.fn();
  const kickBins = btoa(String.fromCharCode(...Uint8Array.from({ length: 200 }, (_, i) => (i % 20 === 0 ? 255 : 0))));
  const snareBins = btoa(String.fromCharCode(...Uint8Array.from({ length: 200 }, (_, i) => (i % 20 === 10 ? 220 : 0))));
  const fakeAudio = {
    sampleRate: 100,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(200),
  } as unknown as AudioBuffer;

  const { unmount } = render(
    <BackingOffsetModal
      lang="en"
      song={song}
      bar={0}
      starts={[0, 2, 4]}
      cells={[16, 16]}
      loadAudio={async () => fakeAudio}
      loadStemWaveforms={async () => ({
        name: song.name,
        binsPerSecond: 100,
        duration: 2,
        complete: false,
        stems: { kick: kickBins, snare: snareBins },
      })}
      onApply={onApply}
      onClose={onClose}
    />,
  );

  const input = screen.getByLabelText("Drum offset (ms)") as HTMLInputElement;
  expect(input.value).toBe("1758");
  const slider = screen.getByRole("slider", { name: "Drag waveform to adjust offset" });
  expect(slider).toHaveAttribute("aria-valuenow", "1758");

  await waitFor(() => {
    expect(document.querySelectorAll(".wb-offset-lane-path")).toHaveLength(2);
  });
  const lanePaths = Array.from(document.querySelectorAll(".wb-offset-lane-path"));
  const snareColor = DRUM_STEM_TRACKS.find((t) => t.id === "snare")!.color;
  const kickColor = DRUM_STEM_TRACKS.find((t) => t.id === "kick")!.color;
  expect(lanePaths.map((p) => p.getAttribute("stroke"))).toEqual([snareColor, kickColor]);

  fireEvent.click(button("Kick"));
  expect(document.querySelectorAll(".wb-offset-lane-path")).toHaveLength(1);
  expect(document.querySelector(".wb-offset-lane-path")!.getAttribute("stroke")).toBe(snareColor);

  fireEvent.keyDown(slider, { key: "ArrowRight" });
  expect(input.value).toBe("1759");
  fireEvent.click(button("Apply"));
  expect(onApply).toHaveBeenCalledWith(-1759, undefined);
  expect(onClose).toHaveBeenCalledOnce();
  unmount();
});

it("falls back from a silent drums stem to mix and switches waveforms via #offsetWaveformView", async () => {
  const song = { ...performanceSong(2), offsetMs: 0, hasAudio: true };
  const silentDrums = btoa(String.fromCharCode(...new Uint8Array(400)));
  const kickBins = btoa(String.fromCharCode(...Uint8Array.from({ length: 400 }, (_, i) => (i % 20 === 0 ? 255 : 0))));
  const snareBins = btoa(String.fromCharCode(...Uint8Array.from({ length: 400 }, (_, i) => (i % 20 === 10 ? 220 : 0))));
  const mixSamples = Float32Array.from({ length: 800 }, (_, i) => (i % 20 === 0 ? 0.8 : 0.05));
  const fakeAudio = {
    sampleRate: 100,
    numberOfChannels: 1,
    getChannelData: () => mixSamples,
  } as unknown as AudioBuffer;

  // 1. Only drums stem exists and is silent in the current bar -> defaults to mix, can switch to drums and see silent hint
  const first = render(
    <BackingOffsetModal
      lang="zh"
      song={song}
      bar={0}
      starts={[0, 2, 4]}
      cells={[16, 16]}
      loadAudio={async () => fakeAudio}
      loadStemWaveforms={async () => ({
        name: song.name,
        binsPerSecond: 100,
        duration: 4,
        complete: false,
        stems: { drums: silentDrums },
      })}
      onApply={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  const switcher = await waitFor(() => {
    const el = document.getElementById("offsetWaveformView") as HTMLSelectElement | null;
    expect(el).not.toBeNull();
    expect(el!.value).toBe("mix");
    return el!;
  });
  expect(screen.getByRole("button", { name: /切换波形轨道/ })).toBeInTheDocument();
  expect(Array.from(switcher.options).map((o) => o.value)).toEqual(["drums", "mix"]);
  expect(document.querySelector(".wb-offset-lane-path")?.getAttribute("data-stem")).toBe("mix");

  fireEvent.change(switcher, { target: { value: "drums" } });
  await waitFor(() => {
    expect(screen.getByText(/几乎静音/)).toBeVisible();
  });
  first.unmount();

  // 2. Per-drum stems exist -> top-right #offsetWaveformView switches between all-drums, individual stems, drums, and mix
  const second = render(
    <BackingOffsetModal
      lang="zh"
      song={song}
      bar={0}
      starts={[0, 2, 4]}
      cells={[16, 16]}
      loadAudio={async () => fakeAudio}
      loadStemWaveforms={async () => ({
        name: song.name,
        binsPerSecond: 100,
        duration: 4,
        complete: false,
        stems: { kick: kickBins, snare: snareBins, drums: silentDrums },
      })}
      onApply={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  const perDrumSwitcher = await waitFor(() => {
    const el = document.getElementById("offsetWaveformView") as HTMLSelectElement | null;
    expect(el).not.toBeNull();
    expect(el!.value).toBe("all-drums");
    return el!;
  });
  expect(Array.from(perDrumSwitcher.options).map((o) => o.value)).toEqual([
    "all-drums",
    "snare",
    "kick",
    "drums",
    "mix",
  ]);
  expect(document.querySelectorAll(".wb-offset-lane-path")).toHaveLength(2);

  fireEvent.change(perDrumSwitcher, { target: { value: "kick" } });
  expect(document.querySelectorAll(".wb-offset-lane-path")).toHaveLength(1);
  expect(document.querySelector(".wb-offset-lane-path")?.getAttribute("data-stem")).toBe("kick");

  fireEvent.change(perDrumSwitcher, { target: { value: "mix" } });
  expect(document.querySelectorAll(".wb-offset-lane-path")).toHaveLength(1);
  expect(document.querySelector(".wb-offset-lane-path")?.getAttribute("data-stem")).toBe("mix");
  second.unmount();
});

it("auto-jumps past empty intro bars to the first drum bar and lets users step bars or jump to first audible drums", async () => {
  const total = 6;
  const grid = [Array(total * 16).fill(0)];
  // First drum hit is on Bar 4 (0-based index 3)
  grid[0][3 * 16] = 1;
  const song: SongPayload = {
    ...performanceSong(total),
    bpm: 120,
    offsetMs: -3000,
    hasAudio: true,
    grid,
  };
  const starts = [0, 2, 4, 6, 8, 10, 12];
  const cells = [16, 16, 16, 16, 16, 16];
  // 100 bins/sec for 14s: silent 0..8s, audible drums 9..14s
  const bins = new Uint8Array(1400);
  for (let i = 900; i < 1400; i += 20) bins[i] = 255;
  const kickB64 = btoa(String.fromCharCode(...bins));
  const fakeAudio = {
    sampleRate: 100,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(1400),
  } as unknown as AudioBuffer;

  render(
    <BackingOffsetModal
      lang="zh"
      song={song}
      bar={0}
      starts={starts}
      cells={cells}
      loadAudio={async () => fakeAudio}
      loadStemWaveforms={async () => ({
        name: song.name,
        binsPerSecond: 100,
        duration: 14,
        complete: false,
        stems: { kick: kickB64 },
      })}
      onApply={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  // Automatically opened on Bar 4 instead of empty Bar 1
  expect(await screen.findByText("第 4 小节第一拍")).toBeVisible();
  await waitFor(() => {
    expect(document.querySelector(".wb-offset-lane-path")?.getAttribute("data-stem")).toBe("kick");
  });

  // Step back to Bar 1 -> silent notice + one-click jump button appear
  const prevBtn = screen.getByRole("button", { name: "上一小节" });
  fireEvent.click(prevBtn);
  fireEvent.click(prevBtn);
  fireEvent.click(prevBtn);
  expect(screen.getByText("第 1 小节第一拍")).toBeVisible();
  const jumpBtn = await screen.findByRole("button", { name: /跳到首个鼓声处/ });
  fireEvent.click(jumpBtn);
  expect(screen.getByText("第 4 小节第一拍")).toBeVisible();

  // Info icon beside "单独设置伴奏原始速度" does not toggle the checkbox
  const tempoCheckbox = screen.getByRole("switch", { name: "单独设置伴奏原始速度" });
  expect(tempoCheckbox).not.toBeChecked();
  const infoBtn = screen.getByRole("button", { name: "单独设置伴奏原始速度说明" });
  expect(infoBtn).toBeInTheDocument();
  fireEvent.click(infoBtn);
  expect(tempoCheckbox).not.toBeChecked();
});

it("aligns back button, adds Drum/BGM volume controls, auto-layout & bar BPM toggles, and unlocks AudioContext synchronously", async () => {
  localStorage.clear();
  const uiCss = readFileSync(resolve(process.cwd(), "web/src/workbench/styles/ui.css"), "utf8");
  const workbenchCss = readFileSync(resolve(process.cwd(), "web/src/workbench/styles/workbench.css"), "utf8");
  expect(uiCss.match(/\.ui-btn,\s*:where\(button\)\s*\{([^}]*)\}/)?.[1] ?? "").toMatch(/text-decoration:\s*none\s*;/);
  expect(workbenchCss.match(/\.wb-performance-backdrop\s*\{([^}]*)\}/)?.[1] ?? "").toMatch(/backdrop-filter:\s*none\s*;/);
  expect(workbenchCss.match(/\.wb-performance-modal\s+\.wb-performance-back\s*\{([^}]*)\}/)?.[1] ?? "").toMatch(/margin-inline-start:\s*-7px\s*;/);

  const onDrumVolChange = vi.fn();
  const onBgmVolChange = vi.fn();
  const song = { ...performanceSong(3), hasAudio: true, barBpm: { "2": 140, "3": 96 } };
  const mix = { rate: 1, drumVolume: 0.85, backingVolume: 0.7, kit: "rock" as const, variants: {} };
  const createdContexts: Array<{ state: string; resume: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }> = [];
  class FakeAudioContext {
    state = "suspended";
    resume = vi.fn(async () => { this.state = "running"; });
    close = vi.fn(async () => {});
    constructor() { createdContexts.push(this); }
  }
  const origAudioContext = globalThis.AudioContext;
  const origMediaRecorder = globalThis.MediaRecorder;
  const origCaptureStream = HTMLCanvasElement.prototype.captureStream;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  let resolveRecording!: (blob: Blob) => void;
  const deferredResult = new Promise<Blob>((resolve) => { resolveRecording = resolve; });
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("MediaRecorder", Object.assign(vi.fn(), { isTypeSupported: () => true }));
  HTMLCanvasElement.prototype.captureStream = vi.fn(() => ({ getTracks: () => [], getVideoTracks: () => [] }) as unknown as MediaStream);
  URL.createObjectURL = vi.fn(() => "blob:recorded-video");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(performanceRecording, "scoreVideoMimeType").mockReturnValue("video/mp4");
  const recordSpy = vi.spyOn(performanceRecording, "recordScoreVideo").mockResolvedValue({ stop: vi.fn(), result: deferredResult });

  try {
    const onClose = vi.fn();
    render(
      <PerformanceModal
        lang="en"
        song={song}
        mix={mix}
        onDrumVolChange={onDrumVolChange}
        onBgmVolChange={onBgmVolChange}
        onClose={onClose}
      />,
    );
    expect(document.querySelector(".wb-performance-backdrop")).toBeInTheDocument();
    expect(document.querySelector("#perfAutoLayoutBtn")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(document.querySelector("#perfAutoLayoutBtn")!);
    expect(document.querySelector(".wb-print-system")).toHaveAttribute("data-spacing", "natural");

    expect([...document.querySelectorAll(".vf-bpm-change")].map((el) => el.textContent)).toEqual(["♩ = 140", "♩ = 96"]);
    fireEvent.click(button("Bar BPM"));
    expect(document.querySelectorAll(".vf-bpm-change")).toHaveLength(0);

    fireEvent.click(button("Mute drums"));
    expect(onDrumVolChange).toHaveBeenCalledWith(0);
    fireEvent.click(button("Backing track volume 70%"));
    expect(onBgmVolChange).toHaveBeenCalledWith(0.8);

    fireEvent.click(button("Start recording"));
    expect(createdContexts).toHaveLength(1);
    expect(createdContexts[0].resume).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(recordSpy).toHaveBeenCalledWith(expect.objectContaining({ audioContext: createdContexts[0] })));

    await act(async () => { resolveRecording(new Blob(["mp4"], { type: "video/mp4" })); });
    expect(await screen.findByLabelText("Recorded video")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Back to score" })).not.toBeInTheDocument();

    fireEvent.click(document.querySelector(".wb-performance-back")!);
    expect(screen.queryByLabelText("Recorded video")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector(".wb-performance-back")!);
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    vi.stubGlobal("AudioContext", origAudioContext);
    vi.stubGlobal("MediaRecorder", origMediaRecorder);
    HTMLCanvasElement.prototype.captureStream = origCaptureStream;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    localStorage.clear();
  }
});

it("AIImportModal supports cancelling in-flight analysis and replacing an existing stored PDF song", async () => {
  const aiSettings = { endpoint: "https://example.invalid/v1/chat/completions", model: "vision", key: "k" };
  let abortedSignal: AbortSignal | undefined;
  vi.spyOn(studioApi, "analyzeExistingSourceAI").mockImplementationOnce((_s, _e, _m, _k, _n, opts) => {
    abortedSignal = opts?.signal;
    return new Promise((_resolve, reject) => {
      opts?.signal?.addEventListener("abort", () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      });
    });
  }).mockResolvedValueOnce({
    ok: true,
    strategy: "vision",
    token: "pdf-tok",
    bars: 1,
    bpm: 120,
    events: 2,
    warnings: [],
  });
  const importSpy = vi.spyOn(studioApi, "importAICandidate").mockResolvedValue({ ok: true, name: "faint" });

  render(
    <AIImportModal
      lang="zh"
      settings={aiSettings}
      initialSourceSong="faint"
      initialScoreName="faint"
      initialForceVision
      onBusyChange={vi.fn()}
      onImported={vi.fn(async () => {})}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(button(/开始分析|分析/));
  await waitFor(() => expect(document.querySelector("#aiCancelBtn")).toBeInTheDocument());
  fireEvent.click(document.querySelector("#aiCancelBtn")!);
  expect(abortedSignal?.aborted).toBe(true);
  expect(await screen.findByText(/已取消 AI 识谱分析/)).toBeVisible();

  fireEvent.click(button(/开始分析|分析/));
  fireEvent.click(await waitFor(() => button(/导入候选|导入/)));
  await waitFor(() => expect(importSpy).toHaveBeenCalledWith("faint", "pdf-tok", true));
});

it("reuses Agent local CLI settings in AIImportModal and syncs edits in SettingsModal AI tab", async () => {
  const agentSettings = {
    provider: "local-cli" as const,
    endpoint: "",
    model: "",
    hasKey: false,
    cliPreset: "codex" as const,
    cliCommand: "",
    cliArgs: "",
    cliModel: "",
    cliEffort: "",
    mcpEnabled: true,
    activeSkills: [],
  };
  const detectedClis = [
    { id: "codex", available: true, command: "C:\\bin\\codex.exe" },
    { id: "claude", available: true, command: "C:\\npm\\claude.cmd" },
  ];
  const analyze = vi.spyOn(studioApi, "analyzeAI").mockResolvedValue({
    ok: true,
    strategy: "vision",
    token: "cli-tok",
    bars: 2,
    bpm: 120,
    events: 4,
    warnings: [],
  });
  const onSaveCliSettings = vi.fn(async (patch) => ({ ...agentSettings, ...patch }));
  const onSaveAIProvider = vi.fn();
  const onOpenAISettings = vi.fn();

  const { unmount } = render(
    <AIImportModal
      lang="en"
      settings={{ endpoint: "", model: "", key: "" }}
      agentSettings={agentSettings}
      detectedClis={detectedClis}
      onOpenAISettings={onOpenAISettings}
      onSaveAIProvider={onSaveAIProvider}
      onSaveCliSettings={onSaveCliSettings}
      onBusyChange={vi.fn()}
      onImported={vi.fn(async () => {})}
      onClose={vi.fn()}
    />,
  );

  // Ready immediately with reused Codex CLI badge and no redundant parenthetical label
  expect(screen.getByText("Codex CLI")).toBeVisible();
  expect(screen.queryByText(/Shared with Agent|复用 Agent 工坊/i)).not.toBeInTheDocument();
  fireEvent.click(button(/Edit AI Settings/i));
  expect(onOpenAISettings).toHaveBeenCalledTimes(1);
  const file = new File(["pdf"], "take.pdf", { type: "application/pdf" });
  fireEvent.change(screen.getByLabelText("Source File"), { target: { files: [file] } });
  fireEvent.click(button(/^Analyze$/i));
  await waitFor(() =>
    expect(analyze).toHaveBeenCalledWith(
      file,
      "",
      "",
      "",
      "",
      "auto",
      {
        signal: expect.any(AbortSignal),
        provider: "local-cli",
        cliPreset: "codex",
        cliCommand: "",
        cliArgs: "",
        cliModel: "",
        cliEffort: "",
      },
    ),
  );
  unmount();

  // SettingsModal AI tab supports Local CLI sync without native visible selects or checkboxes
  render(
    <SettingsModal
      open
      initialTab="ai"
      lang="en"
      themeName="Light"
      drumKit="rock"
      drumVariants={{}}
      aiSettings={{ endpoint: "", model: "", key: "" }}
      aiProvider="local-cli"
      agentSettings={agentSettings}
      detectedClis={detectedClis}
      updateState={{ status: "idle", currentVersion: "0.5.1", canInstall: false, loaded: true }}
      onChangeTheme={vi.fn()}
      onChangeLang={vi.fn()}
      onSelectDrumKit={vi.fn()}
      onResetKitVariants={vi.fn()}
      onSelectVariant={vi.fn()}
      onPreviewDrum={vi.fn()}
      onPreviewKitGroove={vi.fn()}
      onSaveAISettings={vi.fn()}
      onSaveAIProvider={onSaveAIProvider}
      onSaveCliSettings={onSaveCliSettings}
      onUpdateStateChange={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  const settingsModal = document.querySelector("#desktopSettingsModal") as HTMLElement;
  const nonProxySelects = Array.from(settingsModal.querySelectorAll("select")).filter(
    (el) => !el.classList.contains("wb-wheel-native-proxy"),
  );
  expect(nonProxySelects).toHaveLength(0);
  expect(settingsModal.querySelectorAll('input[type="checkbox"]:not([aria-hidden="true"])')).toHaveLength(0);

  fireEvent.click(button("Save"));
  await waitFor(() =>
    expect(onSaveCliSettings).toHaveBeenCalledWith(
      expect.objectContaining({ cliPreset: "codex" }),
    ),
  );
  expect(onSaveAIProvider).toHaveBeenCalledWith("local-cli");
});

it("snaps the performance score cursor to integer 16th-note positions in both grid and natural modes when cursorStep is sixteenth", () => {
  const song = performanceSong(1);
  song.drums = ["Hi-Hat Closed", "Snare", "Kick"];
  song.grid = [Array(16).fill(1), Array(16).fill(0), Array(16).fill(0)];
  song.grid[1][4] = 1;
  song.grid[2][0] = 1;

  for (const naturalSpacing of [false, true]) {
    const measures = buildScoreSystems(song, naturalSpacing, true, true)[0];
    let liveCell = 4;
    const readPosition = () => ({ bar: 0, cell: liveCell });
    const view = render(
      <PerformanceScoreSystem
        lang="en"
        measures={measures}
        drums={song.drums}
        naturalSpacing={naturalSpacing}
        selectedBar={0}
        readPosition={readPosition}
        cursorStep="sixteenth"
      />,
    );
    const cursor = view.container.querySelector(".wb-performance-cursor") as HTMLSpanElement;
    expect(cursor).toBeInTheDocument();
    const cell4Left = cursor.style.left;

    // A fractional playhead between 16th notes (4.75) must stay locked on cell 4's notehead.
    liveCell = 4.75;
    view.rerender(
      <PerformanceScoreSystem
        lang="en"
        measures={measures}
        drums={song.drums}
        naturalSpacing={naturalSpacing}
        selectedBar={0}
        readPosition={() => ({ bar: 0, cell: liveCell })}
        cursorStep="sixteenth"
      />,
    );
    expect(cursor.style.left).toBe(cell4Left);

    // Crossing into cell 5 advances to cell 5's position.
    liveCell = 5.05;
    view.rerender(
      <PerformanceScoreSystem
        lang="en"
        measures={measures}
        drums={song.drums}
        naturalSpacing={naturalSpacing}
        selectedBar={0}
        readPosition={() => ({ bar: 0, cell: liveCell })}
        cursorStep="sixteenth"
      />,
    );
    expect(Number.parseFloat(cursor.style.left)).toBeGreaterThan(Number.parseFloat(cell4Left));
    view.unmount();
  }
});
