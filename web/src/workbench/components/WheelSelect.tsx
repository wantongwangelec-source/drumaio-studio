import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePortalContainer } from "../ui";

const WHEEL_STEP_PIXELS = 24;
const WHEEL_PAUSE_MS = 180;

export interface WheelSelectOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
}

export interface WheelSelectProps {
  id?: string;
  ariaLabel?: string;
  title?: string;
  value: string;
  options: WheelSelectOption[];
  disabled?: boolean;
  className?: string;
  /**
   * `true` (default): the trigger is always wide enough for the longest label, so switching options
   * never clips text. `false`: the trigger is sized by its active label only, to save space in
   * chrome such as the top bar; the popover still opens at the widest label's width.
   */
  wide?: boolean;
  onChange: (value: string) => void;
}

export const WheelSelect: React.FC<WheelSelectProps> = ({
  id,
  ariaLabel,
  title,
  value,
  options,
  disabled = false,
  className = "",
  wide = true,
  onChange,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sizerRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const wheelTravel = useRef<{ pixels: number; direction: number; time: number; target: EventTarget | null } | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; minWidth: number }>({
    left: 0,
    top: 0,
    minWidth: 112,
  });
  // The popover is `position: fixed`, so it must not live inside a dialog: a transformed / clipped
  // ancestor would re-anchor and cut it (the "clicking the wheel does nothing" bug in the settings
  // modal). It portals into the workbench root instead — the same place ModalDialog portals to.
  const portalContainer = usePortalContainer();

  const activeIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const activeOption = options[activeIndex] || options[0];

  const stepBy = (delta: number) => {
    if (disabled || options.length === 0) return;
    const nextIdx = Math.max(0, Math.min(options.length - 1, activeIndex + delta));
    const next = options[nextIdx];
    if (next && next.value !== value) {
      onChange(next.value);
    }
  };

  const popover = open && (
    <div
      ref={popoverRef}
      className="wb-wheel-popover"
      role="listbox"
      aria-label={ariaLabel || title}
      style={{ left: pos.left, top: pos.top, minWidth: pos.minWidth }}
    >
      <div className="wb-wheel-divider top" aria-hidden="true" />
      <div className="wb-wheel-divider bottom" aria-hidden="true" />
      <div ref={listRef} className="wb-wheel-column">
        {options.map((opt, idx) => {
          const selected = opt.value === value;
          const dist = Math.abs(idx - activeIndex);
          return (
            <button
              key={opt.value}
              type="button"
              role="option"
              aria-selected={selected}
              className={`wb-wheel-option ${selected ? "selected" : ""} dist-${Math.min(2, dist)}`}
              onClick={() => {
                onChange(opt.value);
                setOpen(false);
              }}
            >
              {opt.icon}
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || typeof window === "undefined") return;
    const tr = triggerRef.current.getBoundingClientRect();
    const popW = wide
      ? Math.max(116, tr.width)
      : Math.max(
          116,
          tr.width,
          sizerRef.current?.getBoundingClientRect().width ?? 0,
        );
    const popH = 132;
    const pad = 8;
    const left = Math.min(Math.max(pad, tr.left), Math.max(pad, window.innerWidth - popW - pad));
    const preferBelow = tr.bottom + 4 + popH <= window.innerHeight - pad;
    const top = preferBelow ? tr.bottom + 4 : Math.max(pad, tr.top - popH - 4);
    setPos({ left, top, minWidth: popW });
  }, [open, wide]);

  useLayoutEffect(() => {
    if (!open || !listRef.current) return;
    const itemH = 36;
    listRef.current.scrollTop = Math.max(0, activeIndex * itemH);
  }, [activeIndex, open]);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const popoverElement = popoverRef.current;
    if (disabled || !trigger) return;
    let index = activeIndex;
    const handleWheel = (event: WheelEvent) => {
      const mode = event.deltaMode;
      const amount = Math.abs(event.deltaY);
      if (event.ctrlKey || amount === 0 || Math.abs(event.deltaX) > amount) return;
      event.preventDefault();
      event.stopPropagation();

      const direction = Math.sign(event.deltaY);
      const previous = wheelTravel.current;
      const sameGesture = previous && previous.direction === direction &&
        previous.target === event.currentTarget && event.timeStamp - previous.time < WHEEL_PAUSE_MS;
      let pixels = sameGesture ? previous.pixels : 0;
      const fineMovement = mode === WheelEvent.DOM_DELTA_PIXEL && amount < WHEEL_STEP_PIXELS;
      pixels = fineMovement ? pixels + amount : WHEEL_STEP_PIXELS;
      const stepped = pixels >= WHEEL_STEP_PIXELS;
      wheelTravel.current = {
        pixels: stepped ? pixels - WHEEL_STEP_PIXELS : pixels,
        direction,
        time: event.timeStamp,
        target: event.currentTarget,
      };
      if (!stepped) return;

      const nextIndex = Math.max(0, Math.min(options.length - 1, index + direction));
      if (nextIndex === index) return;
      index = nextIndex;
      onChange(options[index].value);
    };

    // A native, non-passive listener prevents the browser from also scrolling the list or page.
    trigger.addEventListener("wheel", handleWheel, { passive: false });
    popoverElement?.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      trigger.removeEventListener("wheel", handleWheel);
      popoverElement?.removeEventListener("wheel", handleWheel);
    };
  }, [activeIndex, disabled, onChange, open, options]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        wrapRef.current?.contains(t) ||
        popoverRef.current?.contains(t)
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
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        stepBy(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        stepBy(-1);
      } else if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        if (options[0]) onChange(options[0].value);
      } else if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        const last = options[options.length - 1];
        if (last) onChange(last.value);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onChange, open, options, stepBy]);

  return (
    <div
      ref={wrapRef}
      className={`wb-wheel-select ${className}`}
      data-wide={wide ? "true" : "false"}
    >
      {/* Invisible stack of every label: the widest one sets the trigger width (browser-measured). */}
      <span ref={sizerRef} className="wb-wheel-sizer" aria-hidden="true">
        {options.map((opt) => (
          <span
            key={opt.value}
            className={opt.value === activeOption?.value ? "active" : undefined}
          >
            {opt.icon}
            {opt.label}
          </span>
        ))}
      </span>
      <select
        id={id}
        aria-hidden="true"
        value={value}
        disabled={disabled}
        tabIndex={-1}
        className="wb-wheel-native-proxy"
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>

      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        title={title}
        aria-label={ariaLabel ? `${ariaLabel} · ${activeOption?.label ?? value}` : title}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`wb-wheel-trigger ${open ? "open" : ""}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="wb-wheel-trigger-label">{activeOption?.icon}{activeOption?.label ?? value}</span>
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open &&
        (portalContainer
          ? createPortal(popover, portalContainer)
          : popover)}
    </div>
  );
};
