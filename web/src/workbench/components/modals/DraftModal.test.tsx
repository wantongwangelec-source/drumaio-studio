import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { DraftModal } from "./DraftModal";
import { studioApi, type RhythmPack, type SongPayload } from "../../api/client";
import { CELL_ACCENT, CELL_NORMAL, CELL_OFF, type CellState } from "../../../drummer-shared/types/pattern";

function makePreviewSong(name: string, bpm = 112, meter: [number, number] = [4, 4]): SongPayload {
  const drums = ["Hi-Hat Closed", "Snare", "Kick"];
  const cpb = meter[0] * (16 / meter[1]);
  const grid: CellState[][] = drums.map(() => Array<CellState>(cpb).fill(CELL_OFF));
  grid[0][0] = CELL_NORMAL;
  grid[0][2] = CELL_NORMAL;
  grid[1][4 % cpb] = CELL_ACCENT;
  grid[2][0] = CELL_NORMAL;
  return {
    name,
    drums,
    grid,
    total: 1,
    ts: meter[0],
    meter,
    cellsPerBar: cpb,
    bpm,
    offsetMs: 0,
    grooveFeel: "straight",
    barBpm: {},
    bars: [{ bar: 1, imgBar: 1, img: false, mr: 0, ins: false, tuplets: [] }],
    dynamics: [],
    systemBreaks: [],
    hasAudio: false,
    hasVideo: false,
    hasFullScore: false,
    source: "rhythm-pack",
    warnings: [],
    scoreTitle: name,
    subtitle: "",
    author: "",
  };
}

const SAMPLE_PACKS: RhythmPack[] = [
  {
    id: "rhythm-foundations",
    name: "节奏基础体系",
    description: "十六分与三连音基础练习",
    chapters: [
      {
        id: "ch-1",
        name: "1. 十六分单拍组合",
        items: [
          { id: "rf:1", name: "正拍四分单击", bars: 1, bpm: 80, timeSignature: [4, 4] },
          { id: "rf:2", name: "反拍八分交替", bars: 2, bpm: 92, timeSignature: [4, 4] },
        ],
      },
      {
        id: "ch-2",
        name: "2. 三连音单拍组合",
        items: [
          { id: "rf:3", name: "三连音正拍拍头", bars: 1, bpm: 76, timeSignature: [4, 4] },
        ],
      },
    ],
  },
  {
    id: "odd-meters",
    name: "奇数拍与复合变拍",
    description: "奇数拍律动练习",
    chapters: [
      {
        id: "om-1",
        name: "1. 5/4 拍律动",
        items: [
          { id: "om:1", name: "5/4 经典摇滚 (3+2)", bars: 2, bpm: 112, timeSignature: [5, 4] },
        ],
      },
    ],
  },
];

