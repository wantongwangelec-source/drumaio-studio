import { ChevronDown } from "lucide-react";
import { useState } from "react";
import type { ExpertChange } from "../api/client";
import { expertKey, type ExpertAction, type ExpertGroups } from "../editor/expertReview";
import { tPair, type Lang } from "../i18n";
import { Button } from "../ui/Button";
import { drumLabels } from "../utils/scoreLegend";

interface Props {
  lang: Lang;
  groups: ExpertGroups;
  onJump: (change: ExpertChange) => void;
  onAction: (action: ExpertAction, changes: ExpertChange[]) => void;
}

function difference(change: ExpertChange, reverse: boolean) {
  const from = reverse ? change.after : change.before;
  const to = reverse ? change.before : change.after;
  return { remove: from.filter(d => !to.includes(d)), add: to.filter(d => !from.includes(d)) };
}

function changeLabel(lang: Lang, change: ExpertChange, reverse: boolean) {
  const { remove, add } = difference(change, reverse);
  const label = (names: string[]) => names.map(d => drumLabels[d] ? tPair(lang, ...drumLabels[d]) : d).join(" + ");
  if (remove.length && add.length) return `${label(remove)} → ${label(add)}`;
  return add.length ? tPair(lang, "添加 ", "Add ") + label(add) : tPair(lang, "移除 ", "Remove ") + label(remove);
}

function practiceName(lang: Lang, change: ExpertChange) {
  switch (change.practice) {
    case "tambourine": return tPair(lang, "疑似铃鼓", "Possible tambourine");
    case "shaker": return tPair(lang, "疑似沙锤", "Possible shaker");
    case "clap": return tPair(lang, "疑似拍手", "Possible handclaps");
  }
}

function substituteName(lang: Lang, change: ExpertChange) {
  return change.practice === "clap" ? tPair(lang, "军鼓", "Snare") : tPair(lang, "闭镲", "Closed hi-hat");
}

function practiceSections(changes: ExpertChange[]) {
  const sections: ExpertChange[][] = [];
  const latest = new Map<ExpertChange["practice"], ExpertChange[]>();
  for (const change of changes) {
    let section = latest.get(change.practice);
    if (!section || change.bar > section[section.length - 1].bar + 1) {
      section = [];
      latest.set(change.practice, section);
      sections.push(section);
    }
    section.push(change);
  }
  return sections;
}

function practiceSummary(lang: Lang, section: ExpertChange[]) {
  const first = section[0];
  const last = section[section.length - 1];
  const range = first.bar === last.bar ? String(first.bar) : `${first.bar}–${last.bar}`;
  const label = `${practiceName(lang, first)} → ${substituteName(lang, first)}`;
  const accents = section.filter(c => c.accent).length;
  const count = tPair(lang, `${section.length} 击`, `${section.length} hits`);
  const detail = accents ? count + tPair(lang, ` · ${accents} 重音`, ` · ${accents} accents`) : count;
  return { range, label, detail };
}

function practiceConfirmation(lang: Lang, changes: ExpertChange[], revert: boolean) {
  const n = changes.length;
  const parts = [...new Set(changes.map(c => substituteName(lang, c)))].join(" / ");
  const operation = revert
    ? tPair(lang, `将移除 ${n} 处已添加的${parts}，恢复选中位置的原谱。`,
      `Remove the added ${parts} at ${n} positions and restore the original score there.`)
    : tPair(lang, `将在 ${n} 处加入${parts}，供标准鼓组练习。原曲的打击乐音色是推测结果。`,
      `Add ${parts} at ${n} positions for kit practice. The original percussion sound is an estimate.`);
  return {
    title: revert ? tPair(lang, "回退练习编配？", "Revert practice arrangement?")
      : tPair(lang, "应用练习编配？", "Apply practice arrangement?"),
    message: operation + tPair(lang, "可一次撤销整批修改。", " You can undo the entire batch."),
    confirmLabel: revert ? tPair(lang, "确认回退", "Confirm revert") : tPair(lang, "确认应用", "Confirm edits"),
    cancelLabel: tPair(lang, "取消", "Cancel"),
  };
}

