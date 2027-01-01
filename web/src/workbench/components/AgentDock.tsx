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
  Copy,
  Loader2,
  PanelRightClose,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  Wrench,
} from "lucide-react";
import { studioApi } from "../api/client";
import { tPair, type Lang } from "../i18n";
import {
  Badge,
  Button,
  Input,
  TabsContent,
  TabsList,
  TabsRoot,
  TabsTrigger,
  UiTooltip,
} from "../ui";
import { AgentMarkdown } from "./AgentMarkdown";
import { CliModelPicker } from "./CliModelPicker";
import { WheelSelect } from "./WheelSelect";
import type {
  AgentAuditEntry,
  AgentChatEvent,
  AgentPolicyState,
  AgentPublicSettings,
  AgentSettingsPatch,
  CliModelDiscoveryResult,
  CliUsageResult,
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
  discoverCliModels?: (payload: {
    preset: AgentPublicSettings["cliPreset"] | string;
    command?: string;
    refresh?: boolean;
  }) => Promise<CliModelDiscoveryResult>;
  readCliUsage?: (payload: {
    preset: AgentPublicSettings["cliPreset"] | string;
    command?: string;
    refresh?: boolean;
  }) => Promise<CliUsageResult>;
  sendAgentMessage?: (payload: {
    runId?: string;
    text: string;
    history?: Array<{ role: "user" | "assistant" | "system"; content: string }>;
    modeOverride?: AgentPublicSettings["provider"];
  }) => Promise<{ runId: string; text?: string }>;
  cancelAgentRun?: (runId: string) => Promise<boolean>;
  onAgentEvent?: (cb: (event: AgentChatEvent) => void) => () => void;
  writeClipboardText?: (text: string) => Promise<boolean | void>;
}

async function copyTextToClipboard(text: string, bridge?: AgentBridgeAPI): Promise<boolean> {
  if (bridge?.writeClipboardText) {
    try {
      await bridge.writeClipboardText(text);
      return true;
    } catch {
      // Fall through to browser clipboard APIs
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy execCommand
    }
  }
  if (typeof document !== "undefined" && typeof document.execCommand === "function") {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    try {
      return Boolean(document.execCommand("copy"));
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
    }
  }
  return false;
}

export interface AgentDockProps {
  lang: Lang;
  bridge?: AgentBridgeAPI;
  open?: boolean;
  onToggleOpen?: () => void;
  uiState?: WorkspaceUIState | null;
  onUIStateChanged?: (next: WorkspaceUIState) => void;
  externalSettings?: AgentPublicSettings | null;
  onSettingsChanged?: (next: AgentPublicSettings) => void;
  externalDetectedClis?: DetectedLocalCli[];
  onRefreshClis?: () => Promise<DetectedLocalCli[] | void>;
  /** Work started from elsewhere in the workbench. It is sent once, in a fresh context. */
  task?: AgentTask | null;
  onTaskStart?: (task: AgentTask) => void;
  onTaskEnd?: (task: AgentTask, ok: boolean) => void;
  /** Text for the composer. The user reads it and sends it. */
  draft?: AgentDraft | null;
  onDraftTaken?: () => void;
  onSaveCliSettings?: (
    patch: Pick<AgentSettingsPatch, "provider" | "cliPreset" | "cliCommand" | "cliArgs" | "cliModel" | "cliEffort">,
  ) => Promise<AgentPublicSettings | void>;
}

type DockTab = "chat" | "mcp" | "skills";

interface ToolStep {
  id: string;
  callId?: string;
  tool: string;
  argsText?: string;
  status: "running" | "done" | "error";
  resultText?: string;
}

interface ChatTurn {
  id: string;
  runId: string;
  userText: string;
  assistantText: string;
  steps: ToolStep[];
  status?: string;
  error?: string;
  errorDetails?: string;
}

function formatCompactPayload(value: unknown, maxLen = 480): string {
  if (value === undefined || value === null || value === "") return "";
  const raw = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  if (!raw || raw === "{}") return "";
  return raw.length > maxLen ? `${raw.slice(0, maxLen)}…` : raw;
}

function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x2e80) cjk += 1;
  }
  const nonCjk = text.length - cjk;
  return Math.ceil(cjk / 1.8 + nonCjk / 4);
}