describe("DraftModal two-zone layout with multi-layer rhythm tabs and live notation preview", () => {
  beforeEach(() => {
    vi.spyOn(studioApi, "listRhythmPacks").mockResolvedValue(SAMPLE_PACKS);
    vi.spyOn(studioApi, "previewRhythm").mockImplementation(async (id: string) => {
      if (id === "om:1") return makePreviewSong("5/4 经典摇滚 (3+2)", 112, [5, 4]);
      if (id === "rf:2") return makePreviewSong("反拍八分交替", 92, [4, 4]);
      if (id === "rf:3") return makePreviewSong("三连音正拍拍头", 76, [4, 4]);
      return makePreviewSong("正拍四分单击", 80, [4, 4]);
    });
    vi.spyOn(studioApi, "createDraft").mockResolvedValue({ ok: true, name: "Created Score" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("splits into top single-row blank score controls (no native visible selects) and bottom multi-layer rhythm browser with live VexFlow preview", async () => {
    const onCreated = vi.fn();
    const onPreview = vi.fn();
    const onStopPreview = vi.fn();
    const onClose = vi.fn();

    render(
      <DraftModal
        lang="zh"
        locale="zh-CN"
        onCreated={onCreated}
        onPreview={onPreview}
        onStopPreview={onStopPreview}
        onClose={onClose}
      />,
    );

    const dialog = await screen.findByRole("dialog");

    // 1. Two explicit vertical zones: top Blank Score section precedes bottom Built-in Rhythms section.
    const blankSection = dialog.querySelector(".wb-draft-blank-section") as HTMLElement;
    const rhythmSection = dialog.querySelector(".wb-draft-rhythm-section") as HTMLElement;
    expect(blankSection).toBeInTheDocument();
    expect(rhythmSection).toBeInTheDocument();
    expect(
      blankSection.compareDocumentPosition(rhythmSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Top blank score controls sit in a single horizontal row without visible OS-native <select> elements.
    const blankRow = blankSection.querySelector(".wb-draft-blank-row") as HTMLElement;
    expect(blankRow).toBeInTheDocument();
    const visibleSelects = [...dialog.querySelectorAll("select")].filter(
      (el) => !el.classList.contains("wb-wheel-native-proxy"),
    );
    expect(visibleSelects).toHaveLength(0);
    expect(blankRow.querySelectorAll(".wb-wheel-trigger")).toHaveLength(2);

    // 2. Bottom built-in rhythm section loads immediately with Layer-1 Pack tabs and Layer-2 Chapter tabs.
    const packTablist = await within(rhythmSection).findByRole("tablist", { name: /节奏包|Pack/i });
    expect(within(packTablist).getByRole("tab", { name: /节奏基础体系/ })).toHaveAttribute("aria-selected", "true");
    expect(within(packTablist).getByRole("tab", { name: /奇数拍与复合变拍/ })).toBeInTheDocument();

    const chapterTablist = within(rhythmSection).getByRole("tablist", { name: /章节|Chapter/i });
    expect(within(chapterTablist).getByRole("tab", { name: /1\. 十六分单拍组合/ })).toHaveAttribute("aria-selected", "true");
    expect(within(chapterTablist).getByRole("tab", { name: /2\. 三连音单拍组合/ })).toBeInTheDocument();

    // 3. Live VexFlow drum notation preview renders automatically for the selected rhythm.
    await waitFor(() => {
      expect(studioApi.previewRhythm).toHaveBeenCalledWith("rf:1", "zh-CN");
      expect(rhythmSection.querySelector(".wb-draft-preview-stave svg")).not.toBeNull();
    });

    // 4. Switching chapter tab updates items and renders the new rhythm's preview.
    fireEvent.click(within(chapterTablist).getByRole("tab", { name: /2\. 三连音单拍组合/ }));
    await waitFor(() => {
      expect(studioApi.previewRhythm).toHaveBeenCalledWith("rf:3", "zh-CN");
    });

    // 5. Switching pack tab updates chapters, items, and live preview.
    fireEvent.click(within(packTablist).getByRole("tab", { name: /奇数拍与复合变拍/ }));
    await waitFor(() => {
      expect(within(rhythmSection).getByRole("tab", { name: /1\. 5\/4 拍律动/ })).toHaveAttribute("aria-selected", "true");
      expect(studioApi.previewRhythm).toHaveBeenCalledWith("om:1", "zh-CN");
    });

    // 6. Revisiting the first pack/rhythm uses the cached preview without redundant API calls.
    const callsBeforeRevisit = vi.mocked(studioApi.previewRhythm).mock.calls.length;
    fireEvent.click(within(packTablist).getByRole("tab", { name: /节奏基础体系/ }));
    await waitFor(() => {
      expect(rhythmSection.querySelector(".wb-draft-preview-stave svg")).not.toBeNull();
    });
    expect(vi.mocked(studioApi.previewRhythm).mock.calls.length).toBe(callsBeforeRevisit);
  });

  it("creates blank scores from the top row and previews/creates built-in rhythms from the bottom section", async () => {
    const onCreated = vi.fn();
    const onPreview = vi.fn();
    const onStopPreview = vi.fn();

    render(
      <DraftModal
        lang="zh"
        locale="zh-CN"
        onCreated={onCreated}
        onPreview={onPreview}
        onStopPreview={onStopPreview}
        onClose={vi.fn()}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    const blankSection = dialog.querySelector(".wb-draft-blank-section") as HTMLElement;
    const rhythmSection = dialog.querySelector(".wb-draft-rhythm-section") as HTMLElement;

    // Wait for initial rhythm preview to load
    await waitFor(() => {
      expect(rhythmSection.querySelector(".wb-draft-preview-stave svg")).not.toBeNull();
    });

    // Preview Play -> Stop toggle
    const previewBtn = within(rhythmSection).getByRole("button", { name: /试听|Preview/i });
    fireEvent.click(previewBtn);
    expect(onPreview).toHaveBeenCalledTimes(1);
    const stopBtn = within(rhythmSection).getByRole("button", { name: /停止|Stop/i });
    fireEvent.click(stopBtn);
    expect(onStopPreview).toHaveBeenCalled();

    // Create blank score from top row
    const blankNameInput = within(blankSection).getByPlaceholderText(/鼓谱名称|Score name/i);
    fireEvent.change(blankNameInput, { target: { value: "我的摇滚空白谱" } });
    fireEvent.click(within(blankSection).getByRole("button", { name: /创建空白谱|Create blank/i }));
    await waitFor(() => {
      expect(studioApi.createDraft).toHaveBeenCalledWith({
        name: "我的摇滚空白谱",
        bars: 4,
        meter: [4, 4],
        lang: "zh-CN",
        rhythmId: undefined,
      });
      expect(onCreated).toHaveBeenCalledWith("Created Score");
    });

    // Create built-in rhythm from bottom section
    vi.mocked(studioApi.createDraft).mockClear();
    fireEvent.click(within(rhythmSection).getByRole("button", { name: /使用此节奏创建|Create from rhythm/i }));
    await waitFor(() => {
      expect(studioApi.createDraft).toHaveBeenCalledWith({
        name: "正拍四分单击",
        bars: 1,
        meter: [4, 4],
        lang: "zh-CN",
        rhythmId: "rf:1",
      });
    });
  });
});
