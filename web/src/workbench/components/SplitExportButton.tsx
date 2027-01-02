import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Download } from "lucide-react";
import type { GrooveFeel } from "../api/client";
import { tPair, type Lang } from "../i18n";
import { usePortalContainer } from "../ui";
import { DEFAULT_EXPORT_FORMAT, EXPORT_FORMATS, formatExportLabel } from "./exportFormats";

export interface ExportOptions {
  expandShuffle?: boolean;
}

export interface SplitExportButtonProps {
  lang: Lang;
  disabled?: boolean;
  /** Format exported by the main (left) part. Defaults to the lossless DMO. */
  defaultFormat?: string;
  grooveFeel?: GrooveFeel;
  onExport: (format: string, opts?: ExportOptions) => void;
}

/**
 * Export split button. The main part exports one click away (DMO by default); the trailing chevron
 * opens a menu listing every supported format.
 */
export const SplitExportButton: React.FC<SplitExportButtonProps> = ({
  lang,
  disabled = false,
  defaultFormat = DEFAULT_EXPORT_FORMAT,
  grooveFeel = "straight",
  onExport,
}) => {
  const [open, setOpen] = useState(false);
  const [expandShuffle, setExpandShuffle] = useState(false);
  const [popupPos, setPopupPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const checkedRef = useRef<HTMLButtonElement>(null);
  const portalContainer = usePortalContainer();

  useEffect(() => {
    if (grooveFeel !== "shuffle-8" && expandShuffle) {
      setExpandShuffle(false);
    }
  }, [grooveFeel, expandShuffle]);

  useLayoutEffect(() => {
    if (!open || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const measuredWidth = popupRef.current?.getBoundingClientRect().width || 240;
    const width = Math.max(180, Math.min(measuredWidth, (window.innerWidth || 1280) - 16));
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const left = Math.max(8, Math.min(rect.right - width, vw - width - 8));
    const spaceBelow = vh - rect.bottom - 12;
    const measuredHeight = popupRef.current?.getBoundingClientRect().height || 300;
    const top = spaceBelow >= Math.min(measuredHeight, 240)
      ? rect.bottom + 6
      : Math.max(8, rect.top - Math.min(measuredHeight, vh - 24) - 6);
    setPopupPos({ top, left, maxHeight: Math.max(120, vh - top - 12) });
  }, [open, grooveFeel]);

  // Close on outside press and on Escape; return focus to the chevron.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || popupRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        toggleRef.current?.focus();
      } else if (e.key === "Tab") {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  // Focus the current format when the menu opens, so it is immediately keyboard-operable.
  useLayoutEffect(() => {
    if (open) checkedRef.current?.focus();
  }, [open]);

  const popupNode = open ? (
    <div
      ref={popupRef}
      className="wb-split-btn-popup"
      role="menu"
      aria-label={tPair(lang, "选择导出格式", "Export format")}
      style={
        popupPos
          ? { position: "fixed", top: popupPos.top, left: popupPos.left, right: "auto", maxHeight: popupPos.maxHeight, overflowY: "auto" }
          : { position: "fixed", top: 0, left: 0, right: "auto", visibility: "hidden" }
      }
      onKeyDown={(e) => {
        const items = [
          ...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]'),
        ];
        const idx = items.indexOf(document.activeElement as HTMLButtonElement);
        let next = idx;
        if (e.key === "ArrowDown") next = (idx + 1) % items.length;
        else if (e.key === "ArrowUp") next = (idx - 1 + items.length) % items.length;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = items.length - 1;
        else return;
        e.preventDefault();
        items[next]?.focus();
      }}
    >
      {EXPORT_FORMATS.map((f) => (
        <button
          key={f.value}
          ref={f.value === defaultFormat ? checkedRef : undefined}
          type="button"
          role="menuitem"
          data-format={f.value}
          className="wb-split-btn-item"
          onClick={() => {
            setOpen(false);
            if (expandShuffle) onExport(f.value, { expandShuffle: true });
            else onExport(f.value);
          }}
        >
          {formatExportLabel(f, lang)}
        </button>
      ))}
      {grooveFeel === "shuffle-8" && (
        <>
          <div className="wb-context-divider" role="separator" />
          <button
            id="exportExpandShuffle"
            type="button"
            role="menuitemcheckbox"
            aria-checked={expandShuffle}
            className="wb-split-btn-item"
            onClick={() => setExpandShuffle((v) => !v)}
          >
            <span className="wb-split-btn-check" aria-hidden="true">
              {expandShuffle ? <Check size={12} strokeWidth={2.4} /> : null}
            </span>
            {tPair(lang, "展开 Shuffle 为连音（兼容导出）", "Expand shuffle to tuplets (compat)")}
          </button>
        </>
      )}
    </div>
  ) : null;

  return (
    <div
      ref={wrapRef}
      className={`wb-split-btn wb-split-btn-filled ${open ? "open" : ""}`}
      role="group"
      aria-label={tPair(lang, "导出", "Export")}
    >
      <button
        id="convertScore"
        type="button"
        data-variant="primary"
        className="ui-btn ui-btn-sm primary wb-split-btn-main"
        disabled={disabled}
        title={tPair(lang, "导出 DMO（点右侧箭头选择其它格式）", "Export DMO (use the arrow to pick another format)")}
        onClick={() => onExport(defaultFormat)}
      >
        <Download size={12} aria-hidden="true" />
        <span>{tPair(lang, "导出", "Export")}</span>
      </button>
      <button
        ref={toggleRef}
        id="convertScoreMenuBtn"
        type="button"
        data-variant="primary"
        className="ui-btn ui-btn-sm primary wb-split-btn-menu"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={tPair(lang, "选择导出格式", "Export format")}
        title={tPair(lang, "选择导出格式", "Export format")}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronDown size={12} aria-hidden="true" />
      </button>

      {popupNode && (portalContainer ? createPortal(popupNode, portalContainer) : popupNode)}
    </div>
  );
};
