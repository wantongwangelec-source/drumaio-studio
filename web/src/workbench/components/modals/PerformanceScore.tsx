import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { collectBarNoteOnsets, snapCursorCell, type CursorStepMode } from "../../../drummer-shared/utils/cursor";
import { sixteenthSteps } from "../../../drummer-shared/domain/meter";
import { renderScoreLegend, renderScoreSystem, SCORE_SYSTEM_INSET, type BarNotationMetrics, type ScoreLegendEntry, type ScoreMeasure } from "../../../drummer-shared/utils/vexflowRenderer";
import type { SongPayload } from "../../api/client";
import { SCORE_LEGEND_HEIGHT, SCORE_LEGEND_WIDTH } from "../../utils/scoreLegend";
import { scoreCursorX, SCORE_SYSTEM_HEIGHT, SCORE_SYSTEM_WIDTH } from "../../utils/scoreSystems";
import { tPair, tr, type Lang } from "../../i18n";

export interface ScorePosition { bar: number; cell: number }
export type ScoreMetadataField = "scoreTitle" | "subtitle" | "author";

function ScoreMetadataInput({ name, field, value, placeholder, onChange }: {
  name: string;
  field: ScoreMetadataField;
  value: string;
  placeholder?: string;
  onChange: (field: ScoreMetadataField, value: string) => void;
}) {
  return <input className="wb-score-metadata-input" aria-label={name} placeholder={placeholder} title={name} defaultValue={value} key={value}
    onBlur={(event) => {
      const next = event.currentTarget.value.trim();
      if (next !== value) onChange(field, next);
    }}
    onKeyDown={(event) => {
      if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
    }} />;
}

export function PerformanceScoreHeader({ song, legend, lang, onMetadataChange }: {
  song: SongPayload;
  legend: ScoreLegendEntry[];
  lang: Lang;
  onMetadataChange?: (field: ScoreMetadataField, value: string) => void;
}) {
  const legendHost = useRef<HTMLDivElement>(null);
  const [ghostRev, setGhostRev] = useState(0);
  useEffect(() => {
    const onChange = () => setGhostRev((n) => n + 1);
    window.addEventListener("drumaio:ghost-style-change", onChange);
    return () => window.removeEventListener("drumaio:ghost-style-change", onChange);
  }, []);
  useLayoutEffect(() => {
    if (legendHost.current) renderScoreLegend(legendHost.current, legend, SCORE_LEGEND_WIDTH, SCORE_LEGEND_HEIGHT);
  }, [legend, ghostRev]);
  const title = song.scoreTitle || song.name;
  const hasCustomAuthor = Boolean(song.author && song.author.trim() && song.author.trim() !== "Drumaio");
  const authorInSubtitle = !song.subtitle && hasCustomAuthor;
  const subtitleText = authorInSubtitle ? song.author : song.subtitle;
  const subtitleField: ScoreMetadataField = authorInSubtitle ? "author" : "subtitle";
  const rightCornerAuthor = authorInSubtitle ? "Drumaio" : (song.author || "Drumaio");
  return <header className="wb-score-header">
    <h1>{onMetadataChange
      ? <ScoreMetadataInput name={tPair(lang, "谱面标题", "Score title")} placeholder={tPair(lang, "添加谱面标题", "Add score title")} field="scoreTitle" value={title} onChange={onMetadataChange} />
      : title}</h1>
    <p className="wb-score-subtitle">{onMetadataChange
      ? <ScoreMetadataInput name={authorInSubtitle ? tPair(lang, "作者", "Author") : tPair(lang, "副标题", "Subtitle")} placeholder={authorInSubtitle ? tPair(lang, "添加作者", "Add author") : tPair(lang, "添加副标题", "Add subtitle")} field={subtitleField} value={subtitleText} onChange={onMetadataChange} />
      : subtitleText}</p>
    <div className="wb-score-meta">
      <span className="wb-score-tempo">
        <span>♩</span> = {song.bpm}
        {song.grooveFeel === "shuffle-8" && <span className="wb-score-feel">{tr(lang, "feelShuffle8")}</span>}
      </span>
      {legend.length > 0 && <div className="wb-score-legend">
        <div ref={legendHost} aria-hidden="true" />
        <div className="wb-score-legend-labels">
          {legend.map(({ drum, variant, label }) => <span className="wb-score-legend-label" key={`${drum}-${variant}`}>{label}</span>)}
        </div>
      </div>}
      <span className="wb-score-author">{onMetadataChange
        ? <ScoreMetadataInput name={tPair(lang, "署名", "Credit")} field="author" value={rightCornerAuthor} onChange={onMetadataChange} />
        : rightCornerAuthor}</span>
    </div>
  </header>;
}

