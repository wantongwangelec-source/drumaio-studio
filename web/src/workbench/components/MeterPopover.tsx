import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TimeSignature } from "../../drummer-shared/types/pattern";
import { validMeter } from "../../drummer-shared/domain/meter";
import { tPair, type Lang } from "../i18n";
import { Button, usePortalContainer } from "../ui";
import { WheelSelect } from "./WheelSelect";

/** Drummer's meter model: 1–16 beats over a power-of-two note value. */
export const METER_BEATS = Array.from({ length: 16 }, (_, i) => String(i + 1));
export const METER_NOTE_VALUES = ["2", "4", "8", "16"];

// SMuFL stem-up notes from the Bravura font already loaded by the score renderer.
const NOTE_VALUE_GLYPH: Record<string, string> = { "2": "\uE1D3", "4": "\uE1D5", "8": "\uE1D7", "16": "\uE1D9" };
const NOTE_VALUE_NAME: Record<string, [string, string]> = {
  "2": ["二分音符", "Half note"],
  "4": ["四分音符", "Quarter note"],
  "8": ["八分音符", "Eighth note"],
  "16": ["十六分音符", "Sixteenth note"],
};

export function meterLabel([beats, value]: TimeSignature): string {
  return `${beats}/${value}`;
}

export interface MeterPopoverProps {
  lang: Lang;
  meter: TimeSignature;
  disabled?: boolean;
  hasOverride?: boolean;
  /** Called with the chosen `[beats, note value]` once Apply is pressed or Enter is hit. */
  onChange: (meter: TimeSignature) => void;
  /** Called to reset a per-bar override back to the score default meter. */
  onReset?: () => void;
  /** Trigger content: usually the Beat Dots strip or compact bar meter pill. */
  children: React.ReactNode;
  /** Accessible name of the trigger, e.g. "Time signature 6/8". */
  ariaLabel: string;
  title?: string;
  className?: string;
  triggerClassName?: string;
  testId?: string;
}

/**
 * The Beat Dots meter picker, aligned with Drummer's custom-meter sheet: two wheel columns — beats
 * and note value — plus an explicit Apply, so turning a wheel never re-flows the score by accident.
 */
export const MeterPopover: React.FC<MeterPopoverProps> = ({
  lang,
  meter,
  disabled = false,
  hasOverride = false,
  onChange,
  onReset,
  children,
  ariaLabel,
  title,
  className = "",
  triggerClassName = "wb-beat-dots",
  testId,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [beats, setBeats] = useState(String(meter[0]));
  const [value, setValue] = useState(String(meter[1]));
  // `position: fixed` inside a clipped or transformed toolbar ancestor would be re-anchored and
  // cut off, so the popover portals into the workbench root, the same place WheelSelect goes.
  const portalContainer = usePortalContainer();

  // Opening always starts from the score's current meter, not from a previous abandoned choice.
  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !popoverRef.current) return;
    setBeats(String(meter[0]));
    setValue(String(meter[1]));
    const tr = triggerRef.current.getBoundingClientRect();
    const { width: popW, height: popH } = popoverRef.current.getBoundingClientRect();
    const pad = 8;
    const left = Math.min(Math.max(pad, tr.left), Math.max(pad, window.innerWidth - popW - pad));
    const preferBelow = tr.bottom + 4 + popH <= window.innerHeight - pad;
    const top = preferBelow ? tr.bottom + 4 : Math.max(pad, tr.top - popH - 4);
    setPos({ left, top });
  }, [hasOverride, lang, open, meter]);

  const apply = () => {
    const next: TimeSignature = [Number(beats), Number(value)];
    setOpen(false);
    if (!validMeter(next)) return;
    if (next[0] === meter[0] && next[1] === meter[1]) return;
    onChange(next);
  };

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as Node;
      const el = e.target as HTMLElement | null;
      if (
        wrapRef.current?.contains(t) ||
        popoverRef.current?.contains(t) ||
        Boolean(el?.closest('.wb-wheel-popover, [role="listbox"]'))
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === "Enter" && (e.target as HTMLElement | null)?.tagName !== "BUTTON") {
        // A focused wheel option handles its own Enter; everything else submits the meter.
        e.preventDefault();
        e.stopPropagation();
        apply();
      }
    };
    // The wheel columns stop Escape/Enter propagation while open, so listen in the capture phase.
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [apply, open]);

  const beatOptions = METER_BEATS.map((b) => ({ value: b, label: b }));
  const valueOptions = METER_NOTE_VALUES.map((v) => ({
    value: v,
    label: tPair(lang, ...NOTE_VALUE_NAME[v]),
    icon: <span className="wb-meter-note-icon" aria-hidden="true">{NOTE_VALUE_GLYPH[v]}</span>,
  }));

  const popover = open && (
    <div
      ref={popoverRef}
      className="wb-meter-popover"
      role="dialog"
      aria-label={tPair(lang, "拍号", "Time signature")}
      style={{ left: pos.left, top: pos.top }}
    >
      <div className="wb-meter-column">
        <span className="wb-meter-column-label">{tPair(lang, "拍数", "Beats")}</span>
        <WheelSelect
          ariaLabel={tPair(lang, "拍数", "Beats")}
          value={beats}
          options={beatOptions}
          onChange={setBeats}
        />
      </div>
      <span className="wb-meter-slash" aria-hidden="true">
        /
      </span>
      <div className="wb-meter-column">
        <span className="wb-meter-column-label">{tPair(lang, "音值", "Note value")}</span>
        <WheelSelect
          ariaLabel={tPair(lang, "音值", "Note value")}
          value={value}
          options={valueOptions}
          onChange={setValue}
        />
      </div>
      <Button size="sm" variant="primary" className="wb-meter-apply" onClick={apply}>
        {tPair(lang, "应用", "Apply")}
      </Button>
      {hasOverride && onReset && (
        <Button
          size="sm"
          variant="ghost"
          className="wb-meter-reset"
          onClick={() => {
            setOpen(false);
            onReset();
          }}
        >
          {tPair(lang, "默认", "Reset")}
        </Button>
      )}
    </div>
  );

  return (
    <div ref={wrapRef} className={`wb-meter-picker ${className}`} data-testid={testId}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        disabled={disabled}
        title={title ?? tPair(lang, "拍号（点击修改）", "Time signature (click to change)")}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {children}
      </button>

      {open &&
        (portalContainer
          ? createPortal(popover, portalContainer)
          : popover)}
    </div>
  );
};
