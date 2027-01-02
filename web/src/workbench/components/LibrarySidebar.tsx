import React, { useEffect, useState } from "react";
import { Check, Loader2, MoreHorizontal, PanelLeftClose, Search, X } from "lucide-react";
import type { LibrarySongItem } from "../api/client";
import { languageTag, tPair, tr, type Lang } from "../i18n";
import { Badge, Button, Input, UiTooltip } from "../ui";
import { WheelSelect } from "./WheelSelect";

export type LibrarySortMode = "updated-desc" | "name-asc" | "name-desc" | "author-asc";

const LIBRARY_SORT_STORAGE_KEY = "drumaio.librarySort";

function readInitialSort(): LibrarySortMode {
  if (typeof localStorage === "undefined") return "updated-desc";
  const saved = localStorage.getItem(LIBRARY_SORT_STORAGE_KEY);
  if (saved === "updated-desc" || saved === "name-asc" || saved === "name-desc" || saved === "author-asc") {
    return saved;
  }
  return "updated-desc";
}

export interface LibrarySidebarProps {
  lang: Lang;
  songs: LibrarySongItem[];
  loading?: boolean;
  loadError?: string | null;
  onRetryLoad?: () => void;
  currentName: string | null;
  width?: number;
  step?: number;
  route?: "auto" | "omr" | "adt";
  onToggleCollapse: () => void;
  onSelectSong: (name: string) => void;
  onProcessSong?: (name: string, step: number, route: "auto" | "omr" | "adt") => Promise<void>;
  onRenameSong: (oldName: string, newName: string, author?: string) => Promise<void>;
  onDeleteSong?: (name: string) => Promise<void>;
  onRestoreOriginal?: (name: string) => Promise<void>;
  renameTarget?: string | null;
  onRenameHandled?: () => void;
  onSongContextMenu?: (item: LibrarySongItem, e: React.MouseEvent) => void;
}

