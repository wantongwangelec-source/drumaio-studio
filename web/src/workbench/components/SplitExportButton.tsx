import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Download } from "lucide-react";
import type { GrooveFeel } from "../api/client";
import { tPair, type Lang } from "../i18n";
import { DEFAULT_EXPORT_FORMAT, EXPORT_FORMATS } from "./exportFormats";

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
 * opens a menu listing every supported format. It replaces the old "format picker + Export" pair, so
 * the format selector no longer takes up permanent toolbar space.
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
  const wrapRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const checkedRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (grooveFeel !== "shuffle-8" && expandShuffle) {
      setExpandShuffle(false);
    }
  }, [grooveFeel, expandShuffle]);

  // Close on outside press and on Escape; return focus to the chevron.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      toggleRef.current?.focus();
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

      {open && (
        <div
          className="wb-split-btn-popup"
          role="menu"
          aria-label="Export format"
          onKeyDown={(e) => {
            const items = [
              ...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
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
              role="menuitemradio"
              aria-checked={f.value === defaultFormat}
              data-format={f.value}
              className="wb-split-btn-item"
              onClick={() => {
                setOpen(false);
                if (expandShuffle) onExport(f.value, { expandShuffle: true });
                else onExport(f.value);
              }}
            >
              <span className="wb-split-btn-check" aria-hidden="true">
                {f.value === defaultFormat ? "✓" : ""}
              </span>
              {f.label}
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
                  {expandShuffle ? "✓" : ""}
                </span>
                {tPair(lang, "展开 Shuffle 为连音（兼容导出）", "Expand shuffle to tuplets (compat)")}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
