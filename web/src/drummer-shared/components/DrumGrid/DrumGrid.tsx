import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  CELL_NORMAL,
  CELL_OFF,
  isRowToneAlt,
  type BarSticking,
  type CellState,
  type DynamicsMode,
  type PatternDynamics,
  type PatternTuplet,
  type TimeSignature,
  type TupletHitKind,
} from "../../types/pattern";
import { getDrumColor, type DrumMixMap } from "../../domain/drumMix";
import { sixteenthSteps } from "../../domain/meter";
import { stickingKey } from "../../domain/sticking";
import { TECHNIQUE_MARKS, techniqueKey, type CellTechniques, type DrumTechnique } from "../../domain/techniques";
import {
  findCoveringTuplet,
  nextDoubleClickCellState,
  nextLongPressCellState,
  tupletRangeOf,
} from "../../utils/specialNotes";
import { collectBarNoteOnsets, snapCursorCell, type CursorStepMode } from "../../utils/cursor";
import { DrumIcon } from "../DrumIcon/DrumIcon";
import { GridCell } from "../GridCell/GridCell";
import "./DrumGrid.css";

export interface MarqueeRange {
  barIndex: number;
  startCell: number;
  endCell: number;
  startDrum: number;
  endDrum: number;
}

export interface DrumGridProps {
  barIndex: number;
  drums: string[];
  barGrid: CellState[][];
  /** Layout stride: columns every bar occupies, including any padding after a narrower bar. */
  cellsPerBar: number;
  /**
   * This bar's own meter. Omitted, the bar is an x/4 meter that fills the stride (the original
   * behaviour). A 6/8 bar in a 16-column stride plays twelve cells and pads the other four.
   */
  meter?: TimeSignature;
  tuplets?: PatternTuplet[];
  cellTechniques?: CellTechniques;
  sticking?: BarSticking;
  drumMix?: DrumMixMap;
  formatTechnique?: (technique: DrumTechnique) => string;
  lang?: string;
  dynamics?: PatternDynamics[];
  playingCell?: number | null;
  cursorStep?: CursorStepMode;
  registerCursorUpdater?: (fn: ((cell: number | null) => void) | null) => void;
  selectedCell?: { drum: number; cell: number } | null;
  marquee?: MarqueeRange | null;
  consensusMarks?: Record<string, "add" | "drop">;
  hideDrumGutter?: boolean;
  onCellChange: (drumIdx: number, cellIdx: number, nextState: CellState) => void;
  onTupletSlotChange: (tupletIndex: number, slot: number, drum: string, nextKind: TupletHitKind | 0) => void;
  onApplyTuplet?: (count: number) => void;
  onApplyDynamics?: (mode: DynamicsMode) => void;
  onSelectCell?: (drumIdx: number, cellIdx: number) => void;
  onMarqueeChange?: (range: MarqueeRange | null) => void;
  onPreviewDrum?: (drum: string) => void;
  onSeekCell?: (cellIdx: number) => void;
  onCellContextMenu?: (drumIdx: number, cellIdx: number, e: React.MouseEvent) => void;
  onTupletSlotContextMenu?: (
    tupletIndex: number,
    slot: number,
    drumIdx: number,
    drum: string,
    cellIdx: number,
    e: React.MouseEvent,
  ) => void;
  onDrumLabelContextMenu?: (drumIdx: number, drum: string, e: React.MouseEvent) => void;
}

const DRUMMER_MARQUEE_TUPLETS: Array<{ count: number; id: string; path: string }> = [
  { count: 3, id: "tuplet3", path: "M10 7h4l-2.5 4h.5a2.7 2.7 0 1 1-2.2 4.2" },
  { count: 5, id: "tuplet5", path: "M14.5 7H10l-.5 4h2.8a2.7 2.7 0 1 1-2.5 4" },
  { count: 6, id: "tuplet6", path: "M14 7c-3 0-4.5 2.8-4.5 6a2.7 2.7 0 1 0 2.7-2.7c-1.5 0-2.7 1.2-2.7 2.7" },
  { count: 7, id: "tuplet7", path: "M9.5 7h5l-3.7 10" },
];