export const LibrarySidebar: React.FC<LibrarySidebarProps> = React.memo(function LibrarySidebar({
  lang,
  songs,
  loading = false,
  loadError = null,
  onRetryLoad,
  currentName,
  width,
  onToggleCollapse,
  onSelectSong,
  onRenameSong,
  renameTarget,
  onRenameHandled,
  onSongContextMenu,
}) {
  const [filter, setFilter] = useState("");
  const [sortMode, setSortMode] = useState<LibrarySortMode>(readInitialSort);
  const [renamingOf, setRenamingOf] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameAuthorDraft, setRenameAuthorDraft] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState("");

  const changeSort = (next: LibrarySortMode) => {
    setSortMode(next);
    try {
      localStorage.setItem(LIBRARY_SORT_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const filteredSongs = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    const matched = !q
      ? songs
      : songs.filter(
          (item) =>
            item.name.toLowerCase().includes(q) ||
            (item.author && item.author.toLowerCase().includes(q)) ||
            (item.source && item.source.toLowerCase().includes(q)),
        );
    const list = [...matched];
    const cmpName = (a: LibrarySongItem, b: LibrarySongItem) =>
      a.name.localeCompare(b.name, languageTag(lang), { numeric: true, sensitivity: "base" });
    switch (sortMode) {
      case "name-asc":
        list.sort(cmpName);
        break;
      case "name-desc":
        list.sort((a, b) => cmpName(b, a));
        break;
      case "author-asc":
        list.sort((a, b) => {
          const aa = (a.author || "").trim();
          const ab = (b.author || "").trim();
          if (aa && !ab) return -1;
          if (!aa && ab) return 1;
          if (aa && ab) {
            const c = aa.localeCompare(ab, languageTag(lang), { numeric: true, sensitivity: "base" });
            if (c !== 0) return c;
          }
          return cmpName(a, b);
        });
        break;
      case "updated-desc":
      default:
        list.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
        break;
    }
    return list;
  }, [filter, lang, songs, sortMode]);

  useEffect(() => {
    if (!renameTarget) return;
    const found = songs.find((s) => s.name === renameTarget);
    setRenamingOf(renameTarget);
    setRenameDraft(renameTarget);
    setRenameAuthorDraft(found?.author || "");
    onRenameHandled?.();
  }, [onRenameHandled, renameTarget, songs]);

  const commitRename = async (item: LibrarySongItem) => {
    if (renameBusy) return;
    const nextName = renameDraft.trim() || item.name;
    const nextAuthor = renameAuthorDraft.trim();
    const prevAuthor = (item.author || "").trim();
    if (nextName === item.name && nextAuthor === prevAuthor) {
      setRenamingOf(null);
      setRenameError("");
      return;
    }
    setRenameBusy(true);
    setRenameError("");
    try {
      await onRenameSong(item.name, nextName, nextAuthor);
      setRenamingOf(null);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : String(err));
    } finally {
      setRenameBusy(false);
    }
  };

  return (
    <aside
      className="wb-sidebar"
      style={width ? { width, minWidth: width, maxWidth: width } : undefined}
    >
      <div className="wb-sidebar-head">
        <span className="wb-sidebar-title">
          {tr(lang, "library")}
          <Badge>{songs.length}</Badge>
        </span>
        <div className="wb-sidebar-head-actions">
          <UiTooltip content={tr(lang, "toggleLibrary")}>
            <Button
              id="libraryToggle"
              size="icon"
              variant="ghost"
              title={tr(lang, "toggleLibrary")}
              aria-label={tr(lang, "toggleLibrary")}
              aria-expanded
              onClick={onToggleCollapse}
            >
              <PanelLeftClose size={15} strokeWidth={2} aria-hidden="true" />
            </Button>
          </UiTooltip>
        </div>
      </div>

      {songs.length > 0 && (
        <div className="wb-library-search">
          <div className="wb-input-with-icon">
            <span className="wb-input-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <Input
              id="libraryFilter"
              type="text"
              uiSize="sm"
              value={filter}
              placeholder={tr(lang, "searchLibrary")}
              aria-label={tr(lang, "searchLibrary")}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && filter) {
                  e.stopPropagation();
                  setFilter("");
                }
              }}
            />
            {filter && (
              <button
                type="button"
                className="wb-library-search-clear"
                aria-label={tPair(lang, "清除筛选", "Clear filter")}
                onClick={() => setFilter("")}
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>
          <WheelSelect
            id="librarySort"
            className="wb-library-sort"
            wide={false}
            value={sortMode}
            ariaLabel={tPair(lang, "曲库排序方式", "Sort library")}
            options={[
              { value: "updated-desc", label: tPair(lang, "最近", "Recent") },
              { value: "name-asc", label: tPair(lang, "名称↑", "Name ↑") },
              { value: "name-desc", label: tPair(lang, "名称↓", "Name ↓") },
              { value: "author-asc", label: tPair(lang, "作者", "Author") },
            ]}
            onChange={(v) => changeSort(v as LibrarySortMode)}
          />
        </div>
      )}

      <div className="wb-song-list" id="songList">
        {loading && songs.length === 0 ? (
          <div className="wb-library-loading" role="status" aria-label={tPair(lang, "正在加载曲库", "Loading library")}>
            <Loader2 size={20} className="wb-spin" aria-hidden="true" />
          </div>
        ) : loadError && songs.length === 0 ? (
          <div className="wb-library-error" role="alert" style={{ padding: 12 }}>
            <p className="wb-error">{loadError}</p>
            {onRetryLoad && (
              <Button size="xs" onClick={onRetryLoad}>
                {tPair(lang, "重试", "Retry")}
              </Button>
            )}
          </div>
        ) : songs.length === 0 ? (
          <p className="wb-note" style={{ padding: 12 }}>
            {tr(lang, "emptyLibrary")}
          </p>
        ) : filteredSongs.length === 0 ? (
          <p className="wb-note" style={{ padding: 12 }}>
            {tPair(lang, "没有匹配的曲目", "No matching scores")}
          </p>
        ) : (
          filteredSongs.map((item) => {
            const active = item.name === currentName;
            const isRenaming = renamingOf === item.name;
            const isJobRunning = Boolean(item.job && item.job.pct < 100 && !item.job.error);
            const jobPct = isJobRunning ? Math.max(0, Math.min(100, Math.round(item.job!.pct))) : 0;
            return (
              <div
                key={item.name}
                role="button"
                tabIndex={isRenaming ? -1 : 0}
                aria-current={active ? "true" : undefined}
                className={`wb-song-item ${active ? "active" : ""} ${isJobRunning ? "is-processing" : ""}`.trim()}
                onClick={() => {
                  if (!isRenaming) onSelectSong(item.name);
                }}
                onKeyDown={(e) => {
                  if (isRenaming || e.target !== e.currentTarget) return;
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectSong(item.name);
                  } else if (e.key === "F2") {
                    e.preventDefault();
                    setRenamingOf(item.name);
                    setRenameDraft(item.name);
                    setRenameAuthorDraft(item.author || "");
                    setRenameError("");
                  }
                }}
                onContextMenu={
                  onSongContextMenu
                    ? (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSongContextMenu(item, e);
                      }
                    : undefined
                }
              >
                <div className="wb-song-top">
                  {isRenaming ? (
                    <div
                      className="wb-song-rename-row"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Input
                        className="wb-song-rename-input"
                        type="text"
                        uiSize="sm"
                        autoFocus
                        aria-label={tPair(lang, "歌曲名称", "Song title")}
                        value={renameDraft}
                        disabled={renameBusy}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                          if (e.key === "Enter") void commitRename(item);
                          if (e.key === "Escape") {
                            setRenamingOf(null);
                            setRenameError("");
                          }
                        }}
                      />
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={renameBusy}
                        className="wb-song-rename-btn"
                        aria-label={tPair(lang, "确认重命名", "Confirm rename")}
                        onClick={() => void commitRename(item)}
                      >
                        <Check size={12} aria-hidden="true" />
                      </Button>
                      <Button
                        size="xs"
                        disabled={renameBusy}
                        className="wb-song-rename-btn"
                        aria-label={tPair(lang, "取消重命名", "Cancel rename")}
                        onClick={() => {
                          setRenamingOf(null);
                          setRenameError("");
                        }}
                      >
                        <X size={12} aria-hidden="true" />
                      </Button>
                      {renameError && <p className="wb-error" role="alert">{renameError}</p>}
                    </div>
                  ) : (
                    <>
                      <span className="wb-song-name" title={item.name}>
                        {item.name}
                      </span>
                      {(isJobRunning || onSongContextMenu) && (
                        <span className="wb-song-top-right">
                          {isJobRunning && (
                            <span
                              className="wb-song-progress"
                              title={`${item.job!.stage} (${jobPct}%)`}
                              aria-label={tPair(lang, `${item.name} 进度 ${jobPct}%`, `${item.name} progress ${jobPct}%`)}
                            >
                              <Loader2 size={11} className="wb-spin" aria-hidden="true" />
                              <span>{jobPct}%</span>
                            </span>
                          )}
                          {onSongContextMenu && (
                            <Button
                              size="xs"
                              variant="ghost"
                              className="wb-song-menu-btn"
                              title={tPair(lang, "操作菜单", "More actions")}
                              aria-label={tPair(lang, `操作菜单 ${item.name}`, `Actions for ${item.name}`)}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSongContextMenu(item, e);
                              }}
                            >
                              <MoreHorizontal size={13} aria-hidden="true" />
                            </Button>
                          )}
                        </span>
                      )}
                    </>
                  )}
                </div>
                {isRenaming ? (
                  <div
                    className="wb-song-rename-author-row"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Input
                      className="wb-song-rename-author-input"
                      type="text"
                      uiSize="sm"
                      aria-label={tPair(lang, "作者", "Author")}
                      placeholder={tPair(lang, "作者（可选）", "Author (optional)")}
                      value={renameAuthorDraft}
                      onChange={(e) => setRenameAuthorDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void commitRename(item);
                        if (e.key === "Escape") setRenamingOf(null);
                      }}
                    />
                  </div>
                ) : (
                  <div
                    className={`wb-song-author ${isJobRunning ? "is-job-stage" : ""}`.trim()}
                    title={isJobRunning ? `${item.job!.stage} (${jobPct}%)` : (item.author || undefined)}
                  >
                    {isJobRunning ? item.job!.stage : (item.author || "")}
                  </div>
                )}
                {isJobRunning && (
                  <div className="wb-song-progress-track" aria-hidden="true">
                    <div className="wb-song-progress-fill" style={{ width: `${jobPct}%` }} />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
});
