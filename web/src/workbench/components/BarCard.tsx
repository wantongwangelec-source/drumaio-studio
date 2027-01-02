import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CornerDownLeft, Image as ImageIcon, MoreHorizontal, Repeat, Square, X } from "lucide-react";
import {
  type CellState,
  type DynamicsMode,
  type PatternDynamics,
  type PatternTuplet,
  type TimeSignature,
  type TupletHitKind,
} from "../../drummer-shared/types/pattern";
import type { CursorStepMode } from "../../drummer-shared/utils/cursor";
import { sixteenthSteps } from "../../drummer-shared/domain/meter";
import type { DrumMixMap } from "../../drummer-shared/domain/drumMix";
import { barNotationDynamics, type NotationDynamic } from "../../drummer-shared/utils/notationDynamics";
import { TECHNIQUE_MARKS, type DrumTechnique } from "../../drummer-shared/domain/techniques";
import { DrumGrid, type MarqueeRange } from "../../drummer-shared/components/DrumGrid/DrumGrid";
import { VexFlowStave } from "../../drummer-shared/components/VexFlowStave/VexFlowStave";
import { studioApi, type BarMeta } from "../api/client";
import { tPair, tr, type Lang } from "../i18n";
import { Badge, Button, ModalDialog } from "../ui";
import { BarSourceVideo } from "./BarSourceVideo";
import { MeterPopover, meterLabel } from "./MeterPopover";

const EDITOR_STAVE_HEIGHT = 168;
const EMPTY_TUPLETS: PatternTuplet[] = [];
const EMPTY_NOTATION_DYNAMICS: NotationDynamic[] = [];

export interface BarCardProps {
  lang: Lang;
  songName: string;
  barIndex: number;
  barMeta: BarMeta;
  drums: string[];
  barGrid: CellState[][];
  cellsPerBar: number;
  timeSignature: TimeSignature;
  prevTimeSignature?: TimeSignature;
  hasMeterOverride?: boolean;
  totalBars?: number;
  globalBpm: number;
  barBpm?: number;
  dynamics: PatternDynamics[];
  showNotation: boolean;
  naturalSpacing?: boolean;
  showSource: boolean;
  sourceKind?: "image" | "video";
  sourceStart?: number;
  sourceEnd?: number;
  readSourceTime?: () => number | undefined;
  playRate?: number;
  playingCell: number | null;
  /** True only while audio transport is actively playing this bar (not merely a resting cursor). */
  isPlaying?: boolean;
  cursorStep?: CursorStepMode;
  readCursorCell?: () => number | null;
  auditioning: boolean;
  selectedCell: { drum: number; cell: number } | null;
  marquee: MarqueeRange | null;
  consensusMarks?: Record<string, "add" | "drop">;
  canPaste?: boolean;
  canDelete?: boolean;
  compact?: boolean;
  showDrumIcons?: boolean;
  drumMix?: DrumMixMap;
  isFocused?: boolean;
  hasSystemBreak?: boolean;
  sectionMark?: string;
  onBarBpmChange: (barIndex: number, bpm: number | undefined) => void;
  onBarMeterChange?: (barIndex: number, meter: TimeSignature | null) => void;
  onToggleSystemBreak?: (barIndex: number, enabled?: boolean) => void;
  onPlayBarOnce?: (barIndex: number) => void;
  onAuditionBar: (barIndex: number) => void;
  onCopyBar?: (barIndex: number) => void;
  onPasteBar?: (barIndex: number) => void;
  onInsertBarAfter?: (barIndex: number) => void;
  onDeleteBar?: (barIndex: number) => void;
  onCellChange: (barIndex: number, drumIdx: number, cellIdx: number, nextState: CellState) => void;
  onTupletSlotChange: (
    barIndex: number,
    tupletIdx: number,
    slot: number,
    drum: string,
    nextKind: TupletHitKind | 0,
  ) => void;
  onApplyTuplet?: (count: number) => void;
  onApplyDynamics?: (mode: DynamicsMode) => void;
  onSelectCell: (barIndex: number, drumIdx: number, cellIdx: number) => void;
  onMarqueeChange: (range: MarqueeRange | null) => void;
  onPreviewDrum: (drum: string) => void;
  onSeekCell: (barIndex: number, cellIdx: number) => void;
  onBarContextMenu?: (barIndex: number, e: React.MouseEvent) => void;
  onCellContextMenu?: (barIndex: number, drumIdx: number, cellIdx: number, e: React.MouseEvent) => void;
  onTupletSlotContextMenu?: (
    barIndex: number,
    tupletIdx: number,
    slot: number,
    drumIdx: number,
    drum: string,
    cellIdx: number,
    e: React.MouseEvent,
  ) => void;
  onDrumLabelContextMenu?: (barIndex: number, drumIdx: number, drum: string, e: React.MouseEvent) => void;
  onFocusBar?: (barIndex: number) => void;
  onInspectWarning?: (barIndex: number) => void;
}

