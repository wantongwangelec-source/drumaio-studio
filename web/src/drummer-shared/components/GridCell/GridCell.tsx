import React, { useRef, useCallback, useEffect } from "react";
import {
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_FIRST_32,
  CELL_ACCENT_SECOND_32,
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_GHOST,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_FIRST_32,
  CELL_GHOST_SECOND_32,
  CELL_GRACE,
  CELL_OFF,
  CELL_ROLL,
  CELL_SECOND_32,
  type CellState,
} from "../../types/pattern";
import "./GridCell.css";

export interface GridCellProps {
  cellState: CellState;
  subdivisionIndex: number;
  barIndex?: number;
  drumIndex?: number;
  rowToneAlt?: boolean;
  isCurrentBeat?: boolean;
  isSelected?: boolean;
  isTupletCovered?: boolean;
  consensusMark?: "add" | "drop" | null;
  title?: string;
  techniqueMark?: string;
  stickingMark?: string;
  /** Sixteenth cells per beat: 4 in x/4, 2 in x/8, 1 in x/16. Sets beat shading and bar lines. */
  cellsPerBeat?: number;
  onToggle?: () => void;
  onCycleAttr?: () => void;
  onCycle32?: () => void;
  onSelect?: () => void;
  onPointerStart?: (e: React.PointerEvent) => void;
  onCellContextMenu?: (e: React.MouseEvent) => void;
  /** Optional stable indexed callbacks so parent grids avoid per-cell inline closures and preserve React.memo. */
  onIndexedToggle?: (drumIdx: number, cellIdx: number) => void;
  onIndexedCycleAttr?: (drumIdx: number, cellIdx: number) => void;
  onIndexedCycle32?: (drumIdx: number, cellIdx: number) => void;
  onIndexedSelect?: (drumIdx: number, cellIdx: number) => void;
  onIndexedPointerStart?: (drumIdx: number, cellIdx: number, e: React.PointerEvent) => void;
  onIndexedContextMenu?: (drumIdx: number, cellIdx: number, e: React.MouseEvent) => void;
}

const LONG_PRESS_MS = 300;
const DOUBLE_CLICK_MS = 165;

