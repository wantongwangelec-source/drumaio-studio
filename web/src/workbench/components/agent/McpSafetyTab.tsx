import React from "react";
import { Check, ChevronDown, ChevronRight, Copy, ShieldCheck, Sparkles } from "lucide-react";
import { tPair, type Lang } from "../../i18n";
import { Badge, Button, TabsContent } from "../../ui";
import { WheelSelect } from "../WheelSelect";
import type {
  AgentAuditEntry,
  AgentPolicyState,
  McpStatus,
  PolicyDecision,
} from "../../ui-overlay/types";
import { HARD_DENY_LABELS, POLICY_CATEGORY_LABELS } from "./helpers";

export interface McpSafetyTabProps {
  lang: Lang;
  hasMcpBridge: boolean;
  mcpStatus: McpStatus | null;
  mcpExternalPrompt: string;
  mcpClientConfigJson: string;
  showMcpPrompt: boolean;
  showMcpJson: boolean;
  copiedPrompt: boolean;
  copiedConfig: boolean;
  permissionMode: "allow" | "ask" | "custom";
  showAdvancedPolicy: boolean;
  policy: AgentPolicyState | null;
  hardDenyList: string[];
  showAudit: boolean;
  auditEntries: AgentAuditEntry[];
  onTogglePrompt: () => void;
  onToggleJson: () => void;
  onCopyMcpPrompt: () => void;
  onCopyMcpConfig: () => void;
  onToggleMcp: () => void;
  onToggleAdvancedPolicy: () => void;
  onPolicyRuleChange: (category: string, decision: PolicyDecision) => void;
  onToggleAudit: () => void;
}

