export type UIDensity = "default" | "compact" | "spacious";

export type UISlotName =
  | "topbar.extra"
  | "toolbar.extra"
  | "workspace.top"
  | "rightDock.widgets";

export type UINodeType =
  | "panel"
  | "row"
  | "column"
  | "text"
  | "button"
  | "badge"
  | "metric"
  | "toggle"
  | "slider";

export interface UISlotConfig {
  nodeIds: string[];
  hiddenControls: string[];
}

export interface UINode {
  id: string;
  type: UINodeType;
  label?: string;
  text?: string;
  slot?: UISlotName;
  props?: Record<string, unknown>;
  children?: string[];
  action?: string;
  actionArgs?: Record<string, unknown>;
  macroId?: string;
  bindState?: string;
  visibleWhen?: string;
}

export interface UIShortcut {
  key: string;
  action?: string;
  macroId?: string;
  label?: string;
}

export interface UIMacroStep {
  command: string;
  args?: Record<string, unknown>;
}

export interface UIMacro {
  id: string;
  label?: string;
  steps: UIMacroStep[];
}

export interface UIWidget {
  id: string;
  title: string;
  slot?: UISlotName;
  html: string;
  height?: number;
}

export interface WorkspaceUISpec {
  schemaVersion: number;
  density: UIDensity;
  themeTokens: Record<string, string>;
  slots: Record<UISlotName, UISlotConfig>;
  nodes: Record<string, UINode>;
  state: Record<string, unknown>;
  computed: Record<string, string>;
  shortcuts: Record<string, UIShortcut>;
  macros: Record<string, UIMacro>;
  widgets: Record<string, UIWidget>;
}

export interface UIRevisionEntry {
  revision: number;
  updatedAt: string;
  summary: string;
  source: string;
}

export interface WorkspaceUIState {
  spec: WorkspaceUISpec;
  revision: number;
  safeMode: boolean;
  history: UIRevisionEntry[];
}

export type UIPatchOp =
  | { op: "setThemeTokens"; tokens: Record<string, string | null> }
  | { op: "setDensity"; density: UIDensity }
  | { op: "setSlot"; slot: UISlotName; nodeIds?: string[]; hiddenControls?: string[] }
  | { op: "upsertNode"; node: UINode }
  | { op: "removeNode"; id: string }
  | { op: "setState"; key: string; value: unknown }
  | { op: "upsertComputed"; key: string; expr: string }
  | { op: "setShortcut"; key: string; action?: string; macroId?: string; label?: string }
  | { op: "removeShortcut"; key: string }
  | { op: "upsertMacro"; macro: UIMacro }
  | { op: "removeMacro"; id: string }
  | { op: "upsertWidget"; widget: UIWidget }
  | { op: "removeWidget"; id: string };

export type PolicyDecision = "allow" | "ask" | "deny";

export interface AgentPolicyState {
  rules: Record<string, PolicyDecision>;
  maxPatchOps: number;
  hardDeny: string[];
  sessionAllows: string[];
}

export interface AgentAuditEntry {
  id?: string;
  ts: string;
  source: string;
  tool: string;
  category: string;
  decision: PolicyDecision;
  ok: boolean;
  summary?: string;
  error?: string;
}

export interface AgentApprovalRequest {
  requestId: string;
  source: string;
  tool: string;
  category: string;
  summary?: string;
  diff?: { summaryLines?: string[]; categories?: string[] } | null;
  args?: Record<string, unknown>;
}

export type AgentApprovalDecision = "allow-once" | "allow-session" | "deny";

export type AgentCliPreset =
  | "claude"
  | "codex"
  | "agy"
  | "gemini"
  | "opencode"
  | "qwen"
  | "kimi"
  | "codebuddy"
  | "iflow"
  | "qodercli"
  | "custom";

export interface AgentPublicSettings {
  provider: "openai-compatible" | "local-cli" | "external-mcp";
  endpoint: string;
  model: string;
  hasKey: boolean;
  cliPreset: AgentCliPreset;
  cliCommand: string;
  cliArgs: string;
  mcpEnabled: boolean;
  activeSkills: string[];
}

export interface AgentSettingsPatch {
  provider?: "openai-compatible" | "local-cli" | "external-mcp";
  endpoint?: string;
  model?: string;
  key?: string;
  clearKey?: boolean;
  cliPreset?: AgentCliPreset;
  cliCommand?: string;
  cliArgs?: string;
  mcpEnabled?: boolean;
  activeSkills?: string[];
}

export interface DetectedLocalCli {
  id: string;
  available: boolean;
  command: string;
}

export interface AgentChatEvent {
  runId: string;
  type: "status" | "tool-call" | "tool-result" | "assistant-delta" | "assistant-message" | "error" | "done";
  callId?: string;
  status?: string;
  tool?: string;
  args?: unknown;
  ok?: boolean;
  result?: unknown;
  error?: string;
  details?: string;
  text?: string;
}

export interface SkillRecord {
  id: string;
  name: string;
  description: string;
  tags: string[];
  recommendedTools: string[];
  origin: "builtin" | "user";
  shadowsBuiltin?: boolean;
  body?: string;
}

export interface McpStatus {
  running: boolean;
  url: string;
  token: string;
  bridgePath: string;
  clientConfig: Record<string, unknown>;
}

export interface WorkbenchCommand {
  requestId: string;
  type:
    | "get_workbench_state"
    | "open_song"
    | "edit_cells"
    | "edit_bar_bpm"
    | "insert_bar"
    | "delete_bar"
    | "set_tempo"
    | "set_groove_feel"
    | "edit_tuplet"
    | "set_playback"
    | "save_current_song"
    | "undo_editor"
    | "redo_editor";
  name?: string;
  barIndex?: number;
  afterBarIndex?: number;
  edits?: Array<{ drum: string; cell: number; state: number }>;
  bpm?: number | null;
  offsetMs?: number;
  grooveFeel?: "straight" | "shuffle-8";
  start?: number;
  len?: number;
  count?: number;
  rows?: string[];
  hits?: Array<{ slot: number; drums: Record<string, 1 | 2 | 3> }>;
  action?: "play" | "pause" | "stop";
  cellIndex?: number;
}
