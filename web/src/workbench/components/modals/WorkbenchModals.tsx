import React, { useEffect, useRef, useState } from "react";
import { Archive, Cpu, FileText, Mic, Palette, Play, RefreshCw, RotateCcw, Undo2, Upload, Volume2 } from "lucide-react";
import {
  ALL_DRUMS,
  DRUM_KIT_LABELS,
  DRUM_KITS,
  isDrumKitId,
  type DrumKitId,
} from "../../../drummer-shared/types/pattern";
import {
  DRUM_COLOR_LABELS,
  DRUM_COLOR_PALETTE,
  DRUM_VOLUME_DEFAULT,
  DRUM_VOLUME_MAX,
  DRUM_VOLUME_MIN,
  DRUM_VOLUME_STEP,
  getDrumColor,
  getDrumColorIndex,
  getDrumVolumePercent,
  updateDrumMixEntry,
  type DrumMixMap,
} from "../../../drummer-shared/domain/drumMix";
import { themes } from "../../../drummer-shared/styles/themes";
import type { CursorStepMode } from "../../../drummer-shared/utils/cursor";
import {
  getDesktopBridge,
  type AISettings,
  type PdfImportMode,
  type UpdateState,
  type VideoImportMode,
} from "../../api/desktopBridge";
import {
  studioApi,
  type AIAnalyzeStrategy,
  type AISamplingMeta,
  type LibraryRestorePreview,
  type SongPayload,
  type SoundVariantEntry,
} from "../../api/client";
import {
  DRUMMER_LANGUAGE_OPTIONS,
  localizedDrumKit,
  normalizeLanguagePreference,
  resolveUiLang,
  tPair,
  tr,
  type Lang,
  type LanguagePreference,
} from "../../i18n";
import { Badge, Button, Input, ModalDialog, Slider, Switch, UiTooltip } from "../../ui";
import { WheelSelect } from "../WheelSelect";
import { CliModelPicker } from "../CliModelPicker";
import { ACCEPTED_MEDIA_AND_SCORE_FILES } from "../ImportHub";
import type { BarsPerRowMode } from "../EditorToolbar";
import type {
  AgentCliPreset,
  AgentPublicSettings,
  AgentSettingsPatch,
  DetectedLocalCli,
} from "../../ui-overlay/types";
import {
  AI_CLI_PRESETS,
  formatCliEngineSummary,
  formatCliPresetLabel,
  isLocalCliConfigured,
  resolveEffectiveAIProvider,
  resolvePreferredCliPreset,
  type AIProviderMode,
} from "../../utils/aiConfig";
import { LibraryBackupPanel } from "./LibraryBackupModal";
import { SampleRecorder } from "./SampleRecorder";

