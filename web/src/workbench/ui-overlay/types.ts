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

export type AgentCliEffort =
  | ""
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "ultra"
  | "persistent";

export interface CliModelOption {
  id: string;
  label: string;
  contextWindow?: number;
  efforts?: string[];
  defaultEffort?: string;
}

export interface CliQuotaWindow {
  group?: string;
  label: string;
  remainingPercent: number;
  usedPercent: number;
  windowMinutes?: number;
  resetsAt?: string;
}

export interface CliUsageStat {
  label: string;
  value: string;
}

export interface CliUsageResult {
  preset: string;
  source: "session" | "command" | "cache" | "none";
  plan?: string;
  credits?: string;
  windows: CliQuotaWindow[];
  stats: CliUsageStat[];
  updatedAt?: string;
  hint?: string;
  error?: string;
  cached?: boolean;
}

export interface CliModelDiscoveryResult {
  preset: string;
  source: "command" | "cache" | "config" | "preset" | "none";
  models: CliModelOption[];
  defaultModel: string;
  efforts: string[];
  supportsEffort: boolean;
  cached?: boolean;
  error?: string;
}

export interface AgentPublicSettings {
  provider: "openai-compatible" | "local-cli" | "external-mcp";
  endpoint: string;
  model: string;
  hasKey: boolean;
  cliPreset: AgentCliPreset;
  cliCommand: string;
  cliArgs: string;
  cliModel: string;
  cliEffort: string;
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
  cliModel?: string;
  cliEffort?: string;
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
    | "get_live_song"
    | "score_tool"
    | "review_layers"
    | "judge_strokes"
    | "open_song"
    | "edit_cells"
    | "copy_bars"
    | "edit_bar_bpm"
    | "edit_bar_meter"
    | "insert_bar"
    | "delete_bar"
    | "set_tempo"
    | "set_groove_feel"
    | "edit_tuplet"
    | "edit_techniques"
    | "edit_sticking"
    | "edit_dynamics"
    | "edit_score_layout"
    | "set_playback"
    | "configure_practice"
    | "configure_drum_kit"
    | "control_workbench_view"
    | "save_current_song"
    | "undo_editor"
    | "redo_editor";
  name?: string;
  barIndex?: number;
  afterBarIndex?: number;
  edits?: Array<Record<string, unknown>>;
  barEdits?: Array<{ barIndex: number; edits: Array<{ drum: string; cell: number; state: number }> }>;
  sourceStartBar?: number;
  sourceEndBar?: number;
  mode?: string;
  targetBarIndex?: number;
  repeatCount?: number;
  bpm?: number | null;
  offsetMs?: number;
  meter?: [number, number];
  reflow?: boolean;
  grooveFeel?: "straight" | "shuffle-8";
  start?: number;
  len?: number;
  count?: number;
  rows?: string[];
  hits?: Array<{
    slot: number;
    drums: Record<string, 1 | 2 | 3>;
    graceDrums?: string[];
    sticking?: Record<string, "R" | "L" | "r" | "l"> | "R" | "L" | "r" | "l";
  }>;
  restoreNotes?: boolean;
  action?: string;
  startBar?: number;
  startCell?: number;
  dynamics?: Array<{ start: number; len: number; mode: "cresc" | "dim" | "crescendo" | "diminuendo"; rows?: string[] }>;
  scoreTitle?: string;
  subtitle?: string;
  author?: string;
  systemBreaks?: number[];
  toggleSystemBreakBar?: number;
  sectionMarks?: Record<string, string>;
  applyFixes?: string[];
  apply?: boolean;
  endBar?: number;
  options?: string[];
  applySections?: boolean;
  stem?: string;
  player?: Partial<import("../editor/player").Player>;
  show?: string;
  solo?: boolean;
  done?: string[];
  reopen?: string[];
  items?: Array<{ kind: "missing" | "extra"; drum: string; bar: number; cell: number }>;
  auditionBeat?: number;
  listenFocus?: string;
  sourceTempo?: { bpm: number; barBpmOverrides?: Record<string, number> } | null;
  trimToDrums?: boolean;
  cellIndex?: number;
  auditionBar?: number | null;
  playRate?: number;
  drumVolume?: number;
  backingVolume?: number;
  loopRange?: [number, number] | null;
  metronome?: boolean;
  clickLevel?: number;
  subdivisions?: 1 | 2 | 3 | 4;
  accents?: Array<0 | 1 | 2>;
  countIn?: number;
  gap?: [number, number] | null;
  speedLadder?: { step: number; every: number; target: number } | null;
  queue?: string[];
  repeatQueue?: boolean;
  backingStem?: string;
  reset?: boolean;
  drumKit?: string;
  resetVariants?: boolean;
  drumVariants?: Record<string, string>;
  drumMix?: Record<string, { volume?: number; color?: number }>;
  previewDrum?: { drum: string; layer?: "normal" | "ghost" | "accent"; technique?: string };
  previewKitGroove?: boolean;
  showNotation?: boolean;
  naturalSpacing?: boolean;
  showSource?: boolean;
  showDrumLabels?: boolean;
  barsPerRow?: "auto" | "1" | "2" | "3" | "4";
  cursorStep?: string;
  sidebarOpen?: boolean;
  agentDockOpen?: boolean;
  themeName?: string;
  lang?: string;
  selectCell?: { bar: number; drum: number; cell: number };
  goHome?: boolean;
  openModal?: string | null;
}
