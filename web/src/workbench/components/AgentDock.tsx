import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, ChevronDown, ChevronRight, Copy, PanelRightClose, Plus, RefreshCw, RotateCcw, Send, Settings2, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { tPair, type Lang } from "../i18n";
import {
  Badge,
  Button,
  Input,
  TabsContent,
  TabsList,
  TabsRoot,
  TabsTrigger,
} from "../ui";
import type {
  AgentAuditEntry,
  AgentChatEvent,
  AgentPolicyState,
  AgentPublicSettings,
  AgentSettingsPatch,
  DetectedLocalCli,
  McpStatus,
  PolicyDecision,
  SkillRecord,
  UIPatchOp,
  WorkspaceUIState,
} from "../ui-overlay/types";

export interface AgentBridgeAPI {
  readWorkspaceUI?: () => Promise<WorkspaceUIState>;
  patchWorkspaceUI?: (
    ops: UIPatchOp[],
    options?: { summary?: string; source?: string } | string,
    summary?: string,
  ) => Promise<WorkspaceUIState>;
  rollbackWorkspaceUI?: (revision: number) => Promise<WorkspaceUIState>;
  resetWorkspaceUI?: () => Promise<WorkspaceUIState>;
  listSkills?: () => Promise<SkillRecord[]>;
  readSkill?: (id: string) => Promise<SkillRecord>;
  saveUserSkill?: (skill: {
    id: string;
    name: string;
    description: string;
    tags: string[];
    recommendedTools?: string[];
    body: string;
  }) => Promise<SkillRecord>;
  deleteUserSkill?: (
    id: string,
  ) => Promise<{ deleted: boolean; id: string; restoredBuiltin?: boolean } | boolean>;
  readAgentPolicy?: () => Promise<AgentPolicyState>;
  writeAgentPolicy?: (next: {
    rules?: Record<string, PolicyDecision>;
    maxPatchOps?: number;
  }) => Promise<AgentPolicyState>;
  readAgentAudit?: () => Promise<AgentAuditEntry[]>;
  readMcpStatus?: () => Promise<McpStatus>;
  toggleMcp?: (enabled: boolean) => Promise<McpStatus>;
  readAgentSettings?: () => Promise<AgentPublicSettings>;
  writeAgentSettings?: (patch: AgentSettingsPatch) => Promise<AgentPublicSettings>;
  detectLocalClis?: () => Promise<DetectedLocalCli[]>;
  sendAgentMessage?: (payload: {
    runId?: string;
    text: string;
    history?: Array<{ role: "user" | "assistant" | "system"; content: string }>;
    modeOverride?: AgentPublicSettings["provider"];
  }) => Promise<{ runId: string; text?: string }>;
  cancelAgentRun?: (runId: string) => Promise<boolean>;
  onAgentEvent?: (cb: (event: AgentChatEvent) => void) => () => void;
}

export interface AgentDockProps {
  lang: Lang;
  bridge?: AgentBridgeAPI;
  open?: boolean;
  onToggleOpen?: () => void;
  uiState?: WorkspaceUIState | null;
  onUIStateChanged?: (next: WorkspaceUIState) => void;
}

type DockTab = "chat" | "mcp" | "skills";

interface TranscriptItem {
  id: string;
  runId?: string;
  kind: "user" | "assistant" | "tool-call" | "tool-result" | "error" | "status";
  text: string;
  tool?: string;
  ok?: boolean;
}

const DEFAULT_SETTINGS: AgentPublicSettings = {
  provider: "openai-compatible",
  endpoint: "",
  model: "",
  hasKey: false,
  cliPreset: "claude",
  cliCommand: "",
  cliArgs: "",
  mcpEnabled: true,
  activeSkills: [],
};

const HARD_DENY_FALLBACK = ["secrets", "updater", "policy", "shell", "fs-outside-data"];
const CLI_PRESETS: Array<AgentPublicSettings["cliPreset"]> = [
  "claude",
  "codex",
  "gemini",
  "opencode",
  "custom",
];

function getDefaultBridge(): AgentBridgeAPI | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { drumaio?: AgentBridgeAPI }).drumaio;
}

function makeRunId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isSettingsConfigured(s: AgentPublicSettings): boolean {
  if (s.provider === "openai-compatible") {
    return Boolean(s.endpoint.trim() && s.model.trim());
  }
  return true;
}

function slugifySkillId(name: string): string {
  const ascii = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || `skill-${Date.now().toString(36)}`;
}

const POLICY_CATEGORY_LABELS: Record<string, [string, string]> = {
  "read.library": ["读取曲库列表", "Read song library"],
  "read.workbench": ["读取当前鼓谱状态", "Read active score"],
  "read.ui": ["读取界面布局", "Read UI layout"],
  "read.skills": ["读取技能说明", "Read skills"],
  "ui.theme": ["修改外观配色", "Change theme colors"],
  "ui.layout": ["调整工作台布局", "Adjust layout"],
  "ui.interaction": ["调整交互快捷键", "Adjust shortcuts"],
  "ui.widget": ["添加或修改小部件", "Edit custom widgets"],
  "editor.mutate": ["编辑鼓谱音符与速度", "Edit score notes & tempo"],
  "library.write": ["新建或保存曲目", "Create or save scores"],
  "library.destructive": ["删除或覆盖曲目", "Delete or overwrite scores"],
};

const HARD_DENY_LABELS: Record<string, [string, string]> = {
  secrets: ["密钥与凭证", "Secrets & keys"],
  updater: ["软件更新器", "App updater"],
  policy: ["安全策略本身", "Security policy"],
  shell: ["系统命令行", "System shell"],
  "fs-outside-data": ["曲库外的文件", "Files outside data dir"],
};