export const McpSafetyTab: React.FC<McpSafetyTabProps> = ({
  lang,
  hasMcpBridge,
  mcpStatus,
  mcpExternalPrompt,
  mcpClientConfigJson,
  showMcpPrompt,
  showMcpJson,
  copiedPrompt,
  copiedConfig,
  permissionMode,
  showAdvancedPolicy,
  policy,
  hardDenyList,
  showAudit,
  auditEntries,
  onTogglePrompt,
  onToggleJson,
  onCopyMcpPrompt,
  onCopyMcpConfig,
  onToggleMcp,
  onToggleAdvancedPolicy,
  onPolicyRuleChange,
  onToggleAudit,
}) => (
  <TabsContent value="mcp">
    <div className="wb-agent-section">
      <p className="wb-note">
        {tPair(
          lang,
          "仅当你希望用外部 AI 工具（如 Claude Code、Cursor）连接 Drumaio 时才需配置此页；日常使用“对话 Agent”无需改动。",
          "Only needed when connecting external AI tools like Claude Code or Cursor to Drumaio; built-in Chat works out of the box.",
        )}
      </p>

      {!hasMcpBridge ? (
        <div className="wb-agent-config">
          <div className="wb-toolbar-row">
            <Badge variant="default">
              {tPair(lang, "仅桌面端可用", "Desktop App Only")}
            </Badge>
          </div>
          <p className="wb-note">
            {tPair(
              lang,
              "当前为浏览器开发预览。在 Electron 桌面客户端打开时，本地连接服务会自动启动，并可在此一键复制配置。",
              "Running in browser preview; the local connection service starts automatically inside the Electron desktop app.",
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="wb-agent-config">
            <div className="wb-toolbar-row">
              <Badge variant={mcpStatus?.running ? "ok" : "warn"}>
                {mcpStatus?.running
                  ? tPair(lang, "运行中", "Running")
                  : tPair(lang, "已停止", "Stopped")}
              </Badge>
              {mcpStatus?.url && (
                <span className="wb-note wb-agent-mcp-url" title={mcpStatus.url}>
                  {mcpStatus.url}
                </span>
              )}
            </div>
            <p className="wb-note" style={{ margin: 0 }}>
              {tPair(
                lang,
                "粘贴一键 Prompt 或配置到 Claude / Codex / Cursor 等本地 Agent 即可直接上手操作。",
                "Paste the Agent Prompt or JSON config into Claude, Codex, Cursor, or another local AI agent to start immediately.",
              )}
            </p>
            <div className="wb-toolbar-row">
              <Button size="xs" variant="ghost" onClick={onTogglePrompt}>
                {showMcpPrompt ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
                {tPair(lang, "预览 Prompt", "Show Prompt")}
              </Button>
              <Button size="xs" variant="ghost" onClick={onToggleJson}>
                {showMcpJson ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
                {tPair(lang, "查看配置 JSON", "Show JSON")}
              </Button>
            </div>
            {showMcpPrompt && <pre className="wb-pre">{mcpExternalPrompt}</pre>}
            {showMcpJson && <pre className="wb-pre">{mcpClientConfigJson}</pre>}
            <div className="wb-toolbar-row wb-agent-mcp-actions">
              <Button
                id="copyMcpPrompt"
                size="xs"
                variant={mcpStatus?.running ? "primary" : "default"}
                disabled={!mcpStatus?.clientConfig}
                onClick={onCopyMcpPrompt}
              >
                {copiedPrompt ? <Check size={11} aria-hidden="true" /> : <Sparkles size={11} aria-hidden="true" />}
                {copiedPrompt
                  ? tPair(lang, "已复制 Prompt", "Prompt Copied")
                  : tPair(lang, "一键复制 Prompt", "Copy Agent Prompt")}
              </Button>
              <Button size="xs" onClick={onCopyMcpConfig}>
                {copiedConfig ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
                {copiedConfig
                  ? tPair(lang, "已复制", "Copied")
                  : tPair(lang, "复制配置", "Copy Config")}
              </Button>
              <Button size="xs" style={{ marginLeft: "auto" }} onClick={onToggleMcp}>
                {mcpStatus?.running
                  ? tPair(lang, "停止服务", "Stop MCP")
                  : tPair(lang, "启动服务", "Start MCP")}
              </Button>
            </div>
          </div>

          <div className="wb-agent-safety-card">
            <div className="wb-toolbar-row">
              <ShieldCheck size={14} aria-hidden="true" />
              <strong>{tPair(lang, "安全保护已开启", "Safety Guard Active")}</strong>
            </div>
            <p className="wb-note">
              {permissionMode === "allow"
                ? tPair(
                    lang,
                    "当前为「始终允许」：AI 可直接执行鼓谱编辑、保存等操作；你的密钥、系统命令与更新器始终受到锁定保护。可在 AI 配置面板中随时切回「每次询问」。",
                    "Always Allow is active: AI can edit and save scores directly, while secrets, shell commands, and the updater stay locked. Switch back to Ask Each Time inside the AI config drawer anytime.",
                  )
                : tPair(
                    lang,
                    "AI 修改鼓谱、保存曲目或删除内容前会弹窗询问你；你的密钥、系统命令与更新器始终受到锁定保护。",
                    "AI asks before editing scores or saving changes, and never accesses secrets, shell commands, or the updater.",
                  )}
            </p>
            <Button
              size="xs"
              variant="ghost"
              style={{ alignSelf: "flex-start" }}
              onClick={onToggleAdvancedPolicy}
            >
              {showAdvancedPolicy ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
              {tPair(lang, "高级权限与审计日志（开发者）", "Advanced Permissions & Audit")}
            </Button>

            {showAdvancedPolicy && (
              <div className="wb-agent-block" style={{ marginTop: 4 }}>
                <table className="wb-policy-table">
                  <tbody>
                    {Object.entries(policy?.rules ?? {}).map(([category, decision]) => {
                      const labelPair = POLICY_CATEGORY_LABELS[category];
                      return (
                        <tr key={category}>
                          <td>
                            <div>{labelPair ? tPair(lang, labelPair[0], labelPair[1]) : category}</div>
                            <code className="wb-policy-cat-code">{category}</code>
                          </td>
                          <td>
                            <WheelSelect
                              wide={false}
                              ariaLabel={category}
                              value={decision}
                              options={[
                                { value: "allow", label: tPair(lang, "自动允许", "Allow") },
                                { value: "ask", label: tPair(lang, "每次询问", "Ask me") },
                                { value: "deny", label: tPair(lang, "禁止", "Deny") },
                              ]}
                              onChange={(v) => onPolicyRuleChange(category, v as PolicyDecision)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <div className="wb-note" style={{ marginTop: 6 }}>
                  {tPair(lang, "始终禁止访问受保护内容（不可更改）", "Always Blocked (Protected)")}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {hardDenyList.map((cat) => {
                    const labelPair = HARD_DENY_LABELS[cat];
                    return (
                      <Badge key={cat} variant="warn" title={cat}>
                        {labelPair ? `${tPair(lang, labelPair[0], labelPair[1])} (${cat})` : cat}
                      </Badge>
                    );
                  })}
                </div>

                <div className="wb-toolbar-row" style={{ marginTop: 6 }}>
                  <Button size="sm" onClick={onToggleAudit}>
                    {showAudit
                      ? tPair(lang, "隐藏审计日志", "Hide Audit Log")
                      : tPair(lang, "查看审计日志", "Audit Log")}
                  </Button>
                </div>
                {showAudit && (
                  <ul className="wb-audit-list">
                    {auditEntries.length === 0 ? (
                      <li className="wb-note">{tPair(lang, "暂无记录", "No audit entries")}</li>
                    ) : (
                      auditEntries.map((entry, idx) => {
                        const ts =
                          entry.ts || (entry as { timestamp?: string }).timestamp || "";
                        return (
                          <li key={entry.id || `${ts}-${idx}`}>
                            <Badge>{entry.source}</Badge>{" "}
                            <Badge>{entry.tool}</Badge>{" "}
                            <Badge variant={entry.ok ? "ok" : "warn"}>
                              {entry.decision}
                            </Badge>{" "}
                            <span>{entry.summary || entry.error || ts}</span>
                          </li>
                        );
                      })
                    )}
                  </ul>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  </TabsContent>
);
