import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bot, Compass, HelpCircle, Keyboard, PanelLeftOpen, Settings } from "lucide-react";
import type { UpdateState } from "../api/desktopBridge";
import { tPair, tr, type Lang } from "../i18n";
import { Button, Kbd, Separator, UiTooltip, usePortalContainer } from "../ui";

export interface TopBarProps {
  lang: Lang;
  sidebarOpen: boolean;
  agentOpen?: boolean;
  updateState: UpdateState;
  hiddenControls?: string[];
  extraSlot?: React.ReactNode;
  onToggleSidebar: () => void;
  onToggleAgent?: () => void;
  onOpenSettings: () => void;
  /** Brand title doubles as the "back to home" control. */
  onGoHome?: () => void;
  onOpenShortcuts?: () => void;
  onStartTour?: () => void;
}

export const TopBar: React.FC<TopBarProps> = React.memo(function TopBar({
  lang,
  sidebarOpen,
  agentOpen = false,
  updateState,
  hiddenControls = [],
  extraSlot,
  onToggleSidebar,
  onToggleAgent,
  onOpenSettings,
  onGoHome,
  onOpenShortcuts,
  onStartTour,
}) {
  const [helpOpen, setHelpOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 44, right: 16 });
  const helpBtnRef = useRef<HTMLButtonElement>(null);
  const helpMenuRef = useRef<HTMLDivElement>(null);
  const portalContainer = usePortalContainer();

  const hasUpdateDot =
    updateState.status === "available" ||
    updateState.status === "ready" ||
    updateState.status === "downloading";

  const isHidden = (id: string) =>
    hiddenControls.includes(id) || hiddenControls.includes(`#${id}`);

  const brandTitle = tr(lang, "brandTitle");
  const hasHelpMenu = Boolean(onStartTour);

  useLayoutEffect(() => {
    if (!helpOpen || !helpBtnRef.current) return;
    const rect = helpBtnRef.current.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    setMenuPos({
      top: Math.round(rect.bottom + 6),
      right: Math.max(8, Math.round(vw - rect.right)),
    });
  }, [helpOpen]);

  useEffect(() => {
    if (!helpOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (helpBtnRef.current?.contains(target) || helpMenuRef.current?.contains(target)) return;
      setHelpOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setHelpOpen(false);
      }
    };
    const onBlur = () => setHelpOpen(false);
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [helpOpen]);

  const helpMenu =
    helpOpen && hasHelpMenu ? (
      <div
        ref={helpMenuRef}
        id="helpMenu"
        role="menu"
        aria-label={tr(lang, "help")}
        className="wb-context-menu wb-help-menu"
        style={{ top: menuPos.top, right: menuPos.right, left: "auto" }}
      >
        <button
          id="helpGuidedTour"
          type="button"
          role="menuitem"
          className="wb-context-item"
          onClick={() => {
            setHelpOpen(false);
            onStartTour?.();
          }}
        >
          <span className="wb-context-label">
            <Compass size={13} aria-hidden="true" />
            <span>{tr(lang, "guidedTour")}</span>
          </span>
        </button>
        {onOpenShortcuts && (
          <button
            id="helpShortcuts"
            type="button"
            role="menuitem"
            className="wb-context-item"
            onClick={() => {
              setHelpOpen(false);
              onOpenShortcuts();
            }}
          >
            <span className="wb-context-label">
              <Keyboard size={13} aria-hidden="true" />
              <span>{tr(lang, "shortcutsTitle")}</span>
            </span>
            <Kbd>?</Kbd>
          </button>
        )}
      </div>
    ) : null;

  return (
    <header className="wb-topbar">
      <div className="wb-topbar-left">
        {!sidebarOpen && (
          <UiTooltip content={tr(lang, "toggleLibrary")}>
            <Button
              id="libraryToggle"
              variant="ghost"
              size="icon"
              title={tr(lang, "toggleLibrary")}
              aria-label={tr(lang, "toggleLibrary")}
              aria-expanded={false}
              onClick={onToggleSidebar}
            >
              <PanelLeftOpen size={16} strokeWidth={2} aria-hidden="true" />
            </Button>
          </UiTooltip>
        )}
        {onGoHome ? (
          <button
            id="brandHome"
            type="button"
            className="wb-brand-title"
            title={tPair(lang, "返回首页", "Back to home")}
            onClick={onGoHome}
          >
            {brandTitle}
          </button>
        ) : (
          <div className="wb-brand-title">{brandTitle}</div>
        )}
      </div>

      <div className="wb-topbar-actions">
        {extraSlot}

        <div className="wb-topbar-group">
          {/* #agentToggle is protected */}
          <Button
            id="agentToggle"
            size="md"
            variant={agentOpen ? "toggle" : "ghost"}
            active={agentOpen}
            aria-expanded={agentOpen}
            title={tr(lang, "agentDock")}
            onClick={onToggleAgent}
          >
            <Bot size={14} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "agentDock")}</span>
          </Button>
        </div>

        <Separator orientation="vertical" />

        <div className="wb-topbar-group">
          {(onOpenShortcuts || onStartTour) && (
            <Button
              ref={helpBtnRef}
              id="shortcutsBtn"
              variant={helpOpen ? "toggle" : "ghost"}
              active={helpOpen}
              size="md"
              title={
                hasHelpMenu
                  ? tPair(lang, "帮助：新手引导与快捷键", "Help: Guided Tour & Shortcuts")
                  : `${tr(lang, "shortcutsTitle")} (?)`
              }
              aria-label={hasHelpMenu ? tr(lang, "help") : tr(lang, "shortcutsTitle")}
              aria-haspopup={hasHelpMenu ? "menu" : undefined}
              aria-expanded={hasHelpMenu ? helpOpen : undefined}
              onClick={() => {
                if (hasHelpMenu) {
                  setHelpOpen((v) => !v);
                } else {
                  onOpenShortcuts?.();
                }
              }}
            >
              <HelpCircle size={14} aria-hidden="true" />
              <span className="wb-btn-label">{tr(lang, "help")}</span>
            </Button>
          )}
          <Button
            id="desktopSettings"
            size="md"
            variant={updateState.status === "ready" ? "accent" : "ghost"}
            title={
              updateState.status === "ready"
                ? tPair(lang, "更新已就绪，点击查看并重启更新", "Update ready — click to review and restart")
                : tr(lang, "settings")
            }
            onClick={onOpenSettings}
          >
            {hasUpdateDot && <span className="wb-update-dot" />}
            <Settings size={14} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "settings")}</span>
          </Button>
        </div>
      </div>
      {helpMenu ? (portalContainer ? createPortal(helpMenu, portalContainer) : helpMenu) : null}
    </header>
  );
});