export function buildExternalMcpPrompt(mcpStatus: McpStatus | null, lang: Lang): string {
  const configJson = JSON.stringify(mcpStatus?.clientConfig ?? {}, null, 2);
  const endpointLine = mcpStatus?.url
    ? tPair(
        lang,
        `- 当前本机 MCP 服务地址：\`${mcpStatus.url}\`（${mcpStatus.running ? "运行中" : "已停止，请先在 Drumaio 中开启"}）`,
        `- Local MCP endpoint: \`${mcpStatus.url}\` (${mcpStatus.running ? "running" : "stopped — start MCP in Drumaio first"})`,
      )
    : tPair(
        lang,
        "- 请确认 Drumaio Studio 桌面版已打开且「连接与权限」中的 MCP 服务处于运行状态。",
        "- Make sure Drumaio Studio desktop is open and the MCP server in Connect & Safety is running.",
      );

  if (lang === "zh") {
    return [
      "你现在可以通过本地 MCP 服务器 `drumaio` 直接操作我正在运行的 **Drumaio Studio（鼓谱工作台）**。",
      "",
      "## 1. 连接配置（如尚未接入 `drumaio` MCP，请先按以下配置接入）",
      endpointLine,
      "```json",
      configJson,
      "```",
      "",
      "## 2. 常用 MCP 工具",
      "- **读取状态与曲库**：`get_workbench_state`、`list_songs`、`get_song`、`open_song`、`list_skills`、`read_skill`",
      "- **编辑鼓谱（可撤销）**：`edit_cells`、`edit_bar_bpm`、`edit_tuplet`、`insert_bar`、`delete_bar`、`set_tempo`、`set_groove_feel`、`set_playback`、`save_current_song`、`undo_editor`、`redo_editor`",
      "- **动态界面定制**：`get_ui_spec`、`patch_ui_spec`、`rollback_ui_spec`",
      "",
      "## 3. 操作规范",
      "1. 修改任何小节前，先调用 `get_workbench_state` 查看当前打开的曲目、拍号、BPM 和小节内容（小节号从 1 开始）。",
      "2. 保留精准分数连音与 `.dmo` 无损数据，不随意四舍五入连音或删掉已有音符。",
      "3. 如 Drumaio 弹出修改/保存授权确认，请等待我在客户端点击同意后继续。",
      "",
      "请先连接 `drumaio` MCP，调用 `get_workbench_state` 汇报当前打开的鼓谱概况，然后等待我的下一步指令。",
    ].join("\n");
  }

  return [
    "You can directly inspect and edit my running **Drumaio Studio** drum score workbench via the local `drumaio` MCP server.",
    "",
    "## 1. MCP Connection (register `drumaio` if not connected yet)",
    endpointLine,
    "```json",
    configJson,
    "```",
    "",
    "## 2. Key MCP Tools",
    "- **Inspect library & workbench**: `get_workbench_state`, `list_songs`, `get_song`, `open_song`, `list_skills`, `read_skill`",
    "- **Edit scores (undoable)**: `edit_cells`, `edit_bar_bpm`, `edit_tuplet`, `insert_bar`, `delete_bar`, `set_tempo`, `set_groove_feel`, `set_playback`, `save_current_song`, `undo_editor`, `redo_editor`",
    "- **Live UI Studio**: `get_ui_spec`, `patch_ui_spec`, `rollback_ui_spec`",
    "",
    "## 3. Working Guidelines",
    "1. Call `get_workbench_state` before mutating any bars (bar numbers are 1-based).",
    "2. Preserve exact rational tuplets and lossless `.dmo` fidelity; never round tuplets or drop existing hits.",
    "3. When Drumaio prompts for approval on edits or saves, wait for me to approve in the desktop app.",
    "",
    "Please connect to the `drumaio` MCP server, call `get_workbench_state` to summarize the active drum score, and wait for my next instruction.",
  ].join("\n");
}

