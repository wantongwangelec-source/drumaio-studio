import React, { useEffect, useRef, useState } from "react";
import { AudioLines, Cpu, FileText, Film, Sparkles, Wand2 } from "lucide-react";
import type { AISettings } from "../../api/desktopBridge";
import type { AgentPublicSettings, DetectedLocalCli } from "../../ui-overlay/types";
import {
  formatCliPresetLabel,
  isLocalCliConfigured,
  resolveEffectiveAIProvider,
  resolvePreferredCliPreset,
  type AIProviderMode,
} from "../../utils/aiConfig";
import { tPair, tr, type Lang } from "../../i18n";
import { Badge, Button, Input, ModalDialog, Switch } from "../../ui";

export type TranscriptionChoiceKind = "pdf" | "video";

export type TranscriptionEngineChoice = "ai-vision" | "local-omr" | "local-adt" | "local-auto";

interface EngineOption {
  id: TranscriptionEngineChoice;
  title: string;
  description: string;
  icon: React.ReactNode;
  badges: Array<{ label: string; variant?: "default" | "ok" | "warn" | "primary" }>;
}

export const TranscriptionChoiceModal: React.FC<{
  lang: Lang;
  file: File;
  kind: TranscriptionChoiceKind;
  aiSettings: AISettings;
  aiProvider?: AIProviderMode | null;
  agentSettings?: AgentPublicSettings | null;
  detectedClis?: DetectedLocalCli[];
  existingSongNames?: Set<string>;
  onConfirm: (
    engine: TranscriptionEngineChoice,
    remember: boolean,
    meta?: { customName?: string; replace?: boolean },
  ) => void;
  onCancel: () => void;
}> = ({
  lang,
  file,
  kind,
  aiSettings,
  aiProvider = null,
  agentSettings = null,
  detectedClis = [],
  existingSongNames,
  onConfirm,
  onCancel,
}) => {
  const effectiveProvider = resolveEffectiveAIProvider({
    preferredProvider: aiProvider,
    aiSettings,
    agentSettings,
    detectedClis,
  });
  const cliReady = isLocalCliConfigured(agentSettings, detectedClis);
  const apiReady = Boolean(aiSettings.endpoint.trim() && aiSettings.model.trim());
  const aiConfigured = effectiveProvider === "local-cli" ? cliReady : apiReady;
  const cliLabel = formatCliPresetLabel(
    resolvePreferredCliPreset(agentSettings, detectedClis),
    lang,
  );
  const [selected, setSelected] = useState<TranscriptionEngineChoice>(() => {
    if (aiConfigured) return "ai-vision";
    return kind === "pdf" ? "local-omr" : "local-auto";
  });
  const userTouchedRef = useRef(false);
  useEffect(() => {
    if (aiConfigured && !userTouchedRef.current) {
      setSelected("ai-vision");
    }
  }, [aiConfigured]);
  const [remember, setRemember] = useState(false);
  const [nameDraft, setNameDraft] = useState(() => file.name.replace(/\.[^.]+$/, "").trim() || file.name.trim());
  const [overwrite, setOverwrite] = useState(false);
  const trimmedName = nameDraft.trim();
  const hasConflict = Boolean(trimmedName && existingSongNames?.has(trimmedName));
  const blockedByConflict = !trimmedName || (selected !== "ai-vision" && hasConflict && !overwrite);

  const aiCostBadge =
    effectiveProvider === "local-cli"
      ? { label: tPair(lang, "本地 CLI", "Local CLI"), variant: "primary" as const }
      : { label: tPair(lang, "外发所配 AI / 消耗费用", "Cloud AI / Token Cost"), variant: "primary" as const };
  const aiBadge = aiConfigured
    ? effectiveProvider === "local-cli"
      ? { label: tPair(lang, `本地 CLI：${cliLabel}`, `Local CLI: ${cliLabel}`), variant: "ok" as const }
      : { label: tPair(lang, `已配模型：${aiSettings.model}`, `Model: ${aiSettings.model}`), variant: "ok" as const }
    : { label: tPair(lang, "需先配置模型", "AI setup required"), variant: "warn" as const };

  const options: EngineOption[] =
    kind === "pdf"
      ? [
          {
            id: "ai-vision",
            title: tPair(lang, "AI 视觉直接识谱（跳过规则 OMR）", "AI Vision Direct Transcription (Skip Rule-Based OMR)"),
            description: tPair(
              lang,
              "将 PDF 逐页渲染（上限 24 页）发送至你配置的视觉大模型，直接识别印刷谱、手写谱或复杂排版；不经过规则 OMR，结果标记为候选谱等待人工复核。",
              "Renders PDF pages (up to 24 pages) for your configured vision model—handles printed, handwritten, or irregular charts without rule-based OMR. Output stays marked as a candidate for review.",
            ),
            icon: <Sparkles size={15} aria-hidden="true" />,
            badges: [
              aiCostBadge,
              aiBadge,
            ],
          },
          {
            id: "local-omr",
            title: tPair(lang, "本地规则 OMR（Audiveris）", "Local Rule-Based OMR (Audiveris)"),
            description: tPair(
              lang,
              "完全在本机运行，不上传任何文件、不消耗 Token。适合清晰标准电脑排版五线鼓谱，并自动保留逐小节原图对照；手写或非常规排版识别率较低。",
              "Runs 100% locally and offline with zero uploads or token cost. Best for crisp computer-engraved drum sheet PDFs with per-bar source image preview; weaker on handwritten layouts.",
            ),
            icon: <Cpu size={15} aria-hidden="true" />,
            badges: [{ label: tPair(lang, "本地离线 / 免费不外发", "Local / Offline / Free"), variant: "ok" }],
          },
        ]
      : [
          {
            id: "ai-vision",
            title: tPair(lang, "AI 视觉直接识谱（智能关键帧去重 + 自动提取伴奏）", "AI Vision Direct Transcription (Smart Keyframe Dedup + Auto Audio)"),
            description: tPair(
              lang,
              "自动扫描并去重动态/翻页鼓谱画面（过滤游标微动，最多 24 帧）发给你的视觉大模型，同时自动提取视频伴奏音频用于回放对齐；绝不静默切换为规则 OMR。",
              "Deduplicates static/scrolling frames (ignoring cursor motion, up to 24 keyframes) for your vision model and automatically extracts backing audio for playback sync. Never silently switches to OMR.",
            ),
            icon: <Sparkles size={15} aria-hidden="true" />,
            badges: [
              aiCostBadge,
              aiBadge,
            ],
          },
          {
            id: "local-omr",
            title: tPair(lang, "本地规则 OMR（动态鼓谱视频）", "Local Rule-Based OMR (Drum-Sheet Video)"),
            description: tPair(
              lang,
              "完全在本机运行，适合清晰电脑排版的滚动或翻页鼓谱视频；自动切分小节并用规则引擎识谱，保留原视频与逐小节对照图。",
              "Runs 100% locally for crisp computer-engraved scrolling or paged drum-sheet videos, preserving original video and per-bar source previews.",
            ),
            icon: <Cpu size={15} aria-hidden="true" />,
            badges: [{ label: tPair(lang, "本地离线 / 免费不外发", "Local / Offline / Free"), variant: "ok" }],
          },
          {
            id: "local-adt",
            title: tPair(lang, "本地音频扒谱 ADT（真人演奏 / MV）", "Local Audio ADT (Live Performance / MV)"),
            description: tPair(
              lang,
              "忽略视频画面，直接用本地神经网络从音轨中听音扒鼓，适合无谱面的真人演奏视频、翻打视频或现场 MV。",
              "Ignores video visuals and transcribes drums directly from the audio track locally—ideal for live covers, MVs, or videos without sheet notation.",
            ),
            icon: <AudioLines size={15} aria-hidden="true" />,
            badges: [{ label: tPair(lang, "本地离线 / 免费不外发", "Local / Offline / Free"), variant: "ok" }],
          },
          {
            id: "local-auto",
            title: tPair(lang, "本地自动分类（OMR / ADT）", "Local Auto-Classify (OMR / ADT)"),
            description: tPair(
              lang,
              "完全本地检测视频是否包含标准鼓谱画面，自动路由至本地 OMR 或本地 ADT，不会调用任何外部 AI 模型。",
              "Locally inspects whether the video shows standard drum sheet notation and routes to local OMR or local ADT without calling any external AI.",
            ),
            icon: <Wand2 size={15} aria-hidden="true" />,
            badges: [{ label: tPair(lang, "本地离线 / 免费不外发", "Local / Offline / Free"), variant: "ok" }],
          },
        ];

  const confirmLabel =
    selected === "ai-vision"
      ? tPair(lang, "进入 AI 视觉识谱", "Continue to AI Vision")
      : tPair(lang, "开始本地识别", "Start Local Transcription");

  return (
    <ModalDialog
      open
      id="transcriptionChoiceModal"
      className="wb-choice-modal"
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      title={tPair(lang, "选择扒谱方式", "Choose Transcription Engine")}
      closeLabel={tr(lang, "close")}
      footer={
        <>
          <Button onClick={onCancel}>{tr(lang, "cancel")}</Button>
          <Button
            id="transcriptionChoiceConfirm"
            variant="primary"
            disabled={blockedByConflict}
            onClick={() => onConfirm(selected, remember, { customName: trimmedName, replace: hasConflict && overwrite })}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="wb-choice-file-bar">
        {kind === "pdf" ? <FileText size={15} aria-hidden="true" /> : <Film size={15} aria-hidden="true" />}
        <strong className="wb-choice-file-name" title={file.name}>
          {file.name}
        </strong>
        <Badge variant="default">
          {kind === "pdf" ? tPair(lang, "PDF 鼓谱", "PDF Score") : tPair(lang, "视频文件", "Video File")}
        </Badge>
      </div>

      <p className="wb-note">
        {kind === "pdf"
          ? tPair(
              lang,
              "你可以直接选择使用 AI 视觉大模型识谱，或使用本机免费离线的规则 OMR。所有流程均由你明确确认后执行。",
              "Choose between direct AI Vision transcription or offline rule-based local OMR. Nothing runs until you confirm.",
            )
          : tPair(
              lang,
              "动态鼓谱视频既可直接交给 AI 视觉大模型（自动去重关键帧并提取伴奏），也可使用本机离线 OMR / ADT。请明确选择处理引擎：",
              "Drum videos can be sent directly to AI Vision (with smart keyframe dedup and auto backing audio) or handled locally via OMR / ADT. Choose your engine:",
            )}
      </p>

      <div className="wb-intake-name-row">
        <label className="wb-form-label" htmlFor="intakeNameIn">
          {tr(lang, "scoreName")}
        </label>
        <Input
          id="intakeNameIn"
          type="text"
          value={nameDraft}
          onChange={(e) => {
            setNameDraft(e.target.value);
            setOverwrite(false);
          }}
        />
      </div>
      {hasConflict && (
        <div className="wb-intake-conflict" role="alert">
          <span>
            {tPair(
              lang,
              `曲库中已存在「${trimmedName}」，可修改名称或开启覆盖。`,
              `"${trimmedName}" already exists. Rename or enable overwrite.`,
            )}
          </span>
          <label className="wb-form-check">
            <Switch
              id="intakeOverwriteSwitch"
              checked={overwrite}
              onCheckedChange={setOverwrite}
            />
            {tPair(lang, "覆盖同名曲目", "Overwrite existing song")}
          </label>
        </div>
      )}

      <div
        className="wb-choice-list"
        role="radiogroup"
        aria-label={tPair(lang, "扒谱方式", "Transcription Engine")}
      >
        {options.map((opt) => {
          const isSelected = selected === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              data-engine={opt.id}
              className={`wb-choice-card ${isSelected ? "is-selected" : ""}`}
              onClick={() => {
                userTouchedRef.current = true;
                setSelected(opt.id);
              }}
            >
              <div className="wb-choice-card-head">
                <span className="wb-choice-card-title">
                  {opt.icon}
                  <strong>{opt.title}</strong>
                </span>
                <span className="wb-choice-badges">
                  {opt.badges.map((badge, idx) => (
                    <Badge key={idx} variant={badge.variant}>
                      {badge.label}
                    </Badge>
                  ))}
                </span>
              </div>
              <p className="wb-choice-desc">{opt.description}</p>
            </button>
          );
        })}
      </div>

      <label className="wb-form-check wb-choice-remember">
        <Switch
          id="transcriptionChoiceRemember"
          checked={remember}
          onCheckedChange={setRemember}
        />
        <span>
          {kind === "pdf"
            ? tPair(
                lang,
                "记住我对 PDF 文件的默认选择（随时可在「设置 → 常规」改回每次询问）",
                "Remember my choice for PDF files (reset anytime in Settings → General)",
              )
            : tPair(
                lang,
                "记住我对视频文件的默认选择（随时可在「设置 → 常规」改回每次询问）",
                "Remember my choice for video files (reset anytime in Settings → General)",
              )}
        </span>
      </label>
    </ModalDialog>
  );
};
