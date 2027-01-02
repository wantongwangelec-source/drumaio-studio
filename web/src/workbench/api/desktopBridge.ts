import {
  isValidLanguagePreference,
  resolveUiLang,
  type Lang,
  type LanguagePreference,
} from "../i18n";
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentAuditEntry,
  AgentChatEvent,
  AgentPolicyState,
  AgentPublicSettings,
  AgentSettingsPatch,
  CliModelDiscoveryResult,
  DetectedLocalCli,
  McpStatus,
  PolicyDecision,
  SkillRecord,
  UIPatchOp,
  WorkbenchCommand,
  WorkspaceUIState,
} from "../ui-overlay/types";

export interface AISettings {
  endpoint: string;
  model: string;
  key: string;
}

import { isCursorStepMode, type CursorStepMode } from "../../drummer-shared/utils/cursor";
import { sanitizeDrumMix, type DrumMixMap } from "../../drummer-shared/domain/drumMix";

export type TranscriptionRoute = "auto" | "omr" | "adt" | "ai";

export function isValidTranscriptionRoute(value: unknown): value is TranscriptionRoute {
  return value === "auto" || value === "omr" || value === "adt" || value === "ai";
}

export type PdfImportMode = "ask" | "ai-vision" | "local-omr";

export type VideoImportMode = "ask" | "ai-vision" | "local-omr" | "local-adt" | "local-auto";

export function isValidPdfImportMode(value: unknown): value is PdfImportMode {
  return value === "ask" || value === "ai-vision" || value === "local-omr";
}

export function isValidVideoImportMode(value: unknown): value is VideoImportMode {
  return (
    value === "ask" ||
    value === "ai-vision" ||
    value === "local-omr" ||
    value === "local-adt" ||
    value === "local-auto"
  );
}

import { isGhostNoteStyle, type GhostNoteStyle } from "../../drummer-shared/utils/vexflowRenderer";

export type BarsPerRowPreference = "auto" | "1" | "2" | "3" | "4";

export type CursorStepPreference = CursorStepMode;

export interface DesktopPreferences {
  language?: LanguagePreference;
  theme?: string;
  naturalSpacing?: boolean;
  defaultRoute?: TranscriptionRoute;
  showDrumLabels?: boolean;
  barsPerRow?: BarsPerRowPreference;
  cursorStep?: CursorStepPreference;
  ghostNoteStyle?: GhostNoteStyle;
  drumMix?: DrumMixMap;
  onboardingCompleted?: boolean;
  pdfImportMode?: PdfImportMode;
  videoImportMode?: VideoImportMode;
}

export type UpdateInstallMode = "win-portable" | "win-nsis" | "mac-zip" | "manual";
export type UpdateMirrorMode = "auto" | "cn" | "global";

export interface DiagnosticsInfo {
  logsDir: string;
  system: string;
}

export interface DiagnosticsExportResult {
  canceled: boolean;
  path?: string;
  bytes?: number;
}

export interface SystemStatus {
  platform: string;
  arch: string;
  osRelease: string;
  totalMemBytes: number | null;
  availableMemBytes: number | null;
  totalMemGiB?: number | null;
  availableMemGiB?: number | null;
  lowMemory: boolean;
  lowMemoryReason: "low-total" | "low-available" | null;
  safeModeRecovered: boolean;
}

export interface UpdateState {
  status: "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error";
  currentVersion: string;
  availableVersion?: string;
  progress?: number;
  error?: string;
  canInstall: boolean;
  installMode?: UpdateInstallMode;
  repo?: string;
  mirror?: UpdateMirrorMode;
  manualReason?: string | null;
  autoCheck?: boolean;
  autoDownload?: boolean;
  hasToken?: boolean;
  releaseURL?: string;
  loaded?: boolean;
}

export interface UpdateSettingsPayload {
  autoCheck: boolean;
  autoDownload: boolean;
  token: string;
  clearToken: boolean;
  mirror?: UpdateMirrorMode;
}

