import React from "react";
import { HelpCircle, PanelLeftOpen, Settings, Wand2 } from "lucide-react";
import type { UpdateState } from "../api/desktopBridge";
import { tPair, tr, type Lang } from "../i18n";
import { Button, Separator, UiTooltip } from "../ui";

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
  extraSlot,
  onToggleSidebar,
  onToggleAgent,
  onOpenSettings,
  onGoHome,
  onOpenShortcuts,
  onStartTour,
}) {
  const hasUpdateDot =
    updateState.status === "available" ||
    updateState.status === "ready" ||
    updateState.status === "downloading";

  const brandTitle = tr(lang, "brandTitle");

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
            aria-label={tPair(lang, "校对", "Proofread")}
            title={tPair(lang, "校对（Agent 与人工校对）", "Proofread (Agent & manual review)")}
            onClick={onToggleAgent}
          >
            <Wand2 size={14} aria-hidden="true" />
            <span className="wb-btn-label">{tPair(lang, "校对", "Proofread")}</span>
          </Button>
        </div>

        <Separator orientation="vertical" />

        <div className="wb-topbar-group">
          {(onOpenShortcuts || onStartTour) && (
            <Button
              id="shortcutsBtn"
              variant="ghost"
              size="md"
              title={`${tr(lang, "shortcutsTitle")} (?)`}
              aria-label={tr(lang, "shortcutsTitle")}
              onClick={() => {
                if (onOpenShortcuts) {
                  onOpenShortcuts();
                } else {
                  onStartTour?.();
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
            aria-label={
              updateState.status === "ready"
                ? tPair(lang, "重启更新", "Restart to update")
                : tr(lang, "settings")
            }
            title={
              updateState.status === "ready"
                ? tPair(lang, "更新已就绪，点击查看并重启更新", "Update ready — click to review and restart")
                : tr(lang, "settings")
            }
            onClick={onOpenSettings}
          >
            {hasUpdateDot && <span className="wb-update-dot" aria-hidden="true" />}
            <Settings size={14} aria-hidden="true" />
            <span className="wb-btn-label">
              {updateState.status === "ready" ? tr(lang, "restartUpdate") : tr(lang, "settings")}
            </span>
          </Button>
        </div>
      </div>
    </header>
  );
});
