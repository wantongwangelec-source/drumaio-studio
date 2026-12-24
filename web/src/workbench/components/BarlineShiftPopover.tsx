import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight } from "lucide-react";
import type { TimeSignature } from "../../drummer-shared/types/pattern";
import { beatCellsForMeter, canShiftHalfBeat } from "../editor/barlineShift";
import { tPair, type Lang } from "../i18n";
import { Button, usePortalContainer } from "../ui";

export interface BarlineShiftPopoverProps {
  lang: Lang;
  meter: TimeSignature;
  disabled?: boolean;
  onShift: (barlineDeltaCells: number) => void;
}

/**
 * Compact toolbar popover placed right after the Offset field so users can nudge
 * barlines forward (earlier) or backward (later) by 1 beat or half a beat while
 * keeping audio timing locked.
 */
export const BarlineShiftPopover: React.FC<BarlineShiftPopoverProps> = ({
  lang,
  meter,
  disabled = false,
  onShift,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const portalContainer = usePortalContainer();

  const beatCells = beatCellsForMeter(meter);
  const halfOk = canShiftHalfBeat(meter);
  const halfCells = halfOk ? beatCells / 2 : 0;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !popoverRef.current) return;
    const tr = triggerRef.current.getBoundingClientRect();
    const { width: popW, height: popH } = popoverRef.current.getBoundingClientRect();
    const pad = 8;
    const left = Math.min(Math.max(pad, tr.left), Math.max(pad, window.innerWidth - popW - pad));
    const preferBelow = tr.bottom + 4 + popH <= window.innerHeight - pad;
    const top = preferBelow ? tr.bottom + 4 : Math.max(pad, tr.top - popH - 4);
    setPos({ left, top });
  }, [open, lang]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const apply = (deltaCells: number) => {
    if (disabled || !Number.isInteger(deltaCells) || deltaCells === 0) return;
    onShift(deltaCells);
  };

  return (
    <div ref={wrapRef} className="wb-barline-shift">
      <Button
        ref={triggerRef}
        id="barlineShiftBtn"
        size="sm"
        variant="ghost"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={tPair(
          lang,
          "平移小节线（保持音符与伴奏同步，可按一拍或半拍调整）",
          "Shift barlines (keeps notes synced to audio, by 1 or 1/2 beat)",
        )}
        onClick={() => setOpen((v) => !v)}
      >
        <ArrowLeftRight size={12} aria-hidden="true" />
        <span className="wb-btn-label">{tPair(lang, "小节线", "Barline")}</span>
      </Button>

      {open && (() => {
        const popover = (
          <div
            ref={popoverRef}
            className="wb-meter-popover wb-barline-popover"
            role="dialog"
            aria-label={tPair(lang, "小节线平移", "Shift barlines")}
            style={{
              position: "fixed",
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              zIndex: 2600,
              width: "268px",
              padding: "10px 12px",
              display: "flex",
              flexDirection: "column",
              alignItems: "stretch",
              gap: "8px",
            }}
          >
            <div style={{ fontSize: "11px", color: "var(--color-text-secondary)", lineHeight: 1.45 }}>
              {tPair(
                lang,
                "调整小节分隔线位置（自动补偿偏移，不丢失起拍音符，支持撤销）",
                "Move barlines while keeping audio sync and pickup notes intact (undoable).",
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", width: "100%" }}>
              <Button
                id="barlineShiftForwardBeat"
                size="xs"
                variant="default"
                disabled={disabled || !Number.isInteger(beatCells)}
                onClick={() => apply(-beatCells)}
              >
                {tPair(lang, "← 向前 1 拍", "← Earlier 1 beat")}
              </Button>
              <Button
                id="barlineShiftLaterBeat"
                size="xs"
                variant="default"
                disabled={disabled || !Number.isInteger(beatCells)}
                onClick={() => apply(beatCells)}
              >
                {tPair(lang, "向后 1 拍 →", "Later 1 beat →")}
              </Button>
              <Button
                id="barlineShiftForwardHalf"
                size="xs"
                variant="default"
                disabled={disabled || !halfOk}
                onClick={() => apply(-halfCells)}
              >
                {tPair(lang, "← 向前半拍", "← Earlier ½ beat")}
              </Button>
              <Button
                id="barlineShiftLaterHalf"
                size="xs"
                variant="default"
                disabled={disabled || !halfOk}
                onClick={() => apply(halfCells)}
              >
                {tPair(lang, "向后半拍 →", "Later ½ beat →")}
              </Button>
            </div>
          </div>
        );
        return portalContainer ? createPortal(popover, portalContainer) : popover;
      })()}
    </div>
  );
};
