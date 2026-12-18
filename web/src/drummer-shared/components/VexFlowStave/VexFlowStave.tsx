import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BarSticking, CellState, PatternTuplet } from "../../types/pattern";
import type { CellTechniques } from "../../domain/techniques";
import type { NotationDynamic } from "../../utils/notationDynamics";
import { collectBarNoteOnsets, snapCursorCell, type CursorStepMode } from "../../utils/cursor";
import { sixteenthSteps } from "../../domain/meter";
import {
  cursorFractionForBarMetrics,
  renderBarNotation,
  type BarNotationMetrics,
} from "../../utils/vexflowRenderer";

export interface VexFlowStaveProps {
  barGrid: CellState[][];
  drums: string[];
  timeSignature?: [number, number];
  tuplets?: PatternTuplet[];
  cellTechniques?: CellTechniques;
  sticking?: BarSticking;
  dynamics?: NotationDynamic[];
  width?: number;
  height?: number;
  cellsPerBar?: number;
  cursorCell?: number | null;
  cursorStep?: CursorStepMode;
  readCursorCell?: () => number | null;
  showClef?: boolean;
  showTimeSignature?: boolean;
  isLastBar?: boolean;
  inkColor?: string;
  spacingMode?: "grid" | "natural";
  className?: string;
}

const DEFAULT_TIME_SIGNATURE: [number, number] = [4, 4];

export const VexFlowStave: React.FC<VexFlowStaveProps> = React.memo(function VexFlowStave({
  barGrid,
  drums,
  timeSignature = DEFAULT_TIME_SIGNATURE,
  tuplets,
  cellTechniques,
  sticking,
  dynamics,
  width,
  height = 130,
  cellsPerBar = 16,
  cursorCell = null,
  cursorStep = "sixteenth",
  readCursorCell,
  showClef = true,
  showTimeSignature = false,
  isLastBar = false,
  inkColor = "#1f1e1b",
  spacingMode,
  className = "",
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<BarNotationMetrics | null>(null);
  const [canRender, setCanRender] = useState<boolean>(() => typeof IntersectionObserver === "undefined");
  const shouldRender = canRender || cursorCell !== null || Boolean(readCursorCell);
  const tsNum = timeSignature[0];
  const tsDen = timeSignature[1];
  const cellsPerBeat = 16 / tsDen;
  const realCells = sixteenthSteps([tsNum, tsDen]);
  const noteOnsets = useMemo(
    () => (cursorStep === "note" ? collectBarNoteOnsets(barGrid, realCells, tuplets, cellsPerBar) : undefined),
    [barGrid, cellsPerBar, cursorStep, realCells, tuplets],
  );

  useEffect(() => {
    if (shouldRender) return;
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setCanRender(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setCanRender(true);
          observer.disconnect();
        }
      },
      { rootMargin: "450px 0px" },
    );
    observer.observe(el);
    const onBeforePrint = () => {
      setCanRender(true);
      observer.disconnect();
    };
    window.addEventListener("beforeprint", onBeforePrint);
    return () => {
      observer.disconnect();
      window.removeEventListener("beforeprint", onBeforePrint);
    };
  }, [shouldRender]);

  useEffect(() => {
    if (!shouldRender) return;
    const el = hostRef.current;
    if (!el) return;
    try {
      const nextMetrics = renderBarNotation(el, barGrid, drums, {
        width,
        height,
        timeSignature: [tsNum, tsDen],
        showClef,
        showTimeSignature,
        isLastBar,
        tuplets,
        cellTechniques,
        sticking,
        dynamics,
        inkColor,
        spacingMode,
      });
      setMetrics(nextMetrics);
    } catch {
      // Keep previous render safe if VexFlow encounters transient layout state in tests
    }
  }, [shouldRender, barGrid, drums, tsNum, tsDen, tuplets, cellTechniques, sticking, dynamics, width, height, showClef, showTimeSignature, isLastBar, inkColor, spacingMode]);

  const computeLeftPct = useCallback(
    (cellValue: number) => {
      if (!metrics) return 0;
      if (spacingMode !== "natural") {
        const effectiveCell = snapCursorCell(cellValue, cellsPerBeat, cursorStep, noteOnsets);
        const clamped = Math.max(0, Math.min(Math.max(0, cellsPerBar - 0.001), effectiveCell));
        return (clamped / Math.max(1, cellsPerBar)) * 100;
      }
      const effectiveCell =
        cursorStep === "beat"
          ? snapCursorCell(cellValue, cellsPerBeat, "beat")
          : cursorStep === "note"
            ? snapCursorCell(cellValue, cellsPerBeat, "note", noteOnsets)
            : cellValue;
      const halfW = 50 / Math.max(1, cellsPerBar);
      const centerPct = cursorFractionForBarMetrics(metrics, effectiveCell, cellsPerBar) * 100;
      return Math.max(0, Math.min(100 - 2 * halfW, centerPct - halfW));
    },
    [cellsPerBar, cellsPerBeat, cursorStep, metrics, noteOnsets, spacingMode],
  );

  const useSmoothLoop = Boolean(readCursorCell && (spacingMode === "natural" || cursorStep === "note"));

  useLayoutEffect(() => {
    if (!useSmoothLoop || !readCursorCell || !metrics || !playheadRef.current) return;
    let frame = 0;
    const tick = () => {
      const el = playheadRef.current;
      if (!el) return;
      const live = readCursorCell();
      if (live !== null && live >= 0) {
        el.style.left = `${computeLeftPct(live).toFixed(3)}%`;
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [computeLeftPct, metrics, readCursorCell, useSmoothLoop]);

  const showCursor = Boolean(metrics && (useSmoothLoop || (cursorCell !== null && cursorCell >= 0)));
  const widthPct = 100 / Math.max(1, cellsPerBar);
  const staticLeftPct =
    cursorCell !== null && cursorCell >= 0 && metrics ? computeLeftPct(cursorCell) : 0;

  return (
    <div ref={wrapRef} className={`vexflow-stave-wrap ${className}`.trim()}>
      <div ref={hostRef} className="vexflow-stave-host" />
      {showCursor && (
        <div
          ref={playheadRef}
          className="vexflow-stave-playhead"
          aria-hidden="true"
          style={{
            left: `${staticLeftPct.toFixed(3)}%`,
            width: `${widthPct.toFixed(4)}%`,
          }}
        />
      )}
    </div>
  );
});