export interface DrumaioDesktopAPI {
  getSystemLanguage?: () => Promise<string>;
  readPreferences?: () => Promise<DesktopPreferences>;
  writePreferences?: (value: DesktopPreferences) => Promise<DesktopPreferences>;
  readUpdateState?: () => Promise<UpdateState>;
  writeUpdateSettings?: (value: UpdateSettingsPayload) => Promise<UpdateState>;
  checkUpdates?: () => Promise<UpdateState>;
  downloadUpdate?: () => Promise<UpdateState>;
  installUpdate?: () => Promise<boolean>;
  openUpdateRelease?: () => Promise<void>;
  onUpdateState?: (cb: (state: UpdateState) => void) => () => void;
  onLibraryChanged?: (
    cb: (info: {
      importedName?: string;
      jobName?: string;
      reloadedSongName?: string;
      action?: string;
      oldName?: string;
      newName?: string;
      deletedName?: string;
    }) => void,
  ) => () => void;
  readAISettings?: () => Promise<AISettings>;
  writeAISettings?: (value: AISettings) => Promise<boolean>;
  writeClipboardText?: (text: string) => Promise<boolean | void>;

  // Diagnostics (Settings → Diagnostics). Export asks main to show a native save dialog
  // unless a destination is given; the bundle never leaves the machine on its own.
  readDiagnosticsInfo?: () => Promise<DiagnosticsInfo>;
  exportDiagnostics?: (payload?: { destination?: string }) => Promise<DiagnosticsExportResult>;
  readSystemStatus?: () => Promise<SystemStatus>;
  /** Fire-and-forget: main rate-limits and only trusts the workbench frame. */
  reportRendererError?: (error: { message: string; stack?: string; source?: string; lineno?: number; colno?: number }) => void;

  // Workspace Live UI Overlay
  readWorkspaceUI?: () => Promise<WorkspaceUIState>;
  patchWorkspaceUI?: (
    ops: UIPatchOp[],
    options?: { summary?: string; source?: string } | string,
    summary?: string,
  ) => Promise<WorkspaceUIState>;
  rollbackWorkspaceUI?: (revision: number) => Promise<WorkspaceUIState>;
  resetWorkspaceUI?: () => Promise<WorkspaceUIState>;
  onWorkspaceUIChanged?: (cb: (state: WorkspaceUIState) => void) => () => void;

  // Skills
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

  // Policy & Audit
  readAgentPolicy?: () => Promise<AgentPolicyState>;
  writeAgentPolicy?: (next: {
    rules?: Record<string, PolicyDecision>;
    maxPatchOps?: number;
  }) => Promise<AgentPolicyState>;
  readAgentAudit?: () => Promise<AgentAuditEntry[]>;

  // Local MCP
  readMcpStatus?: () => Promise<McpStatus>;
  toggleMcp?: (enabled: boolean) => Promise<McpStatus>;

  // Built-in Chat Agent
  readAgentSettings?: () => Promise<AgentPublicSettings>;
  writeAgentSettings?: (patch: AgentSettingsPatch) => Promise<AgentPublicSettings>;
  detectLocalClis?: () => Promise<DetectedLocalCli[]>;
  discoverCliModels?: (payload: {
    preset: AgentPublicSettings["cliPreset"] | string;
    command?: string;
    refresh?: boolean;
  }) => Promise<CliModelDiscoveryResult>;
  sendAgentMessage?: (payload: {
    runId?: string;
    text: string;
    history?: Array<{ role: "user" | "assistant" | "system"; content: string }>;
    modeOverride?: AgentPublicSettings["provider"];
  }) => Promise<{ runId: string; text?: string }>;
  cancelAgentRun?: (runId: string) => Promise<boolean>;
  onAgentEvent?: (cb: (event: AgentChatEvent) => void) => () => void;
  showNotification?: (payload: { title: string; body: string }) => Promise<boolean>;

  // Workbench Command Bus & Approval
  onWorkbenchCommand?: (cb: (cmd: WorkbenchCommand) => void) => () => void;
  sendWorkbenchCommandResult?: (result: {
    requestId: string;
    ok: boolean;
    result?: unknown;
    error?: string;
  }) => void;
  onAgentApprovalRequest?: (cb: (req: AgentApprovalRequest) => void) => () => void;
  sendAgentApprovalResponse?: (res: {
    requestId: string;
    decision: AgentApprovalDecision;
  }) => void;
}

declare global {
  interface Window {
    drumaio?: DrumaioDesktopAPI;
    drumaioPrepareRestart?: () => Promise<boolean>;
  }
}

export function getDesktopBridge(): DrumaioDesktopAPI | null {
  return typeof window !== "undefined" && window.drumaio ? window.drumaio : null;
}

