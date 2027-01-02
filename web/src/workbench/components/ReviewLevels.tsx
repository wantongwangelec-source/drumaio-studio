import type { ScoreVersion, SongPayload } from "../api/client";
import { machineEdits, machineState, type AgentLevel } from "../editor/levels";
import type { ScoreEdits } from "../editor/scoreTools";
import { tPair, type Lang } from "../i18n";
import { Badge, Button } from "../ui";

interface Props {
  lang: Lang;
  song: SongPayload;
  versions: ScoreVersion[];
  /** The Agent level that is running now, on whichever song. */
  running: AgentLevel | null;
  onRun: (level: AgentLevel) => void;
  onRestore: (version: ScoreVersion["version"]) => void;
  onEdit: (edits: ScoreEdits) => void;
}

/** Three ways to proofread, each building on the one before. */
export function ReviewLevels({ lang, song, versions, running, onRun, onRestore, onEdit }: Props) {
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  const { applied, reverted } = machineState(song);
  const has = (version: ScoreVersion["version"]) => versions.some((v) => v.version === version);
  const levels: Array<[AgentLevel, string, string, string]> = [
    ["arrange", label("编曲校对", "Arrangement"), label("Agent 从律动、段落、过门和手脚合理性校对", "The Agent checks groove, sections, fills and playability"), "2"],
    ["detail", label("逐处还原", "Exact restoration"), label("Agent 逐处对照录音，补轻音、力度和连音，耗时较长", "The Agent settles every disputed stroke against the recording. Takes longer"), "3"],
  ];
  return (
    <section className="wb-levels" id="reviewLevels" aria-label={label("三层校对", "Proofreading levels")}>
      <h4 className="wb-check-section-title">{label("三层校对", "Proofreading levels")}</h4>
      <div className="wb-check-card">
        <div className="wb-score-check-row">
          <Badge>1</Badge>
          <strong>{label("机器校对", "Machine")}</strong>
          <div className="wb-check-card-actions">
            {applied.length > 0 && (
              <Button id="undoMachine" size="xs" variant="ghost" onClick={() => onEdit({ cells: machineEdits(applied, true) })}>{label("撤回", "Take back")}</Button>
            )}
            {applied.length === 0 && reverted.length > 0 && (
              <Button id="redoMachine" size="xs" variant="ghost" onClick={() => onEdit({ cells: machineEdits(reverted, false) })}>{label("重新应用", "Apply again")}</Button>
            )}
          </div>
        </div>
        <small>
          {applied.length > 0 ? label(`识别时已自动修正 ${applied.length} 处`, `Corrected ${applied.length} stroke${applied.length === 1 ? "" : "s"} at import`)
            : reverted.length > 0 ? label("自动修正已撤回", "Corrections taken back")
            : song.source === "adt" ? label("已校对，没有需要自动修正的", "Checked, nothing to correct") : label("听音识别时自动进行", "Runs when audio is transcribed")}
        </small>
        {running === null && has("previous") && (
          <div className="wb-score-check-row">
            <Button id="swapPrevious" size="xs" variant="ghost" onClick={() => onRestore("previous")}
              title={label("当前这份会留作备份，可以再换回来", "The current score is kept, so you can swap again")}>
              {label("换回上一份鼓谱", "Swap back the previous score")}
            </Button>
          </div>
        )}
      </div>
      {levels.map(([level, name, note, number]) => (
        <div key={level} className="wb-check-card">
          <div className="wb-score-check-row">
            <Badge variant={running === level ? "warn" : "default"}>{number}</Badge>
            <strong>{name}</strong>
            <div className="wb-check-card-actions">
              <Button id={`run-${level}`} size="xs" variant={has(level) ? "ghost" : "primary"} disabled={running !== null} onClick={() => onRun(level)}>
                {running === level ? label("进行中…", "Running…") : has(level) ? label("再做一次", "Run again") : label("开始", "Start")}
              </Button>
            </div>
          </div>
          <small>{note}</small>
          {running === null && (has(`before-${level}`) || has(level)) && (
            <div className="wb-score-check-row">
              {has(`before-${level}`) && <Button size="xs" variant="ghost" onClick={() => onRestore(`before-${level}`)}>{label("回到校对前", "Before")}</Button>}
              {has(level) && <Button size="xs" variant="ghost" onClick={() => onRestore(level)}>{label("回到校对后", "After")}</Button>}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
