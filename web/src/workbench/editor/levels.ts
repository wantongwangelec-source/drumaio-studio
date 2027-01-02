import type { LibrarySongItem, SongPayload } from "../api/client";
import type { CellEdit } from "./scoreTools";
import { findCoveringTuplet } from "../../drummer-shared/utils/specialNotes";

/** The two proofreading levels an Agent does. The machine level runs by itself at import. */
export type AgentLevel = "arrange" | "detail";

export interface AgentTask { id: string; level: AgentLevel; song: string; text: string }

export function levelPrompt(level: AgentLevel, song: string, zh: boolean): string {
  const skill = level === "arrange" ? "arrangement-proofreading" : "exact-restoration";
  if (zh) {
    return level === "arrange"
      ? `请对工作台里打开的《${song}》做第二层校对：从编曲和演奏合理性检查整首鼓谱并修正。先读 read_skill("${skill}")，步骤和深度由你决定。不要自动添加段落标记或换行分段。完成后保存，并按小节范围说明改了什么、哪些是推断、哪些留给逐处还原。`
      : `请对工作台里打开的《${song}》做第三层校对：逐处还原录音，处理 compare_score_audio 列出的每一处疑点，直到都已改正、判定或明确存疑。先读 read_skill("${skill}")。中途可以多次保存。完成后报告前后的 coverage、补回的部分和仍存疑的小节，不要把未确认的说成已确认。`;
  }
  return level === "arrange"
    ? `Do level 2 proofreading of the open song "${song}": judge the whole chart as arrangement and as playing, and correct it. Start with read_skill("${skill}"); the steps and depth are yours to choose. Do not add section marks or system breaks. Save at the end and report by bar range what you changed, what you inferred and what is left for exact restoration.`
    : `Do level 3 proofreading of the open song "${song}": restore the recording stroke by stroke. Settle every dispute from compare_score_audio by correcting it, judging it, or listing it as open. Start with read_skill("${skill}"). Save during the work. Report coverage before and after, what you restored and which bars stay uncertain. Do not call anything confirmed that is not.`;
}

/** Text put into the Agent composer without being sent. */
export interface AgentDraft { id: string; text: string }

/** Ask the Agent to look at what a song has, suggest a way to transcribe it again, and settle it in the chat. */
export function retranscribePrompt(item: LibrarySongItem, zh: boolean): string {
  const pdf = item.scoreFormat === "pdf" || Boolean(item.hasPdf);
  const sources = [
    ...(item.hasVideo ? [zh ? "视频" : "video"] : []),
    ...(pdf ? [zh ? "PDF 鼓谱" : "PDF score"] : []),
    ...(item.hasAudio ? [zh ? "音频" : "audio"] : []),
  ];
  const lines = zh ? [
    `请重新扒《${item.name}》的鼓谱。`,
    `已有素材：${sources.join("、")}。`,
    "",
    "先不要改谱，也不要启动识别：",
    `1. 用 get_song_media 和 get_song 查看素材和现有鼓谱${item.hasVideo ? "，用 get_song_media_excerpt 看几帧画面，判断里面有没有鼓谱" : ""}。`,
    "2. 告诉我你的判断：现有鼓谱主要有什么问题，推荐用哪种方式，为什么，还有哪些选择。",
    "3. 等我确认后再开始。需要我决定的地方直接问我。",
    "",
    "可以考虑的方式：",
    ...(item.hasVideo || pdf ? ["- OMR 识谱：适合画面或 PDF 里有清楚的鼓谱（process_video，route: omr）。"] : []),
    ...(item.hasVideo || !pdf ? ["- ADT 音频扒谱：适合没有鼓谱、只有录音（process_video，route: adt）。"] : []),
    "- 保留现有鼓谱，由你对照素材逐段校对修改。",
    ...(pdf ? ["", "提示：可用 get_pdf_pages 查看完整 PDF 页面（记号说明、反复记号、拍号与排版），也可配合 get_bar_images 看切出的小节图。"] : []),
    ...(item.annotated ? ["", "注意：这首歌有已保存的鼓谱。重新识别会换成新结果，旧谱自动备份，我可以在「检查」里换回来。如果现有鼓谱改改就好，优先直接修改。"] : []),
    "",
    "确认后，整首扒谱的步骤可参考 read_skill(\"drum-transcription-method\")。不要自动添加或修改段落标记和换行分段（不要传 applySections: true），除非我明确要求。完成后说明改了什么、哪些是推断、哪些没法确认。",
  ] : [
    `Transcribe the drums of "${item.name}" again.`,
    `Available sources: ${sources.join(", ")}.`,
    "",
    "Do not edit the score or start recognition yet:",
    `1. Look at the sources and the current score with get_song_media and get_song${item.hasVideo ? ", and check a few frames with get_song_media_excerpt to see whether they show notation" : ""}.`,
    "2. Tell me what is wrong with the current score, which approach you recommend and why, and what else is possible.",
    "3. Start after I confirm. Ask me about anything I need to decide.",
    "",
    "Possible approaches:",
    ...(item.hasVideo || pdf ? ["- OMR: for clear drum notation in the picture or PDF (process_video, route: omr)."] : []),
    ...(item.hasVideo || !pdf ? ["- ADT: for a recording without notation (process_video, route: adt)."] : []),
    "- Keep the current score and correct it section by section against the sources.",
    ...(pdf ? ["", "Tip: use get_pdf_pages to inspect full PDF pages (legends, repeats, meters, layout), and get_bar_images for the cut-out bars."] : []),
    ...(item.annotated ? ["", "Note: this song has a saved score. Recognition replaces it with the new result and keeps the old one, which I can swap back under Check. If the current score only needs corrections, prefer editing it."] : []),
    "",
    "Once confirmed, read_skill(\"drum-transcription-method\") has steps for a whole song. Do not add or modify section marks or system breaks (do not pass applySections: true) unless I explicitly ask. At the end, tell me what changed, what you inferred and what you could not verify.",
  ];
  return lines.join("\n");
}

/** Machine changes that still stand, and those already taken back. Cells edited since then belong to the user. */
export function machineState(song: SongPayload) {
  const at = (bar: number, cell: number, drum: string) => {
    const row = song.drums.indexOf(drum);
    if (row < 0 || bar > song.total || findCoveringTuplet(song.bars[bar - 1]?.tuplets, cell, drum, song.cellsPerBar)) return undefined;
    return song.grid[row][(bar - 1) * song.cellsPerBar + cell];
  };
  const changes = song.machineReview?.changes ?? [];
  return {
    applied: changes.filter((c) => at(c.bar, c.cell, c.drum) === c.to),
    reverted: changes.filter((c) => at(c.bar, c.cell, c.drum) === c.from),
  };
}

export const machineEdits = (changes: NonNullable<SongPayload["machineReview"]>["changes"], undo: boolean): CellEdit[] =>
  changes.map(({ bar, cell, drum, from, to }) => ({ barIndex: bar - 1, drum, cell, state: undo ? from : to }));