export const AgentDock: React.FC<AgentDockProps> = ({
  lang,
  bridge: bridgeProp,
  open,
  onToggleOpen,
  uiState: uiStateProp,
  onUIStateChanged,
}) => {
  const bridge = bridgeProp ?? getDefaultBridge();

  const [internalOpen, setInternalOpen] = useState(true);
  const isOpen = open ?? internalOpen;
  const handleToggleOpen = () => {
    if (onToggleOpen) onToggleOpen();
    else setInternalOpen((prev) => !prev);
  };

  const [activeTab, setActiveTab] = useState<DockTab>("chat");
  const [dockError, setDockError] = useState("");

  // Settings & Chat state
  const [settings, setSettings] = useState<AgentPublicSettings>(DEFAULT_SETTINGS);
  const [endpointDraft, setEndpointDraft] = useState("");
  const [modelDraft, setModelDraft] = useState("");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [cliPresetDraft, setCliPresetDraft] = useState<AgentPublicSettings["cliPreset"]>("claude");
  const [cliCommandDraft, setCliCommandDraft] = useState("");
  const [cliArgsDraft, setCliArgsDraft] = useState("");
  const [detectedClis, setDetectedClis] = useState<DetectedLocalCli[]>([]);
  const [settingsSavedNote, setSettingsSavedNote] = useState("");
  const [configExpanded, setConfigExpanded] = useState(true);

  const [promptText, setPromptText] = useState("");
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState("");
  const finalizedRunsRef = useRef<Set<string>>(new Set());

  // Integrated AI UI Overlay state (managed via Chat Agent + inline revision history)
  const [localUIState, setLocalUIState] = useState<WorkspaceUIState | null>(uiStateProp ?? null);
  const uiState = uiStateProp ?? localUIState;
  const [showUiHistory, setShowUiHistory] = useState(false);

  // MCP & Policy state
  const [mcpStatus, setMcpStatus] = useState<McpStatus | null>(null);
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [showMcpJson, setShowMcpJson] = useState(false);
  const [showMcpPrompt, setShowMcpPrompt] = useState(false);
  const [showAdvancedPolicy, setShowAdvancedPolicy] = useState(false);
  const [policy, setPolicy] = useState<AgentPolicyState | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [auditEntries, setAuditEntries] = useState<AgentAuditEntry[]>([]);

  // Skills state
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [inspectedSkill, setInspectedSkill] = useState<SkillRecord | null>(null);
  const [skillFormOpen, setSkillFormOpen] = useState(false);
  const [skillAdvancedOpen, setSkillAdvancedOpen] = useState(false);
  const [skillIdDraft, setSkillIdDraft] = useState("");
  const [skillNameDraft, setSkillNameDraft] = useState("");
  const [skillDescDraft, setSkillDescDraft] = useState("");
  const [skillTagsDraft, setSkillTagsDraft] = useState("");
  const [skillBodyDraft, setSkillBodyDraft] = useState("");

  const syncUIState = useCallback(
    (next: WorkspaceUIState) => {
      setLocalUIState(next);
      onUIStateChanged?.(next);
    },
    [onUIStateChanged],
  );

  const syncSettings = useCallback((next: AgentPublicSettings, collapseIfReady = false) => {
    setSettings(next);
    setEndpointDraft(next.endpoint);
    setModelDraft(next.model);
    setCliPresetDraft(next.cliPreset);
    setCliCommandDraft(next.cliCommand);
    setCliArgsDraft(next.cliArgs);
    if (collapseIfReady) {
      setConfigExpanded(!isSettingsConfigured(next));
    }
  }, []);

  // Initial load from bridge
  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;

    const loadAll = async () => {
      try {
        if (bridge.readAgentSettings) {
          const s = await bridge.readAgentSettings();
          if (!cancelled) syncSettings(s, true);
        }
        if (bridge.detectLocalClis) {
          const clis = await bridge.detectLocalClis();
          if (!cancelled) setDetectedClis(clis);
        }
        if (bridge.listSkills) {
          const list = await bridge.listSkills();
          if (!cancelled) setSkills(list);
        }
        if (bridge.readWorkspaceUI && !uiStateProp) {
          const ui = await bridge.readWorkspaceUI();
          if (!cancelled) syncUIState(ui);
        }
        if (bridge.readMcpStatus) {
          const mcp = await bridge.readMcpStatus();
          if (!cancelled) setMcpStatus(mcp);
        }
        if (bridge.readAgentPolicy) {
          const pol = await bridge.readAgentPolicy();
          if (!cancelled) setPolicy(pol);
        }
      } catch (err) {
        if (!cancelled) setDockError(formatError(err));
      }
    };

    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [bridge, syncSettings, syncUIState, uiStateProp]);

  // Subscribe to streamed agent chat events
  useEffect(() => {
    if (!bridge?.onAgentEvent) return undefined;

    const unsubscribe = bridge.onAgentEvent((event) => {
      const runId = event.runId;
      if (event.type === "status") {
        setRunStatus(event.status || "");
        return;
      }

      if (event.type === "tool-call") {
        setTranscript((prev) => [
          ...prev,
          {
            id: `${runId}-tc-${prev.length}`,
            runId,
            kind: "tool-call",
            tool: event.tool || "tool",
            text:
              event.args !== undefined
                ? `${event.tool}: ${JSON.stringify(event.args)}`
                : String(event.tool || "tool"),
          },
        ]);
        return;
      }

      if (event.type === "tool-result") {
        const resultDetail = event.error
          ? event.error
          : event.result !== undefined
            ? JSON.stringify(event.result)
            : "";
        setTranscript((prev) => [
          ...prev,
          {
            id: `${runId}-tr-${prev.length}`,
            runId,
            kind: "tool-result",
            tool: event.tool || "tool",
            ok: event.ok !== false,
            text: resultDetail ? `${event.tool}: ${resultDetail}` : String(event.tool || "tool"),
          },
        ]);
        return;
      }

      if (event.type === "assistant-delta") {
        const chunk = event.text || "";
        if (!chunk) return;
        setTranscript((prev) => {
          const idx = prev.findIndex((item) => item.runId === runId && item.kind === "assistant");
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = { ...copy[idx], text: copy[idx].text + chunk };
            return copy;
          }
          return [
            ...prev,
            {
              id: `${runId}-assistant`,
              runId,
              kind: "assistant",
              text: chunk,
            },
          ];
        });
        return;
      }

      if (event.type === "assistant-message") {
        const finalText = event.text || "";
        finalizedRunsRef.current.add(runId);
        setTranscript((prev) => {
          const idx = prev.findIndex((item) => item.runId === runId && item.kind === "assistant");
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = { ...copy[idx], text: finalText };
            return copy;
          }
          return [
            ...prev,
            {
              id: `${runId}-assistant`,
              runId,
              kind: "assistant",
              text: finalText,
            },
          ];
        });
        return;
      }

      if (event.type === "error") {
        finalizedRunsRef.current.add(runId);
        setTranscript((prev) => [
          ...prev,
          {
            id: `${runId}-err-${prev.length}`,
            runId,
            kind: "error",
            text: event.error || tPair(lang, "Agent 执行失败", "Agent run failed"),
          },
        ]);
        setActiveRunId((curr) => (curr === runId ? null : curr));
        setRunStatus("");
        return;
      }

      if (event.type === "done") {
        setActiveRunId((curr) => (curr === runId ? null : curr));
        setRunStatus("");
      }
    });

    return () => {
      unsubscribe?.();
    };
  }, [bridge, lang]);

  const handleSaveSettings = async (overridePatch?: AgentSettingsPatch) => {
    if (!bridge?.writeAgentSettings) return;
    setDockError("");
    setSettingsSavedNote("");
    try {
      let patch: AgentSettingsPatch;
      if (overridePatch) {
        patch = overridePatch;
      } else if (settings.provider === "openai-compatible") {
        patch = {
          provider: "openai-compatible",
          endpoint: endpointDraft.trim(),
          model: modelDraft.trim(),
          ...(apiKeyDraft ? { key: apiKeyDraft } : {}),
        };
      } else if (settings.provider === "local-cli") {
        patch = {
          provider: "local-cli",
          cliPreset: cliPresetDraft,
          cliCommand: cliCommandDraft.trim(),
          cliArgs: cliArgsDraft,
        };
      } else {
        patch = {
          provider: "external-mcp",
        };
      }

      const next = await bridge.writeAgentSettings(patch);
      syncSettings(next);
      if (apiKeyDraft) setApiKeyDraft("");
      setSettingsSavedNote(tPair(lang, "已保存", "Saved"));
      if (isSettingsConfigured(next)) setConfigExpanded(false);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleProviderChange = (nextProvider: AgentPublicSettings["provider"]) => {
    setSettings((prev) => ({ ...prev, provider: nextProvider }));
    setSettingsSavedNote("");
  };

  const handleToggleSkillActive = async (skillId: string) => {
    const exists = settings.activeSkills.includes(skillId);
    const nextActive = exists
      ? settings.activeSkills.filter((id) => id !== skillId)
      : [...settings.activeSkills, skillId];

    if (!bridge?.writeAgentSettings) {
      setSettings((prev) => ({ ...prev, activeSkills: nextActive }));
      return;
    }
    setDockError("");
    try {
      const next = await bridge.writeAgentSettings({ activeSkills: nextActive });
      syncSettings(next);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleRefreshClis = async () => {
    if (!bridge?.detectLocalClis) return;
    try {
      setDetectedClis(await bridge.detectLocalClis());
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleSendMessage = async () => {
    const text = promptText.trim();
    if (!text || !bridge?.sendAgentMessage) return;

    setDockError("");
    const runId = makeRunId();
    const history = transcript
      .filter((item): item is TranscriptItem & { kind: "user" | "assistant" } => {
        return item.kind === "user" || item.kind === "assistant";
      })
      .map((item) => ({
        role: item.kind,
        content: item.text,
      }));

    setPromptText("");
    setActiveRunId(runId);
    setTranscript((prev) => [
      ...prev,
      {
        id: `${runId}-user`,
        runId,
        kind: "user",
        text,
      },
    ]);

    try {
      const res = await bridge.sendAgentMessage({
        runId,
        text,
        history,
        modeOverride: settings.provider,
      });
      const resolvedRunId = res?.runId || runId;
      if (res?.text && !finalizedRunsRef.current.has(resolvedRunId)) {
        finalizedRunsRef.current.add(resolvedRunId);
        setTranscript((prev) => [
          ...prev,
          {
            id: `${resolvedRunId}-assistant`,
            runId: resolvedRunId,
            kind: "assistant",
            text: res.text!,
          },
        ]);
      }
    } catch (err) {
      if (!finalizedRunsRef.current.has(runId)) {
        setTranscript((prev) => [
          ...prev,
          {
            id: `${runId}-err`,
            runId,
            kind: "error",
            text: formatError(err),
          },
        ]);
      }
    } finally {
      setActiveRunId((curr) => (curr === runId ? null : curr));
      setRunStatus("");
    }
  };

  const handleCancelRun = async () => {
    if (!activeRunId || !bridge?.cancelAgentRun) return;
    try {
      await bridge.cancelAgentRun(activeRunId);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  // AI UI Overlay rollback/reset handlers
  const handleRollback = async (revision: number) => {
    if (!bridge?.rollbackWorkspaceUI) return;
    setDockError("");
    try {
      const next = await bridge.rollbackWorkspaceUI(revision);
      syncUIState(next);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleResetUI = async () => {
    if (!bridge?.resetWorkspaceUI) return;
    setDockError("");
    try {
      const next = await bridge.resetWorkspaceUI();
      syncUIState(next);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  // MCP & Policy handlers
  const handleToggleMcp = async () => {
    if (!bridge?.toggleMcp) return;
    setDockError("");
    try {
      const next = await bridge.toggleMcp(!(mcpStatus?.running ?? false));
      setMcpStatus(next);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleCopyMcpConfig = async () => {
    if (!mcpStatus?.clientConfig) return;
    try {
      const text = JSON.stringify(mcpStatus.clientConfig, null, 2);
      await navigator.clipboard?.writeText(text);
      setCopiedConfig(true);
      setTimeout(() => setCopiedConfig(false), 1800);
    } catch {
      setCopiedConfig(false);
    }
  };

  const handleCopyMcpPrompt = async () => {
    if (!mcpStatus?.clientConfig) return;
    try {
      await navigator.clipboard?.writeText(buildExternalMcpPrompt(mcpStatus, lang));
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      setCopiedPrompt(false);
    }
  };

  const handlePolicyRuleChange = async (category: string, decision: PolicyDecision) => {
    if (!bridge?.writeAgentPolicy) return;
    setDockError("");
    try {
      const next = await bridge.writeAgentPolicy({ rules: { [category]: decision } });
      setPolicy(next);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleToggleAudit = async () => {
    const nextOpen = !showAudit;
    setShowAudit(nextOpen);
    if (nextOpen && bridge?.readAgentAudit) {
      try {
        setAuditEntries(await bridge.readAgentAudit());
      } catch (err) {
        setDockError(formatError(err));
      }
    }
  };

  // Skills handlers
  const refreshSkills = async () => {
    if (!bridge?.listSkills) return;
    setSkills(await bridge.listSkills());
  };

  const handleInspectSkill = async (skill: SkillRecord) => {
    setDockError("");
    if (bridge?.readSkill) {
      try {
        const full = await bridge.readSkill(skill.id);
        setInspectedSkill(full);
        return;
      } catch (err) {
        setDockError(formatError(err));
      }
    }
    setInspectedSkill(skill);
  };

  const handleEditSkillInForm = async (skill: SkillRecord) => {
    let full = skill;
    if (bridge?.readSkill) {
      try {
        full = await bridge.readSkill(skill.id);
      } catch {
        // keep summary
      }
    }
    setSkillIdDraft(full.id);
    setSkillNameDraft(full.name);
    setSkillDescDraft(full.description);
    setSkillTagsDraft(full.tags.join(", "));
    setSkillBodyDraft(full.body || "");
    setSkillFormOpen(true);
    setSkillAdvancedOpen(Boolean(full.id || full.description || full.tags.length));
  };

  const resetSkillForm = () => {
    setSkillIdDraft("");
    setSkillNameDraft("");
    setSkillDescDraft("");
    setSkillTagsDraft("");
    setSkillBodyDraft("");
    setSkillAdvancedOpen(false);
    setSkillFormOpen(false);
  };

  const handleSaveUserSkill = async () => {
    if (!bridge?.saveUserSkill) return;
    const name = skillNameDraft.trim();
    const explicitId = skillIdDraft.trim();
    if (!name && !explicitId) {
      setDockError(tPair(lang, "请填写技能名称", "Skill name is required"));
      return;
    }
    const id = explicitId || slugifySkillId(name);
    setDockError("");
    try {
      const tags = skillTagsDraft
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const saved = await bridge.saveUserSkill({
        id,
        name: name || id,
        description: skillDescDraft.trim(),
        tags,
        body: skillBodyDraft,
      });
      await refreshSkills();
      setInspectedSkill(saved);
      resetSkillForm();
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleDeleteUserSkill = async (id: string) => {
    if (!bridge?.deleteUserSkill) return;
    setDockError("");
    try {
      await bridge.deleteUserSkill(id);
      if (inspectedSkill?.id === id) setInspectedSkill(null);
      await refreshSkills();
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const mcpClientConfigJson = useMemo(() => {
    return JSON.stringify(mcpStatus?.clientConfig ?? {}, null, 2);
  }, [mcpStatus]);

  const mcpExternalPrompt = useMemo(() => {
    return buildExternalMcpPrompt(mcpStatus, lang);
  }, [mcpStatus, lang]);

  const hardDenyList = policy?.hardDeny ?? HARD_DENY_FALLBACK;

  if (!isOpen) {
    return (
      <aside className="wb-agent-dock collapsed" aria-label={tPair(lang, "Agent 面板", "Agent Dock")}>
        <Button
          size="sm"
          className="wb-agent-dock-toggle"
          aria-expanded={false}
          onClick={handleToggleOpen}
        >
          {tPair(lang, "展开 Agent", "Open Agent")}
        </Button>
      </aside>
    );
  }

  return (
    <aside className="wb-agent-dock" aria-label={tPair(lang, "Agent 面板", "Agent Dock")}>
      <div className="wb-agent-dock-head">
        <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Bot size={14} aria-hidden="true" />
          {tPair(lang, "Agent 工作台", "Agent Dock")}
        </strong>
        <Button
          size="icon"
          variant="ghost"
          className="wb-agent-dock-toggle"
          title={tPair(lang, "收起", "Collapse")}
          aria-label={tPair(lang, "收起", "Collapse")}
          aria-expanded={true}
          onClick={handleToggleOpen}
        >
          <PanelRightClose size={15} strokeWidth={2} aria-hidden="true" />
        </Button>
      </div>

      <TabsRoot value={activeTab} onValueChange={(v) => setActiveTab(v as DockTab)}>
        <TabsList className="wb-agent-tabs">
          <TabsTrigger value="chat">{tPair(lang, "对话 Agent", "Chat")}</TabsTrigger>
          <TabsTrigger value="mcp">{tPair(lang, "连接与权限", "Connect & Safety")}</TabsTrigger>
          <TabsTrigger value="skills">{tPair(lang, "技能", "Skills")}</TabsTrigger>
        </TabsList>

        {dockError && (
          <p className="wb-error" style={{ padding: "6px 12px 0" }}>
            {dockError}
          </p>
        )}

        <div className="wb-agent-dock-body">
          <TabsContent value="chat">
            <div className="wb-agent-section">
            {isSettingsConfigured(settings) && !configExpanded ? (
              <div className="wb-agent-config-summary">
                <Badge variant="ok">{tPair(lang, "已连接", "Ready")}</Badge>
                <span className="wb-agent-config-model" title={settings.endpoint || settings.cliPreset}>
                  {settings.provider === "openai-compatible"
                    ? settings.model
                    : settings.provider === "local-cli"
                      ? `CLI · ${settings.cliPreset}`
                      : tPair(lang, "仅外部 MCP", "External MCP")}
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  style={{ marginLeft: "auto" }}
                  onClick={() => setConfigExpanded(true)}
                >
                  <Settings2 size={11} aria-hidden="true" />
                  {tPair(lang, "配置", "Configure")}
                </Button>
              </div>
            ) : (
              <div className="wb-agent-config">
                <div className="wb-toolbar-row" style={{ justifyContent: "space-between" }}>
                  <strong>{tPair(lang, "AI 服务配置", "AI Connection")}</strong>
                  {isSettingsConfigured(settings) && (
                    <Button size="xs" variant="ghost" onClick={() => setConfigExpanded(false)}>
                      {tPair(lang, "收起", "Hide")}
                    </Button>
                  )}
                </div>
                <label className="wb-form-label">
                  {tPair(lang, "运行模式", "Provider")}
                  <select
                    aria-label={tPair(lang, "运行模式", "Provider")}
                    value={settings.provider}
                    onChange={(e) =>
                      handleProviderChange(e.target.value as AgentPublicSettings["provider"])
                    }
                  >
                    <option value="openai-compatible">
                      {tPair(lang, "AI 接口 (API Key / 本地模型)", "AI API (Key / Local LLM)")}
                    </option>
                    <option value="local-cli">
                      {tPair(lang, "本机 AI 工具 (CLI)", "Local AI Tool (CLI)")}
                    </option>
                    <option value="external-mcp">
                      {tPair(lang, "仅外部 AI 接入 (MCP)", "External AI Only (MCP)")}
                    </option>
                  </select>
                </label>

                {settings.provider === "openai-compatible" && (
                  <>
                    <p className="wb-note">
                      {tPair(
                        lang,
                        "密钥由 Electron 主进程加密保存，绝不会写入鼓谱文件或传回界面。",
                        "API keys stay encrypted in Electron Main and never leave for score files.",
                      )}
                    </p>
                    <label className="wb-form-label">
                      {tPair(lang, "接口地址", "Endpoint URL")}
                      <input
                        type="url"
                        placeholder="https://api.openai.com/v1/chat/completions"
                        value={endpointDraft}
                        onChange={(e) => setEndpointDraft(e.target.value)}
                      />
                    </label>
                    <label className="wb-form-label">
                      {tPair(lang, "模型", "Model")}
                      <input
                        type="text"
                        placeholder="gpt-4o-mini"
                        value={modelDraft}
                        onChange={(e) => setModelDraft(e.target.value)}
                      />
                    </label>
                    <label className="wb-form-label">
                      <span>
                        {tPair(lang, "API 密钥", "API Key")}{" "}
                        {settings.hasKey && (
                          <Badge variant="ok">
                            {tPair(lang, "已加密保存", "Saved")}
                          </Badge>
                        )}
                      </span>
                      <input
                        type="password"
                        autoComplete="off"
                        placeholder={
                          settings.hasKey
                            ? tPair(lang, "留空保持现有密钥", "Leave blank to keep saved key")
                            : ""
                        }
                        value={apiKeyDraft}
                        onChange={(e) => setApiKeyDraft(e.target.value)}
                      />
                    </label>
                    <div className="wb-toolbar-row">
                      <Button variant="primary" size="sm" onClick={() => void handleSaveSettings()}>
                        {tPair(lang, "保存配置", "Save Settings")}
                      </Button>
                      {settings.hasKey && (
                        <Button variant="danger" size="sm" onClick={() => void handleSaveSettings({ clearKey: true })}>
                          {tPair(lang, "清除密钥", "Clear Key")}
                        </Button>
                      )}
                      {settingsSavedNote && <Badge variant="ok">{settingsSavedNote}</Badge>}
                    </div>
                  </>
                )}

                {settings.provider === "local-cli" && (
                  <>
                    <div className="wb-toolbar-row">
                      <span>{tPair(lang, "已检测本机 CLI", "Detected Local CLIs")}</span>
                      <Button size="xs" onClick={() => void handleRefreshClis()}>
                        <RefreshCw size={11} aria-hidden="true" />
                        {tPair(lang, "刷新", "Refresh")}
                      </Button>
                    </div>
                    <div className="wb-cli-list" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {(detectedClis.length > 0
                        ? detectedClis
                        : (["claude", "codex", "gemini", "opencode"] as const).map((id) => ({
                            id,
                            available: false,
                            command: "",
                          }))
                      ).map((cli) => (
                        <Badge
                          key={cli.id}
                          variant={cli.available ? "ok" : "default"}
                          title={cli.command || undefined}
                        >
                          <span>{cli.id}</span>{" "}
                          <span>
                            {cli.available
                              ? tPair(lang, "可用", "Available")
                              : tPair(lang, "未检测到", "Not Found")}
                          </span>
                        </Badge>
                      ))}
                    </div>
                    <label className="wb-form-label">
                      {tPair(lang, "CLI 预设", "CLI Preset")}
                      <select
                        aria-label={tPair(lang, "CLI 预设", "CLI Preset")}
                        value={cliPresetDraft}
                        onChange={(e) =>
                          setCliPresetDraft(e.target.value as AgentPublicSettings["cliPreset"])
                        }
                      >
                        {CLI_PRESETS.map((preset) => (
                          <option key={preset} value={preset}>
                            {preset}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="wb-form-label">
                      {tPair(lang, "自定义命令（可选）", "Custom Command (optional)")}
                      <input
                        type="text"
                        value={cliCommandDraft}
                        onChange={(e) => setCliCommandDraft(e.target.value)}
                      />
                    </label>
                    <label className="wb-form-label">
                      {tPair(lang, "自定义参数（可选）", "Custom Args (optional)")}
                      <input
                        type="text"
                        value={cliArgsDraft}
                        onChange={(e) => setCliArgsDraft(e.target.value)}
                      />
                    </label>
                    <div className="wb-toolbar-row">
                      <Button variant="primary" size="sm" onClick={() => void handleSaveSettings()}>
                        {tPair(lang, "保存配置", "Save Settings")}
                      </Button>
                      {settingsSavedNote && <Badge variant="ok">{settingsSavedNote}</Badge>}
                    </div>
                  </>
                )}

                {settings.provider === "external-mcp" && (
                  <>
                    <p className="wb-note">
                      {tPair(
                        lang,
                        "当前模式仅开放本地接入，请在“连接与权限”标签页复制客户端配置给外部 AI 工具使用。",
                        "External MCP Only mode does not run in-app chat. Copy the client snippet in Connect & Safety for your external AI tool.",
                      )}
                    </p>
                    <Button variant="primary" size="sm" onClick={() => void handleSaveSettings({ provider: "external-mcp" })}>
                      {tPair(lang, "保存配置", "Save Settings")}
                    </Button>
                  </>
                )}
              </div>
            )}

            {transcript.length > 0 && (
              <div className="wb-agent-transcript" aria-live="polite">
                {transcript.map((item) => {
                  if (item.kind === "tool-call") {
                    return (
                      <div key={item.id} className="wb-agent-msg tool-call">
                        <Badge>{tPair(lang, "调用工具", "tool-call")}</Badge>{" "}
                        <span>{item.text}</span>
                      </div>
                    );
                  }
                  if (item.kind === "tool-result") {
                    return (
                      <div key={item.id} className="wb-agent-msg tool-result">
                        <Badge variant={item.ok ? "ok" : "warn"}>
                          {item.ok ? tPair(lang, "工具结果", "tool-result") : tPair(lang, "工具失败", "tool-error")}
                        </Badge>{" "}
                        <span>{item.text}</span>
                      </div>
                    );
                  }
                  if (item.kind === "error") {
                    return (
                      <p key={item.id} className="wb-error">
                        {item.text}
                      </p>
                    );
                  }
                  return (
                    <div key={item.id} className={`wb-agent-msg ${item.kind}`}>
                      <strong>
                        {item.kind === "user"
                          ? tPair(lang, "你", "You")
                          : tPair(lang, "Agent", "Agent")}
                      </strong>
                      <div>{item.text}</div>
                    </div>
                  );
                })}
              </div>
            )}

            {runStatus && <div className="wb-note">{runStatus}</div>}

            {transcript.length === 0 && (
              <div className="wb-agent-quick-prompts">
                <div className="wb-note" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Sparkles size={11} aria-hidden="true" />
                  {tPair(lang, "试试这样问我", "Try asking")}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {[
                    {
                      label: tPair(lang, "检查当前鼓谱节奏与连音", "Check rhythm & tuplets"),
                      prompt: tPair(
                        lang,
                        "请检查当前鼓谱各小节的节奏、连音与休止符是否合理，并给出改进建议。",
                        "Please review the rhythm, tuplets, and rests in the current score and suggest improvements.",
                      ),
                    },
                    {
                      label: tPair(lang, "切换紧凑界面与高对比配色", "Compact layout & contrast theme"),
                      prompt: tPair(
                        lang,
                        "请把工作台切换为紧凑布局，并调整为高对比度舞台配色。",
                        "Switch workspace to compact layout and apply a high-contrast stage palette.",
                      ),
                    },
                  ].map((preset) => (
                    <Button
                      key={preset.label}
                      size="xs"
                      variant="ghost"
                      onClick={() => setPromptText(preset.prompt)}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {uiState && (uiState.revision > 0 || uiState.safeMode) && (
              <div className="wb-agent-ui-strip">
                <div className="wb-toolbar-row">
                  <span className="wb-note">
                    {tPair(lang, "AI 界面定制", "AI UI Overlay")}
                  </span>
                  <Badge>rev #{uiState.revision}</Badge>
                  {uiState.safeMode && (
                    <Badge variant="warn">
                      {tPair(lang, "安全模式已启用", "Safe Mode Active")}
                    </Badge>
                  )}
                  <div style={{ marginLeft: "auto", display: "inline-flex", gap: 4 }}>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setShowUiHistory((v) => !v)}
                    >
                      {showUiHistory ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
                      {tPair(lang, "版本历史", "History")}
                    </Button>
                    <Button variant="danger" size="xs" onClick={() => void handleResetUI()}>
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
                          <Button size="xs" onClick={() => void handleRollback(entry.revision)}>
                            <RotateCcw size={11} aria-hidden="true" />
                            {tPair(lang, "回滚", "Rollback")}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="wb-agent-composer">
              <textarea
                aria-label={tPair(lang, "Agent 提示词", "Agent Prompt")}
                rows={3}
                disabled={settings.provider === "external-mcp"}
                placeholder={tPair(
                  lang,
                  "用自然语言告诉 AI 你想做什么，例如：检查第 1 小节节奏，或把鬼音标出来…",
                  "Ask the agent to inspect bars, edit grooves, or customize layout...",
                )}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
              />
              <div className="wb-toolbar-row">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={settings.provider === "external-mcp" || !promptText.trim()}
                  onClick={() => void handleSendMessage()}
                >
                  <Send size={12} aria-hidden="true" />
                  {tPair(lang, "发送", "Send")}
                </Button>
                {activeRunId && (
                  <Button variant="danger" size="sm" onClick={() => void handleCancelRun()}>
                    {tPair(lang, "取消", "Cancel")}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="mcp">
          <div className="wb-agent-section">
            <p className="wb-note">
              {tPair(
                lang,
                "仅当你希望用外部 AI 工具（如 Claude Code、Cursor）连接 Drumaio 时才需配置此页；日常使用“对话 Agent”无需改动。",
                "Only needed when connecting external AI tools like Claude Code or Cursor to Drumaio; built-in Chat works out of the box.",
              )}
            </p>

            {!bridge?.readMcpStatus ? (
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
                    <Button size="sm" onClick={() => void handleToggleMcp()}>
                      {mcpStatus?.running
                        ? tPair(lang, "停止服务", "Stop MCP")
                        : tPair(lang, "启动服务", "Start MCP")}
                    </Button>
                    <Button size="xs" style={{ marginLeft: "auto" }} onClick={() => void handleCopyMcpConfig()}>
                      {copiedConfig ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
                      {copiedConfig
                        ? tPair(lang, "已复制", "Copied")
                        : tPair(lang, "复制配置", "Copy Config")}
                    </Button>
                  </div>
                  <div className="wb-toolbar-row">
                    <Button
                      id="copyMcpPrompt"
                      size="xs"
                      variant={mcpStatus?.running ? "primary" : "default"}
                      disabled={!mcpStatus?.clientConfig}
                      onClick={() => void handleCopyMcpPrompt()}
                    >
                      {copiedPrompt ? <Check size={11} aria-hidden="true" /> : <Sparkles size={11} aria-hidden="true" />}
                      {copiedPrompt
                        ? tPair(lang, "已复制 Prompt", "Prompt Copied")
                        : tPair(lang, "一键复制 Prompt", "Copy Agent Prompt")}
                    </Button>
                    <span className="wb-note" style={{ margin: 0 }}>
                      {tPair(
                        lang,
                        "粘贴到 Claude / Codex / Cursor 等本地 Agent 即可直接上手操作",
                        "Paste into Claude, Codex, Cursor, or another local AI agent to start immediately",
                      )}
                    </span>
                  </div>
                  {mcpStatus?.url && <div className="wb-note">{mcpStatus.url}</div>}
                  <div className="wb-toolbar-row">
                    <Button size="xs" variant="ghost" onClick={() => setShowMcpPrompt((v) => !v)}>
                      {showMcpPrompt ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
                      {tPair(lang, "预览 Prompt", "Show Prompt")}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setShowMcpJson((v) => !v)}>
                      {showMcpJson ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
                      {tPair(lang, "查看配置 JSON", "Show JSON")}
                    </Button>
                  </div>
                  {showMcpPrompt && <pre className="wb-pre">{mcpExternalPrompt}</pre>}
                  {showMcpJson && <pre className="wb-pre">{mcpClientConfigJson}</pre>}
                </div>

                <div className="wb-agent-safety-card">
                  <div className="wb-toolbar-row">
                    <ShieldCheck size={14} aria-hidden="true" />
                    <strong>{tPair(lang, "安全保护已开启", "Safety Guard Active")}</strong>
                  </div>
                  <p className="wb-note">
                    {tPair(
                      lang,
                      "AI 修改鼓谱、保存曲目或删除内容前都会弹窗询问你；你的密钥、系统命令与更新器始终受到锁定保护。",
                      "AI asks before editing scores or saving changes, and never accesses secrets, shell commands, or the updater.",
                    )}
                  </p>
                  <Button
                    size="xs"
                    variant="ghost"
                    style={{ alignSelf: "flex-start" }}
                    onClick={() => setShowAdvancedPolicy((v) => !v)}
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
                                  <select
                                    aria-label={category}
                                    value={decision}
                                    onChange={(e) =>
                                      void handlePolicyRuleChange(category, e.target.value as PolicyDecision)
                                    }
                                  >
                                    <option value="allow">{tPair(lang, "自动允许", "Allow")}</option>
                                    <option value="ask">{tPair(lang, "每次询问", "Ask me")}</option>
                                    <option value="deny">{tPair(lang, "禁止", "Deny")}</option>
                                  </select>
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
                        <Button size="sm" onClick={() => void handleToggleAudit()}>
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

        <TabsContent value="skills">
          <div className="wb-agent-section">
            <p className="wb-note">
              {tPair(
                lang,
                "技能相当于给 AI 的专项工作提示。开启需要的技能即可在对话中生效，内置技能已开箱即用。",
                "Skills are ready-made instructions for the AI. Toggle them on to apply automatically in Chat.",
              )}
            </p>

            {skills.length > 0 && (
              <div className="wb-skills-list">
                {skills.map((skill) => {
                  const isActive = settings.activeSkills.includes(skill.id);
                  return (
                    <div key={skill.id} className="wb-skill-item">
                      <div className="wb-toolbar-row">
                        <Button size="xs" onClick={() => void handleInspectSkill(skill)}>
                          {skill.name}
                        </Button>
                        <Badge variant={skill.origin === "builtin" ? "ok" : "default"}>
                          {skill.origin === "builtin"
                            ? tPair(lang, "内置", "Built-in")
                            : tPair(lang, "自定义", "Custom")}
                        </Badge>
                        {skill.shadowsBuiltin && (
                          <Badge variant="warn">
                            {tPair(lang, "覆盖内置", "shadows builtin")}
                          </Badge>
                        )}
                        <Button
                          size="xs"
                          variant="toggle"
                          active={isActive}
                          onClick={() => void handleToggleSkillActive(skill.id)}
                        >
                          {isActive
                            ? tPair(lang, "已启用", "Deactivate")
                            : tPair(lang, "启用", "Activate")}
                        </Button>
                        {skill.origin === "user" && (
                          <>
                            <Button size="xs" onClick={() => void handleEditSkillInForm(skill)}>
                              {tPair(lang, "编辑", "Edit")}
                            </Button>
                            <Button
                              size="xs"
                              variant="danger"
                              onClick={() => void handleDeleteUserSkill(skill.id)}
                            >
                              <Trash2 size={11} aria-hidden="true" />
                              {tPair(lang, "删除", "Delete")}
                            </Button>
                          </>
                        )}
                      </div>
                      {skill.description && <p className="wb-note">{skill.description}</p>}
                    </div>
                  );
                })}
              </div>
            )}

            {inspectedSkill && (
              <div className="wb-skill-inspector">
                <div className="wb-toolbar-row">
                  <strong>{inspectedSkill.name}</strong>
                  <Badge>{inspectedSkill.id}</Badge>
                </div>
                {inspectedSkill.tags.length > 0 && (
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    {inspectedSkill.tags.map((tag) => (
                      <Badge key={tag}>{tag}</Badge>
                    ))}
                  </div>
                )}
                <pre className="wb-pre">{inspectedSkill.body || ""}</pre>
              </div>
            )}

            {!skillFormOpen ? (
              <Button
                size="sm"
                onClick={() => {
                  setSkillIdDraft("");
                  setSkillNameDraft("");
                  setSkillDescDraft("");
                  setSkillTagsDraft("");
                  setSkillBodyDraft("");
                  setSkillAdvancedOpen(false);
                  setSkillFormOpen(true);
                }}
              >
                <Plus size={13} aria-hidden="true" />
                {tPair(lang, "新建自定义技能", "New Custom Skill")}
              </Button>
            ) : (
              <div className="wb-skill-form">
                <div className="wb-toolbar-row" style={{ justifyContent: "space-between" }}>
                  <strong>{tPair(lang, "新建自定义技能", "Custom Skill")}</strong>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setSkillNameDraft(tPair(lang, "检查底鼓与军鼓对齐", "Check Kick & Snare Pocket"));
                      setSkillBodyDraft(
                        tPair(
                          lang,
                          "检查每一小节的底鼓（Kick）和军鼓（Snare）拍点是否整齐，如有切分或连音遗漏请列出小节号。",
                          "Check every bar for kick and snare alignment and list any bars with missing subdivisions or tuplets.",
                        ),
                      );
                    }}
                  >
                    {tPair(lang, "填入示例", "Use Example")}
                  </Button>
                </div>
                <label className="wb-form-label">
                  {tPair(lang, "技能名称", "Skill Name")}
                  <Input
                    type="text"
                    aria-label={tPair(lang, "技能名称", "Skill Name")}
                    placeholder={tPair(lang, "例如：检查底鼓与军鼓对齐", "e.g., Check kick & snare pocket")}
                    value={skillNameDraft}
                    onChange={(e) => setSkillNameDraft(e.target.value)}
                  />
                </label>
                <label className="wb-form-label">
                  {tPair(lang, "告诉 AI 怎么做", "Instructions for AI")}
                  <textarea
                    rows={4}
                    aria-label={tPair(lang, "技能正文", "Skill Body")}
                    placeholder={tPair(
                      lang,
                      "用普通话写出希望 AI 遵循的步骤，例如：每次分析前先检查连音与休止符。",
                      "Describe in plain words what the AI should check or do...",
                    )}
                    value={skillBodyDraft}
                    onChange={(e) => setSkillBodyDraft(e.target.value)}
                  />
                </label>
                <Button
                  size="xs"
                  variant="ghost"
                  style={{ alignSelf: "flex-start" }}
                  onClick={() => setSkillAdvancedOpen((v) => !v)}
                >
                  {skillAdvancedOpen ? <ChevronDown size={11} aria-hidden="true" /> : <ChevronRight size={11} aria-hidden="true" />}
                  {tPair(lang, "更多选项（ID、简介、标签）", "More options")}
                </Button>
                {skillAdvancedOpen && (
                  <>
                    <label className="wb-form-label">
                      {tPair(lang, "技能 ID", "Skill ID")}
                      <Input
                        type="text"
                        aria-label={tPair(lang, "技能 ID", "Skill ID")}
                        placeholder="my-custom-skill"
                        value={skillIdDraft}
                        onChange={(e) => setSkillIdDraft(e.target.value)}
                      />
                    </label>
                    <label className="wb-form-label">
                      {tPair(lang, "技能描述", "Skill Description")}
                      <Input
                        type="text"
                        aria-label={tPair(lang, "技能描述", "Skill Description")}
                        value={skillDescDraft}
                        onChange={(e) => setSkillDescDraft(e.target.value)}
                      />
                    </label>
                    <label className="wb-form-label">
                      {tPair(lang, "标签", "Skill Tags")}
                      <Input
                        type="text"
                        aria-label={tPair(lang, "标签", "Skill Tags")}
                        placeholder="groove, rock"
                        value={skillTagsDraft}
                        onChange={(e) => setSkillTagsDraft(e.target.value)}
                      />
                    </label>
                  </>
                )}
                <div className="wb-toolbar-row">
                  <Button variant="primary" size="sm" onClick={() => void handleSaveUserSkill()}>
                    {tPair(lang, "保存技能", "Save Skill")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={resetSkillForm}>
                    {tPair(lang, "取消", "Cancel")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </TabsContent>
        </div>
      </TabsRoot>
    </aside>
  );
};
