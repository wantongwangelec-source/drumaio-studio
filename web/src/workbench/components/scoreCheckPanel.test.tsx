import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CellState } from "../../drummer-shared/types/pattern";
import { renderScoreSystem } from "../../drummer-shared/utils/vexflowRenderer";
import { buildSavePayload, studioApi, type SongPayload } from "../api/client";
import { applyScoreEdits, applySections, type ScoreCheckResult } from "../editor/scoreTools";
import { buildScoreSystems } from "../utils/scoreSystems";
import { keepAsWritten } from "../editor/audioReview";
import { deleteBarAt, insertBarAfter } from "../editor/history";
import { DEFAULT_PLAYER } from "../editor/player";
import { ScoreCheckPanel } from "./ScoreCheckPanel";

const DRUMS = ["Crash 1", "Hi-Hat Closed", "Snare", "Kick"];
function song(overrides: Partial<SongPayload> = {}): SongPayload {
  return {
    name: "S", drums: DRUMS, grid: DRUMS.map(() => Array<CellState>(64).fill(0)), total: 4, ts: 4, meter: [4, 4],
    cellsPerBar: 16, bpm: 120, offsetMs: 0, barBpm: {}, bars: [1, 2, 3, 4].map((bar) => ({ bar, imgBar: 0 })),
    dynamics: [], systemBreaks: [], hasAudio: true, hasVideo: false, hasFullScore: false, warnings: [],
    scoreTitle: "", subtitle: "", author: "", ...overrides,
  };
}
const result: ScoreCheckResult = {
  ok: true, summary: { error: 1, warning: 1, info: 1 }, truncated: false,
  findings: [
    { id: "hands:1:0/1", code: "hands", severity: "error", bar: 1, q: "0/1", cell: 0, drums: ["Hi-Hat Closed", "Snare"],
      message: { zh: "三只手", en: "Three hands" }, fix: { cells: [{ barIndex: 0, drum: "Hi-Hat Closed", cell: 0, state: 0 }], techniques: [] } },
    { id: "timeline:2:1/1", code: "timeline", severity: "warning", bar: 2, q: "3/2", cell: 6, drums: [],
      message: { zh: "让位", en: "Yield" }, fix: { cells: [{ barIndex: 1, drum: "Hi-Hat Closed", cell: 6, state: 0 }], techniques: [] } },
    { id: "variation:3:5/3", code: "variation", severity: "info", bar: 3, q: "5/3", drums: [], message: { zh: "差异", en: "Differs" } },
  ],
  structure: {
    sections: [
      { mark: "A", startBar: 1, endBar: 2, startSec: 0, timeline: "Hi-Hat Closed", bpm: 120, silent: false },
      { mark: "B", startBar: 3, endBar: 4, startSec: 64, timeline: null, bpm: 120, silent: true },
    ],
    fills: [{ bar: 2, beat: 3, drums: ["Snare"], landing: null }],
  },
  kit: { pieces: { Snare: 4 }, toms: 0 }, layers: {},
};
const handlers = () => ({
  onListenFocus: vi.fn(), onPlayRate: vi.fn(), onJump: vi.fn(), onAudition: vi.fn(), onEdit: vi.fn(), onKeep: vi.fn(), onCompareBeat: vi.fn(), onRunLevel: vi.fn(), onRestoreVersion: vi.fn(),
  onSections: vi.fn(), onLayer: vi.fn(), onLayerSolo: vi.fn(), onLayerDone: vi.fn(), onPlayer: vi.fn(), onMark: vi.fn(), onOffset: vi.fn(), onSeparate: vi.fn(), onClose: vi.fn(),
});
const panel = (h: ReturnType<typeof handlers>, s = song(), extra: Partial<React.ComponentProps<typeof ScoreCheckPanel>> = {}) =>
  <ScoreCheckPanel lang="en" song={s} selectedBar={1} selectedCell={9} playRate={1} listenFocus="" layer="" layerSolo={false} versions={[{ version: "before-arrange", savedAt: 1 }, { version: "arrange", savedAt: 2 }]} runningLevel={null} player={DEFAULT_PLAYER} {...h} {...extra} />;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(studioApi, "checkScore").mockResolvedValue(result);
  vi.spyOn(studioApi, "stemStatus").mockResolvedValue({ stems: ["snare"] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("lists findings, jumps to the stroke and fixes one or all errors without touching notes marked as information", async () => {
  const h = handlers();
  render(panel(h));
  await screen.findByText("Three hands");
  expect(screen.getByText("Unplayable 1 · Check 1 · Note 1")).toBeTruthy();
  expect(screen.getByText("beat 2 &")).toBeTruthy();
  expect(screen.getByText("beat 2 + 2/3")).toBeTruthy();
  fireEvent.click(screen.getByText("#2"));
  expect(h.onJump).toHaveBeenCalledWith(1, 6, undefined);
  fireEvent.click(screen.getAllByText("Fix")[0]);
  expect(h.onEdit).toHaveBeenLastCalledWith({ cells: result.findings[0].fix!.cells, techniques: [] });
  fireEvent.click(screen.getByText("Fix 2"));
  expect(h.onEdit.mock.lastCall![0].cells).toHaveLength(2);
});

it("rechecks the edited score and drops a late answer for the previous one", async () => {
  let finishOld!: (r: ScoreCheckResult) => void;
  vi.mocked(studioApi.checkScore)
    .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
    .mockResolvedValue({ ...result, findings: [], summary: { error: 0, warning: 0, info: 0 } });
  const h = handlers();
  const view = render(panel(h));
  await waitFor(() => expect(studioApi.checkScore).toHaveBeenCalledTimes(1));
  view.rerender(panel(h, song({ bpm: 90 })));
  await screen.findByText("No limb conflicts found");
  finishOld(result);
  await Promise.resolve();
  expect(screen.queryByText("Three hands")).toBeNull();
});

it("names sections and shows fills", async () => {
  const h = handlers();
  render(panel(h, song({ sectionMarks: { "1": "Intro" } })));
  await screen.findByText("Three hands");
  fireEvent.click(screen.getByRole("tab", { name: "Score" }));
  fireEvent.click(screen.getByRole("button", { name: "Structure" }));
  const input = await screen.findByLabelText("Section name at bar 3");
  expect((screen.getByLabelText("Section name at bar 1") as HTMLInputElement).value).toBe("Intro");
  fireEvent.change(input, { target: { value: " Chorus " } });
  fireEvent.blur(input);
  expect(h.onMark).toHaveBeenCalledWith(3, "Chorus");
  expect(screen.getByText("→ no crash")).toBeTruthy();
  fireEvent.click(screen.getByText("Add marks and system breaks"));
  expect(h.onSections).toHaveBeenCalledWith(result.structure.sections);
});

it("offers separation when stems are missing, then shows evidence and alignment", async () => {
  const h = handlers();
  vi.spyOn(studioApi, "checkScoreAudio").mockRejectedValueOnce(new Error("Separate the drums first")).mockResolvedValue({
    ok: true, families: { snare: { matched: 7, written: 8, missing: [{ bar: 4, cell: 6, sec: 7 }], extra: [] } },
    timing: { medianMs: 30, driftMs: 1, strokes: 7, suggestedOffsetMs: -530 },
  });
  render(panel(h));
  fireEvent.click(screen.getByRole("tab", { name: "Listen" }));
  fireEvent.click(await screen.findByText("Kick"));
  expect(h.onListenFocus).toHaveBeenCalledWith("kick");
  fireEvent.click(screen.getByText("Loop #2"));
  expect(h.onAudition).toHaveBeenCalledWith(1);
  fireEvent.click(screen.getByText("Compare drum stems"));
  await screen.findByText("Separate the drums first");
  fireEvent.click(screen.getByText("Separate drums"));
  expect(h.onSeparate).toHaveBeenCalled();
  fireEvent.click(screen.getByText("Compare drum stems"));
  await screen.findByText("Overall 30 ms, drift 1 ms");
  fireEvent.click(screen.getByText("#4"));
  expect(h.onJump).toHaveBeenCalledWith(3, 6, undefined);
  fireEvent.click(screen.getByText("Align"));
  expect(h.onOffset).toHaveBeenCalledWith(-530);
});

it("previews sticking and an easier version before writing either", async () => {
  const h = handlers();
  const edits = [{ barIndex: 1, drum: "Snare", cell: 0, hand: "R" }];
  vi.spyOn(studioApi, "suggestSticking").mockResolvedValue({ ok: true, playable: true, unplayableBars: [], edits });
  vi.spyOn(studioApi, "simplifyScore").mockResolvedValue({
    ok: true, cells: [{ barIndex: 0, drum: "Snare", cell: 1, state: 0 }], tupletHits: [], counts: { ghosts: 1 },
  });
  render(panel(h));
  fireEvent.click(screen.getByRole("tab", { name: "Arrange" }));
  fireEvent.click(await screen.findByText("Suggest"));
  expect(studioApi.suggestSticking).toHaveBeenCalledWith(expect.anything(), 2, 2, DEFAULT_PLAYER);
  fireEvent.click((await screen.findAllByText("Apply"))[0]);
  expect(h.onEdit).toHaveBeenLastCalledWith({ sticking: edits });
  fireEvent.click(screen.getByLabelText("Remove ghost notes"));
  fireEvent.click(screen.getByText("Preview"));
  await screen.findByText("1 change");
  fireEvent.click(document.getElementById("applyEasier")!);
  expect(h.onEdit.mock.lastCall![0].cells).toHaveLength(1);
});

it("applies tool edits immutably, including tuplet strokes", () => {
  const before = song();
  before.grid[2][4] = 2;
  before.bars[1].tuplets = [{ start: 0, len: 4, count: 3, hits: [
    { slot: 0, drums: { Snare: 2 } }, { slot: 1, drums: { Snare: 1 }, graceDrums: ["Snare"] }] }];
  const copy = structuredClone(before);
  const after = applyScoreEdits(before, {
    cells: [{ barIndex: 0, drum: "Snare", cell: 4, state: 0 }, { barIndex: 1, drum: "Snare", cell: 1, state: 1 }],
    tupletHits: [{ barIndex: 1, tupletIndex: 0, slot: 0, drum: "Snare", kind: 0 },
      { barIndex: 1, tupletIndex: 0, slot: 1, drum: "Snare", kind: 1, grace: false }],
    sticking: [{ barIndex: 1, tupletIndex: 0, slot: 1, drum: "Snare", hand: "L" }],
  });
  expect(before).toEqual(copy);
  expect(after.grid[2][4]).toBe(0);
  expect(after.grid[2][17]).toBe(0); // Covered by the tuplet
  expect(after.bars[1].tuplets![0].hits).toEqual([{ slot: 1, drums: { Snare: 1 }, sticking: { Snare: "L" } }]);
});

it("keeps user section names and engraves marks with the bar", () => {
  const marked = applySections(song({ sectionMarks: { "3": "Chorus" } }), result.structure.sections, true);
  expect(marked.sectionMarks).toEqual({ "1": "A", "3": "Chorus" });
  expect(marked.systemBreaks).toEqual([3]);
  expect(buildSavePayload(marked).sectionMarks).toEqual(marked.sectionMarks);
  marked.grid[2][4] = 1;
  const systems = buildScoreSystems(marked, false);
  expect(systems.map((s) => s[0].sectionMark)).toEqual(["A", "Chorus"]);
  const host = document.createElement("div");
  renderScoreSystem(host, systems[1], DRUMS, { width: 1188, height: 160, spacingMode: "grid" });
  expect(host.querySelector(".vf-section-mark")?.textContent).toBe("Chorus");
  expect(host.querySelector(".vf-section-mark-box")).toBeTruthy();
});

it("walks through layers and adapts the check to the drummer", async () => {
  const h = handlers();
  const s = song({ layerReview: { skeleton: "old" } });
  s.grid[3][0] = 1;
  render(panel(h, s));
  fireEvent.click(screen.getByRole("tab", { name: "Score" }));
  fireEvent.click(screen.getByRole("button", { name: "Layers" }));
  fireEvent.click(await screen.findByText("Timeline"));
  expect(h.onLayer).toHaveBeenCalledWith("timeline");
  expect(screen.getByText("Needs recheck")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Kick & snare changed since review/i }));
  expect(h.onLayerDone).toHaveBeenCalledWith("skeleton", true);
  fireEvent.click(screen.getByRole("button", { name: "Playability" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Double pedal" }));
  expect(h.onPlayer).toHaveBeenCalledWith({ ...DEFAULT_PLAYER, doublePedal: false });
  fireEvent.click(screen.getByRole("button", { name: "Tom 2" }));
  expect(h.onPlayer.mock.lastCall![0].missing).toEqual(["Tom 2"]);
});

it("loops a beat, draws the spectrogram, compares tone and finds a known groove", async () => {
  const h = handlers();
  vi.spyOn(studioApi, "spectrogram").mockResolvedValue({ ok: true, dataBase64: "QQ==", mimeType: "image/png", startSec: 0, endSec: 2, stem: "snare" });
  vi.spyOn(studioApi, "compareTimbre").mockResolvedValue({ ok: true, voices: { Snare: { strokes: 9,
    typical: { brightHz: 1, ringMs: 1, focus: 1 }, unlike: [{ bar: 3, cell: 4, sec: 5, why: ["shorter", "brighter"], brightHz: 1, ringMs: 1, focus: 1 }] } } });
  vi.spyOn(studioApi, "matchGroove").mockResolvedValue({ ok: true, bar: 2, matches: [
    { id: "x", name: "Basic Rock", pack: "Rock", patternBar: 1, bpm: 100, score: 0.9, missing: [{ drum: "Kick", q: "5/2" }], extra: [] }] });
  render(panel(h));
  fireEvent.click(screen.getByRole("tab", { name: "Listen" }));
  fireEvent.click(await screen.findByText("Loop beat 3"));
  expect(h.onAudition).toHaveBeenCalledWith(1, [8, 4]);
  const trackTabs = await screen.findByRole("tablist", { name: "Spectrogram track" });
  const snareTab = await within(trackTabs).findByRole("tab", { name: "Snare" });
  fireEvent.click(snareTab);
  await screen.findByAltText(/Spectrogram of bar 2/);
  fireEvent.click(screen.getByLabelText("Enlarge spectrogram"));
  await screen.findByText("Bar 2 spectrogram");
  fireEvent.click(screen.getByLabelText("Close", { selector: ".wb-lightbox-card button" }));
  expect(studioApi.spectrogram).toHaveBeenCalledWith(expect.anything(), 2, 2, "snare");
  fireEvent.click(document.getElementById("compareTimbre")!);
  await screen.findByText("shorter, brighter");
  fireEvent.click(screen.getByRole("tab", { name: "Arrange" }));
  fireEvent.click(await screen.findByText("Find for #2–2"));
  await screen.findByText("Basic Rock");
  expect(screen.getByText(/It adds: Kick beat 3 &/)).toBeTruthy();
});

it("reviews disputed strokes one by one, best supported first, and remembers the ones kept", async () => {
  const h = handlers();
  const ghost = (bar: number) => ({ bar, cell: 9, sec: bar, drum: "Snare", state: 2, repeats: 3, second: true, strength: 0.4 });
  vi.spyOn(studioApi, "checkScoreAudio").mockResolvedValue({ ok: true, secondListener: true, timing: { medianMs: 0, driftMs: 0, strokes: 9 },
    families: { snare: { matched: 9, written: 10, missing: [{ bar: 4, cell: 2, sec: 9, drum: "Snare", state: 1, repeats: 1, second: false }, ghost(1), ghost(2), ghost(3)],
      extra: [{ bar: 1, cell: 4, sec: 1, drum: "Snare", second: true }] } } });
  const s = song();
  s.grid[2][4] = 1;
  const view = render(panel(h, s));
  fireEvent.click(screen.getByRole("tab", { name: "Listen" }));
  fireEvent.click(await screen.findByText("Compare drum stems"));
  await screen.findByText("1/5");
  expect(screen.getByText(/The detector agrees. The same place in 3 bars/)).toBeTruthy();
  await waitFor(() => { fireEvent.click(screen.getByText("Hear recording")); expect(h.onCompareBeat).toHaveBeenLastCalledWith(0, 9, "recording", "snare"); });
  fireEvent.click(screen.getByText("Add"));
  expect(h.onEdit).toHaveBeenLastCalledWith({ cells: [{ barIndex: 0, drum: "Snare", cell: 9, state: 2 }] });
  fireEvent.click(screen.getByText("Add all 3 like this"));
  expect(h.onEdit.mock.lastCall![0].cells).toHaveLength(3);
  fireEvent.click(screen.getByText("Keep chart"));
  const kept = keepAsWritten(s, h.onKeep.mock.lastCall![0]);
  view.rerender(panel(h, kept));
  await screen.findByText("1/4");
  fireEvent.click(screen.getByLabelText("Previous"));
  await screen.findByText(/The detector disagrees/);
});

it("moves judgements with their bar and drops those of a deleted bar", () => {
  const review = { "missing:Snare:2:9": "kept", "extra:Hi-Hat Closed:3:0": "kept" } as const;
  const s = song({ audioReview: review });
  expect(insertBarAfter(s, 0).audioReview).toEqual({ "missing:Snare:3:9": "kept", "extra:Hi-Hat Closed:4:0": "kept" });
  expect(deleteBarAt(s, 1).audioReview).toEqual({ "extra:Hi-Hat Closed:2:0": "kept" });
});

it("shows the comparison at once and adds the detector's opinion later", async () => {
  const result = (second?: boolean) => ({ ok: true, ...(second === undefined ? { secondPending: true } : { secondListener: true }), timing: { medianMs: 0, driftMs: 0, strokes: 9 },
    families: { snare: { matched: 9, written: 9, extra: [], missing: [{ bar: 2, cell: 9, sec: 1, drum: "Snare", state: 2, repeats: 1, ...(second === undefined ? {} : { second }) }] } } });
  const api = vi.spyOn(studioApi, "checkScoreAudio").mockResolvedValueOnce(result()).mockResolvedValueOnce(result(true));
  render(panel(handlers()));
  fireEvent.click(screen.getByRole("tab", { name: "Listen" }));
  fireEvent.click(await screen.findByText("Compare drum stems"));
  await screen.findByText(/The detector is loading/);
  expect(screen.getByText("1/1")).toBeTruthy();
  await screen.findByText(/The detector agrees/, {}, { timeout: 6000 });
  expect(api).toHaveBeenCalledTimes(2);
}, 10000);

it("offers three levels, takes machine changes back exactly, and starts or reverts an Agent level", async () => {
  const h = handlers();
  const s = song({ source: "adt", machineReview: { changes: [
    { bar: 1, cell: 0, drum: "Hi-Hat Closed", from: 1, to: 0, rule: "hands" }, { bar: 2, cell: 7, drum: "Snare", from: 0, to: 2, rule: "heard" },
    { bar: 3, cell: 7, drum: "Snare", from: 0, to: 2, rule: "heard" }] } });
  s.grid[2][23] = 2;
  s.grid[2][39] = 1; // The user has changed this one since, so it is no longer the machine's.
  const view = render(panel(h, s, { hasNotices: true }));
  expect(screen.getByText("Corrected 2 strokes at import")).toBeTruthy();
  fireEvent.click(screen.getByText("Take back"));
  const undone = applyScoreEdits(s, h.onEdit.mock.lastCall![0]);
  expect([undone.grid[1][0], undone.grid[2][23], undone.grid[2][39]]).toEqual([1, 0, 1]);
  view.rerender(panel(h, undone, { hasNotices: true }));
  fireEvent.click(await screen.findByText("Apply again"));
  expect(applyScoreEdits(undone, h.onEdit.mock.lastCall![0]).grid).toEqual(s.grid);
  fireEvent.click(document.getElementById("run-detail")!);
  expect(h.onRunLevel).toHaveBeenCalledWith("detail");
  fireEvent.click(screen.getByText("Before"));
  expect(h.onRestoreVersion).toHaveBeenCalledWith("before-arrange");
  view.rerender(panel(h, undone, { hasNotices: true, versions: [{ version: "previous", savedAt: 1 }] }));
  fireEvent.click(screen.getByText("Swap back the previous score"));
  expect(h.onRestoreVersion).toHaveBeenLastCalledWith("previous");
  // Nothing may replace the score under a running Agent, whichever level it is on.
  view.rerender(panel(h, undone, { hasNotices: true, runningLevel: "detail" }));
  expect(screen.queryByText("Before")).toBeNull();
});

it("provides an inline bar picker in Listen even when no bar is selected on the canvas", async () => {
  const h = handlers();
  render(panel(h, song(), { selectedBar: undefined, selectedCell: undefined }));
  fireEvent.click(screen.getByRole("tab", { name: "Listen" }));
  expect(await screen.findByText("Loop #1")).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Next bar" }));
  expect(await screen.findByText("Loop #2")).toBeEnabled();
  fireEvent.click(screen.getByText("Loop #2"));
  expect(h.onAudition).toHaveBeenCalledWith(1);
  fireEvent.click(screen.getByRole("button", { name: "Jump to bar" }));
  expect(h.onJump).toHaveBeenCalledWith(1);
});