export const DrumGrid: React.FC<DrumGridProps> = React.memo(function DrumGrid({
  barIndex,
  drums,
  barGrid,
  cellsPerBar,
  meter,
  tuplets = [],
  cellTechniques,
  sticking,
  drumMix,
  formatTechnique,
  lang,
  dynamics = [],
  playingCell = null,
  cursorStep = "sixteenth",
  registerCursorUpdater,
  selectedCell = null,
  marquee = null,
  consensusMarks,
  hideDrumGutter = false,
  onCellChange,
  onTupletSlotChange,
  onApplyTuplet,
  onApplyDynamics,
  onSelectCell,
  onMarqueeChange,
  onPreviewDrum,
  onSeekCell,
  onCellContextMenu,
  onTupletSlotContextMenu,
  onDrumLabelContextMenu,
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const isZhGrid = typeof lang === "string" && lang.startsWith("zh");
  const lastHoverRef = useRef<{ c: number; d: number } | null>(null);
  const tupletDraggedRef = useRef(false);
  const dragOrigin = useRef<{
    drum: number;
    cell: number;
    pointerId: number;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const gridReadRef = useRef({ barGrid, drums, tuplets, cellsPerBar });
  gridReadRef.current = { barGrid, drums, tuplets, cellsPerBar };
  const onMarqueeChangeRef = useRef(onMarqueeChange);
  onMarqueeChangeRef.current = onMarqueeChange;

  const stopDragWatch = useCallback(() => {
    lastHoverRef.current = null;
    if (dragCleanupRef.current) {
      dragCleanupRef.current();
      dragCleanupRef.current = null;
    }
    if (dragOrigin.current) {
      try {
        wrapRef.current?.releasePointerCapture(dragOrigin.current.pointerId);
      } catch {
        // ignore
      }
      dragOrigin.current = null;
    }
  }, []);

  useEffect(() => stopDragWatch, [stopDragWatch]);

  const handleDragStart = useCallback(
    (drumIdx: number, cellIdx: number, e: React.PointerEvent) => {
      if (e.button !== 0 && !e.shiftKey) return;
      stopDragWatch();
      lastHoverRef.current = e.shiftKey ? { c: cellIdx, d: drumIdx } : null;
      const origin = {
        drum: drumIdx,
        cell: cellIdx,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        active: e.shiftKey,
      };
      dragOrigin.current = origin;
      if (e.shiftKey) {
        e.preventDefault();
        try {
          wrapRef.current?.setPointerCapture(e.pointerId);
        } catch {
          // jsdom / unsupported pointer capture
        }
        onMarqueeChangeRef.current?.({
          barIndex,
          startCell: cellIdx,
          endCell: cellIdx,
          startDrum: drumIdx,
          endDrum: drumIdx,
        });
      }

      const onMove = (ev: PointerEvent) => {
        if (!dragOrigin.current) return;
        const cur = dragOrigin.current;
        const hit = document
          .elementFromPoint(ev.clientX, ev.clientY)
          ?.closest<HTMLElement>(`[data-bar-idx="${barIndex}"][data-cell-idx]`);
        if (!hit) return;
        const c = Number(hit.dataset.cellIdx);
        const d = Number(hit.dataset.drumIdx);
        if (Number.isNaN(c) || Number.isNaN(d)) return;

        if (!cur.active) {
          const dist = Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY);
          if (dist <= 8 || (c === cur.cell && d === cur.drum)) return;
          cur.active = true;
          tupletDraggedRef.current = true;
          try {
            wrapRef.current?.setPointerCapture(cur.pointerId);
          } catch {
            // ignore
          }
        }

        if (lastHoverRef.current && lastHoverRef.current.c === c && lastHoverRef.current.d === d) {
          return;
        }
        lastHoverRef.current = { c, d };

        onMarqueeChangeRef.current?.({
          barIndex,
          startCell: Math.min(cur.cell, c),
          endCell: Math.max(cur.cell, c),
          startDrum: Math.min(cur.drum, d),
          endDrum: Math.max(cur.drum, d),
        });
      };

      const onEnd = () => stopDragWatch();
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
      dragCleanupRef.current = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
      };
    },
    [barIndex, stopDragWatch],
  );

  const handleIndexedSelect = useCallback(
    (drumIdx: number, cellIdx: number) => {
      onMarqueeChange?.(null);
      onSelectCell?.(drumIdx, cellIdx);
    },
    [onMarqueeChange, onSelectCell],
  );

  const handleIndexedToggle = useCallback(
    (drumIdx: number, cellIdx: number) => {
      const { barGrid: g, drums: ds, tuplets: tps, cellsPerBar: cpb } = gridReadRef.current;
      const drum = ds[drumIdx];
      if (drum && findCoveringTuplet(tps, cellIdx, drum, cpb)) return;
      const cs = (g[drumIdx]?.[cellIdx] ?? CELL_OFF) as CellState;
      onCellChange(drumIdx, cellIdx, cs === CELL_OFF ? CELL_NORMAL : CELL_OFF);
    },
    [onCellChange],
  );

  const handleIndexedCycleAttr = useCallback(
    (drumIdx: number, cellIdx: number) => {
      const { barGrid: g, drums: ds, tuplets: tps, cellsPerBar: cpb } = gridReadRef.current;
      const drum = ds[drumIdx];
      if (drum && findCoveringTuplet(tps, cellIdx, drum, cpb)) return;
      const cs = (g[drumIdx]?.[cellIdx] ?? CELL_OFF) as CellState;
      onCellChange(drumIdx, cellIdx, cs === CELL_OFF ? CELL_NORMAL : nextLongPressCellState(cs));
    },
    [onCellChange],
  );

  const handleIndexedCycle32 = useCallback(
    (drumIdx: number, cellIdx: number) => {
      const { barGrid: g, drums: ds, tuplets: tps, cellsPerBar: cpb } = gridReadRef.current;
      const drum = ds[drumIdx];
      if (drum && findCoveringTuplet(tps, cellIdx, drum, cpb)) return;
      const cs = (g[drumIdx]?.[cellIdx] ?? CELL_OFF) as CellState;
      onCellChange(drumIdx, cellIdx, nextDoubleClickCellState(cs));
    },
    [onCellChange],
  );

  const barGlobalStart = barIndex * cellsPerBar;
  const barGlobalEnd = barGlobalStart + cellsPerBar;

  // Drummer's fixed-sixteenth model: the meter decides how many cells are music and how wide a
  // beat is. Padding keeps the row aligned to the stride but is never played or edited.
  const realCells = meter ? sixteenthSteps(meter) : cellsPerBar;
  const cellsPerBeat = meter ? 16 / meter[1] : 4;
  const paddingCells = Math.max(0, cellsPerBar - realCells);
  const noteOnsets = useMemo(
    () => (cursorStep === "note" ? collectBarNoteOnsets(barGrid, realCells, tuplets, cellsPerBar) : undefined),
    [barGrid, cellsPerBar, cursorStep, realCells, tuplets],
  );
  const displayPlayingCell =
    playingCell !== null && playingCell >= 0 && playingCell < realCells
      ? Math.floor(snapCursorCell(playingCell, cellsPerBeat, cursorStep, noteOnsets))
      : null;

  const applyCursorCell = useCallback(
    (live: number | null) => {
      if (live === null || live < 0 || live >= realCells) return;
      const snapped = Math.floor(snapCursorCell(live, cellsPerBeat, cursorStep, noteOnsets));
      if (playheadRef.current) {
        playheadRef.current.style.transform = `translateX(${snapped * 100}%)`;
      }
    },
    [cellsPerBeat, cursorStep, noteOnsets, realCells],
  );

  useLayoutEffect(() => {
    if (!registerCursorUpdater) return;
    registerCursorUpdater(applyCursorCell);
    return () => registerCursorUpdater(null);
  }, [applyCursorCell, registerCursorUpdater]);

  const barDynamics = dynamics
    .map((d) => {
      const segStart = Math.max(barGlobalStart, d.start);
      const segEnd = Math.min(barGlobalEnd, d.start + d.len);
      if (segEnd <= segStart) return null;
      return {
        localStart: segStart - barGlobalStart,
        localLen: segEnd - segStart,
        mode: d.mode,
        rows: d.rows,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const activeMarquee = marquee && marquee.barIndex === barIndex ? marquee : null;
  const activeMarqueeRows = activeMarquee
    ? drums.slice(activeMarquee.startDrum, activeMarquee.endDrum + 1)
    : [];
  const sameRows = (rows: string[] | undefined) => {
    const a = rows?.length ? rows : drums;
    return a.length === activeMarqueeRows.length && a.every((d) => activeMarqueeRows.includes(d));
  };
  const activeMarqueeTuplet = activeMarquee
    ? tuplets.find((t) => {
        const r = tupletRangeOf(t, cellsPerBar);
        return (
          Boolean(r) &&
          r!.start === activeMarquee.startCell &&
          r!.len === activeMarquee.endCell - activeMarquee.startCell + 1 &&
          sameRows(t.rows)
        );
      })?.count ?? null
    : null;
  const activeMarqueeDyn = activeMarquee
    ? barDynamics.find(
        (d) =>
          d.localStart === activeMarquee.startCell &&
          d.localLen === activeMarquee.endCell - activeMarquee.startCell + 1 &&
          sameRows(d.rows),
      )?.mode ?? null
    : null;

  return (
    <div
      ref={wrapRef}
      className={hideDrumGutter ? "drum-grid-wrap hide-drum-gutter" : "drum-grid-wrap"}
      style={{ "--cells-per-bar": cellsPerBar } as React.CSSProperties}
    >
      {!hideDrumGutter && <div className="drum-grid-labels">
        {drums.map((drum, drumIdx) => (
          <button
            key={drum}
            type="button"
            className="drum-grid-label"
            style={{ "--drum-color": getDrumColor(drumMix, drum) } as React.CSSProperties}
            title={drum}
            aria-label={drum}
            onClick={() => onPreviewDrum?.(drum)}
            onContextMenu={
              onDrumLabelContextMenu
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onDrumLabelContextMenu(drumIdx, drum, e);
                  }
                : undefined
            }
          >
            <DrumIcon drum={drum} size={14} />
          </button>
        ))}
      </div>}

      <div className="drum-grid-body">
        <div className="drum-grid-beats">
          {Array.from({ length: realCells }, (_, cellIdx) => {
            const isBeat = cellIdx % cellsPerBeat === 0;
            // Beats count in the meter's own note value (6/8 counts six), subdivisions in 8ths.
            const label = isBeat
              ? String(cellIdx / cellsPerBeat + 1)
              : cellIdx % 2 === 0
                ? "&"
                : "·";
            return (
              <button
                key={cellIdx}
                type="button"
                className={`drum-grid-beat-cell ${isBeat ? "beat-major" : ""}`}
                aria-label={isZhGrid ? `跳到第 ${cellIdx + 1} 格` : `Seek to cell ${cellIdx + 1}`}
                onClick={() => onSeekCell?.(cellIdx)}
              >
                {label}
              </button>
            );
          })}
          {Array.from({ length: paddingCells }, (_, i) => (
            <div key={`pad-${i}`} className="drum-grid-beat-cell drum-grid-cell-padding" aria-hidden="true" />
          ))}
        </div>

        <div className="drum-grid-rows">
          {(registerCursorUpdater || displayPlayingCell !== null) && (
            <div
              ref={playheadRef}
              className="drum-grid-playhead"
              aria-hidden="true"
              style={
                registerCursorUpdater
                  ? undefined
                  : { transform: `translateX(${displayPlayingCell! * 100}%)` }
              }
            />
          )}
          {drums.map((drum, drumIdx) => {
            const row = barGrid[drumIdx] || [];
            const altTone = isRowToneAlt(drum);
            return (
              <div
                key={drum}
                className="drum-grid-row"
                style={{ "--drum-color": getDrumColor(drumMix, drum) } as React.CSSProperties}
              >
                {Array.from({ length: realCells }, (_, cellIdx) => {
                  const cs = (row[cellIdx] ?? CELL_OFF) as CellState;
                  const covered = Boolean(findCoveringTuplet(tuplets, cellIdx, drum, cellsPerBar));
                  const mark = consensusMarks?.[`${drumIdx}:${cellIdx}`] ?? null;
                  const beatNo = Math.floor(cellIdx / cellsPerBeat) + 1;
                  const technique = cellTechniques?.[techniqueKey(drum, cellIdx)];
                  const badge = technique && TECHNIQUE_MARKS[technique];
                  const cellSticking = sticking?.[stickingKey(drum, cellIdx)];
                  return (
                    <GridCell
                      key={cellIdx}
                      cellState={cs}
                      barIndex={barIndex}
                      drumIndex={drumIdx}
                      subdivisionIndex={cellIdx}
                      rowToneAlt={altTone}
                      cellsPerBeat={cellsPerBeat}
                      isCurrentBeat={cs !== CELL_OFF && displayPlayingCell === cellIdx}
                      isSelected={selectedCell?.drum === drumIdx && selectedCell?.cell === cellIdx}
                      isTupletCovered={covered}
                      consensusMark={mark}
                      title={`${drum} · ${beatNo}.${(cellIdx % cellsPerBeat) + 1}${technique && badge ? ` · ${formatTechnique?.(technique) ?? badge[1]}` : ""}${cellSticking ? ` · ${cellSticking}` : ""}`}
                      techniqueMark={badge?.[2]}
                      stickingMark={cellSticking}
                      onIndexedSelect={handleIndexedSelect}
                      onIndexedPointerStart={handleDragStart}
                      onIndexedToggle={handleIndexedToggle}
                      onIndexedCycleAttr={handleIndexedCycleAttr}
                      onIndexedCycle32={handleIndexedCycle32}
                      onIndexedContextMenu={onCellContextMenu}
                    />
                  );
                })}
                {paddingCells > 0 && (
                  <span
                    className="drum-grid-cell-padding"
                    aria-hidden="true"
                    style={{ gridColumn: `span ${paddingCells}` }}
                  />
                )}

                {tuplets.map((t, ti) => {
                  const r = tupletRangeOf(t, cellsPerBar);
                  if (!r) return null;
                  if (t.rows?.length && !t.rows.includes(drum)) return null;
                  const scopedRowIndices = t.rows?.length
                    ? t.rows.map((d) => drums.indexOf(d)).filter((idx) => idx >= 0)
                    : drums.map((_, idx) => idx);
                  const tupletStartDrum = scopedRowIndices.length ? Math.min(...scopedRowIndices) : drumIdx;
                  const tupletEndDrum = scopedRowIndices.length ? Math.max(...scopedRowIndices) : drumIdx;
                  return (
                    <div
                      key={`tp-${ti}`}
                      className={`tuplet-row-overlay ${altTone ? "row-tone-alt" : ""}`}
                      style={{
                        left: `${(r.start / cellsPerBar) * 100}%`,
                        width: `${(r.len / cellsPerBar) * 100}%`,
                        gridTemplateColumns: `repeat(${t.count}, 1fr)`,
                      }}
                    >
                      {Array.from({ length: t.count }, (_, slot) => {
                        const hit = t.hits?.find((h) => h.slot === slot);
                        const kind = (hit?.drums?.[drum] ?? 0) as TupletHitKind | 0;
                        const isGrace = kind === 1 && Boolean(hit?.graceDrums?.includes(drum));
                        const slotSticking = kind !== 0 ? hit?.sticking?.[drum] : undefined;
                        const slotCell =
                          slot === 0
                            ? r.start
                            : slot === t.count - 1
                              ? r.start + r.len - 1
                              : r.start + Math.min(r.len - 1, Math.floor(((slot + 0.5) * r.len) / t.count));
                        const slotClass = [
                          "tuplet-slot",
                          Math.floor(r.start / cellsPerBeat) % 2 === 1 && "alt-beat",
                          kind === 1 && "active",
                          kind === 2 && "ghost",
                          isGrace && "grace",
                          kind === 3 && "accent",
                        ]
                          .filter(Boolean)
                          .join(" ");
                        return (
                          <button
                            key={slot}
                            type="button"
                            className={slotClass}
                            data-bar-idx={barIndex}
                            data-drum-idx={drumIdx}
                            data-cell-idx={slotCell}
                            data-tuplet-idx={ti}
                            data-tuplet-slot={slot}
                            aria-label={isZhGrid ? `${drum} ${t.count} 连音 #${slot + 1}` : `${drum} ${t.count}-tuplet #${slot + 1}`}
                            title={`${drum} ${isZhGrid ? `${t.count}连音` : `${t.count}-tuplet`} #${slot + 1}${slotSticking ? ` · ${slotSticking}` : ""}`}
                            onPointerDown={(e) => {
                              if (e.button !== 0 && !e.shiftKey) return;
                              tupletDraggedRef.current = Boolean(e.shiftKey);
                              handleDragStart(drumIdx, slotCell, e);
                              if (e.shiftKey) {
                                onMarqueeChangeRef.current?.({
                                  barIndex,
                                  startCell: r.start,
                                  endCell: r.start + r.len - 1,
                                  startDrum: tupletStartDrum,
                                  endDrum: tupletEndDrum,
                                });
                              }
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (tupletDraggedRef.current || e.shiftKey) {
                                tupletDraggedRef.current = false;
                                return;
                              }
                              onMarqueeChange?.(null);
                              onSelectCell?.(drumIdx, slotCell);
                              const next: TupletHitKind | 0 = kind === 0 ? 1 : 0;
                              onTupletSlotChange(ti, slot, drum, next);
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (onTupletSlotContextMenu) {
                                onTupletSlotContextMenu(ti, slot, drumIdx, drum, slotCell, e);
                                return;
                              }
                              const next: TupletHitKind | 0 =
                                kind === 0 ? 1 : kind === 1 ? 2 : kind === 2 ? 3 : 0;
                              onTupletSlotChange(ti, slot, drum, next);
                            }}
                          >
                            {slotSticking && (
                              <span className="cell-sticking-mark" aria-hidden="true">
                                {slotSticking}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}

                {barDynamics.map((d, di) => {
                  if (d.rows?.length && !d.rows.includes(drum)) return null;
                  return (
                    <div
                      key={`dyn-${di}`}
                      className="dynamics-overlay"
                      data-mode={d.mode}
                      style={{
                        left: `${(d.localStart / cellsPerBar) * 100}%`,
                        width: `${(d.localLen / cellsPerBar) * 100}%`,
                      }}
                    />
                  );
                })}
              </div>
            );
          })}

          {activeMarquee && (
            <>
              <div
                className="tuplet-marquee-mask"
                style={{
                  left: `${(activeMarquee.startCell / cellsPerBar) * 100}%`,
                  width: `${((activeMarquee.endCell - activeMarquee.startCell + 1) / cellsPerBar) * 100}%`,
                  top: `calc(${activeMarquee.startDrum} * var(--grid-cell-size))`,
                  height: `calc(${activeMarquee.endDrum - activeMarquee.startDrum + 1} * var(--grid-cell-size))`,
                }}
              />
              {(onApplyTuplet || onApplyDynamics) && (() => {
                const placeAbove = activeMarquee.startDrum >= 2;
                const placeBelow = !placeAbove && drums.length - 1 - activeMarquee.endDrum >= 3;
                const barTop = placeAbove
                  ? `calc(${activeMarquee.startDrum} * var(--grid-cell-size) - 38px)`
                  : placeBelow
                    ? `calc(${activeMarquee.endDrum + 1} * var(--grid-cell-size) + 6px)`
                    : "4px";
                return (
                <div
                  id="marqueeActionBar"
                  className="wb-marquee-bar"
                  role="toolbar"
                  aria-label={isZhGrid ? "选区连音与渐强弱工具" : "Selection tuplet & dynamics tools"}
                  style={{
                    left: `clamp(2px, calc(${(((activeMarquee.startCell + activeMarquee.endCell + 1) / 2) / cellsPerBar) * 100}% - 86px), max(2px, calc(100% - 174px)))`,
                    top: barTop,
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  {DRUMMER_MARQUEE_TUPLETS.map((t) => {
                    const isOn = activeMarqueeTuplet === t.count;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        data-action={t.id}
                        aria-pressed={isOn}
                        title={isZhGrid ? `${t.count}连音` : `${t.count}-tuplet`}
                        className={isOn ? "active" : undefined}
                        onClick={() => onApplyTuplet?.(t.count)}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M2 12h5m10 0h5" strokeWidth="1.2" />
                          <path d={t.path} strokeWidth="1.7" />
                        </svg>
                      </button>
                    );
                  })}
                  <span className="wb-marquee-sep" aria-hidden="true" />
                  <button
                    type="button"
                    data-action="cresc"
                    aria-pressed={activeMarqueeDyn === "cresc"}
                    title={isZhGrid ? "渐强 (<)" : "Crescendo (<)"}
                    className={activeMarqueeDyn === "cresc" ? "active" : undefined}
                    onClick={() => onApplyDynamics?.("cresc")}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m21 8-18 4 18 4" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    data-action="dim"
                    aria-pressed={activeMarqueeDyn === "dim"}
                    title={isZhGrid ? "渐弱 (>)" : "Diminuendo (>)"}
                    className={activeMarqueeDyn === "dim" ? "active" : undefined}
                    onClick={() => onApplyDynamics?.("dim")}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m3 8 18 4-18 4" />
                    </svg>
                  </button>
                </div>
                );
              })()}
            </>
          )}
        </div>
      </div>
    </div>
  );
});
