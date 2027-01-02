import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Crosshair, Headphones, Loader2, Sparkles } from "lucide-react";
import { studioApi, type ScoreVersion, type SongPayload } from "../api/client";
import type { AgentLevel } from "../editor/levels";
import { ReviewLevels } from "./ReviewLevels";
import type { ListenFocus } from "../audio/engine";
import { layerStatus, type Layer } from "../editor/layers";
import { reviewEdits, reviewQueue, sameStroke, type ReviewItem } from "../editor/audioReview";
import { OPTIONAL_PIECES, type Player } from "../editor/player";
import type {
  AudioCheckResult,
  GrooveResult,
  GrooveStroke,
  ScoreCheckResult,
  ScoreEdits,
  ScoreFinding,
  ScoreSection,
  SimplifyOption,
  SimplifyResult,
  SpectrogramResult,
  StickingResult,
  TimbreResult,
} from "../editor/scoreTools";
import { isChinese, languageTag, tPair, type Lang } from "../i18n";
import { Badge, Button, Checkbox, Input, ModalDialog, Switch, TabsContent, TabsList, TabsRoot, TabsTrigger } from "../ui";
import { drumLabels } from "../utils/scoreLegend";
import { barSteps } from "../../drummer-shared/domain/meter";

interface Props {
  lang: Lang;
  song: SongPayload;
  selectedBar?: number;
  selectedCell?: number;
  layer: Layer | "";
  layerSolo: boolean;
  onLayer: (layer: Layer | "") => void;
  onLayerSolo: (solo: boolean) => void;
  onLayerDone: (layer: Layer, done: boolean) => void;
  player: Player;
  onPlayer: (player: Player) => void;
  playRate: number;
  listenFocus: ListenFocus;
  onListenFocus: (focus: ListenFocus) => void;
  onPlayRate: (rate: number) => void;
  onJump: (bar: number, cell?: number, drum?: string) => void;
  onAudition: (bar: number, loopCells?: [number, number]) => void;
  /** Each call is one undoable edit. */
  onEdit: (edits: ScoreEdits) => void;
  versions: ScoreVersion[];
  runningLevel: AgentLevel | null;
  onRunLevel: (level: AgentLevel) => void;
  onRestoreVersion: (version: ScoreVersion["version"]) => void;
  /** Remember that these reports were heard and rejected. */
  onKeep: (items: ReviewItem[]) => void;
  onCompareBeat: (bar: number, cell: number, only: "recording" | "score", stem: string) => void;
  onSections: (sections: ScoreSection[]) => void;
  onMark: (bar: number, text: string) => void;
  onOffset: (offsetMs: number) => void;
  onSeparate: () => void;
  onClose?: () => void;
  /** True when transcription warnings or review suggestions need attention first. */
  hasNotices?: boolean;
  /** Notices and suggestions from the transcription, shown under Overview. */
  children?: React.ReactNode;
}

type CheckTab = "overview" | "score" | "audio" | "arrange";
type ScoreSubTab = "play" | "structure" | "layers";

const CHECK_TAB_KEY = "drumaio.scoreCheckTab";