export function expertConfirmation(lang: Lang, changes: ExpertChange[], revert: boolean) {
  if (changes[0]?.practice) return practiceConfirmation(lang, changes, revert);
  let added = 0, removed = 0;
  for (const change of changes) {
    const { remove, add } = difference(change, revert);
    added += add.length;
    removed += remove.length;
  }
  const n = changes.length;
  const operations = [
    added && tPair(lang, `添加 ${added} 个击打`, `add ${added} hit${added === 1 ? "" : "s"}`),
    removed && tPair(lang, `移除 ${removed} 个击打`, `remove ${removed} hit${removed === 1 ? "" : "s"}`),
  ].filter(Boolean).join(tPair(lang, "、", " and "));
  return {
    title: revert ? tPair(lang, "回退选中的校对修改？", "Revert selected edits?")
      : tPair(lang, "应用选中的校对建议？", "Apply selected edits?"),
    message: tPair(lang,
      `将在 ${n} 处${operations}。\n${revert ? "选中位置将恢复到原谱，建议重新进入待选列表。" : "这些改动来自编曲和演奏推断，可能有误。"}操作后可一次撤销。`,
      `This will ${operations} across ${n} position${n === 1 ? "" : "s"}.\n${revert ? "Restored positions will return to the suggestion list." : "Arrangement and playing inferences can be wrong."} You can undo the batch in one step.`),
    confirmLabel: revert ? tPair(lang, "确认回退", "Confirm revert") : tPair(lang, "确认应用", "Confirm edits"),
    cancelLabel: tPair(lang, "取消", "Cancel"),
  };
}

export function ExpertReviewPanel(props: Props) {
  const { lang, groups } = props;
  const [practiceSelected, setPracticeSelected] = useState(false);
  const corrections = {
    pending: groups.pending.filter(c => !c.practice),
    applied: groups.applied.filter(c => !c.practice),
  };
  const arrangements = {
    pending: groups.pending.filter(c => c.practice),
    applied: groups.applied.filter(c => c.practice),
  };
  const hasCorrections = corrections.pending.length + corrections.applied.length > 0;
  const hasPractice = arrangements.pending.length + arrangements.applied.length > 0;
  const practice = hasPractice && (practiceSelected || !hasCorrections);
  return (
    <section className="wb-expert">
      {hasCorrections && hasPractice && (
        <div className="wb-review-tabs">
          <button type="button" aria-pressed={!practice} onClick={() => setPracticeSelected(false)}>
            {tPair(lang, "识别纠错", "Corrections")}
          </button>
          <button type="button" id="practiceTab" aria-pressed={practice} onClick={() => setPracticeSelected(true)}>
            {tPair(lang, "练习编配", "Practice arrangement")}
          </button>
        </div>
      )}
      <ReviewGroup key={practice ? "practice" : "expert"} {...props} practice={practice}
        groups={practice ? arrangements : corrections} />
    </section>
  );
}

function ReviewGroup(props: Props & { practice: boolean }) {
  const { lang, practice, groups: { pending, applied } } = props;
  const [showApplied, setShowApplied] = useState(false);
  const revert = applied.length > 0 && (showApplied || !pending.length);
  return (
    <>
      <div className="wb-expert-head">
        <strong>{practice ? tPair(lang, "练习编配建议", "Practice parts") : tPair(lang, "校对建议", "Suggested edits")}</strong>
        {pending.length > 0 && (
          <Button size="xs" variant="toggle" active={!revert} aria-pressed={!revert} onClick={() => setShowApplied(false)}>
            {tPair(lang, "未应用", "Pending")} {pending.length}
          </Button>
        )}
        {applied.length > 0 && (
          <Button id={practice ? "practiceApplied" : "expertApplied"} size="xs" variant="toggle" active={revert}
            aria-pressed={revert} onClick={() => setShowApplied(true)}>
            {tPair(lang, "已应用", "Applied")} {applied.length}
          </Button>
        )}
      </div>
      <p>{revert ? tPair(lang, "仅列出仍可回退的位置，回退后可重新选择。", "Only matching positions can be restored. They will be available again.")
        : practice ? tPair(lang, "用常见鼓件练习原曲的打击乐节奏。可整段选择，或展开逐拍核对。", "Play the percussion on a standard kit. Select a section or expand it to review each hit.")
        : tPair(lang, "根据编曲和演奏习惯推断，确认前不会改谱。点击小节号可定位。", "These inferences need your approval. Click a bar number to inspect it.")}</p>
      <ExpertRows key={revert ? "applied" : "pending"} {...props} revert={revert} />
    </>
  );
}

