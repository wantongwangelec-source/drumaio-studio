import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { LibrarySongItem } from "../api/client";
import { tPair, tr, type Lang } from "../i18n";
import { Input, Kbd, ModalDialog } from "../ui";

export interface CommandPaletteAction {
  id: string;
  group: string;
  label: string;
  /** Second line naming what the command will change (e.g. "Snare · Bar 2"), when it has a target. */
  detail?: string;
  keywords?: string;
  shortcut?: string;
  /** Shown but not runnable: the command's target (a selection, a bar, the clipboard) is missing. */
  disabled?: boolean;
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  lang: Lang;
  songs: LibrarySongItem[];
  totalBars: number;
  currentSongName: string | null;
  onClose: () => void;
  onSelectSong: (name: string) => void;
  onJumpToBar: (barIdx: number) => void;
  actions: CommandPaletteAction[];
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  lang,
  songs,
  totalBars,
  currentSongName,
  onClose,
  onSelectSong,
  onJumpToBar,
  actions,
}) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIdx(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: CommandPaletteAction[] = [];

    const barMatch = q.match(/^#?(\d+)$/);
    if (barMatch && totalBars > 0) {
      const barNum = Math.max(1, Math.min(totalBars, Number(barMatch[1])));
      list.push({
        id: `jump-bar-${barNum}`,
        group: tPair(lang, "导航", "Jump"),
        label: tPair(lang, `跳转到第 #${barNum} 小节`, `Jump to Bar #${barNum}`),
        shortcut: "Enter",
        run: () => onJumpToBar(barNum - 1),
      });
    }

    // `actions` arrive in the caller's priority order: rhythm/drum editing first, then the rest.
    // Songs follow. Theme switching is deliberately not here — it is a setting, reached through
    // the "Settings" command — rather than an edit the palette exists for.
    for (const a of actions) {
      list.push(a);
    }

    for (const s of songs) {
      list.push({
        id: `song:${s.name}`,
        group: tr(lang, "library"),
        label: s.name + (s.name === currentSongName ? ` · ${tPair(lang, "当前", "Active")}` : ""),
        keywords: `${s.author || ""} ${s.source || ""} ${s.bars || ""}`,
        run: () => onSelectSong(s.name),
      });
    }

    if (!q) return list;
    return list.filter((item) =>
      `${item.group} ${item.label} ${item.detail || ""} ${item.keywords || ""}`.toLowerCase().includes(q),
    );
  }, [actions, currentSongName, lang, onJumpToBar, onSelectSong, query, songs, totalBars]);

  // Keyboard execution must skip disabled rows; otherwise Enter on one of them does nothing, which
  // reads as a broken palette. The highlight also starts on the first runnable row.
  const firstRunnable = Math.max(0, entries.findIndex((e) => !e.disabled));

  useEffect(() => {
    setActiveIdx(firstRunnable);
  }, [query, firstRunnable]);

  useEffect(() => {
    if (open) itemRefs.current[activeIdx]?.scrollIntoView?.({ block: "nearest" });
  }, [activeIdx, open]);

  if (!open) return null;

  const execute = (item?: CommandPaletteAction) => {
    if (!item || item.disabled) return;
    onClose();
    item.run();
  };
  const step = (dir: 1 | -1) => {
    if (!entries.length) return;
    // Wrap around once at most while looking for a runnable row.
    for (let i = 1; i <= entries.length; i++) {
      const next = (activeIdx + dir * i + entries.length * 2) % entries.length;
      if (!entries[next].disabled) {
        setActiveIdx(next);
        return;
      }
    }
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      id="commandPalette"
      className="wb-cmd-palette"
      hideHeader
      ariaLabel={tr(lang, "commandPalette")}
      bodyStyle={{ padding: 0, gap: 0 }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          step(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          step(-1);
        } else if (e.key === "Enter") {
          e.preventDefault();
          execute(entries[activeIdx]);
        }
      }}
    >
      <div className="wb-cmd-search">
        <span className="wb-cmd-prefix" aria-hidden="true">
          <Search size={15} />
        </span>
        <Input
          ref={inputRef}
          id="commandPaletteInput"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls="commandPaletteList"
          aria-autocomplete="list"
          aria-activedescendant={entries[activeIdx] ? `cmd-opt-${activeIdx}` : undefined}
          aria-label={tr(lang, "commandPalette")}
          autoFocus
          value={query}
          placeholder={tr(lang, "commandPalettePlaceholder")}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Kbd>Esc</Kbd>
      </div>

      <div id="commandPaletteList" role="listbox" aria-label={tr(lang, "commandPalette")} className="wb-cmd-list">
        {entries.length === 0 ? (
          <p className="wb-note" style={{ padding: 14 }}>
            {tPair(lang, "没有匹配的命令或曲目", "No matching commands or songs")}
          </p>
        ) : (
          entries.map((item, idx) => (
            <button
              key={item.id}
              id={`cmd-opt-${idx}`}
              type="button"
              role="option"
              aria-selected={idx === activeIdx}
              className={`wb-cmd-item ${idx === activeIdx ? "active" : ""} ${item.disabled ? "disabled" : ""}`}
              disabled={item.disabled}
              aria-disabled={item.disabled || undefined}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              onMouseEnter={() => {
                if (!item.disabled) setActiveIdx(idx);
              }}
              onClick={() => execute(item)}
            >
              <span className="wb-cmd-group">{item.group}</span>
              <span className="wb-cmd-text">
                <span className="wb-cmd-label">{item.label}</span>
                {item.detail && <span className="wb-cmd-detail">{item.detail}</span>}
              </span>
              {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
            </button>
          ))
        )}
      </div>
    </ModalDialog>
  );
};
