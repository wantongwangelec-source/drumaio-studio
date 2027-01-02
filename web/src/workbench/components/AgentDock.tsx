import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentDraft, AgentTask } from "../editor/levels";
import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Copy,
  History,
  Loader2,
  PanelRightClose,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  Wrench,
} from "lucide-react";
import { studioApi } from "../api/client";
import { tPair, type Lang } from "../i18n";
import { AI_CLI_PRESETS as CLI_PRESETS, formatCliPresetLabel } from "../utils/aiConfig";
import {
  Badge,
  Button,
  TabsContent,
  TabsList,
  TabsRoot,
  TabsTrigger,
  UiTooltip,
} from "../ui";
import { AIEndpointFields, validateOpenAiConfig } from "./AIConfigForm";
import { AgentMarkdown } from "./AgentMarkdown";
import { CliModelPicker } from "./CliModelPicker";
import { WheelSelect } from "./WheelSelect";
import { AgentUIOverlayStrip } from "./agent/AgentUIOverlayStrip";
import { McpSafetyTab } from "./agent/McpSafetyTab";
import { SkillsTab } from "./agent/SkillsTab";
import {
  countUnlockedTools,
  detectActivePreset,
  SKILL_CATEGORIES,
  SKILL_META,
  SKILL_PRESETS,
  skillCategoryOf,
} from "./agent/skillCatalog";
import {
  buildExternalMcpPrompt,
  copyTextToClipboard,
  DEFAULT_SETTINGS,
  estimateContextLimit,
  estimateTextTokens,
  formatCompactPayload,
  formatError,
  formatProviderPillLabel,
  formatProviderPillTooltip,
  formatRunStatusLabel,
  formatTokenCount,
  getDefaultBridge,
  HARD_DENY_FALLBACK,
  isSettingsConfigured,
  loadAgentSessions,
  makeRunId,
  makeSessionId,
  MUTABLE_APPROVAL_CATEGORIES,
  normalizeAgentSettings,
  notifySystem,
  saveAgentSessions,
  slugifySkillId,
  type AgentBridgeAPI,
  type AgentDockProps,
  type ChatSession,
  type ChatTurn,
  type DockTab,
  type ToolStep,
} from "./agent/helpers";
import type {
  AgentAuditEntry,
  AgentPolicyState,
  AgentPublicSettings,
  AgentSettingsPatch,
  CliUsageResult,
  DetectedLocalCli,
  McpStatus,
  PolicyDecision,
  SkillRecord,
  WorkspaceUIState,
} from "../ui-overlay/types";

export { buildExternalMcpPrompt, type AgentBridgeAPI, type AgentDockProps };