function ExpertRows({ lang, groups, onJump, onAction, revert, practice }: Props & { revert: boolean; practice: boolean }) {
  const rows = revert ? groups.applied : groups.pending;
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const selected = rows.filter(row => selection.has(expertKey(row)));
  const all = selected.length === rows.length;
  const toggle = (items: ExpertChange[], checked: boolean) => setSelection(previous => {
    const next = new Set(previous);
    for (const change of items) {
      if (checked) next.add(expertKey(change));
      else next.delete(expertKey(change));
    }
    return next;
  });
  const row = (change: ExpertChange) => {
    const key = expertKey(change);
    const beat = Math.floor(change.cell / 4) + 1;
    const position = tPair(lang, `第 ${beat} 拍`, `Beat ${beat}`) + ["", " e", " &", " a"][change.cell % 4];
    const label = practice
      ? (revert ? tPair(lang, "移除 ", "Remove ") : "") + substituteName(lang, change)
        + (change.accent ? tPair(lang, " · 重音", " · Accent") : "")
      : changeLabel(lang, change, revert);
    return (
      <div key={key} className="wb-expert-row">
        <button type="button" className="wb-jump-chip" onClick={() => onJump(change)}>#{change.bar}</button>
        <label>
          <input type="checkbox" checked={selection.has(key)} onChange={e => toggle([change], e.target.checked)}
            aria-label={`#${change.bar} ${position} ${label}`} />
          <span>{position}</span>
          <strong>{label}</strong>
        </label>
      </div>
    );
  };
  const section = (changes: ExpertChange[]) => {
    const key = expertKey(changes[0]);
    const { range, label, detail } = practiceSummary(lang, changes);
    const count = changes.filter(c => selection.has(expertKey(c))).length;
    const open = expanded.has(key);
    return (
      <div className="wb-practice-section" key={key}>
        <div className="wb-practice-summary">
          <input type="checkbox" checked={count === changes.length}
            ref={el => { if (el) el.indeterminate = count > 0 && count < changes.length; }}
            aria-label={`#${range} ${label}`} onChange={e => toggle(changes, e.target.checked)} />
          <button type="button" className="wb-jump-chip" onClick={() => onJump(changes[0])}>#{range}</button>
          <button type="button" aria-expanded={open} className="wb-practice-detail" onClick={() => setExpanded(prev => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
          })}>
            <strong>{revert ? tPair(lang, "回退 ", "Revert ") : ""}{label}</strong>
            <span>{detail}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
        </div>
        {open && changes.map(row)}
      </div>
    );
  };
  return (
    <>
      <div className="wb-expert-list">
        {practice ? practiceSections(rows).map(section) : rows.map(row)}
      </div>
      <div className="wb-expert-actions">
        <label>
          <input id={practice ? "practiceSelectAll" : "expertSelectAll"} type="checkbox" checked={all}
            ref={el => { if (el) el.indeterminate = selected.length > 0 && !all; }}
            onChange={() => setSelection(new Set(all ? [] : rows.map(expertKey)))} />
          {tPair(lang, "全选", "All")} · {selected.length}/{rows.length}
        </label>
        {!revert && (
          <Button id={practice ? "practiceKeep" : "expertKeep"} size="sm" variant="ghost"
            disabled={!selected.length} onClick={() => onAction("keep", selected)}>
            {tPair(lang, "保留原谱", "Keep original")}
          </Button>
        )}
        <Button id={(practice ? "practice" : "expert") + (revert ? "Revert" : "Apply")} size="sm" variant="primary"
          disabled={!selected.length} onClick={() => onAction(revert ? "revert" : "apply", selected)}>
          {revert ? tPair(lang, "回退所选…", "Revert selected…")
            : practice ? tPair(lang, "应用替代编配…", "Apply arrangement…") : tPair(lang, "应用所选…", "Apply selected…")}
        </Button>
      </div>
    </>
  );
}
