import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, SlidersHorizontal } from "lucide-react";
import { tPair, type Lang } from "../i18n";
import { Button, usePortalContainer } from "../ui";

export const KIT_STEM_ORDER = ["kick", "snare", "toms", "hh", "ride", "crash"] as const;
export type KitStemId = (typeof KIT_STEM_ORDER)[number];

export const KIT_STEM_LABELS: Record<KitStemId, { zh: string; en: string }> = {
  kick: { zh: "底鼓 (Kick)", en: "Kick" },
  snare: { zh: "军鼓 (Snare)", en: "Snare" },
  toms: { zh: "通鼓 (Toms)", en: "Toms" },
  hh: { zh: "踩镲 (Hi-Hat)", en: "Hi-Hat" },
  ride: { zh: "叮叮镲 (Ride)", en: "Ride" },
  crash: { zh: "强音镲 (Crash)", en: "Crash" },
};

export interface KitStemMultiSelectProps {
  lang: Lang;
  availableStems: string[];
  selectedStems: string[];
  disabled?: boolean;
  onChange: (next: string[]) => void;
}

/**
 * Compact multi-select dropdown placed right after the "Separate Stems" button so users can
 * audition any combination of isolated drum kit stems (Kick, Snare, Toms, Hi-Hat, Ride, Crash).
 */
export const KitStemMultiSelect: React.FC<KitStemMultiSelectProps> = ({
  lang,
  availableStems,
  selectedStems,
  disabled = false,
  onChange,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const portalContainer = usePortalContainer();

  const orderedAvailable = KIT_STEM_ORDER.filter((id) => availableStems.includes(id));
  const activeCount = selectedStems.filter((id) => orderedAvailable.includes(id as KitStemId)).length;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !popoverRef.current) return;
    const tr = triggerRef.current.getBoundingClientRect();
    const { width: popW, height: popH } = popoverRef.current.getBoundingClientRect();
    const pad = 8;
    const left = Math.min(Math.max(pad, tr.left), Math.max(pad, window.innerWidth - popW - pad));
    const preferBelow = tr.bottom + 4 + popH <= window.innerHeight - pad;
    const top = preferBelow ? tr.bottom + 4 : Math.max(pad, tr.top - popH - 4);
    setPos({ left, top });
  }, [open, lang, orderedAvailable.length]);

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
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  if (orderedAvailable.length === 0) return null;

  const toggle = (id: KitStemId) => {
    const exists = selectedStems.includes(id);
    const next = exists
      ? selectedStems.filter((s) => s !== id)
      : [...selectedStems, id].sort((a, b) => KIT_STEM_ORDER.indexOf(a as KitStemId) - KIT_STEM_ORDER.indexOf(b as KitStemId));
    onChange(next);
  };

  return (
    <div ref={wrapRef} className="wb-kit-stems-select">
      <Button
        ref={triggerRef}
        id="kitStemFilterBtn"
        size="sm"
        variant="toggle"
        active={activeCount > 0}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        title={tPair(
          lang,
          "多选试听已分离的鼓件分轨（清空后恢复顶部伴奏模式）",
          "Multi-select isolated drum kit stems to audition (clear to restore main backing mode)",
        )}
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal size={12} aria-hidden="true" />
        <span className="wb-btn-label">
          {activeCount > 0
            ? tPair(lang, `分轨 (${activeCount})`, `Stems (${activeCount})`)
            : tPair(lang, "分轨多选", "Filter stems")}
        </span>
        <ChevronDown size={11} aria-hidden="true" />
      </Button>

      {open && (() => {
        const popover = (
          <div
            ref={popoverRef}
            className="wb-meter-popover wb-kit-stems-popover"
            role="menu"
            aria-label={tPair(lang, "鼓件分轨多选", "Select drum kit stems")}
            style={{
              position: "fixed",
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              zIndex: 2600,
              minWidth: "176px",
              padding: "4px",
              display: "flex",
              flexDirection: "column",
              alignItems: "stretch",
              gap: "2px",
            }}
          >
            {orderedAvailable.map((id) => {
              const checked = selectedStems.includes(id);
              const label = tPair(lang, KIT_STEM_LABELS[id].zh, KIT_STEM_LABELS[id].en);
              return (
                <button
                  key={id}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={checked}
                  data-stem-id={id}
                  className="wb-split-btn-item"
                  style={{ justifyContent: "space-between", textAlign: "left" }}
                  onClick={() => toggle(id)}
                >
                  <span>{label}</span>
                  <span style={{ width: 14, display: "inline-flex", justifyContent: "center", color: "var(--color-primary)" }} aria-hidden="true">
                    {checked ? <Check size={12} /> : null}
                  </span>
                </button>
              );
            })}
            <div className="wb-split-btn-divider" role="separator" />
            <div style={{ display: "flex", justifyContent: "space-between", gap: "4px", padding: "2px 4px" }}>
              <Button
                size="xs"
                variant="ghost"
                disabled={activeCount === orderedAvailable.length}
                onClick={() => onChange([...orderedAvailable])}
              >
                {tPair(lang, "全选", "All")}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={activeCount === 0}
                onClick={() => onChange([])}
              >
                {tPair(lang, "清空", "Clear")}
              </Button>
            </div>
          </div>
        );
        return portalContainer ? createPortal(popover, portalContainer) : popover;
      })()}
    </div>
  );
};
