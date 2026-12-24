import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CornerDownLeft, Metronome, Pause, Play, Printer, Square, Timer, Undo2 } from "lucide-react";
import type { CursorStepMode } from "../../../drummer-shared/utils/cursor";
import type { SongPayload } from "../../api/client";
import { barCellCounts, playbackPosition, type PlaybackState } from "../../audio/engine";
import { computeBarStarts } from "../../editor/history";
import { tPair, tr, type Lang } from "../../i18n";
import { Button, Input, ModalDialog, Separator } from "../../ui";
import { scoreLegendEntries } from "../../utils/scoreLegend";
import { buildScoreSystems, paginateScore, type PrintOrientation } from "../../utils/scoreSystems";
import { PerformanceScoreHeader, PerformanceScoreSystem, type ScoreMetadataField, type ScorePosition } from "./PerformanceScore";
import { PerformanceVideo } from "./PerformanceVideo";
import { ChannelVolume } from "../ChannelVolume";
import { DEFAULT_PERFORMANCE_MIX, type PerformanceMix } from "../../audio/performanceMix";

export function PerformanceModal({ lang, song, naturalSpacing = false, cursorStep = "sixteenth", initialBar = 0, initialCell = 0, hasNoDrumsStem = false, bgmStem, separatingStem = false, onBgmStemChange, countInActive = false, metronomeActive = false, onToggleCountIn, onToggleMetronome, onSystemBreakChange,
  playback, readPlaybackTime, onPlayback, onMetadataChange, onDrumVolChange, onBgmVolChange, onClose, mix = DEFAULT_PERFORMANCE_MIX }: {
  lang: Lang;
  song: SongPayload;
  naturalSpacing?: boolean;
  cursorStep?: CursorStepMode;
  initialBar?: number;
  initialCell?: number;
  hasNoDrumsStem?: boolean;
  bgmStem?: "" | "no_drums" | "drums";
  separatingStem?: boolean;
  onBgmStemChange?: (stem: "" | "no_drums" | "drums") => void;
  countInActive?: boolean;
  metronomeActive?: boolean;
  onToggleCountIn?: () => void;
  onToggleMetronome?: () => void;
  onSystemBreakChange?: (barIndex: number, enabled: boolean) => void;
  playback?: PlaybackState;
  readPlaybackTime?: () => number | undefined;
  onPlayback?: (action: "play" | "pause" | "stop", bar?: number, cell?: number, stem?: string) => void;
  mix?: PerformanceMix;
  onMetadataChange?: (field: ScoreMetadataField, value: string) => void;
  onDrumVolChange?: (vol: number) => void;
  onBgmVolChange?: (vol: number) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"score" | "pdf">("score");
  const [legendOn, setLegendOn] = useState(() => localStorage.getItem("studio.scoreLegend") === "1");
  const [legendLang, setLegendLang] = useState<Lang>(() => localStorage.getItem("studio.scoreLegendLang") === "en" ? "en" : "zh");
  const [orientation, setOrientation] = useState<PrintOrientation>(() => localStorage.getItem("studio.pdfOrientation") === "portrait" ? "portrait" : "landscape");
  const [autoLayout, setAutoLayout] = useState<boolean>(() => {
    const saved = localStorage.getItem("studio.scoreAutoLayout");
    return saved === null ? naturalSpacing : saved === "1";
  });
  const [wideThirtySeconds, setWideThirtySeconds] = useState(() => localStorage.getItem("studio.wide32nd") !== "0");
  const [showBarBpm, setShowBarBpm] = useState(() => localStorage.getItem("studio.scoreBarBpm") !== "0");
  const [position, setPosition] = useState<ScorePosition>({ bar: Math.min(initialBar, Math.max(0, song.total - 1)), cell: initialCell });
  const [recording, setRecording] = useState(false);
  const [localStem, setLocalStem] = useState(() => (song.removeDrumsFromBgm && hasNoDrumsStem ? "no_drums" : ""));
  const stem = bgmStem !== undefined ? bgmStem : localStem;
  const setStem = (next: string) => {
    const normalized: "" | "no_drums" | "drums" = next === "no_drums" || next === "drums" ? next : "";
    if (onBgmStemChange) onBgmStemChange(normalized);
    else setLocalStem(normalized);
  };
  const [localVolumes, setLocalVolumes] = useState<{ drum?: number; bgm?: number }>({});
  const effectiveMix = useMemo<PerformanceMix>(() => ({
    ...mix,
    drumVolume: onDrumVolChange ? mix.drumVolume : (localVolumes.drum ?? mix.drumVolume),
    backingVolume: onBgmVolChange ? mix.backingVolume : (localVolumes.bgm ?? mix.backingVolume),
  }), [mix, localVolumes, onDrumVolChange, onBgmVolChange]);
  const handleDrumVol = useCallback((vol: number) => {
    if (onDrumVolChange) onDrumVolChange(vol);
    else setLocalVolumes((prev) => ({ ...prev, drum: vol }));
  }, [onDrumVolChange]);
  const handleBgmVol = useCallback((vol: number) => {
    if (onBgmVolChange) onBgmVolChange(vol);
    else setLocalVolumes((prev) => ({ ...prev, bgm: vol }));
  }, [onBgmVolChange]);
  const [localCountIn, setLocalCountIn] = useState(false);
  const [localMetronome, setLocalMetronome] = useState(false);
  const effectiveCountIn = onToggleCountIn ? countInActive : localCountIn;
  const effectiveMetronome = onToggleMetronome ? metronomeActive : localMetronome;
  const handleToggleCountIn = () => {
    if (onToggleCountIn) onToggleCountIn();
    else setLocalCountIn((v) => !v);
  };
  const handleToggleMetronome = () => {
    if (onToggleMetronome) onToggleMetronome();
    else setLocalMetronome((v) => !v);
  };
  const [recordControls, setRecordControls] = useState<HTMLDivElement | null>(null);
  const [recordStatus, setRecordStatus] = useState<HTMLDivElement | null>(null);
  const exitVideoPreview = useRef<(() => boolean) | null>(null);
  const scoreHost = useRef<HTMLDivElement>(null);
  const pendingBarFocus = useRef<number | null>(null);
  const systems = useMemo(
    () => buildScoreSystems(song, autoLayout, wideThirtySeconds, showBarBpm),
    [song, autoLayout, wideThirtySeconds, showBarBpm],
  );
  const pages = useMemo(() => paginateScore(systems, orientation), [systems, orientation]);
  const legend = useMemo(() => legendOn ? scoreLegendEntries(song, legendLang) : [], [song, legendOn, legendLang]);
  const cells = useMemo(() => barCellCounts(song), [song]);
  const starts = useMemo(() => computeBarStarts(song.total, song.bpm, song.barBpm, song.ts, cells), [song, cells]);
  const playing = Boolean(playback?.playing);
  const active = playback?.playing ? { bar: playback.barIndex, cell: playback.cellIndex } : position;
  const activeSystem = systems.find((row) => row[0].startBar <= active.bar && row[row.length - 1].endBar >= active.bar);

  const readPosition = useCallback(() => {
    const time = readPlaybackTime?.();
    if (time === undefined || song.total === 0) return undefined;
    const next = playbackPosition(time, starts, cells, song.grooveFeel ?? "straight");
    return { bar: next.barIndex, cell: next.cellIndex + next.cellFraction };
  }, [cells, readPlaybackTime, song.grooveFeel, song.total, starts]);

  useLayoutEffect(() => {
    const bar = pendingBarFocus.current;
    if (bar === null) return;
    pendingBarFocus.current = null;
    scoreHost.current?.querySelector<HTMLButtonElement>(`[data-performance-bar="${bar}"]`)?.focus({ preventScroll: true });
  }, [systems]);
  useLayoutEffect(() => {
    if (!playing || mode !== "score" || !activeSystem || !readPlaybackTime) return;
    const body = scoreHost.current?.closest<HTMLElement>(".wb-performance-body");
    const system = body?.querySelector<HTMLElement>(`[data-system-start="${activeSystem[0].startBar}"]`);
    if (!body || !system) return;
    const start = starts[activeSystem[0].startBar];
    const end = starts[activeSystem[activeSystem.length - 1].endBar + 1];
    const systemTop = system.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
    const scrollSpan = system.offsetHeight + 8;
    const halfViewport = body.clientHeight / 2;
    let frame = 0;
    const follow = () => {
      const time = readPlaybackTime();
      if (time === undefined) return;
      const progress = Math.min(1, Math.max(0, (time - start) / (end - start)));
      body.scrollTop = Math.max(0, systemTop + scrollSpan * progress - halfViewport);
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [activeSystem, mode, playing, readPlaybackTime, starts]);

  const nearestBreak = (bar: number) => song.systemBreaks.reduce(
    (nearest, start) => start > 1 && start <= bar + 1 ? Math.max(nearest, start - 1) : nearest, -1,
  );
  const changeBreak = (bar: number, enabled: boolean, keepFocus = false) => {
    const target = enabled ? bar : nearestBreak(bar);
    if (!onSystemBreakChange || target <= 0 || (enabled && song.systemBreaks.includes(target + 1))) return;
    if (keepFocus) pendingBarFocus.current = bar;
    onSystemBreakChange(target, enabled);
  };
  const selectBar = useCallback((bar: number, cell = 0) => {
    setPosition({ bar, cell });
    if (playing) onPlayback?.("play", bar, cell, stem);
  }, [onPlayback, playing, stem]);
  const pause = () => {
    const now = readPosition() ?? active;
    setPosition({ bar: now.bar, cell: Math.floor(now.cell) });
    onPlayback?.("pause");
  };
  const handleBack = useCallback(() => {
    if (exitVideoPreview.current?.()) return;
    onClose();
  }, [onClose]);
  const row = (measures: typeof systems[number], print: boolean) => (
    <PerformanceScoreSystem key={measures[0].startBar} lang={lang} measures={measures} drums={song.drums}
      naturalSpacing={autoLayout} selectedBar={measures === activeSystem ? active.bar : -1}
      onSelectBar={onSystemBreakChange || onPlayback ? selectBar : undefined}
      restPosition={!print && !playing && measures === activeSystem ? position : undefined}
      readPosition={!print && playing && measures === activeSystem ? readPosition : undefined}
      cursorStep={cursorStep} print={print} />
  );

  return <ModalDialog open wide hideCloseButton className="wb-performance-modal" bodyClassName="wb-performance-body"
    onOpenChange={(open) => { if (!open) onClose(); }} closeLabel={tPair(lang, "返回", "Back")}
    title={<span className="wb-sr-only">{`${tr(lang, "performancePrint")} — ${song.scoreTitle || song.name}`}</span>}
    headerExtra={<>
      <Button size="sm" variant="ghost" className="wb-performance-back" onClick={handleBack} aria-label={tPair(lang, "返回", "Back")}>
        <ArrowLeft size={13} aria-hidden="true" />
        <span>{tPair(lang, "返回", "Back")}</span>
      </Button>
      <Separator orientation="vertical" />

      <div className="wb-segmented-bar" role="group" aria-label={tPair(lang, "视图模式", "View mode")}>
        <Button size="sm" variant="toggle" active={mode === "score"} aria-pressed={mode === "score"} disabled={recording}
          onClick={() => setMode("score")}>{tPair(lang, "动态鼓谱", "Dynamic score")}</Button>
        <Button size="sm" variant="toggle" active={mode === "pdf"} aria-pressed={mode === "pdf"} disabled={recording}
          onClick={() => { if (playing) pause(); setMode("pdf"); }}>{tPair(lang, "PDF 分页", "PDF pages")}</Button>
      </div>
      <Separator orientation="vertical" />

      <div className="wb-toolbar-group wb-performance-style-group" role="group" aria-label={tPair(lang, "鼓谱绘制风格", "Score drawing style")}>
        <Button id="perfAutoLayoutBtn" size="sm" variant="toggle" active={autoLayout} aria-pressed={autoLayout} disabled={recording}
          title={tPair(lang, "自动调节音符间距与小节宽度（不严格按 16 分均分）", "Automatically adapt note spacing and measure widths")}
          onClick={() => { setAutoLayout(!autoLayout); localStorage.setItem("studio.scoreAutoLayout", autoLayout ? "0" : "1"); }}>
          <span>{tPair(lang, "自动布局", "Auto layout")}</span>
        </Button>
        <Button size="sm" variant="toggle" active={autoLayout ? true : wideThirtySeconds} aria-pressed={autoLayout ? true : wideThirtySeconds} disabled={recording || autoLayout}
          title={autoLayout
            ? tPair(lang, "已由自动布局接管小节宽度", "Managed automatically by Auto layout")
            : tPair(lang, "为包含 32 分音符的小节加倍宽度", "Double width for bars containing 32nd notes")}
          onClick={() => { setWideThirtySeconds(!wideThirtySeconds); localStorage.setItem("studio.wide32nd", wideThirtySeconds ? "0" : "1"); }}>
          <span>{tPair(lang, "32 分加宽", "Wide 32nd-note bars")}</span>
        </Button>
        <Button size="sm" variant="toggle" active={showBarBpm} aria-pressed={showBarBpm} disabled={recording}
          title={tPair(lang, "显示或隐藏小节特殊 BPM 标记", "Show or hide per-bar BPM markers")}
          onClick={() => { setShowBarBpm(!showBarBpm); localStorage.setItem("studio.scoreBarBpm", showBarBpm ? "0" : "1"); }}>
          <span>{tPair(lang, "小节 BPM", "Bar BPM")}</span>
        </Button>
        {mode === "pdf" && (
          <div className="wb-segmented-bar" role="group" aria-label={tPair(lang, "纸张方向", "Page orientation")}>
            {(["landscape", "portrait"] as const).map((layout) => (
              <Button key={layout} size="sm" variant="toggle" active={orientation === layout} aria-pressed={orientation === layout}
                onClick={() => { setOrientation(layout); localStorage.setItem("studio.pdfOrientation", layout); }}>
                {layout === "landscape" ? tPair(lang, "横版", "Landscape") : tPair(lang, "竖版", "Portrait")}
              </Button>
            ))}
          </div>
        )}
      </div>
      <Separator orientation="vertical" />

      <div className="wb-toolbar-group wb-performance-legend-group" role="group" aria-label={tPair(lang, "鼓件符号说明", "Legend language and visibility")}>
        <Button size="sm" variant="toggle" active={legendOn} aria-pressed={legendOn} disabled={recording}
          onClick={() => { setLegendOn(!legendOn); localStorage.setItem("studio.scoreLegend", legendOn ? "0" : "1"); }}>
          <span>{tPair(lang, "符号说明", "Drum legend")}</span>
        </Button>
        <div className="wb-segmented-bar">
          <Button size="sm" variant="toggle" active={legendLang === "zh"} aria-pressed={legendLang === "zh"} disabled={recording}
            onClick={() => { setLegendLang("zh"); localStorage.setItem("studio.scoreLegendLang", "zh"); }}>中文</Button>
          <Button size="sm" variant="toggle" active={legendLang === "en"} aria-pressed={legendLang === "en"} disabled={recording}
            onClick={() => { setLegendLang("en"); localStorage.setItem("studio.scoreLegendLang", "en"); }}>EN</Button>
        </div>
      </div>

      {onSystemBreakChange && song.total > 0 && <>
        <Separator orientation="vertical" />
        <div className="wb-toolbar-group wb-performance-breaks">
          <label className="wb-field">{tr(lang, "barPrefix")}
            <Input id="performanceBarIndex" uiSize="sm" className="wb-step-input" type="number" min={1} max={song.total} step={1}
              disabled={recording} value={active.bar + 1}
              onChange={(event) => selectBar(Math.max(0, Math.min(song.total - 1, Math.trunc(Number(event.target.value)) - 1)))} />
          </label>
          <Button size="sm" variant="ghost" disabled={recording || active.bar === 0 || song.systemBreaks.includes(active.bar + 1)}
            onClick={() => changeBreak(active.bar, true)} title="Enter">
            <CornerDownLeft size={12} aria-hidden="true" />
            <span>{tPair(lang, "在小节前换行", "Break before bar")}</span>
          </Button>
          <Button size="sm" variant="ghost" disabled={recording || nearestBreak(active.bar) < 0}
            onClick={() => changeBreak(active.bar, false)} title="Backspace">
            <Undo2 size={12} aria-hidden="true" />
            <span>{tPair(lang, "撤销最近的手动换行", "Remove preceding break")}</span>
          </Button>
        </div>
      </>}

      <div className="wb-performance-tail">
        {mode === "score" ? (
          onPlayback && (
            <div className="wb-transport-capsule wb-performance-transport">
              <Button variant="primary" className="wb-transport-play" data-playing={playing ? "true" : undefined} aria-pressed={playing}
                disabled={recording || !song.total} title={playing ? tr(lang, "pause") : tr(lang, "play")}
                aria-label={playing ? tr(lang, "pause") : tr(lang, "play")}
                onClick={() => playing ? pause() : onPlayback("play", position.bar, position.cell, stem)}>
                {playing ? <Pause size={13} fill="currentColor" aria-hidden="true" /> : <Play size={13} fill="currentColor" style={{ transform: "translateX(0.5px)" }} aria-hidden="true" />}
              </Button>
              <Button className="wb-transport-stop" disabled={recording || (!playing && position.bar === 0 && position.cell === 0)}
                title={tr(lang, "stop")} aria-label={tr(lang, "stop")}
                onClick={() => {
                  onPlayback("stop");
                  setPosition({ bar: 0, cell: 0 });
                  const body = scoreHost.current?.closest<HTMLElement>(".wb-performance-body");
                  if (body) body.scrollTop = 0;
                }}>
                <Square size={11} fill="currentColor" aria-hidden="true" />
              </Button>
            </div>
          )
        ) : (
          <Button size="sm" variant="primary" onClick={() => window.print()}>
            <Printer size={12} aria-hidden="true" />
            <span>{tr(lang, "printPdf")}</span>
          </Button>
        )}
      </div>
    </>}
    footer={<div className="wb-performance-foot">
      <div className="wb-performance-foot-left">
        <span className="wb-performance-meta">
          {mode === "pdf" ? tPair(lang, `A4 · ${pages.length} 页`, `A4 · ${pages.length} pages`) :
            tPair(lang, `第 ${active.bar + 1} 小节 / ${song.total} · ${song.bpm} BPM`, `Bar ${active.bar + 1} of ${song.total} · ${song.bpm} BPM`)}
        </span>
        {mode === "score" && <div ref={setRecordStatus} className="wb-performance-status-slot" />}
      </div>
      {mode === "score" && (
        <div className="wb-performance-foot-right">
          <div className="wb-performance-volumes">
            <ChannelVolume lang={lang} channel="drum" value={effectiveMix.drumVolume} onChange={handleDrumVol} disabled={recording} />
            <ChannelVolume lang={lang} channel="bgm" value={effectiveMix.backingVolume} onChange={handleBgmVol} disabled={recording || !song.hasAudio} />
            <Button
              id="perfCountInBtn"
              size="sm"
              variant="toggle"
              active={effectiveCountIn}
              aria-pressed={effectiveCountIn}
              disabled={recording || !song.total}
              title={effectiveCountIn ? tPair(lang, "已开启预备拍（点击关闭）", "Count-in enabled (click to disable)") : tPair(lang, "开启预备拍", "Enable count-in")}
              aria-label={tPair(lang, "预备拍", "Count-in")}
              onClick={handleToggleCountIn}
            >
              <Timer size={12} aria-hidden="true" />
              <span>{tPair(lang, "预备", "Count-in")}</span>
            </Button>
            <Button
              id="perfMetronomeBtn"
              size="sm"
              variant="toggle"
              active={effectiveMetronome}
              aria-pressed={effectiveMetronome}
              disabled={recording || !song.total}
              title={effectiveMetronome ? tPair(lang, "已开启节拍器 Click（点击关闭）", "Metronome click enabled (click to disable)") : tPair(lang, "开启节拍器 Click", "Enable metronome click")}
              aria-label={tPair(lang, "节拍器", "Click")}
              onClick={handleToggleMetronome}
            >
              <Metronome size={12} aria-hidden="true" />
              <span>{tPair(lang, "节拍器", "Click")}</span>
            </Button>
          </div>
          <Separator orientation="vertical" />
          <div ref={setRecordControls} className="wb-performance-record-controls" />
        </div>
      )}
    </div>}>
    <div ref={scoreHost} className="wb-performance-score" onKeyDown={(event) => {
      const target = event.target as HTMLElement;
      const bar = target.dataset.performanceBar;
      if (recording || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
      if (event.key === "Enter" && (bar !== undefined || target.id === "performanceBarIndex")) {
        event.preventDefault();
        changeBreak(bar === undefined ? active.bar : Number(bar), true, bar !== undefined);
      } else if (event.key === "Backspace" && bar !== undefined) {
        event.preventDefault();
        changeBreak(Number(bar), false, true);
      }
    }}>
      {mode === "score" ? <PerformanceVideo lang={lang} song={song} systems={systems} naturalSpacing={autoLayout} legend={legend}
        controlsHost={recordControls} statusHost={recordStatus} exitPreviewRef={exitVideoPreview} position={active} onStateChange={setRecording} onBegin={() => { if (playing) pause(); }}
        mix={effectiveMix} stem={stem} separatingStem={separatingStem} onStemChange={(next) => {
          setStem(next);
          if (playing && !onBgmStemChange) {
            const now = readPosition() ?? active;
            onPlayback?.("play", now.bar, Math.floor(now.cell), next);
          }
        }}>
        <div className="wb-performance-stage">
          <PerformanceScoreHeader song={song} legend={legend} lang={lang} onMetadataChange={recording ? undefined : onMetadataChange} />
          <div className="wb-performance-stack">{systems.map((measures) => row(measures, false))}</div>
        </div>
      </PerformanceVideo> : <div className={`wb-print-sheet ${orientation}`}>
        <style>{`@page { size: A4 ${orientation}; margin: 0; }`}</style>
        {pages.map((systemsOnPage, index) => <section className="wb-print-page" key={systemsOnPage[0][0].startBar}>
          {index === 0 && <PerformanceScoreHeader song={song} legend={legend} lang={lang} />}
          {systemsOnPage.map((measures) => row(measures, true))}
          <footer className="wb-print-page-number">{index + 1} / {pages.length}</footer>
        </section>)}
      </div>}
    </div>
  </ModalDialog>;
}