export const PerformanceScoreSystem = memo(function PerformanceScoreSystem({
  lang, measures, drums, naturalSpacing, selectedBar, onSelectBar, restPosition, readPosition, cursorStep = "sixteenth", print = false,
}: {
  lang: Lang;
  measures: ScoreMeasure[];
  drums: string[];
  naturalSpacing: boolean;
  selectedBar: number;
  onSelectBar?: (barIndex: number, cell: number) => void;
  restPosition?: ScorePosition;
  readPosition?: () => ScorePosition | undefined;
  cursorStep?: CursorStepMode;
  print?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const metrics = useRef<BarNotationMetrics[]>([]);
  const cursor = useRef<HTMLSpanElement>(null);
  const [ghostRev, setGhostRev] = useState(0);
  useEffect(() => {
    const onChange = () => setGhostRev((n) => n + 1);
    window.addEventListener("drumaio:ghost-style-change", onChange);
    return () => window.removeEventListener("drumaio:ghost-style-change", onChange);
  }, []);
  const spacingMode = naturalSpacing ? "natural" : "grid";
  const measureOnsets = useMemo(
    () =>
      cursorStep === "note"
        ? measures.map((m) =>
            m.endBar > m.startBar
              ? [0]
              : collectBarNoteOnsets(m.grid, sixteenthSteps(m.meter), m.tuplets),
          )
        : undefined,
    [cursorStep, measures],
  );
  useLayoutEffect(() => {
    if (host.current) metrics.current = renderScoreSystem(host.current, measures, drums, {
      width: SCORE_SYSTEM_WIDTH, height: SCORE_SYSTEM_HEIGHT, spacingMode, omitInitialBarNumber: print,
    });
  }, [measures, drums, spacingMode, print, ghostRev]);
  useLayoutEffect(() => {
    if (print || (!restPosition && !readPosition) || !cursor.current) return;
    const cursorEl = cursor.current;
    const hostEl = host.current;
    let hostWidth = hostEl?.offsetWidth ?? 0;
    let lastPx = Number.NaN;
    let lastLeft = "";
    const observer =
      readPosition && hostEl && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            hostWidth = hostEl.offsetWidth;
          })
        : null;
    if (observer && hostEl) observer.observe(hostEl);
    let frame = 0;
    const draw = () => {
      const current = readPosition?.() ?? restPosition;
      const index = current ? measures.findIndex((bar) => current.bar >= bar.startBar && current.bar <= bar.endBar) : -1;
      if (index >= 0 && current && metrics.current[index]) {
        const measure = measures[index];
        const cell = snapCursorCell(current.cell, 16 / measure.meter[1], cursorStep, measureOnsets?.[index]);
        const rawX = scoreCursorX(measure, metrics.current[index], current.bar, cell);
        if (readPosition && hostWidth > 0) {
          const px = (rawX * hostWidth) / SCORE_SYSTEM_WIDTH;
          if (!(Math.abs(px - lastPx) < 0.5)) {
            lastPx = px;
            if (cursorEl.style.left !== "0px") cursorEl.style.left = "0px";
            cursorEl.style.transform = `translate3d(${(px - 8).toFixed(1)}px, 0, 0)`;
          }
        } else {
          const nextLeft = `${rawX * 100 / SCORE_SYSTEM_WIDTH}%`;
          if (nextLeft !== lastLeft) {
            lastLeft = nextLeft;
            if (cursorEl.style.transform) cursorEl.style.transform = "";
            cursorEl.style.left = nextLeft;
          }
        }
      }
      if (readPosition) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [measures, measureOnsets, restPosition, readPosition, spacingMode, cursorStep, print]);

  let x = 0;
  return (
    <div className="wb-print-system" data-spacing={spacingMode} data-system-start={measures[0].startBar}>
      <div ref={host} />
      {!print && (restPosition || readPosition) && <span ref={cursor} aria-hidden="true" className="wb-performance-cursor" />}
      {onSelectBar && (
        <div className="wb-print-measures no-print">
          {measures.flatMap((measure, index) => {
            const { startBar, endBar, width } = measure;
            const barWidth = (width + (index === 0 ? SCORE_SYSTEM_INSET : 0)) / (endBar - startBar + 1);
            return Array.from({ length: endBar - startBar + 1 }, (_, offset) => {
              const bar = startBar + offset;
              const left = x;
              x += barWidth;
              const label = tPair(lang, `第 ${bar + 1} 小节`, `Bar ${bar + 1}`);
              return <button
                key={bar}
                type="button"
                data-performance-bar={bar}
                aria-label={label}
                title={label}
                aria-pressed={selectedBar === bar}
                tabIndex={selectedBar === bar ? 0 : -1}
                style={{ left: `${left * 100 / SCORE_SYSTEM_WIDTH}%`, width: `${barWidth * 100 / SCORE_SYSTEM_WIDTH}%` }}
                onClick={(event) => {
                  const render = metrics.current[index];
                  const rect = host.current?.getBoundingClientRect();
                  if (!event.detail || !rect?.width || !render) return onSelectBar(bar, 0);
                  const px = (event.clientX - rect.left) * SCORE_SYSTEM_WIDTH / rect.width;
                  let cell = 0;
                  while (
                    cell + 1 < render.cellsPerBar &&
                    (scoreCursorX(measure, render, bar, cell) + scoreCursorX(measure, render, bar, cell + 1)) / 2 <= px
                  ) {
                    cell++;
                  }
                  onSelectBar(bar, cell);
                }}
              />;
            });
          })}
        </div>
      )}
    </div>
  );
});
