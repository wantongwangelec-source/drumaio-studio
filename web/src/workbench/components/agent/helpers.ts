import type { AgentDraft, AgentTask } from "../../editor/levels";
import { isChinese, tPair, type Lang } from "../../i18n";
import { formatCliPresetLabel } from "../../utils/aiConfig";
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
} from "../../ui-overlay/types";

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
  showNotification?: (payload: { title: string; body: string }) => Promise<boolean>;
}

export async function copyTextToClipboard(text: string, bridge?: AgentBridgeAPI): Promise<boolean> {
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
  /** Optional integrated right-dock switcher hosting Score Check beside Agent without a 4th column. */
  rightDockMode?: "agent" | "check";
  onRightDockModeChange?: (mode: "agent" | "check") => void;
  checkBadgeCount?: number;
  checkPanel?: React.ReactNode;
}

export type DockTab = "chat" | "mcp" | "skills";

export interface ToolStep {
  id: string;
  callId?: string;
  tool: string;
  argsText?: string;
  status: "running" | "done" | "error";
  resultText?: string;
}

export interface ChatTurn {
  id: string;
  runId: string;
  userText: string;
  assistantText: string;
  steps: ToolStep[];
  status?: string;
  error?: string;
  errorDetails?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: number;
  turns: ChatTurn[];
}

export const AGENT_SESSIONS_KEY = "drumaio.agentSessions.v1";
const MAX_AGENT_SESSIONS = 30;

export function makeSessionId(): string {
  return `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function loadAgentSessions(): ChatSession[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(AGENT_SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is ChatSession => Boolean(s && typeof s.id === "string" && typeof s.title === "string" && Array.isArray(s.turns)))
      .slice(0, MAX_AGENT_SESSIONS);
  } catch {
    return [];
  }
}

export function saveAgentSessions(sessions: ChatSession[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    const trimmed = sessions.slice(0, MAX_AGENT_SESSIONS);
    localStorage.setItem(AGENT_SESSIONS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota/storage errors
  }
}

export function notifySystem(
  title: string,
  body: string,
  bridge?: Pick<AgentBridgeAPI, "showNotification">,
): void {
  if (bridge?.showNotification) {
    void bridge.showNotification({ title, body }).catch(() => {});
    return;
  }
  if (typeof window !== "undefined" && "Notification" in window && window.Notification?.permission === "granted") {
    try {
      new window.Notification(title, { body });
    } catch {
      // ignore unsupported notification environments
    }
  }
}

export function formatCompactPayload(value: unknown, maxLen = 480): string {
  if (value === undefined || value === null || value === "") return "";
  const raw = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  if (!raw || raw === "{}") return "";
  return raw.length > maxLen ? `${raw.slice(0, maxLen)}…` : raw;
}

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x2e80) cjk += 1;
  }
  const nonCjk = text.length - cjk;
  return Math.ceil(cjk / 1.8 + nonCjk / 4);
}

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1000) {
    const k = tokens / 1000;
    return k >= 10 ? `${Math.round(k)}k` : `${k.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(tokens);
}

export function estimateContextLimit(settings: AgentPublicSettings): number {
  if (settings.provider === "local-cli") {
    if (["claude", "codex", "agy", "gemini"].includes(settings.cliPreset)) return 200_000;
    return 128_000;
  }
  return 128_000;
}

export function resolveCliModelDisplayName(
  settings: AgentPublicSettings,
  modelLabels: Record<string, string>,
  defaultModels: Record<string, string> = {},
): string {
  const modelId = settings.cliModel?.trim() || defaultModels[settings.cliPreset]?.trim() || "";
  if (!modelId) return "";
  return modelLabels[`${settings.cliPreset}:${modelId}`] || modelId;
}

export function formatProviderPillLabel(
  settings: AgentPublicSettings,
  lang: Lang,
  modelLabels: Record<string, string>,
  defaultModels: Record<string, string> = {},
): string {
  if (settings.provider === "openai-compatible") {
    return settings.model.trim() || tPair(lang, "配置 AI 接口", "Configure API");
  }
  if (settings.provider === "local-cli") {
    return resolveCliModelDisplayName(settings, modelLabels, defaultModels) || formatCliPresetLabel(settings.cliPreset, lang);
  }
  return tPair(lang, "仅外部 MCP", "External MCP");
}

export function formatProviderPillTooltip(
  settings: AgentPublicSettings,
  lang: Lang,
  modelLabels: Record<string, string>,
  permissionMode?: "allow" | "ask" | "custom",
  defaultModels: Record<string, string> = {},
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
    const modelId = settings.cliModel?.trim() || defaultModels[settings.cliPreset]?.trim() || "";
    const modelLabel = resolveCliModelDisplayName(settings, modelLabels, defaultModels);
    if (modelId) {
      parts.push(modelLabel && modelLabel !== modelId ? `${modelLabel} (${modelId})` : modelId);
    }
    if (settings.cliEffort?.trim()) parts.push(settings.cliEffort.trim());
    if (permText) parts.push(permText);
    return parts.join(" · ");
  }
  return tPair(lang, "仅外部 MCP", "External MCP");
}

export function formatRunStatusLabel(status: string, lang: Lang): string {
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

export const DEFAULT_SETTINGS: AgentPublicSettings = {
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

export function normalizeAgentSettings(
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

export const HARD_DENY_FALLBACK = ["secrets", "updater", "policy", "shell", "fs-outside-data"];
export const MUTABLE_APPROVAL_CATEGORIES = [
  "ui.interaction",
  "ui.widget",
  "editor.mutate",
  "library.write",
  "library.destructive",
] as const;

export function getDefaultBridge(): AgentBridgeAPI | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { drumaio?: AgentBridgeAPI }).drumaio;
}

export function makeRunId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function isSettingsConfigured(s: AgentPublicSettings): boolean {
  if (s.provider === "openai-compatible") {
    return Boolean(s.endpoint.trim() && s.model.trim());
  }
  return true;
}

export function slugifySkillId(name: string): string {
  const ascii = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || `skill-${Date.now().toString(36)}`;
}

export const POLICY_CATEGORY_LABELS: Record<string, [string, string]> = {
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

export const HARD_DENY_LABELS: Record<string, [string, string]> = {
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

  if (isChinese(lang)) {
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
      "3. 保留精准分数连音与 `.dmo` 无损数据，不随意四舍五入连音或删掉已有音符，也不要自动添加段落标记或换行分段（不要传 `applySections: true`），除非我明确要求；如客户端弹出授权确认，请等待我同意后继续。",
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
    "3. Preserve exact rational tuplets and lossless `.dmo` fidelity, and do not add section marks or system breaks (do not pass `applySections: true`) unless I explicitly ask; when Drumaio prompts for approval, wait for me to approve in the desktop app.",
    "4. Built-in skills: read `drum-transcription-method` for whole-song transcription or large reviews, `drum-groove-arrange` for arranging/fills/simplifying, `drum-notation-articulation` for meters/tuplets/techniques/sticking/dynamics/layout, and `arrangement-proofreading` / `exact-restoration` for proofreading levels 2 and 3. State what you inferred or could not verify.",
    "",
    "Please connect to the `drumaio` MCP server, call `get_workbench_state` to summarize the active drum score, and wait for my next instruction.",
  ].join("\n");
}