export async function loadInitialPreferences(): Promise<{
  language: Lang;
  languagePref: LanguagePreference;
  theme: string;
  naturalSpacing: boolean;
  defaultRoute: TranscriptionRoute;
  showDrumLabels: boolean;
  barsPerRow: BarsPerRowPreference;
  cursorStep: CursorStepPreference;
  ghostNoteStyle: GhostNoteStyle;
  drumMix: DrumMixMap;
  onboardingCompleted: boolean;
  pdfImportMode: PdfImportMode;
  videoImportMode: VideoImportMode;
}> {
  const bridge = getDesktopBridge();
  let languagePref: LanguagePreference | undefined;
  let theme: string | undefined;
  let naturalSpacing: boolean | undefined;
  let defaultRoute: TranscriptionRoute | undefined;
  let showDrumLabels: boolean | undefined;
  let barsPerRow: BarsPerRowPreference | undefined;
  let cursorStep: CursorStepPreference | undefined;
  let ghostNoteStyle: GhostNoteStyle | undefined;
  let drumMix: DrumMixMap | undefined;
  let onboardingCompleted: boolean | undefined;
  let pdfImportMode: PdfImportMode | undefined;
  let videoImportMode: VideoImportMode | undefined;

  if (bridge?.readPreferences) {
    try {
      const prefs = await bridge.readPreferences();
      if (isValidLanguagePreference(prefs.language)) languagePref = prefs.language;
      if (prefs.theme) theme = prefs.theme;
      if (typeof prefs.naturalSpacing === "boolean") naturalSpacing = prefs.naturalSpacing;
      if (isValidTranscriptionRoute(prefs.defaultRoute)) {
        defaultRoute = prefs.defaultRoute;
      }
      if (typeof prefs.showDrumLabels === "boolean") showDrumLabels = prefs.showDrumLabels;
      if (
        prefs.barsPerRow === "auto" ||
        prefs.barsPerRow === "1" ||
        prefs.barsPerRow === "2" ||
        prefs.barsPerRow === "3" ||
        prefs.barsPerRow === "4"
      ) {
        barsPerRow = prefs.barsPerRow;
      }
      if (isCursorStepMode(prefs.cursorStep)) {
        cursorStep = prefs.cursorStep;
      }
      if (prefs.drumMix && typeof prefs.drumMix === "object") {
        drumMix = sanitizeDrumMix(prefs.drumMix);
      }
      if (typeof prefs.onboardingCompleted === "boolean") {
        onboardingCompleted = prefs.onboardingCompleted;
      }
      if (isValidPdfImportMode(prefs.pdfImportMode)) {
        pdfImportMode = prefs.pdfImportMode;
      }
      if (isValidVideoImportMode(prefs.videoImportMode)) {
        videoImportMode = prefs.videoImportMode;
      }
    } catch {
      // fall through
    }
  }

  if (!languagePref && typeof localStorage !== "undefined") {
    const saved = localStorage.getItem("drumaio.language");
    if (isValidLanguagePreference(saved)) languagePref = saved;
  }

  let systemLang: string | undefined;
  if (bridge?.getSystemLanguage) {
    try {
      const sys = await bridge.getSystemLanguage();
      if (typeof sys === "string") systemLang = sys;
    } catch {
      // fall through
    }
  }

  const effectivePref: LanguagePreference = languagePref || "system";
  const language: Lang = resolveUiLang(effectivePref, systemLang);

  if (!theme && typeof localStorage !== "undefined") {
    theme = localStorage.getItem("drumaio.theme") || undefined;
  }
  if (naturalSpacing === undefined && typeof localStorage !== "undefined") {
    const savedNat = localStorage.getItem("drumaio.naturalSpacing");
    if (savedNat === "1" || savedNat === "0") {
      naturalSpacing = savedNat === "1";
    }
  }
  if (!defaultRoute && typeof localStorage !== "undefined") {
    const savedRoute = localStorage.getItem("drumaio.defaultRoute");
    if (isValidTranscriptionRoute(savedRoute)) {
      defaultRoute = savedRoute;
    }
  }
  if (showDrumLabels === undefined && typeof localStorage !== "undefined") {
    const savedLabels = localStorage.getItem("drumaio.showDrumLabels");
    if (savedLabels === "1" || savedLabels === "0") {
      showDrumLabels = savedLabels === "1";
    }
  }
  if (!barsPerRow && typeof localStorage !== "undefined") {
    const savedBpr = localStorage.getItem("drumaio.barsPerRow");
    if (
      savedBpr === "auto" ||
      savedBpr === "1" ||
      savedBpr === "2" ||
      savedBpr === "3" ||
      savedBpr === "4"
    ) {
      barsPerRow = savedBpr;
    }
  }
  if (!cursorStep && typeof localStorage !== "undefined") {
    const savedStep = localStorage.getItem("drumaio.cursorStep");
    if (isCursorStepMode(savedStep)) {
      cursorStep = savedStep;
    }
  }
  if (!ghostNoteStyle && typeof localStorage !== "undefined") {
    const savedGhost = localStorage.getItem("drumaio.ghostNoteStyle");
    if (isGhostNoteStyle(savedGhost)) {
      ghostNoteStyle = savedGhost;
    }
  }
  if (!drumMix && typeof localStorage !== "undefined") {
    try {
      const savedMix = localStorage.getItem("drumaio.drumMix");
      if (savedMix) drumMix = sanitizeDrumMix(JSON.parse(savedMix));
    } catch {
      // ignore malformed stored mix
    }
  }
  if (onboardingCompleted === undefined && typeof localStorage !== "undefined") {
    const savedTour = localStorage.getItem("drumaio.onboardingCompleted");
    if (savedTour === "1" || savedTour === "0") {
      onboardingCompleted = savedTour === "1";
    }
  }
  if (!pdfImportMode && typeof localStorage !== "undefined") {
    const savedPdfMode = localStorage.getItem("drumaio.pdfImportMode");
    if (isValidPdfImportMode(savedPdfMode)) pdfImportMode = savedPdfMode;
  }
  if (!videoImportMode && typeof localStorage !== "undefined") {
    const savedVideoMode = localStorage.getItem("drumaio.videoImportMode");
    if (isValidVideoImportMode(savedVideoMode)) videoImportMode = savedVideoMode;
  }

  return {
    language,
    languagePref: effectivePref,
    theme: theme || "Light",
    naturalSpacing: Boolean(naturalSpacing),
    defaultRoute: defaultRoute || "auto",
    showDrumLabels: Boolean(showDrumLabels),
    barsPerRow: barsPerRow || "auto",
    cursorStep: cursorStep || "sixteenth",
    ghostNoteStyle: ghostNoteStyle || "small",
    drumMix: drumMix || {},
    onboardingCompleted: Boolean(onboardingCompleted),
    pdfImportMode: pdfImportMode || "ask",
    videoImportMode: videoImportMode || "ask",
  };
}