/* ---------- AI Endpoint Settings Modal ---------- */
export const AISettingsModal: React.FC<{
  lang: Lang;
  settings: AISettings;
  onSave: (next: AISettings) => void;
  onClose: () => void;
}> = ({ lang, settings, onSave, onClose }) => {
  const [endpoint, setEndpoint] = useState(settings.endpoint);
  const [model, setModel] = useState(settings.model);
  const [key, setKey] = useState(settings.key);
  const [persist, setPersist] = useState(true);
  const [error, setError] = useState("");

  const handleSave = async () => {
    setError("");
    try {
      const url = new URL(endpoint.trim());
      if (!["https:", "http:"].includes(url.protocol)) {
        throw new Error(tPair(lang, "需要 HTTP(S) 接口地址", "HTTP(S) endpoint required"));
      }
      const next: AISettings = { endpoint: url.href, model: model.trim(), key };
      if (!next.model) throw new Error(tPair(lang, "请填写模型名称", "Model name required"));
      if (persist) {
        const bridge = getDesktopBridge();
        if (!bridge?.writeAISettings) {
          throw new Error(
            tPair(
              lang,
              "请在桌面应用中保存密钥；浏览器模式可取消勾选仅本次会话使用。",
              "Use the desktop app to save a key; uncheck for session-only browser testing.",
            ),
          );
        }
        await bridge.writeAISettings(next);
      }
      onSave(next);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <ModalDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={tPair(lang, "AI 端点设置", "AI Endpoint Settings")}
      closeLabel={tr(lang, "close")}
      footer={
        <>
          <Button onClick={onClose}>{tr(lang, "cancel")}</Button>
          <Button variant="primary" onClick={() => void handleSave()}>
            {tr(lang, "save")}
          </Button>
        </>
      }
    >
      <p className="wb-note">
        {tPair(
          lang,
          "填写兼容 Chat Completions 的完整接口地址。密钥由系统加密保存在本机，不会写入鼓谱文件。",
          "Enter the complete Chat Completions endpoint URL. Keys are encrypted by the OS and never written into score documents.",
        )}
      </p>
      <label className="wb-form-label">
        Endpoint URL
        <Input
          type="url"
          placeholder="https://example.com/v1/chat/completions"
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
        />
      </label>
      <label className="wb-form-label">
        Model
        <Input
          type="text"
          placeholder="vision-model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
        />
      </label>
      <label className="wb-form-label">
        API Key
        <Input
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      <label className="wb-form-check">
        <input
          type="checkbox"
          checked={persist}
          onChange={(e) => setPersist(e.target.checked)}
        />
        {tPair(lang, "使用系统加密保存密钥", "Save key with OS encryption")}
      </label>
      {error && <p className="wb-error">{error}</p>}
    </ModalDialog>
  );
};

/* ---------- AI Analysis & Candidate Import Modal ---------- */
const AI_VISUAL_EXT_RE = /\.(jpg|jpeg|png|webp|pdf|mp4|mov|mkv|webm|avi)$/i;

export const AIImportModal: React.FC<{
  lang: Lang;
  settings: AISettings;
  aiProvider?: AIProviderMode | null;
  agentSettings?: AgentPublicSettings | null;
  detectedClis?: DetectedLocalCli[];
  initialFile?: File | null;
  initialScoreName?: string;
  initialSourceSong?: string | null;
  initialForceVision?: boolean;
  onBusyChange: (delta: number) => void;
  onImported: (name: string) => Promise<void>;
  onOMRStarted?: (name: string) => void;
  onSwitchToLocalOMR?: (file: File, name: string) => Promise<void> | void;
  onSwitchToLocalADT?: (file: File, name: string) => Promise<void> | void;
  onSaveSettings?: (next: AISettings) => void;
  onOpenAISettings?: () => void;
  onSaveAIProvider?: (next: AIProviderMode) => void;
  onSaveCliSettings?: (
    patch: Pick<AgentSettingsPatch, "provider" | "cliPreset" | "cliCommand" | "cliArgs" | "cliModel" | "cliEffort">,
  ) => Promise<AgentPublicSettings | void>;
  onRefreshClis?: () => Promise<DetectedLocalCli[] | void>;
  onClose: () => void;
}> = ({
  lang,
  settings,
  aiProvider = null,
  agentSettings = null,
  detectedClis = [],
  initialFile = null,
  initialScoreName,
  initialSourceSong = null,
  initialForceVision = false,
  onBusyChange,
  onImported,
  onOMRStarted,
  onSwitchToLocalOMR,
  onSwitchToLocalADT,
  onSaveSettings,
  onOpenAISettings,
  onSaveAIProvider,
  onSaveCliSettings,
  onRefreshClis,
  onClose,
}) => {
  const effectiveProvider = resolveEffectiveAIProvider({
    preferredProvider: aiProvider,
    aiSettings: settings,
    agentSettings,
    detectedClis,
  });
  const effectiveCliPreset = resolvePreferredCliPreset(agentSettings, detectedClis);
  const isApiConfigured = Boolean(settings.endpoint.trim() && settings.model.trim());
  const isCliConfigured = isLocalCliConfigured(agentSettings, detectedClis);
  const isConfigured = effectiveProvider === "local-cli" ? isCliConfigured : isApiConfigured;

  const [providerDraft, setProviderDraft] = useState<AIProviderMode>(effectiveProvider);
  const [editingConfig, setEditingConfig] = useState(!isConfigured);
  const [endpointDraft, setEndpointDraft] = useState(settings.endpoint);
  const [modelDraft, setModelDraft] = useState(settings.model);
  const [keyDraft, setKeyDraft] = useState(settings.key);
  const [persistKey, setPersistKey] = useState(true);
  const [cliPresetDraft, setCliPresetDraft] = useState<AgentCliPreset>(effectiveCliPreset);
  const [cliCommandDraft, setCliCommandDraft] = useState(agentSettings?.cliCommand ?? "");
  const [cliArgsDraft, setCliArgsDraft] = useState(agentSettings?.cliArgs ?? "");
  const [cliModelDraft, setCliModelDraft] = useState(agentSettings?.cliModel ?? "");
  const [cliEffortDraft, setCliEffortDraft] = useState(agentSettings?.cliEffort ?? "");
  const [cliAdvancedOpen, setCliAdvancedOpen] = useState(effectiveCliPreset === "custom");
  const [cliScanning, setCliScanning] = useState(false);
  const [configError, setConfigError] = useState("");

  const [scoreName, setScoreName] = useState(() =>
    initialScoreName ??
    (initialFile ? initialFile.name.replace(/\.[^.]+$/, "") : initialSourceSong ?? ""),
  );
  const [file, setFile] = useState<File | null>(initialFile);
  const [sourceSong, setSourceSong] = useState<string | null>(initialSourceSong ?? null);
  const [aiStrategy, setAiStrategy] = useState<AIAnalyzeStrategy>(() =>
    initialForceVision ? "vision" : "auto",
  );
  const [engineSuggestion, setEngineSuggestion] = useState<{ kind: "omr" | "adt"; name: string; reason: string } | null>(null);
  const [lastStrategy, setLastStrategy] = useState<string | null>(null);
  const [lastSampling, setLastSampling] = useState<AISamplingMeta | null>(null);
  const [lastHasAudio, setLastHasAudio] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [resultText, setResultText] = useState("");
  const [running, setRunning] = useState(false);
  const analyzeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      analyzeAbortRef.current?.abort();
      analyzeAbortRef.current = null;
    };
  }, []);

  const handleClose = () => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    onClose();
  };

  const handleCancelAnalyze = () => {
    if (!analyzeAbortRef.current) return;
    analyzeAbortRef.current.abort();
    analyzeAbortRef.current = null;
    setRunning(false);
    setResultText(tPair(lang, "已取消 AI 识谱分析", "AI analysis cancelled"));
  };

  useEffect(() => {
    setEndpointDraft(settings.endpoint);
    setModelDraft(settings.model);
    setKeyDraft(settings.key);
    if (effectiveProvider === "api" && settings.endpoint.trim() && settings.model.trim()) {
      setEditingConfig(false);
    }
  }, [effectiveProvider, settings.endpoint, settings.model, settings.key]);

  useEffect(() => {
    if (!agentSettings) return;
    setCliPresetDraft(resolvePreferredCliPreset(agentSettings, detectedClis));
    setCliCommandDraft(agentSettings.cliCommand);
    setCliArgsDraft(agentSettings.cliArgs);
    setCliModelDraft(agentSettings.cliModel ?? "");
    setCliEffortDraft(agentSettings.cliEffort ?? "");
    if (effectiveProvider === "local-cli" && isLocalCliConfigured(agentSettings, detectedClis)) {
      setEditingConfig(false);
    }
  }, [agentSettings, detectedClis, effectiveProvider]);

  useEffect(() => {
    setProviderDraft(effectiveProvider);
  }, [effectiveProvider]);

  useEffect(() => {
    if (!initialFile) return;
    setFile(initialFile);
    setSourceSong(null);
    setScoreName(initialScoreName ?? initialFile.name.replace(/\.[^.]+$/, ""));
    setToken(null);
    setEngineSuggestion(null);
    setLastStrategy(null);
    setLastSampling(null);
    setLastHasAudio(false);
    setResultText("");
  }, [initialFile, initialScoreName]);

  useEffect(() => {
    if (!initialSourceSong) return;
    setSourceSong(initialSourceSong);
    setFile(null);
    setScoreName(initialScoreName ?? initialSourceSong);
    setToken(null);
    setEngineSuggestion(null);
    setLastStrategy(null);
    setLastSampling(null);
    setLastHasAudio(false);
    setResultText("");
  }, [initialSourceSong, initialScoreName]);

  const isVisualFile = !file || AI_VISUAL_EXT_RE.test(file.name);

  const handleRefreshLocalClis = async () => {
    if (!onRefreshClis) return;
    setCliScanning(true);
    setConfigError("");
    try {
      await onRefreshClis();
    } catch (e) {
      setConfigError(e instanceof Error ? e.message : String(e));
    } finally {
      setCliScanning(false);
    }
  };

  const handleSaveConfig = async () => {
    setConfigError("");
    try {
      if (providerDraft === "local-cli") {
        const trimmedCmd = cliCommandDraft.trim();
        const isInstalled = detectedClis.some((c) => c.id === cliPresetDraft && c.available);
        if (cliPresetDraft === "custom" && !trimmedCmd) {
          throw new Error(tPair(lang, "请填写自定义 CLI 命令或路径", "Enter a custom CLI command or path"));
        }
        if (cliPresetDraft !== "custom" && !isInstalled && !trimmedCmd) {
          throw new Error(
            tPair(
              lang,
              `未检测到 ${formatCliPresetLabel(cliPresetDraft, lang)}，请先安装或填写自定义命令路径`,
              `${formatCliPresetLabel(cliPresetDraft, lang)} was not detected; install it or enter a custom command path`,
            ),
          );
        }
        const patch: Pick<AgentSettingsPatch, "provider" | "cliPreset" | "cliCommand" | "cliArgs" | "cliModel" | "cliEffort"> = {
          cliPreset: cliPresetDraft,
          cliCommand: trimmedCmd,
          cliArgs: cliArgsDraft,
          cliModel: cliModelDraft.trim(),
          cliEffort: cliEffortDraft,
          ...(agentSettings?.provider !== "openai-compatible" && agentSettings?.provider !== "external-mcp"
            ? { provider: "local-cli" as const }
            : {}),
        };
        if (onSaveCliSettings) {
          await onSaveCliSettings(patch);
        } else {
          const bridge = getDesktopBridge();
          if (bridge?.writeAgentSettings) {
            await bridge.writeAgentSettings(patch);
          } else {
            await studioApi.saveAICliConfig(patch);
          }
        }
        onSaveAIProvider?.("local-cli");
        setEditingConfig(false);
        return;
      }

      const url = new URL(endpointDraft.trim());
      if (!["https:", "http:"].includes(url.protocol)) {
        throw new Error(tPair(lang, "需要 HTTP(S) 接口地址", "HTTP(S) endpoint required"));
      }
      const next: AISettings = { endpoint: url.href, model: modelDraft.trim(), key: keyDraft };
      if (!next.model) throw new Error(tPair(lang, "请填写模型名称", "Model name required"));
      if (persistKey) {
        const bridge = getDesktopBridge();
        if (!bridge?.writeAISettings) {
          throw new Error(
            tPair(
              lang,
              "请在桌面应用中保存密钥；浏览器模式可关闭“系统加密保存”开关仅本次会话使用。",
              "Use the desktop app to save a key; turn off OS encryption for session-only browser testing.",
            ),
          );
        }
        await bridge.writeAISettings(next);
      }
      onSaveSettings?.(next);
      onSaveAIProvider?.("api");
      setEditingConfig(false);
    } catch (e) {
      setConfigError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleAnalyze = async (overrideStrategy?: AIAnalyzeStrategy) => {
    if (!file && !sourceSong) {
      setResultText(tPair(lang, "请选择来源文件", "Choose a source file"));
      return;
    }
    const useLocalCli = effectiveProvider === "local-cli";
    if (useLocalCli) {
      if (!isCliConfigured) {
        setEditingConfig(true);
        setProviderDraft("local-cli");
        setConfigError(tPair(lang, "请先选择已安装的本地 CLI", "Choose an installed local CLI first"));
        return;
      }
    } else if (!settings.endpoint || !settings.model) {
      setEditingConfig(true);
      setProviderDraft("api");
      setConfigError(tPair(lang, "请先配置 AI 端点和模型", "Configure an AI endpoint and model first"));
      return;
    }
    const effectiveStrategy: AIAnalyzeStrategy =
      overrideStrategy ??
      (!isVisualFile && aiStrategy === "vision" ? "auto" : aiStrategy);
    if (overrideStrategy) setAiStrategy(overrideStrategy);
    analyzeAbortRef.current?.abort();
    const ctrl = new AbortController();
    analyzeAbortRef.current = ctrl;
    setToken(null);
    setEngineSuggestion(null);
    setLastStrategy(null);
    setLastSampling(null);
    setLastHasAudio(false);
    setRunning(true);
    onBusyChange(1);
    const activeTargetLabel = useLocalCli
      ? formatCliEngineSummary(effectiveCliPreset, agentSettings?.cliModel, agentSettings?.cliEffort, lang)
      : settings.model;
    setResultText(
      effectiveStrategy === "suggest"
        ? tPair(lang, `正在由 ${activeTargetLabel} 评估策略（未经你确认不会切换引擎）…`, `Asking ${activeTargetLabel} to evaluate strategy (nothing switches without your confirmation)…`)
        : effectiveStrategy === "auto" || effectiveStrategy === "agent"
          ? tPair(lang, `正在由 ${activeTargetLabel} 自主判断并处理文件…`, `Letting ${activeTargetLabel} decide how to process this file…`)
          : sourceSong && !file
            ? tPair(lang, `正在由 ${activeTargetLabel} 重新识谱，请稍候…`, `Re-analyzing stored source with ${activeTargetLabel}…`)
            : tPair(lang, `正在由 ${activeTargetLabel} 直接识谱，请稍候…`, `Analyzing directly with ${activeTargetLabel}…`),
    );
    try {
      const sameCliPreset = effectiveCliPreset === agentSettings?.cliPreset;
      const cliCommand = sameCliPreset ? (agentSettings?.cliCommand ?? "") : "";
      const cliArgs = sameCliPreset ? (agentSettings?.cliArgs ?? "") : "";
      const cliModel = sameCliPreset ? (agentSettings?.cliModel ?? "") : "";
      const cliEffort = sameCliPreset ? (agentSettings?.cliEffort ?? "") : "";
      const val = file
        ? await studioApi.analyzeAI(
            file,
            useLocalCli ? "" : settings.endpoint,
            useLocalCli ? "" : settings.model,
            useLocalCli ? "" : settings.key,
            scoreName.trim(),
            effectiveStrategy,
            useLocalCli
              ? {
                  signal: ctrl.signal,
                  provider: "local-cli",
                  cliPreset: effectiveCliPreset,
                  cliCommand,
                  cliArgs,
                  cliModel,
                  cliEffort,
                }
              : { signal: ctrl.signal },
          )
        : await studioApi.analyzeExistingSourceAI(
            sourceSong!,
            useLocalCli ? "" : settings.endpoint,
            useLocalCli ? "" : settings.model,
            useLocalCli ? "" : settings.key,
            scoreName.trim(),
            useLocalCli
              ? {
                  signal: ctrl.signal,
                  strategy: effectiveStrategy,
                  provider: "local-cli",
                  cliPreset: effectiveCliPreset,
                  cliCommand,
                  cliArgs,
                  cliModel,
                  cliEffort,
                }
              : { signal: ctrl.signal, strategy: effectiveStrategy },
          );
      if (ctrl.signal.aborted) return;
      if (val.strategy === "omr_suggested" || val.strategy === "adt_suggested") {
        const isAdt = val.strategy === "adt_suggested";
        setEngineSuggestion({
          kind: isAdt ? "adt" : "omr",
          name: val.name || scoreName.trim() || (file?.name || sourceSong || "").replace(/\.[^.]+$/, ""),
          reason:
            val.reason ||
            (isAdt
              ? tPair(
                  lang,
                  "检测到纯音频或演奏视频，本地神经网络 ADT 听音扒鼓更适合此文件。",
                  "Detected audio or live performance content; local neural ADT is better suited for this file.",
                )
              : tPair(
                  lang,
                  "检测到清晰的电脑排版鼓谱，本地规则 OMR 可能更省费用且保留逐小节原图。",
                  "Detected a crisp engraved drum sheet; local rule-based OMR may save tokens and preserve bar images.",
                )),
        });
        setResultText("");
        return;
      }
      if (val.strategy === "omr" && val.name) {
        onOMRStarted?.(val.name);
        handleClose();
        return;
      }
      setToken(val.token || null);
      setLastStrategy(val.strategy || null);
      setLastSampling(val.sampling || null);
      setLastHasAudio(Boolean(val.hasAudio));
      if (!scoreName) setScoreName((file?.name || sourceSong || "").replace(/\.[^.]+$/, ""));
      const lines: string[] = [];
      if (val.reason) lines.push(val.reason, "");
      lines.push(
        `${val.bars ?? 0} ${tPair(lang, "小节", "bars")} · ${val.bpm ?? 120} BPM · ${val.events ?? 0} ${tPair(lang, "事件", "events")}`,
      );
      if (val.sampling && val.sampling.mode === "smart_dedup") {
        const distinct = val.sampling.distinctFrames ?? val.sampling.selectedFrames;
        const scanned = val.sampling.candidateFrames ?? distinct;
        lines.push(
          tPair(
            lang,
            `关键帧去重：${val.sampling.selectedFrames} / ${distinct} 个不同画面（共扫描 ${scanned} 帧）${val.sampling.truncated ? " · 已达 24 帧上限" : ""}`,
            `Smart keyframes: ${val.sampling.selectedFrames} / ${distinct} distinct views (${scanned} scanned)${val.sampling.truncated ? " · capped at 24 frames" : ""}`,
          ),
        );
      }
      if (val.hasAudio) {
        lines.push(tPair(lang, "已自动提取视频伴奏音频，导入后可直接回放对齐。", "Backing audio extracted automatically and will attach on import."));
      }
      lines.push(
        "",
        tPair(lang, "待人工复核", "Awaiting human review"),
        (val.warnings || []).join("\n") ||
          tPair(lang, "模型未报告疑点；仍需复核。", "No warnings reported; manual review is still required."),
      );
      setResultText(lines.join("\n"));
    } catch (e) {
      if (ctrl.signal.aborted || (e instanceof Error && e.name === "AbortError")) {
        setResultText(tPair(lang, "已取消 AI 识谱分析", "AI analysis cancelled"));
        return;
      }
      setResultText(e instanceof Error ? e.message : String(e));
    } finally {
      if (analyzeAbortRef.current === ctrl) {
        analyzeAbortRef.current = null;
      }
      setRunning(false);
      onBusyChange(-1);
    }
  };

  const handleImport = async () => {
    if (!token || !scoreName.trim()) {
      setResultText(tPair(lang, "请填写歌曲名称", "Enter a score name"));
      return;
    }
    const targetName = scoreName.trim();
    const shouldReplace = Boolean(sourceSong && !file && targetName === sourceSong);
    setRunning(true);
    onBusyChange(1);
    try {
      const res = shouldReplace
        ? await studioApi.importAICandidate(targetName, token, true)
        : await studioApi.importAICandidate(targetName, token);
      handleClose();
      await onImported(res.name);
    } catch (e) {
      setResultText(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
      onBusyChange(-1);
    }
  };

  const handleAdoptSuggestedEngine = async () => {
    if (!file || !engineSuggestion) return;
    const targetName = scoreName.trim() || engineSuggestion.name;
    const kind = engineSuggestion.kind;
    handleClose();
    if (kind === "adt") {
      await onSwitchToLocalADT?.(file, targetName);
    } else {
      await onSwitchToLocalOMR?.(file, targetName);
    }
  };

  const useSettingsRedirect = Boolean(onOpenAISettings);
  const showSetup = !isConfigured || (!useSettingsRedirect && editingConfig);

  return (
    <ModalDialog
      open
      id="aiImportModal"
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
      title={tPair(lang, "AI 扒谱", "AI Transcribe")}
      closeLabel={tr(lang, "close")}
      footer={
        showSetup ? (
          useSettingsRedirect ? (
            <>
              <Button onClick={handleClose}>{tr(lang, "cancel")}</Button>
              <Button variant="primary" onClick={() => onOpenAISettings?.()}>
                {tPair(lang, "前往 AI 设置", "Open AI Settings")}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={isConfigured ? () => setEditingConfig(false) : handleClose}>
                {tr(lang, "cancel")}
              </Button>
              <Button variant="primary" onClick={() => void handleSaveConfig()}>
                {tPair(lang, "保存并继续", "Save & Continue")}
              </Button>
            </>
          )
        ) : (
          <>
            {running ? (
              <Button id="aiCancelBtn" variant="danger" onClick={handleCancelAnalyze}>
                {tPair(lang, "取消分析", "Cancel Analysis")}
              </Button>
            ) : (
              <Button onClick={handleClose}>{tr(lang, "close")}</Button>
            )}
            <Button variant="primary" disabled={running} onClick={() => void handleAnalyze()}>
              {tr(lang, "analyze")}
            </Button>
            <Button variant="accent" disabled={!token || running} onClick={() => void handleImport()}>
              {tr(lang, "importCandidate")}
            </Button>
          </>
        )
      }
    >
      {showSetup ? (
        useSettingsRedirect ? (
          <div className="wb-ai-guide">
            <strong>{tPair(lang, "尚未配置 AI 模型", "AI Not Configured")}</strong>
            <p className="wb-note">
              {tPair(
                lang,
                "请先在「设置 → AI 设置」中选择本机 CLI 或填写 API 接口，保存后即可继续识别当前文件。",
                "Select a local CLI or configure an API endpoint in Settings → AI Settings to continue transcribing.",
              )}
            </p>
          </div>
        ) : (
          <>
            <div className="wb-ai-mode-row" role="tablist" aria-label={tPair(lang, "AI 接入方式", "AI Mode")}>
              <Button
                size="sm"
                variant={providerDraft === "local-cli" ? "toggle" : "default"}
                active={providerDraft === "local-cli"}
                onClick={() => {
                  setProviderDraft("local-cli");
                  setConfigError("");
                }}
              >
                {tPair(lang, "本地 CLI", "Local CLI")}
              </Button>
              <Button
                size="sm"
                variant={providerDraft === "api" ? "toggle" : "default"}
                active={providerDraft === "api"}
                onClick={() => {
                  setProviderDraft("api");
                  setConfigError("");
                }}
              >
                {tPair(lang, "API 接口", "API Endpoint")}
              </Button>
            </div>
            {providerDraft === "local-cli" ? (
              <>
                <div className="wb-ai-guide">
                  <strong>{tPair(lang, "本地 CLI", "Local CLI")}</strong>
                  <p className="wb-note">
                    {tPair(
                      lang,
                      "使用本机已安装的本地 CLI（如 Codex / Claude / Gemini / Antigravity）直接识谱，无需单独填写 API Key。识谱时会将渲染好的页面/关键帧放入临时目录供 CLI 查看，完成后自动清理。",
                      "Uses your locally installed CLI (Codex, Claude, Gemini, Antigravity, etc.) with no separate API key. Rendered pages/keyframes are placed in a temporary folder and deleted automatically afterwards.",
                    )}
                  </p>
                </div>
              <div className="wb-form-label">
                {tPair(lang, "本地 CLI 预设", "Local CLI Preset")}
                <div className="wb-ai-cli-picker-row">
                  <WheelSelect
                    id="aiCliPresetSelect"
                    ariaLabel={tPair(lang, "本地 CLI 预设", "Local CLI Preset")}
                    value={cliPresetDraft}
                    options={AI_CLI_PRESETS.map((preset) => {
                      const found = detectedClis.find((c) => c.id === preset);
                      const suffix =
                        preset === "custom"
                          ? ""
                          : found?.available
                            ? tPair(lang, "（已安装）", " (Installed)")
                            : tPair(lang, "（未检测）", " (Not found)");
                      return {
                        value: preset,
                        label: `${formatCliPresetLabel(preset, lang)}${suffix}`,
                      };
                    })}
                    onChange={(nextVal) => {
                      const nextPreset = nextVal as AgentCliPreset;
                      setCliPresetDraft(nextPreset);
                      setCliModelDraft("");
                      setCliEffortDraft("");
                      if (nextPreset === "custom") setCliAdvancedOpen(true);
                      setConfigError("");
                    }}
                  />
                  {onRefreshClis && (
                    <Button
                      size="sm"
                      disabled={cliScanning}
                      onClick={() => void handleRefreshLocalClis()}
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      {tPair(lang, "重新检测", "Rescan")}
                    </Button>
                  )}
                </div>
              </div>
              <CliModelPicker
                lang={lang}
                idPrefix="aiImportCli"
                preset={cliPresetDraft}
                command={cliCommandDraft}
                cliModel={cliModelDraft}
                cliEffort={cliEffortDraft}
                onChangeModel={setCliModelDraft}
                onChangeEffort={setCliEffortDraft}
              />
              {(cliPresetDraft === "custom" || cliAdvancedOpen) ? (
                <>
                  <label className="wb-form-label">
                    {tPair(lang, "命令或路径（可选）", "Command or Path (optional)")}
                    <Input
                      type="text"
                      placeholder={cliPresetDraft === "custom" ? "my-cli" : cliPresetDraft}
                      value={cliCommandDraft}
                      onChange={(e) => setCliCommandDraft(e.target.value)}
                    />
                  </label>
                  <label className="wb-form-label">
                    {tPair(lang, "自定义参数模板（可选）", "Custom Arguments (optional)")}
                    <Input
                      type="text"
                      placeholder="--img {{images}} -p {{prompt}}"
                      value={cliArgsDraft}
                      onChange={(e) => setCliArgsDraft(e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <Button size="xs" variant="ghost" onClick={() => setCliAdvancedOpen(true)}>
                  {tPair(lang, "高级：自定义命令 / 参数", "Advanced: custom command / args")}
                </Button>
              )}
              {configError && <p className="wb-error">{configError}</p>}
            </>
          ) : (
            <>
              <div className="wb-ai-guide">
                <strong>{tPair(lang, "使用说明", "How AI Transcribe Works")}</strong>
                <p className="wb-note">
                  {tPair(
                    lang,
                    "本地 OMR（规则引擎）和本地 ADT（音频听音）完全离线免费；配置支持视觉的大模型后，图片、PDF 和动态鼓谱视频均可直接由 AI 视觉识谱（视频自动去重关键帧并提取伴奏），绝不会未经你同意静默切换为规则 OMR。",
                    "Local OMR and local ADT run offline for free. Once you bind a vision-capable Chat Completions model, images, PDFs, and drum-sheet videos can be transcribed directly via AI Vision (with smart keyframe dedup and auto backing audio)—never silently switched to rule-based OMR.",
                  )}
                </p>
                <p className="wb-note">
                  {tPair(
                    lang,
                    "填写方法：填入完整的 Chat Completions 接口地址（如 https://api.openai.com/v1/chat/completions）、支持图片的模型名（如 gpt-4o）及 API Key。",
                    "Setup: enter your full Chat Completions Endpoint URL, a vision-capable Model name, and your API Key.",
                  )}
                </p>
              </div>
              <label className="wb-form-label">
                Endpoint URL
                <Input
                  type="url"
                  placeholder="https://api.openai.com/v1/chat/completions"
                  value={endpointDraft}
                  onChange={(e) => setEndpointDraft(e.target.value)}
                />
              </label>
              <label className="wb-form-label">
                Model
                <Input
                  type="text"
                  placeholder="gpt-4o"
                  value={modelDraft}
                  onChange={(e) => setModelDraft(e.target.value)}
                />
              </label>
              <label className="wb-form-label">
                API Key
                <Input
                  type="password"
                  autoComplete="off"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                />
              </label>
              <label className="wb-form-check">
                <Switch
                  checked={persistKey}
                  onCheckedChange={setPersistKey}
                />
                {tPair(lang, "使用系统加密保存密钥", "Save key with OS encryption")}
              </label>
              {configError && <p className="wb-error">{configError}</p>}
            </>
          )}
        </>
        )
      ) : (
        <>
          <div className="wb-toolbar-row" style={{ padding: 0, justifyContent: "space-between" }}>
            <span className="wb-ai-cli-meta wb-note">
              {effectiveProvider === "local-cli" ? (
                <>
                  {tPair(lang, "当前方式：", "Engine: ")}
                  <Badge variant="ok">
                    {formatCliEngineSummary(effectiveCliPreset, agentSettings?.cliModel, agentSettings?.cliEffort, lang)}
                  </Badge>
                </>
              ) : (
                <>
                  {tPair(lang, "当前模型：", "Model: ")}
                  <Badge variant="ok">{settings.model}</Badge>
                </>
              )}
            </span>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                if (onOpenAISettings) {
                  onOpenAISettings();
                  return;
                }
                setProviderDraft(effectiveProvider);
                setConfigError("");
                setEditingConfig(true);
              }}
            >
              {tPair(lang, "修改 AI 设置", "Edit AI Settings")}
            </Button>
          </div>
          <p className="wb-note">
            {tPair(
              lang,
              "支持图片、PDF、视频、音频及 MusicXML / MIDI / GP / DMO / JSON 等全部格式。默认由 AI 自主判断最佳扒谱方式（确定性精确解析 / 本地 OMR / 本地 ADT / 视觉或 Agent 自主拆解），绝不未经同意静默切换。",
              "Supports images, PDFs, videos, audio, and MusicXML / MIDI / GP / DMO / JSON score files. Defaults to letting AI choose the best strategy (lossless parser, local OMR, local ADT, vision, or autonomous CLI agent) without silently switching.",
            )}
          </p>
          <label className="wb-form-label">
            {tr(lang, "scoreName")}
            <Input
              type="text"
              value={scoreName}
              onChange={(e) => setScoreName(e.target.value)}
            />
          </label>
          <label className="wb-form-label">
            {tPair(lang, "来源文件", "Source File")}
            <input
              type="file"
              accept={ACCEPTED_MEDIA_AND_SCORE_FILES}
              onChange={(e) => {
                const nextFile = e.target.files?.[0] || null;
                setFile(nextFile);
                if (nextFile) setSourceSong(null);
                setToken(null);
                setEngineSuggestion(null);
                setLastStrategy(null);
                setLastSampling(null);
                setLastHasAudio(false);
                if (nextFile && !AI_VISUAL_EXT_RE.test(nextFile.name) && aiStrategy === "vision") {
                  setAiStrategy("auto");
                }
              }}
            />
          </label>
          {file ? (
            <div className="wb-note">
              {tPair(lang, "已选文件：", "Selected file: ")}
              <strong>{file.name}</strong>
            </div>
          ) : sourceSong ? (
            <div className="wb-note">
              {tPair(lang, "来源曲目：", "Source song: ")}
              <Badge>{sourceSong}</Badge>
            </div>
          ) : null}
          <div className="wb-ai-strategy-box">
            <span className="wb-note" style={{ fontWeight: 600 }}>
              {tPair(lang, "AI 扒谱策略", "AI Transcription Strategy")}
            </span>
            <div className="wb-ai-strategy-row">
              <Button
                size="sm"
                data-strategy="auto"
                variant={aiStrategy === "auto" ? "toggle" : "default"}
                active={aiStrategy === "auto"}
                disabled={running}
                onClick={() => setAiStrategy("auto")}
              >
                {tPair(lang, "AI 自主判断（推荐）", "Let AI Decide (Default)")}
              </Button>
              {effectiveProvider === "local-cli" && (
                <Button
                  size="sm"
                  data-strategy="agent"
                  variant={aiStrategy === "agent" ? "toggle" : "default"}
                  active={aiStrategy === "agent"}
                  disabled={running}
                  onClick={() => setAiStrategy("agent")}
                >
                  {tPair(lang, "本地 CLI 全权 Agent", "Local CLI Agent")}
                </Button>
              )}
              {isVisualFile && (
                <Button
                  size="sm"
                  data-strategy="vision"
                  variant={aiStrategy === "vision" ? "toggle" : "default"}
                  active={aiStrategy === "vision"}
                  disabled={running}
                  onClick={() => setAiStrategy("vision")}
                >
                  {tPair(lang, "仅视觉直识", "Vision Only")}
                </Button>
              )}
            </div>
            <p className="wb-note">
              {effectiveProvider === "local-cli"
                ? tPair(
                    lang,
                    "本地 CLI 模式会将原文件放入受控临时目录，并开放抽帧、渲染 PDF、音频提取、确定性解析与候选校验工具，由 AI 自主决定最佳处理流程。",
                    "Local CLI mode stages the source file in an isolated temp folder with helper tools for frame extraction, PDF rendering, audio extraction, lossless score parsing, and candidate validation.",
                  )
                : tPair(
                    lang,
                    "API 模式会先探测文件类型：结构化鼓谱走精确解析并交 AI 审核，纯音频建议本地 ADT，视频/PDF 智能评估 OMR、ADT 或视觉识谱。",
                    "API mode probes the file first: structured scores use lossless deterministic parsing reviewed by AI, audio recommends local ADT, and video/PDF triages between OMR, ADT, or vision.",
                  )}
            </p>
          </div>
          {engineSuggestion && (
            <div className="wb-ai-suggestion-box" role="region" aria-label={tPair(lang, "AI 策略建议", "AI Strategy Recommendation")}>
              <strong>
                {engineSuggestion.kind === "adt"
                  ? tPair(lang, "AI 建议：改用本地音频 ADT 扒谱", "AI Recommendation: Switch to Local Audio ADT")
                  : tPair(lang, "AI 建议：改用本地规则 OMR", "AI Recommendation: Consider Local Rule-Based OMR")}
              </strong>
              <p className="wb-note">{engineSuggestion.reason}</p>
              <p className="wb-note">
                {engineSuggestion.kind === "adt"
                  ? tPair(
                      lang,
                      "本地 ADT 离线免费听音扒鼓，尚未自动切换，请选择继续方式：",
                      "Local ADT runs offline for free. Nothing has started—choose how to proceed:",
                    )
                  : tPair(
                      lang,
                      "本地规则 OMR 离线免费且保留逐小节原图。尚未自动切换，请选择继续方式：",
                      "Local OMR runs offline at zero token cost with per-bar source images. Nothing has started—choose how to proceed:",
                    )}
              </p>
              <div className="wb-ai-strategy-row">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={running}
                  onClick={() => void handleAdoptSuggestedEngine()}
                >
                  {engineSuggestion.kind === "adt"
                    ? tPair(lang, "采纳建议：改用本地音频 ADT", "Switch to Local ADT")
                    : tPair(lang, "采纳建议：改用本地规则 OMR", "Switch to Local OMR")}
                </Button>
                {isVisualFile && (
                  <Button
                    size="sm"
                    variant="default"
                    disabled={running}
                    onClick={() => void handleAnalyze(effectiveProvider === "local-cli" ? "agent" : "vision")}
                  >
                    {tPair(lang, "仍强制由 AI 处理", "Force AI Transcription")}
                  </Button>
                )}
              </div>
            </div>
          )}
          {(lastStrategy || lastSampling || lastHasAudio) && (
            <div className="wb-choice-badges">
              {lastStrategy === "adopted_parsed" && (
                <Badge variant="ok">
                  {tPair(lang, "已采纳确定性精确解析", "Exact deterministic parse")}
                </Badge>
              )}
              {lastStrategy === "agent" && (
                <Badge variant="primary">
                  {tPair(lang, "本地 CLI Agent 完成", "Local CLI Agent")}
                </Badge>
              )}
              {lastSampling && lastSampling.mode === "smart_dedup" && (
                <Badge variant={lastSampling.truncated ? "warn" : "ok"}>
                  {tPair(
                    lang,
                    `关键帧 ${lastSampling.selectedFrames} / ${lastSampling.distinctFrames ?? lastSampling.selectedFrames}`,
                    `Keyframes ${lastSampling.selectedFrames} / ${lastSampling.distinctFrames ?? lastSampling.selectedFrames}`,
                  )}
                </Badge>
              )}
              {lastHasAudio && (
                <Badge variant="ok">
                  {tPair(lang, "已自动提取/附带伴奏音频", "Backing audio ready")}
                </Badge>
              )}
            </div>
          )}
          {running && <progress style={{ width: "100%" }} />}
          {resultText && <pre className="wb-pre">{resultText}</pre>}
        </>
      )}
    </ModalDialog>
  );
};

/* ---------- Active Release & Portable Update Modal ---------- */
export const UpdateModal: React.FC<{
  lang: Lang;
  state: UpdateState;
  onStateChange: (next: UpdateState) => void;
  onClose: () => void;
}> = ({ lang, state, onStateChange, onClose }) => {
  const [autoCheck, setAutoCheck] = useState(state.autoCheck !== false);
  const [autoDownload, setAutoDownload] = useState(state.autoDownload !== false);
  const [touchedPrefs, setTouchedPrefs] = useState(false);
  const [error, setError] = useState(state.error || "");

  // Synchronize stored checkbox preferences when IPC read finishes (without clobbering user edits)
  useEffect(() => {
    setError(state.error || "");
    if (!touchedPrefs && state.loaded) {
      setAutoCheck(state.autoCheck !== false);
      setAutoDownload(state.autoDownload !== false);
    }
  }, [state.autoCheck, state.autoDownload, state.error, state.loaded, touchedPrefs]);

  const statusLabels: Record<UpdateState["status"], string> = {
    idle: tPair(lang, "尚未检查", "Not checked"),
    checking: tPair(lang, "正在检查…", "Checking…"),
    current: tPair(lang, "已是最新版本", "Up to date"),
    available: tPair(lang, "发现新版本", "Update available"),
    downloading: tPair(lang, "正在下载", "Downloading"),
    ready: tPair(lang, "更新已就绪", "Update ready"),
    error: tPair(lang, "检查或下载失败", "Update failed"),
  };

  const bridge = getDesktopBridge();
  const runAction = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      if (!bridge?.readUpdateState) {
        throw new Error(tPair(lang, "请在桌面应用中使用更新功能", "Open the desktop app to use updates"));
      }
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const busy = state.status === "checking" || state.status === "downloading";

  return (
    <ModalDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={tPair(lang, "软件更新", "Software Updates")}
      closeLabel={tr(lang, "close")}
      footer={
        <>
          <Button onClick={onClose}>{tr(lang, "close")}</Button>
          <Button
            disabled={!bridge?.openUpdateRelease}
            onClick={() => void runAction(() => bridge!.openUpdateRelease!())}
          >
            {tPair(lang, "发布页面", "Release page")}
          </Button>
          <Button
            id="updateCheck"
            disabled={busy || !bridge?.checkUpdates}
            onClick={() =>
              void runAction(async () => {
                if (bridge?.writeUpdateSettings) {
                  const saved = await bridge.writeUpdateSettings({
                    autoCheck,
                    autoDownload,
                    token: "",
                    clearToken: false,
                  });
                  setTouchedPrefs(false);
                  onStateChange({ ...saved, loaded: true });
                }
                const checked = await bridge!.checkUpdates!();
                onStateChange({ ...checked, loaded: true });
              })
            }
          >
            {tPair(lang, "检测更新", "Check for updates")}
          </Button>
          {state.canInstall && state.availableVersion && !busy && state.status !== "ready" && (
            <Button
              id="updateDownload"
              disabled={!bridge?.downloadUpdate}
              onClick={() =>
                void runAction(async () => {
                  const next = await bridge!.downloadUpdate!();
                  onStateChange({ ...next, loaded: true });
                })
              }
            >
              {tPair(lang, "下载更新", "Download update")}
            </Button>
          )}
          {state.status === "ready" && (
            <Button
              id="updateRestart"
              variant="primary"
              disabled={!bridge?.installUpdate}
              onClick={() =>
                void runAction(async () => {
                  const accepted = await bridge!.installUpdate!();
                  if (!accepted) {
                    throw new Error(
                      tPair(
                        lang,
                        "未能重启更新：请先完成当前保存或任务后重试。",
                        "Restart declined: finish saving or active tasks and try again.",
                      ),
                    );
                  }
                })
              }
            >
              {tPair(lang, "重启更新", "Restart to update")}
            </Button>
          )}
        </>
      }
    >
      <p className="wb-note">
        {tPair(lang, "当前版本：", "Current version: ")}
        <strong>{state.currentVersion || "dev"}</strong>
      </p>
      <p id="updateStatus" style={{ margin: 0, color: "var(--color-secondary)", fontWeight: 700 }}>
        {statusLabels[state.status] || state.status}
        {state.availableVersion ? ` · ${state.availableVersion}` : ""}
        {state.status === "downloading" ? ` · ${state.progress ?? 0}%` : ""}
      </p>
      {state.status === "downloading" && (
        <progress max={100} value={state.progress ?? 0} style={{ width: "100%" }} />
      )}
      <label className="wb-form-check">
        <input
          id="updateAutoCheck"
          type="checkbox"
          checked={autoCheck}
          onChange={(e) => {
            setTouchedPrefs(true);
            setAutoCheck(e.target.checked);
          }}
        />
        {tPair(lang, "启动时及后台每 6 小时自动检查更新", "Check at startup and every 6 hours")}
      </label>
      <label className="wb-form-check">
        <input
          id="updateAutoDownload"
          type="checkbox"
          checked={autoDownload}
          onChange={(e) => {
            setTouchedPrefs(true);
            setAutoDownload(e.target.checked);
          }}
        />
        {tPair(lang, "发现更新后自动下载，准备好后提示重启", "Download automatically; ask before restarting")}
      </label>
      {error && <p id="updateError" className="wb-error">{error}</p>}
    </ModalDialog>
  );
};

/* ---------- Shared Drum Kit & Sound Variants Panel ---------- */
function formatVariantLabel(
  entry: SoundVariantEntry,
  lang: Lang,
): string {
  if (!entry.id) return tPair(lang, "基础默认", "Legacy Default");
  if (entry.id.startsWith("kit:")) {
    const kitId = entry.id.slice(4);
    if (isDrumKitId(kitId)) {
      return localizedDrumKit(lang, kitId, DRUM_KIT_LABELS[kitId]);
    }
  }
  return `${entry.id}${entry.origin === "user" ? " ★" : ""}`;
}

const EMPTY_DRUM_VARIANTS: Record<string, string> = {};
const EMPTY_DRUM_MIX: DrumMixMap = {};

export const DrumSoundsPanel: React.FC<{
  lang: Lang;
  drums?: string[];
  drumKit?: DrumKitId;
  drumVariants?: Record<string, string>;
  drumMix?: DrumMixMap;
  onSelectDrumKit?: (kit: DrumKitId) => void;
  onResetKitVariants?: () => void;
  onSelectVariant: (drum: string, variant: string) => void;
  onChangeDrumMix?: (next: DrumMixMap) => void;
  onPreviewDrum: (drum: string) => void;
  onPreviewKitGroove?: () => void;
}> = ({
  lang,
  drums = ALL_DRUMS,
  drumKit = "rock",
  drumVariants = EMPTY_DRUM_VARIANTS,
  drumMix = EMPTY_DRUM_MIX,
  onSelectDrumKit,
  onResetKitVariants,
  onSelectVariant,
  onChangeDrumMix,
  onPreviewDrum,
  onPreviewKitGroove,
}) => {
  const [variants, setVariants] = useState<Record<string, SoundVariantEntry[]>>({});
  const [availableKits, setAvailableKits] = useState<DrumKitId[]>([...DRUM_KITS]);
  const [localSelected, setLocalSelected] = useState<Record<string, string>>({});
  const [uploadError, setUploadError] = useState("");
  const [recordingDrum, setRecordingDrum] = useState<string | null>(null);
  const [colorPickerDrum, setColorPickerDrum] = useState<string | null>(null);

  useEffect(() => {
    void studioApi.listSoundCatalog().then((cat) => {
      setVariants(cat.sounds);
      const valid = cat.kits.filter((k): k is DrumKitId => isDrumKitId(k));
      if (valid.length > 0) setAvailableKits(valid);
    });
  }, []);

  const drumVariantsKey = Object.entries(drumVariants)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("|");

  useEffect(() => {
    setLocalSelected((prev) => (Object.keys(prev).length === 0 ? prev : {}));
  }, [drumKit, drumVariantsKey]);

  const hasMixedOverrides = drums.some((d) => {
    const v = localSelected[d] ?? drumVariants[d];
    return Boolean(v && v !== `kit:${drumKit}`);
  });
  const hasMixOverrides = Object.keys(drumMix).length > 0;

  const upload = async (drum: string, file: File) => {
    setUploadError("");
    const res = await studioApi.uploadSound(drum, file);
    setLocalSelected((previous) => ({ ...previous, [drum]: res.variant }));
    onSelectVariant(drum, res.variant);
    const updated = await studioApi.listSoundCatalog();
    setVariants(updated.sounds);
  };

  return (
    <div className="wb-sounds-panel">
      <div className="wb-kit-card">
        <div className="wb-kit-card-head">
          <div>
            <strong>{tPair(lang, "整套鼓音色（8 套高保真套鼓）", "Drum Kit Preset (8 Curated Kits)")}</strong>
            <p className="wb-note">
              {tPair(
                lang,
                "包含三层力度采样（普通 / 鬼音 / 重音），可整体切换套鼓，也可单独混合或上传自定义音色。",
                "Includes 3 velocity layers (Normal / Ghost / Accent). Switch the whole kit or customize individual drums below.",
              )}
            </p>
          </div>
          {hasMixedOverrides && <Badge variant="warn">{tPair(lang, "混合套鼓", "Mixed")}</Badge>}
        </div>
        <div className="wb-kit-card-controls">
          <WheelSelect
            id="drumKitSelect"
            ariaLabel={tPair(lang, "选择套鼓", "Select drum kit")}
            className="wb-sound-select"
            value={drumKit}
            options={availableKits.map((kitId) => ({
              value: kitId,
              label: localizedDrumKit(lang, kitId, DRUM_KIT_LABELS[kitId]),
            }))}
            onChange={(next) => {
              if (isDrumKitId(next)) {
                setLocalSelected({});
                onSelectDrumKit?.(next);
              }
            }}
          />
          {onPreviewKitGroove && (
            <Button size="md" onClick={onPreviewKitGroove}>
              <Play size={13} fill="currentColor" style={{ marginLeft: 1 }} aria-hidden="true" />
              {tPair(lang, "试听套鼓", "Audition Kit")}
            </Button>
          )}
          {hasMixedOverrides && onResetKitVariants && (
            <UiTooltip content={tPair(lang, "恢复整套默认音色", "Reset all drums to kit defaults")}>
              <Button
                size="icon"
                variant="ghost"
                title={tPair(lang, "恢复整套默认音色", "Reset all drums to kit defaults")}
                aria-label={tPair(lang, "恢复整套", "Reset to Kit")}
                onClick={() => {
                  setLocalSelected({});
                  onResetKitVariants();
                }}
              >
                <Undo2 size={14} aria-hidden="true" />
              </Button>
            </UiTooltip>
          )}
          {hasMixOverrides && onChangeDrumMix && (
            <UiTooltip content={tPair(lang, "恢复默认音量与配色", "Reset volume & colors to default")}>
              <Button
                size="icon"
                variant="ghost"
                title={tPair(lang, "恢复默认音量与配色", "Reset volume & colors to default")}
                aria-label={tPair(lang, "恢复音量与配色", "Reset Mix & Colors")}
                onClick={() => {
                  setColorPickerDrum(null);
                  onChangeDrumMix({});
                }}
              >
                <RotateCcw size={14} aria-hidden="true" />
              </Button>
            </UiTooltip>
          )}
        </div>
      </div>

      {uploadError && <p className="wb-error">{uploadError}</p>}
      {recordingDrum && <SampleRecorder key={recordingDrum} drum={recordingDrum} lang={lang}
        onApply={(file) => upload(recordingDrum, file)} onClose={() => setRecordingDrum(null)} />}

      <div className="wb-sound-rows">
        {drums.map((drum) => {
          const list = variants[drum] || [
            ...availableKits.map((k) => ({ id: `kit:${k}`, origin: "builtin" as const })),
            { id: "", origin: "builtin" as const },
          ];
          const fallbackKitId = `kit:${drumKit}`;
          const activeVal =
            localSelected[drum] ??
            drumVariants[drum] ??
            (list.some((e) => e.id === fallbackKitId) ? fallbackKitId : list[0]?.id ?? "");
          const drumColor = getDrumColor(drumMix, drum);
          const colorIdx = getDrumColorIndex(drumMix, drum);
          const volumePct = getDrumVolumePercent(drumMix, drum);
          const colorOpen = colorPickerDrum === drum;
          return (
            <div key={drum} className="wb-sound-item">
              <div className="wb-sound-row">
                <div className="wb-sound-name" title={drum}>
                  <div
                    className={`wb-sound-color-wrap${colorOpen ? " open" : ""}`}
                    onMouseEnter={() => {
                      if (onChangeDrumMix) setColorPickerDrum(drum);
                    }}
                    onMouseLeave={() => {
                      setColorPickerDrum((cur) => (cur === drum ? null : cur));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && colorOpen) {
                        e.stopPropagation();
                        setColorPickerDrum(null);
                      }
                    }}
                  >
                    <button
                      type="button"
                      className={`wb-sound-color-btn${colorOpen ? " active" : ""}`}
                      disabled={!onChangeDrumMix}
                      aria-label={tPair(lang, `设置 ${drum} 颜色`, `Set ${drum} color`)}
                      aria-expanded={colorOpen}
                      title={tPair(lang, "悬停或点击更改该鼓件网格配色", "Hover or click to customize drum lane color")}
                      onClick={() => setColorPickerDrum(colorOpen ? null : drum)}
                    >
                      <span
                        className="drum-grid-dot"
                        style={{ background: drumColor }}
                        aria-hidden="true"
                      />
                    </button>
                    {colorOpen && onChangeDrumMix && (
                      <div className="wb-sound-palette-popover">
                        <div
                          className="wb-sound-palette"
                          role="radiogroup"
                          aria-label={tPair(lang, `${drum} 预设颜色`, `${drum} preset colors`)}
                        >
                          {DRUM_COLOR_PALETTE.map((hex, idx) => {
                            const label = DRUM_COLOR_LABELS[idx];
                            const selected = colorIdx === idx;
                            return (
                              <button
                                key={hex}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                aria-label={tPair(lang, label.zh, label.en)}
                                title={tPair(lang, label.zh, label.en)}
                                className={`wb-sound-swatch${selected ? " selected" : ""}`}
                                style={{ "--swatch-color": hex } as React.CSSProperties}
                                onClick={() =>
                                  onChangeDrumMix(updateDrumMixEntry(drumMix, drum, { color: idx }))
                                }
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                  <span className="wb-sound-name-text">{drum}</span>
                </div>
                <WheelSelect
                  id={`drumVariant_${drum}`}
                  className="wb-sound-select"
                  ariaLabel={drum}
                  value={activeVal}
                  options={list.map((entry) => ({
                    value: entry.id,
                    label: formatVariantLabel(entry, lang) || "—",
                  }))}
                  onChange={(v) => {
                    setLocalSelected((prev) => ({ ...prev, [drum]: v }));
                    onSelectVariant(drum, v);
                    onPreviewDrum(drum);
                  }}
                />
                {onChangeDrumMix && (
                  <div className="wb-sound-vol">
                    <Slider
                      ariaLabel={tPair(lang, `${drum} 音量`, `${drum} volume`)}
                      min={DRUM_VOLUME_MIN}
                      max={DRUM_VOLUME_MAX}
                      step={DRUM_VOLUME_STEP}
                      value={volumePct}
                      onValueChange={(val) =>
                        onChangeDrumMix(updateDrumMixEntry(drumMix, drum, { volume: val }))
                      }
                    />
                    <button
                      type="button"
                      className={`ui-mono wb-sound-vol-pct${volumePct === 0 ? " is-muted" : volumePct !== DRUM_VOLUME_DEFAULT ? " is-boosted" : ""}`}
                      title={tPair(
                        lang,
                        volumePct === DRUM_VOLUME_DEFAULT ? "点击静音 (0%)" : "点击恢复默认 (100%)",
                        volumePct === DRUM_VOLUME_DEFAULT ? "Click to mute (0%)" : "Click to reset to 100%",
                      )}
                      aria-label={tPair(lang, `${drum} 音量 ${volumePct}%`, `${drum} volume ${volumePct}%`)}
                      onClick={() =>
                        onChangeDrumMix(
                          updateDrumMixEntry(drumMix, drum, {
                            volume: volumePct === DRUM_VOLUME_DEFAULT ? 0 : DRUM_VOLUME_DEFAULT,
                          }),
                        )
                      }
                    >
                      {volumePct}%
                    </button>
                  </div>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  title={tPair(lang, `试听 ${drum}`, `Preview ${drum}`)}
                  aria-label={tPair(lang, `试听 ${drum}`, `Preview ${drum}`)}
                  onClick={() => onPreviewDrum(drum)}
                >
                  <Play size={13} fill="currentColor" style={{ marginLeft: 1 }} aria-hidden="true" />
                </Button>
                <Button size="icon" variant="ghost" disabled={Boolean(recordingDrum)}
                  title={tPair(lang, `录制 ${drum}`, `Record ${drum}`)}
                  aria-label={tPair(lang, `录制 ${drum}`, `Record ${drum}`)}
                  onClick={() => setRecordingDrum(drum)}>
                  <Mic size={13} aria-hidden="true" />
                </Button>
                <label className="ui-btn ui-btn-md wb-sound-upload-btn">
                  <Upload size={13} aria-hidden="true" />
                  <span>{tPair(lang, "上传音色", "Upload")}</span>
                  <input
                    type="file"
                    hidden
                    accept=".wav,.mp3,.ogg,.m4a,.flac"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      void upload(drum, f)
                        .catch((err) => setUploadError(err instanceof Error ? err.message : String(err)));
                    }}
                  />
                </label>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ---------- Diagnostics: export a log bundle for support ---------- */
export const DiagnosticsPanel: React.FC<{ lang: Lang }> = ({ lang }) => {
  const bridge = getDesktopBridge();
  const available = Boolean(bridge?.exportDiagnostics);
  const [logsDir, setLogsDir] = useState("");
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<{ path: string; bytes: number } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!bridge?.readDiagnosticsInfo) return;
    let cancelled = false;
    bridge.readDiagnosticsInfo().then((info) => { if (!cancelled) setLogsDir(info.logsDir); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const runExport = async () => {
    if (!bridge?.exportDiagnostics) return;
    setExporting(true);
    setError("");
    try {
      const res = await bridge.exportDiagnostics();
      if (!res.canceled && res.path) setResult({ path: res.path, bytes: res.bytes ?? 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="wb-settings-section">
      <div className="wb-settings-row">
        <div>
          <strong>{tPair(lang, "导出日志", "Export logs")}</strong>
          <p className="wb-note">
            {tPair(
              lang,
              "打包运行日志、后台引擎输出和系统信息为一个 Markdown 文件，可直接打开查看或发送给支持人员。不包含歌曲音频、API 密钥或个人设置。",
              "Bundle app logs, engine output and system info into a single Markdown file you can open directly or send to support. Never includes song audio, API keys or preferences.",
            )}
          </p>
          {logsDir && (
            <p className="wb-note" id="diagnosticsLogsDir">
              {tPair(lang, "日志目录：", "Logs folder: ")}
              <code>{logsDir}</code>
            </p>
          )}
        </div>
        <Button
          id="diagnosticsExportBtn"
          variant="primary"
          disabled={!available || exporting}
          onClick={() => void runExport()}
        >
          {exporting ? tPair(lang, "正在导出…", "Exporting…") : tPair(lang, "导出日志", "Export logs")}
        </Button>
      </div>
      {!available && (
        <p className="wb-note">
          {tPair(lang, "日志导出仅在桌面应用中可用。", "Exporting logs is only available in the desktop app.")}
        </p>
      )}
      {result && (
        <p className="wb-note" id="diagnosticsExportResult" role="status">
          {tPair(lang, "已导出到：", "Saved to: ")}
          <code>{result.path}</code>
          {result.bytes > 0 && ` (${(result.bytes / 1024).toFixed(0)} KB)`}
        </p>
      )}
      {error && <p className="wb-error">{error}</p>}
    </div>
  );
};

/* ---------- Unified Studio Settings Modal ---------- */
export type SettingsTab = "general" | "sounds" | "ai" | "backup" | "updates" | "diagnostics";

export const SettingsModal: React.FC<{
  open: boolean;
  initialTab?: SettingsTab;
  lang: Lang;
  languagePref?: LanguagePreference;
  themeName: string;
  drumKit: DrumKitId;
  drumVariants: Record<string, string>;
  drumMix?: DrumMixMap;
  aiSettings: AISettings;
  aiProvider?: AIProviderMode | null;
  agentSettings?: AgentPublicSettings | null;
  detectedClis?: DetectedLocalCli[];
  updateState: UpdateState;
  backupPreferences?: Record<string, unknown>;
  onRestoreLibrary?: (result: LibraryRestorePreview) => void;
  barsPerRow?: BarsPerRowMode;
  onBarsPerRowChange?: (next: BarsPerRowMode) => void;
  cursorStep?: CursorStepMode;
  onCursorStepChange?: (next: CursorStepMode) => void;
  showDrumLabels?: boolean;
  onShowDrumLabelsChange?: (next: boolean) => void;
  pdfImportMode?: PdfImportMode;
  onPdfImportModeChange?: (next: PdfImportMode) => void;
  videoImportMode?: VideoImportMode;
  onVideoImportModeChange?: (next: VideoImportMode) => void;
  onChangeTheme: (name: string) => void;
  onChangeLang: (lang: Lang) => void;
  onChangeLanguagePref?: (pref: LanguagePreference) => void;
  onSelectDrumKit: (kit: DrumKitId) => void;
  onResetKitVariants?: () => void;
  onSelectVariant: (drum: string, variant: string) => void;
  onChangeDrumMix?: (next: DrumMixMap) => void;
  onPreviewDrum: (drum: string) => void;
  onPreviewKitGroove: () => void;
  onSaveAISettings: (next: AISettings) => void;
  onSaveAIProvider?: (next: AIProviderMode) => void;
  onSaveCliSettings?: (
    patch: Pick<AgentSettingsPatch, "provider" | "cliPreset" | "cliCommand" | "cliArgs" | "cliModel" | "cliEffort">,
  ) => Promise<AgentPublicSettings | void>;
  onRefreshClis?: () => Promise<DetectedLocalCli[] | void>;
  onUpdateStateChange: (next: UpdateState) => void;
  onClose: () => void;
}> = ({
  open,
  initialTab = "general",
  lang,
  languagePref = "system",
  themeName,
  drumKit,
  drumVariants,
  drumMix = {},
  aiSettings,
  aiProvider = null,
  agentSettings = null,
  detectedClis = [],
  updateState,
  backupPreferences = {},
  onRestoreLibrary,
  barsPerRow = "auto",
  onBarsPerRowChange,
  cursorStep = "sixteenth",
  onCursorStepChange,
  showDrumLabels = false,
  onShowDrumLabelsChange,
  pdfImportMode = "ask",
  onPdfImportModeChange,
  videoImportMode = "ask",
  onVideoImportModeChange,
  onChangeTheme,
  onChangeLang,
  onChangeLanguagePref,
  onSelectDrumKit,
  onResetKitVariants,
  onSelectVariant,
  onChangeDrumMix,
  onPreviewDrum,
  onPreviewKitGroove,
  onSaveAISettings,
  onSaveAIProvider,
  onSaveCliSettings,
  onRefreshClis,
  onUpdateStateChange,
  onClose,
}) => {
  const effectiveAIProvider = resolveEffectiveAIProvider({
    preferredProvider: aiProvider,
    aiSettings,
    agentSettings,
    detectedClis,
  });
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [aiMode, setAiMode] = useState<AIProviderMode>(effectiveAIProvider);
  const [endpoint, setEndpoint] = useState(aiSettings.endpoint);
  const [model, setModel] = useState(aiSettings.model);
  const [apiKey, setApiKey] = useState(aiSettings.key);
  const [persistKey, setPersistKey] = useState(true);
  const [cliPreset, setCliPreset] = useState<AgentCliPreset>(
    resolvePreferredCliPreset(agentSettings, detectedClis),
  );
  const [cliCommand, setCliCommand] = useState(agentSettings?.cliCommand ?? "");
  const [cliArgs, setCliArgs] = useState(agentSettings?.cliArgs ?? "");
  const [cliModel, setCliModel] = useState(agentSettings?.cliModel ?? "");
  const [cliEffort, setCliEffort] = useState(agentSettings?.cliEffort ?? "");
  const [cliScanning, setCliScanning] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiSaved, setAiSaved] = useState(false);

  const [autoCheck, setAutoCheck] = useState(updateState.autoCheck !== false);
  const [autoDownload, setAutoDownload] = useState(updateState.autoDownload !== false);
  const [mirror, setMirror] = useState<"auto" | "cn" | "global">(updateState.mirror || "auto");
  const [touchedPrefs, setTouchedPrefs] = useState(false);
  const [updateError, setUpdateError] = useState(updateState.error || "");

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    setEndpoint(aiSettings.endpoint);
    setModel(aiSettings.model);
    setApiKey(aiSettings.key);
    setAiError("");
    setAiSaved(false);
  }, [aiSettings]);

  useEffect(() => {
    setAiMode(effectiveAIProvider);
  }, [effectiveAIProvider]);

  useEffect(() => {
    if (!agentSettings) return;
    setCliPreset(resolvePreferredCliPreset(agentSettings, detectedClis));
    setCliCommand(agentSettings.cliCommand);
    setCliArgs(agentSettings.cliArgs);
    setCliModel(agentSettings.cliModel ?? "");
    setCliEffort(agentSettings.cliEffort ?? "");
  }, [agentSettings, detectedClis]);

  useEffect(() => {
    setUpdateError(updateState.error || "");
    if (!touchedPrefs && updateState.loaded) {
      setAutoCheck(updateState.autoCheck !== false);
      setAutoDownload(updateState.autoDownload !== false);
      setMirror(updateState.mirror || "auto");
    }
  }, [updateState.autoCheck, updateState.autoDownload, updateState.mirror, updateState.error, updateState.loaded, touchedPrefs]);

  if (!open) return null;

  const bridge = getDesktopBridge();
  const busy = updateState.status === "checking" || updateState.status === "downloading";

  const statusLabels: Record<UpdateState["status"], string> = {
    idle: tPair(lang, "尚未检查", "Not checked"),
    checking: tPair(lang, "正在检查…", "Checking…"),
    current: tPair(lang, "已是最新版本", "Up to date"),
    available: tPair(lang, "发现新版本", "Update available"),
    downloading: tPair(lang, "正在下载", "Downloading"),
    ready: tPair(lang, "更新已就绪", "Update ready"),
    error: tPair(lang, "检查或下载失败", "Update failed"),
  };

  const handleSaveAI = async () => {
    setAiError("");
    setAiSaved(false);
    try {
      if (aiMode === "local-cli") {
        const trimmedCmd = cliCommand.trim();
        const isInstalled = detectedClis.some((c) => c.id === cliPreset && c.available);
        if (cliPreset === "custom" && !trimmedCmd) {
          throw new Error(tPair(lang, "请填写自定义 CLI 命令或路径", "Enter a custom CLI command or path"));
        }
        if (cliPreset !== "custom" && !isInstalled && !trimmedCmd) {
          throw new Error(
            tPair(
              lang,
              `未检测到 ${formatCliPresetLabel(cliPreset, lang)}，请先安装或填写自定义命令路径`,
              `${formatCliPresetLabel(cliPreset, lang)} was not detected; install it or enter a custom command path`,
            ),
          );
        }
        const patch: Pick<AgentSettingsPatch, "provider" | "cliPreset" | "cliCommand" | "cliArgs" | "cliModel" | "cliEffort"> = {
          cliPreset,
          cliCommand: trimmedCmd,
          cliArgs,
          cliModel: cliModel.trim(),
          cliEffort,
          ...(agentSettings?.provider !== "openai-compatible" && agentSettings?.provider !== "external-mcp"
            ? { provider: "local-cli" as const }
            : {}),
        };
        if (onSaveCliSettings) {
          await onSaveCliSettings(patch);
        } else if (bridge?.writeAgentSettings) {
          await bridge.writeAgentSettings(patch);
        } else {
          await studioApi.saveAICliConfig(patch);
        }
        onSaveAIProvider?.("local-cli");
        setAiSaved(true);
        return;
      }

      const url = new URL(endpoint.trim());
      if (!["https:", "http:"].includes(url.protocol)) {
        throw new Error(tPair(lang, "需要 HTTP(S) 接口地址", "HTTP(S) endpoint required"));
      }
      const next: AISettings = { endpoint: url.href, model: model.trim(), key: apiKey };
      if (!next.model) throw new Error(tPair(lang, "请填写模型名称", "Model name required"));
      if (persistKey) {
        if (!bridge?.writeAISettings) {
          throw new Error(
            tPair(
              lang,
              "请在桌面应用中保存密钥；浏览器模式可取消勾选仅本次会话使用。",
              "Use the desktop app to save a key; uncheck for session-only browser testing.",
            ),
          );
        }
        await bridge.writeAISettings(next);
      }
      onSaveAISettings(next);
      onSaveAIProvider?.("api");
      setAiSaved(true);
    } catch (e) {
      setAiError(e instanceof Error ? e.message : String(e));
    }
  };

  const runUpdateAction = async (fn: () => Promise<unknown>) => {
    setUpdateError("");
    try {
      if (!bridge?.readUpdateState) {
        throw new Error(tPair(lang, "请在桌面应用中使用更新功能", "Open the desktop app to use updates"));
      }
      await fn();
    } catch (e) {
      setUpdateError(e instanceof Error ? e.message : String(e));
    }
  };

  const navItems: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: "general", label: tPair(lang, "常规与外观", "General"), icon: <Palette size={14} aria-hidden="true" /> },
    { id: "sounds", label: tPair(lang, "鼓件音色", "Drum Kits"), icon: <Volume2 size={14} aria-hidden="true" /> },
    { id: "ai", label: tPair(lang, "AI 设置", "AI Settings"), icon: <Cpu size={14} aria-hidden="true" /> },
    { id: "backup", label: tPair(lang, "曲库备份", "Library Backup"), icon: <Archive size={14} aria-hidden="true" /> },
    { id: "updates", label: tPair(lang, "软件更新", "Updates"), icon: <RefreshCw size={14} aria-hidden="true" /> },
    { id: "diagnostics", label: tPair(lang, "诊断与日志", "Diagnostics"), icon: <FileText size={14} aria-hidden="true" /> },
  ];

  return (
    <ModalDialog
      open={open}
      id="desktopSettingsModal"
      className="wb-settings-modal"
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={tr(lang, "settings")}
      closeLabel={tr(lang, "close")}
      bodyStyle={{ padding: 0, gap: 0 }}
      footer={<Button onClick={onClose}>{tr(lang, "close")}</Button>}
    >
      <div className="wb-settings-layout">
        <nav className="wb-settings-nav" aria-label={tr(lang, "settings")}>
          {navItems.map((item) => (
            <Button
              key={item.id}
              variant={tab === item.id ? "toggle" : "ghost"}
              active={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.id === "updates" && (updateState.status === "ready" || updateState.status === "available") && (
                <span className="wb-update-dot" aria-hidden="true" />
              )}
            </Button>
          ))}
        </nav>

        <div className="wb-settings-panel">
          {tab === "general" && (
            <div className="wb-settings-section">
              <div className="wb-settings-row">
                <div>
                  <strong>{tPair(lang, "界面语言", "Language")}</strong>
                  <p className="wb-note">{tPair(lang, "默认跟随系统设置，语言列表与手机端对齐", "Follow system by default; 24 languages matching mobile")}</p>
                </div>
                <WheelSelect
                  id="desktopLanguage"
                  ariaLabel="Language"
                  value={normalizeLanguagePreference(languagePref)}
                  options={[
                    { value: "system", label: tPair(lang, "跟随系统", "Follow System") },
                    ...DRUMMER_LANGUAGE_OPTIONS.map((o) => ({ value: o.code, label: o.label })),
                  ]}
                  onChange={(v) => {
                    const nextPref = v as LanguagePreference;
                    if (onChangeLanguagePref) onChangeLanguagePref(nextPref);
                    else onChangeLang(resolveUiLang(nextPref));
                  }}
                />
              </div>

              <div className="wb-settings-row">
                <div>
                  <strong>{tPair(lang, "外观主题", "Appearance Theme")}</strong>
                  <p className="wb-note">{tPair(lang, "默认 Light，共 15 套配色（5 套浅色 / 10 套深色）", "Default Light, 15 themes (5 light / 10 dark)")}</p>
                </div>
                <WheelSelect
                  id="desktopTheme"
                  ariaLabel={tr(lang, "theme")}
                  value={themeName}
                  options={themes.map((t) => ({ value: t.name, label: t.name }))}
                  onChange={onChangeTheme}
                />
              </div>

              <div className="wb-theme-grid">
                {themes.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    className={`wb-theme-chip ${t.name === themeName ? "active" : ""}`}
                    onClick={() => onChangeTheme(t.name)}
                  >
                    <span
                      className="wb-theme-swatch"
                      style={{
                        background: t.colors.bgColor,
                        borderColor: t.colors.primary,
                      }}
                    >
                      <span style={{ background: t.colors.primary }} />
                      <span style={{ background: t.colors.secondary }} />
                    </span>
                    <span>{t.name}</span>
                  </button>
                ))}
              </div>

              {onBarsPerRowChange && (
                <div className="wb-settings-row">
                  <div>
                    <strong>{tPair(lang, "每行小节数", "Bars per Row")}</strong>
                    <p className="wb-note">
                      {tPair(lang, "设置鼓谱画布每行显示的小节数", "Configure how many bars appear per row on the score canvas")}
                    </p>
                  </div>
                  <WheelSelect
                    id="barsPerRowSelect"
                    ariaLabel={tPair(lang, "每行小节数", "Bars per row")}
                    value={barsPerRow}
                    options={[
                      { value: "auto", label: tPair(lang, "每行自动", "Auto cols") },
                      { value: "1", label: tPair(lang, "每行 1 小节", "1 / row") },
                      { value: "2", label: tPair(lang, "每行 2 小节", "2 / row") },
                      { value: "3", label: tPair(lang, "每行 3 小节", "3 / row") },
                      { value: "4", label: tPair(lang, "每行 4 小节", "4 / row") },
                    ]}
                    onChange={(v) => onBarsPerRowChange(v as BarsPerRowMode)}
                  />
                </div>
              )}

              {onCursorStepChange && (
                <div className="wb-settings-row">
                  <div>
                    <strong>{tPair(lang, "游标步进", "Cursor Step")}</strong>
                    <p className="wb-note">
                      {tPair(
                        lang,
                        "播放时网格与鼓谱游标按 16 分音符、按拍或按实奏音符跳动",
                        "Step the playback cursor by 1/16 note, 1 beat, or played notes",
                      )}
                    </p>
                  </div>
                  <WheelSelect
                    id="cursorStepSelect"
                    ariaLabel={tPair(lang, "游标步进", "Cursor Step")}
                    value={cursorStep}
                    options={[
                      { value: "sixteenth", label: tPair(lang, "16分音符", "1/16 note") },
                      { value: "beat", label: tPair(lang, "1拍", "1 beat") },
                      { value: "note", label: tPair(lang, "音符", "Played notes") },
                    ]}
                    onChange={(v) => onCursorStepChange(v as CursorStepMode)}
                  />
                </div>
              )}

              {onShowDrumLabelsChange && (
                <div className="wb-settings-row">
                  <div>
                    <strong>{tPair(lang, "显示鼓件图标", "Show Drum Icons")}</strong>
                    <p className="wb-note">
                      {tPair(lang, "在鼓谱网格左侧显示鼓件图标", "Show drum lane icons to the left of the grid")}
                    </p>
                  </div>
                  <Switch
                    id="showDrumLabels"
                    checked={Boolean(showDrumLabels)}
                    ariaLabel={tPair(lang, "显示鼓件图标", "Show Drum Icons")}
                    onCheckedChange={(checked) => onShowDrumLabelsChange(checked)}
                  />
                </div>
              )}
            </div>
          )}

          {tab === "sounds" && (
            <DrumSoundsPanel
              lang={lang}
              drumKit={drumKit}
              drumVariants={drumVariants}
              drumMix={drumMix}
              onSelectDrumKit={onSelectDrumKit}
              onResetKitVariants={onResetKitVariants}
              onSelectVariant={onSelectVariant}
              onChangeDrumMix={onChangeDrumMix}
              onPreviewDrum={onPreviewDrum}
              onPreviewKitGroove={onPreviewKitGroove}
            />
          )}

          {tab === "ai" && (
            <div className="wb-settings-section">
              <div className="wb-ai-mode-row" role="tablist" aria-label={tPair(lang, "AI 接入方式", "AI Mode")}>
                <Button
                  size="sm"
                  variant={aiMode === "local-cli" ? "toggle" : "default"}
                  active={aiMode === "local-cli"}
                  onClick={() => {
                    setAiMode("local-cli");
                    setAiError("");
                    setAiSaved(false);
                  }}
                >
                  {tPair(lang, "本地 CLI", "Local CLI")}
                </Button>
                <Button
                  size="sm"
                  variant={aiMode === "api" ? "toggle" : "default"}
                  active={aiMode === "api"}
                  onClick={() => {
                    setAiMode("api");
                    setAiError("");
                    setAiSaved(false);
                  }}
                >
                  {tPair(lang, "API 接口", "API Endpoint")}
                </Button>
              </div>
              {aiMode === "local-cli" ? (
                <>
                  <p className="wb-note">
                    {tPair(
                      lang,
                      "使用本机已安装的本地 CLI（如 Codex / Claude / Gemini / Antigravity），与 Agent 共享配置，无需填写 API Key。",
                      "Use a locally installed CLI (Codex, Claude, Gemini, Antigravity, etc.); shares configuration with Agent and needs no API key.",
                    )}
                  </p>
                  <div className="wb-form-label">
                    {tPair(lang, "本地 CLI 预设", "Local CLI Preset")}
                    <div className="wb-ai-cli-picker-row">
                      <WheelSelect
                        id="settingsAiCliPreset"
                        ariaLabel={tPair(lang, "本地 CLI 预设", "Local CLI Preset")}
                        value={cliPreset}
                        options={AI_CLI_PRESETS.map((preset) => {
                          const found = detectedClis.find((c) => c.id === preset);
                          const suffix =
                            preset === "custom"
                              ? ""
                              : found?.available
                                ? tPair(lang, "（已安装）", " (Installed)")
                                : tPair(lang, "（未检测）", " (Not found)");
                          return {
                            value: preset,
                            label: `${formatCliPresetLabel(preset, lang)}${suffix}`,
                          };
                        })}
                        onChange={(v) => {
                          setCliPreset(v as AgentCliPreset);
                          setCliModel("");
                          setCliEffort("");
                          setAiSaved(false);
                          setAiError("");
                        }}
                      />
                      {onRefreshClis && (
                        <Button
                          size="sm"
                          disabled={cliScanning}
                          onClick={async () => {
                            setCliScanning(true);
                            setAiError("");
                            try {
                              await onRefreshClis();
                            } catch (e) {
                              setAiError(e instanceof Error ? e.message : String(e));
                            } finally {
                              setCliScanning(false);
                            }
                          }}
                        >
                          <RefreshCw size={13} aria-hidden="true" />
                          {tPair(lang, "重新检测", "Rescan")}
                        </Button>
                      )}
                    </div>
                  </div>
                  <CliModelPicker
                    lang={lang}
                    idPrefix="settingsAiCli"
                    preset={cliPreset}
                    command={cliCommand}
                    cliModel={cliModel}
                    cliEffort={cliEffort}
                    onChangeModel={(m) => {
                      setCliModel(m);
                      setAiSaved(false);
                    }}
                    onChangeEffort={(eff) => {
                      setCliEffort(eff);
                      setAiSaved(false);
                    }}
                  />
                  <label className="wb-form-label">
                    {tPair(lang, "命令或路径（可选）", "Command or Path (optional)")}
                    <Input
                      type="text"
                      placeholder={cliPreset === "custom" ? "my-cli" : cliPreset}
                      value={cliCommand}
                      onChange={(e) => setCliCommand(e.target.value)}
                    />
                  </label>
                  <label className="wb-form-label">
                    {tPair(lang, "自定义参数模板（可选）", "Custom Arguments (optional)")}
                    <Input
                      type="text"
                      placeholder="--img {{images}} -p {{prompt}}"
                      value={cliArgs}
                      onChange={(e) => setCliArgs(e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <>
                  <p className="wb-note">
                    {tPair(
                      lang,
                      "填写兼容 Chat Completions 的完整接口地址。密钥由系统加密保存在本机，不会写入鼓谱文件。",
                      "Enter the complete Chat Completions endpoint URL. Keys are encrypted by the OS and never written into score documents.",
                    )}
                  </p>
                  <label className="wb-form-label">
                    Endpoint URL
                    <Input
                      type="url"
                      placeholder="https://example.com/v1/chat/completions"
                      value={endpoint}
                      onChange={(e) => setEndpoint(e.target.value)}
                    />
                  </label>
                  <label className="wb-form-label">
                    Model
                    <Input
                      type="text"
                      placeholder="vision-model"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                    />
                  </label>
                  <label className="wb-form-label">
                    API Key
                    <Input
                      type="password"
                      autoComplete="off"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                    />
                  </label>
                  <label className="wb-form-check">
                    <Switch
                      checked={persistKey}
                      onCheckedChange={setPersistKey}
                    />
                    {tPair(lang, "使用系统加密保存密钥", "Save key with OS encryption")}
                  </label>
                </>
              )}
              <div className="wb-toolbar-row" style={{ padding: 0 }}>
                <Button variant="primary" onClick={() => void handleSaveAI()}>
                  {tr(lang, "save")}
                </Button>
                {aiSaved && <Badge variant="ok">{tr(lang, "saved")}</Badge>}
              </div>
              {aiError && <p className="wb-error">{aiError}</p>}
            </div>
          )}

          {tab === "backup" && (
            <div className="wb-settings-section">
              <LibraryBackupPanel
                lang={lang}
                preferences={backupPreferences}
                onRestore={onRestoreLibrary ?? (() => {})}
              />
            </div>
          )}

          {tab === "diagnostics" && <DiagnosticsPanel lang={lang} />}

          {tab === "updates" && (
            <div className="wb-settings-section">
              <p className="wb-note">
                {tPair(lang, "当前版本：", "Current version: ")}
                <strong>{updateState.currentVersion || "dev"}</strong>
                {updateState.installMode && (
                  <>
                    {" · "}
                    <span>
                      {updateState.installMode === "win-portable"
                        ? tPair(lang, "Windows 免安装版", "Windows Portable")
                        : updateState.installMode === "win-nsis"
                          ? tPair(lang, "Windows 安装版", "Windows Installer")
                          : updateState.installMode === "mac-zip"
                            ? tPair(lang, "macOS 应用程序", "macOS App")
                            : tPair(lang, "手动下载", "Manual Download")}
                    </span>
                  </>
                )}
                {updateState.repo && (
                  <>
                    {" · "}
                    <code>{updateState.repo}</code>
                  </>
                )}
              </p>
              {updateState.status === "ready" && (
                <div id="updateReadyBanner" className="wb-update-ready-banner" role="status">
                  <div>
                    <strong>
                      {tPair(
                        lang,
                        `新版本 ${updateState.availableVersion || ""} 已下载就绪`,
                        `Version ${updateState.availableVersion || ""} is ready to install`,
                      )}
                    </strong>
                    <p className="wb-note">
                      {tPair(
                        lang,
                        "点击右侧按钮重启应用以完成更新。",
                        "Click to restart the app and finish updating.",
                      )}
                    </p>
                  </div>
                  <Button
                    id="updateRestart"
                    variant="primary"
                    disabled={!bridge?.installUpdate}
                    onClick={() =>
                      void runUpdateAction(async () => {
                        const accepted = await bridge!.installUpdate!();
                        if (!accepted) {
                          throw new Error(
                            tPair(
                              lang,
                              "未能重启更新：请先完成当前保存或任务后重试。",
                              "Restart declined: finish saving or active tasks and try again.",
                            ),
                          );
                        }
                      })
                    }
                  >
                    {tPair(lang, "重启更新", "Restart to update")}
                  </Button>
                </div>
              )}
              <p id="updateStatus" style={{ margin: 0, color: "var(--color-secondary)", fontWeight: 700 }}>
                {statusLabels[updateState.status] || updateState.status}
                {updateState.availableVersion ? ` · ${updateState.availableVersion}` : ""}
                {updateState.status === "downloading" ? ` · ${updateState.progress ?? 0}%` : ""}
              </p>
              {updateState.status === "downloading" && (
                <progress max={100} value={updateState.progress ?? 0} style={{ width: "100%" }} />
              )}
              <div className="wb-settings-row">
                <div>
                  <strong>{tPair(lang, "更新下载线路", "Update Download Channel")}</strong>
                  <p className="wb-note">
                    {tPair(
                      lang,
                      "自动选择官方镜像或 GitHub Releases，异常时自动切换备用线路",
                      "Automatically picks the official mirror or GitHub Releases with failover",
                    )}
                  </p>
                </div>
                <WheelSelect
                  id="updateMirrorSelect"
                  ariaLabel={tPair(lang, "更新下载线路", "Update download channel")}
                  value={mirror}
                  options={[
                    { value: "auto", label: tPair(lang, "自动选择（推荐）", "Auto (Recommended)") },
                    { value: "cn", label: tPair(lang, "官方镜像（Cloudflare R2）", "Official Mirror (Cloudflare R2)") },
                    { value: "global", label: tPair(lang, "国际直连（GitHub）", "Global (GitHub)") },
                  ]}
                  onChange={(v) => {
                    if (v === "auto" || v === "cn" || v === "global") {
                      setTouchedPrefs(true);
                      setMirror(v);
                      if (bridge?.writeUpdateSettings) {
                        void runUpdateAction(async () => {
                          const saved = await bridge.writeUpdateSettings!({
                            autoCheck,
                            autoDownload,
                            token: "",
                            clearToken: false,
                            mirror: v,
                          });
                          setTouchedPrefs(false);
                          onUpdateStateChange({ ...saved, loaded: true });
                        });
                      }
                    }
                  }}
                />
              </div>
              {updateState.manualReason === "move-to-applications" && (
                <p className="wb-note" style={{ color: "var(--warning-text)" }}>
                  {tPair(
                    lang,
                    "请先将 Drumaio Studio.app 拖入「应用程序 (Applications)」文件夹后再启动，即可启用应用内一键更新。",
                    "Move Drumaio Studio.app into your Applications folder and relaunch to enable one-click in-app updates.",
                  )}
                </p>
              )}
              <label className="wb-form-check">
                <Switch
                  id="updateAutoCheck"
                  checked={autoCheck}
                  onCheckedChange={(v) => {
                    setTouchedPrefs(true);
                    setAutoCheck(v);
                    if (bridge?.writeUpdateSettings) {
                      void runUpdateAction(async () => {
                        const saved = await bridge.writeUpdateSettings!({
                          autoCheck: v,
                          autoDownload,
                          token: "",
                          clearToken: false,
                          mirror,
                        });
                        setTouchedPrefs(false);
                        onUpdateStateChange({ ...saved, loaded: true });
                      });
                    }
                  }}
                />
                {tPair(lang, "启动时及后台每 6 小时自动检查更新", "Check at startup and every 6 hours")}
              </label>
              <label className="wb-form-check">
                <Switch
                  id="updateAutoDownload"
                  checked={autoDownload}
                  onCheckedChange={(v) => {
                    setTouchedPrefs(true);
                    setAutoDownload(v);
                    if (bridge?.writeUpdateSettings) {
                      void runUpdateAction(async () => {
                        const saved = await bridge.writeUpdateSettings!({
                          autoCheck,
                          autoDownload: v,
                          token: "",
                          clearToken: false,
                          mirror,
                        });
                        setTouchedPrefs(false);
                        onUpdateStateChange({ ...saved, loaded: true });
                      });
                    }
                  }}
                />
                {tPair(lang, "发现更新后自动下载，准备好后提示重启", "Download automatically; ask before restarting")}
              </label>
              <div className="wb-toolbar-row" style={{ padding: 0 }}>
                <Button
                  id="updateCheck"
                  variant={updateState.status === "ready" ? "default" : "primary"}
                  disabled={busy || !bridge?.checkUpdates}
                  onClick={() =>
                    void runUpdateAction(async () => {
                      if (touchedPrefs && bridge?.writeUpdateSettings) {
                        const saved = await bridge.writeUpdateSettings({
                          autoCheck,
                          autoDownload,
                          token: "",
                          clearToken: false,
                          mirror,
                        });
                        setTouchedPrefs(false);
                        onUpdateStateChange({ ...saved, loaded: true });
                      }
                      const checked = await bridge!.checkUpdates!();
                      onUpdateStateChange({ ...checked, loaded: true });
                    })
                  }
                >
                  {updateState.status === "checking"
                    ? tPair(lang, "正在检测…", "Checking…")
                    : tPair(lang, "检测更新", "Check for updates")}
                </Button>
                <Button
                  disabled={!bridge?.openUpdateRelease}
                  onClick={() => void runUpdateAction(() => bridge!.openUpdateRelease!())}
                >
                  {tPair(lang, "发布页面", "Release page")}
                </Button>
                {updateState.canInstall && updateState.availableVersion && !busy && updateState.status !== "ready" && (
                  <Button
                    id="updateDownload"
                    disabled={!bridge?.downloadUpdate}
                    onClick={() =>
                      void runUpdateAction(async () => {
                        const next = await bridge!.downloadUpdate!();
                        onUpdateStateChange({ ...next, loaded: true });
                      })
                    }
                  >
                    {tPair(lang, "下载更新", "Download update")}
                  </Button>
                )}
              </div>
              {updateError && <p id="updateError" className="wb-error">{updateError}</p>}
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
  );
};

/* ---------- Drum Sounds Modal (Backwards-Compatible Wrapper) ---------- */
export const DrumSoundsModal: React.FC<{
  lang: Lang;
  drums: string[];
  drumKit?: DrumKitId;
  drumVariants?: Record<string, string>;
  onSelectDrumKit?: (kit: DrumKitId) => void;
  onSelectVariant: (drum: string, variant: string) => void;
  onPreviewDrum: (drum: string) => void;
  onPreviewKitGroove?: () => void;
  onClose: () => void;
}> = ({
  lang,
  drums,
  drumKit,
  drumVariants,
  onSelectDrumKit,
  onSelectVariant,
  onPreviewDrum,
  onPreviewKitGroove,
  onClose,
}) => (
  <ModalDialog
    open
    wide
    onOpenChange={(next) => {
      if (!next) onClose();
    }}
    title={tr(lang, "drumSounds")}
    closeLabel={tr(lang, "close")}
    footer={<Button onClick={onClose}>{tr(lang, "close")}</Button>}
  >
    <DrumSoundsPanel
      lang={lang}
      drums={drums}
      drumKit={drumKit}
      drumVariants={drumVariants}
      onSelectDrumKit={onSelectDrumKit}
      onSelectVariant={onSelectVariant}
      onPreviewDrum={onPreviewDrum}
      onPreviewKitGroove={onPreviewKitGroove}
    />
  </ModalDialog>
);

/* ---------- Full Source Score Modal ---------- */
export const FullScoreModal: React.FC<{
  lang: Lang;
  songName: string;
  onClose: () => void;
}> = ({ lang, songName, onClose }) => (
  <ModalDialog
    open
    wide
    onOpenChange={(next) => {
      if (!next) onClose();
    }}
    title={`${tr(lang, "fullScore")} — ${songName}`}
    closeLabel={tr(lang, "close")}
    bodyStyle={{ alignItems: "center" }}
    footer={<Button onClick={onClose}>{tr(lang, "close")}</Button>}
  >
    <img
      src={studioApi.fullScoreUrl(songName)}
      alt={songName}
      style={{ maxWidth: "100%", borderRadius: 4, background: "#fff" }}
    />
  </ModalDialog>
);

/* ---------- Score Info Metadata Modal ---------- */
export const ScoreInfoModal: React.FC<{
  lang: Lang;
  title: string;
  subtitle: string;
  author: string;
  onSave: (meta: { scoreTitle: string; subtitle: string; author: string }) => void;
  onClose: () => void;
}> = ({ lang, title, subtitle, author, onSave, onClose }) => {
  const [scoreTitle, setScoreTitle] = useState(title);
  const [sub, setSub] = useState(subtitle);
  const [auth, setAuth] = useState(author);

  return (
    <ModalDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={tr(lang, "scoreInfo")}
      closeLabel={tr(lang, "close")}
      footer={
        <>
          <Button onClick={onClose}>{tr(lang, "cancel")}</Button>
          <Button
            variant="primary"
            onClick={() => {
              onSave({ scoreTitle, subtitle: sub, author: auth });
              onClose();
            }}
          >
            {tr(lang, "save")}
          </Button>
        </>
      }
    >
      <label className="wb-form-label">
        {tPair(lang, "标题", "Title")}
        <Input value={scoreTitle} onChange={(e) => setScoreTitle(e.target.value)} />
      </label>
      <label className="wb-form-label">
        {tPair(lang, "副标题", "Subtitle")}
        <Input value={sub} onChange={(e) => setSub(e.target.value)} />
      </label>
      <label className="wb-form-label">
        {tPair(lang, "作者 / 制谱", "Author / Transcriber")}
        <Input value={auth} onChange={(e) => setAuth(e.target.value)} />
      </label>
    </ModalDialog>
  );
};

export { PerformanceModal } from "./PerformanceModal";