export const BarCard: React.FC<BarCardProps> = React.memo(function BarCard({
  lang,
  songName,
  barIndex,
  barMeta,
  drums,
  barGrid,
  cellsPerBar,
  timeSignature,
  hasMeterOverride = false,
  totalBars,
  globalBpm,
  barBpm,
  dynamics,
  showNotation,
  naturalSpacing = false,
  showSource,
  sourceKind,
  sourceStart = 0,
  sourceEnd,
  readSourceTime,
  playRate = 1,
  showDrumIcons = false,
  drumMix,
  playingCell,
  isPlaying,
  cursorStep = "sixteenth",
  readCursorCell,
  auditioning,
  selectedCell,
  marquee,
  consensusMarks,
  compact = true,
  isFocused = false,
  hasSystemBreak = false,
  sectionMark,
  onBarBpmChange,
  onBarMeterChange,
  onToggleSystemBreak,
  onPlayBarOnce,
  onAuditionBar,
  onCellChange,
  onTupletSlotChange,
  onApplyTuplet,
  onApplyDynamics,
  onSelectCell,
  onMarqueeChange,
  onPreviewDrum,
  onSeekCell,
  onBarContextMenu,
  onCellContextMenu,
  onTupletSlotContextMenu,
  onDrumLabelContextMenu,
  onFocusBar,
  onInspectWarning,
}) {
  const tuplets: PatternTuplet[] = barMeta.tuplets?.length ? barMeta.tuplets : EMPTY_TUPLETS;
  const formatTechnique = useCallback((technique: DrumTechnique) =>
    tPair(lang, TECHNIQUE_MARKS[technique][0], TECHNIQUE_MARKS[technique][1]), [lang]);
  const notationDynamics = useMemo(
    () => (dynamics.length ? barNotationDynamics(dynamics, barIndex, cellsPerBar, sixteenthSteps(timeSignature)) : EMPTY_NOTATION_DYNAMICS),
    [dynamics, barIndex, cellsPerBar, timeSignature],
  );
  const isPlayingBar = isPlaying ?? playingCell !== null;
  const staveCursorUpdaterRef = useRef<((cell: number | null) => void) | null>(null);
  const gridCursorUpdaterRef = useRef<((cell: number | null) => void) | null>(null);
  const liveCursorActive = isPlayingBar && Boolean(readCursorCell);
  const registerStaveCursor = useCallback(
    (fn: ((cell: number | null) => void) | null) => {
      staveCursorUpdaterRef.current = fn;
      if (fn && readCursorCell) fn(readCursorCell());
    },
    [readCursorCell],
  );
  const registerGridCursor = useCallback(
    (fn: ((cell: number | null) => void) | null) => {
      gridCursorUpdaterRef.current = fn;
      if (fn && readCursorCell) fn(readCursorCell());
    },
    [readCursorCell],
  );
  useLayoutEffect(() => {
    if (!liveCursorActive || !readCursorCell) return;
    let frame = 0;
    const tick = () => {
      const live = readCursorCell();
      staveCursorUpdaterRef.current?.(live);
      gridCursorUpdaterRef.current?.(live);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [liveCursorActive, readCursorCell]);
  const hasBpmOverride = typeof barBpm === "number" && Number.isFinite(barBpm);
  const bpmInputRef = useRef<HTMLInputElement>(null);
  const bpmWheelTravel = useRef<{ pixels: number; dir: number; time: number } | null>(null);
  const isLastBar = typeof totalBars === "number" ? barIndex === totalBars - 1 : false;
  const displayBarNum = barMeta.bar ?? barIndex + 1;
  const [sourceOverride, setSourceOverride] = useState<boolean | null>(null);
  const [bpmDraft, setBpmDraft] = useState<string>(barBpm !== undefined ? String(barBpm) : "");
  const [editingBpm, setEditingBpm] = useState(false);
  const skipBpmBlurCommitRef = useRef(false);
  useEffect(() => {
    if (!editingBpm) {
      setBpmDraft(barBpm !== undefined ? String(barBpm) : "");
    }
  }, [barBpm, editingBpm]);
  const commitBpmDraft = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setBpmDraft("");
      if (barBpm !== undefined) onBarBpmChange(barIndex, undefined);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setBpmDraft(barBpm !== undefined ? String(barBpm) : "");
      return;
    }
    const clamped = Math.max(20, Math.min(360, parsed));
    setBpmDraft(String(clamped));
    if (clamped !== barBpm) {
      onBarBpmChange(barIndex, clamped);
    }
  };
  const [enlargedSource, setEnlargedSource] = useState<
    { kind: "image" } | { kind: "video"; startTime: number; autoPlay: boolean; playbackRate: number } | null
  >(null);
  const viewModeKey = `${showSource}:${showNotation}:${naturalSpacing}`;
  const prevViewModeRef = useRef(viewModeKey);
  useEffect(() => {
    if (prevViewModeRef.current !== viewModeKey) {
      prevViewModeRef.current = viewModeKey;
      setSourceOverride(null);
    }
  }, [viewModeKey]);
  const imageUrl = sourceKind === "image" && barMeta.img && barMeta.imgBar > 0
    ? studioApi.barImgUrl(songName, barMeta.imgBar) : undefined;
  const hasSource = Boolean(imageUrl || sourceKind === "video");
  const sourceVisible = (sourceOverride ?? showSource) && hasSource;
  const showPreview = showNotation || showSource || sourceVisible;
  const notationWidth = compact ? Math.max(368, cellsPerBar * 23) : Math.max(480, cellsPerBar * 28);
  const sourceLabel = tPair(lang, `第 ${displayBarNum} 小节原图／视频`, `Bar ${displayBarNum} original image or video`);
  const enlargeSourceLabel = tPair(lang, `放大第 ${displayBarNum} 小节原图／视频`, `Enlarge bar ${displayBarNum} source`);
  const unavailableVideo = tPair(lang, "原视频加载失败", "Original video could not load");

  const videoLoopRange: [number, number] | undefined =
    sourceEnd !== undefined && Number.isFinite(sourceStart) && Number.isFinite(sourceEnd) && sourceEnd > Math.max(0, sourceStart) + 0.01
      ? [Math.max(0, sourceStart), sourceEnd]
      : undefined;

  function enlargeSource(event: React.MouseEvent<HTMLButtonElement>) {
    if (imageUrl) {
      setEnlargedSource({ kind: "image" });
      return;
    }
    const video = event.currentTarget.querySelector("video");
    const rawTime = video && video.readyState > 0 ? video.currentTime : (readSourceTime?.() ?? sourceStart);
    const startTime = videoLoopRange
      ? (rawTime >= videoLoopRange[0] && rawTime < videoLoopRange[1] - 0.015 ? rawTime : videoLoopRange[0])
      : rawTime;
    setEnlargedSource({
      kind: "video",
      startTime,
      autoPlay: true,
      playbackRate: video?.playbackRate ?? playRate,
    });
  }

  useEffect(() => {
    const input = bpmInputRef.current;
    if (!input) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      const amount = Math.abs(e.deltaY);
      if (amount < 1 || Math.abs(e.deltaX) > amount) return;
      e.preventDefault();
      e.stopPropagation();
      const dir = e.deltaY < 0 ? 1 : -1;
      const prev = bpmWheelTravel.current;
      const sameGesture = prev && prev.dir === dir && e.timeStamp - prev.time < 180;
      let pixels = sameGesture ? prev.pixels : 0;
      const fine = e.deltaMode === 0 && amount < 24;
      pixels = fine ? pixels + amount : 24;
      const stepped = pixels >= 24;
      bpmWheelTravel.current = { pixels: stepped ? pixels - 24 : pixels, dir, time: e.timeStamp };
      if (!stepped) return;
      const base = typeof barBpm === "number" && Number.isFinite(barBpm) ? barBpm : globalBpm;
      const next = Math.max(20, Math.min(360, Math.round(base) + dir));
      setBpmDraft(String(next));
      onBarBpmChange(barIndex, next);
    };
    input.addEventListener("wheel", onWheel, { passive: false });
    return () => input.removeEventListener("wheel", onWheel);
  }, [barBpm, barIndex, globalBpm, onBarBpmChange]);

  const handleGridCellChange = useCallback(
    (di: number, ci: number, st: CellState) => onCellChange(barIndex, di, ci, st),
    [barIndex, onCellChange],
  );
  const handleGridTupletSlotChange = useCallback(
    (ti: number, slot: number, drum: string, kind: TupletHitKind | 0) =>
      onTupletSlotChange(barIndex, ti, slot, drum, kind),
    [barIndex, onTupletSlotChange],
  );
  const handleGridSelectCell = useCallback(
    (di: number, ci: number) => onSelectCell(barIndex, di, ci),
    [barIndex, onSelectCell],
  );
  const handleGridSeekCell = useCallback(
    (ci: number) => onSeekCell(barIndex, ci),
    [barIndex, onSeekCell],
  );
  const handleGridCellContextMenu = useCallback(
    (di: number, ci: number, e: React.MouseEvent) => onCellContextMenu?.(barIndex, di, ci, e),
    [barIndex, onCellContextMenu],
  );
  const handleGridTupletSlotContextMenu = useCallback(
    (ti: number, slot: number, di: number, drum: string, ci: number, e: React.MouseEvent) =>
      onTupletSlotContextMenu?.(barIndex, ti, slot, di, drum, ci, e),
    [barIndex, onTupletSlotContextMenu],
  );
  const handleGridDrumLabelContextMenu = useCallback(
    (di: number, drum: string, e: React.MouseEvent) => onDrumLabelContextMenu?.(barIndex, di, drum, e),
    [barIndex, onDrumLabelContextMenu],
  );

  return (
    <article
      className={`wb-bar-card ${compact ? "compact" : ""} ${isPlayingBar ? "playing" : ""} ${isFocused ? "focused" : ""}`}
      data-bar={barIndex + 1}
    >
      <div
        className="wb-bar-head"
        title={tPair(lang, "点击播放当前小节一遍", "Click to play this bar once")}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("button, input, label, select, [role='menu'], [role='dialog']")) {
            return;
          }
          onFocusBar?.(barIndex);
          (onPlayBarOnce ?? onAuditionBar)(barIndex);
        }}
        onContextMenu={
          onBarContextMenu
            ? (e) => {
                e.preventDefault();
                e.stopPropagation();
                onBarContextMenu(barIndex, e);
              }
            : undefined
        }
      >
        <div className="wb-bar-title">
          <div className="wb-bar-timing">
            <button type="button" className="wb-bar-num-pill" onClick={() => {
              onFocusBar?.(barIndex);
              (onPlayBarOnce ?? onAuditionBar)(barIndex);
            }}>
              {compact ? `#${displayBarNum}` : `${tr(lang, "barPrefix")} #${displayBarNum}`}
            </button>
            {sectionMark && <span className="wb-section-mark" title={sectionMark}>{sectionMark}</span>}
            <div className="wb-bar-timing-controls">
              <div
                className={`wb-bar-bpm-wrap ${hasBpmOverride ? "is-override" : ""}`.trim()}
                title={tPair(lang, "小节 BPM（滚轮 ±1 BPM）", "Bar BPM (wheel ±1 BPM)")}
              >
                <input
                  ref={bpmInputRef}
                  type="number"
                  className={`wb-bar-bpm-input ${hasBpmOverride ? "is-override" : ""}`.trim()}
                  aria-label={tPair(lang, `第 ${barIndex + 1} 小节 BPM`, `Bar ${barIndex + 1} BPM`)}
                  min={20}
                  max={360}
                  step={0.5}
                  placeholder={String(globalBpm)}
                  value={bpmDraft}
                  onFocus={() => {
                    skipBpmBlurCommitRef.current = false;
                    setEditingBpm(true);
                  }}
                  onChange={(e) => setBpmDraft(e.target.value)}
                  onBlur={(e) => {
                    setEditingBpm(false);
                    if (skipBpmBlurCommitRef.current) {
                      skipBpmBlurCommitRef.current = false;
                      return;
                    }
                    commitBpmDraft(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      skipBpmBlurCommitRef.current = true;
                      setEditingBpm(false);
                      commitBpmDraft(e.currentTarget.value);
                      e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                      skipBpmBlurCommitRef.current = true;
                      setEditingBpm(false);
                      setBpmDraft(barBpm !== undefined ? String(barBpm) : "");
                      e.currentTarget.blur();
                    }
                  }}
                />
                {hasBpmOverride && (
                  <button
                    type="button"
                    className="wb-bar-bpm-clear"
                    aria-label={tPair(lang, `清除第 ${barIndex + 1} 小节自定义 BPM`, `Clear custom BPM for bar ${barIndex + 1}`)}
                    title={tPair(lang, "清除自定义 BPM", "Clear custom BPM")}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      skipBpmBlurCommitRef.current = true;
                      setEditingBpm(false);
                      setBpmDraft("");
                      onBarBpmChange(barIndex, undefined);
                    }}
                  >
                    <X size={10} strokeWidth={2.4} aria-hidden="true" />
                  </button>
                )}
              </div>
              {onBarMeterChange && (
                <MeterPopover
                  lang={lang}
                  meter={timeSignature}
                  hasOverride={hasMeterOverride}
                  className={hasMeterOverride ? "is-override" : ""}
                  triggerClassName={`wb-bar-meter-btn ${hasMeterOverride ? "is-override" : ""}`.trim()}
                  ariaLabel={tPair(
                    lang,
                    `第 ${barIndex + 1} 小节拍号 ${meterLabel(timeSignature)}`,
                    `Bar ${barIndex + 1} time signature ${meterLabel(timeSignature)}`,
                  )}
                  title={tPair(lang, "自定义此小节拍号", "Customize time signature for this bar")}
                  onChange={(m) => onBarMeterChange(barIndex, m)}
                  onReset={() => onBarMeterChange(barIndex, null)}
                >
                  {meterLabel(timeSignature)}
                </MeterPopover>
              )}
            </div>
          </div>
          {barMeta.copied && !compact && (
            <Badge>
              {tPair(lang, "视觉复用", "Copied bar")}
            </Badge>
          )}
        </div>

        <div className="wb-bar-tools">
          {hasSystemBreak && (onToggleSystemBreak ? (
            <Button
              size="xs"
              variant="ghost"
              className="wb-bar-icon-btn wb-bar-system-break"
              title={tPair(lang, "点击取消强制换行（演奏谱恢复自动换行）", "Click to remove system break (restore auto wrap)")}
              aria-label={tPair(lang, `取消第 ${barIndex + 1} 小节强制换行`, `Remove system break on bar ${barIndex + 1}`)}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSystemBreak(barIndex, false);
              }}
            >
              <CornerDownLeft size={12} aria-hidden="true" />
            </Button>
          ) : (
            <span
              className="wb-bar-icon-btn wb-bar-system-break"
              role="img"
              title={tPair(lang, "强制换行（演奏谱从此小节新起一行）", "System break (starts a new row in score)")}
              aria-label={tPair(lang, `第 ${barIndex + 1} 小节强制换行`, `Bar ${barIndex + 1} system break`)}
            >
              <CornerDownLeft size={12} aria-hidden="true" />
            </span>
          ))}
          {barMeta.rhythmBroken && (
            <Button
              size="xs"
              className="wb-bar-icon-btn wb-bar-warn-btn"
              variant="ghost"
              title={tPair(lang, "需复核（点击查看提示）", "Needs review (click to view notice)")}
              aria-label={tPair(lang, `第 ${barIndex + 1} 小节需复核`, `Bar ${barIndex + 1} needs review`)}
              onClick={(e) => {
                e.stopPropagation();
                onInspectWarning?.(barIndex);
              }}
            >
              <AlertTriangle size={12} aria-hidden="true" />
            </Button>
          )}
          {showPreview && hasSource && (
            <Button size="xs" className="wb-bar-icon-btn wb-bar-source-btn"
              variant="ghost" active={sourceVisible} aria-pressed={sourceVisible} aria-label={sourceLabel}
              title={sourceVisible ? tPair(lang, "显示五线谱", "Show notation") : sourceLabel}
              onClick={() => setSourceOverride(!sourceVisible)}>
              <ImageIcon size={12} aria-hidden="true" />
            </Button>
          )}
          <Button
            size="xs"
            className={`wb-bar-icon-btn wb-bar-audition-btn ${auditioning ? "is-auditioning" : ""}`.trim()}
            variant="ghost"
            aria-pressed={auditioning}
            title={tPair(lang, "循环播放当前小节 (P)", "Loop bar (P)")}
            aria-label={tPair(lang, "循环播放本小节", "Loop bar")}
            onClick={() => onAuditionBar(barIndex)}
          >
            {auditioning ? (
              <Square size={11} fill="currentColor" aria-hidden="true" />
            ) : (
              <Repeat size={11} aria-hidden="true" />
            )}
          </Button>
          <Button
            size="xs"
            className="wb-bar-icon-btn wb-bar-menu-btn"
            variant="ghost"
            title={tPair(lang, "小节操作", "Bar actions")}
            aria-label={tPair(lang, `第 ${barIndex + 1} 小节操作`, `Bar ${barIndex + 1} actions`)}
            aria-haspopup="menu"
            onClick={(e) => {
              e.stopPropagation();
              onBarContextMenu?.(barIndex, e);
            }}
          >
            <MoreHorizontal size={13} aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="wb-bar-body">
        {showPreview && (
          <div
            className={`wb-bar-preview ${naturalSpacing ? "" : `wb-notation-surface-grid ${showDrumIcons ? "has-drum-icons" : ""}`}`}
            style={{ "--bar-preview-aspect": `${notationWidth} / ${EDITOR_STAVE_HEIGHT}` } as React.CSSProperties}
          >
            {sourceVisible ? (
              <button type="button" className="wb-source-strip" aria-haspopup="dialog"
                aria-label={enlargeSourceLabel} title={enlargeSourceLabel} onClick={enlargeSource}>
                {imageUrl ? (
                  <img className="wb-source-img" src={imageUrl} alt={sourceLabel} loading="lazy" />
                ) : (
                  <BarSourceVideo src={studioApi.videoUrl(songName)} label={sourceLabel}
                    unavailable={unavailableVideo}
                    startTime={sourceStart} readTime={readSourceTime} playbackRate={playRate} />
                )}
              </button>
            ) : <div className="wb-notation-surface">
              <VexFlowStave
                barGrid={barGrid}
                drums={drums}
                timeSignature={timeSignature}
                tuplets={tuplets}
                cellTechniques={barMeta.cellTechniques}
                sticking={barMeta.sticking}
                dynamics={notationDynamics}
                showClef={false}
                showTimeSignature={false}
                isLastBar={isLastBar}
                spacingMode={naturalSpacing ? "natural" : "grid"}
                cursorCell={playingCell}
                cursorStep={cursorStep}
                registerCursorUpdater={liveCursorActive ? registerStaveCursor : undefined}
                cellsPerBar={cellsPerBar}
                width={notationWidth}
                height={EDITOR_STAVE_HEIGHT}
              />
            </div>}
          </div>
        )}

        <DrumGrid
          barIndex={barIndex}
          drums={drums}
          barGrid={barGrid}
          cellsPerBar={cellsPerBar}
          meter={timeSignature}
          tuplets={tuplets}
          cellTechniques={barMeta.cellTechniques}
          sticking={barMeta.sticking}
          drumMix={drumMix}
          formatTechnique={formatTechnique}
          dynamics={dynamics}
          playingCell={playingCell}
          cursorStep={cursorStep}
          registerCursorUpdater={liveCursorActive ? registerGridCursor : undefined}
          selectedCell={selectedCell}
          marquee={marquee}
          consensusMarks={consensusMarks}
          hideDrumGutter={!showDrumIcons}
          onCellChange={handleGridCellChange}
          onTupletSlotChange={handleGridTupletSlotChange}
          onApplyTuplet={onApplyTuplet}
          onApplyDynamics={onApplyDynamics}
          onSelectCell={handleGridSelectCell}
          onMarqueeChange={onMarqueeChange}
          onPreviewDrum={onPreviewDrum}
          onSeekCell={handleGridSeekCell}
          onCellContextMenu={handleGridCellContextMenu}
          onTupletSlotContextMenu={onTupletSlotContextMenu ? handleGridTupletSlotContextMenu : undefined}
          onDrumLabelContextMenu={handleGridDrumLabelContextMenu}
        />
      </div>
      {enlargedSource && (
        <ModalDialog open onOpenChange={(open) => { if (!open) setEnlargedSource(null); }}
          className="wb-lightbox-card" bodyClassName="wb-lightbox-body" backdropClassName="wb-lightbox-backdrop"
          closeLabel={tr(lang, "close")}
          title={enlargedSource.kind === "image"
            ? tPair(lang, `第 ${displayBarNum} 小节原图`, `Bar ${displayBarNum} original image`)
            : tPair(lang, `第 ${displayBarNum} 小节原视频`, `Bar ${displayBarNum} original video`)}>
          {enlargedSource.kind === "image" ? (
            <img className="wb-lightbox-img" src={imageUrl} alt={sourceLabel} />
          ) : (
            <BarSourceVideo src={studioApi.videoUrl(songName)} label={sourceLabel}
              unavailable={unavailableVideo} startTime={enlargedSource.startTime}
              loopRange={videoLoopRange} playbackRate={enlargedSource.playbackRate}
              controls autoPlay={enlargedSource.autoPlay} />
          )}
        </ModalDialog>
      )}
    </article>
  );
});