export const AgentDock: React.FC<AgentDockProps> = ({
  lang,
  bridge: bridgeProp,
  open,
  onToggleOpen,
  uiState: uiStateProp,
  onUIStateChanged,
  externalSettings,
  onSettingsChanged,
  externalDetectedClis,
  onRefreshClis,
  onSaveCliSettings,
  rightDockMode = "agent",
  onRightDockModeChange,
  checkBadgeCount = 0,
  checkPanel,
  task,
  onTaskStart,
  onTaskEnd,
  draft,
  onDraftTaken,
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
  const [settings, setSettings] = useState<AgentPublicSettings>(() =>
    externalSettings ? normalizeAgentSettings(externalSettings) : DEFAULT_SETTINGS,
  );
  const [endpointDraft, setEndpointDraft] = useState(() =>
    externalSettings ? (normalizeAgentSettings(externalSettings).endpoint ?? "") : "",
  );
  const [modelDraft, setModelDraft] = useState(() =>
    externalSettings ? (normalizeAgentSettings(externalSettings).model ?? "") : "",
  );
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [cliPresetDraft, setCliPresetDraft] = useState<AgentPublicSettings["cliPreset"]>(() =>
    externalSettings ? normalizeAgentSettings(externalSettings).cliPreset : "claude",
  );
  const [cliCommandDraft, setCliCommandDraft] = useState(() =>
    externalSettings ? (normalizeAgentSettings(externalSettings).cliCommand ?? "") : "",
  );
  const [cliArgsDraft, setCliArgsDraft] = useState(() =>
    externalSettings ? (normalizeAgentSettings(externalSettings).cliArgs ?? "") : "",
  );
  const [cliModelDraft, setCliModelDraft] = useState(() =>
    externalSettings ? (normalizeAgentSettings(externalSettings).cliModel ?? "") : "",
  );
  const [cliEffortDraft, setCliEffortDraft] = useState(() =>
    externalSettings ? (normalizeAgentSettings(externalSettings).cliEffort ?? "") : "",
  );
  const [detectedClis, setDetectedClis] = useState<DetectedLocalCli[]>(() => externalDetectedClis ?? []);
  const [cliModelLabels, setCliModelLabels] = useState<Record<string, string>>({});
  const [cliDefaultModels, setCliDefaultModels] = useState<Record<string, string>>({});
  const [cliContextWindows, setCliContextWindows] = useState<Record<string, number>>({});
  const [cliUsage, setCliUsage] = useState<CliUsageResult | null>(null);
  const [cliUsageLoading, setCliUsageLoading] = useState(false);
  const cliUsageReqRef = useRef(0);
  const loadCliUsageRef = useRef<(refresh?: boolean) => Promise<void>>(async () => {});
  const settingsRef = useRef<AgentPublicSettings>(settings);
  settingsRef.current = settings;
  const [settingsSavedNote, setSettingsSavedNote] = useState("");
  const [configExpanded, setConfigExpanded] = useState(false);
  const [cliAdvancedOpen, setCliAdvancedOpen] = useState(true);
  const [ctxPopoverOpen, setCtxPopoverOpen] = useState(false);
  const ctxPopoverRef = useRef<HTMLDivElement | null>(null);
  const ctxRingBtnRef = useRef<HTMLButtonElement | null>(null);

  const [promptText, setPromptText] = useState("");
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadAgentSessions());
  const [activeSessionId, setActiveSessionId] = useState<string>(() => makeSessionId());
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyBtnRef = useRef<HTMLButtonElement | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement | null>(null);
  const isCheckModeRef = useRef(false);
  const isOpenRef = useRef(true);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [expandedStepsByRun, setExpandedStepsByRun] = useState<Record<string, boolean>>({});
  const [expandedErrorByRun, setExpandedErrorByRun] = useState<Record<string, boolean>>({});
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const finalizedRunsRef = useRef<Set<string>>(new Set());
  const steeredRunsRef = useRef<Set<string>>(new Set());
  const activeRunIdRef = useRef<string | null>(null);
  activeRunIdRef.current = activeRunId;
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const stickToBottomRef = useRef(true);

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
  const [skillsPopoverOpen, setSkillsPopoverOpen] = useState(false);
  const skillsBtnRef = useRef<HTMLButtonElement>(null);
  const skillsPopoverRef = useRef<HTMLDivElement>(null);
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
    const normalized = normalizeAgentSettings(next);
    setSettings(normalized);
    setEndpointDraft(normalized.endpoint);
    setModelDraft(normalized.model);
    setCliPresetDraft(normalized.cliPreset);
    setCliCommandDraft(normalized.cliCommand);
    setCliArgsDraft(normalized.cliArgs);
    setCliModelDraft(normalized.cliModel ?? "");
    setCliEffortDraft(normalized.cliEffort ?? "");
    if (collapseIfReady) {
      setConfigExpanded(false);
    }
  }, []);

  // Initial load from bridge (or web API fallback for detected CLIs)
  useEffect(() => {
    let cancelled = false;

    if (!bridge) {
      if (!externalDetectedClis || externalDetectedClis.length === 0) {
        void studioApi
          .getAICliStatus()
          .then((status) => {
            if (!cancelled && Array.isArray(status?.detected)) {
              setDetectedClis(status.detected);
            }
          })
          .catch(() => {});
      }
      return () => {
        cancelled = true;
      };
    }

    const loadAll = async () => {
      try {
        if (bridge.readAgentSettings) {
          const s = await bridge.readAgentSettings();
          if (!cancelled) {
            syncSettings(s);
            onSettingsChanged?.(s);
          }
        }
        if (bridge.detectLocalClis) {
          const clis = await bridge.detectLocalClis();
          if (!cancelled) setDetectedClis(clis);
        } else if (!externalDetectedClis || externalDetectedClis.length === 0) {
          void studioApi
            .getAICliStatus()
            .then((status) => {
              if (!cancelled && Array.isArray(status?.detected)) {
                setDetectedClis(status.detected);
              }
            })
            .catch(() => {});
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
  }, [bridge, externalDetectedClis, onSettingsChanged, syncSettings, syncUIState, uiStateProp]);

  // Keep detected CLIs synced with App.tsx (crucial in web mode without Electron bridge)
  useEffect(() => {
    if (!externalDetectedClis) return;
    if (externalDetectedClis.length > 0 || !bridge?.detectLocalClis) {
      setDetectedClis(externalDetectedClis);
    }
  }, [bridge, externalDetectedClis]);

  // Keep Agent 工坊 synced when AI 扒谱 / Settings updates shared CLI settings
  useEffect(() => {
    if (!externalSettings) return;
    const merged = normalizeAgentSettings(externalSettings, settings);
    const same =
      settings.provider === merged.provider &&
      settings.cliPreset === merged.cliPreset &&
      settings.cliCommand === merged.cliCommand &&
      settings.cliArgs === merged.cliArgs &&
      settings.cliModel === merged.cliModel &&
      settings.cliEffort === merged.cliEffort &&
      settings.endpoint === merged.endpoint &&
      settings.model === merged.model &&
      settings.hasKey === merged.hasKey &&
      settings.mcpEnabled === merged.mcpEnabled &&
      settings.activeSkills.length === merged.activeSkills.length &&
      settings.activeSkills.every((s, i) => s === merged.activeSkills[i]);
    if (same) return;
    setSettings(merged);
    setCliPresetDraft(merged.cliPreset);
    setCliCommandDraft(merged.cliCommand);
    setCliArgsDraft(merged.cliArgs);
    setCliModelDraft(merged.cliModel ?? "");
    setCliEffortDraft(merged.cliEffort ?? "");
    setEndpointDraft(merged.endpoint);
    setModelDraft(merged.model);
  }, [externalSettings]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-align cliPresetDraft to an installed CLI (or custom) whenever detection updates
  useEffect(() => {
    if (detectedClis.length === 0) return;
    if (cliPresetDraft === "custom") return;
    const installed = detectedClis.some((cli) => cli.id === cliPresetDraft && cli.available);
    if (!installed) {
      const firstAvailable = detectedClis.find((cli) => cli.available);
      setCliPresetDraft(
        (firstAvailable?.id as AgentPublicSettings["cliPreset"] | undefined) ?? "custom",
      );
    }
  }, [detectedClis, cliPresetDraft]);

  // Auto-scroll conversation thread to bottom when new tokens/steps arrive
  useEffect(() => {
    const el = transcriptRef.current;
    if (!el || !stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [turns]);

  // Auto-resize composer textarea
  useEffect(() => {
    const ta = composerInputRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(Math.max(ta.scrollHeight, 36), 144)}px`;
  }, [promptText]);

  // Subscribe to streamed agent chat events
  useEffect(() => {
    if (!bridge?.onAgentEvent) return undefined;

    const updateTurn = (runId: string, updater: (turn: ChatTurn) => ChatTurn) => {
      setTurns((prev) => {
        const idx = prev.findIndex((t) => t.runId === runId);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = updater(copy[idx]);
          return copy;
        }
        const created = updater({
          id: `${runId}-turn`,
          runId,
          userText: "",
          assistantText: "",
          steps: [],
        });
        return [...prev, created];
      });
    };

    const unsubscribe = bridge.onAgentEvent((event) => {
      const runId = event.runId;
      if (steeredRunsRef.current.has(runId)) return;
      if (event.type === "status") {
        updateTurn(runId, (turn) => ({ ...turn, status: event.status || "" }));
        return;
      }

      if (event.type === "tool-call") {
        const toolName = event.tool || "tool";
        const argsText = formatCompactPayload(event.args);
        updateTurn(runId, (turn) => {
          if (event.callId && turn.steps.some((s) => s.callId === event.callId)) {
            return {
              ...turn,
              status: "calling-tool",
              steps: turn.steps.map((s) =>
                s.callId === event.callId ? { ...s, tool: toolName, argsText: argsText || s.argsText } : s,
              ),
            };
          }
          return {
            ...turn,
            status: "calling-tool",
            steps: [
              ...turn.steps,
              {
                id: `${runId}-step-${turn.steps.length}`,
                callId: event.callId,
                tool: toolName,
                argsText,
                status: "running",
              },
            ],
          };
        });
        return;
      }

      if (event.type === "tool-result") {
        const toolName = event.tool || "tool";
        const ok = event.ok !== false;
        const resultText = formatCompactPayload(ok ? event.result : event.error);
        updateTurn(runId, (turn) => {
          let matchedIdx = -1;
          if (event.callId) {
            matchedIdx = turn.steps.findIndex((s) => s.callId === event.callId);
          }
          if (matchedIdx < 0) {
            for (let i = turn.steps.length - 1; i >= 0; i--) {
              if (turn.steps[i].tool === toolName && turn.steps[i].status === "running") {
                matchedIdx = i;
                break;
              }
            }
          }
          if (matchedIdx >= 0) {
            const nextSteps = [...turn.steps];
            nextSteps[matchedIdx] = {
              ...nextSteps[matchedIdx],
              status: ok ? "done" : "error",
              resultText: resultText || nextSteps[matchedIdx].resultText,
            };
            return { ...turn, steps: nextSteps };
          }
          return {
            ...turn,
            steps: [
              ...turn.steps,
              {
                id: `${runId}-step-${turn.steps.length}`,
                callId: event.callId,
                tool: toolName,
                status: ok ? "done" : "error",
                resultText,
              },
            ],
          };
        });
        return;
      }

      if (event.type === "assistant-delta") {
        const chunk = event.text || "";
        if (!chunk) return;
        updateTurn(runId, (turn) => ({
          ...turn,
          assistantText: turn.assistantText + chunk,
        }));
        return;
      }

      if (event.type === "assistant-message") {
        const finalText = event.text || "";
        finalizedRunsRef.current.add(runId);
        updateTurn(runId, (turn) => ({
          ...turn,
          assistantText: finalText || turn.assistantText,
        }));
        return;
      }

      if (event.type === "error") {
        finalizedRunsRef.current.add(runId);
        const errMsg = event.error || tPair(lang, "Agent 执行失败", "Agent run failed");
        updateTurn(runId, (turn) => ({
          ...turn,
          status: "",
          error: errMsg,
          errorDetails: event.details || turn.errorDetails,
          steps: turn.steps.map((s) => (s.status === "running" ? { ...s, status: "error" } : s)),
        }));
        setActiveRunId((curr) => (curr === runId ? null : curr));
        if (typeof document !== "undefined" && (!document.hasFocus() || document.hidden || isCheckModeRef.current || !isOpenRef.current)) {
          notifySystem(tPair(lang, "Agent 执行失败", "Agent run failed"), errMsg, bridge);
        }
        return;
      }

      if (event.type === "done") {
        updateTurn(runId, (turn) => ({
          ...turn,
          status: "",
          steps: turn.steps.map((s) => (s.status === "running" ? { ...s, status: "done" } : s)),
        }));
        setActiveRunId((curr) => (curr === runId ? null : curr));
        const curSettings = settingsRef.current;
        if (
          curSettings.provider === "local-cli" &&
          (curSettings.cliPreset === "codex" || curSettings.cliPreset === "claude")
        ) {
          void loadCliUsageRef.current(true);
        }
        if (typeof document !== "undefined" && (!document.hasFocus() || document.hidden || isCheckModeRef.current || !isOpenRef.current)) {
          notifySystem(
            tPair(lang, "Agent 对话已完成", "Agent response ready"),
            tPair(lang, "点击回到 Drumaio Studio 查看结果。", "Return to Drumaio Studio to view the reply."),
            bridge,
          );
        }
      }
    });

    return () => {
      unsubscribe?.();
    };
  }, [bridge, lang]);

  const handleSaveSettings = async (overridePatch?: AgentSettingsPatch) => {
    if (!bridge?.writeAgentSettings) {
      const targetProvider = overridePatch?.provider ?? settings.provider;
      if (targetProvider !== "local-cli") return;
      const cliPatch: Pick<
        AgentSettingsPatch,
        "provider" | "cliPreset" | "cliCommand" | "cliArgs" | "cliModel" | "cliEffort"
      > = {
        provider: "local-cli",
        cliPreset: overridePatch?.cliPreset ?? cliPresetDraft,
        cliCommand: (overridePatch?.cliCommand ?? cliCommandDraft).trim(),
        cliArgs: overridePatch?.cliArgs ?? cliArgsDraft,
        cliModel: (overridePatch?.cliModel ?? cliModelDraft).trim(),
        cliEffort: overridePatch?.cliEffort ?? cliEffortDraft,
      };
      setDockError("");
      setSettingsSavedNote("");
      try {
        if (onSaveCliSettings) {
          const updated = await onSaveCliSettings(cliPatch);
          if (updated) {
            syncSettings(updated);
            onSettingsChanged?.(updated);
          }
        } else {
          const res = await studioApi.saveAICliConfig(cliPatch);
          if (Array.isArray(res?.detected)) setDetectedClis(res.detected);
          if (res?.agentConfig) {
            syncSettings(res.agentConfig);
            onSettingsChanged?.(res.agentConfig);
          }
        }
        setSettingsSavedNote(tPair(lang, "已保存", "Saved"));
        setConfigExpanded(false);
      } catch (err) {
        setDockError(formatError(err));
      }
      return;
    }
    setDockError("");
    setSettingsSavedNote("");
    try {
      let patch: AgentSettingsPatch;
      if (overridePatch) {
        patch = overridePatch;
      } else if (settings.provider === "openai-compatible") {
        const checked = validateOpenAiConfig(endpointDraft, modelDraft, lang);
        if (!checked.ok) {
          setDockError(checked.error);
          return;
        }
        patch = {
          provider: "openai-compatible",
          endpoint: checked.endpoint,
          model: checked.model,
          ...(apiKeyDraft ? { key: apiKeyDraft } : {}),
        };
      } else if (settings.provider === "local-cli") {
        patch = {
          provider: "local-cli",
          cliPreset: cliPresetDraft,
          cliCommand: cliCommandDraft.trim(),
          cliArgs: cliArgsDraft,
          cliModel: cliModelDraft.trim(),
          cliEffort: cliEffortDraft,
        };
      } else {
        patch = {
          provider: "external-mcp",
        };
      }

      const next = await bridge.writeAgentSettings(patch);
      syncSettings(next);
      onSettingsChanged?.(next);
      if (apiKeyDraft) setApiKeyDraft("");
      setSettingsSavedNote(tPair(lang, "已保存", "Saved"));
      setConfigExpanded(false);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleProviderChange = (nextProvider: AgentPublicSettings["provider"]) => {
    setSettings((prev) => ({ ...prev, provider: nextProvider }));
    setSettingsSavedNote("");
  };

  const handleApplySkillPreset = async (nextActive: string[]) => {
    if (!bridge?.writeAgentSettings) {
      setSettings((prev) => ({ ...prev, activeSkills: nextActive }));
      return;
    }
    setDockError("");
    try {
      const next = await bridge.writeAgentSettings({ activeSkills: nextActive });
      syncSettings(next);
      onSettingsChanged?.(next);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleToggleSkillActive = async (skillId: string) => {
    const exists = settings.activeSkills.includes(skillId);
    const nextActive = exists
      ? settings.activeSkills.filter((id) => id !== skillId)
      : [...settings.activeSkills, skillId];
    await handleApplySkillPreset(nextActive);
  };

  const handleRefreshClis = async () => {
    try {
      if (bridge?.detectLocalClis) {
        setDetectedClis(await bridge.detectLocalClis());
        return;
      }
      if (onRefreshClis) {
        const res = await onRefreshClis();
        if (Array.isArray(res)) setDetectedClis(res);
        return;
      }
      const status = await studioApi.getAICliStatus();
      if (Array.isArray(status?.detected)) setDetectedClis(status.detected);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleSendMessage = async (overrideText?: string, fresh = false): Promise<boolean> => {
    const text = (overrideText !== undefined ? overrideText : promptText).trim();
    if (!text) return false;
    if (settings.provider === "external-mcp") {
      if (fresh) {
        setDockError(tPair(lang, "外部 MCP 模式不能从这里启动。请改选 API 或本机 CLI，或在外部客户端里执行同名技能。", "External MCP mode cannot start work here. Choose the API or a local CLI, or run the same skill in your client."));
      }
      return false;
    }
    if (!bridge?.sendAgentMessage) {
      setConfigExpanded(false);
      setDockError(
        tPair(
          lang,
          "对话 Agent 需在 Electron 桌面端运行（负责本地 MCP 网关与加密密钥）；当前为浏览器开发预览，请使用桌面应用或 npm run dev 启动以体验完整对话。",
          "Chat Agent runs inside the Electron desktop app (local MCP gateway & encrypted keys). Browser preview cannot run Agent chats—use the desktop app or `npm run dev`.",
        ),
      );
      return false;
    }

    setDockError("");
    setConfigExpanded(false);
    stickToBottomRef.current = true;
    const prevRunId = activeRunIdRef.current;
    const runId = makeRunId();
    const history: Array<{ role: "user" | "assistant"; content: string }> = [];
    for (const turn of fresh ? [] : turns) {
      if (turn.userText) {
        history.push({ role: "user", content: turn.userText });
      }
      if (turn.assistantText) {
        history.push({ role: "assistant", content: turn.assistantText });
      }
    }

    if (prevRunId) {
      steeredRunsRef.current.add(prevRunId);
      finalizedRunsRef.current.add(prevRunId);
    }

    if (overrideText === undefined) {
      setPromptText("");
    }
    activeRunIdRef.current = runId;
    setActiveRunId(runId);
    setTurns((prev) => [
      ...prev.map((t) =>
        t.runId === prevRunId
          ? {
              ...t,
              status: "",
              steps: t.steps.map((s) => (s.status === "running" ? { ...s, status: "done" as const } : s)),
            }
          : t,
      ),
      {
        id: `${runId}-turn`,
        runId,
        userText: text,
        assistantText: "",
        steps: [],
        status: "running",
      },
    ]);

    try {
      if (prevRunId && bridge.cancelAgentRun) {
        await bridge.cancelAgentRun(prevRunId).catch(() => {});
        if (activeRunIdRef.current !== runId) return false;
      }
      const res = await bridge.sendAgentMessage({
        runId,
        text,
        history,
        modeOverride: settings.provider,
      });
      const resolvedRunId = res?.runId || runId;
      if (res?.text && !finalizedRunsRef.current.has(resolvedRunId)) {
        finalizedRunsRef.current.add(resolvedRunId);
        setTurns((prev) =>
          prev.map((t) =>
            t.runId === resolvedRunId || t.runId === runId
              ? { ...t, assistantText: res.text!, status: "" }
              : t,
          ),
        );
      }
      return true;
    } catch (err) {
      if (!finalizedRunsRef.current.has(runId)) {
        const rawErr = formatError(err);
        setTurns((prev) =>
          prev.map((t) =>
            t.runId === runId
              ? {
                  ...t,
                  status: "",
                  error: rawErr,
                  steps: t.steps.map((s) => (s.status === "running" ? { ...s, status: "error" } : s)),
                }
              : t,
          ),
        );
      }
      return false;
    } finally {
      setActiveRunId((curr) => (curr === runId ? null : curr));
    }
  };

  const startedTask = useRef("");
  useEffect(() => {
    // Wait for the stored provider, so work never starts with the default one.
    if (!task || startedTask.current === task.id || (bridge?.readAgentSettings && externalSettings === null)) return;
    startedTask.current = task.id;
    setActiveTab("chat");
    onTaskStart?.(task);
    void handleSendMessage(task.text, true).then((ok) => onTaskEnd?.(task, ok));
  });

  const takenDraft = useRef({ id: "", text: "" });
  useEffect(() => {
    if (!draft || takenDraft.current.id === draft.id) return;
    const previous = takenDraft.current.text;
    takenDraft.current = draft;
    setActiveTab("chat");
    setConfigExpanded(false);
    // Replace an earlier suggestion, but never what the user typed.
    setPromptText((typed) => (typed.trim() && typed !== previous ? `${typed.trimEnd()}\n\n${draft.text}` : draft.text));
    onDraftTaken?.();
    requestAnimationFrame(() => composerInputRef.current?.focus());
  }, [draft, onDraftTaken]);

  const handleCancelRun = async () => {
    if (!activeRunId || !bridge?.cancelAgentRun) return;
    try {
      await bridge.cancelAgentRun(activeRunId);
    } catch (err) {
      setDockError(formatError(err));
    }
  };

  const handleNewChat = () => {
    const cancelledId = activeRunId || activeRunIdRef.current;
    if (cancelledId) {
      // Ignore late stream events from the run being cancelled so it cannot resurrect in the fresh chat.
      steeredRunsRef.current.add(cancelledId);
      finalizedRunsRef.current.add(cancelledId);
      if (bridge?.cancelAgentRun) {
        void bridge.cancelAgentRun(cancelledId).catch(() => {});
      }
    }
    setTurns([]);
    setActiveSessionId(makeSessionId());
    setActiveRunId(null);
    setHistoryOpen(false);
    setDockError("");
    setExpandedStepsByRun({});
    setExpandedErrorByRun({});
    activeRunIdRef.current = null;
    composerInputRef.current?.focus();
  };

  // Persist non-empty conversations locally so users can browse and resume chat history.
  useEffect(() => {
    if (turns.length === 0) return;
    const firstUser = turns.find((t) => t.userText.trim())?.userText.trim() || "";
    const title = firstUser.replace(/\s+/g, " ").slice(0, 32) || tPair(lang, "未命名对话", "Untitled chat");
    const updatedAt = Date.now();
    setSessions((prev) => {
      const rest = prev.filter((s) => s.id !== activeSessionId);
      const next = [{ id: activeSessionId, title, updatedAt, turns }, ...rest].slice(0, 30);
      saveAgentSessions(next);
      return next;
    });
  }, [activeSessionId, lang, turns]);

  useEffect(() => {
    if (!skillsPopoverOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (skillsPopoverRef.current?.contains(target) || skillsBtnRef.current?.contains(target)) return;
      setSkillsPopoverOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setSkillsPopoverOpen(false);
        skillsBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [skillsPopoverOpen]);

  useEffect(() => {
    if (!historyOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (historyPopoverRef.current?.contains(target) || historyBtnRef.current?.contains(target)) return;
      setHistoryOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setHistoryOpen(false);
        historyBtnRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [historyOpen]);

  const handleSelectSession = (session: ChatSession) => {
    const cancelledId = activeRunId || activeRunIdRef.current;
    if (cancelledId) {
      steeredRunsRef.current.add(cancelledId);
      finalizedRunsRef.current.add(cancelledId);
      if (bridge?.cancelAgentRun) {
        void bridge.cancelAgentRun(cancelledId).catch(() => {});
      }
    }
    setActiveSessionId(session.id);
    setTurns(session.turns);
    setActiveRunId(null);
    setDockError("");
    setExpandedStepsByRun({});
    setExpandedErrorByRun({});
    activeRunIdRef.current = null;
    setHistoryOpen(false);
  };

  const handleDeleteSession = (sessionId: string) => {
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== sessionId);
      saveAgentSessions(next);
      return next;
    });
    if (sessionId === activeSessionId) {
      setTurns([]);
      setActiveSessionId(makeSessionId());
      setActiveRunId(null);
      activeRunIdRef.current = null;
    }
  };

  const handleCopyAssistant = async (turn: ChatTurn) => {
    if (!turn.assistantText) return;
    const ok = await copyTextToClipboard(turn.assistantText, bridge);
    if (ok) {
      setCopiedTurnId(turn.id);
      setTimeout(() => {
        setCopiedTurnId((curr) => (curr === turn.id ? null : curr));
      }, 1600);
    } else {
      setCopiedTurnId(null);
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const isImeComposing = composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229;
    if (e.key === "Enter" && !e.shiftKey && !isImeComposing) {
      e.preventDefault();
      if (settings.provider !== "external-mcp" && promptText.trim()) {
        void handleSendMessage();
      }
    }
  };

  const handlePickStarterPrompt = (prompt: string) => {
    setPromptText(prompt);
    composerInputRef.current?.focus();
  };

  const handleTranscriptScroll = () => {
    const el = transcriptRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distance < 72;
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
    const text = JSON.stringify(mcpStatus.clientConfig, null, 2);
    const ok = await copyTextToClipboard(text, bridge);
    if (ok) {
      setCopiedConfig(true);
      setTimeout(() => setCopiedConfig(false), 1800);
    } else {
      setCopiedConfig(false);
    }
  };

  const handleCopyMcpPrompt = async () => {
    if (!mcpStatus?.clientConfig) return;
    const ok = await copyTextToClipboard(buildExternalMcpPrompt(mcpStatus, lang), bridge);
    if (ok) {
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    } else {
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

  const permissionMode: "allow" | "ask" | "custom" = useMemo(() => {
    if (!policy?.rules) return "allow";
    const decisions = MUTABLE_APPROVAL_CATEGORIES.map((cat) => policy.rules[cat]);
    if (decisions.every((d) => d === "allow")) return "allow";
    if (decisions.every((d) => d === "ask")) return "ask";
    return "custom";
  }, [policy]);

  const handlePermissionModeChange = async (nextMode: string) => {
    if ((nextMode !== "allow" && nextMode !== "ask") || !bridge?.writeAgentPolicy) return;
    setDockError("");
    const rules = Object.fromEntries(
      MUTABLE_APPROVAL_CATEGORIES.map((cat) => [cat, nextMode]),
    ) as Record<string, PolicyDecision>;
    try {
      const next = await bridge.writeAgentPolicy({ rules });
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

  const [confirmDeleteSkillId, setConfirmDeleteSkillId] = useState<string | null>(null);
  const handleDeleteUserSkill = async (id: string) => {
    if (!bridge?.deleteUserSkill) return;
    if (confirmDeleteSkillId !== id) {
      setConfirmDeleteSkillId(id);
      return;
    }
    setConfirmDeleteSkillId(null);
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

  // Discover CLI model display names and default model so the composer pill shows the model immediately.
  useEffect(() => {
    if (settings.provider !== "local-cli") return;
    const preset = settings.cliPreset;
    const command = settings.cliCommand || "";
    let cancelled = false;
    const discover = async () => {
      try {
        const res = bridge?.discoverCliModels
          ? await bridge.discoverCliModels({ preset, command, refresh: false })
          : await studioApi.getAICliModels(preset, command, false);
        if (cancelled) return;
        const defaultId = typeof res?.defaultModel === "string" ? res.defaultModel.trim() : "";
        if (defaultId) {
          setCliDefaultModels((prev) => (prev[preset] === defaultId ? prev : { ...prev, [preset]: defaultId }));
        }
        if (!Array.isArray(res?.models)) return;
        setCliModelLabels((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const m of res.models) {
            if (m?.id && m?.label) {
              const key = `${preset}:${m.id}`;
              if (next[key] !== m.label) {
                next[key] = m.label;
                changed = true;
              }
            }
          }
          return changed ? next : prev;
        });
        setCliContextWindows((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const m of res.models) {
            if (m?.id && typeof m.contextWindow === "number" && Number.isFinite(m.contextWindow) && m.contextWindow > 0) {
              const key = `${preset}:${m.id}`;
              if (next[key] !== m.contextWindow) {
                next[key] = m.contextWindow;
                changed = true;
              }
            }
          }
          return changed ? next : prev;
        });
      } catch {
        // Fallback to raw model ID in the pill.
      }
    };
    void discover();
    return () => {
      cancelled = true;
    };
  }, [bridge, settings.cliCommand, settings.cliModel, settings.cliPreset, settings.provider]);

  const contextStats = useMemo(() => {
    const unlockedTools = countUnlockedTools(settings.activeSkills);
    // Measured against serialized desktop/tool-registry.cjs schemas (~208–220 tok/tool) + base prompt.
    const system = 500 + unlockedTools * 210;
    let messages = 0;
    let tools = 0;
    for (const turn of turns) {
      messages += estimateTextTokens(turn.userText) + estimateTextTokens(turn.assistantText);
      for (const step of turn.steps) {
        tools += estimateTextTokens(step.tool) + estimateTextTokens(step.argsText || "") + estimateTextTokens(step.resultText || "");
      }
    }
    const draft = estimateTextTokens(promptText);
    const activeSkillSet = new Set(settings.activeSkills);
    let skillTokens = 0;
    for (const skill of skills) {
      if (activeSkillSet.has(skill.id)) {
        skillTokens += estimateTextTokens(skill.name) + estimateTextTokens(skill.description);
      }
    }
    const total = system + messages + tools + draft + skillTokens;
    const activeCliModel = settings.cliModel?.trim() || cliDefaultModels[settings.cliPreset]?.trim() || "";
    const modelKey = `${settings.cliPreset}:${activeCliModel}`;
    const limit =
      settings.provider === "local-cli" && cliContextWindows[modelKey]
        ? cliContextWindows[modelKey]
        : estimateContextLimit(settings);
    const ratio = Math.min(1, total / Math.max(1, limit));
    const pct = Math.min(100, Math.round(ratio * 100));
    return { system, messages, tools, draft, skills: skillTokens, total, limit, ratio, pct };
  }, [cliContextWindows, cliDefaultModels, promptText, settings, skills, turns]);

  const loadCliUsage = useCallback(
    async (refresh = false) => {
      if (settings.provider !== "local-cli" || !bridge?.readCliUsage) return;
      const reqId = ++cliUsageReqRef.current;
      setCliUsageLoading(true);
      try {
        const res = await bridge.readCliUsage({
          preset: settings.cliPreset,
          command: settings.cliCommand || "",
          refresh,
        });
        if (cliUsageReqRef.current !== reqId) return;
        setCliUsage(res);
      } catch (err) {
        if (cliUsageReqRef.current !== reqId) return;
        setCliUsage({
          preset: settings.cliPreset,
          source: "none",
          windows: [],
          stats: [],
          error: formatError(err),
        });
      } finally {
        if (cliUsageReqRef.current === reqId) setCliUsageLoading(false);
      }
    },
    [bridge, settings.cliCommand, settings.cliPreset, settings.provider],
  );
  loadCliUsageRef.current = loadCliUsage;

  useEffect(() => {
    cliUsageReqRef.current += 1;
    setCliUsage(null);
    setCliUsageLoading(false);
  }, [settings.cliCommand, settings.cliPreset, settings.provider]);

  useEffect(() => {
    if (!ctxPopoverOpen || settings.provider !== "local-cli" || !bridge?.readCliUsage) return;
    // Always re-read instant local files (codex session snapshot / claude stats-cache) on open;
    // subprocess commands (agy usage, opencode stats) run only when triggered manually.
    if (settings.cliPreset !== "codex" && settings.cliPreset !== "claude") return;
    void loadCliUsage(true);
  }, [bridge?.readCliUsage, ctxPopoverOpen, loadCliUsage, settings.cliPreset, settings.provider]);

  useEffect(() => {
    if (!ctxPopoverOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtxPopoverOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (ctxPopoverRef.current?.contains(target) || ctxRingBtnRef.current?.contains(target)) return;
      setCtxPopoverOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [ctxPopoverOpen]);

  const hardDenyList = policy?.hardDeny ?? HARD_DENY_FALLBACK;

  const providerPillLabel = useMemo(
    () => formatProviderPillLabel(settings, lang, cliModelLabels, cliDefaultModels),
    [cliDefaultModels, cliModelLabels, settings, lang],
  );
  const providerPillTooltip = useMemo(
    () =>
      formatProviderPillTooltip(
        settings,
        lang,
        cliModelLabels,
        bridge?.writeAgentPolicy && settings.provider !== "external-mcp" ? permissionMode : undefined,
        cliDefaultModels,
      ),
    [bridge?.writeAgentPolicy, cliDefaultModels, cliModelLabels, permissionMode, settings, lang],
  );
  const availableClis = useMemo(
    () => detectedClis.filter((cli) => cli.available),
    [detectedClis],
  );
  const availableCliPresetOptions = useMemo(() => {
    const installedIds = new Set(availableClis.map((cli) => cli.id));
    return CLI_PRESETS.filter((preset) => preset === "custom" || installedIds.has(preset));
  }, [availableClis]);
  const activeCliDetected = useMemo(() => {
    if (settings.provider !== "local-cli") return true;
    if (settings.cliCommand.trim()) return true;
    if (detectedClis.length === 0) return true;
    const match = detectedClis.find((c) => c.id === settings.cliPreset);
    return match ? match.available : settings.cliPreset === "custom";
  }, [detectedClis, settings]);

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
  const hasCheckPanel = Boolean(onRightDockModeChange || checkPanel);
  const isCheckMode = hasCheckPanel && rightDockMode === "check";
  isCheckModeRef.current = isCheckMode;
  isOpenRef.current = isOpen;
  const providerReady = isSettingsConfigured(settings) && activeCliDetected;
  const showConfigPanel = configExpanded;
  const showCliAdvanced =
    cliAdvancedOpen || cliPresetDraft === "custom" || Boolean(cliCommandDraft.trim() || cliArgsDraft.trim());

  return (
    <aside className="wb-agent-dock" aria-label={isCheckMode ? tPair(lang, "校对清单", "Checklist") : tPair(lang, "Agent 面板", "Agent Dock")}>
      <div className="wb-agent-dock-head">
        {hasCheckPanel ? (
          <div className="wb-dock-mode-switch" role="tablist" aria-label={tPair(lang, "右侧栏模式", "Right sidebar mode")}>
            <button
              type="button"
              role="tab"
              aria-selected={!isCheckMode}
              className={`wb-dock-mode-btn${!isCheckMode ? " active" : ""}`}
              onClick={() => onRightDockModeChange?.("agent")}
            >
              <Bot size={13} aria-hidden="true" />
              <span>Agent</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isCheckMode}
              className={`wb-dock-mode-btn${isCheckMode ? " active" : ""}`}
              onClick={() => onRightDockModeChange?.("check")}
            >
              <ClipboardCheck size={13} aria-hidden="true" />
              <span>{tPair(lang, "校对清单", "Checklist")}</span>
              {checkBadgeCount > 0 && (
                <span className="wb-check-badge" aria-label={tPair(lang, `${checkBadgeCount} 项待处理`, `${checkBadgeCount} pending`)}>
                  {checkBadgeCount > 99 ? "99+" : checkBadgeCount}
                </span>
              )}
            </button>
          </div>
        ) : (
          <strong className="wb-agent-dock-title">
            <Bot size={14} aria-hidden="true" />
            {tPair(lang, "Agent 工作台", "Agent Dock")}
          </strong>
        )}
        <div className="wb-agent-dock-head-actions">
          {!isCheckMode && activeTab === "chat" && (
            <>
              <Button
                ref={historyBtnRef}
                size="icon"
                variant="ghost"
                title={tPair(lang, "历史对话", "Chat history")}
                aria-label={tPair(lang, "历史对话", "Chat history")}
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((v) => !v)}
              >
                <History size={14} strokeWidth={2} aria-hidden="true" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="wb-agent-new-chat-btn"
                title={tPair(lang, "新对话", "New Chat")}
                aria-label={tPair(lang, "新对话", "New Chat")}
                disabled={turns.length === 0 && !activeRunId}
                onClick={handleNewChat}
              >
                <SquarePen size={14} strokeWidth={2} aria-hidden="true" />
              </Button>
              {historyOpen && (
                <div
                  ref={historyPopoverRef}
                  className="wb-agent-history-popover"
                  role="dialog"
                  aria-label={tPair(lang, "历史对话", "Chat history")}
                >
                  <div className="wb-agent-history-head">
                    <strong>{tPair(lang, "历史对话", "Chat history")}</strong>
                    <span>{sessions.length}</span>
                  </div>
                  {sessions.length === 0 ? (
                    <p className="wb-note" style={{ margin: "6px 4px" }}>
                      {tPair(lang, "暂无历史对话", "No past conversations yet")}
                    </p>
                  ) : (
                    <ul className="wb-agent-history-list">
                      {sessions.map((session) => (
                        <li
                          key={session.id}
                          className={`wb-agent-history-item${session.id === activeSessionId ? " active" : ""}`}
                        >
                          <button
                            type="button"
                            className="wb-agent-history-select"
                            onClick={() => handleSelectSession(session)}
                          >
                            <span className="wb-agent-history-title">{session.title}</span>
                            <span className="wb-agent-history-meta">
                              {tPair(lang, `${session.turns.length} 轮`, `${session.turns.length} turn${session.turns.length === 1 ? "" : "s"}`)}
                              {" · "}
                              {new Date(session.updatedAt).toLocaleDateString(undefined, { month: "numeric", day: "numeric" })}
                              {" "}
                              {new Date(session.updatedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                            </span>
                          </button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={tPair(lang, `删除会话 ${session.title}`, `Delete chat ${session.title}`)}
                            title={tPair(lang, "删除会话", "Delete chat")}
                            onClick={() => handleDeleteSession(session.id)}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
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
      </div>

      {isCheckMode && checkPanel}

      <div
        className="wb-agent-dock-agent-wrap"
        hidden={isCheckMode}
        aria-hidden={isCheckMode || undefined}
        style={isCheckMode ? { display: "none" } : undefined}
      >
      <TabsRoot value={activeTab} onValueChange={(v) => setActiveTab(v as DockTab)}>
        <TabsList>
          <TabsTrigger value="chat">{tPair(lang, "对话 Agent", "Chat")}</TabsTrigger>
          <TabsTrigger value="mcp">{tPair(lang, "连接与权限", "Connect & Safety")}</TabsTrigger>
          <TabsTrigger value="skills">{tPair(lang, "技能", "Skills")}</TabsTrigger>
        </TabsList>

        {dockError && (
          <p className="wb-error" style={{ padding: "6px 12px 0", margin: 0 }}>
            {dockError}
          </p>
        )}

        <div className="wb-agent-dock-body">
          <TabsContent value="chat">
            <div className="wb-agent-chat-shell">
              {showConfigPanel ? (
                <div className="wb-agent-config-drawer">
                  <div className="wb-agent-config">
                    <div className="wb-toolbar-row" style={{ justifyContent: "space-between" }}>
                      <strong>{tPair(lang, "AI 服务配置", "AI Connection")}</strong>
                      <Button size="xs" variant="ghost" onClick={() => setConfigExpanded(false)}>
                        {tPair(lang, "收起", "Hide")}
                      </Button>
                    </div>
                    <div className="wb-form-label">
                      <span>{tPair(lang, "运行模式", "Provider")}</span>
                      <WheelSelect
                        id="agentDockProvider"
                        wide
                        ariaLabel={tPair(lang, "运行模式", "Provider")}
                        value={settings.provider}
                        options={[
                          {
                            value: "openai-compatible",
                            label: tPair(lang, "AI 接口 (API Key / 本地模型)", "AI API (Key / Local LLM)"),
                          },
                          {
                            value: "local-cli",
                            label: tPair(lang, "本机 AI 工具 (CLI)", "Local AI Tool (CLI)"),
                          },
                          {
                            value: "external-mcp",
                            label: tPair(lang, "仅外部 AI 接入 (MCP)", "External AI Only (MCP)"),
                          },
                        ]}
                        onChange={(v) =>
                          handleProviderChange(v as AgentPublicSettings["provider"])
                        }
                      />
                    </div>

                    {settings.provider === "openai-compatible" && (
                      <AIEndpointFields
                        lang={lang}
                        note={tPair(
                          lang,
                          "密钥由 Electron 主进程加密保存，绝不会写入鼓谱文件或传回界面。",
                          "API keys stay encrypted in Electron Main and never leave for score files.",
                        )}
                        endpoint={endpointDraft}
                        model={modelDraft}
                        apiKey={apiKeyDraft}
                        endpointPlaceholder="https://api.openai.com/v1/chat/completions"
                        modelPlaceholder="gpt-4o-mini"
                        keyPlaceholder={
                          settings.hasKey
                            ? tPair(lang, "留空保持现有密钥", "Leave blank to keep saved key")
                            : ""
                        }
                        hasSavedKey={settings.hasKey}
                        onChangeEndpoint={setEndpointDraft}
                        onChangeModel={setModelDraft}
                        onChangeApiKey={setApiKeyDraft}
                      />
                    )}

                    {settings.provider === "local-cli" && (
                      <>
                        <div className="wb-toolbar-row" style={{ justifyContent: "space-between" }}>
                          <span className="wb-note" style={{ margin: 0 }}>
                            {tPair(lang, "已检测本机 CLI（点击可快速选择）", "Detected Local CLIs (click to select)")}
                          </span>
                          <Button size="xs" onClick={() => void handleRefreshClis()}>
                            <RefreshCw size={11} aria-hidden="true" />
                            {tPair(lang, "刷新", "Refresh")}
                          </Button>
                        </div>
                        {availableClis.length > 0 ? (
                          <div className="wb-cli-list">
                            {availableClis.map((cli) => {
                              const selected = cliPresetDraft === cli.id;
                              const tooltipText = cli.command
                                ? tPair(lang, `可用 · ${cli.command}`, `Available · ${cli.command}`)
                                : tPair(lang, "可用", "Available");
                              return (
                                <UiTooltip key={cli.id} content={tooltipText}>
                                  <button
                                    type="button"
                                    className={`wb-cli-chip available${selected ? " selected" : ""}`}
                                    onClick={() => {
                                      const nextPreset = cli.id as AgentPublicSettings["cliPreset"];
                                      if (nextPreset !== cliPresetDraft) {
                                        setCliModelDraft("");
                                        setCliEffortDraft("");
                                      }
                                      setCliPresetDraft(nextPreset);
                                    }}
                                  >
                                    <span className="wb-agent-dot ready" aria-hidden="true" />
                                    <span>{cli.id}</span>
                                  </button>
                                </UiTooltip>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="wb-note" style={{ margin: 0 }}>
                            {tPair(
                              lang,
                              "暂未检测到已安装的本地 CLI，可点击“刷新”重试，或在下方选择自定义 CLI。",
                              "No installed local CLIs detected. Click Refresh or choose Custom CLI below.",
                            )}
                          </p>
                        )}
                        <p className="wb-note" style={{ margin: 0 }}>
                          {tPair(
                            lang,
                            "已自动接入 Drumaio MCP 权限网关：读取鼓谱自动放行，修改/保存仍由客户端弹窗确认。",
                            "Connected via Drumaio's policy-gated MCP server: reads run automatically; score edits still prompt for approval.",
                          )}
                        </p>
                        <div className="wb-form-label">
                          <span>{tPair(lang, "CLI 预设", "CLI Preset")}</span>
                          <WheelSelect
                            id="agentDockCliPreset"
                            wide
                            ariaLabel={tPair(lang, "CLI 预设", "CLI Preset")}
                            value={
                              availableCliPresetOptions.includes(cliPresetDraft)
                                ? cliPresetDraft
                                : (availableCliPresetOptions[0] ?? "custom")
                            }
                            options={availableCliPresetOptions.map((preset) => ({
                              value: preset,
                              label: preset,
                            }))}
                            onChange={(v) => {
                              setCliPresetDraft(v as AgentPublicSettings["cliPreset"]);
                              setCliModelDraft("");
                              setCliEffortDraft("");
                            }}
                          />
                        </div>
                        <CliModelPicker
                          lang={lang}
                          compact
                          idPrefix="agentDockCli"
                          preset={cliPresetDraft}
                          command={cliCommandDraft}
                          cliModel={cliModelDraft}
                          cliEffort={cliEffortDraft}
                          onChangeModel={setCliModelDraft}
                          onChangeEffort={setCliEffortDraft}
                          discoverModels={bridge?.discoverCliModels}
                        />
                        <Button
                          size="xs"
                          variant="ghost"
                          style={{ alignSelf: "flex-start" }}
                          onClick={() => setCliAdvancedOpen((v) => !v)}
                        >
                          {showCliAdvanced ? (
                            <ChevronDown size={11} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={11} aria-hidden="true" />
                          )}
                          {tPair(lang, "高级选项（自定义命令 / 参数）", "Advanced (custom command / args)")}
                        </Button>
                        {showCliAdvanced && (
                          <>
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
                          </>
                        )}
                      </>
                    )}

                    {settings.provider === "external-mcp" && (
                      <>
                        <p className="wb-note">
                          {tPair(
                            lang,
                            "当前模式仅开放本地接入，请在“连接与权限”标签页复制客户端配置或一键 Prompt 给外部 AI 工具使用。",
                            "External MCP Only mode does not run in-app chat. Copy the client snippet or prompt in Connect & Safety for your external AI tool.",
                          )}
                        </p>
                        <div className="wb-toolbar-row">
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              void handleSaveSettings({ provider: "external-mcp" });
                              setConfigExpanded(false);
                              setActiveTab("mcp");
                            }}
                          >
                            {tPair(lang, "前往连接与权限", "Open Connect & Safety")}
                            <ArrowRight size={12} aria-hidden="true" />
                          </Button>
                          <Button size="sm" onClick={() => void handleSaveSettings({ provider: "external-mcp" })}>
                            {tPair(lang, "保存配置", "Save Settings")}
                          </Button>
                        </div>
                      </>
                    )}

                    {settings.provider !== "external-mcp" && bridge?.writeAgentPolicy && (
                      <div className="wb-form-label wb-agent-config-perm">
                        <span>{tPair(lang, "Agent 权限", "Agent Permission")}</span>
                        <WheelSelect
                          id="agentDockPermission"
                          wide
                          className="wb-agent-perm-select"
                          ariaLabel={tPair(lang, "Agent 权限", "Agent Permission")}
                          title={tPair(
                            lang,
                            "控制 AI 修改鼓谱、保存或删除前是否询问（密钥、系统命令等始终锁定禁止）",
                            "Control whether AI asks before editing or saving (secrets, shell, updater stay blocked)",
                          )}
                          value={permissionMode}
                          options={[
                            { value: "allow", label: tPair(lang, "始终允许", "Always Allow") },
                            { value: "ask", label: tPair(lang, "每次询问", "Ask Each Time") },
                            ...(permissionMode === "custom"
                              ? [{ value: "custom", label: tPair(lang, "自定义", "Custom") }]
                              : []),
                          ]}
                          onChange={(v) => void handlePermissionModeChange(v)}
                        />
                      </div>
                    )}

                    {settings.provider !== "external-mcp" && (
                      <div className="wb-toolbar-row wb-agent-config-save-row">
                        <Button variant="primary" size="sm" onClick={() => void handleSaveSettings()}>
                          {tPair(lang, "保存配置", "Save Settings")}
                        </Button>
                        {settings.provider === "openai-compatible" && settings.hasKey && (
                          <Button variant="danger" size="sm" onClick={() => void handleSaveSettings({ clearKey: true })}>
                            {tPair(lang, "清除密钥", "Clear Key")}
                          </Button>
                        )}
                        {settingsSavedNote && <Badge variant="ok">{settingsSavedNote}</Badge>}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {uiState && (
                    <AgentUIOverlayStrip
                      lang={lang}
                      uiState={uiState}
                      showUiHistory={showUiHistory}
                      onToggleHistory={() => setShowUiHistory((v) => !v)}
                      onResetUI={() => void handleResetUI()}
                      onRollback={(rev) => void handleRollback(rev)}
                    />
                  )}

              <div
                ref={transcriptRef}
                className="wb-agent-transcript"
                aria-live="polite"
                onScroll={handleTranscriptScroll}
              >
                {turns.length === 0 ? (
                  settings.provider === "external-mcp" ? (
                    <div className="wb-agent-empty">
                      <div className="wb-agent-empty-icon" aria-hidden="true">
                        <Wrench size={18} />
                      </div>
                      <div className="wb-agent-empty-title">
                        {tPair(lang, "已切换为仅外部 MCP 模式", "External MCP Only Mode")}
                      </div>
                      <p className="wb-agent-empty-sub">
                        {tPair(
                          lang,
                          "本模式下由外部 AI 客户端（如 Claude Code、Codex、Cursor）通过 MCP 直接读写当前鼓谱，可在下方快速跳转连接配置。",
                          "Use external AI clients (Claude Code, Codex, Cursor, etc.) via MCP to inspect and edit your score. Jump to Connect & Safety below.",
                        )}
                      </p>
                    </div>
                  ) : (
                    <div className="wb-agent-empty">
                      <div className="wb-agent-empty-icon" aria-hidden="true">
                        <Sparkles size={18} />
                      </div>
                      <div className="wb-agent-empty-title">
                        {tPair(lang, "有什么我可以帮你的？", "How can I help with your score?")}
                      </div>
                      <p className="wb-agent-empty-sub">
                        {tPair(
                          lang,
                          "试试这样问我 — 可读取当前鼓谱、检查连音或直接定制工作台",
                          "Try asking — inspect grooves, edit bars, or customize the workbench",
                        )}
                      </p>
                      <div className="wb-agent-starter-list">
                        {[
                          {
                            label: tPair(lang, "校对当前小节有没有问题", "Check the selected bar"),
                            prompt: tPair(
                              lang,
                              "先调用 get_workbench_state 找到当前选中的小节（若未选中请先问我），再用 get_song、check_score 和可用的证据（如 get_bar_images、get_bar_evidence 或 get_song_media_excerpt）逐拍核对这一小节有没有漏音、多音、错鼓件、连音或手脚冲突，先列出问题和修改建议（别直接改动）。",
                              "Call get_workbench_state to find the selected bar (ask me if none is selected), then use get_song, check_score, and available evidence (get_bar_images, get_bar_evidence, or get_song_media_excerpt) to check beat by beat for missing, extra, or misassigned strokes, tuplet issues, and limb conflicts. Report findings and suggestions before editing.",
                            ),
                          },
                          {
                            label: tPair(lang, "校对整首曲子有没有问题", "Check the whole song"),
                            prompt: tPair(
                              lang,
                              "先调用 get_workbench_state、get_song(source: \"live\") 和 check_score，如果有音频/分轨再配合 compare_score_audio，从头到尾检查整首曲子的拍号、速度、连音、重复规律、过门落点、可演奏性与疑点音符。按小节范围汇报问题和建议，不要自动添加段落标记或换行分段，也先别直接改动。",
                              "Call get_workbench_state, get_song(source: \"live\"), and check_score (plus compare_score_audio if audio/stems exist) to review the whole song for meter, tempo, tuplets, repeats, fills, playability, and disputed strokes. Report findings by bar range; do not add section marks or system breaks, and do not edit yet.",
                            ),
                          },
                          {
                            label: tPair(lang, "检查当前鼓谱可演奏性", "Check score playability"),
                            prompt: tPair(
                              lang,
                              "先调用 get_workbench_state 和 check_score，检查当前鼓谱是否存在手脚冲突、过快或打不了的地方，并列出具体小节和修复建议（先别直接改动）。",
                              "Call get_workbench_state and check_score to find limb conflicts or unplayable spots, and list affected bars with suggested fixes without editing yet.",
                            ),
                          },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            className="wb-agent-starter-card"
                            onClick={() => handlePickStarterPrompt(preset.prompt)}
                          >
                            <span>{preset.label}</span>
                            <ArrowUp size={12} className="wb-agent-starter-arrow" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                ) : (
                  <div className="wb-agent-turns">
                    {turns.map((turn) => {
                      const isActiveTurn = activeRunId === turn.runId;
                      const stepsExpanded = Boolean(expandedStepsByRun[turn.runId]);
                      const errorExpanded = Boolean(expandedErrorByRun[turn.runId]);
                      const runningStep = turn.steps.find((s) => s.status === "running");
                      const hasFailedStep = turn.steps.some((s) => s.status === "error");
                      const stepCount = turn.steps.length;
                      const firstToolName = turn.steps[0]?.tool || "";
                      const stepsSummaryLabel = runningStep
                        ? tPair(lang, `正在调用 ${runningStep.tool}…`, `Running ${runningStep.tool}…`)
                        : stepCount === 1
                          ? tPair(lang, `已调用 1 个工具 · ${firstToolName}`, `Used 1 tool · ${firstToolName}`)
                          : tPair(
                              lang,
                              `已调用 ${stepCount} 个工具 · ${firstToolName} 等`,
                              `Used ${stepCount} tools · ${firstToolName}`,
                            );

                      return (
                        <div key={turn.id} className="wb-agent-turn">
                          {turn.userText && (
                            <div className="wb-agent-turn-user-row">
                              <div className="wb-agent-turn-user">{turn.userText}</div>
                            </div>
                          )}

                          <div className="wb-agent-turn-assistant">
                            {stepCount > 0 ? (
                              <div className={`wb-agent-steps${hasFailedStep ? " has-error" : ""}`}>
                                <button
                                  type="button"
                                  className="wb-agent-steps-toggle"
                                  aria-expanded={stepsExpanded}
                                  onClick={() =>
                                    setExpandedStepsByRun((prev) => ({
                                      ...prev,
                                      [turn.runId]: !prev[turn.runId],
                                    }))
                                  }
                                >
                                  {runningStep ? (
                                    <Loader2 size={12} className="wb-spin" aria-hidden="true" />
                                  ) : hasFailedStep ? (
                                    <AlertCircle size={12} className="wb-agent-step-icon-err" aria-hidden="true" />
                                  ) : (
                                    <Wrench size={12} className="wb-agent-step-icon-ok" aria-hidden="true" />
                                  )}
                                  <span className="wb-agent-steps-summary">{stepsSummaryLabel}</span>
                                  {stepsExpanded ? (
                                    <ChevronDown size={12} aria-hidden="true" />
                                  ) : (
                                    <ChevronRight size={12} aria-hidden="true" />
                                  )}
                                </button>
                                {stepsExpanded && (
                                  <div className="wb-agent-steps-list">
                                    {turn.steps.map((step) => (
                                      <div key={step.id} className={`wb-agent-step-row ${step.status}`}>
                                        <div className="wb-agent-step-head">
                                          {step.status === "running" ? (
                                            <Loader2 size={11} className="wb-spin" aria-hidden="true" />
                                          ) : step.status === "error" ? (
                                            <AlertCircle size={11} className="wb-agent-step-icon-err" aria-hidden="true" />
                                          ) : (
                                            <Check size={11} className="wb-agent-step-icon-ok" aria-hidden="true" />
                                          )}
                                          <code className="wb-agent-step-tool">{step.tool}</code>
                                        </div>
                                        {step.argsText && (
                                          <pre className="wb-agent-step-payload">{step.argsText}</pre>
                                        )}
                                        {step.resultText && (
                                          <pre className="wb-agent-step-payload result">{step.resultText}</pre>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ) : (
                              isActiveTurn && !turn.assistantText && !turn.error && (
                                <div className="wb-agent-live-status">
                                  <Loader2 size={12} className="wb-spin" aria-hidden="true" />
                                  <span>{formatRunStatusLabel(turn.status || "running", lang)}</span>
                                </div>
                              )
                            )}

                            {isActiveTurn && !runningStep && !turn.assistantText && !turn.error && stepCount > 0 && (
                              <div className="wb-agent-live-status">
                                <Loader2 size={12} className="wb-spin" aria-hidden="true" />
                                <span>{formatRunStatusLabel(turn.status || "running", lang)}</span>
                              </div>
                            )}

                            {turn.assistantText && (
                              <AgentMarkdown
                                text={turn.assistantText}
                                lang={lang}
                                isStreaming={isActiveTurn}
                              />
                            )}

                            {!isActiveTurn && turn.assistantText && (
                              <div className="wb-agent-turn-actions">
                                <button
                                  type="button"
                                  className="wb-agent-icon-action"
                                  aria-label={tPair(lang, "复制回复", "Copy message")}
                                  title={tPair(lang, "复制回复", "Copy message")}
                                  onClick={() => void handleCopyAssistant(turn)}
                                >
                                  {copiedTurnId === turn.id ? (
                                    <Check size={12} aria-hidden="true" />
                                  ) : (
                                    <Copy size={12} aria-hidden="true" />
                                  )}
                                  <span>
                                    {copiedTurnId === turn.id
                                      ? tPair(lang, "已复制", "Copied")
                                      : tPair(lang, "复制", "Copy")}
                                  </span>
                                </button>
                              </div>
                            )}

                            {turn.error && (
                              <div className="wb-agent-error-card" role="alert">
                                <div className="wb-agent-error-head">
                                  <AlertCircle size={13} aria-hidden="true" />
                                  <span className="wb-agent-error-text">{turn.error}</span>
                                </div>
                                <div className="wb-agent-error-actions">
                                  {turn.userText && !activeRunId && (
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      onClick={() => void handleSendMessage(turn.userText)}
                                    >
                                      <RotateCcw size={11} aria-hidden="true" />
                                      {tPair(lang, "重试", "Retry")}
                                    </Button>
                                  )}
                                  {turn.errorDetails && (
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      onClick={() =>
                                        setExpandedErrorByRun((prev) => ({
                                          ...prev,
                                          [turn.runId]: !prev[turn.runId],
                                        }))
                                      }
                                    >
                                      {errorExpanded ? (
                                        <ChevronDown size={11} aria-hidden="true" />
                                      ) : (
                                        <ChevronRight size={11} aria-hidden="true" />
                                      )}
                                      {tPair(lang, "详情", "Details")}
                                    </Button>
                                  )}
                                </div>
                                {errorExpanded && turn.errorDetails && (
                                  <pre className="wb-agent-error-details">{turn.errorDetails}</pre>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
                </>
              )}

              <div className="wb-agent-composer-wrap">
                {skillsPopoverOpen && (() => {
                  const activePresetId = detectActivePreset(settings.activeSkills);
                  const unlockedToolCount = countUnlockedTools(settings.activeSkills);
                  const grouped = SKILL_CATEGORIES.map((cat) => ({
                    cat,
                    items: skills.filter((s) => skillCategoryOf(s.id, s.origin) === cat.id),
                  })).filter((g) => g.items.length > 0);
                  return (
                    <div
                      ref={skillsPopoverRef}
                      className="wb-agent-skills-popover"
                      role="dialog"
                      aria-label={tPair(lang, "技能与工具档位", "Skills & tool tier")}
                    >
                      <div className="wb-agent-ctx-head">
                        <strong>{tPair(lang, "技能与工具档位", "Skills & tool tier")}</strong>
                        <Badge>{tPair(lang, `${unlockedToolCount} 工具`, `${unlockedToolCount} tools`)}</Badge>
                      </div>
                      <div className="wb-skill-presets" role="group" aria-label={tPair(lang, "快速档位预设", "Quick tier presets")}>
                        {SKILL_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            className={`wb-skill-preset-btn${activePresetId === preset.id ? " active" : ""}`}
                            title={tPair(lang, preset.descZh, preset.descEn)}
                            onClick={() => void handleApplySkillPreset(preset.skills)}
                          >
                            <strong>{tPair(lang, preset.zh, preset.en)}</strong>
                            <span>{tPair(lang, `${preset.skills.length} 技能`, `${preset.skills.length}`)}</span>
                          </button>
                        ))}
                      </div>
                      <div className="wb-skill-popover-scroll">
                        {grouped.map(({ cat, items }) => (
                          <div key={cat.id} className="wb-skill-cat-group">
                            <div className="wb-skill-cat-title">{tPair(lang, cat.zh, cat.en)}</div>
                            {items.map((skill) => {
                              const checked = settings.activeSkills.includes(skill.id);
                              const toolDelta = SKILL_META[skill.id]?.unlocksTools.length ?? 0;
                              return (
                                <label key={skill.id} className="wb-skill-check-row" title={skill.description}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => void handleToggleSkillActive(skill.id)}
                                  />
                                  <span className="wb-skill-check-name">{skill.name}</span>
                                  {toolDelta > 0 && (
                                    <span className="wb-skill-check-meta">+{toolDelta}</span>
                                  )}
                                </label>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                      <div className="wb-skill-popover-foot">
                        <span className="wb-note">
                          {tPair(lang, "强模型推荐极简；弱/无多模态可选完整", "Minimal for strong models; Full for ML helpers")}
                        </span>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            setSkillsPopoverOpen(false);
                            setActiveTab("skills");
                          }}
                        >
                          {tPair(lang, "管理技能", "Manage")}
                        </Button>
                      </div>
                    </div>
                  );
                })()}
                {ctxPopoverOpen && settings.provider !== "external-mcp" && (
                  <div
                    ref={ctxPopoverRef}
                    className="wb-agent-ctx-popover"
                    role="dialog"
                    aria-label={tPair(lang, "上下文窗口与订阅余额", "Context window & subscription balance")}
                  >
                    <div className="wb-agent-ctx-section">
                      <div className="wb-agent-ctx-head">
                        <strong>{tPair(lang, "上下文窗口（估算）", "Context window (est.)")}</strong>
                        <Badge variant={contextStats.pct >= 85 ? "warn" : "default"}>
                          {contextStats.pct}%
                        </Badge>
                      </div>
                      <div className="wb-agent-ctx-bar" aria-hidden="true">
                        <div
                          className={`wb-agent-ctx-bar-fill${contextStats.pct >= 85 ? " danger" : contextStats.pct >= 60 ? " warn" : ""}`}
                          style={{ width: `${Math.max(contextStats.total > 0 ? 2 : 0, contextStats.pct)}%` }}
                        />
                      </div>
                      <div className="wb-agent-ctx-total">
                        ~{formatTokenCount(contextStats.total)} / {formatTokenCount(contextStats.limit)} tokens
                      </div>
                      <div className="wb-agent-ctx-grid">
                        <span>{tPair(lang, "系统与工具", "System & tools")}</span>
                        <span>~{formatTokenCount(contextStats.system)}</span>
                        <span>{tPair(lang, "对话历史", "Messages")}</span>
                        <span>~{formatTokenCount(contextStats.messages)}</span>
                        <span>{tPair(lang, "工具记录", "Tools")}</span>
                        <span>~{formatTokenCount(contextStats.tools)}</span>
                        <span>{tPair(lang, "当前草稿", "Draft")}</span>
                        <span>~{formatTokenCount(contextStats.draft)}</span>
                        <span>{tPair(lang, "已启用技能", "Active skills")}</span>
                        <span>~{formatTokenCount(contextStats.skills)}</span>
                      </div>
                    </div>
                    <div className="wb-agent-ctx-section wb-agent-ctx-balance">
                      <div className="wb-agent-ctx-head">
                        <strong>{tPair(lang, "CLI 订阅余额 / 配额", "CLI subscription / quota")}</strong>
                        <div className="wb-agent-ctx-head-right">
                          {cliUsage?.plan && <Badge variant="ok">{cliUsage.plan}</Badge>}
                          <Badge>
                            {settings.provider === "local-cli"
                              ? formatCliPresetLabel(settings.cliPreset, lang)
                              : "API"}
                          </Badge>
                          {settings.provider === "local-cli" && bridge?.readCliUsage && (
                            <button
                              type="button"
                              className="wb-agent-ctx-refresh"
                              aria-label={tPair(lang, "刷新余额", "Refresh quota")}
                              title={tPair(lang, "刷新余额 / 配额", "Refresh quota")}
                              disabled={cliUsageLoading}
                              onClick={() => void loadCliUsage(true)}
                            >
                              <RefreshCw size={11} className={cliUsageLoading ? "wb-spin" : undefined} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                      {settings.provider !== "local-cli" ? (
                        <p className="wb-note" style={{ margin: 0 }}>
                          {tPair(
                            lang,
                            "OpenAI 兼容接口无统一余额查询协议，请前往服务商控制台查看。",
                            "OpenAI-compatible APIs do not provide a unified balance endpoint. Check your provider console.",
                          )}
                        </p>
                      ) : cliUsageLoading && !cliUsage ? (
                        <p className="wb-note" style={{ margin: 0 }}>
                          {tPair(lang, "正在读取配额…", "Checking quota…")}
                        </p>
                      ) : !cliUsage && (settings.cliPreset === "agy" || settings.cliPreset === "opencode") && bridge?.readCliUsage ? (
                        <div className="wb-toolbar-row" style={{ justifyContent: "space-between" }}>
                          <span className="wb-note" style={{ margin: 0 }}>
                            {settings.cliPreset === "agy"
                              ? tPair(lang, "手动调用 agy usage 查询（不消耗 token）", "Manual agy usage lookup (no tokens)")
                              : tPair(lang, "手动调用 opencode stats 查询（不消耗 token）", "Manual opencode stats lookup (no tokens)")}
                          </span>
                          <Button size="xs" onClick={() => void loadCliUsage(true)}>
                            {tPair(lang, "查询", "Query")}
                          </Button>
                        </div>
                      ) : cliUsage && cliUsage.windows.length > 0 ? (
                        <div className="wb-agent-quota-list">
                          {cliUsage.windows.map((win, idx) => {
                            const resetLabel = win.resetsAt
                              ? (() => {
                                  const d = new Date(win.resetsAt);
                                  return Number.isNaN(d.getTime())
                                    ? win.resetsAt
                                    : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
                                })()
                              : "";
                            const lowTone =
                              win.remainingPercent <= 15 ? "danger" : win.remainingPercent <= 35 ? "warn" : "";
                            return (
                              <div key={`${win.group || ""}-${win.label}-${idx}`} className="wb-agent-quota-row">
                                <div className="wb-agent-quota-meta">
                                  <span>
                                    {win.group ? `${win.group} · ` : ""}
                                    {win.label}
                                    {resetLabel ? ` (${resetLabel})` : ""}
                                  </span>
                                  <span>{tPair(lang, `剩 ${win.remainingPercent}%`, `${win.remainingPercent}% left`)}</span>
                                </div>
                                <div className="wb-agent-ctx-bar" aria-hidden="true">
                                  <div
                                    className={`wb-agent-ctx-bar-fill${lowTone ? ` ${lowTone}` : ""}`}
                                    style={{ width: `${win.remainingPercent}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                          {cliUsage.credits && (
                            <div className="wb-agent-ctx-grid">
                              <span>{tPair(lang, "额外额度", "Credits")}</span>
                              <span>{cliUsage.credits}</span>
                            </div>
                          )}
                          {cliUsage.source === "session" && cliUsage.updatedAt && (
                            <p className="wb-note" style={{ margin: 0 }}>
                              {(() => {
                                const d = new Date(cliUsage.updatedAt);
                                const ts = Number.isNaN(d.getTime())
                                  ? cliUsage.updatedAt
                                  : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
                                return tPair(lang, `来自本地会话快照 (${ts})`, `From local session snapshot (${ts})`);
                              })()}
                            </p>
                          )}
                        </div>
                      ) : cliUsage && cliUsage.stats.length > 0 ? (
                        <>
                          <div className="wb-agent-ctx-grid">
                            {cliUsage.stats.map((st) => (
                              <React.Fragment key={st.label}>
                                <span>{st.label}</span>
                                <span>{st.value}</span>
                              </React.Fragment>
                            ))}
                          </div>
                          <p className="wb-note" style={{ margin: 0 }}>
                            {cliUsage.hint
                              ? tPair(
                                  lang,
                                  `以上为本地统计；实时订阅配额请在终端运行 ${cliUsage.hint}。`,
                                  `Local stats above. Run ${cliUsage.hint} in your terminal for live quota.`,
                                )
                              : tPair(
                                  lang,
                                  "以上为本地 CLI 统计数据。",
                                  "Local CLI usage statistics.",
                                )}
                          </p>
                        </>
                      ) : !bridge?.readCliUsage ? (
                        <p className="wb-note" style={{ margin: 0 }}>
                          {tPair(
                            lang,
                            "需在桌面应用中读取本地 CLI 配额（若刚更新代码，请重启应用）。",
                            "Local CLI quota requires the desktop app (restart the app if you just updated it).",
                          )}
                        </p>
                      ) : (
                        <>
                          {cliUsage?.credits && (
                            <div className="wb-agent-ctx-grid">
                              <span>{tPair(lang, "额外额度", "Credits")}</span>
                              <span>{cliUsage.credits}</span>
                            </div>
                          )}
                          <p className="wb-note" style={{ margin: 0 }}>
                            {cliUsage?.error
                              ? tPair(
                                  lang,
                                  `读取失败：${cliUsage.error}${cliUsage.hint ? `（可在终端运行 ${cliUsage.hint}）` : ""}`,
                                  `Unavailable: ${cliUsage.error}${cliUsage.hint ? ` (run ${cliUsage.hint})` : ""}`,
                                )
                              : cliUsage?.hint
                                ? tPair(
                                    lang,
                                    `未找到本地配额记录，请在终端运行 ${cliUsage.hint} 查看订阅余额。`,
                                    `No local quota data found. Run ${cliUsage.hint} in your terminal.`,
                                  )
                                : tPair(
                                    lang,
                                    "当前 CLI 未提供订阅余额查询接口。",
                                    "This CLI does not expose subscription balance to Drumaio.",
                                  )}
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                )}
                <div className={`wb-agent-composer${settings.provider === "external-mcp" ? " is-mcp-only" : ""}`}>
                  {settings.provider === "external-mcp" ? (
                    <div className="wb-agent-mcp-notice">
                      <span className="wb-agent-mcp-notice-text">
                        {promptText.trim() ? tPair(
                          lang,
                          "提示词已准备好，但仅外部 MCP 模式不能在这里对话。改选 API 或本机 CLI 后，它会出现在输入框里。",
                          "The prompt is ready, but External MCP Only mode cannot chat here. Choose the API or a local CLI and it will appear in the composer.",
                        ) : tPair(
                          lang,
                          "当前为仅外部 MCP 模式，点击右侧按钮前往「连接与权限」复制配置或一键 Prompt。",
                          "External MCP Only mode is active. Open Connect & Safety to copy your MCP config or agent prompt.",
                        )}
                      </span>
                    </div>
                  ) : (
                    <textarea
                      ref={composerInputRef}
                      aria-label={tPair(lang, "Agent 提示词", "Agent Prompt")}
                      rows={1}
                      placeholder={
                        activeRunId
                          ? tPair(
                              lang,
                              "输入新指令并按 Enter 实时引导（中断当前回复）…",
                              "Type to steer (Enter interrupts & redirects)…",
                            )
                          : tPair(
                              lang,
                              "输入指令，Enter 发送 · Shift+Enter 换行…",
                              "Ask anything about your score… (Enter to send, Shift+Enter for newline)",
                            )
                      }
                      value={promptText}
                      onChange={(e) => setPromptText(e.target.value)}
                      onKeyDown={handleComposerKeyDown}
                      onCompositionStart={() => {
                        composingRef.current = true;
                      }}
                      onCompositionEnd={() => {
                        composingRef.current = false;
                      }}
                    />
                  )}
                  <div className="wb-agent-composer-bar">
                    <div className="wb-agent-composer-left">
                      <button
                        type="button"
                        className={`wb-agent-model-pill${showConfigPanel ? " active" : ""}`}
                        aria-label={tPair(lang, `配置 AI 服务（当前：${providerPillLabel}）`, `Configure AI (${providerPillLabel})`)}
                        aria-expanded={showConfigPanel}
                        title={providerPillTooltip}
                        onClick={() => setConfigExpanded((v) => !v)}
                      >
                        <span className={`wb-agent-dot ${providerReady ? "ready" : "warn"}`} />
                        <span className="wb-agent-model-pill-text">{providerPillLabel}</span>
                        <ChevronDown size={11} aria-hidden="true" />
                      </button>
                      {(() => {
                        const presetId = detectActivePreset(settings.activeSkills);
                        const preset = SKILL_PRESETS.find((p) => p.id === presetId);
                        const pillText = preset
                          ? tPair(lang, preset.zh, preset.en)
                          : `${settings.activeSkills.length} ${tPair(lang, "技能", settings.activeSkills.length === 1 ? "skill" : "skills")}`;
                        return (
                          <button
                            ref={skillsBtnRef}
                            type="button"
                            className={`wb-agent-skills-pill${skillsPopoverOpen ? " active" : ""}`}
                            aria-label={tPair(lang, "技能与工具档位", "Skills & tool tier")}
                            aria-expanded={skillsPopoverOpen}
                            title={tPair(
                              lang,
                              `切换技能分类与工具档位（当前 ${countUnlockedTools(settings.activeSkills)} 工具）`,
                              `Switch skills & tool tier (${countUnlockedTools(settings.activeSkills)} tools active)`,
                            )}
                            onClick={() => {
                              setCtxPopoverOpen(false);
                              setSkillsPopoverOpen((v) => !v);
                            }}
                          >
                            <Sparkles size={10} aria-hidden="true" />
                            <span>{pillText}</span>
                          </button>
                        );
                      })()}
                      {settings.provider !== "external-mcp" && (() => {
                        const r = 7;
                        const c = 2 * Math.PI * r;
                        const ringRatio = contextStats.total > 0 ? Math.max(0.025, contextStats.ratio) : 0;
                        const offset = c * (1 - ringRatio);
                        const tone =
                          contextStats.pct >= 85 ? "danger" : contextStats.pct >= 60 ? "warn" : "ok";
                        return (
                          <button
                            ref={ctxRingBtnRef}
                            type="button"
                            className={`wb-agent-ctx-ring-btn ${tone}${ctxPopoverOpen ? " active" : ""}`}
                            aria-label={tPair(lang, "上下文窗口与余额", "Context window & balance")}
                            aria-expanded={ctxPopoverOpen}
                            title={tPair(
                              lang,
                              `上下文（估算）~${formatTokenCount(contextStats.total)} / ${formatTokenCount(contextStats.limit)} (${contextStats.pct}%) · 点击查看详情与订阅余额`,
                              `Context (est.) ~${formatTokenCount(contextStats.total)} / ${formatTokenCount(contextStats.limit)} (${contextStats.pct}%) · Click for details & quota`,
                            )}
                            onClick={() => {
                              setSkillsPopoverOpen(false);
                              setCtxPopoverOpen((v) => !v);
                            }}
                          >
                            <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
                              <circle className="wb-agent-ctx-ring-track" cx="9" cy="9" r={r} strokeWidth="2.2" fill="none" />
                              <circle
                                className="wb-agent-ctx-ring-fill"
                                cx="9"
                                cy="9"
                                r={r}
                                strokeWidth="2.2"
                                fill="none"
                                strokeDasharray={c}
                                strokeDashoffset={offset}
                                strokeLinecap="round"
                                transform="rotate(-90 9 9)"
                              />
                            </svg>
                          </button>
                        );
                      })()}
                    </div>
                    <div className="wb-agent-composer-right">
                      {settings.provider === "external-mcp" ? (
                        <Button
                          variant="primary"
                          size="xs"
                          className="wb-agent-mcp-jump-btn"
                          onClick={() => {
                            setConfigExpanded(false);
                            setActiveTab("mcp");
                          }}
                        >
                          {tPair(lang, "前往连接与权限", "Open Connect & Safety")}
                          <ArrowRight size={12} aria-hidden="true" />
                        </Button>
                      ) : activeRunId ? (
                        <>
                          {promptText.trim() && (
                            <Button
                              variant="primary"
                              size="icon"
                              className="wb-agent-send-btn"
                              aria-label={tPair(lang, "引导发送", "Steer")}
                              title={tPair(
                                lang,
                                "实时引导：中断当前回复并按新指令继续 (Enter)",
                                "Steer: interrupt & redirect (Enter)",
                              )}
                              onClick={() => void handleSendMessage()}
                            >
                              <ArrowUp size={14} strokeWidth={2.4} aria-hidden="true" />
                            </Button>
                          )}
                          <Button
                            variant="danger"
                            size="icon"
                            className="wb-agent-send-btn stop"
                            aria-label={tPair(lang, "停止", "Stop")}
                            title={tPair(lang, "停止生成", "Stop")}
                            onClick={() => void handleCancelRun()}
                          >
                            <Square size={11} fill="currentColor" aria-hidden="true" />
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="primary"
                          size="icon"
                          className="wb-agent-send-btn"
                          aria-label={tPair(lang, "发送", "Send")}
                          title={tPair(lang, "发送 (Enter)", "Send (Enter)")}
                          disabled={!promptText.trim()}
                          onClick={() => void handleSendMessage()}
                        >
                          <ArrowUp size={14} strokeWidth={2.4} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>

        <McpSafetyTab
          lang={lang}
          hasMcpBridge={Boolean(bridge?.readMcpStatus)}
          mcpStatus={mcpStatus}
          mcpExternalPrompt={mcpExternalPrompt}
          mcpClientConfigJson={mcpClientConfigJson}
          showMcpPrompt={showMcpPrompt}
          showMcpJson={showMcpJson}
          copiedPrompt={copiedPrompt}
          copiedConfig={copiedConfig}
          permissionMode={permissionMode}
          showAdvancedPolicy={showAdvancedPolicy}
          policy={policy}
          hardDenyList={hardDenyList}
          showAudit={showAudit}
          auditEntries={auditEntries}
          onTogglePrompt={() => setShowMcpPrompt((v) => !v)}
          onToggleJson={() => setShowMcpJson((v) => !v)}
          onCopyMcpPrompt={() => void handleCopyMcpPrompt()}
          onCopyMcpConfig={() => void handleCopyMcpConfig()}
          onToggleMcp={() => void handleToggleMcp()}
          onToggleAdvancedPolicy={() => setShowAdvancedPolicy((v) => !v)}
          onPolicyRuleChange={(category, decision) => void handlePolicyRuleChange(category, decision)}
          onToggleAudit={() => void handleToggleAudit()}
        />

        <SkillsTab
          lang={lang}
          skills={skills}
          activeSkills={settings.activeSkills}
          inspectedSkill={inspectedSkill}
          confirmDeleteSkillId={confirmDeleteSkillId}
          skillFormOpen={skillFormOpen}
          skillAdvancedOpen={skillAdvancedOpen}
          skillIdDraft={skillIdDraft}
          skillNameDraft={skillNameDraft}
          skillDescDraft={skillDescDraft}
          skillTagsDraft={skillTagsDraft}
          skillBodyDraft={skillBodyDraft}
          onInspectSkill={(skill) => void handleInspectSkill(skill)}
          onToggleSkillActive={(skillId) => void handleToggleSkillActive(skillId)}
          onApplyPreset={(presetSkills) => void handleApplySkillPreset(presetSkills)}
          onEditSkillInForm={(skill) => void handleEditSkillInForm(skill)}
          onDeleteUserSkill={(skillId) => void handleDeleteUserSkill(skillId)}
          onOpenNewSkillForm={() => {
            setSkillIdDraft("");
            setSkillNameDraft("");
            setSkillDescDraft("");
            setSkillTagsDraft("");
            setSkillBodyDraft("");
            setSkillAdvancedOpen(false);
            setSkillFormOpen(true);
          }}
          onToggleAdvanced={() => setSkillAdvancedOpen((v) => !v)}
          onChangeSkillId={setSkillIdDraft}
          onChangeSkillName={setSkillNameDraft}
          onChangeSkillDesc={setSkillDescDraft}
          onChangeSkillTags={setSkillTagsDraft}
          onChangeSkillBody={setSkillBodyDraft}
          onFillExample={() => {
            setSkillNameDraft(tPair(lang, "检查底鼓与军鼓对齐", "Check Kick & Snare Pocket"));
            setSkillBodyDraft(
              tPair(
                lang,
                "检查每一小节的底鼓（Kick）和军鼓（Snare）拍点是否整齐，如有切分或连音遗漏请列出小节号。",
                "Check every bar for kick and snare alignment and list any bars with missing subdivisions or tuplets.",
              ),
            );
          }}
          onSaveUserSkill={() => void handleSaveUserSkill()}
          onResetSkillForm={resetSkillForm}
        />
        </div>
      </TabsRoot>
      </div>
    </aside>
  );
};
