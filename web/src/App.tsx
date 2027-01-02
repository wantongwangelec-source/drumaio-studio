import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, Radio, X } from "lucide-react";
import {
  CELL_ACCENT,
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_GHOST,
  CELL_GRACE,
  CELL_NORMAL,
  CELL_OFF,
  CELL_ROLL,
  CELL_SECOND_32,
  isDrumKitId,
  type BarSticking,
  type CellState,
  type DrumKitId,
  type DynamicsMode,
  type Hand,
  type PatternDynamics,
  type PatternTuplet,
  type TimeSignature,
  type TupletHitKind,
} from "./drummer-shared/types/pattern";
import { isCursorStepMode, type CursorStepMode } from "./drummer-shared/utils/cursor";
import { isGhostNoteStyle, type GhostNoteStyle } from "./drummer-shared/utils/vexflowRenderer";
import { sanitizeDrumMix, type DrumMixMap } from "./drummer-shared/domain/drumMix";
import { attacks, canHaveSticking, stickingHandAt, VALID_HANDS } from "./drummer-shared/domain/sticking";
import { drumTechniques, parseTechniqueKey, TECHNIQUE_MARKS, techniqueKey, type CellTechniques, type DrumTechnique } from "./drummer-shared/domain/techniques";
import { clearCellSticking, editCellSticking, pruneSongSticking } from "./workbench/editor/sticking";
import { editCellTechnique, pruneCellTechniques } from "./workbench/editor/techniques";
import { resolveEditedHiHats } from "./workbench/editor/hiHatEditing";
import { applyTheme, getThemeByName } from "./drummer-shared/styles/themes";
import {
  cleanTupletGrace,
  cycleDynamicsList,
  findCoveringTuplet,
  hasLossyTupletSourceStates,
  migrateRangeGridToTuplet,
  tupletCellState,
  tupletRangeOf,
} from "./drummer-shared/utils/specialNotes";
import type { MarqueeRange } from "./drummer-shared/components/DrumGrid/DrumGrid";
import {
  getDesktopBridge,
  isValidPdfImportMode,
  isValidTranscriptionRoute,
  isValidVideoImportMode,
  loadInitialPreferences,
  persistDesktopPreferences,
  type AISettings,
  type DesktopPreferences,
  type PdfImportMode,
  type SystemStatus,
  type TranscriptionRoute,
  type UpdateState,
  type VideoImportMode,
} from "./workbench/api/desktopBridge";
import {
  buildSavePayload,
  studioApi,
  type GrooveFeel,
  type LanBroadcastStatus,
  type LanReceiveStatus,
  type LibrarySongItem,
  type ScoreVersion,
  type SongPayload,
  type ExpertChange,
} from "./workbench/api/client";
import { ExpertReviewPanel, expertConfirmation } from "./workbench/components/ExpertReviewPanel";
import { applyScoreEdits, applySections, type ScoreEdits, type ScoreSection } from "./workbench/editor/scoreTools";
import { inLayer, layerCss, layerStatus, markLayer, type Layer } from "./workbench/editor/layers";
import { sanitizePlayer, type Player } from "./workbench/editor/player";
import { levelPrompt, retranscribePrompt, type AgentDraft, type AgentLevel, type AgentTask } from "./workbench/editor/levels";
import { keepAsWritten } from "./workbench/editor/audioReview";
import { ScoreCheckPanel } from "./workbench/components/ScoreCheckPanel";
import { applyExpertSelection, availableExpertChanges, expertKey, type ExpertAction } from "./workbench/editor/expertReview";
import { barCellCounts, playbackPosition, WorkbenchAudioEngine, type ListenFocus, type PlaybackState, type PracticeOptions } from "./workbench/audio/engine";
import { backingTimeline } from "./workbench/audio/sourceTimeline";
import { createStageProgressTracker } from "./workbench/utils/stageProgress";
import { PracticeModal } from "./workbench/components/modals/PracticeModal";
import { DraftModal } from "./workbench/components/modals/DraftModal";
import { BackingOffsetModal } from "./workbench/components/modals/BackingOffsetModal";
import {
  BoundedHistory,
  clearBarAt,
  cloneSnapshot,
  computeBarStarts,
  deleteBarAt,
  duplicateBarAfter,
  fillDrumRowInBar,
  insertBarAfter,
  insertBarBefore,
  pasteBarIntoSong,
  transformDrumRowInBar,
  type CopiedBarData,
  type EditorSnapshot,
} from "./workbench/editor/history";
import {
  applyBatchStateToMarquee,
  extendMarqueeFromKeyboard,
  moveCellCursor,
  toggleAccentPreserving32,
  toggleGhostPreserving32,
} from "./workbench/editor/keyboard";
import {
  scaleTupletExact,
  subdivideTupletSlot,
  type TupletSubdivideMode,
} from "./workbench/editor/tupletSubdivide";
import {
  collapseSongTupletsToShuffle,
  tryCollapseTupletToShuffle,
} from "./workbench/editor/shuffleCollapse";
import {
  DRUMMER_LANGUAGE_OPTIONS,
  ensureLocaleLoaded,
  isChinese,
  isValidLanguagePreference,
  languageTag,
  normalizeLanguagePreference,
  resolveUiLang,
  tPair,
  tr,
  type Lang,
  type LanguagePreference,
} from "./workbench/i18n";
import { meterLabel } from "./workbench/components/MeterPopover";
import { barSteps, sameMeter } from "./drummer-shared/domain/meter";
import { reflowSongMeter, setBarMeter } from "./drummer-shared/domain/meterReflow";
import { shiftSongBarlines } from "./workbench/editor/barlineShift";
import { themes } from "./drummer-shared/styles/themes";
import { TopBar } from "./workbench/components/TopBar";
import { ImportHub, type ImportJobBanner } from "./workbench/components/ImportHub";
import { LibrarySidebar } from "./workbench/components/LibrarySidebar";
import { EditorToolbar, type BarsPerRowMode } from "./workbench/components/EditorToolbar";
import { BarCard } from "./workbench/components/BarCard";
import { AgentDock } from "./workbench/components/AgentDock";
import { notifySystem } from "./workbench/components/agent/helpers";
import { ApprovalModal } from "./workbench/components/ApprovalModal";
import { ContextMenu, type ContextMenuItem } from "./workbench/components/ContextMenu";
import { CommandPalette, type CommandPaletteAction } from "./workbench/components/CommandPalette";
import { EXPORT_FORMATS, formatExportLabel } from "./workbench/components/exportFormats";
import { ShortcutsModal } from "./workbench/components/ShortcutsModal";
import { OnboardingTour } from "./workbench/components/OnboardingTour";
import { ONBOARDING_STEPS, createStarterGrooveSong, isTutorialDemoSong } from "./workbench/onboarding/steps";
import {
  Badge,
  Button,
  Input,
  Kbd,
  ModalDialog,
  PortalContainerProvider,
  Switch,
  TooltipProvider,
} from "./workbench/ui";
import { executeWorkbenchCommand, type WorkbenchCommandContext } from "./workbench/agent/commandBus";
import {
  applyOverlayThemeTokens,
  OverlaySlot,
} from "./workbench/ui-overlay/OverlayRenderer";
import type {
  AgentApprovalDecision,
  AgentApprovalRequest,
  AgentPublicSettings,
  AgentSettingsPatch,
  DetectedLocalCli,
  WorkspaceUIState,
} from "./workbench/ui-overlay/types";
import { isAIReady, type AIProviderMode } from "./workbench/utils/aiConfig";
import {
  AIImportModal,
  FullScoreModal,
  PerformanceModal,
  SettingsModal,
  type SettingsTab,
} from "./workbench/components/modals/WorkbenchModals";

const EMPTY_DYNAMICS: PatternDynamics[] = [];
const EMPTY_BAR_GRID: CellState[][] = [];
const EMPTY_PALETTE_ACTIONS: CommandPaletteAction[] = [];

const DEFAULT_WORKSPACE_UI_STATE: WorkspaceUIState = {
  revision: 0,
  safeMode: false,
  history: [],
  spec: {
    schemaVersion: 1,
    density: "default",
    themeTokens: {},
    slots: {
      "topbar.extra": { nodeIds: [], hiddenControls: [] },
      "toolbar.extra": { nodeIds: [], hiddenControls: [] },
      "workspace.top": { nodeIds: [], hiddenControls: [] },
      "rightDock.widgets": { nodeIds: [], hiddenControls: [] },
    },
    nodes: {},
    state: {},
    computed: {},
    shortcuts: {},
    macros: {},
    widgets: {},
  },
};

function formatShortcutCombo(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("ctrl");
  if (e.altKey) parts.push("alt");
  if (e.shiftKey) parts.push("shift");
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  parts.push(key);
  return parts.join("+");
}

const SCORE_EXTS = new Set([
  "mid", "midi", "musicxml", "xml", "mxl",
  "gp3", "gp4", "gp5", "gpx", "gp", "gp6", "gp7", "gp8", "gtp",
  "zip", "dmo", "json",
]);
const AUDIO_EXTS = new Set(["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"]);
const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp"]);

function fileExt(filename: string): string {
  const parts = filename.split(".");
  return parts.length > 1 ? parts.pop()!.toLowerCase() : "";
}

function fileStem(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").trim() || filename.trim();
}

function isScoreFile(filename: string): boolean {
  return SCORE_EXTS.has(fileExt(filename));
}

function isAudioFile(filename: string): boolean {
  return AUDIO_EXTS.has(fileExt(filename));
}

function isImageFile(filename: string): boolean {
  return IMAGE_EXTS.has(fileExt(filename));
}

function suggestUniqueSongName(base: string, existingNames: Set<string>): string {
  const trimmed = base.trim() || "Untitled";
  if (!existingNames.has(trimmed)) return trimmed;
  let i = 2;
  while (existingNames.has(`${trimmed} (${i})`)) {
    i += 1;
  }
  return `${trimmed} (${i})`;
}

type IntakeKind = "score-conflict" | "audio-conflict" | "audio-on-song" | "score-on-song";

function extractWarningBarNumbers(text: string, totalBars: number): number[] {
  const regex = /\[(\s*\d+(?:\s*,\s*\d+)*\s*)\]/g;
  const out = new Set<number>();
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    for (const raw of match[1].split(",")) {
      const n = Number(raw.trim());
      if (Number.isInteger(n) && n >= 1 && n <= totalBars) out.add(n);
    }
  }
  return Array.from(out);
}

const VIDEO_CHOICE_EXTS = new Set(["mp4", "mov", "mkv", "webm", "avi"]);

function getMediaChoiceKind(filename: string): "pdf" | "video" | null {
  const ext = filename.split(".").pop()?.toLowerCase() || "";
  if (ext === "pdf") return "pdf";
  if (VIDEO_CHOICE_EXTS.has(ext)) return "video";
  return null;
}