function loadInitialCheckTab(hasNotices?: boolean): CheckTab {
  if (hasNotices) return "overview";
  try {
    const saved = localStorage.getItem(CHECK_TAB_KEY);
    if (saved === "overview" || saved === "score" || saved === "audio" || saved === "arrange") {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return "score";
}

function clampBpm(val: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(60, Math.min(300, Math.round(val)));
}

const SEVERITY: Record<ScoreFinding["severity"], [string, string]> = {
  error: ["打不了", "Unplayable"],
  warning: ["需留意", "Check"],
  info: ["提示", "Note"],
};
const SEVERITY_BADGE: Record<ScoreFinding["severity"], "danger" | "warn" | "default"> = {
  error: "danger",
  warning: "warn",
  info: "default",
};
const FOCUS: Array<[ListenFocus, string, string]> = [
  ["", "全频", "Full"],
  ["kick", "底鼓", "Kick"],
  ["snare", "军鼓", "Snare"],
  ["toms", "嗵鼓", "Toms"],
  ["cymbals", "镲片", "Cymbals"],
];
const LAYER_NAMES: Record<Layer, [string, string, string, string]> = {
  skeleton: ["底鼓军鼓", "Kick & snare", "先定二、四拍军鼓，再填底鼓", "Backbeat first, then kick"],
  timeline: ["镲片时间线", "Timeline", "8 分或 16 分、开闭、踩镲与叮叮镲转换", "8ths or 16ths, open or closed, hat or ride"],
  fills: ["过门与吊镲", "Fills & crashes", "起点、鼓的顺序、落在哪个镲", "Where it starts, drum order, landing cymbal"],
  ornaments: ["装饰", "Ornaments", "鬼音、倚音、滚奏、边击", "Ghosts, flams, rolls, rimshots"],
  dynamics: ["力度", "Dynamics", "重音和强弱变化", "Accents and level changes"],
};
const WHY: Record<string, [string, string]> = {
  darker: ["更暗", "darker"],
  brighter: ["更亮", "brighter"],
  shorter: ["更短", "shorter"],
  longer: ["更长", "longer"],
  noisier: ["更杂", "noisier"],
  "more pitched": ["更有音高", "more pitched"],
};
const FAMILY: Record<string, [string, string]> = {
  kick: ["底鼓", "Kick"],
  snare: ["军鼓", "Snare"],
  toms: ["嗵鼓", "Toms"],
  hh: ["踩镲", "Hi-hat"],
  ride: ["叮叮镲", "Ride"],
  crash: ["强音镲", "Crash"],
  drums: ["整鼓轨", "Whole drum stem"],
};
const EASIER: Array<[SimplifyOption, string, string]> = [
  ["ghosts", "去掉鬼音", "Remove ghost notes"],
  ["ornaments", "倚音、32 分、滚奏改为单击", "Flams, 32nds and rolls to single strokes"],
  ["double-kick", "双踩改单踩", "Double bass to single pedal"],
  ["timeline", "16 分镲片改 8 分", "Sixteenth cymbals to eighths"],
];

function drumName(lang: Lang, drum: string) {
  return drumLabels[drum] ? tPair(lang, ...drumLabels[drum]) : drum;
}

/** Counting position such as `beat 2 &`. Tuplet and shuffle positions keep their exact fraction. */
function beatName(lang: Lang, q: string) {
  const [n, d] = q.split("/").map(Number);
  const beat = Math.floor(n / d) + 1;
  const part = ["", " e", " &", " a"][((n % d) / d) * 4] ?? ` + ${n % d}/${d}`;
  return tPair(lang, `第 ${beat} 拍`, `beat ${beat}`) + part;
}

function clock(sec: number) {
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

export function ScoreCheckPanel(props: Props) {
  const { lang, song, onJump, onEdit, player, hasNotices } = props;
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  const [tab, setTab] = useState<CheckTab>(() => loadInitialCheckTab(hasNotices));
  const [scoreSubTab, setScoreSubTab] = useState<ScoreSubTab>("play");
  const [check, setCheck] = useState<ScoreCheckResult | null>(null);
  const [error, setError] = useState("");

  const handleTabChange = (next: string) => {
    if (next !== "overview" && next !== "score" && next !== "audio" && next !== "arrange") return;
    setTab(next);
    try {
      localStorage.setItem(CHECK_TAB_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  // The check follows edits. A response for an older version of the score is dropped.
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      studioApi.checkScore(song, player).then(
        (result) => {
          if (current) {
            setCheck(result);
            setError("");
          }
        },
        (e: unknown) => {
          if (current) {
            setCheck(null);
            setError(e instanceof Error ? e.message : String(e));
          }
        },
      );
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [song, player]);

  const jump = (bar: number, cell?: number, drum?: string) => (
    <button type="button" className="wb-jump-chip" onClick={() => onJump(bar - 1, cell, drum)}>
      #{bar}
    </button>
  );
  const findings = check?.findings ?? [];
  const fixable = findings.filter((f) => f.fix && f.severity !== "info");
  const fixAll = (list: ScoreFinding[]) =>
    onEdit({
      cells: list.flatMap((f) => f.fix!.cells),
      techniques: list.flatMap((f) => f.fix!.techniques),
    });

  return (
    <aside className="wb-score-check no-print" id="scoreCheckPanel" aria-label={label("校对清单", "Checklist")}>
      <TabsRoot value={tab} onValueChange={handleTabChange}>
        <TabsList>
          <TabsTrigger value="overview">{label("概览", "Overview")}</TabsTrigger>
          <TabsTrigger value="score">{label("谱面", "Score")}</TabsTrigger>
          <TabsTrigger value="audio">{label("听辨", "Listen")}</TabsTrigger>
          <TabsTrigger value="arrange">{label("编排", "Arrange")}</TabsTrigger>
        </TabsList>
        {error && (
          <p className="wb-score-check-error" role="alert">
            {error}
          </p>
        )}

        <TabsContent value="overview">
          {props.children}
          <ReviewLevels
            lang={lang}
            song={song}
            versions={props.versions}
            running={props.runningLevel}
            onRun={props.onRunLevel}
            onRestore={props.onRestoreVersion}
            onEdit={onEdit}
          />
          {!props.children && (
            <div className="wb-check-card wb-check-empty">
              <Sparkles size={14} aria-hidden="true" />
              <span>{label("当前没有待处理的识谱提示或校对建议。", "No pending notices or review suggestions.")}</span>
            </div>
          )}
        </TabsContent>

        <TabsContent value="score">
          <div className="wb-check-subtabs" role="group" aria-label={label("谱面检查分类", "Score check sections")}>
            {(
              [
                ["play", label("可演奏", "Playability")],
                ["structure", label("段落", "Structure")],
                ["layers", label("分层", "Layers")],
              ] as const
            ).map(([id, text]) => (
              <Button
                key={id}
                size="xs"
                variant={scoreSubTab === id ? "toggle" : "ghost"}
                active={scoreSubTab === id}
                aria-pressed={scoreSubTab === id}
                onClick={() => setScoreSubTab(id)}
              >
                {text}
              </Button>
            ))}
          </div>

          {scoreSubTab === "play" && (
            <>
              <div className="wb-check-card">
                {check && (
                  <div className="wb-score-check-row">
                    <span id="scoreCheckSummary">
                      {findings.length === 0
                        ? label("没有发现手脚冲突", "No limb conflicts found")
                        : (["error", "warning", "info"] as const)
                            .filter((s) => check.summary[s])
                            .map((s) => `${label(...SEVERITY[s])} ${check.summary[s]}`)
                            .join(" · ")}
                    </span>
                    {fixable.length > 1 && (
                      <Button id="scoreFixAll" size="xs" variant="primary" className="wb-check-push-end" onClick={() => fixAll(fixable)}>
                        {label(`修复 ${fixable.length} 处`, `Fix ${fixable.length}`)}
                      </Button>
                    )}
                  </div>
                )}
                {findings.length > 0 && (
                  <ul className="wb-score-check-list">
                    {findings.slice(0, 200).map((f) => (
                      <li key={f.id} data-severity={f.severity}>
                        <div className="wb-score-check-row">
                          {jump(f.bar, f.cell, f.drums[0])}
                          <span>{f.endBar ? `–${f.endBar}` : beatName(lang, f.q)}</span>
                          <Badge variant={SEVERITY_BADGE[f.severity]}>{label(...SEVERITY[f.severity])}</Badge>
                          {f.fix && (
                            <Button size="xs" variant="ghost" className="wb-check-push-end" onClick={() => fixAll([f])}>
                              {f.code === "variation" ? label("统一", "Unify") : label("修复", "Fix")}
                            </Button>
                          )}
                        </div>
                        <p>{isChinese(lang) ? f.message.zh : f.message.en}</p>
                        {f.drums.length > 0 && <small>{f.drums.map((d) => drumName(lang, d)).join(" + ")}</small>}
                      </li>
                    ))}
                  </ul>
                )}
                {findings.length > 200 && <p className="wb-note">{label("仅列出前 200 条", "Showing the first 200")}</p>}
              </div>
              <PlayerSettings lang={lang} player={player} onPlayer={props.onPlayer} />
            </>
          )}

          {scoreSubTab === "structure" && (
            <div className="wb-check-card">
              {check ? (
                <Structure {...props} check={check} jump={jump} />
              ) : (
                <p className="wb-note">{label("正在分析段落…", "Analyzing sections…")}</p>
              )}
            </div>
          )}

          {scoreSubTab === "layers" && (
            <div className="wb-check-card">
              <Layers {...props} />
            </div>
          )}
        </TabsContent>

        <TabsContent value="audio">
          <Listen {...props} jump={jump} />
        </TabsContent>

        <TabsContent value="arrange">
          <Arrange key={song.name} {...props} check={check} />
        </TabsContent>
      </TabsRoot>
    </aside>
  );
}

function Layers({ lang, song, layer, layerSolo, onLayer, onLayerSolo, onLayerDone }: Props) {
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  return (
    <>
      <p className="wb-note">
        {label("一层走完整首，再进下一层。选中后，其他音会变淡，仍可编辑；右侧按钮仅记录核对进度，不会改音或锁定。", "Work one layer across the song at a time. Other notes fade but stay editable; the status button only tracks your progress without locking notes.")}
      </p>
      <ul className="wb-score-check-list" id="scoreLayers">
        {layerStatus(song).map(({ layer: id, strokes, done, changed }) => {
          const [zh, en, tipZh, tipEn] = LAYER_NAMES[id];
          const isDone = done && !changed;
          return (
            <li key={id} className="wb-layer-item">
              <div className="wb-score-check-row">
                <Button
                  size="xs"
                  variant="toggle"
                  className="wb-layer-btn"
                  active={layer === id}
                  aria-pressed={layer === id}
                  onClick={() => onLayer(layer === id ? "" : id)}
                >
                  {label(zh, en)}
                </Button>
                <Badge>{strokes}</Badge>
                <Button
                  size="xs"
                  variant="ghost"
                  className={`wb-layer-status-btn${isDone ? " is-done" : changed ? " is-changed" : ""}`}
                  aria-label={label(
                    isDone ? `${zh}已核对，点击取消标记` : changed ? `${zh}待复核，点击重新标记为已核对` : `将${zh}标为已核对`,
                    isDone ? `${en} reviewed (click to clear)` : changed ? `${en} changed since review (click to mark reviewed)` : `Mark ${en} reviewed`,
                  )}
                  aria-pressed={isDone}
                  title={
                    changed
                      ? label("标记后这一层的音符有改动，点击重新记录为已核对", "Notes in this layer changed since you marked it reviewed. Click to re-mark.")
                      : isDone
                        ? label("已记录当前音符状态，点击取消标记", "Saved current notes snapshot. Click to clear.")
                        : label("仅记录个人进度，不修改音符或锁定编辑", "Tracks progress only; never locks or edits notes.")
                  }
                  onClick={() => onLayerDone(id, !done || changed)}
                >
                  {isDone && <Check size={11} strokeWidth={2.5} aria-hidden="true" />}
                  <span>
                    {changed
                      ? label("待复核", "Needs recheck")
                      : isDone
                        ? label("已核对", "Reviewed")
                        : label("标为已核对", "Mark reviewed")}
                  </span>
                </Button>
              </div>
              <small className="wb-layer-desc">{label(tipZh, tipEn)}</small>
            </li>
          );
        })}
      </ul>
      <div className="wb-check-divider" />
      <label className="wb-form-check">
        <Switch checked={layerSolo} disabled={!layer} onCheckedChange={onLayerSolo} />
        {label("播放时只响这一层", "Play only this layer")}
      </label>
    </>
  );
}

function PlayerSettings({ lang, player, onPlayer }: Pick<Props, "lang" | "player" | "onPlayer">) {
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  const limit = (key: "oneHandBpm" | "oneFootBpm", zh: string, en: string) => (
    <label className="wb-check-bpm-field">
      <small>{label(zh, en)}</small>
      <Input
        key={player[key]}
        type="number"
        uiSize="sm"
        mono
        min={60}
        max={300}
        defaultValue={player[key]}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = clampBpm(Number(e.target.value), player[key]);
          e.currentTarget.value = String(next);
          if (next !== player[key]) onPlayer({ ...player, [key]: next });
        }}
      />
    </label>
  );
  return (
    <details id="playerSettings" open className="wb-check-card wb-check-details">
      <summary>{label("鼓手与鼓组", "Drummer and kit")}</summary>
      <div className="wb-check-switch-grid">
        <label className="wb-form-check">
          <Switch
            checked={player.leftHanded}
            onCheckedChange={(checked) => onPlayer({ ...player, leftHanded: checked })}
          />
          {label("左手鼓手", "Left-handed")}
        </label>
        <label className="wb-form-check">
          <Switch
            checked={player.doublePedal}
            onCheckedChange={(checked) => onPlayer({ ...player, doublePedal: checked })}
          />
          {label("有双踩", "Double pedal")}
        </label>
      </div>
      <div className="wb-check-bpm-grid">
        {limit("oneHandBpm", "单手 16 分上限 (BPM)", "One-hand 16ths max (BPM)")}
        {limit("oneFootBpm", "单脚 16 分上限 (BPM)", "Single-pedal 16ths max (BPM)")}
      </div>
      <div className="wb-check-pieces-wrap">
        <small>{label("鼓组包含", "Pieces in the kit")}</small>
        <div className="wb-check-chip-grid" role="group" aria-label={label("鼓组里有", "Pieces in the kit")}>
          {OPTIONAL_PIECES.map((drum) => {
            const has = !player.missing.includes(drum);
            return (
              <Button
                key={drum}
                size="xs"
                variant="toggle"
                active={has}
                aria-pressed={has}
                onClick={() =>
                  onPlayer({
                    ...player,
                    missing: has ? [...player.missing, drum] : player.missing.filter((d) => d !== drum),
                  })
                }
              >
                {drumName(lang, drum)}
              </Button>
            );
          })}
        </div>
      </div>
    </details>
  );
}

function grooveDiff(lang: Lang, strokes: GrooveStroke[]) {
  return (
    strokes
      .slice(0, 6)
      .map((s) => `${drumName(lang, s.drum)} ${beatName(lang, s.q)}`)
      .join(tPair(lang, "、", ", ")) + (strokes.length > 6 ? "…" : "")
  );
}

type Jump = (bar: number, cell?: number, drum?: string) => React.ReactNode;

function Structure({ lang, song, check, jump, onSections, onMark, selectedBar }: Props & { check: ScoreCheckResult; jump: Jump }) {
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  const { sections, fills } = check.structure;
  const marks = song.sectionMarks ?? {};
  const missing = sections.some((s) => !marks[String(s.startBar)]);
  // Marks on bars the analysis did not suggest stay editable too.
  const rows = [...new Set([...sections.map((s) => s.startBar), ...Object.keys(marks).map(Number)])].sort((a, b) => a - b);
  const toms = check.kit.toms;
  return (
    <>
      <p className="wb-note">{label("按律动、镲片和过门推断，名称可改。", "Inferred from groove, cymbals and fills. Names are editable.")}</p>
      <ul className="wb-score-check-list" id="scoreSections">
        {rows.map((bar) => {
          const s = sections.find((item) => item.startBar === bar);
          return (
            <li key={bar}>
              <div className="wb-score-check-row">
                {jump(bar)}
                <Input
                  key={`${bar}:${marks[String(bar)] ?? ""}`}
                  uiSize="sm"
                  maxLength={24}
                  defaultValue={marks[String(bar)] ?? ""}
                  placeholder={s?.mark}
                  aria-label={label(`第 ${bar} 小节段落名`, `Section name at bar ${bar}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  onBlur={(e) => {
                    if (e.target.value.trim() !== (marks[String(bar)] ?? "")) onMark(bar, e.target.value.trim());
                  }}
                />
                {s && <span className="wb-check-muted">{clock(s.startSec)}</span>}
              </div>
              {s && (
                <small>
                  {label(`${s.endBar - s.startBar + 1} 小节`, `${s.endBar - s.startBar + 1} bars`)}
                  {s.silent ? ` · ${label("休止", "Rest")}` : s.timeline ? ` · ${drumName(lang, s.timeline)}` : ""}
                  {s.like ? ` · ${label(`与 ${s.like} 相似`, `like ${s.like}`)}` : ""}
                </small>
              )}
            </li>
          );
        })}
      </ul>
      <div className="wb-score-check-row">
        <Button id="applySections" size="sm" disabled={!missing} onClick={() => onSections(sections)}>
          {label("写入段落标记并换行", "Add marks and system breaks")}
        </Button>
        {selectedBar !== undefined && !marks[String(selectedBar + 1)] && !rows.includes(selectedBar + 1) && (
          <Button size="sm" variant="ghost" onClick={() => onMark(selectedBar + 1, label("段落", "Section"))}>
            {label(`标记 #${selectedBar + 1}`, `Mark #${selectedBar + 1}`)}
          </Button>
        )}
      </div>
      {fills.length > 0 && (
        <details open className="wb-check-details">
          <summary>
            {label(`过门（${fills.length}）`, `Fills (${fills.length})`)}
          </summary>
          <ul className="wb-score-check-list">
            {fills.map((f) => (
              <li key={f.bar}>
                <div className="wb-score-check-row">
                  {jump(f.bar)}
                  <span>{label(`从第 ${f.beat} 拍`, `from beat ${f.beat}`)}</span>
                  <span className="wb-check-muted">{f.landing ? `→ ${drumName(lang, f.landing)}` : label("→ 无吊镲", "→ no crash")}</span>
                </div>
                <small>{f.drums.map((d) => drumName(lang, d)).join(" → ")}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="wb-note">
        {label(
          `鼓组：${Object.keys(check.kit.pieces).length} 件，嗵鼓 ${toms} 个`,
          `Kit: ${Object.keys(check.kit.pieces).length} pieces, ${toms} tom${toms === 1 ? "" : "s"}`,
        )}
      </p>
    </>
  );
}

/** One disputed stroke at a time: the evidence, both versions by ear, then a decision. */
function ReviewQueue({
  lang,
  queue,
  stems,
  onJump,
  onEdit,
  onKeep,
  onCompareBeat,
}: Pick<Props, "lang" | "onJump" | "onEdit" | "onKeep" | "onCompareBeat"> & {
  queue: ReviewItem[];
  stems: string[];
}) {
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  const [index, setIndex] = useState(0);
  if (queue.length === 0) return <p id="reviewDone" className="wb-note">{label("没有需要复听的地方", "Nothing left to listen to")}</p>;
  const at = Math.min(index, queue.length - 1);
  const item = queue[at];
  const same = sameStroke(queue, item);
  const stem = stems.includes(item.family) ? item.family : "drums";
  const missing = item.kind === "missing";
  const move = (step: number) => {
    const next = (at + step + queue.length) % queue.length;
    setIndex(next);
    onJump(queue[next].bar - 1, queue[next].cell, queue[next].drum);
  };
  return (
    <section className="wb-review-card" id="audioReview" aria-label={label("逐处复听", "Listen one by one")}>
      <div className="wb-score-check-row">
        <button type="button" className="wb-jump-chip" onClick={() => onJump(item.bar - 1, item.cell, item.drum)}>
          #{item.bar}
        </button>
        <strong>{beatName(lang, `${item.cell}/4`)}</strong>
        <span>
          {drumName(lang, item.drum)}
          {item.state === 2 ? ` · ${label("轻音", "ghost")}` : ""}
        </span>
        <Badge className="wb-check-push-end">{at + 1}/{queue.length}</Badge>
      </div>
      <p>
        {missing
          ? label("录音里像有这一下，谱上没写。", "The recording seems to have this stroke. The chart does not.")
          : label("谱上写了这一下，录音里没听到。", "The chart has this stroke. It was not heard in the recording.")}{" "}
        {item.second === true ? label("识别器也这么认为。", "The detector agrees.") : item.second === false ? label("识别器不同意。", "The detector disagrees.") : ""}
        {item.repeats > 2 ? label(` 同一位置共 ${item.repeats} 处。`, ` The same place in ${item.repeats} bars.`) : ""}
      </p>
      <div className="wb-score-check-row">
        <Button id="hearRecording" size="sm" onClick={() => onCompareBeat(item.bar - 1, item.cell, "recording", stem)}>
          {label("听录音", "Hear recording")}
        </Button>
        <Button id="hearScore" size="sm" onClick={() => onCompareBeat(item.bar - 1, item.cell, "score", stem)}>
          {label("听谱", "Hear chart")}
        </Button>
        <div className="wb-check-card-actions">
          <Button size="icon-xs" variant="ghost" aria-label={label("上一处", "Previous")} onClick={() => move(-1)}>
            <ChevronLeft size={13} aria-hidden="true" />
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label={label("下一处", "Next")} onClick={() => move(1)}>
            <ChevronRight size={13} aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="wb-score-check-row">
        <Button id="reviewAccept" size="sm" variant="primary" onClick={() => onEdit({ cells: reviewEdits([item]) })}>
          {missing ? label("补上", "Add") : label("删除", "Remove")}
        </Button>
        <Button id="reviewKeep" size="sm" onClick={() => onKeep([item])}>
          {label("保留原谱", "Keep chart")}
        </Button>
        {same.length > 2 && (
          <Button id="reviewAcceptSame" size="sm" variant="ghost" onClick={() => onEdit({ cells: reviewEdits(same) })}>
            {missing ? label(`同位置 ${same.length} 处都补上`, `Add all ${same.length} like this`) : label(`同位置 ${same.length} 处都删除`, `Remove all ${same.length} like this`)}
          </Button>
        )}
      </div>
    </section>
  );
}

function Listen({
  lang,
  song,
  listenFocus,
  onListenFocus,
  playRate,
  onPlayRate,
  onAudition,
  onOffset,
  onSeparate,
  onJump,
  onEdit,
  onKeep,
  onCompareBeat,
  selectedBar,
  selectedCell,
  jump,
}: Props & { jump: Jump }) {
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  const [targetBar, setTargetBar] = useState<number>(() => (selectedBar !== undefined ? selectedBar : 0));
  const [barDraft, setBarDraft] = useState<string>(() => String((selectedBar !== undefined ? selectedBar : 0) + 1));

  // Sync the Listen target bar whenever the user selects a bar on the canvas.
  useEffect(() => {
    if (selectedBar !== undefined) {
      const clamped = Math.max(0, Math.min(song.total - 1, selectedBar));
      setTargetBar(clamped);
      setBarDraft(String(clamped + 1));
    }
  }, [selectedBar, song.total]);

  const applyTargetBar = (nextZeroBased: number) => {
    const clamped = Math.max(0, Math.min(song.total - 1, nextZeroBased));
    setTargetBar(clamped);
    setBarDraft(String(clamped + 1));
  };

  const [state, setState] = useState<{ song: SongPayload; result?: AudioCheckResult; error?: string; busy?: boolean } | null>(null);
  const latest = useRef(song);
  const mountedRef = useRef(true);
  const checkSeq = useRef(0);
  const picSeq = useRef(0);
  const soundSeq = useRef(0);
  const pollCountRef = useRef(0);
  latest.current = song;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const run = useCallback(() => {
    const seq = ++checkSeq.current;
    pollCountRef.current = 0;
    setState({ song, busy: true });
    studioApi.checkScoreAudio(song).then(
      (result) => {
        if (mountedRef.current && checkSeq.current === seq && latest.current.name === song.name) setState({ song, result });
      },
      (e: unknown) => {
        if (mountedRef.current && checkSeq.current === seq && latest.current.name === song.name) {
          setState({ song, error: e instanceof Error ? e.message : String(e) });
        }
      },
    );
  }, [song]);
  const shown = state?.song.name === song.name ? state : null;
  // The first result is complete on its own. Add the second opinion when the detector has finished loading.
  useEffect(() => {
    if (!state?.result?.secondPending || pollCountRef.current >= 15) return;
    let current = true;
    const seq = checkSeq.current;
    const timer = window.setTimeout(() => {
      pollCountRef.current += 1;
      studioApi.checkScoreAudio(state.song).then(
        (result) => {
          if (current && mountedRef.current && checkSeq.current === seq) setState({ song: state.song, result });
        },
        () => {},
      );
    }, 4000);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [state]);
  const timing = shown?.result?.timing;
  const stale = shown?.result && shown.song !== song;
  const masked = Object.values(shown?.result?.families ?? {}).reduce((sum, f) => sum + (f.unreliable ? 0 : (f.masked ?? 0) + (f.unclear ?? 0)), 0);
  const beat = selectedBar === targetBar ? Math.floor((selectedCell ?? 0) / 4) : 0;
  const [enlarged, setEnlarged] = useState(false);
  const [stem, setStem] = useState("mix");
  const [stems, setStems] = useState<string[]>([]);
  const [activeFamily, setActiveFamily] = useState<string>("");
  const [expandedTimbreVoices, setExpandedTimbreVoices] = useState<Record<string, boolean>>({});
  const [picture, setPicture] = useState<{ song: SongPayload; bar: number; result?: SpectrogramResult; error?: string; loading?: boolean } | null>(null);
  const [sound, setSound] = useState<{ song: SongPayload; result?: TimbreResult; error?: string; busy?: boolean } | null>(null);
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  useEffect(() => {
    let current = true;
    if (song.hasAudio) studioApi.stemStatus(song.name).then((r) => { if (current) setStems(r.stems ?? []); }, () => {});
    return () => {
      current = false;
    };
  }, [song.name, song.hasAudio, state]);
  const draw = useCallback((nextStem = stem, nextBarZeroBased = targetBar) => {
    if (!song.hasAudio) return;
    const bar = nextBarZeroBased + 1;
    const seq = ++picSeq.current;
    setPicture((prev) => ({
      song,
      bar,
      result: prev?.song.name === song.name ? prev.result : undefined,
      loading: true,
    }));
    studioApi.spectrogram(song, bar, bar, nextStem).then(
      (result) => {
        if (mountedRef.current && picSeq.current === seq) setPicture({ song, bar, result, loading: false });
      },
      (e) => {
        if (mountedRef.current && picSeq.current === seq) {
          setPicture((prev) => ({
            song,
            bar,
            result: prev?.song.name === song.name ? prev.result : undefined,
            error: message(e),
            loading: false,
          }));
        }
      },
    );
  }, [song, stem, targetBar]);

  // Show the spectrogram immediately when Listen opens or the target bar / stem changes.
  useEffect(() => {
    if (!song.hasAudio) return;
    draw(stem, targetBar);
  }, [song.name, song.hasAudio, stem, targetBar, draw]);
  const compareSound = () => {
    const seq = ++soundSeq.current;
    setSound({ song, busy: true });
    studioApi.compareTimbre(song).then(
      (result) => {
        if (mountedRef.current && soundSeq.current === seq) setSound({ song, result });
      },
      (e) => {
        if (mountedRef.current && soundSeq.current === seq) setSound({ song, error: message(e) });
      },
    );
  };

  if (!song.hasAudio) {
    return (
      <div className="wb-check-card wb-check-empty">
        <Headphones size={16} aria-hidden="true" />
        <div>
          <strong>{label("暂无伴奏音频", "No backing audio yet")}</strong>
          <p className="wb-note">{label("请在上方工具栏点「加伴奏」导入音频，即可进行频段监听、鼓轨核对与频谱查看。", "Use Add audio in the toolbar to enable band listening, drum stem comparison, and spectrograms.")}</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="wb-check-bar-picker" role="group" aria-label={label("目标小节", "Target bar")}>
        <span className="wb-check-picker-label">{label("目标小节", "Target bar")}</span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={label("上一小节", "Previous bar")}
          disabled={targetBar <= 0}
          onClick={() => applyTargetBar(targetBar - 1)}
        >
          <ChevronLeft size={13} aria-hidden="true" />
        </Button>
        <Input
          type="number"
          uiSize="xs"
          mono
          min={1}
          max={song.total}
          aria-label={label("小节号", "Bar number")}
          value={barDraft}
          onChange={(e) => {
            setBarDraft(e.target.value);
            const n = parseInt(e.target.value, 10);
            if (Number.isInteger(n) && n >= 1 && n <= song.total) {
              setTargetBar(n - 1);
            }
          }}
          onBlur={() => setBarDraft(String(targetBar + 1))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              const n = parseInt(barDraft, 10);
              applyTargetBar(Number.isInteger(n) ? n - 1 : targetBar);
              e.currentTarget.blur();
            }
          }}
        />
        <span className="wb-check-muted">/ {song.total}</span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={label("下一小节", "Next bar")}
          disabled={targetBar >= song.total - 1}
          onClick={() => applyTargetBar(targetBar + 1)}
        >
          <ChevronRight size={13} aria-hidden="true" />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          className="wb-check-push-end"
          aria-label={label("跳到该小节", "Jump to bar")}
          title={label("在鼓谱中定位该小节", "Jump to this bar on the score")}
          onClick={() => onJump(targetBar)}
        >
          <Crosshair size={13} aria-hidden="true" />
        </Button>
      </div>

      <div className="wb-check-card">
        <h4 className="wb-check-section-title">{label("监听", "Listen")}</h4>
        <div className="wb-score-check-row" role="group" aria-label={label("听音频段", "Listening band")}>
          {FOCUS.map(([id, zh, en]) => (
            <Button
              key={id || "full"}
              size="xs"
              variant="toggle"
              active={listenFocus === id}
              aria-pressed={listenFocus === id}
              onClick={() => onListenFocus(id)}
            >
              {label(zh, en)}
            </Button>
          ))}
        </div>
        <div className="wb-score-check-row">
          {[0.5, 0.7, 1].map((rate) => (
            <Button
              key={rate}
              size="xs"
              variant="toggle"
              active={playRate === rate}
              aria-pressed={playRate === rate}
              onClick={() => onPlayRate(rate)}
            >
              {Math.round(rate * 100)}%
            </Button>
          ))}
          <Button size="xs" onClick={() => onAudition(targetBar)}>
            {label(`循环 #${targetBar + 1}`, `Loop #${targetBar + 1}`)}
          </Button>
          <Button
            id="loopBeat"
            size="xs"
            variant="ghost"
            onClick={() => onAudition(targetBar, [beat * 4, Math.min(4, barSteps(song, targetBar) - beat * 4)])}
          >
            {label(`只循环第 ${beat + 1} 拍`, `Loop beat ${beat + 1}`)}
          </Button>
        </div>
        {playRate < 1 && <p className="wb-note">{label("慢速会改变听感，定稿前回到 100% 复核。", "Slow playback can mislead. Confirm at 100%.")}</p>}
      </div>

      <div className="wb-check-card">
        <h4 className="wb-check-section-title">{label("与录音核对", "Compare with the recording")}</h4>
        <div className="wb-score-check-row">
          <Button id="compareAudio" size="sm" variant="primary" disabled={shown?.busy} onClick={run}>
            {shown?.busy ? label("核对中…", "Comparing…") : shown?.result ? label("重新核对", "Compare again") : label("核对鼓轨", "Compare drum stems")}
          </Button>
          {shown?.error && (
            <Button size="sm" variant="ghost" onClick={onSeparate}>
              {label("分离鼓轨", "Separate drums")}
            </Button>
          )}
        </div>
        {shown?.error && <p role="alert">{shown.error}</p>}
        {stale && <p className="wb-note">{label("谱面已修改，结果可能过期。", "The score changed. These results may be out of date.")}</p>}
        {shown?.result?.secondPending && <p className="wb-note">{label("识别器正在加载，稍后会补上它的意见。", "The detector is loading. Its opinion will be added shortly.")}</p>}
        {timing && (
          <p id="audioTiming" className="wb-score-check-row">
            <span>
              {label(`整体偏差 ${timing.medianMs} ms，前后漂移 ${timing.driftMs} ms`, `Overall ${timing.medianMs} ms, drift ${timing.driftMs} ms`)}
            </span>
            {timing.suggestedOffsetMs !== undefined && !stale && (
              <Button size="xs" onClick={() => onOffset(timing.suggestedOffsetMs!)}>
                {label("对齐", "Align")}
              </Button>
            )}
          </p>
        )}
        {shown?.result && (
          <ReviewQueue
            key={song.name}
            lang={lang}
            queue={reviewQueue(song, shown.result)}
            stems={stems}
            onJump={onJump}
            onEdit={onEdit}
            onKeep={onKeep}
            onCompareBeat={onCompareBeat}
          />
        )}
        {shown?.result && (() => {
          const familyEntries = Object.entries(shown.result.families);
          if (familyEntries.length === 0) return null;
          const currentFamilyName = familyEntries.some(([k]) => k === activeFamily) ? activeFamily : familyEntries[0][0];
          const currentFamily = shown.result.families[currentFamilyName];
          return (
            <div className="wb-family-panel">
              <div className="wb-family-tabs" role="tablist" aria-label={label("分轨鼓件", "Drum stems")}>
                {familyEntries.map(([name, f]) => {
                  const selected = name === currentFamilyName;
                  const issueCount = f.missing.length + f.extra.length;
                  const summary = f.silent
                    ? label("无信号", "silent")
                    : f.unreliable
                      ? label("待听原音", "unclear")
                      : `${f.matched}/${f.written}`;
                  return (
                    <button
                      key={name}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      className={`wb-family-tab${selected ? " active" : ""}`}
                      onClick={() => setActiveFamily(name)}
                    >
                      <span>{label(...(FAMILY[name] ?? [name, name]))}</span>
                      <span className="wb-family-tab-stat">{summary}</span>
                      {issueCount > 0 && <span className="wb-family-tab-dot" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              <div className="wb-family-detail">
                {currentFamily.unreliable && (
                  <p className="wb-note">
                    {label("这条分轨和谱对不上，多半是分离时混进了别的鼓。请直接听原音频。", "This stem does not follow the chart, usually because other drums were separated into it. Listen to the original instead.")}
                  </p>
                )}
                {(
                  [
                    ["missing", currentFamily.missing, "可能漏写", "Maybe missing"],
                    ["extra", currentFamily.extra, "录音里没听到", "Not heard"],
                  ] as const
                ).map(
                  ([key, list, zh, en]) =>
                    list.length > 0 && (
                      <div key={key} className="wb-score-check-bars">
                        <small>{label(zh, en)} ({list.length})</small>
                        {list.slice(0, 200).map((s, i) => (
                          <span key={i} title={`${s.sec}s`}>
                            {jump(s.bar, s.cell, s.drum)}
                          </span>
                        ))}
                      </div>
                    ),
                )}
                {!currentFamily.unreliable && currentFamily.missing.length === 0 && currentFamily.extra.length === 0 && (
                  <p className="wb-note">
                    {currentFamily.silent
                      ? label("该分轨无明显信号。", "No noticeable signal on this stem.")
                      : label("该鼓件与录音基本一致。", "This drum matches the recording.")}
                  </p>
                )}
              </div>
            </div>
          );
        })()}
        {masked > 0 && <p className="wb-note">{label(`另有 ${masked} 处太轻或被别的鼓件盖住，无法判断。`, `${masked} more attacks are too faint or covered to judge.`)}</p>}
        {shown?.result && <p className="wb-note">{label("分轨会串音，请逐处听过再改。", "Stems bleed. Listen before you change a note.")}</p>}
      </div>

      <div className="wb-check-card">
        <div className="wb-score-check-row">
          <h4 className="wb-check-section-title">{label("频谱", "Spectrogram")}</h4>
          <span className="wb-check-muted wb-check-push-end">#{targetBar + 1}</span>
        </div>
        <div className="wb-family-tabs" role="tablist" aria-label={label("频谱音轨", "Spectrogram track")}>
          {(
            [
              ["mix", label("原音频", "Full mix")],
              ...stems.map((s) => [s, s === "no_drums" ? label("无鼓伴奏", "No drums") : label(...(FAMILY[s] ?? [s, s]))] as const),
            ] as const
          ).map(([id, text]) => {
            const selected = stem === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`wb-family-tab${selected ? " active" : ""}`}
                onClick={() => {
                  setStem(id);
                }}
              >
                {text}
              </button>
            );
          })}
        </div>
        <div className="wb-spectrogram-stage" data-loading={picture?.loading || undefined}>
          {picture?.result && picture.song.name === song.name ? (
            <button
              type="button"
              className="wb-spectrogram-open"
              aria-label={label("放大频谱", "Enlarge spectrogram")}
              onClick={() => setEnlarged(true)}
            >
              <img
                className="wb-spectrogram"
                src={`data:${picture.result.mimeType};base64,${picture.result.dataBase64}`}
                alt={label(`第 ${picture.bar} 小节频谱，下方是谱上的音`, `Spectrogram of bar ${picture.bar} with written notes below`)}
              />
            </button>
          ) : (
            <div className="wb-spectrogram-placeholder">
              {picture?.error ? (
                <div className="wb-spectrogram-error">
                  <p role="alert">{picture.error}</p>
                  <Button size="xs" onClick={() => draw(stem, targetBar)}>
                    {label("重试", "Retry")}
                  </Button>
                </div>
              ) : (
                <span className="wb-note">
                  {picture?.loading ? label("正在加载频谱…", "Loading spectrogram…") : label("暂无频谱", "No spectrogram")}
                </span>
              )}
            </div>
          )}
          {picture?.loading && picture?.result && picture.song.name === song.name && (
            <span className="wb-spectrogram-loading" role="status" aria-label={label("正在更新频谱", "Updating spectrogram")}>
              <Loader2 size={12} className="wb-spin" aria-hidden="true" />
              <span>{label("加载中…", "Loading…")}</span>
            </span>
          )}
        </div>
        {picture?.error && picture?.result && picture.song.name === song.name && (
          <div className="wb-score-check-row">
            <p role="alert">{picture.error}</p>
            <Button size="xs" className="wb-check-push-end" onClick={() => draw(stem, targetBar)}>
              {label("重试", "Retry")}
            </Button>
          </div>
        )}

        {enlarged && picture?.result && (
          <ModalDialog
            open
            wide
            onOpenChange={setEnlarged}
            className="wb-lightbox-card"
            bodyClassName="wb-lightbox-body"
            backdropClassName="wb-lightbox-backdrop"
            closeLabel={label("关闭", "Close")}
            title={label(`第 ${picture.bar} 小节频谱`, `Bar ${picture.bar} spectrogram`)}
          >
            <img className="wb-lightbox-img" src={`data:${picture.result.mimeType};base64,${picture.result.dataBase64}`} alt="" />
          </ModalDialog>
        )}
      </div>

      <div className="wb-check-card">
        <div className="wb-score-check-row">
          <h4 className="wb-check-section-title">{label("比较音色", "Compare tone")}</h4>
          <Button id="compareTimbre" size="sm" className="wb-check-push-end" disabled={sound?.busy} onClick={compareSound}>
            {sound?.busy ? label("比较中…", "Comparing…") : label("比较音色", "Compare tone")}
          </Button>
        </div>
        <p className="wb-note">
          {label("找出和其他同名音不一样的几下，例如镲帽、闷镲、侧击，或被当成底鼓的贝斯。", "Finds strokes unlike the others with the same name: a bell, a choke, a cross-stick, or bass read as kick.")}
        </p>
        {sound?.error && <p role="alert">{sound.error}</p>}
        {sound?.result &&
          sound.song.name === song.name &&
          (Object.values(sound.result.voices).every((v) => v.unlike.length === 0 && !v.varied) ? (
            <p className="wb-note">{label("没有明显不同的音", "No stroke stands out")}</p>
          ) : (
            <div className="wb-timbre-groups">
              {Object.entries(sound.result.voices).map(([drum, v]) => {
                if (!v.varied && v.unlike.length === 0) return null;
                const expanded = Boolean(expandedTimbreVoices[drum]);
                const limit = expanded ? 40 : 8;
                const shownUnlike = v.unlike.slice(0, limit);
                const hiddenCount = Math.max(0, Math.min(v.unlike.length, 40) - limit);
                return (
                  <div key={drum} className="wb-timbre-group">
                    <div className="wb-score-check-row">
                      <strong className="wb-timbre-voice-name">{drumName(lang, drum)}</strong>
                      {v.unlike.length > 0 && <Badge>{v.unlike.length}</Badge>}
                      {v.varied ? (
                        <small className="wb-check-push-end">
                          {label(`${v.varied}/${v.strokes} 处变化较多`, `${v.varied}/${v.strokes} strokes vary`)}
                        </small>
                      ) : null}
                    </div>
                    {shownUnlike.length > 0 && (
                      <div className="wb-timbre-chips">
                        {shownUnlike.map((u, i) => (
                          <button
                            key={`${drum}${i}`}
                            type="button"
                            className="wb-timbre-chip"
                            onClick={() => onJump(u.bar - 1, u.cell, drum)}
                          >
                            <strong>#{u.bar}</strong>
                            <span>{u.why.map((w) => label(...(WHY[w] ?? [w, w]))).join(label("、", ", "))}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {hiddenCount > 0 && (
                      <Button
                        size="xs"
                        variant="ghost"
                        className="wb-timbre-more"
                        onClick={() => setExpandedTimbreVoices((prev) => ({ ...prev, [drum]: true }))}
                      >
                        {label(`展开其余 ${hiddenCount} 处`, `Show ${hiddenCount} more`)}
                      </Button>
                    )}
                    {expanded && v.unlike.length > 8 && (
                      <Button
                        size="xs"
                        variant="ghost"
                        className="wb-timbre-more"
                        onClick={() => setExpandedTimbreVoices((prev) => ({ ...prev, [drum]: false }))}
                      >
                        {label("收起", "Collapse")}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
      </div>
    </>
  );
}

function Arrange({ lang, song, selectedBar, check, onEdit, player }: Props & { check: ScoreCheckResult | null }) {
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  const start = String((selectedBar ?? 0) + 1);
  const [first, setFirst] = useState(start);
  const [last, setLast] = useState(start);
  const [plan, setPlan] = useState<{ song: SongPayload; range: string; result: StickingResult } | null>(null);
  const [options, setOptions] = useState<SimplifyOption[]>([]);
  const [easy, setEasy] = useState<{ song: SongPayload; result: SimplifyResult } | null>(null);
  const [stickingErr, setStickingErr] = useState("");
  const [grooveErr, setGrooveErr] = useState("");
  const [easierErr, setEasierErr] = useState("");
  const [groove, setGroove] = useState<{ song: SongPayload; range: string; result: GrooveResult } | null>(null);
  const range = `${first}-${last}`;
  const valid =
    [first, last].every((v) => /^\d+$/.test(v)) &&
    Number(first) >= 1 &&
    Number(first) <= Number(last) &&
    Number(last) <= song.total;
  const runSeq = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const fail = (seq: number, setErr: (msg: string) => void) => (e: unknown) => {
    if (mountedRef.current && runSeq.current === seq) setErr(e instanceof Error ? e.message : String(e));
  };
  const sticking = plan?.song === song && plan.range === range ? plan.result : null;
  const simpler = easy?.song === song ? easy.result : null;
  const removed = simpler ? Object.values(simpler.counts).reduce((a, b) => a + b, 0) : 0;

  return (
    <>
      <div className="wb-check-bar-picker" role="group" aria-label={label("目标范围", "Target range")}>
        <span className="wb-check-picker-label">{label("范围", "Range")}</span>
        <Input
          type="number"
          uiSize="xs"
          mono
          min={1}
          max={song.total}
          value={first}
          aria-label={label("起始小节", "First bar")}
          onChange={(e) => setFirst(e.target.value)}
        />
        <span>–</span>
        <Input
          type="number"
          uiSize="xs"
          mono
          min={1}
          max={song.total}
          value={last}
          aria-label={label("结束小节", "Last bar")}
          onChange={(e) => setLast(e.target.value)}
        />
        <Button
          size="xs"
          variant="ghost"
          className="wb-check-push-end"
          disabled={selectedBar === undefined}
          onClick={() => {
            const cur = String((selectedBar ?? 0) + 1);
            setFirst(cur);
            setLast(cur);
          }}
        >
          {label("用当前小节", "Use selected bar")}
        </Button>
      </div>
      {check && check.structure.fills.length > 0 && (
        <div className="wb-score-check-bars">
          <small>{label("过门快捷选", "Fills")}</small>
          {check.structure.fills.slice(0, 24).map((f) => (
            <button
              key={f.bar}
              type="button"
              className="wb-jump-chip"
              onClick={() => {
                setFirst(String(f.bar));
                setLast(String(Math.min(song.total, f.bar + 1)));
              }}
            >
              #{f.bar}
            </button>
          ))}
        </div>
      )}

      <div className="wb-check-card">
        <div className="wb-score-check-row">
          <h4 className="wb-check-section-title">{label("手序推算", "Sticking")}</h4>
          <Button
            id="suggestSticking"
            size="sm"
            className="wb-check-push-end"
            disabled={!valid}
            onClick={() => {
              setStickingErr("");
              const seq = ++runSeq.current;
              studioApi.suggestSticking(song, Number(first), Number(last), player).then(
                (result) => {
                  if (mountedRef.current && runSeq.current === seq) setPlan({ song, range, result });
                },
                fail(seq, setStickingErr),
              );
            }}
          >
            {label("推算", "Suggest")}
          </Button>
        </div>
        {sticking && (
          <div className="wb-score-check-row">
            <output>
              {sticking.edits.length === 0
                ? label("此范围没有手部音", "No hand strokes here")
                : sticking.playable
                  ? sticking.edits.map((e) => e.hand).join(" ").slice(0, 120)
                  : label("没有可行的手序，请先看演奏检查", "No workable sticking. See the playing check first")}
            </output>
            {sticking.edits.length > 0 && sticking.playable && (
              <Button id="applySticking" size="sm" variant="primary" onClick={() => onEdit({ sticking: sticking.edits })}>
                {label("写入", "Apply")}
              </Button>
            )}
          </div>
        )}
        {stickingErr && <p role="alert">{stickingErr}</p>}
      </div>

      <div className="wb-check-card">
        <div className="wb-score-check-row">
          <h4 className="wb-check-section-title">{label("相近的常见律动", "Similar known grooves")}</h4>
          <Button
            id="matchGroove"
            size="sm"
            className="wb-check-push-end"
            disabled={!valid}
            onClick={() => {
              setGrooveErr("");
              const seq = ++runSeq.current;
              studioApi.matchGroove(song, Number(first), Number(last), languageTag(lang)).then(
                (result) => {
                  if (mountedRef.current && runSeq.current === seq) setGroove({ song, range, result });
                },
                fail(seq, setGrooveErr),
              );
            }}
          >
            {label(`查找 #${first}–${last}`, `Find for #${first}–${last}`)}
          </Button>
        </div>
        {groove?.song === song &&
          groove.range === range &&
          (groove.result.matches.length === 0 ? (
            <p className="wb-note">{label("没有相近的律动", "Nothing similar")}</p>
          ) : (
            <>
              <ul className="wb-score-check-list">
                {groove.result.matches.map((m) => (
                  <li key={m.id}>
                    <div className="wb-score-check-row">
                      <strong>{m.name}</strong>
                      <Badge className="wb-check-push-end">{Math.round(m.score * 100)}%</Badge>
                    </div>
                    <small>
                      {m.pack} · {m.bpm} BPM
                    </small>
                    {m.missing.length > 0 && (
                      <small>
                        {label("它多了：", "It adds: ")}
                        {grooveDiff(lang, m.missing)}
                      </small>
                    )}
                    {m.extra.length > 0 && (
                      <small>
                        {label("它没有：", "It lacks: ")}
                        {grooveDiff(lang, m.extra)}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
              <p className="wb-note">{label("听不清时可作参考，不能证明录音里这样打。", "A reference for unclear spots, not proof of what was played.")}</p>
            </>
          ))}
        {grooveErr && <p role="alert">{grooveErr}</p>}
      </div>

      <div className="wb-check-card">
        <h4 className="wb-check-section-title">{label("简化版本", "Easier version")}</h4>
        {EASIER.map(([id, zh, en]) => (
          <label key={id} className="wb-form-check">
            <Checkbox
              checked={options.includes(id)}
              onChange={(e) => {
                setEasy(null);
                setOptions(e.target.checked ? [...options, id] : options.filter((o) => o !== id));
              }}
            />
            {label(zh, en)}
          </label>
        ))}
        <div className="wb-score-check-row">
          <Button
            id="previewEasier"
            size="sm"
            disabled={!options.length}
            onClick={() => {
              setEasierErr("");
              const seq = ++runSeq.current;
              studioApi.simplifyScore(song, options, player).then(
                (result) => {
                  if (mountedRef.current && runSeq.current === seq) setEasy({ song, result });
                },
                fail(seq, setEasierErr),
              );
            }}
          >
            {label("计算改动", "Preview")}
          </Button>
          {simpler && <output>{removed ? label(`${removed} 处改动`, `${removed} change${removed === 1 ? "" : "s"}`) : label("无需改动", "Nothing to change")}</output>}
          {simpler && removed > 0 && (
            <Button
              id="applyEasier"
              size="sm"
              variant="primary"
              onClick={() => onEdit({ cells: simpler.cells, tupletHits: simpler.tupletHits })}
            >
              {label("应用", "Apply")}
            </Button>
          )}
        </div>
        <p className="wb-note">{label("会改当前谱，可一次 Ctrl+Z 撤销。要保留原版，请先导出一份。", "This edits the open score and can be undone in one step (Ctrl+Z). Export a copy first to keep the original.")}</p>
        {easierErr && <p role="alert">{easierErr}</p>}
      </div>
    </>
  );
}
