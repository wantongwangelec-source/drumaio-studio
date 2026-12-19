import React, { useEffect, useState } from "react";
import { Check, MoreHorizontal, PanelLeftClose, Search, X } from "lucide-react";
import type { LibrarySongItem } from "../api/client";
import { tPair, tr, type Lang } from "../i18n";
import { Badge, Button, Input, UiTooltip } from "../ui";

export interface LibrarySidebarProps {
  lang: Lang;
  songs: LibrarySongItem[];
  currentName: string | null;
  width?: number;
  step?: number;
  route?: "auto" | "omr" | "adt";
  onToggleCollapse: () => void;
  onSelectSong: (name: string) => void;
  onProcessSong?: (name: string, step: number, route: "auto" | "omr" | "adt") => Promise<void>;
  onRenameSong: (oldName: string, newName: string) => Promise<void>;
  onDeleteSong?: (name: string) => Promise<void>;
  onRestoreOriginal?: (name: string) => Promise<void>;
  renameTarget?: string | null;
  onRenameHandled?: () => void;
  onSongContextMenu?: (item: LibrarySongItem, e: React.MouseEvent) => void;
}

export const LibrarySidebar: React.FC<LibrarySidebarProps> = React.memo(function LibrarySidebar({
  lang,
  songs,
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
  const [renamingOf, setRenamingOf] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const filteredSongs = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return songs;
    return songs.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.source && item.source.toLowerCase().includes(q)),
    );
  }, [filter, songs]);

  useEffect(() => {
    if (!renameTarget) return;
    setRenamingOf(renameTarget);
    setRenameDraft(renameTarget);
    onRenameHandled?.();
  }, [onRenameHandled, renameTarget]);

  const commitRename = async (oldName: string) => {
    const next = renameDraft.trim();
    setRenamingOf(null);
    if (!next || next === oldName) return;
    await onRenameSong(oldName, next);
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
        </div>
      )}

      <div className="wb-song-list" id="songList">
        {songs.length === 0 ? (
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
            const job = item.job;
            const jobRunning = Boolean(job && job.pct < 100 && !job.error);
            const isRenaming = renamingOf === item.name;
            return (
              <div
                key={item.name}
                className={`wb-song-item ${active ? "active" : ""}`}
                onClick={() => {
                  if (!isRenaming) onSelectSong(item.name);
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
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void commitRename(item.name);
                          if (e.key === "Escape") setRenamingOf(null);
                        }}
                      />
                      <Button
                        size="xs"
                        variant="primary"
                        className="wb-song-rename-btn"
                        aria-label={tPair(lang, "确认重命名", "Confirm rename")}
                        onClick={() => void commitRename(item.name)}
                      >
                        <Check size={12} aria-hidden="true" />
                      </Button>
                      <Button
                        size="xs"
                        className="wb-song-rename-btn"
                        aria-label={tPair(lang, "取消重命名", "Cancel rename")}
                        onClick={() => setRenamingOf(null)}
                      >
                        <X size={12} aria-hidden="true" />
                      </Button>
                    </div>
                  ) : (
                    <>
                      <span className="wb-song-name" title={item.name}>
                        {item.name}
                      </span>
                      {onSongContextMenu && (
                        <span className="wb-song-top-right">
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
                        </span>
                      )}
                    </>
                  )}
                </div>
                <div className="wb-song-meta">
                  {item.bars ? (
                    <Badge>{tPair(lang, `${item.bars} 小节`, `${item.bars} bars`)}</Badge>
                  ) : null}
                  {item.annotated && (
                    <Badge variant="ok">{tPair(lang, "已标注", "Annotated")}</Badge>
                  )}
                  {item.reviewStatus === "candidate" && (
                    <Badge variant="warn">{tPair(lang, "AI候选", "AI Candidate")}</Badge>
                  )}
                </div>
                {job?.error && <div className="wb-error">{job.error}</div>}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
});