function isAdtReview(text: string): boolean {
  return /^ADT (timing|hi-hat) \[/.test(text);
}

function reviewLabel(text: string, lang: Lang): string {
  if (!isAdtReview(text)) return text;
  const bars = text.slice(text.indexOf("["));
  const label = text.startsWith("ADT timing")
    ? tPair(lang, "核对节拍与原曲的对齐位置", "Check timing against the audio")
    : tPair(lang, "核对踩镲密度和开合", "Check hi-hat density and articulation");
  return label + " " + bars;
}

function renderWarningWithBarJumps(
  text: string,
  totalBars: number,
  onJump: (barIdx: number) => void,
): React.ReactNode {
  const regex = /\[(\s*\d+(?:\s*,\s*\d+)*\s*)\]/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const nums = match[1]
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= totalBars);
    if (nums.length === 0) {
      nodes.push(match[0]);
    } else {
      nodes.push(
        <span key={`grp-${match.index}`} className="wb-jump-group">
          {"["}
          {nums.map((n, idx) => (
            <React.Fragment key={`${match!.index}-${n}-${idx}`}>
              {idx > 0 && " "}
              <button
                type="button"
                className="wb-jump-chip"
                onClick={() => onJump(n - 1)}
              >
                #{n}
              </button>
            </React.Fragment>
          ))}
          {"]"}
        </span>,
      );
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function makeSnapshot(song: SongPayload): EditorSnapshot {
  return cloneSnapshot({
    grid: song.grid,
    total: song.total,
    bpm: song.bpm,
    offsetMs: song.offsetMs,
    sourceTempo: song.sourceTempo,
    grooveFeel: song.grooveFeel,
    meter: song.meter,
    cellsPerBar: song.cellsPerBar,
    barBpm: song.barBpm || {},
    bars: song.bars,
    dynamics: song.dynamics || [],
    systemBreaks: song.systemBreaks || [],
    sectionMarks: song.sectionMarks ?? {},
    layerReview: song.layerReview ?? {},
    audioReview: song.audioReview ?? {},
    loopRange: song.loopRange,
    warnings: song.warnings || [],
    ...(song.expertReview ? { expertDecisions: song.expertDecisions ?? {} } : {}),
  });
}

type CopiedBarClipboard = CopiedBarData;

export const App: React.FC = () => {
  const [languagePref, setLanguagePref] = useState<LanguagePreference>(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.language") : null;
    return isValidLanguagePreference(saved) ? saved : "system";
  });
  const [lang, setLang] = useState<Lang>(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.language") : null;
    const pref = isValidLanguagePreference(saved) ? saved : "system";
    return resolveUiLang(pref);
  });
  const [, setLocaleTick] = useState(0);
  useEffect(() => {
    let active = true;
    void ensureLocaleLoaded(lang).then(() => {
      if (active) setLocaleTick((n) => n + 1);
    });
    return () => { active = false; };
  }, [lang]);

  const [themeName, setThemeName] = useState<string>(
    () => (typeof localStorage !== "undefined" && localStorage.getItem("drumaio.theme")) || "Light",
  );
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const raw = typeof localStorage !== "undefined" ? Number(localStorage.getItem("drumaio.sidebarWidth")) : NaN;
    return Number.isFinite(raw) && raw >= 200 && raw <= 440 ? raw : 248;
  });
  const [rightPaneWidth, setRightPaneWidth] = useState<number>(() => {
    const raw = typeof localStorage !== "undefined" ? Number(localStorage.getItem("drumaio.agentDockWidth")) : NaN;
    return Number.isFinite(raw) && raw >= 300 && raw <= 720 ? raw : 390;
  });
  const [importStep, setImportStep] = useState(8);
  const [drumKit, setDrumKit] = useState<DrumKitId>(() => {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.drumKit") : null;
    return isDrumKitId(raw) ? raw : "rock";
  });
  const [drumVariants, setDrumVariants] = useState<Record<string, string>>(() => {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.drumVariants") : null;
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [drumMix, setDrumMix] = useState<DrumMixMap>(() => {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.drumMix") : null;
      return raw ? sanitizeDrumMix(JSON.parse(raw)) : {};
    } catch {
      return {};
    }
  });
  const [songs, setSongs] = useState<LibrarySongItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [song, setSong] = useState<SongPayload | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusText, setStatusTextRaw] = useState("");
  /** `error` only while the current message reports a failure; any later message resets it. */
  const [statusError, setStatusError] = useState(false);
  const [busyCount, setBusyCount] = useState(0);
  const [submittingImport, setSubmittingImport] = useState<{ name: string; stage: string } | null>(null);
  const [trackedImportName, setTrackedImportName] = useState<string | null>(null);
  const importLockedRef = useRef(false);
  // Every ordinary status update (progress, result, save state) is informational; errors opt in
  // explicitly via `reportError` so the status bar can colour and persist them.
  const setStatusText = useCallback((text: string) => {
    setStatusError(false);
    setStatusTextRaw(text);
  }, []);
  /** Put a failure in the status bar (in addition to any modal alert the flow already shows). */
  const reportError = useCallback((err: unknown) => {
    setStatusError(true);
    setStatusTextRaw(err instanceof Error ? err.message : String(err));
  }, []);

  const [showNotation, setShowNotation] = useState(true);
  const [naturalSpacing, setNaturalSpacing] = useState<boolean>(
    () => typeof localStorage !== "undefined" && localStorage.getItem("drumaio.naturalSpacing") === "1",
  );
  const [defaultRoute, setDefaultRoute] = useState<TranscriptionRoute>(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.defaultRoute") : null;
    return isValidTranscriptionRoute(saved) ? saved : "auto";
  });
  const [pdfImportMode, setPdfImportMode] = useState<PdfImportMode>(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.pdfImportMode") : null;
    return isValidPdfImportMode(saved) ? saved : "ask";
  });
  const [videoImportMode, setVideoImportMode] = useState<VideoImportMode>(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.videoImportMode") : null;
    return isValidVideoImportMode(saved) ? saved : "ask";
  });
  const [aiImportInitialFile, setAiImportInitialFile] = useState<File | null>(null);
  const [aiImportSeed, setAiImportSeed] = useState<{
    scoreName?: string;
    sourceSong?: string | null;
    forceVision?: boolean;
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [intakeState, setIntakeState] = useState<{
    kind: IntakeKind;
    file: File;
    step: number;
    nameDraft: string;
    overwrite: boolean;
  } | null>(null);
  const [cancellingJob, setCancellingJob] = useState(false);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel: string;
    danger?: boolean;
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  const confirmDialogRef = useRef<typeof confirmDialog>(null);
  confirmDialogRef.current = confirmDialog;
  const resolveConfirm = useCallback((confirmed: boolean) => {
    const pending = confirmDialogRef.current;
    confirmDialogRef.current = null;
    setConfirmDialog(null);
    pending?.resolve(confirmed);
  }, []);
  const requestConfirm = useCallback(
    (opts: {
      title: string;
      message: string;
      confirmLabel: string;
      cancelLabel: string;
      danger?: boolean;
    }) =>
      new Promise<boolean>((resolve) => {
        const prev = confirmDialogRef.current;
        if (prev) prev.resolve(false);
        setConfirmDialog({ ...opts, resolve });
      }),
    [],
  );
  useEffect(() => {
    return () => {
      const pending = confirmDialogRef.current;
      confirmDialogRef.current = null;
      pending?.resolve(false);
    };
  }, []);
  const [showSource, setShowSource] = useState(false);
  const [followPlayback, setFollowPlayback] = useState(true);
  const [barsPerRow, setBarsPerRow] = useState<BarsPerRowMode>(() => {
    const saved =
      typeof localStorage !== "undefined"
        ? localStorage.getItem("drumaio.barsPerRow") || localStorage.getItem("drumaio_bars_per_row")
        : null;
    return saved === "1" || saved === "2" || saved === "3" || saved === "4" || saved === "auto" ? saved : "auto";
  });
  const [showDrumLabels, setShowDrumLabels] = useState<boolean>(
    () => typeof localStorage !== "undefined" && localStorage.getItem("drumaio.showDrumLabels") === "1",
  );
  const [cursorStep, setCursorStep] = useState<CursorStepMode>(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.cursorStep") : null;
    return isCursorStepMode(saved) ? saved : "sixteenth";
  });
  const [ghostNoteStyle, setGhostNoteStyle] = useState<GhostNoteStyle>(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("drumaio.ghostNoteStyle") : null;
    return isGhostNoteStyle(saved) ? saved : "small";
  });
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.ghostNoteStyle = ghostNoteStyle;
      window.dispatchEvent(new Event("drumaio:ghost-style-change"));
    }
  }, [ghostNoteStyle]);
  const { expertGroups, practiceCount } = useMemo(() => {
    const groups = availableExpertChanges(song);
    return {
      expertGroups: groups,
      practiceCount: groups.pending.filter(c => c.practice).length,
    };
  }, [song]);
  const hasExpertReview = expertGroups.pending.length + expertGroups.applied.length > 0;
  const correctionCount = expertGroups.pending.length - practiceCount;
  const hasNotices = Boolean(song) && (song!.reviewStatus === "candidate" || song!.warnings.length > 0 || hasExpertReview);
  const [dragActive, setDragActive] = useState(false);
  const [barJumpDraft, setBarJumpDraft] = useState("");
  const [portalRoot, setPortalRoot] = useState<HTMLDivElement | null>(null);

  const [playRate, setPlayRate] = useState(1);
  const [drumVol, setDrumVol] = useState(0.85);
  const [bgmVol, setBgmVol] = useState(0.7);
  const [playback, setPlayback] = useState<PlaybackState>({
    playing: false,
    barIndex: 0,
    cellIndex: 0,
    auditionBar: null,
  });
  const [auditionOnce, setAuditionOnce] = useState(false);
  const auditionOnceRef = useRef(false);
  useEffect(() => {
    if (!playback.playing && auditionOnceRef.current) {
      auditionOnceRef.current = false;
      setAuditionOnce(false);
    }
  }, [playback.playing]);

  const [selectedCell, setSelectedCell] = useState<{ bar: number; drum: number; cell: number } | null>(null);
  const [cursorPos, setCursorPos] = useState<{ bar: number; cell: number } | null>(null);
  const [kbNavActive, setKbNavActive] = useState(false);
  const [marquee, setMarquee] = useState<MarqueeRange | null>(null);
  const [copiedBar, setCopiedBar] = useState<CopiedBarClipboard | null>(null);

  const [aiSettings, setAISettings] = useState<AISettings>({ endpoint: "", model: "", key: "" });
  const [agentSettings, setAgentSettings] = useState<AgentPublicSettings | null>(null);
  const [detectedClis, setDetectedClis] = useState<DetectedLocalCli[]>([]);
  const [aiProvider, setAIProvider] = useState<AIProviderMode | null>(() => {
    if (typeof localStorage === "undefined") return null;
    const saved = localStorage.getItem("drumaio.aiTranscribeProvider");
    return saved === "api" || saved === "local-cli" ? saved : null;
  });
  const aiConfigured = useMemo(
    () => isAIReady({ preferredProvider: aiProvider, aiSettings, agentSettings, detectedClis }),
    [agentSettings, aiProvider, aiSettings, detectedClis],
  );
  const [updateState, setUpdateState] = useState<UpdateState>({
    status: "idle",
    currentVersion: "",
    canInstall: false,
    loaded: false,
  });

  const [modal, setModal] = useState<
    null | "aiImport" | "fullScore" | "performance" | "practice" | "draft" | "offset"
  >(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [detectingTempo, setDetectingTempo] = useState(false);
  const [separatingStems, setSeparatingStems] = useState(false);
  const [rightDockMode, setRightDockMode] = useState<"agent" | "check">("agent");
  const [listenFocus, setListenFocus] = useState<ListenFocus>("");
  const [layer, setLayer] = useState<Layer | "">("");
  const [layerSolo, setLayerSolo] = useState(false);
  const [player, setPlayer] = useState<Player>(() => {
    try {
      return sanitizePlayer(JSON.parse(localStorage.getItem("studio.player") || "null"));
    } catch {
      return sanitizePlayer(null);
    }
  });
  const handleChangePlayer = useCallback((next: Player) => {
    const clean = sanitizePlayer(next);
    setPlayer(clean);
    localStorage.setItem("studio.player", JSON.stringify(clean));
  }, []);
  const [practice, setPractice] = useState<PracticeOptions>({});
  const practiceRun = useRef(0);
  const [lanShare, setLanShare] = useState<{ kind: "receive" } | { kind: "send"; songName: string } | null>(null);
  const [lanReceiveError, setLanReceiveError] = useState("");
  const [lanReceiveStatus, setLanReceiveStatus] = useState<LanReceiveStatus | null>(null);
  const [lanResponding, setLanResponding] = useState(false);
  const [lanSendError, setLanSendError] = useState("");
  const [lanBroadcast, setLanBroadcast] = useState<LanBroadcastStatus | null>(null);
  const [lanExpandShuffle, setLanExpandShuffle] = useState(true);
  const [lanSendStarted, setLanSendStarted] = useState(false);
  const lanReceiverQueue = useRef(Promise.resolve());
  const lanBroadcasterQueue = useRef(Promise.resolve());
  const handledLanImportsRef = useRef<Set<string>>(new Set());
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [agentDockOpen, setAgentDockOpen] = useState(false);
  const agentDockOpenRef = useRef(false);
  agentDockOpenRef.current = agentDockOpen;
  const [agentDraft, setAgentDraft] = useState<AgentDraft | null>(null);
  const [agentTask, setAgentTask] = useState<AgentTask | null>(null);
  const [runningLevel, setRunningLevel] = useState<AgentLevel | null>(null);
  const [versions, setVersions] = useState<ScoreVersion[]>([]);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState(0);
  const tutorialDemoActiveRef = useRef(false);
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const [uiState, setUIState] = useState<WorkspaceUIState>(DEFAULT_WORKSPACE_UI_STATE);
  const [approvalQueue, setApprovalQueue] = useState<AgentApprovalRequest[]>([]);

  const audioRef = useRef<WorkbenchAudioEngine | null>(null);
  if (!audioRef.current) audioRef.current = new WorkbenchAudioEngine();
  const historyRef = useRef(new BoundedHistory<EditorSnapshot>(80));
  const songRef = useRef<SongPayload | null>(null);
  const songsRef = useRef<LibrarySongItem[]>([]);
  const busyRef = useRef(0);
  const selectedCellRef = useRef<{ bar: number; drum: number; cell: number } | null>(null);
  const cursorPosRef = useRef<{ bar: number; cell: number } | null>(null);
  const marqueeRef = useRef<MarqueeRange | null>(null);
  const copiedBarRef = useRef<CopiedBarClipboard | null>(null);
  const playbackRef = useRef<PlaybackState>(playback);
  const autoOpenedImportRef = useRef<string | null>(null);
  const barGridsCacheRef = useRef<{ key: string; cpb: number; grid: CellState[][] | null; bars: CellState[][][] }>({
    key: "",
    cpb: 0,
    grid: null,
    bars: [],
  });
  const langRef = useRef<Lang>(lang);
  const themeNameRef = useRef<string>(themeName);
  const naturalSpacingRef = useRef<boolean>(naturalSpacing);
  const appliedTokensRef = useRef<string[]>([]);
  const docRevRef = useRef(0);
  const savedRevRef = useRef(0);
  const editorSessionRef = useRef(0);
  const loadSeqRef = useRef(0);
  const restartLockedRef = useRef(false);
  const saveChainRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const dragDepthRef = useRef(0);
  /** Set after render so earlier-declared effects (agent command bus) can trigger "back to home". */
  const goHomeRef = useRef<() => void>(() => {});

  const setCurrentSong = useCallback((next: SongPayload | null) => {
    songRef.current = next;
    setSong(next);
  }, []);
  const replaceCurrentSong = useCallback((next: SongPayload | null) => {
    editorSessionRef.current += 1;
    historyRef.current.clear();
    docRevRef.current = 0;
    savedRevRef.current = 0;
    setCurrentSong(next);
    setLanShare(null);
    setDirty(false);
  }, [setCurrentSong]);
  songsRef.current = songs;
  busyRef.current = busyCount;
  selectedCellRef.current = selectedCell;
  cursorPosRef.current = cursorPos;
  marqueeRef.current = marquee;
  copiedBarRef.current = copiedBar;
  playbackRef.current = playback;
  langRef.current = lang;
  themeNameRef.current = themeName;
  naturalSpacingRef.current = naturalSpacing;

  // Load persisted desktop preferences from DRUMAIO_DATA_DIR/preferences.json on startup
  useEffect(() => {
    let cancelled = false;
    void loadInitialPreferences().then(({
      language,
      languagePref: pref,
      theme,
      naturalSpacing: nat,
      defaultRoute: route,
      showDrumLabels: labels,
      barsPerRow: bpr,
      cursorStep: step,
      ghostNoteStyle: savedGhostStyle,
      drumMix: savedMix,
      onboardingCompleted,
      pdfImportMode: savedPdfMode,
      videoImportMode: savedVideoMode,
    }) => {
      if (cancelled) return;
      setLanguagePref(pref);
      setLang(language);
      setThemeName(theme);
      setNaturalSpacing(nat);
      setDefaultRoute(route);
      setShowDrumLabels(labels);
      setBarsPerRow(bpr);
      setCursorStep(step);
      setGhostNoteStyle(savedGhostStyle);
      setDrumMix(savedMix);
      setPdfImportMode(savedPdfMode);
      setVideoImportMode(savedVideoMode);
      if (!onboardingCompleted) {
        setOnboardingStep(0);
        setOnboardingOpen(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Apply Drummer theme CSS variables + AffrescoUI L1 overlay tokens
  useEffect(() => {
    const theme = getThemeByName(themeName);
    applyTheme(theme);
    appliedTokensRef.current = applyOverlayThemeTokens(
      uiState.safeMode ? {} : uiState.spec.themeTokens || {},
      appliedTokensRef.current,
    );
  }, [themeName, uiState.safeMode, uiState.spec.themeTokens]);

  useEffect(() => {
    document.documentElement.lang = languageTag(lang);
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.title = tr(lang, "brandTitle");
  }, [lang]);

  useEffect(() => {
    audioRef.current?.setDrumKit(drumKit, false);
  }, [drumKit]);

  useEffect(() => {
    audioRef.current?.setVariants(drumVariants);
  }, [drumVariants]);

  useEffect(() => {
    audioRef.current?.setDrumMix(drumMix);
  }, [drumMix]);

  const handleChangeDrumMix = useCallback((next: DrumMixMap) => {
    const clean = sanitizeDrumMix(next);
    setDrumMix(clean);
    audioRef.current?.setDrumMix(clean);
    persistDesktopPreferences({ drumMix: clean });
  }, []);

  const handleSelectDrumKit = useCallback((nextKit: DrumKitId) => {
    setDrumKit(nextKit);
    setDrumVariants({});
    try {
      localStorage.setItem("drumaio.drumKit", nextKit);
      localStorage.removeItem("drumaio.drumVariants");
    } catch {
      // ignore storage quota errors
    }
    audioRef.current?.setVariants({});
    audioRef.current?.setDrumKit(nextKit, true);
  }, []);

  const handleResetKitVariants = useCallback(() => {
    setDrumVariants({});
    try {
      localStorage.removeItem("drumaio.drumVariants");
    } catch {
      // ignore
    }
    audioRef.current?.setVariants({});
    audioRef.current?.setDrumKit(drumKit, true);
  }, [drumKit]);

  const handleSelectDrumVariant = useCallback((drum: string, variant: string) => {
    setDrumVariants((prev) => {
      const next = { ...prev };
      if (!variant) delete next[drum];
      else next[drum] = variant;
      try {
        localStorage.setItem("drumaio.drumVariants", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    audioRef.current?.setSoundVariant(drum, variant);
  }, []);

  const startSidebarResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture?.(e.pointerId);
    const startX = e.clientX;
    const startW = sidebarWidth;
    const minCenter = Math.min(420, Math.max(240, (window.innerWidth || 1280) - 768));
    const rightOpen = agentDockOpen || (!uiState.safeMode && Object.values(uiState.spec.widgets || {}).some((w) => (w.slot || "rightDock.widgets") === "rightDock.widgets"));
    const maxW = Math.min(440, Math.max(200, (window.innerWidth || 1280) - minCenter - (rightOpen ? rightPaneWidth : 0)));
    let latestW = startW;
    const onMove = (ev: PointerEvent) => {
      latestW = Math.max(200, Math.min(maxW, Math.round(startW + (ev.clientX - startX))));
      setSidebarWidth(latestW);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      try {
        target.releasePointerCapture?.(e.pointerId);
        localStorage.setItem("drumaio.sidebarWidth", String(latestW));
      } catch {
        // ignore
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, [agentDockOpen, rightPaneWidth, sidebarWidth, uiState.safeMode, uiState.spec.widgets]);

  const startRightPaneResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture?.(e.pointerId);
    const startX = e.clientX;
    const startW = rightPaneWidth;
    const dirSign = typeof document !== "undefined" && document.documentElement.dir === "rtl" ? 1 : -1;
    const minCenter = Math.min(420, Math.max(240, (window.innerWidth || 1280) - 768));
    const availMax = Math.max(300, (window.innerWidth || 1280) - minCenter - (sidebarOpen ? sidebarWidth : 0));
    const maxW = Math.min(720, Math.max(300, Math.round((window.innerWidth || 1280) * 0.6)), availMax);
    let latestW = startW;
    const onMove = (ev: PointerEvent) => {
      latestW = Math.max(300, Math.min(maxW, Math.round(startW + dirSign * (ev.clientX - startX))));
      setRightPaneWidth(latestW);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      try {
        target.releasePointerCapture?.(e.pointerId);
        localStorage.setItem("drumaio.agentDockWidth", String(latestW));
      } catch {
        // ignore
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, [rightPaneWidth, sidebarOpen, sidebarWidth]);

  const handleChangeTheme = useCallback((nextTheme: string) => {
    setThemeName(nextTheme);
    persistDesktopPreferences({ theme: nextTheme });
  }, []);

  const handleChangeLanguagePref = useCallback((nextPref: LanguagePreference) => {
    setLanguagePref(nextPref);
    persistDesktopPreferences({ language: nextPref });
    const bridge = getDesktopBridge();
    if (nextPref === "system" && bridge?.getSystemLanguage) {
      void bridge
        .getSystemLanguage()
        .then((sys) => setLang(resolveUiLang("system", sys)))
        .catch(() => setLang(resolveUiLang("system")));
    } else {
      setLang(resolveUiLang(nextPref));
    }
  }, []);

  const handleChangeLang = useCallback(
    (nextLang: Lang) => {
      handleChangeLanguagePref(nextLang === "zh" ? "zh-CN" : "en");
    },
    [handleChangeLanguagePref],
  );

  const handleToggleNaturalSpacing = useCallback(() => {
    if (showNotation && naturalSpacing && !showSource) return;
    setShowSource(false);
    setShowNotation(true);
    setNaturalSpacing(true);
    persistDesktopPreferences({ naturalSpacing: true });
  }, [naturalSpacing, showNotation, showSource]);

  const handleChangeRoute = useCallback((nextRoute: TranscriptionRoute) => {
    setDefaultRoute(nextRoute);
    persistDesktopPreferences({ defaultRoute: nextRoute });
  }, []);

  const handleChangeShowDrumLabels = useCallback((next: boolean) => {
    setShowDrumLabels(next);
    persistDesktopPreferences({ showDrumLabels: next });
  }, []);

  const handleChangeBarsPerRow = useCallback((next: BarsPerRowMode) => {
    setBarsPerRow(next);
    persistDesktopPreferences({ barsPerRow: next });
  }, []);

  const handleChangeCursorStep = useCallback((next: CursorStepMode) => {
    setCursorStep(next);
    persistDesktopPreferences({ cursorStep: next });
  }, []);

  const handleChangeGhostNoteStyle = useCallback((next: GhostNoteStyle) => {
    setGhostNoteStyle(next);
    persistDesktopPreferences({ ghostNoteStyle: next });
  }, []);

  const handleChangePdfImportMode = useCallback((next: PdfImportMode) => {
    setPdfImportMode(next);
    persistDesktopPreferences({ pdfImportMode: next });
  }, []);

  const handleChangeVideoImportMode = useCallback((next: VideoImportMode) => {
    setVideoImportMode(next);
    persistDesktopPreferences({ videoImportMode: next });
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const list = await studioApi.listVideos();
      setLibraryError(null);
      setSongs((prev) => {
        if (prev.length === list.length && JSON.stringify(prev) === JSON.stringify(list)) {
          return prev;
        }
        return list;
      });
      return list;
    } catch (err) {
      setLibraryError(err instanceof Error ? err.message : String(err));
      return [];
    } finally {
      setLibraryLoading(false);
    }
  }, []);

  const scoreCheckOpen = Boolean(agentDockOpen && rightDockMode === "check" && song);

  const handleInspectWarning = useCallback(() => {
    setRightDockMode("check");
    setAgentDockOpen(true);
  }, []);

  const applyLibraryPreferences = useCallback((raw: Record<string, unknown>) => {
    const preferences: DesktopPreferences = {};
    if (typeof raw.language === "string" && isValidLanguagePreference(raw.language)) {
      preferences.language = raw.language;
      setLanguagePref(raw.language);
      setLang(resolveUiLang(raw.language));
    }
    if (typeof raw.theme === "string" && getThemeByName(raw.theme)) {
      preferences.theme = raw.theme;
      setThemeName(raw.theme);
    }
    if (typeof raw.naturalSpacing === "boolean") {
      preferences.naturalSpacing = raw.naturalSpacing;
      setNaturalSpacing(raw.naturalSpacing);
    }
    if (typeof raw.showDrumLabels === "boolean") {
      preferences.showDrumLabels = raw.showDrumLabels;
      setShowDrumLabels(raw.showDrumLabels);
    }
    const bars = raw.barsPerRow;
    if (bars === "auto" || bars === "1" || bars === "2" || bars === "3" || bars === "4") {
      preferences.barsPerRow = bars;
      setBarsPerRow(bars);
    }
    if (isCursorStepMode(raw.cursorStep)) {
      preferences.cursorStep = raw.cursorStep;
      setCursorStep(raw.cursorStep);
    }
    if (raw.drumMix && typeof raw.drumMix === "object" && !Array.isArray(raw.drumMix)) {
      const cleanMix = sanitizeDrumMix(raw.drumMix);
      preferences.drumMix = cleanMix;
      setDrumMix(cleanMix);
    }
    if (isValidTranscriptionRoute(raw.defaultRoute)) {
      preferences.defaultRoute = raw.defaultRoute;
      setDefaultRoute(raw.defaultRoute);
    }
    if (isValidPdfImportMode(raw.pdfImportMode)) {
      preferences.pdfImportMode = raw.pdfImportMode;
      setPdfImportMode(raw.pdfImportMode);
    }
    if (isValidVideoImportMode(raw.videoImportMode)) {
      preferences.videoImportMode = raw.videoImportMode;
      setVideoImportMode(raw.videoImportMode);
    }
    if (typeof raw.drumKit === "string" && isDrumKitId(raw.drumKit)) {
      setDrumKit(raw.drumKit);
      localStorage.setItem("drumaio.drumKit", raw.drumKit);
    }
    if (raw.drumVariants && typeof raw.drumVariants === "object" && !Array.isArray(raw.drumVariants)) {
      const variants = Object.fromEntries(Object.entries(raw.drumVariants)
        .filter((entry): entry is [string, string] => typeof entry[1] === "string" && /^[\w:-]{1,80}$/.test(entry[1])));
      setDrumVariants(variants);
      localStorage.setItem("drumaio.drumVariants", JSON.stringify(variants));
    }
    if (Object.keys(preferences).length) persistDesktopPreferences(preferences);
  }, []);

  // Desktop IPC bridge: AI settings, active updater, native .dmo open notifications, live UI overlay, approvals
  const loadSongByNameRef = useRef<(name: string, force?: boolean) => Promise<void>>(async () => {});

  const handleSaveAIProvider = useCallback((next: AIProviderMode) => {
    setAIProvider(next);
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("drumaio.aiTranscribeProvider", next);
    }
  }, []);

  const handleRefreshClis = useCallback(async (): Promise<DetectedLocalCli[] | void> => {
    const bridge = getDesktopBridge();
    if (bridge?.detectLocalClis) {
      const clis = await bridge.detectLocalClis();
      if (Array.isArray(clis)) {
        setDetectedClis(clis);
        return clis;
      }
      return;
    }
    const status = await studioApi.getAICliStatus();
    if (Array.isArray(status?.detected)) {
      setDetectedClis(status.detected);
    }
    if (status?.agentConfig && typeof status.agentConfig.cliPreset === "string") {
      setAgentSettings(status.agentConfig);
    }
    return Array.isArray(status?.detected) ? status.detected : undefined;
  }, []);

  const handleSaveAICliSettings = useCallback(
    async (
      patch: Pick<AgentSettingsPatch, "provider" | "cliPreset" | "cliCommand" | "cliArgs" | "cliModel" | "cliEffort">,
    ): Promise<AgentPublicSettings | void> => {
      const bridge = getDesktopBridge();
      if (bridge?.writeAgentSettings) {
        const updated = await bridge.writeAgentSettings(patch);
        setAgentSettings(updated);
        return updated;
      }
      const res = await studioApi.saveAICliConfig(patch);
      if (Array.isArray(res?.detected)) {
        setDetectedClis(res.detected);
      }
      if (res?.agentConfig && typeof res.agentConfig.cliPreset === "string") {
        setAgentSettings(res.agentConfig);
        return res.agentConfig;
      }
    },
    [],
  );

  // Load shared Agent 工坊 CLI config & detected local CLIs (Electron IPC or dev:web Python API)
  useEffect(() => {
    let cancelled = false;
    const bridge = getDesktopBridge();
    if (bridge?.readAgentSettings || bridge?.detectLocalClis) {
      if (bridge.readAgentSettings) {
        void bridge.readAgentSettings().then((s) => {
          if (!cancelled && s && typeof s.cliPreset === "string") {
            setAgentSettings(s);
          }
        }).catch(() => {});
      }
      if (bridge.detectLocalClis) {
        void bridge.detectLocalClis().then((clis) => {
          if (!cancelled && Array.isArray(clis)) {
            setDetectedClis(clis);
          }
        }).catch(() => {});
      }
    } else {
      void studioApi.getAICliStatus().then((res) => {
        if (cancelled) return;
        if (Array.isArray(res?.detected)) {
          setDetectedClis(res.detected);
        }
        if (res?.agentConfig && typeof res.agentConfig.cliPreset === "string") {
          setAgentSettings(res.agentConfig);
        }
      }).catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    if (bridge.readAISettings) {
      void bridge.readAISettings().then(setAISettings).catch(() => {});
    }
    if (bridge.readWorkspaceUI) {
      void bridge.readWorkspaceUI().then(setUIState).catch(() => {});
    }
    let unsubUpdate: (() => void) | undefined;
    let unsubLibrary: (() => void) | undefined;
    let unsubUI: (() => void) | undefined;
    let unsubRendererErrors: (() => void) | undefined;
    let unsubApproval: (() => void) | undefined;
    if (bridge.readUpdateState) {
      void bridge
        .readUpdateState()
        .then((s) => setUpdateState({ ...s, loaded: true }))
        .catch(() => {});
    }
    if (bridge.onUpdateState) {
      unsubUpdate = bridge.onUpdateState((next) => setUpdateState({ ...next, loaded: true }));
    }
    if (bridge.onLibraryChanged) {
      unsubLibrary = bridge.onLibraryChanged((info) => {
        void refreshLibrary();
        if (info?.jobName) {
          setTrackedImportName(info.jobName);
        }
        if (info?.importedName) {
          setStatusText(`${tPair(lang, "已导入文档", "Imported")}: ${info.importedName}`);
        }
        if (
          info?.reloadedSongName &&
          songRef.current?.name === info.reloadedSongName &&
          docRevRef.current === savedRevRef.current
        ) {
          void loadSongByNameRef.current(info.reloadedSongName);
        }
        if (
          info?.action === "rename" &&
          info?.oldName &&
          info?.newName &&
          songRef.current?.name === info.oldName &&
          docRevRef.current === savedRevRef.current
        ) {
          void loadSongByNameRef.current(info.newName);
        }
      });
    }
    if (bridge.onWorkspaceUIChanged) {
      unsubUI = bridge.onWorkspaceUIChanged((next) => setUIState(next));
    }
    // Uncaught renderer errors have nowhere to go (sandbox + contextIsolation = no fs). Forward
    // them to main, which rate-limits and writes them to logs/main.log for the Export logs bundle.
    if (bridge.reportRendererError) {
      const onError = (event: ErrorEvent) =>
        bridge.reportRendererError?.({
          message: String(event.message || ""),
          stack: event.error?.stack || "",
          source: event.filename,
          lineno: event.lineno,
          colno: event.colno,
        });
      const onRejection = (event: PromiseRejectionEvent) =>
        bridge.reportRendererError?.({
          message: String(event.reason?.message || event.reason || "unhandled rejection"),
          stack: String(event.reason?.stack || ""),
        });
      window.addEventListener("error", onError);
      window.addEventListener("unhandledrejection", onRejection);
      unsubRendererErrors = () => {
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
      };
    }
    if (bridge.onAgentApprovalRequest) {
      unsubApproval = bridge.onAgentApprovalRequest((req) => {
        setApprovalQueue((prev) => [...prev, req]);
        if (typeof document !== "undefined" && (!document.hasFocus() || document.hidden || !agentDockOpenRef.current)) {
          notifySystem(
            tPair(lang, "Drumaio Agent 需要确认", "Drumaio Agent needs approval"),
            req.summary || req.tool || tPair(lang, "请在工作台中查看待确认操作。", "Review the pending action in Drumaio Studio."),
            bridge,
          );
        }
      });
    }
    return () => {
      unsubUpdate?.();
      unsubLibrary?.();
      unsubUI?.();
      unsubRendererErrors?.();
      unsubApproval?.();
    };
  }, [lang, refreshLibrary]);

  useEffect(() => {
    audioRef.current?.setVolumes(drumVol, bgmVol);
  }, [drumVol, bgmVol]);

  useEffect(() => {
    audioRef.current?.setRate(playRate);
  }, [playRate]);

  useEffect(() => {
    audioRef.current?.setSong(song);
  }, [song]);

  useEffect(() => {
    audioRef.current?.setListenFocus(listenFocus);
  }, [listenFocus]);

  useEffect(() => {
    audioRef.current?.setStrokeFilter(layer && layerSolo ? (drum, state, technique) => inLayer(layer, drum, state, technique) : null);
  }, [layer, layerSolo]);

  const clearListeningAids = useCallback(() => {
    setListenFocus("");
    setLayer("");
    setLayerSolo(false);
  }, []);

  // A band filter or layer view belongs to one listening task. Do not carry it into another song or a performance.
  useEffect(() => {
    clearListeningAids();
  }, [clearListeningAids, song?.name, modal === "performance"]);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  const runningSongJob = useMemo(
    () =>
      (trackedImportName &&
        songs.find(
          (item) => item.name === trackedImportName && item.job && item.job.pct < 100 && !item.job.error,
        )) ||
      songs.find((item) => item.job && item.job.pct < 100 && !item.job.error) ||
      null,
    [songs, trackedImportName],
  );

  const trackedSong = useMemo(
    () => (trackedImportName ? songs.find((item) => item.name === trackedImportName) || null : null),
    [songs, trackedImportName],
  );

  // A job the backend was running when it crashed has no in-memory JOBS entry after the
  // restart, so nothing tracks it. The backend still lists it with `job.error`, so surface it
  // here — otherwise the library looks empty while re-uploading the file says the name is taken.
  const [dismissedInterrupted, setDismissedInterrupted] = useState<Set<string>>(() => new Set());
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [dismissedMemoryNotice, setDismissedMemoryNotice] = useState(false);
  const [dismissedOomNotice, setDismissedOomNotice] = useState(false);
  const [dismissedImportMemoryNotice, setDismissedImportMemoryNotice] = useState(false);
  const [hasNoDrumsStem, setHasNoDrumsStem] = useState(false);
  const [hasDrumsStem, setHasDrumsStem] = useState(false);
  const [availableKitStems, setAvailableKitStems] = useState<string[]>([]);
  const [selectedKitStems, setSelectedKitStems] = useState<string[]>([]);
  const [bgmStem, setBgmStem] = useState<"" | "no_drums" | "drums">("");
  const [separatingNoDrums, setSeparatingNoDrums] = useState(false);
  const hasNoDrumsStemRef = useRef(false);
  const hasDrumsStemRef = useRef(false);
  const selectedKitStemsRef = useRef<string[]>([]);
  const bgmStemRef = useRef<"" | "no_drums" | "drums">("");
  hasNoDrumsStemRef.current = hasNoDrumsStem;
  hasDrumsStemRef.current = hasDrumsStem;
  selectedKitStemsRef.current = selectedKitStems;
  bgmStemRef.current = bgmStem;

  useEffect(() => {
    const name = song?.name;
    const hasAudio = Boolean(song?.hasAudio);
    setSelectedKitStems([]);
    selectedKitStemsRef.current = [];
    if (!name || !hasAudio || (song && isTutorialDemoSong(song))) {
      setHasNoDrumsStem(false);
      setHasDrumsStem(false);
      setAvailableKitStems([]);
      setBgmStem("");
      return;
    }
    let cancelled = false;
    void studioApi
      .stemStatus(name)
      .then((res) => {
        if (!cancelled) {
          const list = Array.isArray(res?.stems) ? res.stems : [];
          const hasNo = list.includes("no_drums");
          const hasDr = list.includes("drums");
          setHasNoDrumsStem(hasNo);
          setHasDrumsStem(hasDr);
          setAvailableKitStems(list.filter((s) => ["kick", "snare", "toms", "hh", "ride", "crash"].includes(s)));
          setBgmStem(songRef.current?.removeDrumsFromBgm && hasNo ? "no_drums" : "");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHasNoDrumsStem(false);
          setHasDrumsStem(false);
          setAvailableKitStems([]);
          setBgmStem("");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [song?.name, song?.hasAudio]);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.readSystemStatus) return;
    let cancelled = false;
    bridge
      .readSystemStatus()
      .then((status) => {
        if (!cancelled && status) setSystemStatus(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const lowMemoryMessage = useMemo(() => {
    if (!systemStatus?.lowMemory) return null;
    if (systemStatus.lowMemoryReason === "low-total") {
      const total = systemStatus.totalMemGiB ?? 8;
      return tPair(
        lang,
        `检测到本机内存较低（${total} GiB）。音频分离与转录会自动在需要时切换分块安全模式，建议先关闭占用较大的应用。`,
        `Low system memory detected (${total} GiB). Audio separation will switch to chunked safe mode when needed; closing heavy apps is recommended.`,
      );
    }
    const avail = systemStatus.availableMemGiB ?? "<2";
    return tPair(
      lang,
      `当前可用内存较低（约 ${avail} GiB）。音频分离与转录前建议先关闭占用较大的应用，以减少中断风险。`,
      `Low available memory (about ${avail} GiB). Consider closing heavy apps before audio separation or transcription.`,
    );
  }, [lang, systemStatus]);
  const interruptedSong = useMemo(
    () =>
      trackedImportName
        ? undefined
        : songs.find((item) => item.job?.error && !item.processed && !item.bars && !dismissedInterrupted.has(item.name)),
    [dismissedInterrupted, songs, trackedImportName],
  );

  const trackedSongSettled = Boolean(
    trackedSong &&
      (trackedSong.job?.error ||
        (trackedSong.processed && (!trackedSong.job || trackedSong.job.pct >= 100))),
  );

  const hasActiveJob = Boolean(runningSongJob);
  const importLocked = busyCount > 0 || Boolean(submittingImport) || hasActiveJob;
  importLockedRef.current = importLocked;

  const activeImportJob = useMemo<ImportJobBanner | null>(() => {
    if (submittingImport) {
      return {
        name: submittingImport.name,
        stage: submittingImport.stage,
        pct: 4,
        error: null,
        status: "running",
      };
    }
    if (runningSongJob?.job) {
      return {
        name: runningSongJob.name,
        stage: runningSongJob.job.stage,
        pct: runningSongJob.job.pct,
        error: runningSongJob.job.error,
        status: "running",
      };
    }
    if (trackedSong?.job?.error) {
      return {
        name: trackedSong.name,
        stage: trackedSong.job.stage || tPair(lang, "导入失败", "Import failed"),
        pct: trackedSong.job.pct,
        error: trackedSong.job.error,
        status: "error",
      };
    }
    if (interruptedSong?.job) {
      return {
        name: interruptedSong.name,
        stage: interruptedSong.job.stage || tPair(lang, "导入失败", "Import failed"),
        pct: interruptedSong.job.pct,
        error: interruptedSong.job.error,
        status: "error",
        interrupted: true,
      };
    }
    if (trackedSong && (trackedSong.processed || trackedSong.bars)) {
      return {
        name: trackedSong.name,
        stage: tPair(lang, "识别完成，可直接打开编辑", "Ready to edit"),
        pct: 100,
        error: null,
        status: "done",
      };
    }
    return null;
  }, [interruptedSong, lang, runningSongJob, submittingImport, trackedSong]);

  const dismissActiveJob = useCallback(() => {
    if (interruptedSong) {
      setDismissedInterrupted((prev) => new Set(prev).add(interruptedSong.name));
    }
    setTrackedImportName(null);
  }, [interruptedSong]);

  useEffect(() => {
    if (!hasActiveJob && !submittingImport && (!trackedImportName || trackedSongSettled)) return;
    const id = window.setInterval(() => {
      void refreshLibrary();
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasActiveJob, refreshLibrary, submittingImport, trackedImportName, trackedSongSettled]);

  const hasOpenSong = Boolean(song);
  useEffect(() => {
    if (submittingImport || !activeImportJob) return;
    if (activeImportJob.status === "running") {
      if (hasOpenSong) {
        const pct = Math.max(0, Math.min(100, Math.round(activeImportJob.pct)));
        setStatusText(`${activeImportJob.name}: ${activeImportJob.stage} (${pct}%)`);
      } else {
        setStatusText(`${activeImportJob.name}: ${activeImportJob.stage}`);
      }
    } else if (activeImportJob.status === "done") {
      setStatusText(`${activeImportJob.name}: ${tPair(lang, "识别完成", "Ready")}`);
    } else if (activeImportJob.status === "error") {
      reportError(activeImportJob.error || activeImportJob.stage);
    }
  }, [
    activeImportJob?.error,
    activeImportJob?.name,
    activeImportJob?.pct,
    activeImportJob?.stage,
    activeImportJob?.status,
    hasOpenSong,
    lang,
    reportError,
    setStatusText,
    submittingImport,
  ]);

  // Revision-safe serialized save: never clears dirty if newer edits arrived while saving!
  const persistCurrentSong = useCallback((): Promise<boolean> => {
    const session = editorSessionRef.current;
    const run = saveChainRef.current.then(async () => {
      if (session !== editorSessionRef.current) return false;
      const cur = songRef.current;
      if (!cur || isTutorialDemoSong(cur)) return true;
      const targetRev = docRevRef.current;
      const payload = buildSavePayload(cur);
      setSaving(true);
      setStatusText(tr(lang, "saving"));
      try {
        await studioApi.saveSong(payload);
        const stillOpen = session === editorSessionRef.current;
        if (stillOpen) {
          savedRevRef.current = Math.max(savedRevRef.current, targetRev);
          const stillDirty = docRevRef.current !== savedRevRef.current;
          setDirty(stillDirty);
          setStatusText(stillDirty ? "" : tr(lang, "saved"));
        }
        void refreshLibrary();
        return stillOpen;
      } catch (e) {
        reportError(e);
        return false;
      } finally {
        setSaving(false);
      }
    });
    saveChainRef.current = run;
    return run;
  }, [lang, refreshLibrary, reportError, setStatusText]);

  // Portable-updater safety hook checked by desktop/update-manager.cjs
  useEffect(() => {
    window.drumaioPrepareRestart = async () => {
      if (busyRef.current > 0) return false;
      restartLockedRef.current = true;
      try {
        // Wait for any in-flight save and flush latest revision
        await saveChainRef.current;
        if (songRef.current && docRevRef.current !== savedRevRef.current) {
          const ok = await persistCurrentSong();
          if (!ok) return false;
        }
        // Authoritative backend check for any active background OMR/ADT/stem job
        const freshList = await studioApi.listVideos();
        const anyRunning = freshList.some((s) => s.job && s.job.pct < 100 && !s.job.error);
        if (anyRunning) return false;
        return docRevRef.current === savedRevRef.current && busyRef.current === 0;
      } catch {
        return false;
      } finally {
        restartLockedRef.current = false;
      }
    };
    return () => {
      delete window.drumaioPrepareRestart;
    };
  }, [persistCurrentSong]);

  const confirmDiscardIfDirty = useCallback(async (): Promise<boolean> => {
    if (!songRef.current || isTutorialDemoSong(songRef.current) || docRevRef.current === savedRevRef.current) return true;
    const wantSave = await requestConfirm({
      title: tPair(lang, "未保存的修改", "Unsaved changes"),
      message: tPair(
        lang,
        "当前鼓谱有未保存修改。点击「保存并切换」先保存，点击「丢弃修改」直接切换？",
        "Current score has unsaved changes. Save before switching, or discard them?",
      ),
      confirmLabel: tPair(lang, "保存并切换", "Save & Switch"),
      cancelLabel: tPair(lang, "丢弃修改", "Discard"),
    });
    if (wantSave) {
      return await persistCurrentSong() && docRevRef.current === savedRevRef.current;
    }
    return true;
  }, [lang, persistCurrentSong, requestConfirm]);

  const loadSongByName = useCallback(
    async (name: string, skipDirtyPrompt = false, canOpen?: () => boolean) => {
      const seq = ++loadSeqRef.current;
      const session = editorSessionRef.current;
      if (!skipDirtyPrompt && songRef.current) {
        if (songRef.current.name === name) return;
        const ok = await confirmDiscardIfDirty();
        if (!ok || seq !== loadSeqRef.current || session !== editorSessionRef.current) return;
      }
      const revision = docRevRef.current;
      audioRef.current?.stop();
      setBusyCount((c) => c + 1);
      setStatusText(`${tPair(lang, "加载中", "Loading")}: ${name}`);
      try {
        const hint = songsRef.current.find((s) => s.name === name) || null;
        const loaded = await studioApi.loadSong(name, hint);
        if (seq !== loadSeqRef.current || session !== editorSessionRef.current || (canOpen && !canOpen()) ||
            revision !== docRevRef.current) return;
        setTrackedImportName((cur) => (cur === name ? null : cur));
        tutorialDemoActiveRef.current = false;
        replaceCurrentSong(loaded);
        setSelectedCell(null);
        setCursorPos(null);
        setMarquee(null);
        setStatusText("");
      } catch (e) {
        if (seq === loadSeqRef.current) {
          reportError(e);
        }
      } finally {
        setBusyCount((c) => Math.max(0, c - 1));
      }
    },
    [confirmDiscardIfDirty, lang, replaceCurrentSong, reportError, setStatusText],
  );

  loadSongByNameRef.current = loadSongByName;

  useEffect(() => {
    if (submittingImport || !activeImportJob || activeImportJob.status !== "done") return;
    if (autoOpenedImportRef.current === activeImportJob.name) return;
    autoOpenedImportRef.current = activeImportJob.name;
    if (songRef.current && docRevRef.current !== savedRevRef.current) return;
    void loadSongByName(activeImportJob.name);
  }, [activeImportJob, loadSongByName, submittingImport]);

  const showLanReceive = !song && lanShare?.kind === "receive";
  const lanSendSong = song && lanShare?.kind === "send" ? lanShare.songName : null;
  const lanOffer = lanReceiveStatus?.offer;
  const lanReceiving = lanResponding || lanReceiveStatus?.state === "receiving";
  const lanBroadcastActive = lanBroadcast
    ? lanBroadcast.state === "searching" || lanBroadcast.state === "sending"
    : !lanSendError;

  const receiveCallbacks = useRef({ loadSongByName, refreshLibrary, setStatusText });
  receiveCallbacks.current = { loadSongByName, refreshLibrary, setStatusText };
  // Bind the socket to the receive dialog. Serialize stop/start when it is quickly reopened.
  useEffect(() => {
    if (!showLanReceive) return;
    setLanReceiveError("");
    let cancelled = false;
    let started = false;
    let pollTimer: number | null = null;
    let polling = false;

    const pollStatus = async () => {
      if (cancelled || polling) return;
      polling = true;
      try {
        const st = await studioApi.lanReceiveStatus();
        if (cancelled) return;
        if (!st.listening) {
          setLanReceiveStatus((prev) => (prev === null ? prev : null));
          setLanReceiveError(st.error || tPair(langRef.current, "局域网接收已停止。", "LAN listening stopped."));
          if (pollTimer !== null) window.clearInterval(pollTimer);
          return;
        }
        setLanReceiveStatus((prev) => {
          if (
            prev &&
            prev.listening === st.listening &&
            prev.deviceName === st.deviceName &&
            prev.state === st.state &&
            prev.error === st.error &&
            prev.offer?.id === st.offer?.id &&
            prev.imported?.offerId === st.imported?.offerId
          ) {
            return prev;
          }
          return st;
        });
        if (st.imported && !handledLanImportsRef.current.has(st.imported.offerId)) {
          handledLanImportsRef.current.add(st.imported.offerId);
          const callbacks = receiveCallbacks.current;
          await callbacks.refreshLibrary();
          if (cancelled) return;
          await callbacks.loadSongByName(st.imported.name);
          callbacks.setStatusText(`${tPair(langRef.current, "已接收局域网鼓谱", "Received LAN score")}: ${st.imported.name}`);
        }
      } catch {
        // Ignore transient LAN poll errors when backend is busy/unavailable
      } finally {
        polling = false;
      }
    };

    const start = lanReceiverQueue.current.then(async () => {
      if (cancelled) return;
      try {
        const res = await studioApi.lanReceiveStart();
        started = res.listening === true;
        if (cancelled) return;
        if (!started) {
          setLanReceiveError(res.error || tPair(langRef.current, "无法启动局域网接收。", "Could not start LAN receive."));
          return;
        }
        setLanReceiveStatus(res);
        void pollStatus();
        pollTimer = window.setInterval(() => {
          void pollStatus();
        }, 900);
      } catch (error) {
        if (!cancelled) {
          setLanReceiveError(error instanceof Error ? error.message : String(error));
        }
      }
    });
    lanReceiverQueue.current = start;

    const stopListening = () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      lanReceiverQueue.current = start.then(async () => {
        if (!started) return;
        started = false;
        await studioApi.lanReceiveStop().catch(() => {});
      });
    };
    const onPageHide = () => { stopListening(); setLanShare(null); };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      if (!cancelled) stopListening();
      setLanReceiveStatus(null);
      setLanResponding(false);
    };
  }, [showLanReceive]);

  const lanSendNeedsConfirm = Boolean(lanSendSong && song?.grooveFeel === "shuffle-8");

  useEffect(() => {
    if (!lanSendSong) {
      setLanSendStarted(false);
      setLanSendError("");
      setLanBroadcast(null);
      return;
    }
    if (songRef.current?.grooveFeel === "shuffle-8") {
      setLanExpandShuffle(true);
      setLanSendStarted(false);
    } else {
      setLanExpandShuffle(false);
      setLanSendStarted(true);
    }
  }, [lanSendSong]);

  useEffect(() => {
    if (!lanSendSong || !lanSendStarted) return;
    setLanSendError("");
    let cancelled = false;
    let polling = false;
    let jobId: string | null = null;
    let timer: number | null = null;

    const pollBroadcast = async () => {
      if (cancelled || polling || !jobId) return;
      polling = true;
      try {
        const st = await studioApi.lanBroadcastStatus(jobId);
        if (cancelled || !st?.jobId) return;
        setLanBroadcast(st);
        if (st.state !== "searching" && st.state !== "sending") {
          jobId = null;
          if (timer !== null) window.clearInterval(timer);
        }
      } catch {
        // Ignore transient poll errors
      } finally {
        polling = false;
      }
    };

    const start = lanBroadcasterQueue.current.then(async () => {
      if (cancelled) return;
      try {
        const st = await studioApi.lanBroadcastStart(
          lanSendSong,
          lanExpandShuffle ? { expandShuffle: true } : undefined,
        );
        if (st.state === "searching" || st.state === "sending") jobId = st.jobId;
        if (cancelled) return;
        setLanBroadcast(st);
        if (jobId) {
          void pollBroadcast();
          timer = window.setInterval(() => void pollBroadcast(), 500);
        }
      } catch (error) {
        if (!cancelled) setLanSendError(error instanceof Error ? error.message : String(error));
      }
    });
    lanBroadcasterQueue.current = start;

    const stopBroadcast = () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      lanBroadcasterQueue.current = start.then(async () => {
        if (!jobId) return;
        await studioApi.lanBroadcastCancel(jobId).catch(() => {});
      });
    };
    const onPageHide = () => { stopBroadcast(); setLanShare(null); };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      if (!cancelled) stopBroadcast();
      setLanBroadcast(null);
    };
  }, [lanSendSong, lanSendStarted, lanExpandShuffle]);

  useEffect(() => {
    if (!lanSendSong || !lanBroadcast) return;
    if (lanBroadcast.state !== "done" || lanBroadcast.failed > 0 || lanBroadcast.sent <= 0) return;
    const sentCount = lanBroadcast.sent;
    const timer = window.setTimeout(() => {
      setStatusText(
        tPair(
          lang,
          `已发送「${lanSendSong}」到 ${sentCount} 台局域网设备`,
          `Sent "${lanSendSong}" to ${sentCount} LAN device(s)`,
        ),
      );
      setLanShare(null);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [lang, lanBroadcast, lanSendSong, setStatusText]);

  const mutateSong = useCallback(
    (updater: (prev: SongPayload) => SongPayload, pushHistory = true) => {
      if (restartLockedRef.current) return;
      const prev = songRef.current;
      if (!prev) return;
      const next = pruneSongSticking(pruneCellTechniques(resolveEditedHiHats(prev, updater(prev))));
      if (next === prev) return;
      if (pushHistory) historyRef.current.push(makeSnapshot(prev));
      docRevRef.current += 1;
      setCurrentSong(next);
      setDirty(true);
      setStatusText("");
    },
    [lang, setCurrentSong, setStatusText],
  );

  const handleUndo = useCallback(() => {
    const song = songRef.current;
    if (!song || restartLockedRef.current) return;
    const prevSnap = historyRef.current.undo(makeSnapshot(song));
    if (!prevSnap) return;
    docRevRef.current += 1;
    // `ts` is the numerator of `meter`, so both come back together with the grid they belong to.
    setCurrentSong({ ...song, ...prevSnap, ts: prevSnap.meter[0], warnings: prevSnap.warnings ?? song.warnings });
    setDirty(true);
    setStatusText("");
  }, [lang, setCurrentSong, setStatusText]);

  const handleRedo = useCallback(() => {
    const song = songRef.current;
    if (!song || restartLockedRef.current) return;
    const nextSnap = historyRef.current.redo(makeSnapshot(song));
    if (!nextSnap) return;
    docRevRef.current += 1;
    setCurrentSong({ ...song, ...nextSnap, ts: nextSnap.meter[0], warnings: nextSnap.warnings ?? song.warnings });
    setDirty(true);
    setStatusText("");
  }, [lang, setCurrentSong, setStatusText]);

  const handleCellChange = useCallback(
    (barIdx: number, drumIdx: number, cellIdx: number, nextState: CellState) => {
      const cur = songRef.current;
      if (!cur) return;
      const drumName = cur.drums[drumIdx];
      // Enforce invariant: never write straight hits into tuplet-covered rows (mouse or keyboard)
      if (findCoveringTuplet(cur.bars[barIdx]?.tuplets, cellIdx, drumName, cur.cellsPerBar)) {
        setStatusText(
          tPair(
            lang,
            "该格已被连音覆盖，请在连音槽内点击编辑",
            "Cell is covered by a tuplet overlay; edit inside the tuplet slots",
          ),
        );
        return;
      }
      mutateSong((prev) => {
        const nextGrid = prev.grid.map((row, di) => {
          if (di !== drumIdx) return row;
          const copy = [...row];
          copy[barIdx * prev.cellsPerBar + cellIdx] = nextState;
          return copy;
        });
        return { ...prev, grid: nextGrid };
      });
      if (nextState !== CELL_OFF && drumName) {
        audioRef.current?.previewDrum(drumName);
      }
    },
    [lang, mutateSong],
  );

  const handleTupletSlotChange = useCallback(
    (
      barIdx: number,
      tupletIdx: number,
      slot: number,
      drum: string,
      nextKind: TupletHitKind | 0,
      options?: { grace?: boolean },
    ) => {
      mutateSong((prev) => {
        const nextBars = prev.bars.map((b, bi) => {
          if (bi !== barIdx) return b;
          const nextTuplets = (b.tuplets || []).map((t, ti) => {
            if (ti !== tupletIdx) return t;
            const hitsMap = new Map<
              number,
              { drums: Record<string, TupletHitKind>; graceDrums?: string[]; sticking?: Record<string, Hand> }
            >();
            for (const h of t.hits || []) {
              hitsMap.set(h.slot, {
                drums: { ...h.drums },
                ...(h.graceDrums?.length ? { graceDrums: [...h.graceDrums] } : {}),
                ...(h.sticking ? { sticking: { ...h.sticking } } : {}),
              });
            }
            const cur = hitsMap.get(slot) || { drums: {} };
            if (nextKind === 0) {
              delete cur.drums[drum];
              if (cur.graceDrums) {
                const keptGrace = cur.graceDrums.filter((d) => d !== drum);
                if (keptGrace.length) cur.graceDrums = keptGrace;
                else delete cur.graceDrums;
              }
              if (cur.sticking) {
                delete cur.sticking[drum];
                if (!Object.keys(cur.sticking).length) delete cur.sticking;
              }
            } else {
              cur.drums[drum] = nextKind;
              if (options?.grace === true && nextKind === 1) {
                if (!cur.graceDrums?.includes(drum)) {
                  cur.graceDrums = [...(cur.graceDrums ?? []), drum];
                }
              } else if (options?.grace === false || nextKind !== 1) {
                if (cur.graceDrums) {
                  const keptGrace = cur.graceDrums.filter((d) => d !== drum);
                  if (keptGrace.length) cur.graceDrums = keptGrace;
                  else delete cur.graceDrums;
                }
              }
            }
            if (Object.keys(cur.drums).length === 0) hitsMap.delete(slot);
            else hitsMap.set(slot, cur);
            const hits = Array.from(hitsMap.entries())
              .sort((a, b2) => a[0] - b2[0])
              .map(([s, entry]) =>
                cleanTupletGrace({
                  slot: s,
                  drums: entry.drums,
                  ...(entry.graceDrums?.length ? { graceDrums: entry.graceDrums } : {}),
                  ...(entry.sticking ? { sticking: entry.sticking } : {}),
                }),
              );
            return { ...t, hits };
          });
          return { ...b, tuplets: nextTuplets };
        });
        return { ...prev, bars: nextBars };
      });
      if (nextKind !== 0) audioRef.current?.previewDrum(drum);
    },
    [mutateSong],
  );

  const handleTupletSlotSticking = useCallback(
    (barIdx: number, tupletIdx: number, slot: number, drum: string, hand: Hand | null) => {
      if (!canHaveSticking(drum)) return;
      mutateSong((prev) => {
        const nextBars = prev.bars.map((b, bi) => {
          if (bi !== barIdx) return b;
          const nextTuplets = (b.tuplets || []).map((t, ti) => {
            if (ti !== tupletIdx) return t;
            const hits = (t.hits || []).map((h) => {
              if (h.slot !== slot || !h.drums[drum]) return h;
              const nextSticking: Record<string, Hand> = { ...(h.sticking || {}) };
              if (hand === null || nextSticking[drum] === hand) {
                delete nextSticking[drum];
              } else {
                nextSticking[drum] = hand;
              }
              if (Object.keys(nextSticking).length) {
                return { ...h, sticking: nextSticking };
              }
              const { sticking: _dropped, ...rest } = h;
              return rest;
            });
            return { ...t, hits };
          });
          return { ...b, tuplets: nextTuplets };
        });
        return { ...prev, bars: nextBars };
      });
    },
    [mutateSong],
  );

  const restoreTupletsToGrid = useCallback(
    (
      grid: CellState[][],
      drums: string[],
      barIdx: number,
      tupletsToRestore: PatternTuplet[],
      cpb: number,
      grooveFeel?: GrooveFeel,
      barSticking?: Record<string, string>,
    ) => {
      for (const tp of tupletsToRestore) {
        if (grooveFeel === "shuffle-8") {
          const plan = tryCollapseTupletToShuffle(tp, grid, drums, barIdx, cpb, barSticking);
          if (plan) {
            for (const w of plan.gridWrites) {
              grid[w.di][w.cellIdx] = w.state;
            }
            if (barSticking) {
              Object.assign(barSticking, plan.stickingWrites);
            }
            continue;
          }
        }
        const r = tupletRangeOf(tp, cpb);
        if (!r || tp.count < 2) continue;
        for (const hit of tp.hits || []) {
          const rel = Math.min(r.len - 1, Math.max(0, Math.round((hit.slot * r.len) / tp.count)));
          for (const [drum, kind] of Object.entries(hit.drums || {})) {
            const di = drums.indexOf(drum);
            if (di < 0 || !kind) continue;
            const cellIdx = barIdx * cpb + r.start + rel;
            grid[di][cellIdx] = tupletCellState(hit, drum);
          }
        }
      }
    },
    [],
  );

  const editTupletByIndex = useCallback(
    (barIdx: number, tupletIdx: number, nextCount: number) => {
      mutateSong((prev) => {
        const existing = prev.bars[barIdx]?.tuplets || [];
        const target = existing[tupletIdx];
        if (!target) return prev;
        const r = tupletRangeOf(target, prev.cellsPerBar);
        if (!r) return prev;
        const nextGrid = prev.grid.map((row) => [...row]);
        const nextSticking: Record<string, string> = { ...(prev.bars[barIdx]?.sticking || {}) };
        const filtered = existing.filter((_, idx) => idx !== tupletIdx);
        restoreTupletsToGrid(nextGrid, prev.drums, barIdx, [target], prev.cellsPerBar, prev.grooveFeel, nextSticking);

        if (nextCount >= 2 && nextCount <= 12 && nextCount % target.count === 0) {
          filtered.push(scaleTupletExact(target, nextCount));
          for (const drum of prev.drums) {
            if (target.rows?.length && !target.rows.includes(drum)) continue;
            const di = prev.drums.indexOf(drum);
            for (let c = r.start; c < r.start + r.len; c++) {
              nextGrid[di][barIdx * prev.cellsPerBar + c] = CELL_OFF;
            }
          }
        } else if (nextCount >= 2) {
          const migrated = migrateRangeGridToTuplet(
            nextGrid,
            prev.drums,
            barIdx,
            r.start,
            r.len,
            nextCount,
            target.rows,
            prev.cellsPerBar,
          );
          prev.drums.forEach((drum, di) => {
            if (target.rows?.length && !target.rows.includes(drum)) return;
            for (let c = r.start; c < r.start + r.len; c++) {
              nextGrid[di][barIdx * prev.cellsPerBar + c] = CELL_OFF;
            }
          });
          filtered.push(migrated);
        }
        filtered.sort((a, b) => a.start - b.start);
        const nextBars = prev.bars.map((b, bi) => {
          if (bi !== barIdx) return b;
          const updated = { ...b, tuplets: filtered };
          if (nextCount < 2 && Object.keys(nextSticking).length > 0) updated.sticking = nextSticking;
          return updated;
        });
        return { ...prev, grid: nextGrid, bars: nextBars };
      });
    },
    [mutateSong, restoreTupletsToGrid],
  );

  const handleCollapseSingleTupletToShuffle = useCallback(
    (barIdx: number, tupletIdx: number) => {
      mutateSong((prev) => {
        const existing = prev.bars[barIdx]?.tuplets || [];
        const target = existing[tupletIdx];
        if (!target) return prev;
        const nextGrid = prev.grid.map((row) => [...row]);
        const nextSticking: Record<string, string> = { ...(prev.bars[barIdx]?.sticking || {}) };
        const plan = tryCollapseTupletToShuffle(target, nextGrid, prev.drums, barIdx, prev.cellsPerBar, nextSticking);
        if (!plan) return prev;
        for (const w of plan.gridWrites) {
          nextGrid[w.di][w.cellIdx] = w.state;
        }
        Object.assign(nextSticking, plan.stickingWrites);
        const filtered = existing.filter((_, idx) => idx !== tupletIdx);
        const nextBars = prev.bars.map((b, bi) => {
          if (bi !== barIdx) return b;
          const updated = { ...b, tuplets: filtered };
          if (Object.keys(nextSticking).length > 0) updated.sticking = nextSticking;
          else delete updated.sticking;
          return updated;
        });
        return { ...prev, grooveFeel: "shuffle-8", grid: nextGrid, bars: nextBars };
      });
    },
    [mutateSong],
  );

  const handleCollapseSongToShuffle = useCallback(() => {
    const cur = songRef.current;
    if (!cur) return;
    const result = collapseSongTupletsToShuffle(cur);
    if (result.collapsed === 0 && cur.grooveFeel === "shuffle-8") {
      setStatusText(
        tPair(
          lang,
          result.kept > 0
            ? `没有可折叠的连音（保留 ${result.kept} 个无法精确映射的连音）`
            : "当前谱面没有连音",
          result.kept > 0
            ? `No collapsible tuplets (kept ${result.kept} incompatible tuplet(s))`
            : "No tuplets in the current score",
        ),
      );
      return;
    }
    mutateSong(() => result.song);
    setStatusText(
      tPair(
        lang,
        `已无损折叠 ${result.collapsed} 个连音为 Shuffle${result.kept > 0 ? `（保留 ${result.kept} 个无法精确映射的连音）` : ""}`,
        `Collapsed ${result.collapsed} tuplet(s) to Shuffle${result.kept > 0 ? ` (kept ${result.kept} incompatible)` : ""}`,
      ),
    );
  }, [lang, mutateSong, setStatusText]);

  const handleTupletSubdivide = useCallback(
    (barIdx: number, tupletIdx: number, slot: number, drum: string, mode: TupletSubdivideMode) => {
      mutateSong((prev) => {
        const existing = prev.bars[barIdx]?.tuplets || [];
        const target = existing[tupletIdx];
        if (!target || target.count < 2 || target.count > 6) return prev;
        const nextTuplet = subdivideTupletSlot(target, slot, drum, mode);
        const nextTuplets = existing
          .map((t, idx) => (idx === tupletIdx ? nextTuplet : t))
          .sort((a, b) => a.start - b.start);
        const nextBars = prev.bars.map((b, bi) => (bi === barIdx ? { ...b, tuplets: nextTuplets } : b));
        return { ...prev, bars: nextBars };
      });
    },
    [mutateSong],
  );

  const applyTupletSelection = useCallback(
    (requestedCount?: number) => {
      const cur = songRef.current;
      if (!cur) return;
      const curMarquee = marqueeRef.current;
      const curSel = selectedCellRef.current;
      const barIdx = curMarquee ? curMarquee.barIndex : curSel ? curSel.bar : -1;
      if (barIdx < 0) return;

      const existing = cur.bars[barIdx]?.tuplets || [];
      const coveringSel =
        !curMarquee && curSel
          ? findCoveringTuplet(existing, curSel.cell, cur.drums[curSel.drum], cur.cellsPerBar)
          : undefined;
      const coveringRange = coveringSel ? tupletRangeOf(coveringSel, cur.cellsPerBar) : null;

      const start = curMarquee
        ? curMarquee.startCell
        : coveringRange
          ? coveringRange.start
          : Math.floor(curSel!.cell / 4) * 4;
      const len = curMarquee
        ? curMarquee.endCell - curMarquee.startCell + 1
        : coveringRange
          ? coveringRange.len
          : Math.min(4, cur.cellsPerBar - start);
      const rows = curMarquee
        ? cur.drums.slice(curMarquee.startDrum, curMarquee.endDrum + 1)
        : coveringSel?.rows?.length
          ? [...coveringSel.rows]
          : undefined;

      const rowsOverlap = (a?: string[], b?: string[]) => {
        if (!a?.length || !b?.length) return true;
        return a.some((d) => b.includes(d));
      };
      const sameRowSet = (a?: string[], b?: string[]) => {
        const listA = a?.length ? a : cur.drums;
        const listB = b?.length ? b : cur.drums;
        return listA.length === listB.length && listA.every((d) => listB.includes(d));
      };

      const overlapping = existing.filter((t) => {
        const r = tupletRangeOf(t, cur.cellsPerBar);
        return Boolean(r && r.start < start + len && start < r.start + r.len && rowsOverlap(t.rows, rows));
      });

      const exact = overlapping.find((t) => {
        const r = tupletRangeOf(t, cur.cellsPerBar);
        return Boolean(r && r.start === start && r.len === len && sameRowSet(t.rows, rows));
      });
      const cycleOrder = [3, 5, 6, 0];
      const curCount = exact ? exact.count : 0;
      const nextCount =
        typeof requestedCount === "number"
          ? requestedCount === 0
            ? 0
            : curCount === requestedCount
              ? 0
              : requestedCount
          : cycleOrder[(cycleOrder.indexOf(curCount) + 1) % cycleOrder.length];

      if (
        nextCount > 0 &&
        !exact &&
        hasLossyTupletSourceStates(cur.grid, cur.drums, barIdx, start, len, rows, cur.cellsPerBar)
      ) {
        setStatusText(
          tPair(
            lang,
            "范围内包含 32 分/滚奏，无法无损转为连音，请先清理后再创建",
            "Range contains 32nd/roll notes that cannot losslessly convert to a tuplet; clear them first",
          ),
        );
        return;
      }

      if (nextCount > 0 && Object.keys(cur.bars[barIdx]?.cellTechniques ?? {}).some((key) => {
        const [drum, cell] = parseTechniqueKey(key);
        return cell >= start && cell < start + len && (!rows?.length || rows.includes(drum));
      })) {
        setStatusText(tPair(lang, "请先移除选区中的鼓件技法，再转换成连音", "Clear drum techniques in the selection before converting to tuplets"));
        return;
      }
      // The document format holds one tuplet per time range, so a second one on other rows could not be saved.
      if (nextCount > 0 && existing.some((t) => {
        const r = tupletRangeOf(t, cur.cellsPerBar);
        return r && r.start < start + len && start < r.start + r.len && !rowsOverlap(t.rows, rows);
      })) {
        setStatusText(tPair(
          lang,
          "同一时间段只能有一组连音，请把两行合并为一组或换个范围",
          "Only one tuplet fits a time range. Combine both rows in one tuplet or choose another range",
        ));
        return;
      }
      mutateSong((prev) => {
        const nextGrid = prev.grid.map((r) => [...r]);
        const nextSticking: Record<string, string> = { ...(prev.bars[barIdx]?.sticking || {}) };
        const prevTuplets = prev.bars[barIdx]?.tuplets || [];
        const removed: PatternTuplet[] = [];
        const filtered = prevTuplets.filter((t) => {
          const r = tupletRangeOf(t, prev.cellsPerBar);
          const overlaps = Boolean(r && r.start < start + len && start < r.start + r.len && rowsOverlap(t.rows, rows));
          if (overlaps) removed.push(t);
          return !overlaps;
        });

        restoreTupletsToGrid(nextGrid, prev.drums, barIdx, removed, prev.cellsPerBar, prev.grooveFeel, nextSticking);

        if (nextCount > 0) {
          const migrated = migrateRangeGridToTuplet(
            nextGrid,
            prev.drums,
            barIdx,
            start,
            len,
            nextCount,
            rows,
            prev.cellsPerBar,
          );
          prev.drums.forEach((drum, di) => {
            if (rows?.length && !rows.includes(drum)) return;
            for (let c = start; c < start + len; c++) {
              nextGrid[di][barIdx * prev.cellsPerBar + c] = CELL_OFF;
            }
          });
          filtered.push(migrated);
        }
        filtered.sort((a, b) => a.start - b.start);
        const nextBars = prev.bars.map((b, bi) => {
          if (bi !== barIdx) return b;
          const updated = { ...b, tuplets: filtered };
          if (nextCount === 0 && Object.keys(nextSticking).length > 0) updated.sticking = nextSticking;
          return updated;
        });
        return { ...prev, grid: nextGrid, bars: nextBars };
      });
    },
    [lang, mutateSong, restoreTupletsToGrid, setStatusText],
  );

  const handleCycleTuplet = useCallback(() => applyTupletSelection(), [applyTupletSelection]);

  const applyDynamicsSelection = useCallback(
    (requestedMode?: DynamicsMode) => {
      const cur = songRef.current;
      if (!cur) return;
      const curMarquee = marqueeRef.current;
      const curSel = selectedCellRef.current;
      const barIdx = curMarquee ? curMarquee.barIndex : curSel ? curSel.bar : -1;
      if (barIdx < 0) return;
      const localStart = curMarquee ? curMarquee.startCell : Math.floor(curSel!.cell / 4) * 4;
      const len = curMarquee
        ? curMarquee.endCell - curMarquee.startCell + 1
        : Math.min(4, cur.cellsPerBar - localStart);
      const rows = curMarquee ? cur.drums.slice(curMarquee.startDrum, curMarquee.endDrum + 1) : undefined;
      const globalStart = barIdx * cur.cellsPerBar + localStart;
      if (!requestedMode) {
        mutateSong((prev) => ({
          ...prev,
          dynamics: cycleDynamicsList(prev.dynamics || [], { start: globalStart, len, rows }),
        }));
        return;
      }
      mutateSong((prev) => {
        const list = prev.dynamics || [];
        const sameRows = (a?: string[]) => {
          const rA = a?.length ? a : prev.drums;
          const rB = rows?.length ? rows : prev.drums;
          return rA.length === rB.length && rA.every((d) => rB.includes(d));
        };
        const exactMatch = list.some(
          (d) => d.start === globalStart && d.len === len && d.mode === requestedMode && sameRows(d.rows),
        );
        const remaining = list.filter((d) => {
          const overlapsRange = d.start < globalStart + len && globalStart < d.start + d.len;
          if (!overlapsRange) return true;
          const overlapRows = !d.rows?.length || !rows?.length || d.rows.some((r) => rows.includes(r));
          return !overlapRows;
        });
        if (!exactMatch) {
          remaining.push({ start: globalStart, len, mode: requestedMode, ...(rows?.length ? { rows } : {}) });
        }
        return { ...prev, dynamics: remaining };
      });
    },
    [mutateSong],
  );

  const handleCycleDynamics = useCallback(() => applyDynamicsSelection(), [applyDynamicsSelection]);

  const readPlaybackTime = useCallback(() => audioRef.current?.getGridTime(), []);
  const stopDraftPreview = useCallback(() => audioRef.current?.stop(), []);
  const loadBackingWaveform = useCallback(() => {
    const name = songRef.current?.name;
    return name ? audioRef.current?.loadBgm(name) ?? Promise.resolve(null) : Promise.resolve(null);
  }, []);
  const barSourceKind = song?.source === "omr" || song?.source === "omr_studio"
    ? "image"
    : song?.hasVideo ? "video" : undefined;
  const hasBarSource = Boolean(
    song &&
      (barSourceKind === "video" ||
        (barSourceKind === "image" && song.bars.some((b) => Boolean(b.img && b.imgBar > 0)))),
  );
  useEffect(() => {
    if (showSource && !hasBarSource) {
      setShowSource(false);
      setShowNotation(true);
    }
  }, [hasBarSource, showSource]);
  const songBarTiming = useMemo(() => {
    if (!song) return null;
    const cells = barCellCounts(song);
    const starts = computeBarStarts(song.total, song.bpm, song.barBpm, song.ts, cells);
    const source = backingTimeline(starts, cells, song.sourceTempo, song.offsetMs);
    return { cells, starts, source, feel: song.grooveFeel ?? "straight" as GrooveFeel };
  }, [
    song?.total,
    song?.bpm,
    song?.barBpm,
    song?.ts,
    song?.meter,
    song?.bars,
    song?.sourceTempo,
    song?.offsetMs,
    song?.grooveFeel,
  ]);
  const readSourceTime = useCallback(() => {
    const gridTime = readPlaybackTime();
    return gridTime === undefined ? undefined : songBarTiming?.source.timeAt(gridTime);
  }, [readPlaybackTime, songBarTiming]);

  const controlPlayback = useCallback(
    (action: "play" | "pause" | "stop", barIndex?: number, cellIndex?: number, stem?: string) => {
      const cur = songRef.current;
      const run = ++practiceRun.current;
      if (action === "stop" || action === "pause") {
        const position = playbackRef.current;
        audioRef.current?.stop();
        if (action === "stop" && cur) {
          const start = cur.loopRange?.[0] ?? 0;
          setCursorPos({ bar: start, cell: 0 });
          if (followPlayback) {
            document.querySelector(`.wb-bar-card[data-bar="${start + 1}"]`)?.scrollIntoView?.({ block: "start" });
          }
        } else if (action === "pause" && position.playing) {
          setCursorPos({ bar: position.barIndex, cell: position.cellIndex });
        }
        return;
      }
      if (!cur) return;
      const startBar =
        typeof barIndex === "number"
          ? barIndex
          : (cursorPosRef.current?.bar ?? selectedCellRef.current?.bar ?? 0);
      const startCell =
        typeof cellIndex === "number"
          ? cellIndex
          : (cursorPosRef.current?.cell ?? selectedCellRef.current?.cell ?? 0);
      if (stem !== undefined) {
        void audioRef.current?.start(cur, startBar, startCell, setPlayback, null, {
          ...practice,
          loopRange: cur.loopRange,
          backingStem: stem || undefined,
          requireBacking: Boolean(stem),
        }).catch(reportError);
        return;
      }
      const activeBackingStem = bgmStemRef.current || undefined;
      const activeKitStems = selectedKitStemsRef.current.length ? selectedKitStemsRef.current : undefined;
      const settings = {
        ...practice,
        loopRange: cur.loopRange,
        backingStem: activeBackingStem ?? practice.backingStem,
        backingStems: activeKitStems,
      };
      if (barIndex === undefined && cursorPosRef.current?.cell) settings.countIn = 0;
      const queue = practice.queue?.filter((name) => songsRef.current.some((item) => item.name === name)) ?? [];
      const startNext = async (name: string) => {
        if (practiceRun.current !== run || songRef.current?.name !== name || !queue.length) return;
        const target = queue[queue.indexOf(name) + 1] ?? (practice.repeatQueue ? queue[0] : undefined);
        if (!target) return;
        if (target !== name) await loadSongByName(target, false, () => practiceRun.current === run);
        const next = songRef.current;
        if (practiceRun.current !== run || !next || next.name !== target) return;
        await audioRef.current?.start(next, 0, 0, setPlayback, null, {
          ...practice, onEnd: () => void startNext(next.name),
        });
      };
      settings.onEnd = () => void startNext(cur.name);
      void audioRef.current?.start(cur, startBar, startCell, setPlayback, null, settings);
    },
    [followPlayback, loadSongByName, practice, reportError],
  );

  const handleSelectBgmStem = useCallback(async (nextStem: "" | "no_drums" | "drums") => {
    const cur = songRef.current;
    if (!cur || !cur.hasAudio) return;
    if (isTutorialDemoSong(cur)) {
      setStatusText(tPair(lang, "示例律动不支持分轨分离", "Tutorial preview does not support stem separation"));
      return;
    }
    const applyStem = (resolved: "" | "no_drums" | "drums") => {
      const nextRemove = resolved === "no_drums";
      setSelectedKitStems([]);
      selectedKitStemsRef.current = [];
      setBgmStem(resolved);
      bgmStemRef.current = resolved;
      setStatusText(
        resolved === "no_drums"
          ? tPair(lang, "伴奏音轨：无鼓伴奏", "Backing audio: Minus-drums BGM")
          : resolved === "drums"
            ? tPair(lang, "伴奏音轨：分离鼓轨", "Backing audio: Separated drums")
            : tPair(lang, "伴奏音轨：原音频", "Backing audio: Original audio"),
      );
      if (Boolean(cur.removeDrumsFromBgm) !== nextRemove) {
        mutateSong((p) => ({ ...p, removeDrumsFromBgm: nextRemove }));
      }
      if (playbackRef.current.playing) {
        const updated = { ...cur, removeDrumsFromBgm: nextRemove };
        const playBar = playbackRef.current.barIndex;
        const playCell = playbackRef.current.cellIndex;
        const auditionBar = playbackRef.current.auditionBar;
        audioRef.current?.stop();
        void audioRef.current?.start(updated, playBar, playCell, setPlayback, auditionBar, {
          ...practice, loopRange: updated.loopRange, backingStem: resolved || undefined,
        }).catch(reportError);
      }
    };

    if (nextStem === "") {
      applyStem("");
      return;
    }
    const readyNow = nextStem === "no_drums" ? hasNoDrumsStemRef.current : hasDrumsStemRef.current;
    if (readyNow) {
      applyStem(nextStem);
      return;
    }
    if (separatingNoDrums) return;
    setSeparatingNoDrums(true);
    setStatusText(tPair(lang, "正在从原曲分离鼓轨与无鼓伴奏…", "Separating drums & minus-drums BGM…"));
    const targetName = cur.name;
    try {
      const res = await studioApi.separateStems(targetName, "no_drums");
      if (!res.cached) {
        const progress = createStageProgressTracker();
        for (let i = 0; i < 600; i++) {
          await new Promise((r) => window.setTimeout(r, 1000));
          if (songRef.current?.name !== targetName) return;
          const st = await studioApi.jobStatus(targetName).catch(() => null);
          if (!st) continue;
          if (st.error) throw new Error(st.error);
          if (st.pct >= 100 || st.done) break;
          if (st.stage) {
            const shown = Math.round(progress.update(st.stage, st.pct || 0));
            setStatusText(`${st.stage} (${shown}%)`);
          }
        }
      }
      if (songRef.current?.name !== targetName) return;
      const statusRes = await studioApi.stemStatus(targetName).catch(() => ({ stems: [] as string[] }));
      const list = Array.isArray(statusRes?.stems) ? statusRes.stems : [];
      const hasNo = list.includes("no_drums");
      const hasDr = list.includes("drums");
      setHasNoDrumsStem(hasNo);
      setHasDrumsStem(hasDr);
      hasNoDrumsStemRef.current = hasNo;
      hasDrumsStemRef.current = hasDr;
      if ((nextStem === "no_drums" && hasNo) || (nextStem === "drums" && hasDr)) {
        applyStem(nextStem);
        setStatusText(
          nextStem === "no_drums"
            ? tPair(lang, "已生成无鼓伴奏并自动切换", "Minus-drums BGM ready and enabled")
            : tPair(lang, "已分离鼓轨并自动切换", "Separated drums ready and enabled"),
        );
      }
    } catch (e) {
      reportError(e);
    } finally {
      setSeparatingNoDrums(false);
    }
  }, [lang, mutateSong, practice, reportError, separatingNoDrums]);

  const separateCurrentStems = () => {
    if (!song || separatingStems) return;
    const targetName = song.name;
    setSeparatingStems(true);
    void studioApi
      .separateStems(targetName)
      .then(async (res) => {
        const refreshStemFlags = async () => {
          const statusRes = await studioApi.stemStatus(targetName).catch(() => ({ stems: [] as string[] }));
          const list = Array.isArray(statusRes?.stems) ? statusRes.stems : [];
          if (songRef.current?.name === targetName) {
            const hasNo = list.includes("no_drums");
            const hasDr = list.includes("drums");
            setHasNoDrumsStem(hasNo);
            setHasDrumsStem(hasDr);
            setAvailableKitStems(list.filter((s) => ["kick", "snare", "toms", "hh", "ride", "crash"].includes(s)));
            hasNoDrumsStemRef.current = hasNo;
            hasDrumsStemRef.current = hasDr;
          }
          return list;
        };
        if (res.cached) {
          await refreshStemFlags();
          setStatusText(
            tPair(
              lang,
              "分轨已就绪（含鼓轨、无鼓伴奏及 6 个鼓件分轨）",
              "Stems already separated (drums, minus-drums & 6 kit stems)",
            ),
          );
          return;
        }
        void refreshLibrary();
        setStatusText(tPair(lang, "已开始分轨分离…", "Stem separation started…"));
        const progress = createStageProgressTracker();
        for (let i = 0; i < 600; i++) {
          await new Promise((r) => window.setTimeout(r, 1000));
          if (songRef.current?.name !== targetName) return;
          const st = await studioApi.jobStatus(targetName).catch(() => null);
          if (!st) continue;
          if (st.error) throw new Error(st.error);
          if (st.pct >= 100 || st.done) break;
          if (st.stage) {
            const shown = Math.round(progress.update(st.stage, st.pct || 0));
            setStatusText(`${st.stage} (${shown}%)`);
          }
        }
        await refreshStemFlags();
        void refreshLibrary();
        setStatusText(tPair(lang, "分轨分离完成", "Stem separation complete"));
      })
      .catch((e) => reportError(e))
      .finally(() => setSeparatingStems(false));
  };

  const handleCycleBgmStem = useCallback(() => {
    const curStem = bgmStemRef.current;
    const nextStem: "" | "no_drums" | "drums" =
      curStem === "" ? "no_drums" : curStem === "no_drums" ? "drums" : "";
    void handleSelectBgmStem(nextStem);
  }, [handleSelectBgmStem]);

  const handleSelectedKitStemsChange = useCallback(
    (next: string[]) => {
      const cur = songRef.current;
      setSelectedKitStems(next);
      selectedKitStemsRef.current = next;
      if (next.length > 0) {
        const names: Record<string, string> = {
          kick: tPair(lang, "底鼓", "Kick"),
          snare: tPair(lang, "军鼓", "Snare"),
          toms: tPair(lang, "通鼓", "Toms"),
          hh: tPair(lang, "踩镲", "Hi-Hat"),
          ride: tPair(lang, "叮叮镲", "Ride"),
          crash: tPair(lang, "强音镲", "Crash"),
        };
        setStatusText(
          tPair(
            lang,
            `细分分轨试听：${next.map((id) => names[id] ?? id).join("、")}`,
            `Auditioning stems: ${next.map((id) => names[id] ?? id).join(", ")}`,
          ),
        );
      } else {
        setStatusText(tPair(lang, "已清空分轨筛选，恢复当前伴奏模式", "Cleared stem filter; restored backing mode"));
      }
      if (cur && playbackRef.current.playing) {
        const playBar = playbackRef.current.barIndex;
        const playCell = playbackRef.current.cellIndex;
        const auditionBar = playbackRef.current.auditionBar;
        audioRef.current?.stop();
        void audioRef.current
          ?.start(cur, playBar, playCell, setPlayback, auditionBar, {
            ...practice,
            loopRange: cur.loopRange,
            backingStem: bgmStemRef.current || undefined,
            backingStems: next.length ? next : undefined,
          })
          .catch(reportError);
      }
    },
    [lang, practice, reportError],
  );

  const buildCommandContext = useCallback((): WorkbenchCommandContext => {
    const activeModal =
      modal ??
      (settingsTab ? (settingsTab === "ai" ? "aiSettings" : settingsTab) : null) ??
      (lanShare ? (lanShare.kind === "receive" ? "lanReceive" : "lanSend") : null) ??
      (shortcutsOpen ? "shortcuts" : null);

    return {
      getSong: () => songRef.current,
      getDirty: () => docRevRef.current !== savedRevRef.current,
      getSelectedCell: () => selectedCellRef.current,
      getMarquee: () => marqueeRef.current,
      getPlayback: () => playbackRef.current,
      getLang: () => langRef.current,
      getThemeName: () => themeNameRef.current,
      getNaturalSpacing: () => naturalSpacingRef.current,
      getPlaybackSettings: () => ({
        playRate,
        drumVolume: drumVol,
        backingVolume: bgmVol,
      }),
      getPractice: () => ({
        ...practice,
        backingStem: bgmStemRef.current,
        ...(selectedKitStemsRef.current.length ? { backingStems: selectedKitStemsRef.current } : {}),
      }),
      getSoundSettings: () => ({
        drumKit,
        drumVariants,
        drumMix,
      }),
      getViewState: () => ({
        lang: langRef.current,
        themeName: themeNameRef.current,
        naturalSpacing: naturalSpacingRef.current,
        showNotation,
        showSource,
        showDrumLabels,
        barsPerRow,
        cursorStep,
        sidebarOpen,
        agentDockOpen,
        activeModal,
      }),
      loadSongByName,
      mutateSong,
      controlPlayback,
      auditionBar: async (barIndex, loopCells) => {
        const cur = songRef.current;
        if (!cur) return;
        await audioRef.current?.start(cur, barIndex, 0, setPlayback, barIndex, {
          backingStem: bgmStemRef.current || undefined,
          backingStems: selectedKitStemsRef.current.length ? selectedKitStemsRef.current : undefined,
          loopCells,
        });
      },
      setLayerView: (next, solo) => {
        setLayer(next);
        setLayerSolo(Boolean(next) && solo);
      },
      selectBackingStem: async (stem) => {
        const cur = songRef.current;
        if (!cur) return;
        if (stem) {
          const { stems } = await studioApi.stemStatus(cur.name);
          if (!stems.includes(stem)) {
            throw new Error(`Stem '${stem}' is not separated yet (available: ${stems.join(", ") || "none"}); run manage_stems separate first`);
          }
          if (songRef.current?.name !== cur.name) throw new Error("The open song changed");
          if (stem === "drums") hasDrumsStemRef.current = true;
          if (stem === "no_drums") hasNoDrumsStemRef.current = true;
        }
        if (stem === "" || stem === "drums" || stem === "no_drums") await handleSelectBgmStem(stem);
        else handleSelectedKitStemsChange([stem]);
      },
      setListenFocus,
      scoreTool: (action, target, options) => {
        if (action === "audio") return studioApi.checkScoreAudio(target);
        const [first, last] = [options.startBar ?? 1, options.endBar ?? target.total];
        const who = options.player ? { ...player, ...options.player } : player;
        if (action === "sticking") return studioApi.suggestSticking(target, first, last, who);
        if (action === "simplify") return studioApi.simplifyScore(target, (options.options ?? []) as Parameters<typeof studioApi.simplifyScore>[1], who);
        if (action === "timbre") return studioApi.compareTimbre(target, options.startBar, options.endBar);
        if (action === "groove") return studioApi.matchGroove(target, first, last, options.lang ?? languageTag(langRef.current));
        if (action === "spectrogram") return studioApi.spectrogram(target, first, options.endBar ?? first, options.stem ?? "mix");
        if (action === "evidence") return studioApi.barEvidence(target, first, options.endBar ?? first);
        action satisfies "check"; // A new tool must be handled above. It must not be answered with a check.
        return studioApi.checkScore(target, who).then((result) => ({ ...result, player: who }));
      },
      setPlaybackSettings: (patch) => {
        if (typeof patch.playRate === "number") setPlayRate(patch.playRate);
        if (typeof patch.drumVolume === "number") setDrumVol(patch.drumVolume);
        if (typeof patch.backingVolume === "number") setBgmVol(patch.backingVolume);
      },
      updatePractice: (patch, reset) => {
        setPractice((prev) => (reset ? { ...patch } : { ...prev, ...patch }));
      },
      configureDrumKit: async (patch) => {
        if (patch.drumKit) {
          handleSelectDrumKit(patch.drumKit);
        } else if (patch.resetVariants) {
          handleResetKitVariants();
        }
        if (patch.drumVariants && typeof patch.drumVariants === "object") {
          for (const [drum, variant] of Object.entries(patch.drumVariants)) {
            handleSelectDrumVariant(drum, String(variant ?? ""));
          }
        }
        if (patch.drumMix && typeof patch.drumMix === "object") {
          handleChangeDrumMix({ ...drumMix, ...patch.drumMix });
        }
        if (patch.previewDrum) {
          audioRef.current?.previewDrum(
            patch.previewDrum.drum,
            1,
            patch.previewDrum.layer ?? "normal",
            patch.previewDrum.technique,
          );
        }
        if (patch.previewKitGroove) {
          await audioRef.current?.previewKitGroove();
        }
      },
      controlView: (patch) => {
        if (typeof patch.showNotation === "boolean") setShowNotation(patch.showNotation);
        if (typeof patch.naturalSpacing === "boolean") {
          setNaturalSpacing(patch.naturalSpacing);
          persistDesktopPreferences({ naturalSpacing: patch.naturalSpacing });
        }
        if (typeof patch.showSource === "boolean") {
          setShowSource(patch.showSource);
          if (patch.showSource) setNaturalSpacing(false);
        }
        if (typeof patch.showDrumLabels === "boolean") handleChangeShowDrumLabels(patch.showDrumLabels);
        if (patch.barsPerRow) handleChangeBarsPerRow(patch.barsPerRow);
        if (patch.cursorStep) {
          const mapped =
            patch.cursorStep === "1"
              ? "sixteenth"
              : patch.cursorStep === "2"
                ? "eighth"
                : patch.cursorStep === "4"
                  ? "quarter"
                  : patch.cursorStep;
          if (isCursorStepMode(mapped)) handleChangeCursorStep(mapped);
        }
        if (typeof patch.sidebarOpen === "boolean") setSidebarOpen(patch.sidebarOpen);
        if (typeof patch.agentDockOpen === "boolean") setAgentDockOpen(patch.agentDockOpen);
        if (typeof patch.themeName === "string" && getThemeByName(patch.themeName)) {
          handleChangeTheme(patch.themeName);
        }
        if (typeof patch.lang === "string" && isValidLanguagePreference(patch.lang)) {
          handleChangeLanguagePref(patch.lang);
        }
        if (patch.selectCell) {
          const cur = songRef.current;
          const bar = cur ? Math.max(0, Math.min(cur.total - 1, patch.selectCell.bar)) : patch.selectCell.bar;
          const drum = cur ? Math.max(0, Math.min(cur.drums.length - 1, patch.selectCell.drum)) : patch.selectCell.drum;
          const cell = Math.max(0, patch.selectCell.cell);
          setSelectedCell({ bar, drum, cell });
          setCursorPos({ bar, cell });
          document.querySelector(`.wb-bar-card[data-bar="${bar + 1}"]`)?.scrollIntoView?.({ block: "center" });
        }
        if (patch.goHome) {
          goHomeRef.current();
        }
        if (patch.openModal !== undefined) {
          const m = patch.openModal;
          if (m === null) {
            setModal(null);
            setSettingsTab(null);
            setLanShare(null);
            setShortcutsOpen(false);
            if (rightDockMode === "check") setAgentDockOpen(false);
          } else if (m === "aiSettings") {
            setModal(null);
            setSettingsTab("ai");
          } else if (m === "updates" || m === "sounds") {
            setModal(null);
            setSettingsTab(m);
          } else if (m === "scoreCheck") {
            setRightDockMode("check");
            setAgentDockOpen(true);
          } else if (m === "shortcuts") {
            setShortcutsOpen(true);
          } else if (m === "lanReceive") {
            setModal(null);
            setLanShare({ kind: "receive" });
          } else if (m === "lanSend" && songRef.current) {
            setModal(null);
            setLanShare({ kind: "send", songName: songRef.current.name });
          } else if (m === "libraryBackup") {
            setModal(null);
            setSettingsTab("backup");
          } else if (
            m === "performance" ||
            m === "offset" ||
            m === "practice" ||
            m === "fullScore" ||
            m === "aiImport" ||
            m === "draft"
          ) {
            setSettingsTab(null);
            setLanShare(null);
            setModal(m);
          }
        }
      },
      persistCurrentSong,
      undo: handleUndo,
      redo: handleRedo,
    };
  }, [
    agentDockOpen,
    barsPerRow,
    bgmVol,
    controlPlayback,
    cursorStep,
    drumKit,
    drumMix,
    drumVariants,
    drumVol,
    handleChangeBarsPerRow,
    handleChangeCursorStep,
    handleChangeDrumMix,
    handleChangeLanguagePref,
    handleChangeShowDrumLabels,
    handleChangeTheme,
    handleRedo,
    handleResetKitVariants,
    handleSelectDrumKit,
    handleSelectBgmStem,
    handleSelectDrumVariant,
    handleSelectedKitStemsChange,
    handleUndo,
    lanShare,
    loadSongByName,
    modal,
    mutateSong,
    player,
    persistCurrentSong,
    playRate,
    practice,
    settingsTab,
    shortcutsOpen,
    showDrumLabels,
    showNotation,
    showSource,
    sidebarOpen,
  ]);

  // Subscribe to Workbench Command Bus from Main Process (MCP tools & Chat Agent)
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.onWorkbenchCommand || !bridge?.sendWorkbenchCommandResult) return;
    return bridge.onWorkbenchCommand((cmd) => {
      void executeWorkbenchCommand(cmd, buildCommandContext())
        .then((result) => {
          bridge.sendWorkbenchCommandResult?.({ requestId: cmd.requestId, ok: true, result });
        })
        .catch((err) => {
          bridge.sendWorkbenchCommandResult?.({
            requestId: cmd.requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    });
  }, [buildCommandContext]);

  const dispatchOverlayAction = useCallback(
    (action: string, args?: Record<string, unknown>) => {
      switch (action) {
        case "play":
          controlPlayback("play", typeof args?.barIndex === "number" ? args.barIndex : undefined, typeof args?.cellIndex === "number" ? args.cellIndex : undefined);
          return;
        case "pause":
        case "stop":
          controlPlayback("stop");
          return;
        case "togglePlay":
          controlPlayback(playbackRef.current.playing ? "pause" : "play");
          return;
        case "undo":
          handleUndo();
          return;
        case "redo":
          handleRedo();
          return;
        case "save":
          void persistCurrentSong();
          return;
        case "toggleNotation":
          setShowNotation((v) => !v);
          return;
        case "toggleNaturalSpacing":
          handleToggleNaturalSpacing();
          return;
        case "toggleSource":
          setShowSource((v) => !v);
          return;
        case "toggleSidebar":
          setSidebarOpen((v) => !v);
          return;
        case "toggleAgent":
          setAgentDockOpen((v) => !v);
          return;
        case "setPlayRate": {
          const val = Number(args?.rate ?? args?.value);
          if (Number.isFinite(val) && val > 0 && val <= 4) setPlayRate(val);
          return;
        }
        case "setTempo": {
          const bpm = args?.bpm !== undefined ? Number(args.bpm) : Number(args?.value);
          if (Number.isFinite(bpm) && bpm >= 20 && bpm <= 360) {
            mutateSong((p) => ({ ...p, bpm }));
          }
          return;
        }
        case "openModal": {
          const m = args?.modal;
          if (m === "aiSettings") setSettingsTab("ai");
          else if (m === "updates") setSettingsTab("updates");
          else if (m === "sounds") setSettingsTab("sounds");
          // The standalone import dialog was removed; importing now lives on the home hub, so this
          // command takes the user there instead of opening a dialog that no longer exists.
          else if (m === "import") goHomeRef.current();
          else if (
            m === "aiImport" ||
            m === "fullScore" ||
            m === "performance"
          ) {
            setModal(m);
          }
          return;
        }
        default: {
          // Only permit safe navigation/view actions from sandboxed widgets; never let an iframe bypass Agent policy.
          const allowedWidgetActions = new Set([
            "get_workbench_state",
            "set_playback",
            "configure_practice",
            "control_workbench_view",
          ]);
          if (!allowedWidgetActions.has(action)) {
            reportError(new Error(tPair(lang, `自定义组件不能直接执行 ${action}`, `Widget cannot directly run ${action}`)));
            return;
          }
          const safeArgs = { ...(args || {}) };
          delete safeArgs.type;
          delete safeArgs.requestId;
          void executeWorkbenchCommand(
            { ...safeArgs, requestId: `overlay-${Date.now()}`, type: action } as Parameters<typeof executeWorkbenchCommand>[0],
            buildCommandContext(),
          ).catch((err) => {
            reportError(err);
          });
        }
      }
    },
    [buildCommandContext, controlPlayback, handleRedo, handleToggleNaturalSpacing, handleUndo, lang, mutateSong, persistCurrentSong, reportError],
  );

  const runOverlayMacro = useCallback(
    (macroId: string) => {
      const macro = uiState.spec.macros?.[macroId];
      if (!macro) return;
      void (async () => {
        for (const step of macro.steps) {
          dispatchOverlayAction(step.command, step.args);
        }
      })();
    },
    [dispatchOverlayAction, uiState.spec.macros],
  );

  const updateOverlayState = useCallback((key: string, value: unknown) => {
    const bridge = getDesktopBridge();
    if (bridge?.patchWorkspaceUI) {
      void bridge
        .patchWorkspaceUI([{ op: "setState", key, value }], { source: "overlay-ui" })
        .then(setUIState)
        .catch(() => {});
      return;
    }
    setUIState((prev) => ({
      ...prev,
      spec: {
        ...prev.spec,
        state: { ...prev.spec.state, [key]: value },
      },
    }));
  }, []);

  const handleRollbackLastOverlay = useCallback(() => {
    const bridge = getDesktopBridge();
    const targetRev = uiState.history.find((h) => h.revision < uiState.revision)?.revision;
    if (bridge?.rollbackWorkspaceUI && targetRev) {
      void bridge.rollbackWorkspaceUI(targetRev).then(setUIState).catch(() => {});
    } else if (bridge?.resetWorkspaceUI) {
      void bridge.resetWorkspaceUI().then(setUIState).catch(() => {});
    }
  }, [uiState.history, uiState.revision]);

  const handleResetSafeOverlay = useCallback(() => {
    const bridge = getDesktopBridge();
    if (bridge?.resetWorkspaceUI) {
      void bridge.resetWorkspaceUI().then(setUIState).catch(() => {});
    } else {
      setUIState(DEFAULT_WORKSPACE_UI_STATE);
    }
  }, []);

  const auditionBarAt = useCallback(
    (bi: number, loopCells?: [number, number], opts?: { once?: boolean }) => {
      const cur = songRef.current;
      if (!cur) return;
      const once = Boolean(opts?.once);
      if (
        !loopCells &&
        playbackRef.current.playing &&
        playbackRef.current.auditionBar === bi &&
        auditionOnceRef.current === once
      ) {
        auditionOnceRef.current = false;
        setAuditionOnce(false);
        audioRef.current?.stop();
        setCursorPos(null);
      } else {
        auditionOnceRef.current = once;
        setAuditionOnce(once);
        void audioRef.current?.start(cur, bi, 0, setPlayback, bi, {
          backingStem: bgmStemRef.current || undefined,
          backingStems: selectedKitStemsRef.current.length ? selectedKitStemsRef.current : undefined,
          loopCells,
          ...(once
            ? {
                playOnce: true,
                onEnd: () => {
                  auditionOnceRef.current = false;
                  setAuditionOnce(false);
                  setCursorPos(null);
                },
              }
            : {}),
        });
      }
    },
    [],
  );

  const refreshVersions = useCallback(async (name: string) => {
    const found = await studioApi.listVersions(name).catch(() => []);
    if (songRef.current?.name === name) setVersions(found);
  }, []);
  useEffect(() => {
    setVersions([]);
    if (scoreCheckOpen && song?.name) void refreshVersions(song.name);
  }, [refreshVersions, scoreCheckOpen, song?.name]);

  /** Save where the score stands, then hand the level to the Agent. The user can always go back. */
  const startAgentLevel = useCallback(async (level: AgentLevel) => {
    const cur = songRef.current;
    if (!cur || runningLevel) return;
    setRunningLevel(level);
    try {
      audioRef.current?.stop();
      if (!(await persistCurrentSong())) throw new Error(tPair(lang, "保存失败，没有开始校对", "Saving failed, so the pass was not started"));
      await studioApi.changeVersion(cur.name, "save", `before-${level}`);
      void refreshVersions(cur.name);
      setRightDockMode("agent");
      setAgentDockOpen(true);
      setAgentTask({ id: `${level}-${Date.now()}`, level, song: cur.name, text: levelPrompt(level, cur.name, isChinese(lang)) });
    } catch (e) {
      setRunningLevel(null);
      reportError(e);
    }
  }, [lang, persistCurrentSong, refreshVersions, reportError, runningLevel]);

  // Closing the dock before it took the task over cancels the start. Otherwise the level would stay "running".
  useEffect(() => {
    if (agentDockOpen || !agentTask) return;
    setAgentTask(null);
    setRunningLevel(null);
  }, [agentDockOpen, agentTask]);

  const finishAgentLevel = useCallback(async (task: AgentTask, ok: boolean) => {
    setRunningLevel(null);
    // A stopped or failed pass keeps its edits in the editor. Only a finished one becomes a version.
    if (!ok || songRef.current?.name !== task.song) return;
    try {
      if (await persistCurrentSong()) await studioApi.changeVersion(task.song, "save", task.level);
      void refreshVersions(task.song);
    } catch (e) {
      reportError(e);
    }
  }, [persistCurrentSong, refreshVersions, reportError]);

  const restoreVersion = useCallback(async (version: ScoreVersion["version"]) => {
    const cur = songRef.current;
    if (!cur || runningLevel) return;
    if (version === "previous") {
      if (!(await confirmDiscardIfDirty()) || songRef.current?.name !== cur.name) return;
      try {
        await saveChainRef.current;
        await studioApi.swapPreviousScore(cur.name);
        await loadSongByName(cur.name, true);
        void refreshVersions(cur.name);
        setStatusText(tPair(lang, "已换回上一份鼓谱，刚才那份留作备份", "Swapped. The other score is kept as the backup"));
      } catch (e) {
        reportError(e);
      }
      return;
    }
    const sure = await requestConfirm({
      title: tPair(lang, "恢复这个版本", "Bring back this version"),
      message: tPair(lang, "当前曲谱会被这个版本替换，之后做的修改（包括已保存的）都会丢失，且不能撤销。",
        "This version replaces the current score. Every later edit is lost, saved ones included, and this cannot be undone."),
      confirmLabel: tPair(lang, "替换", "Replace"),
      cancelLabel: tPair(lang, "保留当前", "Keep current"),
      danger: true,
    });
    if (!sure || songRef.current?.name !== cur.name) return;
    try {
      await saveChainRef.current; // A save still on its way must not land on top of the restored version.
      await studioApi.changeVersion(cur.name, "restore", version);
      await loadSongByName(cur.name, true);
    } catch (e) {
      reportError(e);
    }
  }, [confirmDiscardIfDirty, lang, loadSongByName, refreshVersions, reportError, requestConfirm, runningLevel]);

  // Recognition finished for the open song. Show it, or a later save would put the old score back over it.
  const seenTranscription = useRef("");
  useEffect(() => {
    const listed = songs.find((item) => item.name === song?.name);
    if (!song || !listed?.transcribedAt || listed.transcribedAt <= (song.transcribedAt ?? 0)) return;
    if (listed.job && listed.job.pct < 100 && !listed.job.error) return;
    const key = `${song.name}:${listed.transcribedAt}`;
    if (seenTranscription.current === key) return;
    seenTranscription.current = key;
    void (async () => {
      const dirtyNow = docRevRef.current !== savedRevRef.current;
      if (dirtyNow && !(await requestConfirm({
        title: tPair(lang, "重新识别已完成", "Recognition finished"),
        message: tPair(lang, "打开新结果会丢失当前未保存的修改。继续编辑当前鼓谱的话，保存后会替换新结果。",
          "Opening the new result discards your unsaved edits. If you keep editing this score, saving it replaces the new result."),
        confirmLabel: tPair(lang, "打开新结果", "Open new result"),
        cancelLabel: tPair(lang, "继续编辑当前鼓谱", "Keep editing"),
      }))) return;
      if (songRef.current?.name !== listed.name) return;
      await loadSongByName(listed.name, true);
      void refreshVersions(listed.name);
    })();
  }, [lang, loadSongByName, refreshVersions, requestConfirm, song, songs]);

  /** Loop one beat of the recording or of the chart, so a disputed stroke can be judged by ear. */
  const compareBeat = useCallback((bar: number, cell: number, only: "recording" | "score", stem: string) => {
    const cur = songRef.current;
    if (!cur) return;
    const start = Math.floor(cell / 4) * 4;
    const length = Math.min(4, barSteps(cur, bar) - start);
    void audioRef.current?.start(cur, bar, 0, setPlayback, bar, {
      loopCells: [start, length], only, ...(only === "recording" ? { backingStem: stem, requireBacking: true } : {}),
    }).catch(reportError);
  }, [reportError]);

  const handleAuditionBar = useCallback((bi: number) => auditionBarAt(bi), [auditionBarAt]);
  const handlePlayBarOnce = useCallback((bi: number) => auditionBarAt(bi, undefined, { once: true }), [auditionBarAt]);

  const copyBarAt = useCallback((bi: number) => {
    const cur = songRef.current;
    if (!cur) return;
    const cpb = cur.cellsPerBar;
    const barMeta = cur.bars[bi];
    const cells = barSteps(cur, bi);
    const meter: TimeSignature = barMeta?.meter ? [barMeta.meter[0], barMeta.meter[1]] : [cur.meter[0], cur.meter[1]];
    const gridByDrum: Record<string, CellState[]> = {};
    cur.drums.forEach((d, di) => {
      gridByDrum[d] = cur.grid[di]?.slice(bi * cpb, bi * cpb + cells) || [];
    });
    const oneBasedKey = String(bi + 1);
    setCopiedBar({
      drums: [...cur.drums],
      cellsPerBar: cpb,
      cells,
      gridByDrum,
      tuplets: barMeta?.tuplets ? JSON.parse(JSON.stringify(barMeta.tuplets)) : undefined,
      cellTechniques: barMeta?.cellTechniques ? { ...barMeta.cellTechniques } : undefined,
      sticking: barMeta?.sticking ? { ...barMeta.sticking } : undefined,
      meter,
      barBpm: cur.barBpm?.[oneBasedKey],
      sourceBarBpm: cur.sourceTempo?.barBpmOverrides?.[String(bi)],
    });
  }, []);

  const pasteBarAt = useCallback(
    (bi: number) => {
      const clip = copiedBarRef.current;
      if (!clip) return;
      mutateSong((p) => pasteBarIntoSong(p, bi, clip), true);
    },
    [mutateSong],
  );

  const handleQuickFixWarning = useCallback(
    (warningIndex?: number) => {
      const cur = songRef.current;
      if (!cur) return;
      const targets = warningIndex !== undefined
        ? (cur.warnings[warningIndex] !== undefined ? [cur.warnings[warningIndex]] : [])
        : cur.warnings;
      if (!targets.length) return;
      const barNums = new Set<number>();
      for (const text of targets) {
        for (const n of extractWarningBarNumbers(text, cur.total)) barNums.add(n - 1);
      }
      mutateSong((prev) => {
        // A listening check only acknowledges the notice. Preserve the score.
        if (warningIndex !== undefined && isAdtReview(targets[0])) {
          return { ...prev, warnings: prev.warnings.filter((_, i) => i !== warningIndex) };
        }
        const nextGrid = prev.grid.map((row) => [...row]);
        const cpb = prev.cellsPerBar;
        for (const bi of barNums) {
          if (bi < 0 || bi >= prev.total) continue;
          const width = barSteps(prev, bi);
          for (let r = 0; r < nextGrid.length; r++) {
            for (let c = width; c < cpb; c++) {
              nextGrid[r][bi * cpb + c] = CELL_OFF;
            }
          }
        }
        const nextBars = prev.bars.map((b, bi) =>
          warningIndex === undefined || barNums.has(bi)
            ? { ...b, rhythmBroken: false }
            : b,
        );
        const nextWarnings = warningIndex !== undefined
          ? prev.warnings.filter((_, i) => i !== warningIndex)
          : [];
        return { ...prev, grid: nextGrid, bars: nextBars, warnings: nextWarnings };
      });
    },
    [mutateSong],
  );

  const insertBarAtOffset = useCallback(
    (bi: number, position: "before" | "after") => {
      const shiftFrom = position === "before" ? bi : bi + 1;
      setMarquee(null);
      setSelectedCell((sel) => (sel && sel.bar >= shiftFrom ? { ...sel, bar: sel.bar + 1 } : sel));
      mutateSong((p) => (position === "before" ? insertBarBefore(p, bi) : insertBarAfter(p, bi)));
    },
    [mutateSong],
  );

  const duplicateBarIndex = useCallback(
    (bi: number) => {
      setMarquee(null);
      setSelectedCell((sel) => (sel && sel.bar > bi ? { ...sel, bar: sel.bar + 1 } : sel));
      mutateSong((p) => duplicateBarAfter(p, bi));
    },
    [mutateSong],
  );

  const deleteBarIndex = useCallback(
    (bi: number) => {
      const cur = songRef.current;
      if (!cur || cur.total <= 1) return;
      setMarquee(null);
      setSelectedCell((sel) => {
        if (!sel) return null;
        if (sel.bar === bi) return null;
        if (sel.bar > bi) return { ...sel, bar: sel.bar - 1 };
        return sel;
      });
      mutateSong((p) => deleteBarAt(p, bi));
      setStatusText(tPair(lang, `已删除第 ${bi + 1} 小节（可按 Ctrl+Z 撤销）`, `Deleted bar ${bi + 1} (press Ctrl+Z to undo)`));
    },
    [lang, mutateSong],
  );

  const toggleSystemBreakAt = useCallback(
    (bi: number, enabled?: boolean) => {
      const oneBased = bi + 1;
      mutateSong((p) => {
        if (oneBased <= 1 || oneBased > p.total) return p;
        const curBreaks = p.systemBreaks || [];
        const hasBreak = curBreaks.includes(oneBased);
        const next = enabled ?? !hasBreak;
        if (hasBreak === next) return p;
        const nextBreaks = next
          ? [...curBreaks, oneBased].sort((a, b) => a - b)
          : curBreaks.filter((b) => b !== oneBased);
        return { ...p, systemBreaks: nextBreaks };
      });
    },
    [mutateSong],
  );

  const setSectionMark = useCallback((oneBased: number, text: string) => {
    mutateSong((p) => {
      const sectionMarks = { ...p.sectionMarks };
      if (text) sectionMarks[String(oneBased)] = text;
      else delete sectionMarks[String(oneBased)];
      return { ...p, sectionMarks };
    });
  }, [mutateSong]);

  const toggleSectionMarkAt = useCallback((bi: number) => {
    const marks = songRef.current?.sectionMarks ?? {};
    const used = new Set(Object.values(marks));
    const letter = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)).find((l) => !used.has(l)) ?? "*";
    setSectionMark(bi + 1, marks[String(bi + 1)] ? "" : letter);
  }, [setSectionMark]);

  const handleScoreEdits = useCallback((edits: ScoreEdits) => mutateSong((p) => applyScoreEdits(p, edits)), [mutateSong]);
  const handleApplySections = useCallback(
    (sections: ScoreSection[]) => mutateSong((p) => applySections(p, sections, true)), [mutateSong]);
  const jumpToStroke = useCallback((bar: number, cell?: number, drum?: string) => {
    const current = songRef.current;
    if (!current || bar < 0 || bar >= current.total) return;
    const row = drum ? current.drums.indexOf(drum) : -1;
    setMarquee(null);
    setSelectedCell((prev) => ({ bar, drum: row >= 0 ? row : prev?.drum ?? 0, cell: cell ?? 0 }));
    requestAnimationFrame(() => {
      if (songRef.current !== current || selectedCellRef.current?.bar !== bar) return;
      document.querySelector(`.wb-bar-card[data-bar="${bar + 1}"]`)?.scrollIntoView?.({ block: "nearest" });
    });
  }, []);

  const jumpToBar = useCallback((bi: number) => {
    const cur = songRef.current;
    if (!cur || cur.total <= 0) return;
    const clamped = Math.max(0, Math.min(cur.total - 1, bi));
    setMarquee(null);
    setSelectedCell((prev) => ({ bar: clamped, drum: prev?.drum ?? 0, cell: 0 }));
  }, []);

  const jumpToExpertChange = useCallback((change: ExpertChange) => {
    const current = songRef.current;
    if (!current) return;
    const voice = change.after.find(d => !change.before.includes(d)) ?? change.before.find(d => !change.after.includes(d));
    if (!voice) return;
    setMarquee(null);
    setSelectedCell({ bar: change.bar - 1, drum: current.drums.indexOf(voice), cell: change.cell });
    // Distant cards use estimated heights until the regular selection scroll reveals them.
    requestAnimationFrame(() => {
      if (songRef.current !== current || selectedCellRef.current?.bar !== change.bar - 1) return;
      document.querySelector(`.wb-bar-card[data-bar="${change.bar}"]`)?.scrollIntoView?.({ block: "start" });
    });
  }, []);

  const handleExpertAction = useCallback(async (action: ExpertAction, changes: ExpertChange[]) => {
    const original = songRef.current;
    const revision = docRevRef.current;
    if (!original || !changes.length) return;
    if (action !== "keep") {
      const confirmed = await requestConfirm(expertConfirmation(lang, changes, action === "revert"));
      if (!confirmed) return;
    }
    if (songRef.current !== original || docRevRef.current !== revision) return;
    mutateSong(prev => applyExpertSelection(prev, changes.map(expertKey), action));
  }, [lang, mutateSong, requestConfirm]);

  const handleBarMeterChange = useCallback(
    (bi: number, nextMeter: TimeSignature | null) => {
      mutateSong((p) => setBarMeter(p, bi, nextMeter), true);
    },
    [mutateSong],
  );

  const handleBarBpmChange = useCallback(
    (bi: number, val: number | undefined) => {
      const oneBasedKey = String(bi + 1);
      mutateSong((p) => {
        const next = { ...(p.barBpm || {}) };
        if (val === undefined) delete next[oneBasedKey];
        else next[oneBasedKey] = val;
        return { ...p, barBpm: next };
      });
    },
    [mutateSong],
  );

  const handleInsertBarAfter = useCallback(
    (bi: number) => insertBarAtOffset(bi, "after"),
    [insertBarAtOffset],
  );

  const handleSelectCell = useCallback((bi: number, di: number, ci: number) => {
    setSelectedCell({ bar: bi, drum: di, cell: ci });
  }, []);

  const handlePreviewDrum = useCallback((d: string) => {
    audioRef.current?.previewDrum(d);
  }, []);

  const handleSeekCell = useCallback((bi: number, ci: number) => {
    setCursorPos({ bar: bi, cell: ci });
    setSelectedCell(null);
    setMarquee(null);
    const cur = songRef.current;
    if (playbackRef.current.playing && cur) {
      void audioRef.current?.start(cur, bi, ci, setPlayback);
    }
  }, []);

  const handleFocusBar = useCallback((bi: number) => {
    setSelectedCell((prev) => ({
      bar: bi,
      drum: prev?.drum ?? 0,
      cell: prev?.cell ?? 0,
    }));
  }, []);

  useEffect(() => {
    if (!selectedCell) return;
    document
      .querySelector(`[data-bar="${selectedCell.bar + 1}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [selectedCell?.bar]);

  useEffect(() => {
    if (!followPlayback || !playback.playing) return;
    document
      .querySelector(`.wb-bar-card[data-bar="${playback.barIndex + 1}"]`)
      ?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [followPlayback, playback.barIndex, playback.playing]);

  const applyOnboardingStepEffects = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, nextIndex));
      const stepDef = ONBOARDING_STEPS[clamped];
      if (!stepDef) return;
      if (stepDef.needsSidebar) {
        setSidebarOpen(true);
      }
      if (stepDef.preferHomeWhenDemo && tutorialDemoActiveRef.current && isTutorialDemoSong(songRef.current)) {
        audioRef.current?.stop();
        replaceCurrentSong(null);
        tutorialDemoActiveRef.current = false;
        setSelectedCell(null);
        setMarquee(null);
        setCursorPos(null);
      } else if (stepDef.needsScore && !songRef.current) {
        tutorialDemoActiveRef.current = true;
        replaceCurrentSong(createStarterGrooveSong(langRef.current));
        setSelectedCell(null);
        setMarquee(null);
        setCursorPos(null);
      }
      setOnboardingStep(clamped);
    },
    [replaceCurrentSong],
  );

  const handleStartOnboardingTour = useCallback(() => {
    setContextMenu(null);
    setCommandPaletteOpen(false);
    setShortcutsOpen(false);
    setSettingsTab(null);
    setModal(null);
    applyOnboardingStepEffects(0);
    setOnboardingOpen(true);
  }, [applyOnboardingStepEffects]);

  const handleCloseOnboardingTour = useCallback(() => {
    setOnboardingOpen(false);
    persistDesktopPreferences({ onboardingCompleted: true });
    if (tutorialDemoActiveRef.current && isTutorialDemoSong(songRef.current)) {
      audioRef.current?.stop();
      replaceCurrentSong(null);
      tutorialDemoActiveRef.current = false;
      setSelectedCell(null);
      setMarquee(null);
      setCursorPos(null);
      setStatusText("");
    }
  }, [replaceCurrentSong, setStatusText]);

  const handleToggleSidebar = useCallback(() => setSidebarOpen((v) => !v), []);
  const handleCollapseSidebar = useCallback(() => setSidebarOpen(false), []);
  const handleToggleAgent = useCallback(() => {
    setAgentDockOpen((open) => !open);
  }, []);
  const handleOpenSettingsGeneral = useCallback(() => {
    setSettingsTab(updateState.status === "ready" ? "updates" : "general");
  }, [updateState.status]);
  const handleOpenShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const handleClearRenameTarget = useCallback(() => setRenameTarget(null), []);
  const handleSelectSongFromSidebar = useCallback((n: string) => void loadSongByName(n), [loadSongByName]);
  const handleRenameSongFromSidebar = useCallback(
    async (oldName: string, newName: string, author?: string) => {
      try {
        const res = await studioApi.renameSong(oldName, newName, author);
        await refreshLibrary();
        if (songRef.current?.name === oldName) {
          await loadSongByName(res.new || newName, true);
        }
      } catch (e) {
        reportError(e);
      }
    },
    [loadSongByName, refreshLibrary, reportError],
  );
  const handleDeleteSongFromSidebar = useCallback(
    async (name: string) => {
      try {
        if (songRef.current?.name === name) {
          audioRef.current?.stop();
          audioRef.current?.invalidateBgm();
        }
        await studioApi.deleteSong(name);
        if (songRef.current?.name === name) {
          replaceCurrentSong(null);
          setStatusText("");
        }
        await refreshLibrary();
      } catch (e) {
        reportError(e);
      }
    },
    [refreshLibrary, replaceCurrentSong, reportError, setStatusText],
  );
  const handleRestoreOriginalFromSidebar = useCallback(
    async (name: string) => {
      try {
        await studioApi.restoreOriginal(name);
        await refreshLibrary();
        await loadSongByName(name, true);
      } catch (e) {
        reportError(e);
      }
    },
    [loadSongByName, refreshLibrary, reportError],
  );

  useEffect(() => {
    if (!marquee && !selectedCell) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(
          ".grid-cell, .wb-marquee-bar, .wb-context-menu, .wb-help-menu, .wb-onboarding-card, .wb-modal, .wb-modal-backdrop, [role='dialog'], [role='menu'], [role='listbox'], .tuplet-slot, .drum-grid-beat-cell, .drum-grid-label, .wb-bar-head, .wb-source-img, .wb-source-video, button, input, select, textarea, a, label, [role='button'], [role='slider'], [role='switch'], [role='tab'], [role='combobox']",
        )
      ) {
        return;
      }
      setMarquee(null);
      setSelectedCell(null);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [marquee, selectedCell]);

  // Global keyboard shortcuts (with AffrescoUI declarative custom shortcuts first)
  const keyDownHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    keyDownHandlerRef.current = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target as HTMLElement | null;
      if (target instanceof Element && target.closest(".wb-lightbox-card")) return;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
      if (contextMenu) return;
      const anyBlockingDialogOpen = Boolean(
        modal || settingsTab || commandPaletteOpen || shortcutsOpen || confirmDialog || intakeState || lanShare || activeApproval,
      );

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShortcutsOpen(false);
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if ((e.key === "?" || e.key === "F1") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setCommandPaletteOpen(false);
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
          return;
        }
        if (settingsTab) {
          setSettingsTab(null);
          return;
        }
        if (modal) {
          return;
        }
        if (onboardingOpen) {
          handleCloseOnboardingTour();
          return;
        }
        if (marquee) {
          setMarquee(null);
          return;
        }
        return;
      }
      if (anyBlockingDialogOpen) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ".") {
        e.preventDefault();
        setAgentDockOpen((v) => !v);
        return;
      }

      if (!uiState.safeMode && uiState.spec.shortcuts) {
        const combo = formatShortcutCombo(e);
        const plain = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        const binding = uiState.spec.shortcuts[combo] || uiState.spec.shortcuts[plain];
        if (binding) {
          e.preventDefault();
          if (binding.macroId) runOverlayMacro(binding.macroId);
          else if (binding.action) dispatchOverlayAction(binding.action);
          return;
        }
      }

      if (!song) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void persistCurrentSong();
        return;
      }
      if (e.key === " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const interactiveTarget =
          target instanceof Element &&
          Boolean(target.closest('button, a, [role="button"], [role="switch"], [role="tab"], [role="slider"]'));
        if (interactiveTarget) return;
        e.preventDefault();
        controlPlayback(playback.playing ? "pause" : "play");
        return;
      }
      if ((e.key === "-" || e.key === "_") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const delta = e.shiftKey ? 5 : 1;
        mutateSong((p) => ({ ...p, bpm: Math.max(20, Math.round(p.bpm) - delta) }));
        return;
      }
      if ((e.key === "=" || e.key === "+") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const delta = e.shiftKey ? 5 : 1;
        mutateSong((p) => ({ ...p, bpm: Math.min(360, Math.round(p.bpm) + delta) }));
        return;
      }
      if (e.key.toLowerCase() === "n" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) handleToggleNaturalSpacing();
        else setShowNotation((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === "t" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleCycleTuplet();
        return;
      }
      if (e.key.toLowerCase() === "d" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleCycleDynamics();
        return;
      }
      if (e.key.toLowerCase() === "p" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        auditionBarAt(selectedCell?.bar ?? cursorPos?.bar ?? playback.barIndex ?? 0);
        return;
      }

      if (e.key === "[" || e.key === "]") {
        e.preventDefault();
        setMarquee(null);
        const nextCur = moveCellCursor(
          selectedCell,
          e.key === "[" ? "BarPrev" : "BarNext",
          song.total,
          song.drums.length,
          song.cellsPerBar,
        );
        if (nextCur) setSelectedCell(nextCur);
        return;
      }

      if (
        e.key === "Tab" &&
        selectedCell !== null &&
        target instanceof Element &&
        target.closest("#bars .wb-bar-card .drum-grid")
      ) {
        e.preventDefault();
        setMarquee(null);
        const nextCur = moveCellCursor(
          selectedCell,
          e.shiftKey ? "ShiftTab" : "Tab",
          song.total,
          song.drums.length,
          song.cellsPerBar,
        );
        if (nextCur) setSelectedCell(nextCur);
        return;
      }

      if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        setMarquee(null);
        const dir = e.ctrlKey || e.metaKey
          ? e.key === "Home" ? "CtrlHome" : "CtrlEnd"
          : e.key === "Home" ? "Home" : "End";
        const nextCur = moveCellCursor(selectedCell, dir, song.total, song.drums.length, song.cellsPerBar);
        if (nextCur) setSelectedCell(nextCur);
        return;
      }

      if (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        if (e.shiftKey && selectedCell) {
          const { marquee: nextM, cursor: nextCur } = extendMarqueeFromKeyboard(
            marquee,
            selectedCell,
            e.key,
            song.drums.length,
            song.cellsPerBar,
          );
          setMarquee(nextM);
          setSelectedCell(nextCur);
        } else {
          setMarquee(null);
          const nextCur = moveCellCursor(selectedCell, e.key, song.total, song.drums.length, song.cellsPerBar);
          if (nextCur) setSelectedCell(nextCur);
        }
        return;
      }

      if (!selectedCell) return;
      const { bar, drum, cell } = selectedCell;

      const hasDomSelection = Boolean(window.getSelection?.()?.toString());
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && !hasDomSelection) {
        e.preventDefault();
        copyBarAt(bar);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v" && !hasDomSelection) {
        e.preventDefault();
        pasteBarAt(bar);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicateBarIndex(bar);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        insertBarAtOffset(bar, "after");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Backspace") {
        e.preventDefault();
        deleteBarIndex(bar);
        return;
      }

      if (marquee) {
        const low = e.key.toLowerCase();
        let batchFn: ((prev: CellState) => CellState) | null = null;
        if (low === "g") batchFn = toggleGhostPreserving32;
        else if (low === "a") batchFn = toggleAccentPreserving32;
        else if (low === "f") batchFn = () => CELL_GRACE;
        else if (low === "r") batchFn = () => CELL_ROLL;
        else if (e.key === "1") batchFn = () => CELL_NORMAL;
        else if (e.key === "2") batchFn = () => CELL_GHOST;
        else if (e.key === "3") batchFn = () => CELL_ACCENT;
        else if (e.key === "4") batchFn = () => CELL_DOUBLE_32;
        else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") batchFn = () => CELL_OFF;

        if (batchFn) {
          e.preventDefault();
          const fn = batchFn;
          mutateSong((p) => ({
            ...p,
            grid: applyBatchStateToMarquee(p.grid, marquee, p.cellsPerBar, fn),
          }));
          return;
        }
      }

      if (e.key === "Enter" || e.key.toLowerCase() === "x") {
        e.preventDefault();
        const cur = song.grid[drum]?.[bar * song.cellsPerBar + cell] ?? CELL_OFF;
        handleCellChange(bar, drum, cell, cur === CELL_OFF ? CELL_NORMAL : CELL_OFF);
      } else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
        e.preventDefault();
        handleCellChange(bar, drum, cell, CELL_OFF);
      } else if (e.key === "1") {
        e.preventDefault();
        handleCellChange(bar, drum, cell, CELL_NORMAL);
      } else if (e.key === "2" || e.key.toLowerCase() === "g") {
        e.preventDefault();
        const cur = (song.grid[drum]?.[bar * song.cellsPerBar + cell] ?? CELL_OFF) as CellState;
        handleCellChange(bar, drum, cell, e.key === "2" ? CELL_GHOST : toggleGhostPreserving32(cur));
      } else if (e.key === "3" || e.key.toLowerCase() === "a") {
        e.preventDefault();
        const cur = (song.grid[drum]?.[bar * song.cellsPerBar + cell] ?? CELL_OFF) as CellState;
        handleCellChange(bar, drum, cell, e.key === "3" ? CELL_ACCENT : toggleAccentPreserving32(cur));
      } else if (e.key === "4") {
        e.preventDefault();
        handleCellChange(bar, drum, cell, CELL_DOUBLE_32);
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        handleCellChange(bar, drum, cell, CELL_GRACE);
      } else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        handleCellChange(bar, drum, cell, CELL_ROLL);
      }
    };
  });
  useLayoutEffect(() => {
    const kbKeys = new Set([
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Tab",
      "Home",
      "End",
      "PageUp",
      "PageDown",
    ]);
    const listener = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (!inEditable && kbKeys.has(e.key)) {
        document.getElementById("drumaio-spa-ready")?.setAttribute("data-kb-nav", "true");
        setKbNavActive(true);
      }
      keyDownHandlerRef.current(e);
    };
    const clearKbNav = () => {
      document.getElementById("drumaio-spa-ready")?.removeAttribute("data-kb-nav");
      setKbNavActive(false);
    };
    window.addEventListener("keydown", listener);
    window.addEventListener("pointerdown", clearKbNav, true);
    return () => {
      window.removeEventListener("keydown", listener);
      window.removeEventListener("pointerdown", clearKbNav, true);
    };
  }, []);

  /** Close the open score and return to the home hub. Unsaved edits are written first; if that
   *  fails the score stays open so nothing is ever discarded by navigating home. */
  const handleGoHome = useCallback(async () => {
    if (!songRef.current) return;
    if (!isTutorialDemoSong(songRef.current) && docRevRef.current !== savedRevRef.current) {
      if (!(await persistCurrentSong()) || docRevRef.current !== savedRevRef.current) return;
    }
    audioRef.current?.stop();
    tutorialDemoActiveRef.current = false;
    replaceCurrentSong(null);
    setSelectedCell(null);
    setMarquee(null);
    setCursorPos(null);
    setStatusText("");
  }, [persistCurrentSong, replaceCurrentSong, setStatusText]);
  const handleGoHomeClick = useCallback(() => void handleGoHome(), [handleGoHome]);
  goHomeRef.current = handleGoHomeClick;

  const handleBroadcastLan = useCallback(async () => {
    const cur = songRef.current;
    if (!cur) return;
    if (isTutorialDemoSong(cur)) {
      setStatusText(tPair(lang, "示例律动仅用于引导预览，创建或导入曲目后可分享", "Tutorial preview is in-memory; create or import a score to share"));
      return;
    }
    const saved = await persistCurrentSong();
    if (!saved || songRef.current?.name !== cur.name) return;
    setLanShare({ kind: "send", songName: cur.name });
  }, [persistCurrentSong]);

  const handleRespondLanOffer = useCallback(
    async (offerId: string, accept: boolean) => {
      setLanResponding(true);
      try {
        await studioApi.lanReceiveRespond(offerId, accept);
      } catch (e) {
        reportError(e);
      } finally {
        setLanResponding(false);
      }
    },
    [reportError],
  );

  const handleConvertExport = useCallback(
    async (format: string, opts?: { expandShuffle?: boolean }) => {
      const cur = songRef.current;
      if (!cur) return;
      if (isTutorialDemoSong(cur)) {
        setStatusText(tPair(lang, "示例律动仅用于引导预览，创建或导入曲目后可导出", "Tutorial preview is in-memory; create or import a score to export"));
        return;
      }
      const saved = await persistCurrentSong();
      if (!saved) return;
      setBusyCount((c) => c + 1);
      try {
        const bgm: "no_drums" | "original" =
          cur.removeDrumsFromBgm && hasNoDrumsStemRef.current ? "no_drums" : "original";
        const { blob, filename } = await studioApi.convertDownload(cur.name, format, { ...opts, bgm });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
        setStatusText(`${tPair(lang, "已导出", "Exported")} ${filename}`);
      } catch (e) {
        reportError(e);
      } finally {
        setBusyCount((c) => Math.max(0, c - 1));
      }
    },
    [lang, persistCurrentSong, reportError],
  );

  const handleAttachAudioToCurrentSong = useCallback(
    (file: File) => {
      const cur = songRef.current;
      if (!cur) return;
      const targetName = cur.name;
      const replacing = cur.hasAudio;
      const runUpload = () => {
        setBusyCount((c) => c + 1);
        void studioApi
          .uploadAudio(targetName, file, replacing)
          .then(() => {
            audioRef.current?.stop();
            audioRef.current?.invalidateBgm();
            const current = songRef.current;
            if (current?.name === targetName) setCurrentSong({ ...current, hasAudio: true });
            void refreshLibrary();
            setStatusText(tPair(lang, "伴奏音频已更新（鼓谱编辑保留）", "Audio updated (edits preserved)"));
          })
          .catch((e) => reportError(e))
          .finally(() => setBusyCount((c) => Math.max(0, c - 1)));
      };
      if (!replacing) {
        runUpload();
        return;
      }
      void requestConfirm({
        title: tPair(lang, "替换伴奏音频", "Replace backing audio"),
        message: tPair(
          lang,
          `替换「${targetName}」的伴奏音频？当前鼓谱编辑与偏移会保留。`,
          `Replace backing audio for "${targetName}"? Score edits and offset will be preserved.`,
        ),
        confirmLabel: tPair(lang, "替换", "Replace"),
        cancelLabel: tr(lang, "cancel"),
      }).then((ok) => {
        if (ok && songRef.current?.name === targetName) runUpload();
      });
    },
    [lang, refreshLibrary, reportError, requestConfirm, setCurrentSong, setStatusText],
  );

  const handleReplaceScoreOnCurrentSong = useCallback(
    (file: File) => {
      const cur = songRef.current;
      if (!cur) return;
      const targetName = cur.name;
      setBusyCount((c) => c + 1);
      void studioApi
        .previewReplaceScore(targetName, file)
        .then(async (preview) => {
          const warnStr = preview.warnings?.length ? `\n${preview.warnings.join("\n")}` : "";
          const ok = await requestConfirm({
            title: tPair(lang, "替换鼓谱", "Replace score"),
            message: tPair(
              lang,
              `将「${targetName}」替换为 ${file.name}（${preview.bars} 小节，${preview.bpm} BPM，${preview.ts}/4）？旧谱会自动备份。${warnStr}`,
              `Replace "${targetName}" with ${file.name} (${preview.bars} bars, ${preview.bpm} BPM, ${preview.ts}/4)? Previous score will be backed up.${warnStr}`,
            ),
            confirmLabel: tPair(lang, "替换", "Replace"),
            cancelLabel: tr(lang, "cancel"),
          });
          if (!ok || songRef.current?.name !== targetName) return;
          const replaced = await studioApi.confirmReplaceScore(targetName, preview.token);
          await refreshLibrary();
          if (songRef.current?.name === targetName) {
            await loadSongByName(replaced.name || targetName, true);
          }
        })
        .catch((e) => reportError(e))
        .finally(() => setBusyCount((c) => Math.max(0, c - 1)));
    },
    [lang, loadSongByName, refreshLibrary, reportError, requestConfirm],
  );

  const executeUploadFile = useCallback(
    async (
      file: File,
      step: number,
      route: "auto" | "omr" | "adt",
      opts?: { customName?: string; replace?: boolean },
    ) => {
      if (importLockedRef.current) return;
      setImportError(null);
      autoOpenedImportRef.current = null;
      const isScore = isScoreFile(file.name);
      const displayName = opts?.customName?.trim() || file.name;
      const localStage =
        route === "omr"
          ? tPair(lang, "正在提交本地规则 OMR…", "Submitting to Local Rule-Based OMR…")
          : route === "adt"
            ? tPair(lang, "正在提交本地音频 ADT…", "Submitting to Local Audio ADT…")
            : tPair(lang, "正在上传音视频…", "Uploading media…");
      setSubmittingImport({
        name: displayName,
        stage: isScore
          ? tPair(lang, "正在导入鼓谱…", "Importing score…")
          : localStage,
      });
      setBusyCount((c) => c + 1);
      setStatusText(`${tPair(lang, "正在上传", "Uploading")} ${displayName}…`);
      const ctrl = new AbortController();
      uploadAbortRef.current = ctrl;
      try {
        if (isScore) {
          const res = await studioApi.importScore(file, opts?.customName?.trim() || "");
          setTrackedImportName(null);
          await refreshLibrary();
          if (res.name) await loadSongByName(res.name);
        } else {
          const res = await studioApi.uploadMedia(file, step, route, {
            signal: ctrl.signal,
            ...(opts?.customName?.trim() ? { name: opts.customName.trim() } : {}),
            ...(opts?.replace ? { replace: true } : {}),
          });
          setTrackedImportName(res.name);
          await refreshLibrary();
          setStatusText(
            `${res.name}: ${
              route === "auto"
                ? tPair(lang, "本地自动分类队列中", "Local auto-classify queued")
                : route === "omr"
                  ? tPair(lang, "本地规则 OMR 队列中", "Local OMR queued")
                  : tPair(lang, "本地音频 ADT 队列中", "Local ADT queued")
            }`,
          );
        }
      } catch (e) {
        if (ctrl.signal.aborted || (e instanceof Error && e.name === "AbortError")) {
          setStatusText(tPair(lang, "已取消上传", "Upload cancelled"));
          return;
        }
        const msg = e instanceof Error ? e.message : String(e);
        setImportError(msg);
        reportError(e);
      } finally {
        if (uploadAbortRef.current === ctrl) {
          uploadAbortRef.current = null;
        }
        setSubmittingImport(null);
        setBusyCount((c) => Math.max(0, c - 1));
      }
    },
    [lang, loadSongByName, refreshLibrary, reportError, setStatusText],
  );

  const handleUploadFile = useCallback(
    async (
      file: File,
      step: number,
      route: TranscriptionRoute,
      opts?: { fromDrop?: boolean },
    ) => {
      if (importLockedRef.current) return;
      setImportError(null);
      const existingNames = new Set(songsRef.current.map((s) => s.name));
      const stem = fileStem(file.name);
      const effectiveRoute: TranscriptionRoute = route || defaultRoute;

      if (isImageFile(file.name) || effectiveRoute === "ai") {
        setAiImportInitialFile(file);
        setAiImportSeed({ scoreName: stem, forceVision: false });
        setModal("aiImport");
        return;
      }

      if (opts?.fromDrop && songRef.current && !isTutorialDemoSong(songRef.current)) {
        if (isAudioFile(file.name)) {
          setIntakeState({ kind: "audio-on-song", file, step, nameDraft: stem, overwrite: false });
          return;
        }
        if (isScoreFile(file.name)) {
          setIntakeState({ kind: "score-on-song", file, step, nameDraft: stem, overwrite: false });
          return;
        }
      }

      const localRoute: "auto" | "omr" | "adt" = effectiveRoute;

      if (isScoreFile(file.name)) {
        if (existingNames.has(stem)) {
          setIntakeState({
            kind: "score-conflict",
            file,
            step,
            nameDraft: suggestUniqueSongName(stem, existingNames),
            overwrite: false,
          });
          return;
        }
        await executeUploadFile(file, step, localRoute);
        return;
      }

      if (isAudioFile(file.name)) {
        if (existingNames.has(stem)) {
          setIntakeState({
            kind: "audio-conflict",
            file,
            step,
            nameDraft: suggestUniqueSongName(stem, existingNames),
            overwrite: false,
          });
          return;
        }
        await executeUploadFile(file, step, localRoute === "omr" ? "adt" : localRoute);
        return;
      }

      const mediaKind = getMediaChoiceKind(file.name);
      if (mediaKind) {
        const resolvedRoute: "auto" | "omr" | "adt" =
          mediaKind === "pdf" && localRoute === "adt" ? "omr" : localRoute;
        await executeUploadFile(file, step, resolvedRoute);
        return;
      }

      const msg = tPair(
        lang,
        `不支持的文件格式：${file.name}。请导入 DMO、MIDI、MusicXML、GP、PDF、图片或音视频文件。`,
        `Unsupported file format: ${file.name}. Use DMO, MIDI, MusicXML, GP, PDF, image, or media files.`,
      );
      setImportError(msg);
      reportError(msg);
    },
    [aiConfigured, defaultRoute, executeUploadFile, lang, reportError],
  );

  const handleCancelImportJob = useCallback(
    async (name?: string) => {
      setCancellingJob(true);
      try {
        uploadAbortRef.current?.abort();
        const target = name || runningSongJob?.name || trackedImportName;
        if (target) {
          await studioApi.cancelJob(target);
        }
        setTrackedImportName(null);
        setSubmittingImport(null);
        await refreshLibrary();
        setStatusText(tPair(lang, "已取消扒谱", "Transcription cancelled"));
      } catch (e) {
        reportError(e);
      } finally {
        setCancellingJob(false);
      }
    },
    [lang, refreshLibrary, reportError, runningSongJob?.name, setStatusText, trackedImportName],
  );

  const handleFetchUrl = useCallback(
    async (
      url: string,
      name: string,
      route: "auto" | "omr" | "adt",
      step: number,
    ): Promise<boolean> => {
      if (importLockedRef.current) return false;
      setImportError(null);
      autoOpenedImportRef.current = null;
      const label = name.trim() || url;
      setSubmittingImport({
        name: label,
        stage: tPair(lang, "正在提交下载任务…", "Submitting download…"),
      });
      setBusyCount((c) => c + 1);
      setStatusText(tPair(lang, "正在获取链接…", "Fetching URL…"));
      try {
        const res = await studioApi.fetchVideoUrl(url, name, route, step);
        const queuedAs = res.name || name.trim() || url;
        setTrackedImportName(queuedAs);
        await refreshLibrary();
        setStatusText(
          `${queuedAs}: ${
            route === "auto"
              ? tPair(lang, "已提交识别队列", "Queued for recognition")
              : `${route.toUpperCase()} ${tPair(lang, "队列中", "queued")}`
          }`,
        );
        return true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setImportError(msg);
        reportError(e);
        return false;
      } finally {
        setSubmittingImport(null);
        setBusyCount((c) => Math.max(0, c - 1));
      }
    },
    [lang, refreshLibrary, reportError, setStatusText],
  );

  const handleProcessSong = useCallback(
    async (name: string, step: number, route: "auto" | "omr" | "adt") => {
      try {
        await studioApi.processVideo(name, step, route);
        await refreshLibrary();
      } catch (e) {
        reportError(e);
      }
    },
    [refreshLibrary, reportError],
  );

  const selectionLabel = useMemo(() => {
    const formatCell = (barIdx: number, cellIdx: number): string => {
      if (!song) return String(cellIdx + 1);
      const meter = song.bars[barIdx]?.meter ?? song.meter;
      const cellsPerBeat = 16 / meter[1];
      const beat = Math.floor(cellIdx / cellsPerBeat) + 1;
      const sub = cellIdx % cellsPerBeat;
      if (sub === 0) return String(beat);
      if (cellsPerBeat === 4) return `${beat}${["", "e", "&", "a"][sub] ?? `+${sub}`}`;
      if (cellsPerBeat === 2 && sub === 1) return `${beat}&`;
      return `${beat}+${sub}`;
    };
    if (marquee && song) {
      return `${tr(lang, "barPrefix")} #${marquee.barIndex + 1} · [${marquee.startCell + 1}..${marquee.endCell + 1}]`;
    }
    if (kbNavActive && selectedCell && song) {
      const d = song.drums[selectedCell.drum] || "";
      const posLabel = formatCell(selectedCell.bar, selectedCell.cell);
      return d
        ? `${tr(lang, "barPrefix")} #${selectedCell.bar + 1} · ${posLabel} · ${d}`
        : `${tr(lang, "barPrefix")} #${selectedCell.bar + 1} · ${posLabel}`;
    }
    if (cursorPos && song) {
      return `${tr(lang, "barPrefix")} #${cursorPos.bar + 1} · ${formatCell(cursorPos.bar, cursorPos.cell)}`;
    }
    if (selectedCell && song) {
      return `${tr(lang, "barPrefix")} #${selectedCell.bar + 1}`;
    }
    return "";
  }, [cursorPos, kbNavActive, lang, marquee, selectedCell, song]);

  const handleFocusJump = useCallback(() => {
    const targetBar =
      marquee?.barIndex ??
      (kbNavActive ? selectedCell?.bar : cursorPos?.bar ?? selectedCell?.bar);
    if (typeof targetBar !== "number") return;
    document
      .querySelector(`.wb-bar-card[data-bar="${targetBar + 1}"]`)
      ?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [cursorPos?.bar, kbNavActive, marquee?.barIndex, selectedCell?.bar]);

  const activeApproval = approvalQueue[0] || null;
  const handleApprovalRespond = useCallback(
    (decision: AgentApprovalDecision) => {
      if (!activeApproval) return;
      getDesktopBridge()?.sendAgentApprovalResponse?.({
        requestId: activeApproval.requestId,
        decision,
      });
      setApprovalQueue((prev) => prev.slice(1));
    },
    [activeApproval],
  );

  const applyTechnique = useCallback((bar: number, rows: [number, number], columns: [number, number], technique: DrumTechnique | null) => {
    const current = songRef.current;
    if (!current) return;
    mutateSong((p) => editCellTechnique(p, bar, rows, columns, technique));
    const drum = current.drums.slice(rows[0], rows[1] + 1).find((d) => !technique || drumTechniques(d).includes(technique));
    if (drum) audioRef.current?.previewDrum(drum, 1, "normal", technique ?? undefined);
  }, [mutateSong]);

  const techniqueActions = useCallback((current: SongPayload, bar: number, rows: [number, number], columns: [number, number]) => {
    const drums = current.drums.slice(rows[0], rows[1] + 1);
    const options = [...new Set(drums.flatMap(drumTechniques))];
    if (!options.length) return [];
    const active = rows[0] === rows[1] && columns[0] === columns[1]
      ? current.bars[bar]?.cellTechniques?.[techniqueKey(drums[0], columns[0])] : undefined;
    const items: ContextMenuItem[] = ([null, ...options] as const).map((technique) => ({
      id: `technique-${technique ?? "none"}`,
      label: technique ? tPair(lang, TECHNIQUE_MARKS[technique][0], TECHNIQUE_MARKS[technique][1])
        : tPair(lang, "普通技法", "Clear drum technique"),
      checked: technique === (active ?? null),
      onSelect: () => applyTechnique(bar, rows, columns, technique),
    }));
    items.push({ id: "technique-div", label: "", divider: true });
    return items;
  }, [applyTechnique, lang]);

  const stickingActions = useCallback(
    (current: SongPayload, bar: number, drumIdx: number, cell: number, state: CellState): ContextMenuItem[] => {
      const drum = current.drums[drumIdx];
      const parts = attacks(state);
      const tech = current.bars[bar]?.cellTechniques?.[techniqueKey(drum, cell)];
      if (!drum || !parts.length || !canHaveSticking(drum, tech)) return [];
      const barSticking = current.bars[bar]?.sticking;
      const items: ContextMenuItem[] = [];
      const handLabel = (hand: Hand) =>
        hand === "R"
          ? tPair(lang, "右手 R", "Right R")
          : hand === "L"
            ? tPair(lang, "左手 L", "Left L")
            : hand === "r"
              ? tPair(lang, "轻右手 r", "Soft right r")
              : tPair(lang, "轻左手 l", "Soft left l");
      if (parts.length === 1) {
        const part = parts[0] as 0 | 1;
        const active = stickingHandAt(barSticking, drum, cell, part);
        for (const hand of VALID_HANDS) {
          items.push({
            id: `sticking-${part}-${hand}`,
            label: `${tPair(lang, "手序", "Sticking")}: ${handLabel(hand)}`,
            checked: active === hand,
            onSelect: () => mutateSong((p) => editCellSticking(p, bar, drumIdx, cell, part, hand)),
          });
        }
        if (active) {
          items.push({
            id: "sticking-clear",
            label: tPair(lang, "清除手序", "Clear sticking"),
            onSelect: () => mutateSong((p) => clearCellSticking(p, bar, drumIdx, cell)),
          });
        }
      } else {
        for (const part of parts as Array<0 | 1>) {
          const active = stickingHandAt(barSticking, drum, cell, part);
          const prefix = part === 0 ? tPair(lang, "第1击", "Hit 1") : tPair(lang, "第2击", "Hit 2");
          for (const hand of VALID_HANDS) {
            items.push({
              id: `sticking-${part}-${hand}`,
              label: `${tPair(lang, "手序", "Sticking")} ${prefix}: ${hand}`,
              checked: active === hand,
              onSelect: () => mutateSong((p) => editCellSticking(p, bar, drumIdx, cell, part, hand)),
            });
          }
        }
        if (barSticking?.[`${drum}:${cell}`]) {
          items.push({
            id: "sticking-clear",
            label: tPair(lang, "清除手序", "Clear sticking"),
            onSelect: () => mutateSong((p) => clearCellSticking(p, bar, drumIdx, cell)),
          });
        }
      }
      if (items.length) items.push({ id: "sticking-div", label: "", divider: true });
      return items;
    },
    [lang, mutateSong],
  );

  const openCellContextMenu = useCallback(
    (bi: number, di: number, ci: number, e: React.MouseEvent) => {
      const cur = songRef.current;
      if (!cur) return;
      setSelectedCell({ bar: bi, drum: di, cell: ci });

      const activeMarquee = marqueeRef.current;
      const inMarquee =
        activeMarquee &&
        activeMarquee.barIndex === bi &&
        di >= activeMarquee.startDrum &&
        di <= activeMarquee.endDrum &&
        ci >= activeMarquee.startCell &&
        ci <= activeMarquee.endCell;

      if (inMarquee && activeMarquee) {
        const runBatch = (fn: (prev: CellState) => CellState) =>
          mutateSong((p) => ({
            ...p,
            grid: applyBatchStateToMarquee(p.grid, activeMarquee, p.cellsPerBar, fn),
          }));
        const marqueeRows = cur.drums.slice(activeMarquee.startDrum, activeMarquee.endDrum + 1);
        const hasOverlappingTuplet = (cur.bars[bi]?.tuplets || []).some((t) => {
          const r = tupletRangeOf(t, cur.cellsPerBar);
          if (!r) return false;
          const overlapsTime = r.start <= activeMarquee.endCell && activeMarquee.startCell < r.start + r.len;
          const overlapsRow = !t.rows?.length || t.rows.some((d) => marqueeRows.includes(d));
          return overlapsTime && overlapsRow;
        });

        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            ...techniqueActions(cur, bi, [activeMarquee.startDrum, activeMarquee.endDrum], [activeMarquee.startCell, activeMarquee.endCell]),
            { id: "m-norm", label: tPair(lang, "框选设为普通音", "Selection -> Normal"), shortcut: "1", onSelect: () => runBatch(() => CELL_NORMAL) },
            { id: "m-ghost", label: tPair(lang, "框选设/切鬼音", "Selection -> Ghost"), shortcut: "G", onSelect: () => runBatch(toggleGhostPreserving32) },
            { id: "m-accent", label: tPair(lang, "框选设/切重音", "Selection -> Accent"), shortcut: "A", onSelect: () => runBatch(toggleAccentPreserving32) },
            { id: "m-32", label: tPair(lang, "框选设为双 32 分", "Selection -> Double 32nd"), shortcut: "4", onSelect: () => runBatch(() => CELL_DOUBLE_32) },
            { id: "m-div1", label: "", divider: true },
            { id: "m-tup", label: tr(lang, "tupletAction"), shortcut: "T", onSelect: handleCycleTuplet },
            ...(hasOverlappingTuplet
              ? [{ id: "m-tup-remove", label: tPair(lang, "取消连音", "Remove Tuplet"), danger: true, onSelect: () => applyTupletSelection(0) }]
              : []),
            { id: "m-dyn", label: tr(lang, "dynamicsAction"), shortcut: "D", onSelect: handleCycleDynamics },
            { id: "m-div2", label: "", divider: true },
            { id: "m-clear", label: tPair(lang, "清空框选区域", "Clear Marquee"), shortcut: "Del", danger: true, onSelect: () => runBatch(() => CELL_OFF) },
          ],
        });
        return;
      }

      const curState = (cur.grid[di]?.[bi * cur.cellsPerBar + ci] ?? CELL_OFF) as CellState;
      const items: ContextMenuItem[] = [
        ...techniqueActions(cur, bi, [di, di], [ci, ci]),
        ...stickingActions(cur, bi, di, ci, curState),
        { id: "c-norm", label: tPair(lang, "普通击打", "Normal Hit"), shortcut: "Enter", checked: curState === CELL_NORMAL, onSelect: () => handleCellChange(bi, di, ci, CELL_NORMAL) },
        { id: "c-ghost", label: tPair(lang, "鬼音 (Ghost)", "Ghost Note"), shortcut: "G", checked: curState === CELL_GHOST, onSelect: () => handleCellChange(bi, di, ci, CELL_GHOST) },
        { id: "c-grace", label: tPair(lang, "倚音 / 装饰音 (Flam)", "Grace / Flam"), shortcut: "F", checked: curState === CELL_GRACE, onSelect: () => handleCellChange(bi, di, ci, CELL_GRACE) },
        { id: "c-accent", label: tPair(lang, "重音 (Accent)", "Accent Note"), shortcut: "A", checked: curState === CELL_ACCENT, onSelect: () => handleCellChange(bi, di, ci, CELL_ACCENT) },
        { id: "c-roll", label: tPair(lang, "滚奏 (Roll)", "Roll"), shortcut: "R", checked: curState === CELL_ROLL, onSelect: () => handleCellChange(bi, di, ci, CELL_ROLL) },
        { id: "c-div1", label: "", divider: true },
        { id: "c-d32", label: tPair(lang, "双 32 分音符", "Double 32nd"), shortcut: "4", checked: curState === CELL_DOUBLE_32, onSelect: () => handleCellChange(bi, di, ci, CELL_DOUBLE_32) },
        { id: "c-f32", label: tPair(lang, "前半 32 分", "First 32nd"), checked: curState === CELL_FIRST_32, onSelect: () => handleCellChange(bi, di, ci, CELL_FIRST_32) },
        { id: "c-s32", label: tPair(lang, "后半 32 分", "Second 32nd"), checked: curState === CELL_SECOND_32, onSelect: () => handleCellChange(bi, di, ci, CELL_SECOND_32) },
        { id: "c-div2", label: "", divider: true },
        { id: "c-tup", label: tr(lang, "tupletAction"), shortcut: "T", onSelect: handleCycleTuplet },
        { id: "c-dyn", label: tr(lang, "dynamicsAction"), shortcut: "D", onSelect: handleCycleDynamics },
        { id: "c-clear", label: tPair(lang, "清除此格", "Clear Cell"), shortcut: "Del", disabled: curState === CELL_OFF, danger: true, onSelect: () => handleCellChange(bi, di, ci, CELL_OFF) },
      ];
      setContextMenu({ x: e.clientX, y: e.clientY, items });
    },
    [applyTupletSelection, handleCellChange, handleCycleDynamics, handleCycleTuplet, lang, mutateSong, stickingActions, techniqueActions],
  );

  const openTupletSlotContextMenu = useCallback(
    (bi: number, ti: number, slot: number, di: number, drum: string, ci: number, e: React.MouseEvent) => {
      const cur = songRef.current;
      if (!cur) return;
      const tuplet = cur.bars[bi]?.tuplets?.[ti];
      if (!tuplet) return;
      const range = tupletRangeOf(tuplet, cur.cellsPerBar);
      if (!range) return;

      setSelectedCell({ bar: bi, drum: di, cell: ci });

      const hit = tuplet.hits?.find((h) => h.slot === slot);
      const kind = (hit?.drums?.[drum] ?? 0) as TupletHitKind | 0;
      const isGrace = kind === 1 && Boolean(hit?.graceDrums?.includes(drum));
      const curHand = kind !== 0 ? hit?.sticking?.[drum] : undefined;

      const scopedRowIndices = tuplet.rows?.length
        ? tuplet.rows.map((d) => cur.drums.indexOf(d)).filter((idx) => idx >= 0)
        : cur.drums.map((_, idx) => idx);
      const startDrum = scopedRowIndices.length ? Math.min(...scopedRowIndices) : di;
      const endDrum = scopedRowIndices.length ? Math.max(...scopedRowIndices) : di;

      const items: ContextMenuItem[] = [
        {
          id: "tp-norm",
          label: tPair(lang, "普通击打", "Normal Hit"),
          checked: kind === 1 && !isGrace,
          onSelect: () => handleTupletSlotChange(bi, ti, slot, drum, 1, { grace: false }),
        },
        {
          id: "tp-ghost",
          label: tPair(lang, "鬼音 (Ghost)", "Ghost Note"),
          checked: kind === 2,
          onSelect: () => handleTupletSlotChange(bi, ti, slot, drum, 2, { grace: false }),
        },
        {
          id: "tp-grace",
          label: tPair(lang, "倚音 / 装饰音 (Flam)", "Grace / Flam"),
          checked: isGrace,
          onSelect: () => handleTupletSlotChange(bi, ti, slot, drum, 1, { grace: true }),
        },
        {
          id: "tp-accent",
          label: tPair(lang, "重音 (Accent)", "Accent Note"),
          checked: kind === 3,
          onSelect: () => handleTupletSlotChange(bi, ti, slot, drum, 3, { grace: false }),
        },
        {
          id: "tp-clear",
          label: tPair(lang, "清除此格", "Clear Slot"),
          disabled: kind === 0,
          onSelect: () => handleTupletSlotChange(bi, ti, slot, drum, 0),
        },
      ];

      if (kind !== 0 && canHaveSticking(drum)) {
        items.push({ id: "tp-div-sticking", label: "", divider: true });
        for (const hand of VALID_HANDS) {
          items.push({
            id: `tp-sticking-${hand}`,
            label: `${tPair(lang, "手序", "Sticking")}: ${hand}`,
            checked: curHand === hand,
            onSelect: () => handleTupletSlotSticking(bi, ti, slot, drum, hand),
          });
        }
        if (curHand) {
          items.push({
            id: "tp-sticking-clear",
            label: tPair(lang, "清除手序", "Clear sticking"),
            onSelect: () => handleTupletSlotSticking(bi, ti, slot, drum, null),
          });
        }
      }

      items.push({ id: "tp-div-subdivide", label: "", divider: true });
      if (tuplet.count <= 6) {
        const ratio = `${tuplet.count}→${tuplet.count * 2}`;
        items.push({
          id: "tp-sub-double",
          label: tPair(lang, `拆分为双击 (${ratio})`, `Split Double (${ratio})`),
          onSelect: () => handleTupletSubdivide(bi, ti, slot, drum, "double"),
        });
        items.push({
          id: "tp-sub-second",
          label: tPair(lang, `移至后半 (${ratio})`, `Move to Second Half (${ratio})`),
          onSelect: () => handleTupletSubdivide(bi, ti, slot, drum, "second"),
        });
        items.push({
          id: "tp-sub-expand",
          label: tPair(lang, `翻倍细分 (${ratio})`, `Double Tuplet Grid (${ratio})`),
          onSelect: () => handleTupletSubdivide(bi, ti, slot, drum, "expand"),
        });
      } else {
        items.push({
          id: "tp-sub-max",
          label: tPair(lang, "已达上限，无法再翻倍细分（上限 12 连音）", "Cannot double further (max 12-tuplet)"),
          disabled: true,
        });
      }

      items.push({ id: "tp-div-group", label: "", divider: true });
      items.push({
        id: "tp-select-range",
        label: tPair(lang, "选中此连音区域", "Select Tuplet Range"),
        onSelect: () =>
          setMarquee({
            barIndex: bi,
            startCell: range.start,
            endCell: range.start + range.len - 1,
            startDrum,
            endDrum,
          }),
      });
      for (const n of [3, 5, 6, 7]) {
        items.push({
          id: `tp-count-${n}`,
          label: tPair(lang, `${n} 连音`, `${n}-Tuplet`),
          checked: tuplet.count === n,
          onSelect: () => editTupletByIndex(bi, ti, tuplet.count === n ? 0 : n),
        });
      }
      const canCollapseToShuffle = Boolean(
        tryCollapseTupletToShuffle(tuplet, cur.grid, cur.drums, bi, cur.cellsPerBar, cur.bars[bi]?.sticking),
      );
      if (canCollapseToShuffle) {
        items.push({
          id: "tp-collapse-shuffle",
          label: tPair(lang, "折叠为 Shuffle 格", "Collapse to Shuffle Grid"),
          onSelect: () => handleCollapseSingleTupletToShuffle(bi, ti),
        });
      }
      items.push({
        id: "tp-remove",
        label: tPair(lang, "取消连音", "Remove Tuplet"),
        shortcut: "T",
        danger: true,
        onSelect: () => editTupletByIndex(bi, ti, 0),
      });

      setContextMenu({ x: e.clientX, y: e.clientY, items });
    },
    [editTupletByIndex, handleCollapseSingleTupletToShuffle, handleTupletSlotChange, handleTupletSlotSticking, handleTupletSubdivide, lang],
  );

  const openDrumLabelContextMenu = useCallback(
    (bi: number, di: number, drumName: string, e: React.MouseEvent) => {
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { id: "d-prev", label: `▶ ${tPair(lang, `试听 ${drumName}`, `Preview ${drumName}`)}`, onSelect: () => audioRef.current?.previewDrum(drumName) },
          { id: "d-div1", label: "", divider: true },
          { id: "d-4th", label: tPair(lang, "本小节填满 4 分音符", "Fill Quarter notes (1,2,3,4)"), onSelect: () => mutateSong((p) => fillDrumRowInBar(p, bi, di, 4)) },
          { id: "d-8th", label: tPair(lang, "本小节填满每 8 分音符", "Fill 8th notes"), onSelect: () => mutateSong((p) => fillDrumRowInBar(p, bi, di, 2)) },
          { id: "d-16th", label: tPair(lang, "本小节填满 16 分音符", "Fill 16th notes"), onSelect: () => mutateSong((p) => fillDrumRowInBar(p, bi, di, 1)) },
          { id: "d-div2", label: "", divider: true },
          { id: "d-norm", label: tPair(lang, "本行转为普通击打", "Row hits -> Normal"), onSelect: () => mutateSong((p) => transformDrumRowInBar(p, bi, di, "normal")) },
          { id: "d-ghost", label: tPair(lang, "本行转为鬼音", "Row hits -> Ghost"), onSelect: () => mutateSong((p) => transformDrumRowInBar(p, bi, di, "ghost")) },
          { id: "d-accent", label: tPair(lang, "本行转为重音", "Row hits -> Accent"), onSelect: () => mutateSong((p) => transformDrumRowInBar(p, bi, di, "accent")) },
          { id: "d-clear", label: tPair(lang, "清空本小节该鼓件", "Clear row in bar"), danger: true, onSelect: () => mutateSong((p) => fillDrumRowInBar(p, bi, di, 0)) },
        ],
      });
    },
    [lang, mutateSong],
  );

  const openBarContextMenu = useCallback(
    (bi: number, e: React.MouseEvent) => {
      const cur = songRef.current;
      if (!cur) return;
      const clip = copiedBarRef.current;
      const canPaste = Boolean(clip);
      const hasBreak = (cur.systemBreaks || []).includes(bi + 1);
      const anchorRect =
        e.type === "click"
          ? (e.currentTarget as HTMLElement).getBoundingClientRect()
          : null;
      setContextMenu({
        x: anchorRect ? anchorRect.left : e.clientX,
        y: anchorRect ? anchorRect.bottom + 4 : e.clientY,
        items: [
          { id: "b-aud", label: tr(lang, "auditionBar"), shortcut: "P", onSelect: () => auditionBarAt(bi) },
          { id: "b-copy", label: tr(lang, "copyBar"), shortcut: "Ctrl+C", onSelect: () => copyBarAt(bi) },
          { id: "b-paste", label: tr(lang, "pasteBar"), shortcut: "Ctrl+V", disabled: !canPaste, onSelect: () => pasteBarAt(bi) },
          { id: "b-dup", label: tPair(lang, "复制并插入本小节", "Duplicate Bar After"), shortcut: "Ctrl+D", onSelect: () => duplicateBarIndex(bi) },
          { id: "b-div1", label: "", divider: true },
          { id: "b-ins-pre", label: tPair(lang, "在前方插入空小节", "Insert Bar Before"), onSelect: () => insertBarAtOffset(bi, "before") },
          { id: "b-ins-post", label: tPair(lang, "在后方插入空小节", "Insert Bar After"), shortcut: "Ctrl+Enter", onSelect: () => insertBarAtOffset(bi, "after") },
          { id: "b-mark", label: tPair(lang, "段落标记", "Rehearsal mark"), checked: Boolean(cur.sectionMarks?.[String(bi + 1)]), onSelect: () => toggleSectionMarkAt(bi) },
          { id: "b-brk", label: tPair(lang, "演奏谱换行标记", "System Break"), checked: hasBreak, onSelect: () => toggleSystemBreakAt(bi) },
          { id: "b-div2", label: "", divider: true },
          { id: "b-clr", label: tPair(lang, "清空本小节音符", "Clear Bar Notes"), onSelect: () => mutateSong((p) => clearBarAt(p, bi)) },
          { id: "b-del", label: tr(lang, "deleteBar"), shortcut: "Ctrl+Back", disabled: cur.total <= 1, danger: true, onSelect: () => deleteBarIndex(bi) },
        ],
      });
    },
    [auditionBarAt, copyBarAt, deleteBarIndex, duplicateBarIndex, insertBarAtOffset, lang, mutateSong, pasteBarAt, toggleSectionMarkAt, toggleSystemBreakAt],
  );

  const openSongContextMenu = useCallback(
    (item: LibrarySongItem, e: React.MouseEvent) => {
      const running = Boolean(item.job && item.job.pct < 100 && !item.job.error);
      const rerunWithAgent = {
        id: "s-rerun-ai",
        label: tPair(lang, "重新识别（AI 扒谱）", "Re-run Recognition (AI)"),
        disabled: running,
        onSelect: () => {
          setAgentDraft({ id: `retranscribe-${Date.now()}`, text: retranscribePrompt(item, isChinese(lang)) });
          setRightDockMode("agent");
          setAgentDockOpen(true);
        },
      };
      const rerunItems = item.hasVideo
        ? [
            {
              id: "s-rerun-omr",
              label: tPair(lang, "重新识别（OMR 识谱）", "Re-run Recognition (OMR)"),
              disabled: running,
              onSelect: () => {
                setTrackedImportName(item.name);
                void studioApi.processVideo(item.name, 8, "omr").then(() => refreshLibrary()).catch((err) => {
                  setTrackedImportName((cur) => (cur === item.name ? null : cur));
                  reportError(err);
                });
              },
            },
            {
              id: "s-rerun-adt",
              label: tPair(lang, "重新识别（ADT 音频扒谱）", "Re-run Recognition (ADT)"),
              disabled: running,
              onSelect: () => {
                setTrackedImportName(item.name);
                void studioApi.processVideo(item.name, 8, "adt").then(() => refreshLibrary()).catch((err) => {
                  setTrackedImportName((cur) => (cur === item.name ? null : cur));
                  reportError(err);
                });
              },
            },
            rerunWithAgent,
          ]
        : item.scoreFormat === "pdf" || item.hasPdf
          ? [
              {
                id: "s-rerun-omr",
                label: tPair(lang, "重新识别（OMR 识谱）", "Re-run Recognition (OMR)"),
                disabled: running,
                onSelect: () => {
                  setTrackedImportName(item.name);
                  void studioApi.processVideo(item.name, 8, "omr").then(() => refreshLibrary()).catch((err) => {
                    setTrackedImportName((cur) => (cur === item.name ? null : cur));
                    reportError(err);
                  });
                },
              },
              rerunWithAgent,
            ]
          : item.hasAudio
            ? [
                {
                  id: "s-rerun-adt",
                  label: tPair(lang, "重新识别（ADT 音频扒谱）", "Re-run Recognition (ADT)"),
                  disabled: running,
                  onSelect: () => {
                    setTrackedImportName(item.name);
                    void studioApi.processVideo(item.name, 8, "adt").then(() => refreshLibrary()).catch((err) => {
                      setTrackedImportName((cur) => (cur === item.name ? null : cur));
                      reportError(err);
                    });
                  },
                },
                rerunWithAgent,
              ]
            : [];
      const isCurrentSong = songRef.current?.name === item.name;
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          ...(!isCurrentSong
            ? [{ id: "s-open", label: tPair(lang, "打开鼓谱", "Open Score"), onSelect: () => void loadSongByName(item.name) }]
            : []),
          ...(running
            ? [
                {
                  id: "s-cancel-job",
                  label: tPair(lang, "取消识别", "Cancel Recognition"),
                  danger: true,
                  onSelect: () => void handleCancelImportJob(item.name),
                },
              ]
            : []),
          { id: "s-ren", label: tr(lang, "rename"), shortcut: "F2", disabled: running, onSelect: () => setRenameTarget(item.name) },
          ...rerunItems,
          {
            id: "s-restore",
            label: tr(lang, "restoreOriginal"),
            disabled: running || (!item.canRestore && !item.annotated),
            onSelect: () => {
              void requestConfirm({
                title: tr(lang, "restoreOriginal"),
                message: tPair(lang, "恢复到原始识别/导入版本？", "Restore original version?"),
                confirmLabel: tr(lang, "restoreOriginal"),
                cancelLabel: tr(lang, "cancel"),
                danger: true,
              }).then((ok) => {
                if (ok) void handleRestoreOriginalFromSidebar(item.name);
              });
            },
          },
          { id: "s-div", label: "", divider: true },
          {
            id: "s-del",
            label: tr(lang, "delete"),
            danger: true,
            disabled: running,
            onSelect: () => {
              void requestConfirm({
                title: tPair(lang, "删除鼓谱", "Delete score"),
                message: tPair(
                  lang,
                  `确定永久删除「${item.name}」吗？该操作无法撤销。`,
                  `Permanently delete "${item.name}"? This cannot be undone.`,
                ),
                confirmLabel: tr(lang, "delete"),
                cancelLabel: tr(lang, "cancel"),
                danger: true,
              }).then((ok) => {
                if (ok) void handleDeleteSongFromSidebar(item.name);
              });
            },
          },
        ],
      });
    },
    [
      defaultRoute,
      handleCancelImportJob,
      handleDeleteSongFromSidebar,
      handleRestoreOriginalFromSidebar,
      lang,
      loadSongByName,
      refreshLibrary,
      requestConfirm,
    ],
  );

  const commandPaletteActions = useMemo<CommandPaletteAction[]>(() => {
    if (!commandPaletteOpen) return EMPTY_PALETTE_ACTIONS;
    const actGroup = tPair(lang, "操作", "Action");
    const cellGroup = tPair(lang, "节奏编辑", "Rhythm");
    const rowGroup = tPair(lang, "鼓件编辑", "Drum");
    const barGroup = tPair(lang, "小节", "Bar");
    const hasSong = Boolean(song);
    // Unlike a context menu, the palette has no "clicked position". It edits what the user has
    // pointed at: the marquee if there is one, otherwise the active cell — the same targets the
    // G / A / T / D keys act on. With nothing selected it falls back to the score's origin (the
    // cell the arrow keys auto-select) rather than doing nothing on click. Every command spells
    // out its target; one whose own precondition is unmet (e.g. Paste with an empty clipboard)
    // stays listed but disabled and says why.
    const selBar = marquee ? marquee.barIndex : selectedCell?.bar ?? (hasSong ? 0 : -1);
    const selDrum = marquee ? marquee.startDrum : selectedCell?.drum ?? (hasSong ? 0 : -1);
    const selCell = selectedCell?.cell ?? (hasSong ? 0 : -1);
    const hasBar = selBar >= 0;
    const hasCell = hasBar && selDrum >= 0 && selCell >= 0;
    const hasDrum = hasBar && selDrum >= 0;
    const drumName = hasDrum ? song?.drums[selDrum] ?? "" : "";
    const barLabel = tPair(lang, `第 ${selBar + 1} 小节`, `Bar ${selBar + 1}`);
    const cellDetail = hasCell
      ? marquee
        ? tPair(lang, `框选 · ${barLabel}`, `Selection · ${barLabel}`)
        : `${drumName} · ${barLabel}`
      : "";
    const rowDetail = hasDrum ? `${drumName} · ${barLabel}` : "";
    const barDetail = hasBar ? barLabel : "";
    const canPaste = Boolean(copiedBar);

    // Applies a cell transform to the selection: every cell of a marquee, or just the active cell.
    const applyToSelection = (state: CellState | ((prev: CellState) => CellState)) => {
      const m = marquee;
      if (m) {
        const fn = typeof state === "function" ? state : () => state;
        mutateSong((p) => ({ ...p, grid: applyBatchStateToMarquee(p.grid, m, p.cellsPerBar, fn) }));
        return;
      }
      if (!hasCell) return;
      // Commit the implied target as the real selection, so the score shows what was just edited.
      const target = selectedCell ?? { bar: selBar, drum: selDrum, cell: selCell };
      setSelectedCell(target);
      if (typeof state === "function") {
        const cur = songRef.current;
        if (!cur) return;
        const prev = (cur.grid[selDrum]?.[selBar * cur.cellsPerBar + selCell] ?? CELL_OFF) as CellState;
        handleCellChange(selBar, selDrum, selCell, state(prev));
      } else {
        handleCellChange(selBar, selDrum, selCell, state);
      }
    };
    const cellCmd = (
      id: string,
      label: string,
      shortcut: string | undefined,
      state: CellState | ((prev: CellState) => CellState),
    ): CommandPaletteAction => ({
      id,
      group: cellGroup,
      label,
      detail: cellDetail,
      shortcut,
      run: () => applyToSelection(state),
    });

    const list: CommandPaletteAction[] = [
      // ── Rhythm: the note itself ───────────────────────────────────────────────────────────
      cellCmd("cmd-cell-normal", tPair(lang, "普通击打", "Normal Hit"), "Enter", CELL_NORMAL),
      cellCmd("cmd-cell-ghost", tPair(lang, "鬼音 (Ghost)", "Ghost Note"), "G", toggleGhostPreserving32),
      cellCmd("cmd-cell-accent", tPair(lang, "重音 (Accent)", "Accent Note"), "A", toggleAccentPreserving32),
      cellCmd("cmd-cell-flam", tPair(lang, "倚音 / 装饰音 (Flam)", "Grace / Flam"), "F", CELL_GRACE),
      cellCmd("cmd-cell-roll", tPair(lang, "滚奏 (Roll)", "Roll"), "R", CELL_ROLL),
      cellCmd("cmd-cell-d32", tPair(lang, "双 32 分音符", "Double 32nd"), "4", CELL_DOUBLE_32),
      cellCmd("cmd-cell-f32", tPair(lang, "前半 32 分", "First 32nd"), undefined, CELL_FIRST_32),
      cellCmd("cmd-cell-s32", tPair(lang, "后半 32 分", "Second 32nd"), undefined, CELL_SECOND_32),
      {
        id: "cmd-cell-tuplet",
        group: cellGroup,
        label: tr(lang, "tupletAction"),
        detail: cellDetail,
        shortcut: "T",
        run: handleCycleTuplet,
      },
      {
        id: "cmd-cell-dynamics",
        group: cellGroup,
        label: tr(lang, "dynamicsAction"),
        detail: cellDetail,
        shortcut: "D",
        run: handleCycleDynamics,
      },
      {
        id: "cmd-cell-clear",
        group: cellGroup,
        label: tPair(lang, "清除此格", "Clear Cell"),
        detail: cellDetail,
        shortcut: "Del",
        run: () => applyToSelection(CELL_OFF),
      },

      // ── Drum: the whole lane inside the selected bar ─────────────────────────────────────
      {
        id: "cmd-row-preview",
        group: rowGroup,
        label: tPair(lang, `试听 ${drumName}`, `Preview ${drumName}`),
        detail: rowDetail,
        run: () => audioRef.current?.previewDrum(drumName),
      },
      {
        id: "cmd-row-fill-4",
        group: rowGroup,
        label: tPair(lang, "本小节填满 4 分音符", "Fill quarter notes (1,2,3,4)"),
        detail: rowDetail,
        run: () => mutateSong((p) => fillDrumRowInBar(p, selBar, selDrum, 4)),
      },
      {
        id: "cmd-row-fill-8",
        group: rowGroup,
        label: tPair(lang, "本小节填满 8 分音符", "Fill 8th notes"),
        detail: rowDetail,
        run: () => mutateSong((p) => fillDrumRowInBar(p, selBar, selDrum, 2)),
      },
      {
        id: "cmd-row-fill-16",
        group: rowGroup,
        label: tPair(lang, "本小节填满 16 分音符", "Fill 16th notes"),
        detail: rowDetail,
        run: () => mutateSong((p) => fillDrumRowInBar(p, selBar, selDrum, 1)),
      },
      {
        id: "cmd-row-normal",
        group: rowGroup,
        label: tPair(lang, "本行转为普通击打", "Row hits -> Normal"),
        detail: rowDetail,
        run: () => mutateSong((p) => transformDrumRowInBar(p, selBar, selDrum, "normal")),
      },
      {
        id: "cmd-row-ghost",
        group: rowGroup,
        label: tPair(lang, "本行转为鬼音", "Row hits -> Ghost"),
        detail: rowDetail,
        run: () => mutateSong((p) => transformDrumRowInBar(p, selBar, selDrum, "ghost")),
      },
      {
        id: "cmd-row-accent",
        group: rowGroup,
        label: tPair(lang, "本行转为重音", "Row hits -> Accent"),
        detail: rowDetail,
        run: () => mutateSong((p) => transformDrumRowInBar(p, selBar, selDrum, "accent")),
      },
      {
        id: "cmd-row-clear",
        group: rowGroup,
        label: tPair(lang, "清空本小节该鼓件", "Clear row in bar"),
        detail: rowDetail,
        run: () => mutateSong((p) => fillDrumRowInBar(p, selBar, selDrum, 0)),
      },

      // ── Bar ───────────────────────────────────────────────────────────────────────────────
      {
        id: "cmd-bar-audition",
        group: barGroup,
        label: tr(lang, "auditionBar"),
        detail: barDetail,
        shortcut: "P",
        run: () => auditionBarAt(selBar),
      },
      {
        id: "cmd-bar-copy",
        group: barGroup,
        label: tr(lang, "copyBar"),
        detail: barDetail,
        shortcut: "Ctrl+C",
        run: () => copyBarAt(selBar),
      },
      {
        id: "cmd-bar-paste",
        group: barGroup,
        label: tr(lang, "pasteBar"),
        // Explains itself: "why is this grey?" is answered on the row.
        detail: canPaste ? barDetail : tPair(lang, "先复制一个小节 (Ctrl+C)", "Copy a bar first (Ctrl+C)"),
        shortcut: "Ctrl+V",
        disabled: !canPaste,
        run: () => pasteBarAt(selBar),
      },
      {
        id: "cmd-bar-duplicate",
        group: barGroup,
        label: tPair(lang, "复制并插入本小节", "Duplicate Bar After"),
        detail: barDetail,
        shortcut: "Ctrl+D",
        run: () => duplicateBarIndex(selBar),
      },
      {
        id: "cmd-bar-insert-before",
        group: barGroup,
        label: tPair(lang, "在前方插入空小节", "Insert Bar Before"),
        detail: barDetail,
        run: () => insertBarAtOffset(selBar, "before"),
      },
      {
        id: "cmd-bar-insert-after",
        group: barGroup,
        label: tPair(lang, "在后方插入空小节", "Insert Bar After"),
        detail: barDetail,
        shortcut: "Ctrl+Enter",
        run: () => insertBarAtOffset(selBar, "after"),
      },
      {
        id: "cmd-bar-clear",
        group: barGroup,
        label: tPair(lang, "清空本小节音符", "Clear Bar Notes"),
        detail: barDetail,
        run: () => mutateSong((p) => clearBarAt(p, selBar)),
      },
      {
        id: "cmd-bar-delete",
        group: barGroup,
        label: tr(lang, "deleteBar"),
        detail:
          (song?.total ?? 0) > 1
            ? barDetail
            : tPair(lang, "至少需要保留一个小节", "A score needs at least one bar"),
        shortcut: "Ctrl+Back",
        disabled: (song?.total ?? 0) <= 1,
        run: () => deleteBarIndex(selBar),
      },

      // ── App / view ───────────────────────────────────────────────────────────────────────
      {
        id: "cmd-play",
        group: actGroup,
        label: playback.playing ? tr(lang, "pause") : tr(lang, "play"),
        shortcut: "Space",
        run: () => controlPlayback(playbackRef.current.playing ? "pause" : "play"),
      },
      {
        id: "cmd-save",
        group: actGroup,
        label: tr(lang, "saveExport"),
        shortcut: "Ctrl+S",
        run: () => void persistCurrentSong(),
      },
      {
        id: "cmd-undo",
        group: actGroup,
        label: tPair(lang, "撤销", "Undo"),
        shortcut: "Ctrl+Z",
        disabled: !historyRef.current.canUndo,
        run: handleUndo,
      },
      {
        id: "cmd-redo",
        group: actGroup,
        label: tPair(lang, "重做", "Redo"),
        shortcut: "Ctrl+Shift+Z",
        disabled: !historyRef.current.canRedo,
        run: handleRedo,
      },
      {
        id: "cmd-home",
        group: actGroup,
        label: tPair(lang, "返回首页", "Go Home"),
        run: () => goHomeRef.current(),
      },
      ...EXPORT_FORMATS.map((f) => ({
        id: `cmd-export-${f.value}`,
        group: tPair(lang, "导出", "Export"),
        label: `${tPair(lang, "导出", "Export")} ${formatExportLabel(f, lang)}`,
        run: () => void handleConvertExport(f.value),
      })),
      {
        id: "cmd-notation",
        group: actGroup,
        label: tr(lang, "notationToggle"),
        shortcut: "N",
        run: () => setShowNotation((v) => !v),
      },
      {
        id: "cmd-natural",
        group: actGroup,
        label: tr(lang, "naturalSpacingToggle"),
        shortcut: "Shift+N",
        run: handleToggleNaturalSpacing,
      },
      {
        id: "cmd-score-check",
        group: actGroup,
        label: tPair(lang, "扒谱检查", "Score check"),
        run: () => {
          if (songRef.current) {
            setRightDockMode("check");
            setAgentDockOpen(true);
          }
        },
      },
      {
        id: "cmd-perf",
        group: actGroup,
        label: tr(lang, "performancePrint"),
        run: () => {
          if (songRef.current) setModal("performance");
        },
      },
      {
        id: "cmd-lan-broadcast",
        group: actGroup,
        label: tPair(lang, "分享到局域网…", "Share on LAN…"),
        run: () => {
          if (songRef.current) void handleBroadcastLan();
        },
      },
      {
        id: "cmd-collapse-shuffle",
        group: actGroup,
        label: tPair(lang, "将兼容连音无损折叠为 Shuffle", "Collapse Compatible Tuplets to Shuffle"),
        detail: song?.bars.some((b) => (b.tuplets?.length ?? 0) > 0)
          ? tPair(lang, "3/6/12 连音 → Shuffle 格，其余保留", "3/6/12-tuplets -> Shuffle grid; others kept")
          : tPair(lang, "当前谱面没有连音", "No tuplets in score"),
        disabled: !song?.bars.some((b) => (b.tuplets?.length ?? 0) > 0),
        run: handleCollapseSongToShuffle,
      },
    ];

    // Everything above edits or views the open score. With no score open it would all be dead
    // clicks, so it is not listed at all — the palette must not open onto a wall of greyed-out
    // rows. What follows works with or without a score and is always offered.
    const app: CommandPaletteAction[] = [
      {
        id: "cmd-sidebar",
        group: actGroup,
        label: tr(lang, "toggleLibrary"),
        shortcut: "Ctrl+B",
        run: () => setSidebarOpen((v) => !v),
      },
      {
        id: "cmd-agent",
        group: actGroup,
        label: tr(lang, "agentDock"),
        shortcut: "Ctrl+.",
        run: () => setAgentDockOpen((v) => !v),
      },
      {
        id: "cmd-sounds",
        group: actGroup,
        label: tr(lang, "drumSounds"),
        run: () => setSettingsTab("sounds"),
      },
      {
        id: "cmd-backup",
        group: actGroup,
        label: tPair(lang, "曲库备份", "Library Backup"),
        run: () => setSettingsTab("backup"),
      },
      {
        id: "cmd-settings",
        group: actGroup,
        label: tr(lang, "settings"),
        run: () => setSettingsTab("general"),
      },
      {
        id: "cmd-shortcuts",
        group: actGroup,
        label: tr(lang, "shortcutsTitle"),
        shortcut: "?",
        run: () => setShortcutsOpen(true),
      },
    ];
    const techniques = song && hasBar ? techniqueActions(song, selBar,
      [selDrum, marquee?.endDrum ?? selDrum], [marquee?.startCell ?? selCell, marquee?.endCell ?? selCell]) : [];
    return hasSong ? [...techniques.filter((t) => !t.divider && t.onSelect).map((t) => ({
      id: t.id, label: t.label, group: cellGroup, run: t.onSelect!,
    })), ...list, ...app] : app;
  }, [
    auditionBarAt,
    commandPaletteOpen,
    controlPlayback,
    copiedBar,
    copyBarAt,
    deleteBarIndex,
    duplicateBarIndex,
    handleBroadcastLan,
    handleCellChange,
    handleCollapseSongToShuffle,
    handleConvertExport,
    handleCycleDynamics,
    handleCycleTuplet,
    handleRedo,
    handleUndo,
    persistCurrentSong,
    handleToggleNaturalSpacing,
    insertBarAtOffset,
    lang,
    marquee,
    mutateSong,
    pasteBarAt,
    playback.playing,
    selectedCell,
    song,
    techniqueActions,
  ]);

  const overlayScope = useMemo(
    () => ({
      song: song
        ? {
            name: song.name,
            bpm: song.bpm,
            total: song.total,
            ts: song.ts,
            offsetMs: song.offsetMs,
            grooveFeel: song.grooveFeel || "straight",
          }
        : null,
      dirty,
      selectedCell,
      playback: { playing: playback.playing, barIndex: playback.barIndex, cellIndex: playback.cellIndex },
      playRate,
      lang,
      themeName,
      naturalSpacing,
    }),
    [dirty, lang, naturalSpacing, playRate, playback.barIndex, playback.cellIndex, playback.playing, selectedCell, song, themeName],
  );

  const barGrids = useMemo(() => {
    if (!song) {
      barGridsCacheRef.current = { key: "", cpb: 0, grid: null, bars: [] };
      return [];
    }
    const cpb = song.cellsPerBar;
    const prev = barGridsCacheRef.current;
    const sameSong = prev.key === song.name && prev.cpb === cpb && prev.bars.length === song.total;
    if (sameSong && prev.grid === song.grid) {
      return prev.bars;
    }
    const prevCache = prev.key === song.name && prev.cpb === cpb ? prev.bars : [];
    const changedRows: number[] = [];
    if (sameSong && prev.grid && prev.grid.length === song.grid.length) {
      for (let di = 0; di < song.grid.length; di++) {
        if (prev.grid[di] !== song.grid[di]) changedRows.push(di);
      }
    }
    const nextBars = Array.from({ length: song.total }, (_, bi) => {
      const prevBar = prevCache[bi];
      if (prevBar && prevBar.length === song.grid.length && changedRows.length > 0) {
        let barChanged = false;
        const start = bi * cpb;
        for (const di of changedRows) {
          const prevRow = prevBar[di];
          const curRow = song.grid[di];
          if (!prevRow || prevRow.length !== cpb) {
            barChanged = true;
            break;
          }
          for (let ci = 0; ci < cpb; ci++) {
            if (prevRow[ci] !== curRow[start + ci]) {
              barChanged = true;
              break;
            }
          }
          if (barChanged) break;
        }
        if (!barChanged) return prevBar;
      }
      const slice = song.grid.map((row) => row.slice(bi * cpb, (bi + 1) * cpb));
      if (
        prevBar &&
        prevBar.length === slice.length &&
        slice.every((row, di) => {
          const prevRow = prevBar[di];
          return prevRow && prevRow.length === row.length && row.every((v, ci) => prevRow[ci] === v);
        })
      ) {
        return prevBar;
      }
      return slice;
    });
    barGridsCacheRef.current = { key: song.name, cpb, grid: song.grid, bars: nextBars };
    return nextBars;
  }, [song?.name, song?.total, song?.cellsPerBar, song?.grid]);

  const dynamicsByBar = useMemo(() => {
    if (!song) return [];
    const total = song.total;
    const dynList = song.dynamics || EMPTY_DYNAMICS;
    if (dynList.length === 0) {
      return Array.from({ length: total }, () => EMPTY_DYNAMICS);
    }
    const buckets: Array<PatternDynamics[] | null> = Array.from({ length: total }, () => null);
    const cpb = Math.max(1, song.cellsPerBar);
    for (const d of dynList) {
      const startBar = Math.max(0, Math.floor(d.start / cpb));
      const endBar = Math.min(total - 1, Math.floor(Math.max(d.start, d.start + d.len - 1) / cpb));
      for (let bi = startBar; bi <= endBar; bi++) {
        (buckets[bi] ??= []).push(d);
      }
    }
    return buckets.map((bucket) => bucket ?? EMPTY_DYNAMICS);
  }, [song?.dynamics, song?.total, song?.cellsPerBar]);

  const selectedCellInBar = useMemo(
    () => (selectedCell ? { drum: selectedCell.drum, cell: selectedCell.cell } : null),
    [selectedCell?.drum, selectedCell?.cell],
  );

  const activePlaybackBar = playback.playing ? playback.barIndex : -1;
  const readActiveBarCursorCell = useCallback(() => {
    if (!songBarTiming) return null;
    const gridSec = audioRef.current?.getGridTime();
    if (gridSec === undefined) return null;
    const pos = playbackPosition(gridSec, songBarTiming.starts, songBarTiming.cells, songBarTiming.feel);
    return pos.barIndex === activePlaybackBar ? pos.cellIndex + pos.cellFraction : null;
  }, [activePlaybackBar, songBarTiming]);

  const activeSpec = uiState.safeMode ? DEFAULT_WORKSPACE_UI_STATE.spec : uiState.spec;
  const hasRightWidgets =
    (activeSpec.slots?.["rightDock.widgets"]?.nodeIds?.length || 0) > 0 ||
    Object.values(activeSpec.widgets || {}).some((w) => (w.slot || "rightDock.widgets") === "rightDock.widgets");

  return (
    <TooltipProvider delay={350}>
      <PortalContainerProvider container={portalRoot}>
        <div
          ref={setPortalRoot}
          className="wb-shell"
          id="drumaio-spa-ready"
          data-density={activeSpec.density || "default"}
      onDragEnter={(e) => {
        if (!importLocked && e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          dragDepthRef.current += 1;
          setDragActive(true);
        }
      }}
      onDragOver={(e) => {
        if (!importLocked && e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
        }
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setDragActive(false);
        if (importLocked) return;
        const f = e.dataTransfer?.files?.[0];
        if (f) void handleUploadFile(f, importStep, "auto", { fromDrop: true });
      }}
    >
      <div className="wb-shell-body">
        {sidebarOpen && (
          <>
            <LibrarySidebar
              lang={lang}
              songs={songs}
              loading={libraryLoading}
              loadError={libraryError}
              onRetryLoad={() => void refreshLibrary()}
              currentName={song?.name ?? null}
              width={sidebarWidth}
              step={importStep}
              route={defaultRoute === "ai" ? "auto" : defaultRoute}
              onToggleCollapse={handleCollapseSidebar}
              onSelectSong={handleSelectSongFromSidebar}
              onProcessSong={handleProcessSong}
              onRenameSong={handleRenameSongFromSidebar}
              onDeleteSong={handleDeleteSongFromSidebar}
              onRestoreOriginal={handleRestoreOriginalFromSidebar}
              renameTarget={renameTarget}
              onRenameHandled={handleClearRenameTarget}
              onSongContextMenu={openSongContextMenu}
            />
            <div
              className="wb-sidebar-resizer"
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-valuemin={200}
              aria-valuemax={440}
              aria-valuenow={sidebarWidth}
              aria-label={tPair(lang, "调节侧边栏宽度", "Resize library sidebar")}
              onPointerDown={startSidebarResize}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const delta = e.key === "ArrowRight" ? 16 : -16;
                setSidebarWidth((w) => Math.max(200, Math.min(440, w + delta)));
              }}
            />
          </>
        )}

        <div className="wb-content-col">
          <TopBar
            lang={lang}
            sidebarOpen={sidebarOpen}
            agentOpen={agentDockOpen}
            updateState={updateState}
            hiddenControls={activeSpec.slots?.["topbar.extra"]?.hiddenControls || []}
            extraSlot={
              <OverlaySlot
                slot="topbar.extra"
                spec={activeSpec}
                scope={overlayScope}
                lang={lang}
                theme={themeName}
                onDispatchAction={dispatchOverlayAction}
                onRunMacro={runOverlayMacro}
                onUpdateState={updateOverlayState}
                onRollbackLast={handleRollbackLastOverlay}
                onResetSafe={handleResetSafeOverlay}
              />
            }
            onToggleSidebar={handleToggleSidebar}
            onToggleAgent={handleToggleAgent}
            onOpenSettings={handleOpenSettingsGeneral}
            onGoHome={handleGoHomeClick}
            onOpenShortcuts={handleOpenShortcuts}
            onStartTour={handleStartOnboardingTour}
          />

          <main className="wb-workspace" id="workspace">

        <section className="wb-main">
          <EditorToolbar
            lang={lang}
            hasSong={Boolean(song)}
            bpm={song?.bpm ?? 120}
            offsetMs={song?.offsetMs ?? 0}
            grooveFeel={song?.grooveFeel ?? "straight"}
            barsPerRow={barsPerRow}
            hasAudio={Boolean(song?.hasAudio)}
            hasFullScore={Boolean(song?.hasFullScore)}
            hasSource={hasBarSource}
            playing={playback.playing}
            playingBeat={
              playback.playing
                ? Math.floor(playback.cellIndex / (16 / (song?.meter[1] ?? 4)))
                : null
            }
            beatsPerBar={song?.ts ?? 4}
            meter={song?.meter}
            onMeterChange={(meter) =>
              mutateSong((p) => reflowSongMeter(p, meter), true)
            }
            playRate={playRate}
            drumVol={drumVol}
            bgmVol={bgmVol}
            bgmStem={bgmStem}
            hasNoDrumsStem={hasNoDrumsStem}
            removeDrumsFromBgm={Boolean(song?.removeDrumsFromBgm)}
            separatingNoDrums={separatingNoDrums}
            onCycleBgmStem={handleCycleBgmStem}
            countInActive={Boolean((practice.countIn ?? 0) > 0)}
            metronomeActive={Boolean(practice.metronome)}
            onToggleCountIn={() =>
              setPractice((prev) => ({ ...prev, countIn: (prev.countIn ?? 0) > 0 ? 0 : 1 }))
            }
            onToggleMetronome={() =>
              setPractice((prev) => ({ ...prev, metronome: !prev.metronome }))
            }
            canUndo={historyRef.current.canUndo}
            canRedo={historyRef.current.canRedo}
            showNotation={showNotation}
            naturalSpacing={naturalSpacing}
            showSource={showSource}
            followPlayback={followPlayback}
            selectionLabel={selectionLabel}
            onBpmChange={(bpm) => mutateSong((p) => ({ ...p, bpm }))}
            onApplyBpmAll={() => {
              mutateSong((p) => ({ ...p, barBpm: {} }));
              setStatusText(tPair(lang, "已统一全部小节 BPM（可按 Ctrl+Z 撤销）", "Applied BPM to all bars (press Ctrl+Z to undo)"));
            }}
            onDetectTempo={() => {
              const targetSong = songRef.current?.name;
              if (!targetSong || detectingTempo) return;
              setDetectingTempo(true);
              void studioApi
                .detectTempo(targetSong)
                .then((res) => {
                  // Only apply result if the same song is still active
                  if (songRef.current?.name !== targetSong) return;
                  mutateSong((p) => ({
                    ...p,
                    bpm: res.bpm || p.bpm,
                    offsetMs: typeof res.offsetMs === "number" ? res.offsetMs : p.offsetMs,
                  }));
                })
                .catch((e) => reportError(e))
                .finally(() => setDetectingTempo(false));
            }}
            detectingTempo={detectingTempo}
            separatingStems={separatingStems}
            onOffsetChange={(offsetMs) => mutateSong((p) => ({ ...p, offsetMs }))}
            onOpenOffset={() => setModal("offset")}
            onShiftBarlines={(barlineDeltaCells) =>
              mutateSong((p) => shiftSongBarlines(p, barlineDeltaCells), true)
            }
            onGrooveFeelChange={(grooveFeel: GrooveFeel) => mutateSong((p) => ({ ...p, grooveFeel }))}
            onTogglePlay={() => controlPlayback(playback.playing ? "pause" : "play")}
            onStop={() => controlPlayback("stop")}
            onPlayRateChange={setPlayRate}
            onDrumVolChange={setDrumVol}
            onBgmVolChange={setBgmVol}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onToggleNotation={() => {
              if (showNotation && !naturalSpacing && !showSource) return;
              setShowSource(false);
              setShowNotation(true);
              if (naturalSpacing) {
                setNaturalSpacing(false);
                persistDesktopPreferences({ naturalSpacing: false });
              }
            }}
            onToggleNaturalSpacing={handleToggleNaturalSpacing}
            onToggleSource={() => {
              if (showSource || !hasBarSource) return;
              setShowSource(true);
              setShowNotation(false);
            }}
            onToggleFollowPlayback={() => setFollowPlayback((v) => !v)}
            onOpenFullScore={() => setModal("fullScore")}
            onOpenPerformance={() => setModal("performance")}
            onOpenPractice={() => setModal("practice")}
            practiceActive={Boolean(song?.loopRange || practice.metronome || practice.countIn || practice.queue?.length)}
            onAttachAudio={handleAttachAudioToCurrentSong}
            onReplaceScore={handleReplaceScoreOnCurrentSong}
            onSeparateStems={separateCurrentStems}
            availableKitStems={availableKitStems}
            selectedKitStems={selectedKitStems}
            onSelectedKitStemsChange={handleSelectedKitStemsChange}
            onCycleTuplet={handleCycleTuplet}
            onCycleDynamics={handleCycleDynamics}
            onExport={(format, opts) => void handleConvertExport(format, opts)}
            onBroadcastLan={() => void handleBroadcastLan()}
            onSave={() => void persistCurrentSong()}
            dirty={dirty}
            saving={saving}
          />

          <OverlaySlot
            slot="toolbar.extra"
            spec={activeSpec}
            scope={overlayScope}
            lang={lang}
            theme={themeName}
            onDispatchAction={dispatchOverlayAction}
            onRunMacro={runOverlayMacro}
            onUpdateState={updateOverlayState}
            onRollbackLast={handleRollbackLastOverlay}
            onResetSafe={handleResetSafeOverlay}
          />

          <OverlaySlot
            slot="workspace.top"
            spec={activeSpec}
            scope={overlayScope}
            lang={lang}
            theme={themeName}
            onDispatchAction={dispatchOverlayAction}
            onRunMacro={runOverlayMacro}
            onUpdateState={updateOverlayState}
            onRollbackLast={handleRollbackLastOverlay}
            onResetSafe={handleResetSafeOverlay}
          />

          <div
            className={song ? "wb-bars-scroll" : "wb-bars-scroll is-empty"}
            data-layer={layer || undefined}
            id="bars"
            data-bars-per-row={barsPerRow}
          >
            {uiState.safeMode && (
              <div className="wb-notices" id="safeModeNotice" role="status">
                <strong>
                  {tPair(
                    lang,
                    "安全 UI 模式已启用：已跳过自定义覆盖层（可在 Agent 工作台中回滚或重置）。",
                    "Safe UI Mode active: custom UI overlays skipped (rollback or reset in Agent Dock).",
                  )}
                </strong>
                <div className="wb-notices-actions">
                  <Button size="xs" onClick={() => setAgentDockOpen(true)}>
                    {tPair(lang, "打开 Agent 工作台", "Open Agent Dock")}
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => void handleResetSafeOverlay()}>
                    {tPair(lang, "重置覆盖层", "Reset UI")}
                  </Button>
                </div>
              </div>
            )}

            {systemStatus?.safeModeRecovered && !dismissedOomNotice && (
              <div className="wb-notices" id="oomRecoveredNotice" role="status">
                <div className="wb-notices-head">
                  <div className="wb-notices-summary">
                    <span>
                      {tPair(
                        lang,
                        "检测到上次音频分析因内存不足被系统终止，已自动切换为低内存分块模式。建议关闭占用较大的应用后重试。",
                        "The previous audio analysis was stopped due to low memory. Switched to memory-safe chunked mode automatically. Consider closing heavy apps before retrying.",
                      )}
                    </span>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={tr(lang, "close")}
                    title={tr(lang, "close")}
                    onClick={() => setDismissedOomNotice(true)}
                  >
                    <X size={12} aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}

            {!systemStatus?.safeModeRecovered && lowMemoryMessage && !dismissedMemoryNotice && (
              <div className="wb-notices" id="lowMemoryNotice" role="status">
                <div className="wb-notices-head">
                  <div className="wb-notices-summary">
                    <span>{lowMemoryMessage}</span>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={tr(lang, "close")}
                    title={tr(lang, "close")}
                    onClick={() => setDismissedMemoryNotice(true)}
                  >
                    <X size={12} aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}

            {!song ? (
              <ImportHub
                embedded
                lang={lang}
                busy={importLocked}
                step={importStep}
                route={defaultRoute}
                onRouteChange={handleChangeRoute}
                activeJob={activeImportJob}
                importError={importError}
                lowMemoryHint={dismissedImportMemoryNotice ? null : lowMemoryMessage}
                onDismissLowMemoryHint={() => setDismissedImportMemoryNotice(true)}
                onDismissError={() => setImportError(null)}
                onOpenImportedSong={(n) => {
                  setTrackedImportName(null);
                  void loadSongByName(n);
                }}
                onDismissJob={dismissActiveJob}
                onRetryJob={(name) => {
                  const item = songsRef.current.find((s) => s.name === name);
                  // Retry re-runs on the media already stored for the song. Pick the route the
                  // same way the context menu does, so an audio-only orphan goes back to ADT.
                  const route: "auto" | "omr" | "adt" =
                    item?.hasVideo ? "auto" : item?.scoreFormat === "pdf" || item?.hasPdf ? "omr" : item?.hasAudio ? "adt" : "auto";
                  if (interruptedSong?.name === name) {
                    setDismissedInterrupted((prev) => new Set(prev).add(name));
                  }
                  setTrackedImportName(name);
                  setStatusText(`${name}: ${tPair(lang, "重新排队分析…", "Re-queuing analysis…")}`);
                  void handleProcessSong(name, importStep, route);
                }}
                onCancelJob={handleCancelImportJob}
                cancellingJob={cancellingJob}
                onFetchUrl={handleFetchUrl}
                onUploadFile={handleUploadFile}
                aiConfigured={aiConfigured}
                onSelectAIFile={(file) => {
                  setAiImportInitialFile(file);
                  setAiImportSeed({ scoreName: fileStem(file.name), forceVision: false });
                  setModal("aiImport");
                }}
                onOpenAIImport={() => {
                  if (!aiConfigured) {
                    setSettingsTab("ai");
                    return;
                  }
                  setAiImportInitialFile(null);
                  setAiImportSeed(null);
                  setModal("aiImport");
                }}
                onNewScore={() => setModal("draft")}
                onOpenLanReceive={() => setLanShare({ kind: "receive" })}
              />
            ) : (
              Array.from({ length: song.total }, (_, bi) => {
                const cpb = song.cellsPerBar;
                const barGrid = barGrids[bi] || EMPTY_BAR_GRID;
                const barMeta = song.bars[bi] || { bar: bi + 1, imgBar: bi + 1 };
                const oneBasedKey = String(bi + 1);
                const playingCell = playback.playing
                  ? playback.barIndex === bi
                    ? playback.cellIndex
                    : null
                  : cursorPos?.bar === bi
                    ? cursorPos.cell
                    : null;
                return (
                  <BarCard
                    key={`${song.name}-${bi}`}
                    lang={lang}
                    songName={song.name}
                    barIndex={bi}
                    barMeta={barMeta}
                    drums={song.drums}
                    barGrid={barGrid}
                    cellsPerBar={cpb}
                    timeSignature={barMeta.meter ?? song.meter}
                    prevTimeSignature={bi > 0 ? (song.bars[bi - 1]?.meter ?? song.meter) : undefined}
                    hasMeterOverride={Boolean(barMeta.meter && !sameMeter(barMeta.meter, song.meter))}
                    totalBars={song.total}
                    globalBpm={song.bpm}
                    barBpm={song.barBpm?.[oneBasedKey]}
                    dynamics={dynamicsByBar[bi] || EMPTY_DYNAMICS}
                    showNotation={showNotation}
                    naturalSpacing={naturalSpacing}
                    showSource={showSource}
                    sourceKind={barSourceKind}
                    sourceStart={barSourceKind === "video" && songBarTiming ? songBarTiming.source.timeAt(songBarTiming.starts[bi]) : undefined}
                    sourceEnd={barSourceKind === "video" && songBarTiming ? songBarTiming.source.timeAt(songBarTiming.starts[bi + 1]) : undefined}
                    readSourceTime={barSourceKind === "video" && activePlaybackBar === bi ? readSourceTime : undefined}
                    playRate={barSourceKind === "video" && activePlaybackBar === bi
                      ? Math.max(0.0625, Math.min(16, playRate * (songBarTiming?.source.ratios[bi] ?? 1))) : undefined}
                    showDrumIcons={showDrumLabels}
                    drumMix={drumMix}
                    compact={barsPerRow !== "1"}
                    playingCell={playingCell}
                    isPlaying={playback.playing && playback.barIndex === bi}
                    cursorStep={cursorStep}
                    readCursorCell={playback.playing && playback.barIndex === bi ? readActiveBarCursorCell : undefined}
                    auditioning={playback.playing && playback.auditionBar === bi && !auditionOnce}
                    selectedCell={selectedCell?.bar === bi ? selectedCellInBar : null}
                    marquee={marquee && marquee.barIndex === bi ? marquee : null}
                    isFocused={selectedCell?.bar === bi}
                    hasSystemBreak={(song.systemBreaks || []).includes(bi + 1)}
                    sectionMark={song.sectionMarks?.[String(bi + 1)]}
                    onBarMeterChange={handleBarMeterChange}
                    onBarBpmChange={handleBarBpmChange}
                    onToggleSystemBreak={toggleSystemBreakAt}
                    onPlayBarOnce={handlePlayBarOnce}
                    onAuditionBar={handleAuditionBar}
                    onCopyBar={copyBarAt}
                    onPasteBar={pasteBarAt}
                    onInsertBarAfter={handleInsertBarAfter}
                    onDeleteBar={deleteBarIndex}
                    onCellChange={handleCellChange}
                    onTupletSlotChange={handleTupletSlotChange}
                    onApplyTuplet={applyTupletSelection}
                    onApplyDynamics={applyDynamicsSelection}
                    onSelectCell={handleSelectCell}
                    onMarqueeChange={setMarquee}
                    onPreviewDrum={handlePreviewDrum}
                    onSeekCell={handleSeekCell}
                    onBarContextMenu={openBarContextMenu}
                    onCellContextMenu={openCellContextMenu}
                    onTupletSlotContextMenu={openTupletSlotContextMenu}
                    onDrumLabelContextMenu={openDrumLabelContextMenu}
                    onFocusBar={handleFocusBar}
                    onInspectWarning={handleInspectWarning}
                  />
                );
              })
            )}
          </div>
        </section>

        {layer && song && <style>{layerCss(song.drums, layer)}</style>}
        {(agentDockOpen || hasRightWidgets) && (
          <>
            <div
              className="wb-sidebar-resizer wb-right-resizer"
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-valuemin={300}
              aria-valuemax={720}
              aria-valuenow={rightPaneWidth}
              aria-label={tPair(lang, "调节 Agent 工作台宽度", "Resize Agent dock")}
              onPointerDown={startRightPaneResize}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const delta = e.key === "ArrowLeft" ? 16 : -16;
                setRightPaneWidth((w) => Math.max(300, Math.min(720, w + delta)));
              }}
            />
            <aside className="wb-right-pane" style={{ width: rightPaneWidth }}>
              {hasRightWidgets && (
                <OverlaySlot
                  slot="rightDock.widgets"
                  spec={activeSpec}
                  scope={overlayScope}
                  lang={lang}
                  theme={themeName}
                  onDispatchAction={dispatchOverlayAction}
                  onRunMacro={runOverlayMacro}
                  onUpdateState={updateOverlayState}
                  onRollbackLast={handleRollbackLastOverlay}
                  onResetSafe={handleResetSafeOverlay}
                />
              )}
              {agentDockOpen && (
                <AgentDock
                  lang={lang}
                  open={agentDockOpen}
                  onToggleOpen={() => setAgentDockOpen(false)}
                  uiState={uiState}
                  onUIStateChanged={setUIState}
                  externalSettings={agentSettings}
                  onSettingsChanged={setAgentSettings}
                  externalDetectedClis={detectedClis}
                  onRefreshClis={handleRefreshClis}
                  onSaveCliSettings={handleSaveAICliSettings}
                  draft={agentDraft}
                  onDraftTaken={() => setAgentDraft(null)}
                  task={agentTask}
                  onTaskStart={() => setAgentTask(null)}
                  onTaskEnd={(task, ok) => void finishAgentLevel(task, ok)}
                  rightDockMode={rightDockMode}
                  onRightDockModeChange={(mode) => {
                    setRightDockMode(mode);
                    if (mode === "agent") clearListeningAids();
                  }}
                  checkBadgeCount={song ? song.warnings.length + correctionCount + practiceCount : 0}
                  checkPanel={
                    song ? (
                      <ScoreCheckPanel
                        key={song.name}
                        lang={lang}
                        song={song}
                        hasNotices={hasNotices}
                        selectedBar={selectedCell?.bar}
                        playRate={playRate}
                        listenFocus={listenFocus}
                        onListenFocus={setListenFocus}
                        selectedCell={selectedCell?.cell}
                        layer={layer}
                        layerSolo={layerSolo}
                        onLayer={setLayer}
                        onLayerSolo={setLayerSolo}
                        onLayerDone={(id, done) => mutateSong((p) => markLayer(p, id, done))}
                        player={player}
                        onPlayer={handleChangePlayer}
                        onPlayRate={setPlayRate}
                        onJump={jumpToStroke}
                        onAudition={auditionBarAt}
                        onEdit={handleScoreEdits}
                        versions={versions}
                        runningLevel={runningLevel}
                        onRunLevel={(level) => void startAgentLevel(level)}
                        onRestoreVersion={(version) => void restoreVersion(version)}
                        onKeep={(items) => mutateSong((p) => keepAsWritten(p, items))}
                        onCompareBeat={compareBeat}
                        onSections={handleApplySections}
                        onMark={setSectionMark}
                        onOffset={(offsetMs) => mutateSong((p) => ({ ...p, offsetMs }))}
                        onSeparate={separateCurrentStems}
                      >
                        {hasNotices && (
                          <div className="wb-notices" id="notices">
                            {hasExpertReview && (
                              <ExpertReviewPanel key={song.name} lang={lang} groups={expertGroups}
                                onJump={jumpToExpertChange} onAction={handleExpertAction} />
                            )}
                            {(song.warnings.length > 0 || song.reviewStatus === "candidate") && (
                              <div className="wb-notices-head">
                                <div className="wb-notices-summary">
                                  <AlertTriangle size={14} aria-hidden="true" />
                                  {song.reviewStatus === "candidate" && <strong>{tr(lang, "candidateWarning")}</strong>}
                                  {song.warnings.length > 0 && (
                                    <span>
                                      {tPair(
                                        lang,
                                        `共 ${song.warnings.length} 条识谱提示`,
                                        `${song.warnings.length} diagnostic notice(s)`,
                                      )}
                                    </span>
                                  )}
                                </div>
                                {song.warnings.length > 1 && !song.warnings.some(isAdtReview) && (
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    className="wb-notice-fix-btn"
                                    onClick={() => handleQuickFixWarning()}
                                  >
                                    {tPair(lang, "全部一键修复", "Fix all")}
                                  </Button>
                                )}
                              </div>
                            )}
                            {song.warnings.length > 0 && (
                              <div className="wb-notices-list">
                                {song.warnings.map((w, i) => (
                                  <div key={i} className="wb-notice-item">
                                    <span className="wb-notice-bullet" aria-hidden="true">•</span>
                                    <span className="wb-notice-text">
                                      {renderWarningWithBarJumps(reviewLabel(w, lang), song.total, jumpToBar)}
                                    </span>
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      className="wb-notice-fix-btn"
                                      onClick={() => handleQuickFixWarning(i)}
                                    >
                                      {isAdtReview(w)
                                        ? tPair(lang, "已复核", "Reviewed")
                                        : tPair(lang, "一键修复", "Quick fix")}
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </ScoreCheckPanel>
                    ) : (
                      <aside className="wb-score-check no-print" id="scoreCheckPanel" aria-label={tPair(lang, "校对清单", "Checklist")}>
                        <div className="wb-check-empty-state">
                          <div className="wb-check-card wb-check-empty">
                            <span>{tPair(lang, "请先打开一首鼓谱，即可按校对清单逐项检查、听辨核对与编排。", "Open a score to walk through the review checklist, listening checks, and arranging.")}</span>
                          </div>
                        </div>
                      </aside>
                    )
                  }
                />
              )}
            </aside>
          </>
        )}
          </main>
        </div>
      </div>

      {/* Visually-hidden runtime probe controls preserved for Electron main/updater checks */}
      <div className="wb-sr-only" aria-hidden="true">
        {settingsTab === null && (
          <select
            id="desktopLanguage"
            tabIndex={-1}
            value={normalizeLanguagePreference(languagePref)}
            onChange={(e) => {
              const val = e.target.value;
              if (isValidLanguagePreference(val)) handleChangeLanguagePref(val);
            }}
          >
            <option value="system">{tPair(lang, "跟随系统", "Follow System")}</option>
            {DRUMMER_LANGUAGE_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        <button id="desktopUpdates" type="button" tabIndex={-1} onClick={() => setSettingsTab("updates")} />
      </div>

      {activeApproval && (
        <ApprovalModal
          lang={lang}
          request={activeApproval}
          onRespond={handleApprovalRespond}
        />
      )}

      {settingsTab !== null && (
        <SettingsModal
          open
          initialTab={settingsTab}
          lang={lang}
          languagePref={languagePref}
          themeName={themeName}
          drumKit={drumKit}
          drumVariants={drumVariants}
          drumMix={drumMix}
          aiSettings={aiSettings}
          aiProvider={aiProvider}
          agentSettings={agentSettings}
          detectedClis={detectedClis}
          updateState={updateState}
          backupPreferences={{ language: languagePref, theme: themeName, naturalSpacing, defaultRoute, showDrumLabels,
            barsPerRow, cursorStep, ghostNoteStyle, pdfImportMode, videoImportMode, drumKit, drumVariants, drumMix }}
          onRestoreLibrary={(result) => {
            applyLibraryPreferences(result.preferences);
            void refreshLibrary();
            setStatusText(tPair(lang, "曲库已恢复", "Library restored"));
          }}
          barsPerRow={barsPerRow}
          onBarsPerRowChange={handleChangeBarsPerRow}
          cursorStep={cursorStep}
          onCursorStepChange={handleChangeCursorStep}
          ghostNoteStyle={ghostNoteStyle}
          onGhostNoteStyleChange={handleChangeGhostNoteStyle}
          showDrumLabels={showDrumLabels}
          onShowDrumLabelsChange={handleChangeShowDrumLabels}
          pdfImportMode={pdfImportMode}
          onPdfImportModeChange={handleChangePdfImportMode}
          videoImportMode={videoImportMode}
          onVideoImportModeChange={handleChangeVideoImportMode}
          onChangeTheme={handleChangeTheme}
          onChangeLang={handleChangeLang}
          onChangeLanguagePref={handleChangeLanguagePref}
          onSelectDrumKit={handleSelectDrumKit}
          onResetKitVariants={handleResetKitVariants}
          onSelectVariant={handleSelectDrumVariant}
          onChangeDrumMix={handleChangeDrumMix}
          onPreviewDrum={(drum) => audioRef.current?.previewDrum(drum)}
          onPreviewKitGroove={() => audioRef.current?.previewKitGroove()}
          onSaveAISettings={setAISettings}
          onSaveAIProvider={handleSaveAIProvider}
          onSaveCliSettings={handleSaveAICliSettings}
          onRefreshClis={handleRefreshClis}
          onUpdateStateChange={setUpdateState}
          onClose={() => setSettingsTab(null)}
        />
      )}

      {modal === "aiImport" && settingsTab === null && (
        <AIImportModal
          lang={lang}
          settings={aiSettings}
          aiProvider={aiProvider}
          agentSettings={agentSettings}
          detectedClis={detectedClis}
          initialFile={aiImportInitialFile}
          initialScoreName={aiImportSeed?.scoreName}
          initialSourceSong={aiImportSeed?.sourceSong ?? null}
          initialForceVision={aiImportSeed?.forceVision}
          onBusyChange={(delta) => setBusyCount((c) => Math.max(0, c + delta))}
          onSaveSettings={setAISettings}
          onOpenAISettings={() => setSettingsTab("ai")}
          onSaveAIProvider={handleSaveAIProvider}
          onSaveCliSettings={handleSaveAICliSettings}
          onRefreshClis={handleRefreshClis}
          onOMRStarted={(name) => {
            setTrackedImportName(name);
            void refreshLibrary();
            setStatusText(`${name}: OMR ${tPair(lang, "队列中", "queued")}`);
          }}
          onSwitchToLocalOMR={async (file, customName) => {
            setAiImportInitialFile(null);
            setAiImportSeed(null);
            const trimmed = customName.trim();
            await executeUploadFile(file, importStep, "omr", trimmed ? { customName: trimmed } : undefined);
          }}
          onSwitchToLocalADT={async (file, customName) => {
            setAiImportInitialFile(null);
            setAiImportSeed(null);
            const trimmed = customName.trim();
            await executeUploadFile(file, importStep, "adt", trimmed ? { customName: trimmed } : undefined);
          }}
          onImported={async (name) => {
            await refreshLibrary();
            await loadSongByName(name, true);
          }}
          onClose={() => {
            setAiImportInitialFile(null);
            setAiImportSeed(null);
            setModal(null);
          }}
        />
      )}

      {intakeState && (() => {
        const existingNames = new Set(songs.map((s) => s.name));
        const trimmedName = intakeState.nameDraft.trim();
        const hasConflict = Boolean(trimmedName && existingNames.has(trimmedName));
        const blockedByConflict =
          !trimmedName || (hasConflict && (intakeState.kind === "score-conflict" || !intakeState.overwrite));
        const isOnSong = intakeState.kind === "audio-on-song" || intakeState.kind === "score-on-song";
        const currentSongName = song?.name || "";
        const modalTitle =
          intakeState.kind === "score-conflict"
            ? tPair(lang, "曲目名称冲突", "Score Name Conflict")
            : intakeState.kind === "audio-conflict"
              ? tPair(lang, "音频名称冲突", "Audio Name Conflict")
              : intakeState.kind === "audio-on-song"
                ? tPair(lang, "如何处理拖入的音频", "How to Import Dropped Audio")
                : tPair(lang, "如何处理拖入的鼓谱", "How to Import Dropped Score");

        return (
          <ModalDialog
            id="importIntakeModal"
            data-kind={intakeState.kind}
            open
            onOpenChange={(next) => {
              if (!next) setIntakeState(null);
            }}
            title={modalTitle}
            closeLabel={tr(lang, "close")}
            footer={
              <>
                <Button onClick={() => setIntakeState(null)}>
                  {tr(lang, "cancel")}
                </Button>
                {!isOnSong && (
                  <Button
                    id="intakeSubmitBtn"
                    variant="primary"
                    disabled={blockedByConflict}
                    onClick={() => {
                      if (blockedByConflict) return;
                      const chosen = intakeState;
                      setIntakeState(null);
                      void executeUploadFile(chosen.file, chosen.step, "auto", {
                        customName: trimmedName,
                        replace: chosen.kind === "audio-conflict" && hasConflict && chosen.overwrite,
                      });
                    }}
                  >
                    {tPair(lang, "继续导入", "Continue Import")}
                  </Button>
                )}
              </>
            }
          >
            {isOnSong ? (
              <>
                <p className="wb-note">
                  {tPair(
                    lang,
                    `当前已打开「${currentSongName}」，请选择如何处理「${intakeState.file.name}」：`,
                    `"${currentSongName}" is open. Choose how to handle "${intakeState.file.name}":`,
                  )}
                </p>
                <div className="wb-pdf-route-options">
                  {intakeState.kind === "audio-on-song" ? (
                    <>
                      <Button
                        id="intakeAttachAudioBtn"
                        variant="primary"
                        className="wb-pdf-route-card"
                        onClick={() => {
                          const chosen = intakeState;
                          setIntakeState(null);
                          handleAttachAudioToCurrentSong(chosen.file);
                        }}
                      >
                        <strong>{tPair(lang, "设为当前曲目伴奏", "Attach as backing audio")}</strong>
                        <span>{tPair(lang, "保留当前鼓谱编辑，仅关联或替换伴奏音频", "Keep current score edits and attach/replace backing audio")}</span>
                      </Button>
                      <Button
                        id="intakeNewAudioBtn"
                        className="wb-pdf-route-card"
                        onClick={() => {
                          const chosen = intakeState;
                          const stem = fileStem(chosen.file.name);
                          if (existingNames.has(stem)) {
                            setIntakeState({
                              kind: "audio-conflict",
                              file: chosen.file,
                              step: chosen.step,
                              nameDraft: suggestUniqueSongName(stem, existingNames),
                              overwrite: false,
                            });
                          } else {
                            setIntakeState(null);
                            void executeUploadFile(chosen.file, chosen.step, "adt");
                          }
                        }}
                      >
                        <strong>{tPair(lang, "作为新曲目 ADT 音频扒谱", "Import as new ADT song")}</strong>
                        <span>{tPair(lang, "在曲库中新建曲目并使用本地 ADT 自动扒谱", "Create a new library entry and run local ADT transcription")}</span>
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        id="intakeReplaceScoreBtn"
                        variant="primary"
                        className="wb-pdf-route-card"
                        onClick={() => {
                          const chosen = intakeState;
                          setIntakeState(null);
                          handleReplaceScoreOnCurrentSong(chosen.file);
                        }}
                      >
                        <strong>{tPair(lang, "替换当前曲目鼓谱", "Replace current score")}</strong>
                        <span>{tPair(lang, "预览并替换当前曲目鼓谱（旧谱会自动备份）", "Preview and replace the current score (backs up previous version)")}</span>
                      </Button>
                      <Button
                        id="intakeNewScoreBtn"
                        className="wb-pdf-route-card"
                        onClick={() => {
                          const chosen = intakeState;
                          const stem = fileStem(chosen.file.name);
                          if (existingNames.has(stem)) {
                            setIntakeState({
                              kind: "score-conflict",
                              file: chosen.file,
                              step: chosen.step,
                              nameDraft: suggestUniqueSongName(stem, existingNames),
                              overwrite: false,
                            });
                          } else {
                            setIntakeState(null);
                            void executeUploadFile(chosen.file, chosen.step, "auto");
                          }
                        }}
                      >
                        <strong>{tPair(lang, "作为新曲目导入", "Import as new score")}</strong>
                        <span>{tPair(lang, "在曲库中新建曲目，不影响当前打开的鼓谱", "Create a separate score without modifying the current one")}</span>
                      </Button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="wb-note">
                  {tPair(lang, `文件：${intakeState.file.name}`, `File: ${intakeState.file.name}`)}
                </p>
                <div className="wb-intake-name-row">
                  <label className="wb-form-label" htmlFor="intakeNameIn">
                    {tr(lang, "scoreName")}
                  </label>
                  <Input
                    id="intakeNameIn"
                    type="text"
                    value={intakeState.nameDraft}
                    onChange={(e) =>
                      setIntakeState((prev) =>
                        prev ? { ...prev, nameDraft: e.target.value, overwrite: false } : prev,
                      )
                    }
                  />
                </div>
                {hasConflict && (
                  <div className="wb-intake-conflict" role="alert">
                    <span>
                      {intakeState.kind === "score-conflict"
                        ? tPair(
                            lang,
                            `曲库中已存在「${trimmedName}」，请修改名称后再导入。`,
                            `"${trimmedName}" already exists. Rename before importing.`,
                          )
                        : tPair(
                            lang,
                            `曲库中已存在「${trimmedName}」，可修改名称或开启覆盖。`,
                            `"${trimmedName}" already exists. Rename or enable overwrite.`,
                          )}
                    </span>
                    {intakeState.kind !== "score-conflict" && (
                      <label className="wb-form-check">
                        <Switch
                          checked={intakeState.overwrite}
                          onCheckedChange={(checked) =>
                            setIntakeState((prev) => (prev ? { ...prev, overwrite: checked } : prev))
                          }
                        />
                        {tPair(lang, "覆盖同名曲目", "Overwrite existing song")}
                      </label>
                    )}
                  </div>
                )}
              </>
            )}
          </ModalDialog>
        );
      })()}

      {modal === "fullScore" && song && (
        <FullScoreModal lang={lang} songName={song.name} onClose={() => setModal(null)} />
      )}

      {modal === "draft" && !song && (
        <DraftModal lang={lang} locale={languagePref === "system" ? navigator.language : languagePref}
          onClose={() => setModal(null)}
          onStopPreview={stopDraftPreview}
          onPreview={(preview, onTick) => {
            void audioRef.current?.start(preview, 0, 0, onTick ?? (() => {}), 0);
          }}
          onCreated={(name) => {
            setModal(null);
            void refreshLibrary().then(() => loadSongByName(name));
          }} />
      )}
      {modal === "offset" && song && songBarTiming && (() => {
        const bar = Math.max(0, Math.min(song.total - 1, selectedCell?.bar ?? cursorPos?.bar ?? 0));
        return <BackingOffsetModal lang={lang} song={song} bar={bar} starts={songBarTiming.starts} cells={songBarTiming.cells}
          loadAudio={loadBackingWaveform}
          onAutoAlignTempo={async () => {
            const res = await studioApi.autoTempoMap(song.name, false);
            mutateSong((current) => ({ ...current, barBpm: res.barBpm }));
            return {
              segmentsCount: res.segments.length,
              beforeMaxDriftMs: res.beforeMaxDriftMs,
              afterMaxDriftMs: res.afterMaxDriftMs,
            };
          }}
          onApply={(offsetMs, sourceTempo) => mutateSong((current) => (
            current.offsetMs === offsetMs && JSON.stringify(current.sourceTempo) === JSON.stringify(sourceTempo)
              ? current : { ...current, offsetMs, sourceTempo }
          ))} onClose={() => setModal(null)} />;
      })()}
      {modal === "practice" && song && (
        <PracticeModal lang={lang} song={song} practice={practice} songs={songs}
          onBpmChange={(bpm) => mutateSong((current) => ({ ...current, bpm }))}
          onApply={(options, loopRange) => {
            controlPlayback("pause");
            setPractice(options);
            mutateSong((current) => current.loopRange?.[0] === loopRange?.[0] && current.loopRange?.[1] === loopRange?.[1]
              ? current : { ...current, loopRange });
          }}
          onClose={() => setModal(null)} />
      )}
      {modal === "performance" && song && (
        <PerformanceModal
          lang={lang}
          song={song}
          naturalSpacing={naturalSpacing}
          hasNoDrumsStem={hasNoDrumsStem}
          bgmStem={bgmStem}
          separatingStem={separatingNoDrums}
          onBgmStemChange={(next) => void handleSelectBgmStem(next)}
          countInActive={Boolean((practice.countIn ?? 0) > 0)}
          metronomeActive={Boolean(practice.metronome)}
          onToggleCountIn={() =>
            setPractice((prev) => ({ ...prev, countIn: (prev.countIn ?? 0) > 0 ? 0 : 1 }))
          }
          onToggleMetronome={() =>
            setPractice((prev) => ({ ...prev, metronome: !prev.metronome }))
          }
          mix={{ rate: playRate, drumVolume: drumVol, backingVolume: bgmVol, kit: drumKit, variants: drumVariants, drumMix }}
          cursorStep={cursorStep}
          initialBar={playback.playing ? playback.barIndex : (cursorPos?.bar ?? selectedCell?.bar)}
          initialCell={playback.playing ? playback.cellIndex : (cursorPos?.cell ?? selectedCell?.cell)}
          onSystemBreakChange={toggleSystemBreakAt}
          onMetadataChange={(field, value) => mutateSong((current) => ({ ...current, [field]: value }))}
          playback={playback}
          readPlaybackTime={readPlaybackTime}
          onPlayback={controlPlayback}
          onDrumVolChange={setDrumVol}
          onBgmVolChange={setBgmVol}
          onClose={() => setModal(null)}
        />
      )}

      {showLanReceive && (
        <ModalDialog
          id="lanReceiveModal"
          open
          onOpenChange={(next) => { if (!next) setLanShare(null); }}
          title={tPair(lang, "接收局域网鼓谱", "Receive LAN score")}
          closeLabel={tPair(lang, "关闭", "Close")}
          footer={
            <>
              <Button onClick={() => setLanShare(null)}>
                {tPair(lang, "停止接收", "Stop receiving")}
              </Button>
              {lanOffer && (
                <>
                  <Button disabled={lanReceiving} onClick={() => void handleRespondLanOffer(lanOffer.id, false)}>
                    {tPair(lang, "拒绝", "Decline")}
                  </Button>
                  <Button variant="primary" disabled={lanReceiving} onClick={() => void handleRespondLanOffer(lanOffer.id, true)}>
                    {lanReceiving && <Loader2 size={14} className="spin" aria-hidden="true" />}
                    {tPair(lang, "接收并导入", "Accept & Import")}
                  </Button>
                </>
              )}
            </>
          }
        >
          {lanOffer ? (
            <div className="wb-lan-offer-card">
              <Radio size={18} aria-hidden="true" />
              <div>
                <strong>{lanOffer.name}</strong>
                <p className="wb-note">
                  {tPair(
                    lang,
                    `来自设备「${lanOffer.sender}」 · ${(lanOffer.size / 1024).toFixed(1)} KB`,
                    `From "${lanOffer.sender}" · ${(lanOffer.size / 1024).toFixed(1)} KB`,
                  )}
                </p>
                <p className="wb-note">
                  {tPair(
                    lang,
                    "确认接收后将安全导入到本地曲库，不会覆盖同名现有乐曲。",
                    "Accepting imports the score into your library without overwriting existing songs.",
                  )}
                </p>
              </div>
            </div>
          ) : !lanReceiveError && (
            <p className="wb-note" role="status">
              {lanReceiveStatus?.listening
                ? tPair(lang, `等待同一局域网内的设备发送到「${lanReceiveStatus.deviceName || "Drumaio Studio"}」…`,
                    `Waiting for a device on the local network to send to “${lanReceiveStatus.deviceName || "Drumaio Studio"}”…`)
                : tPair(lang, "正在启动局域网接收…", "Starting LAN receive…")}
            </p>
          )}
          {(lanReceiveError || lanReceiveStatus?.error) && (
            <p className="wb-note is-error" role="alert">{lanReceiveError || lanReceiveStatus?.error}</p>
          )}
        </ModalDialog>
      )}

      {lanSendSong && (
        <ModalDialog
          id="lanBroadcastModal"
          open
          onOpenChange={(next) => { if (!next) setLanShare(null); }}
          title={tPair(lang, "分享到局域网", "Share on LAN")}
          closeLabel={tPair(lang, "关闭", "Close")}
          footer={
            <>
              <Button onClick={() => setLanShare(null)}>
                {lanBroadcastActive
                  ? tPair(lang, "取消发送", "Cancel")
                  : tPair(lang, "关闭", "Close")}
              </Button>
              {lanSendNeedsConfirm && !lanSendStarted && (
                <Button
                  id="lanBroadcastSendBtn"
                  variant="primary"
                  onClick={() => {
                    setLanSendError("");
                    setLanSendStarted(true);
                  }}
                >
                  {tPair(lang, "开始发送", "Start Send")}
                </Button>
              )}
            </>
          }
        >
          {lanSendNeedsConfirm && !lanSendStarted ? (
            <div className="wb-lan-compat-option">
              <p className="wb-note">
                {tPair(
                  lang,
                  "当前鼓谱使用 Shuffle 律动。旧版 Drummer 移动端暂不支持 grooveFeel，开启下方开关可无损展开为连音副本发送（本地源谱保持不变）。",
                  "This score uses Shuffle feel. Current Drummer mobile does not interpret grooveFeel yet; expand a lossless tuplet copy before sending (the local source score stays unchanged).",
                )}
              </p>
              <label className="wb-check-row" htmlFor="lanExpandShuffle">
                <Switch
                  id="lanExpandShuffle"
                  checked={lanExpandShuffle}
                  onCheckedChange={setLanExpandShuffle}
                />
                <span>
                  {tPair(
                    lang,
                    "兼容旧版 Drummer（将 Shuffle 展开为连音）",
                    "Compat mode for Drummer (expand shuffle to tuplets)",
                  )}
                </span>
              </label>
            </div>
          ) : lanSendError ? <p className="wb-note is-error" role="alert">{lanSendError}</p>
            : !lanBroadcast ? <p className="wb-note" role="status">{tPair(lang, "正在准备发送…", "Preparing LAN transfer…")}</p>
            : <>
          <p className="wb-note">
            {lanBroadcast.state === "searching"
              ? tPair(
                  lang,
                  "正在搜索同一局域网内处于接收等待的 Drumaio / Drummer 设备…",
                  "Searching for listening Drumaio / Drummer devices on the local network…",
                )
              : lanBroadcast.state === "sending"
                ? tPair(lang, "等待对方确认或传输完成…", "Waiting for confirmation or transfer to finish…")
              : lanBroadcast.state === "done"
                ? tPair(
                    lang,
                    `发送完成：成功 ${lanBroadcast.sent} 台${lanBroadcast.failed > 0 ? `，未完成 ${lanBroadcast.failed} 台` : ""}。`,
                    `Completed: ${lanBroadcast.sent} sent${lanBroadcast.failed > 0 ? `, ${lanBroadcast.failed} failed/declined` : ""}.`,
                  )
                : lanBroadcast.state === "cancelled"
                  ? tPair(lang, "已取消局域网发送。", "LAN broadcast cancelled.")
                  : lanBroadcast.error || tPair(lang, "局域网发送失败。", "LAN broadcast failed.")}
          </p>
          {lanBroadcast.peers.length === 0 ? (
            <p className="wb-note">
              {lanBroadcast.state === "searching"
                ? tPair(lang, "等待设备响应…", "Waiting for devices…")
                : tPair(
                    lang,
                    "请确认两台设备在同一网络，对方已点「接收局域网鼓谱」。",
                    "Make sure both devices are on the same network and the recipient has started LAN receive.",
                  )}
            </p>
          ) : (
            <div className="wb-lan-peer-list">
              {lanBroadcast.peers.map((peer) => (
                <div key={peer.id} className="wb-lan-peer-row">
                  <span>{peer.name}</span>
                  <Badge
                    variant={
                      peer.status === "done"
                        ? "ok"
                        : peer.status === "rejected" || peer.status === "error"
                          ? "warn"
                          : "default"
                    }
                  >
                    {peer.status === "connecting"
                      ? tPair(lang, "连接中", "Connecting")
                      : peer.status === "waiting"
                        ? tPair(lang, "等待对方确认", "Waiting consent")
                        : peer.status === "sending"
                          ? tPair(lang, "传输中", "Sending")
                          : peer.status === "done"
                            ? tPair(lang, "已接收", "Sent")
                            : peer.status === "rejected"
                              ? tPair(lang, "已拒绝", "Declined")
                              : peer.error || tPair(lang, "失败", "Failed")}
                  </Badge>
                </div>
              ))}
            </div>
          )}
          </>}
        </ModalDialog>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}

      <CommandPalette
        open={commandPaletteOpen}
        lang={lang}
        songs={songs}
        totalBars={song?.total ?? 0}
        currentSongName={song?.name ?? null}
        onClose={() => setCommandPaletteOpen(false)}
        onSelectSong={(name) => void loadSongByName(name)}
        onJumpToBar={jumpToBar}
        actions={commandPaletteActions}
      />

      <ShortcutsModal
        open={shortcutsOpen}
        lang={lang}
        onClose={() => setShortcutsOpen(false)}
        onStartTour={handleStartOnboardingTour}
      />

      <OnboardingTour
        open={onboardingOpen}
        lang={lang}
        steps={ONBOARDING_STEPS}
        stepIndex={onboardingStep}
        isDemoScore={isTutorialDemoSong(song)}
        onStepChange={applyOnboardingStepEffects}
        onSkip={handleCloseOnboardingTour}
        onFinish={handleCloseOnboardingTour}
      />

      {dragActive && (
        <div className="wb-drop-overlay">
          <div className="wb-drop-box">{tr(lang, "dropHint")}</div>
        </div>
      )}

      {confirmDialog && (
        <ModalDialog
          id="confirmActionModal"
          open
          onOpenChange={(next) => {
            if (!next) resolveConfirm(false);
          }}
          title={confirmDialog.title}
          closeLabel={tr(lang, "close")}
          footer={
            <>
              <Button autoFocus={Boolean(confirmDialog.danger)} onClick={() => resolveConfirm(false)}>
                {confirmDialog.cancelLabel}
              </Button>
              <Button
                id="confirmActionOk"
                variant={confirmDialog.danger ? "danger" : "primary"}
                onClick={() => resolveConfirm(true)}
              >
                {confirmDialog.confirmLabel}
              </Button>
            </>
          }
        >
          <p className="wb-note" style={{ whiteSpace: "pre-wrap" }}>
            {confirmDialog.message}
          </p>
        </ModalDialog>
      )}

      <footer className="wb-statusbar no-print" id="workbenchStatusBar">
        <div className="wb-statusbar-left">
          {/* System status area (like an OS status bar): one LED for the app's state, the key
              facts that are always worth seeing, and the current progress / result / failure. */}
          <span
            className={`wb-hud-dot ${statusError ? "error" : busyCount > 0 || saving ? "busy" : playback.playing ? "live" : ""}`}
            aria-hidden="true"
          />
          {(() => {
            const hudSongText = song
              ? `${song.name} (${meterLabel(song.meter)} · ${song.bpm} BPM)`
              : tr(lang, "statusReady");
            return (
              <span className="wb-hud-song" title={hudSongText}>
                {hudSongText}
              </span>
            );
          })()}
          {dirty && (
            <span className="wb-hud-dirty" title={tr(lang, "unsaved")}>
              {tr(lang, "unsaved")}
            </span>
          )}
          {song && (
            <>
              <span className="wb-hud-sep">│</span>
              <span className="wb-bar-jump">
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={tPair(lang, "上一小节", "Previous bar")}
                  title="["
                  disabled={(selectedCell?.bar ?? cursorPos?.bar ?? 0) <= 0}
                  onClick={() => jumpToBar((selectedCell?.bar ?? cursorPos?.bar ?? 0) - 1)}
                >
                  <ChevronLeft size={11} aria-hidden="true" />
                </Button>
                <Input
                  id="barJumpInput"
                  type="text"
                  uiSize="xs"
                  mono
                  inputMode="numeric"
                  value={barJumpDraft}
                  placeholder={`#${(selectedCell?.bar ?? cursorPos?.bar ?? 0) + 1}/${song.total}`}
                  aria-label={tr(lang, "barJumpPlaceholder")}
                  title={tPair(lang, "输入小节号并回车跳转", "Type bar number and press Enter")}
                  onChange={(e) => setBarJumpDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === "Enter") {
                      const n = parseInt(barJumpDraft, 10);
                      if (Number.isFinite(n) && n >= 1) {
                        jumpToBar(n - 1);
                        setBarJumpDraft("");
                        e.currentTarget.blur();
                      }
                    } else if (e.key === "Escape") {
                      setBarJumpDraft("");
                      (e.currentTarget as HTMLInputElement).blur();
                    }
                  }}
                />
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={tPair(lang, "下一小节", "Next bar")}
                  title="]"
                  disabled={(selectedCell?.bar ?? cursorPos?.bar ?? 0) >= song.total - 1}
                  onClick={() => jumpToBar((selectedCell?.bar ?? cursorPos?.bar ?? -1) + 1)}
                >
                  <ChevronRight size={11} aria-hidden="true" />
                </Button>
              </span>
            </>
          )}
          {selectionLabel && <span className="wb-hud-sep">│</span>}
          {selectionLabel && (
            <button
              type="button"
              className="wb-hud-focus"
              title={tPair(lang, "点击快速滚动定位到当前位置", "Click to scroll to this position")}
              onClick={handleFocusJump}
            >
              {selectionLabel}
            </button>
          )}
          {/* Always mounted: an aria-live region that appears at the same moment as its first
              message is often not announced, so the region exists even while idle. */}
          {(statusText || statusError) && <span className="wb-hud-sep" aria-hidden="true">│</span>}
          <span
            className="wb-hud-status"
            role="status"
            aria-live="polite"
            data-kind={statusError ? "error" : busyCount > 0 || saving ? "busy" : "info"}
            title={statusText || undefined}
          >
            {statusError && <AlertTriangle size={11} aria-hidden="true" />}
            {statusText}
          </span>
        </div>
        <div className="wb-statusbar-right">
          <button type="button" className="wb-status-btn" onClick={() => setCommandPaletteOpen(true)}>
            <Kbd>Ctrl+K</Kbd> {tr(lang, "commandPalette")}
          </button>
          <button type="button" className="wb-status-btn" onClick={() => setShortcutsOpen(true)}>
            <Kbd>?</Kbd> {tr(lang, "shortcutsTitle")}
          </button>
        </div>
      </footer>
        </div>
      </PortalContainerProvider>
    </TooltipProvider>
  );
};