function formatTokenCount(tokens: number): string {
  if (tokens >= 1000) {
    const k = tokens / 1000;
    return k >= 10 ? `${Math.round(k)}k` : `${k.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(tokens);
}

function estimateContextLimit(settings: AgentPublicSettings): number {
  if (settings.provider === "local-cli") {
    if (["claude", "codex", "agy", "gemini"].includes(settings.cliPreset)) return 200_000;
    return 128_000;
  }
  return 128_000;
}

const CLI_PRESET_LABELS: Record<AgentPublicSettings["cliPreset"], string> = {
  claude: "Claude CLI",
  codex: "Codex CLI",
  agy: "Antigravity CLI",
  gemini: "Gemini CLI",
  opencode: "OpenCode CLI",
  qwen: "Qwen Code",
  kimi: "Kimi CLI",
  codebuddy: "CodeBuddy",
  iflow: "iFlow CLI",
  qodercli: "Qoder CLI",
  custom: "Custom CLI",
};

function formatCliPresetLabel(preset: AgentPublicSettings["cliPreset"], lang: Lang): string {
  if (preset === "custom") return tPair(lang, "自定义 CLI", "Custom CLI");
  return CLI_PRESET_LABELS[preset] || `CLI · ${preset}`;
}

function resolveCliModelDisplayName(
  settings: AgentPublicSettings,
  modelLabels: Record<string, string>,
): string {
  const modelId = settings.cliModel?.trim() || "";
  if (!modelId) return "";
  return modelLabels[`${settings.cliPreset}:${modelId}`] || modelId;
}

function formatProviderPillLabel(
  settings: AgentPublicSettings,
  lang: Lang,
  modelLabels: Record<string, string>,
): string {
  if (settings.provider === "openai-compatible") {
    return settings.model.trim() || tPair(lang, "配置 AI 接口", "Configure API");
  }
  if (settings.provider === "local-cli") {
    return resolveCliModelDisplayName(settings, modelLabels) || formatCliPresetLabel(settings.cliPreset, lang);
  }
  return tPair(lang, "仅外部 MCP", "External MCP");
}

function formatProviderPillTooltip(
  settings: AgentPublicSettings,
  lang: Lang,
  modelLabels: Record<string, string>,
  permissionMode?: "allow" | "ask" | "custom",
): string {
  const permText =
    permissionMode === "allow"
      ? tPair(lang, "始终允许", "Always Allow")
      : permissionMode === "ask"
        ? tPair(lang, "每次询问", "Ask Each Time")
        : permissionMode === "custom"
          ? tPair(lang, "自定义权限", "Custom")
          : "";
  if (settings.provider === "openai-compatible") {
    const base = settings.endpoint || settings.model.trim() || tPair(lang, "配置 AI 接口", "Configure API");
    return permText ? `${base} · ${permText}` : base;
  }
  if (settings.provider === "local-cli") {
    const parts = [formatCliPresetLabel(settings.cliPreset, lang)];
    const modelId = settings.cliModel?.trim() || "";
    const modelLabel = resolveCliModelDisplayName(settings, modelLabels);
    if (modelId) {
      parts.push(modelLabel && modelLabel !== modelId ? `${modelLabel} (${modelId})` : modelId);
    }
    if (settings.cliEffort?.trim()) parts.push(settings.cliEffort.trim());
    if (permText) parts.push(permText);
    return parts.join(" · ");
  }
  return tPair(lang, "仅外部 MCP", "External MCP");
}

function formatRunStatusLabel(status: string, lang: Lang): string {
  switch (status) {
    case "waiting-cli":
      return tPair(lang, "正在连接本地 CLI…", "Connecting to local CLI…");
    case "thinking":
      return tPair(lang, "正在思考…", "Thinking…");
    case "calling-tool":
      return tPair(lang, "正在调用鼓谱工具…", "Running workbench tools…");
    case "retrying":
      return tPair(lang, "模型服务繁忙，稍后自动重试…", "Model service is busy. Retrying…");
    case "streaming":
      return tPair(lang, "正在生成回复…", "Responding…");
    case "running":
    default:
      return tPair(lang, "正在处理…", "Working…");
  }
}

const DEFAULT_SETTINGS: AgentPublicSettings = {
  provider: "openai-compatible",
  endpoint: "",
  model: "",
  hasKey: false,
  cliPreset: "claude",
  cliCommand: "",
  cliArgs: "",
  cliModel: "",
  cliEffort: "",
  mcpEnabled: true,
  activeSkills: [],
};

function normalizeAgentSettings(
  next: Partial<AgentPublicSettings>,
  base: AgentPublicSettings = DEFAULT_SETTINGS,
): AgentPublicSettings {
  return {
    ...base,
    ...next,
    endpoint: typeof next.endpoint === "string" ? next.endpoint : (base.endpoint ?? ""),
    model: typeof next.model === "string" ? next.model : (base.model ?? ""),
    cliCommand: typeof next.cliCommand === "string" ? next.cliCommand : (base.cliCommand ?? ""),
    cliArgs: typeof next.cliArgs === "string" ? next.cliArgs : (base.cliArgs ?? ""),
    cliModel: typeof next.cliModel === "string" ? next.cliModel : (base.cliModel ?? ""),
    cliEffort: typeof next.cliEffort === "string" ? next.cliEffort : (base.cliEffort ?? ""),
    mcpEnabled: typeof next.mcpEnabled === "boolean" ? next.mcpEnabled : base.mcpEnabled,
    activeSkills: Array.isArray(next.activeSkills) ? next.activeSkills : base.activeSkills,
  };
}

const HARD_DENY_FALLBACK = ["secrets", "updater", "policy", "shell", "fs-outside-data"];
const MUTABLE_APPROVAL_CATEGORIES = [
  "ui.interaction",
  "ui.widget",
  "editor.mutate",
  "library.write",
  "library.destructive",
] as const;
const CLI_PRESETS: Array<AgentPublicSettings["cliPreset"]> = [
  "claude",
  "codex",
  "agy",
  "gemini",
  "opencode",
  "qwen",
  "kimi",
  "codebuddy",
  "iflow",
  "qodercli",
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
      "## 2. 完整工作台 MCP 工具",
      "- **曲库、新建、扒谱与导出**：`list_songs`、`get_song`、`get_song_media`、`get_bar_images`、`get_pdf_pages`、`get_song_media_excerpt`（默认立体声 `audioQuality: \"high\"`，最多 12 帧）、`get_capabilities`、`list_rhythm_packs`、`create_draft_song`、`open_song`、`rename_song`、`delete_song`、`restore_song_original`、`fetch_video_url`、`get_job_status`、`process_video`、`align_song_tempo`、`check_score`（可演奏性、段落、过门）、`compare_score_audio`（与分离鼓轨核对）、`suggest_sticking`、`simplify_score`、`convert_song_info`、`export_song`、`manage_stems`、`manage_lan_share`",
      "- **全量鼓谱编辑（可撤销）**：`edit_cells`（支持多小节批量）、`copy_bars`、`edit_bar_bpm`、`edit_bar_meter`、`insert_bar`、`delete_bar`、`set_tempo`、`set_groove_feel`、`edit_tuplet`（含连音倚音）、`edit_techniques`、`edit_sticking`、`edit_dynamics`、`edit_score_layout`、`save_current_song`、`undo_editor`、`redo_editor`",
      "- **播放、练习、鼓组音色与视图**：`get_workbench_state`、`set_playback`（倍速/音量/试听）、`configure_practice`（循环/节拍器/速度阶梯/空拍/伴奏轨）、`configure_drum_kit`（鼓组/单鼓音色/混音/试听）、`control_workbench_view`（五线谱/自然间距/原图/弹窗含演奏录屏）",
      "- **技能与动态界面定制**：`list_skills`、`read_skill`、`save_user_skill`、`get_ui_spec`、`patch_ui_spec`、`rollback_ui_spec`",
      "",
      "## 3. 操作规范",
      "1. 修改任何小节前，先调用 `get_workbench_state` 查看当前打开的曲目、拍号、BPM、播放/练习与音色状态；需要专业流程指引时可调用 `list_skills` / `read_skill`。",
      "2. 发 B 站 / YouTube 链接扒谱时，省略 `name` 自动解析标题，并用 `get_job_status(name, waitSeconds=15)` 耐心跟进至 `done=true`；如伴奏有分段漂移可调用 `align_song_tempo`。",
      "3. 保留精准分数连音与 `.dmo` 无损数据，不随意四舍五入连音或删掉已有音符；如客户端弹出授权确认，请等待我同意后继续。",
      "4. 内置经验路由：整首扒谱/大范围校对读 `read_skill(\"drum-transcription-method\")`；编曲/过门/简化读 `drum-groove-arrange`；拍号/连音/奏法/手序/力度/排版读 `drum-notation-articulation`；第二/三层校对读 `arrangement-proofreading` / `exact-restoration`。推断和无法确认的小节要说明。",
      "",
      "请先连接 `drumaio` MCP，调用 `get_workbench_state` 汇报当前打开的鼓谱概况，然后等待我的下一步指令。",
    ].join("\n");
  }

  return [
    "You can directly control the entire running **Drumaio Studio** drum score workbench via the local `drumaio` MCP server.",
    "",
    "## 1. MCP Connection (register `drumaio` if not connected yet)",
    endpointLine,
    "```json",
    configJson,
    "```",
    "",
    "## 2. Full Workbench MCP Tools",
    "- **Library, Drafts, Transcription & Export**: `list_songs`, `get_song`, `get_song_media`, `get_bar_images`, `get_pdf_pages`, `get_song_media_excerpt` (stereo `audioQuality: \"high\"` default, up to 12 frames), `get_capabilities`, `list_rhythm_packs`, `create_draft_song`, `open_song`, `rename_song`, `delete_song`, `restore_song_original`, `fetch_video_url`, `get_job_status`, `process_video`, `align_song_tempo`, `check_score` (playability, sections, fills), `compare_score_audio` (against separated stems), `suggest_sticking`, `simplify_score`, `convert_song_info`, `export_song`, `manage_stems`, `manage_lan_share`",
    "- **Full Score Editing (undoable)**: `edit_cells` (single or multi-bar), `copy_bars`, `edit_bar_bpm`, `edit_bar_meter`, `insert_bar`, `delete_bar`, `set_tempo`, `set_groove_feel`, `edit_tuplet` (with tuplet flams), `edit_techniques`, `edit_sticking`, `edit_dynamics`, `edit_score_layout`, `save_current_song`, `undo_editor`, `redo_editor`",
    "- **Playback, Practice, Drum Kit & View**: `get_workbench_state`, `set_playback` (rate/volumes/audition), `configure_practice` (loop/metronome/speedLadder/gap/stems), `configure_drum_kit` (kits/variants/mix/preview), `control_workbench_view` (notation/spacing/modals incl. performance print & recording)",
    "- **Skills & Live UI Studio**: `list_skills`, `read_skill`, `save_user_skill`, `get_ui_spec`, `patch_ui_spec`, `rollback_ui_spec`",
    "",
    "## 3. Working Guidelines",
    "1. Call `get_workbench_state` before mutating any bars, and check `list_skills` / `read_skill` for workflow skills.",
    "2. For Bilibili/YouTube transcription, omit `name` to auto-resolve the title and poll patiently with `get_job_status(name, waitSeconds=15)` until `done=true`; use `align_song_tempo` for live tempo drift.",
    "3. Preserve exact rational tuplets and lossless `.dmo` fidelity; when Drumaio prompts for approval, wait for me to approve in the desktop app.",
    "4. Built-in skills: read `drum-transcription-method` for whole-song transcription or large reviews, `drum-groove-arrange` for arranging/fills/simplifying, `drum-notation-articulation` for meters/tuplets/techniques/sticking/dynamics/layout, and `arrangement-proofreading` / `exact-restoration` for proofreading levels 2 and 3. State what you inferred or could not verify.",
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
  externalSettings,
  onSettingsChanged,
  externalDetectedClis,
  onRefreshClis,
  onSaveCliSettings,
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
  const [cliContextWindows, setCliContextWindows] = useState<Record<string, number>>({});
  const [cliUsage, setCliUsage] = useState<CliUsageResult | null>(null);
  const [cliUsageLoading, setCliUsageLoading] = useState(false);
  const [settingsSavedNote, setSettingsSavedNote] = useState("");
  const [configExpanded, setConfigExpanded] = useState(false);
  const [cliAdvancedOpen, setCliAdvancedOpen] = useState(true);
  const [ctxPopoverOpen, setCtxPopoverOpen] = useState(false);
  const ctxPopoverRef = useRef<HTMLDivElement | null>(null);
  const ctxRingBtnRef = useRef<HTMLButtonElement | null>(null);

  const [promptText, setPromptText] = useState("");
  const [turns, setTurns] = useState<ChatTurn[]>([]);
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
        updateTurn(runId, (turn) => ({
          ...turn,
          status: "",
          error: event.error || tPair(lang, "Agent 执行失败", "Agent run failed"),
          errorDetails: event.details || turn.errorDetails,
          steps: turn.steps.map((s) => (s.status === "running" ? { ...s, status: "error" } : s)),
        }));
        setActiveRunId((curr) => (curr === runId ? null : curr));
        return;
      }

      if (event.type === "done") {
        updateTurn(runId, (turn) => ({
          ...turn,
          status: "",
          steps: turn.steps.map((s) => (s.status === "running" ? { ...s, status: "done" } : s)),
        }));
        setActiveRunId((curr) => (curr === runId ? null : curr));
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
      onSettingsChanged?.(next);
    } catch (err) {
      setDockError(formatError(err));
    }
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
    setActiveRunId(null);
    setDockError("");
    setExpandedStepsByRun({});
    setExpandedErrorByRun({});
    activeRunIdRef.current = null;
    composerInputRef.current?.focus();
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

  // Discover CLI model display names so the composer pill shows the friendly label immediately.
  useEffect(() => {
    if (settings.provider !== "local-cli") return;
    const preset = settings.cliPreset;
    const command = settings.cliCommand || "";
    const modelId = settings.cliModel?.trim() || "";
    if (!modelId) return;
    let cancelled = false;
    const discover = async () => {
      try {
        const res = bridge?.discoverCliModels
          ? await bridge.discoverCliModels({ preset, command, refresh: false })
          : await studioApi.getAICliModels(preset, command, false);
        if (cancelled || !Array.isArray(res?.models)) return;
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
    const total = messages + tools + draft + skillTokens;
    const modelKey = `${settings.cliPreset}:${settings.cliModel?.trim() || ""}`;
    const limit =
      settings.provider === "local-cli" && cliContextWindows[modelKey]
        ? cliContextWindows[modelKey]
        : estimateContextLimit(settings);
    const ratio = Math.min(1, total / Math.max(1, limit));
    const pct = Math.min(100, Math.round(ratio * 100));
    return { messages, tools, draft, skills: skillTokens, total, limit, ratio, pct };
  }, [cliContextWindows, promptText, settings, skills, turns]);

  const loadCliUsage = useCallback(
    async (refresh = false) => {
      if (settings.provider !== "local-cli" || !bridge?.readCliUsage) return;
      setCliUsageLoading(true);
      try {
        const res = await bridge.readCliUsage({
          preset: settings.cliPreset,
          command: settings.cliCommand || "",
          refresh,
        });
        setCliUsage(res);
      } catch (err) {
        setCliUsage({
          preset: settings.cliPreset,
          source: "none",
          windows: [],
          stats: [],
          error: formatError(err),
        });
      } finally {
        setCliUsageLoading(false);
      }
    },
    [bridge, settings.cliCommand, settings.cliPreset, settings.provider],
  );

  useEffect(() => {
    if (!ctxPopoverOpen || settings.provider !== "local-cli" || !bridge?.readCliUsage) return;
    // Only auto-read instant local files (codex session snapshot / claude stats-cache);
    // subprocess commands (agy usage, opencode stats) run only when triggered manually.
    if (settings.cliPreset !== "codex" && settings.cliPreset !== "claude") return;
    void loadCliUsage(false);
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
    () => formatProviderPillLabel(settings, lang, cliModelLabels),
    [cliModelLabels, settings, lang],
  );
  const providerPillTooltip = useMemo(
    () =>
      formatProviderPillTooltip(
        settings,
        lang,
        cliModelLabels,
        bridge?.writeAgentPolicy && settings.provider !== "external-mcp" ? permissionMode : undefined,
      ),
    [bridge?.writeAgentPolicy, cliModelLabels, permissionMode, settings, lang],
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
  const providerReady = isSettingsConfigured(settings) && activeCliDetected;
  const showConfigPanel = configExpanded;
  const showCliAdvanced =
    cliAdvancedOpen || cliPresetDraft === "custom" || Boolean(cliCommandDraft.trim() || cliArgsDraft.trim());

  return (
    <aside className="wb-agent-dock" aria-label={tPair(lang, "Agent 面板", "Agent Dock")}>
      <div className="wb-agent-dock-head">
        <strong className="wb-agent-dock-title">
          <Bot size={14} aria-hidden="true" />
          {tPair(lang, "Agent 工作台", "Agent Dock")}
        </strong>
        <div className="wb-agent-dock-head-actions">
          {activeTab === "chat" && (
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

      <TabsRoot value={activeTab} onValueChange={(v) => setActiveTab(v as DockTab)}>
        <TabsList className="wb-agent-tabs">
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
                      </>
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
                  {uiState && (uiState.revision > 0 || uiState.safeMode) && (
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
                </div>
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
                            label: tPair(lang, "检查当前鼓谱节奏与连音", "Check rhythm & tuplets"),
                            prompt: tPair(
                              lang,
                              "请检查当前鼓谱各小节的节奏、连音与休止符是否合理，并给出改进建议。",
                              "Please review the rhythm, tuplets, and rests in the current score and suggest improvements.",
                            ),
                          },
                          {
                            label: tPair(lang, "给第 1 小节加上鬼音与律动变化", "Add ghost notes & groove variation"),
                            prompt: tPair(
                              lang,
                              "先读取当前鼓谱，帮我分析第 1 小节并建议如何加入军鼓鬼音让律动更有层次。",
                              "Inspect the active score and suggest where to add snare ghost notes in bar 1 for a tighter pocket.",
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
                              {tPair(lang, "来自本地会话快照", "From local session snapshot")}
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
                      ) : (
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
                        aria-label={tPair(lang, "配置", "Configure")}
                        aria-expanded={showConfigPanel}
                        title={providerPillTooltip}
                        onClick={() => setConfigExpanded((v) => !v)}
                      >
                        <span className={`wb-agent-dot ${providerReady ? "ready" : "warn"}`} />
                        <span className="wb-agent-model-pill-text">{providerPillLabel}</span>
                        <ChevronDown size={11} aria-hidden="true" />
                      </button>
                      {settings.activeSkills.length > 0 && (
                        <button
                          type="button"
                          className="wb-agent-skills-pill"
                          title={tPair(lang, "查看已启用技能", "View active skills")}
                          onClick={() => setActiveTab("skills")}
                        >
                          <Sparkles size={10} aria-hidden="true" />
                          <span>
                            {settings.activeSkills.length}{" "}
                            {tPair(lang, "技能", settings.activeSkills.length === 1 ? "skill" : "skills")}
                          </span>
                        </button>
                      )}
                      {settings.provider !== "external-mcp" && (() => {
                        const r = 7;
                        const c = 2 * Math.PI * r;
                        const offset = c * (1 - contextStats.ratio);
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
                            onClick={() => setCtxPopoverOpen((v) => !v)}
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
                  <div className="wb-toolbar-row wb-agent-mcp-actions">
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
                    <Button size="xs" onClick={() => void handleCopyMcpConfig()}>
                      {copiedConfig ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
                      {copiedConfig
                        ? tPair(lang, "已复制", "Copied")
                        : tPair(lang, "复制配置", "Copy Config")}
                    </Button>
                    <Button size="xs" style={{ marginLeft: "auto" }} onClick={() => void handleToggleMcp()}>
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
                                  <WheelSelect
                                    wide={false}
                                    ariaLabel={category}
                                    value={decision}
                                    options={[
                                      { value: "allow", label: tPair(lang, "自动允许", "Allow") },
                                      { value: "ask", label: tPair(lang, "每次询问", "Ask me") },
                                      { value: "deny", label: tPair(lang, "禁止", "Deny") },
                                    ]}
                                    onChange={(v) =>
                                      void handlePolicyRuleChange(category, v as PolicyDecision)
                                    }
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