export const GridCell: React.FC<GridCellProps> = React.memo(function GridCell({
  cellState,
  subdivisionIndex,
  barIndex,
  drumIndex,
  rowToneAlt = false,
  isCurrentBeat = false,
  isSelected = false,
  isTupletCovered = false,
  consensusMark = null,
  title,
  techniqueMark,
  stickingMark,
  cellsPerBeat = 4,
  onToggle,
  onCycleAttr,
  onCycle32,
  onSelect,
  onPointerStart,
  onCellContextMenu,
  onIndexedToggle,
  onIndexedCycleAttr,
  onIndexedCycle32,
  onIndexedSelect,
  onIndexedPointerStart,
  onIndexedContextMenu,
}) {
  const longPressTimer = useRef<number | null>(null);
  const singleClickTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);
  const shiftDragRef = useRef(false);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const draggedOutRef = useRef(false);
  const dragWatchCleanupRef = useRef<(() => void) | null>(null);

  const clearDragWatch = useCallback(() => {
    if (dragWatchCleanupRef.current) {
      dragWatchCleanupRef.current();
      dragWatchCleanupRef.current = null;
    }
  }, []);

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  const clearSingleClick = useCallback(() => {
    if (singleClickTimer.current !== null) {
      window.clearTimeout(singleClickTimer.current);
      singleClickTimer.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearLongPress();
      clearSingleClick();
      clearDragWatch();
    };
  }, [clearDragWatch, clearLongPress, clearSingleClick]);

  const isActive = cellState !== CELL_OFF;
  const isGhost32 =
    cellState === CELL_GHOST_DOUBLE_32 ||
    cellState === CELL_GHOST_FIRST_32 ||
    cellState === CELL_GHOST_SECOND_32;
  const isGhost = cellState === CELL_GHOST || isGhost32;
  const isGrace = cellState === CELL_GRACE;
  const isAccent32 =
    cellState === CELL_ACCENT_DOUBLE_32 ||
    cellState === CELL_ACCENT_FIRST_32 ||
    cellState === CELL_ACCENT_SECOND_32;
  const isAccent = cellState === CELL_ACCENT || isAccent32;
  const isRoll = cellState === CELL_ROLL;
  const isDouble32 =
    cellState === CELL_DOUBLE_32 ||
    cellState === CELL_GHOST_DOUBLE_32 ||
    cellState === CELL_ACCENT_DOUBLE_32;
  const isFirst32 =
    cellState === CELL_FIRST_32 ||
    cellState === CELL_GHOST_FIRST_32 ||
    cellState === CELL_ACCENT_FIRST_32;
  const isSecond32 =
    cellState === CELL_SECOND_32 ||
    cellState === CELL_GHOST_SECOND_32 ||
    cellState === CELL_ACCENT_SECOND_32;
  const isThirtySecond = isDouble32 || isFirst32 || isSecond32;
  const beat = Math.floor(subdivisionIndex / cellsPerBeat);
  const isAltBeat = beat % 2 === 1;
  const isBeatStart = subdivisionIndex > 0 && subdivisionIndex % cellsPerBeat === 0;

  const invokeToggle = useCallback(() => {
    if (onIndexedToggle && drumIndex !== undefined) onIndexedToggle(drumIndex, subdivisionIndex);
    else onToggle?.();
  }, [drumIndex, onIndexedToggle, onToggle, subdivisionIndex]);

  const invokeCycleAttr = useCallback(() => {
    if (onIndexedCycleAttr && drumIndex !== undefined) onIndexedCycleAttr(drumIndex, subdivisionIndex);
    else onCycleAttr?.();
  }, [drumIndex, onCycleAttr, onIndexedCycleAttr, subdivisionIndex]);

  const invokeCycle32 = useCallback(() => {
    if (onIndexedCycle32 && drumIndex !== undefined) onIndexedCycle32(drumIndex, subdivisionIndex);
    else onCycle32?.();
  }, [drumIndex, onCycle32, onIndexedCycle32, subdivisionIndex]);

  const invokeSelect = useCallback(() => {
    if (onIndexedSelect && drumIndex !== undefined) onIndexedSelect(drumIndex, subdivisionIndex);
    else onSelect?.();
  }, [drumIndex, onIndexedSelect, onSelect, subdivisionIndex]);

  const invokePointerStart = useCallback(
    (e: React.PointerEvent) => {
      if (onIndexedPointerStart && drumIndex !== undefined) onIndexedPointerStart(drumIndex, subdivisionIndex, e);
      else onPointerStart?.(e);
    },
    [drumIndex, onIndexedPointerStart, onPointerStart, subdivisionIndex],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button === 2 || isTupletCovered) return;
      draggedOutRef.current = false;
      dragOriginRef.current = { x: e.clientX, y: e.clientY };
      if (e.shiftKey) {
        // Shift+drag is exclusively marquee selection: never arm long-press or toggle
        shiftDragRef.current = true;
        clearLongPress();
        clearSingleClick();
        invokePointerStart(e);
        return;
      }
      shiftDragRef.current = false;
      invokePointerStart(e);
      invokeSelect();
      longPressFired.current = false;
      clearLongPress();
      clearDragWatch();
      const target = e.currentTarget;
      const onMove = (ev: PointerEvent) => {
        if (!dragOriginRef.current) return;
        if (Math.hypot(ev.clientX - dragOriginRef.current.x, ev.clientY - dragOriginRef.current.y) > 8) {
          draggedOutRef.current = true;
          clearLongPress();
          clearSingleClick();
          clearDragWatch();
        }
      };
      target.addEventListener("pointermove", onMove);
      dragWatchCleanupRef.current = () => target.removeEventListener("pointermove", onMove);
      longPressTimer.current = window.setTimeout(() => {
        longPressFired.current = true;
        clearSingleClick();
        invokeCycleAttr();
      }, LONG_PRESS_MS);
    },
    [clearDragWatch, clearLongPress, clearSingleClick, invokeCycleAttr, invokePointerStart, invokeSelect, isTupletCovered],
  );

  const handlePointerLeave = useCallback(() => {
    clearLongPress();
    clearDragWatch();
  }, [clearDragWatch, clearLongPress]);

  const handlePointerUp = useCallback(() => {
    dragOriginRef.current = null;
    clearLongPress();
    clearDragWatch();
  }, [clearDragWatch, clearLongPress]);

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (isTupletCovered || shiftDragRef.current || e.shiftKey || draggedOutRef.current) {
        shiftDragRef.current = false;
        draggedOutRef.current = false;
        return;
      }
      if (longPressFired.current) {
        longPressFired.current = false;
        return;
      }
      // Mutually exclusive single-click vs double-click (aligned with drummer GridCell):
      // second click cancels pending single-click so ghost/accent/32nd states are preserved.
      if (singleClickTimer.current !== null) {
        clearSingleClick();
        invokeCycle32();
        return;
      }
      singleClickTimer.current = window.setTimeout(() => {
        singleClickTimer.current = null;
        invokeToggle();
      }, DOUBLE_CLICK_MS);
    },
    [clearSingleClick, invokeCycle32, invokeToggle, isTupletCovered],
  );

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      if (isTupletCovered) return;
      clearLongPress();
      clearSingleClick();
      invokeSelect();
      if (onIndexedContextMenu && drumIndex !== undefined) {
        onIndexedContextMenu(drumIndex, subdivisionIndex, e);
      } else if (onCellContextMenu) {
        onCellContextMenu(e);
      } else {
        invokeCycleAttr();
      }
    },
    [clearLongPress, clearSingleClick, drumIndex, invokeCycleAttr, invokeSelect, isTupletCovered, onCellContextMenu, onIndexedContextMenu, subdivisionIndex],
  );

  const classes = [
    "grid-cell",
    isActive && "active",
    rowToneAlt && "row-tone-alt",
    isAltBeat && "alt-beat",
    isBeatStart && "beat-start",
    isCurrentBeat && "current-beat",
    isSelected && "selected",
    isGhost && "ghost",
    isGrace && "grace",
    isAccent && "accent",
    isRoll && "roll",
    isThirtySecond && "thirty-second",
    isTupletCovered && "tuplet-covered",
    consensusMark === "add" && "consensus-add",
    consensusMark === "drop" && "consensus-drop",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      className={classes}
      data-bar-idx={barIndex}
      data-drum-idx={drumIndex}
      data-cell-idx={subdivisionIndex}
      data-state={cellState}
      disabled={isTupletCovered}
      title={title}
      aria-label={title}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onPointerCancel={handlePointerUp}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
    >
      {isThirtySecond && (
        <span
          className={`cell-32-dots ${isDouble32 ? "double" : isFirst32 ? "first" : "second"}`}
        >
          {isDouble32 ? (
            <>
              <span className="dot" />
              <span className="dot" />
            </>
          ) : (
            <span className="dot" />
          )}
        </span>
      )}
      {isAccent && !isThirtySecond && <span className="cell-accent-mark" aria-hidden="true">&gt;</span>}
      {isActive && techniqueMark && <span className="cell-technique-mark" aria-hidden="true">{techniqueMark}</span>}
      {isActive && stickingMark && <span className="cell-sticking-mark" aria-hidden="true">{stickingMark}</span>}
    </button>
  );
});
