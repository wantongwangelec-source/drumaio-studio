import React from "react";
import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { tPair, type Lang } from "../../i18n";
import { Badge, Button } from "../../ui";
import type { WorkspaceUIState } from "../../ui-overlay/types";

export interface AgentUIOverlayStripProps {
  lang: Lang;
  uiState: WorkspaceUIState;
  showUiHistory: boolean;
  onToggleHistory: () => void;
  onResetUI: () => void;
  onRollback: (revision: number) => void;
}

export const AgentUIOverlayStrip: React.FC<AgentUIOverlayStripProps> = ({
  lang,
  uiState,
  showUiHistory,
  onToggleHistory,
  onResetUI,
  onRollback,
}) => {
  if (!(uiState.revision > 0 || uiState.safeMode)) return null;
  return (
    <div className="wb-agent-ui-strip-wrap">
      <div className="wb-agent-ui-strip">
        <div className="wb-toolbar-row">
          <span className="wb-note" style={{ margin: 0 }}>
            {tPair(lang, "AI 界面定制", "AI UI Overlay")}
          </span>
          <Badge>rev #{uiState.revision}</Badge>
          {uiState.safeMode && (
            <Badge variant="warn">
              {tPair(lang, "安全模式已启用", "Safe Mode Active")}
            </Badge>
          )}
          <div style={{ marginLeft: "auto", display: "inline-flex", gap: 4 }}>
            <Button size="xs" variant="ghost" onClick={onToggleHistory}>
              {showUiHistory ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
              {tPair(lang, "版本历史", "History")}
            </Button>
            <Button variant="danger" size="xs" onClick={onResetUI}>
              {tPair(lang, "恢复默认", "Reset to Default")}
            </Button>
          </div>
        </div>
        {showUiHistory && (
          <div className="wb-ui-history">
            <ul>
              {uiState.history.map((entry) => (
                <li key={entry.revision} className="wb-toolbar-row">
                  <Badge>#{entry.revision}</Badge>
                  <span>{entry.summary}</span>
                  <Badge>{entry.source}</Badge>
                  <Button size="xs" onClick={() => onRollback(entry.revision)}>
                    <RotateCcw size={11} aria-hidden="true" />
                    {tPair(lang, "回滚", "Rollback")}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
};
