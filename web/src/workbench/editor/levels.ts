import type { SongPayload } from "../api/client";
import type { CellEdit } from "./scoreTools";
import { findCoveringTuplet } from "../../drummer-shared/utils/specialNotes";

/** The two proofreading levels an Agent does. The machine level runs by itself at import. */
export type AgentLevel = "arrange" | "detail";

export interface AgentTask { id: string; level: AgentLevel; song: string; text: string }

export function levelPrompt(level: AgentLevel, song: string, zh: boolean): string {
  const skill = level === "arrange" ? "arrangement-proofreading" : "exact-restoration";
  if (zh) {
    return level === "arrange"
      ? `请对工作台里打开的《${song}》做第二层校对：从编曲和演奏合理性检查整首鼓谱并修正。先读 read_skill("${skill}")，步骤和深度由你决定。完成后保存，并按段落说明改了什么、哪些是推断、哪些留给逐处还原。`
      : `请对工作台里打开的《${song}》做第三层校对：逐处还原录音，处理 compare_score_audio 列出的每一处疑点，直到都已改正、判定或明确存疑。先读 read_skill("${skill}")。中途可以多次保存。完成后报告前后的 coverage、补回的部分和仍存疑的小节，不要把未确认的说成已确认。`;
  }
  return level === "arrange"
    ? `Do level 2 proofreading of the open song "${song}": judge the whole chart as arrangement and as playing, and correct it. Start with read_skill("${skill}"); the steps and depth are yours to choose. Save at the end and report by section what you changed, what you inferred and what is left for exact restoration.`
    : `Do level 3 proofreading of the open song "${song}": restore the recording stroke by stroke. Settle every dispute from compare_score_audio by correcting it, judging it, or listing it as open. Start with read_skill("${skill}"). Save during the work. Report coverage before and after, what you restored and which bars stay uncertain. Do not call anything confirmed that is not.`;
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