export function persistDesktopPreferences(prefs: DesktopPreferences): void {
  try {
    if (prefs.language) localStorage.setItem("drumaio.language", prefs.language);
    if (prefs.theme) localStorage.setItem("drumaio.theme", prefs.theme);
    if (typeof prefs.naturalSpacing === "boolean") {
      localStorage.setItem("drumaio.naturalSpacing", prefs.naturalSpacing ? "1" : "0");
    }
    if (prefs.defaultRoute) {
      localStorage.setItem("drumaio.defaultRoute", prefs.defaultRoute);
    }
    if (typeof prefs.showDrumLabels === "boolean") {
      localStorage.setItem("drumaio.showDrumLabels", prefs.showDrumLabels ? "1" : "0");
    }
    if (prefs.barsPerRow) {
      localStorage.setItem("drumaio.barsPerRow", prefs.barsPerRow);
    }
    if (prefs.cursorStep) {
      localStorage.setItem("drumaio.cursorStep", prefs.cursorStep);
    }
    if (prefs.ghostNoteStyle && isGhostNoteStyle(prefs.ghostNoteStyle)) {
      localStorage.setItem("drumaio.ghostNoteStyle", prefs.ghostNoteStyle);
    }
    if (prefs.drumMix) {
      const cleanMix = sanitizeDrumMix(prefs.drumMix);
      if (Object.keys(cleanMix).length > 0) {
        localStorage.setItem("drumaio.drumMix", JSON.stringify(cleanMix));
      } else {
        localStorage.removeItem("drumaio.drumMix");
      }
    }
    if (typeof prefs.onboardingCompleted === "boolean") {
      localStorage.setItem("drumaio.onboardingCompleted", prefs.onboardingCompleted ? "1" : "0");
    }
    if (prefs.pdfImportMode && isValidPdfImportMode(prefs.pdfImportMode)) {
      localStorage.setItem("drumaio.pdfImportMode", prefs.pdfImportMode);
    }
    if (prefs.videoImportMode && isValidVideoImportMode(prefs.videoImportMode)) {
      localStorage.setItem("drumaio.videoImportMode", prefs.videoImportMode);
    }
  } catch {
    // ignore storage restrictions
  }
  const bridge = getDesktopBridge();
  if (bridge?.writePreferences) {
    void bridge.writePreferences(prefs).catch(() => {});
  }
}
