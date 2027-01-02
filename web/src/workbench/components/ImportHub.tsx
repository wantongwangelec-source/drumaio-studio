import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Link2, Loader2, Radio, Sparkles, Square, Upload, X } from "lucide-react";
import type { TranscriptionRoute } from "../api/desktopBridge";
import { tPair, tr, type Lang } from "../i18n";
import { Button, Input } from "../ui";
import { computeStageSmoothPct } from "../utils/stageProgress";
import { WheelSelect } from "./WheelSelect";

export const ACCEPTED_MEDIA_AND_SCORE_FILES =
  ".mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.mp4,.mov,.mkv,.webm,.avi,.pdf,.jpg,.jpeg,.png,.webp,.musicxml,.xml,.mxl,.gp3,.gp4,.gp5,.gpx,.gp,.gp6,.mid,.midi,.zip,.dmo,.json,.gtp,.gp7,.gp8";

export interface ImportJobBanner {
  name: string;
  stage: string;
  pct: number;
  error?: string | null;
  status: "running" | "done" | "error";
  /** Set when the backend died mid-analysis and the job was recovered from the library after a restart. */
  interrupted?: boolean;
}

export interface ImportHubProps {
  lang: Lang;
  busy: boolean;
  route?: TranscriptionRoute;
  step?: number;
  embedded?: boolean;
  activeJob?: ImportJobBanner | null;
  importError?: string | null;
  lowMemoryHint?: string | null;
  onDismissLowMemoryHint?: () => void;
  onDismissError?: () => void;
  onOpenImportedSong?: (name: string) => void;
  onDismissJob?: () => void;
  /** Re-run analysis for a failed job on the media already stored for it (no re-upload). */
  onRetryJob?: (name: string) => void | Promise<void>;
  onCancelJob?: (name: string) => void | Promise<void>;
  cancellingJob?: boolean;
  onStepChange?: (step: number) => void;
  onRouteChange?: (route: TranscriptionRoute) => void;
  onFetchUrl: (
    url: string,
    name: string,
    route: "auto" | "omr" | "adt",
    step: number,
  ) => Promise<boolean | void>;
  onUploadFile: (file: File, step: number, route: TranscriptionRoute) => Promise<void>;
  onOpenAIImport: () => void;
  aiConfigured?: boolean;
  onSelectAIFile?: (file: File) => void;
  onNewScore?: () => void;
  onOpenLanReceive?: () => void;
}

export const ImportHub: React.FC<ImportHubProps> = ({
  lang,
  busy,
  route,
  step = 8,
  embedded = false,
  activeJob = null,
  importError = null,
  lowMemoryHint = null,
  onDismissLowMemoryHint,
  onDismissError,
  onOpenImportedSong,
  onDismissJob,
  onRetryJob,
  onCancelJob,
  cancellingJob = false,
  onRouteChange,
  onFetchUrl,
  onUploadFile,
  onOpenAIImport,
  aiConfigured = false,
  onSelectAIFile,
  onNewScore,
  onOpenLanReceive,
}) => {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [localRoute, setLocalRoute] = useState<TranscriptionRoute>(() => {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem("drumaio.defaultRoute");
      if (saved === "auto" || saved === "omr" || saved === "adt" || saved === "ai") return saved;
    }
    return "auto";
  });
  const activeRoute: TranscriptionRoute = route ?? localRoute;
  const setRoute = (next: TranscriptionRoute) => {
    setLocalRoute(next);
    if (onRouteChange) {
      onRouteChange(next);
    } else if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem("drumaio.defaultRoute", next);
      } catch {
        // ignore storage errors
      }
    }
  };
  const fileRef = useRef<HTMLInputElement>(null);
  const aiFileRef = useRef<HTMLInputElement>(null);

  const locked = busy || activeJob?.status === "running";

  // Smoothly interpolate progress inside each backend stage so long phases (e.g. Demucs) keep moving.
  const [smoothPct, setSmoothPct] = useState(0);
  const smoothJobRef = useRef<string | null>(null);
  const stageRef = useRef<{ key: string; startAt: number; startPct: number }>({
    key: "",
    startAt: 0,
    startPct: 0,
  });
  const realPct = activeJob ? Math.max(0, Math.min(100, activeJob.pct)) : 0;
  const activeJobName = activeJob?.name ?? null;
  const activeJobStage = activeJob?.stage ?? "";
  const activeJobStatus = activeJob?.status ?? null;

  useEffect(() => {
    if (!activeJobName || activeJobStatus !== "running") {
      smoothJobRef.current = null;
      stageRef.current = { key: "", startAt: 0, startPct: 0 };
      setSmoothPct(activeJobStatus === "done" ? 100 : realPct);
      return;
    }
    const now = Date.now();
    const key = `${activeJobStage}|${Math.floor(realPct)}`;
    if (smoothJobRef.current !== activeJobName) {
      smoothJobRef.current = activeJobName;
      stageRef.current = { key, startAt: now, startPct: realPct };
      setSmoothPct(realPct);
    } else if (stageRef.current.key !== key) {
      const base = Math.max(realPct, stageRef.current.startPct);
      setSmoothPct((prev) => {
        const nextStart = Math.max(prev, base);
        stageRef.current = { key, startAt: now, startPct: nextStart };
        return nextStart;
      });
    }
    const timer = window.setInterval(() => {
      const { startAt, startPct } = stageRef.current;
      const next = computeStageSmoothPct(startPct, realPct, activeJobStage, Date.now() - startAt);
      setSmoothPct((prev) => (next > prev ? next : prev));
    }, 250);
    return () => window.clearInterval(timer);
  }, [activeJobName, activeJobStage, activeJobStatus, realPct]);

  const shownPct =
    activeJobStatus === "running"
      ? Math.max(realPct, Math.min(97, smoothPct))
      : activeJobStatus === "done"
        ? 100
        : realPct;

  const handleStartAnalysis = async () => {
    if (locked) return;
    if (url.trim()) {
      const fetchTarget: "auto" | "omr" | "adt" = activeRoute === "ai" ? "auto" : activeRoute;
      const ok = await onFetchUrl(url.trim(), name.trim(), fetchTarget, step);
      if (ok !== false) {
        setUrl("");
        setName("");
      }
      return;
    }
    if (activeRoute === "ai") {
      if (aiConfigured && onSelectAIFile) {
        aiFileRef.current?.click();
        return;
      }
      onOpenAIImport();
      return;
    }
    fileRef.current?.click();
  };

  return (
    <div className={embedded ? "wb-empty-state wb-import-hub" : "wb-import-hub-modal"}>
      {embedded && <p>{tr(lang, "selectSongHint")}</p>}

      <div className="wb-ingest wb-import-hub-panel">
        <div className="wb-ingest-row wb-import-url-row">
          <div className="wb-input-with-icon">
            <span className="wb-input-icon" aria-hidden="true">
              <Link2 size={13} />
            </span>
            <Input
              id="fetchUrl"
              type="text"
              uiSize="sm"
              disabled={locked}
              value={url}
              placeholder={tr(lang, "pasteUrl")}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void handleStartAnalysis()}
            />
          </div>
          <Input
            id="fetchName"
            type="text"
            uiSize="sm"
            disabled={locked}
            className="name-in wb-import-name"
            value={name}
            placeholder={tr(lang, "scoreNameOptional")}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void handleStartAnalysis()}
          />
        </div>

        <div className="wb-import-divider" aria-hidden="true" />

        <div className="wb-ingest-row wb-import-actions">
          {onNewScore && <Button id="newScoreBtn" size="sm" disabled={locked} onClick={onNewScore}>
            {tPair(lang, "新建鼓谱", "New score")}
          </Button>}
          <input
            ref={fileRef}
            id="fileIn"
            type="file"
            accept={ACCEPTED_MEDIA_AND_SCORE_FILES}
            disabled={locked}
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f && !locked) void onUploadFile(f, step, activeRoute);
            }}
          />
          <Button
            id="uploadBtn"
            size="sm"
            disabled={locked}
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={13} aria-hidden="true" />
            {tr(lang, "uploadFile")}
          </Button>
          <input
            ref={aiFileRef}
            id="aiFileIn"
            type="file"
            accept={ACCEPTED_MEDIA_AND_SCORE_FILES}
            disabled={locked}
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f && !locked) onSelectAIFile?.(f);
            }}
          />
          <div className="wb-import-analyze-group">
            <WheelSelect
              id="fetchRoute"
              className="wb-fetch-route"
              wide={false}
              disabled={locked}
              value={activeRoute}
              ariaLabel={tPair(lang, "分析方式", "Analysis Engine")}
              options={[
                { value: "auto", label: tr(lang, "routeAuto") },
                { value: "omr", label: "OMR" },
                { value: "adt", label: "ADT" },
                { value: "ai", label: "AI" },
              ]}
              onChange={(v) => setRoute(v as TranscriptionRoute)}
            />
            <Button
              id="aiImportBtn"
              size="sm"
              variant="primary"
              disabled={locked}
              title={tPair(
                lang,
                "输入视频链接直接下载分析，或选择文件按所选模式开始分析",
                "Download and analyze a pasted URL, or select a file with the chosen engine",
              )}
              onClick={() => void handleStartAnalysis()}
            >
              <Sparkles size={13} aria-hidden="true" />
              {tPair(lang, "开始分析", "Start Analysis")}
            </Button>
          </div>
        </div>

        {lowMemoryHint && (activeRoute === "auto" || activeRoute === "adt") && (
          <div
            id="importMemoryNotice"
            className="wb-notices"
            role="status"
            aria-live="polite"
            style={{ margin: "0 0 8px" }}
          >
            <div className="wb-notices-head">
              <div className="wb-notices-summary">
                <AlertCircle size={14} aria-hidden="true" />
                <span>{lowMemoryHint}</span>
              </div>
              {onDismissLowMemoryHint && (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={tr(lang, "close")}
                  title={tr(lang, "close")}
                  onClick={onDismissLowMemoryHint}
                >
                  <X size={12} aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        )}

        {importError && activeJob?.status !== "running" && (
          <div
            id="importErrorBanner"
            className="wb-import-progress"
            data-status="error"
            role="alert"
          >
            <div className="wb-import-progress-head">
              <div className="wb-import-progress-title">
                <AlertCircle size={14} className="wb-import-icon-err" aria-hidden="true" />
                <span className="wb-error">{importError}</span>
              </div>
              {onDismissError && (
                <div className="wb-import-progress-actions">
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={tr(lang, "close")}
                    title={tr(lang, "close")}
                    onClick={onDismissError}
                  >
                    <X size={12} aria-hidden="true" />
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}

        {activeJob && (
          <div
            id="importProgress"
            className="wb-import-progress"
            data-status={activeJob.status}
            role="status"
            aria-live="polite"
          >
            <div className="wb-import-progress-head">
              <div className="wb-import-progress-title">
                {activeJob.status === "running" && (
                  <Loader2 size={14} className="wb-spin" aria-hidden="true" />
                )}
                {activeJob.status === "done" && (
                  <CheckCircle2 size={14} className="wb-import-icon-ok" aria-hidden="true" />
                )}
                {activeJob.status === "error" && (
                  <AlertCircle size={14} className="wb-import-icon-err" aria-hidden="true" />
                )}
                <strong>{activeJob.name}</strong>
                <span className="wb-import-progress-stage">{activeJob.stage}</span>
              </div>
              <div className="wb-import-progress-actions">
                {activeJob.status === "running" && onCancelJob && (
                  <Button
                    id="importCancelBtn"
                    size="xs"
                    variant="danger"
                    disabled={cancellingJob}
                    aria-label={cancellingJob ? tPair(lang, "正在取消…", "Cancelling…") : tr(lang, "cancel")}
                    title={cancellingJob ? tPair(lang, "正在取消…", "Cancelling…") : tr(lang, "cancel")}
                    onClick={() => void onCancelJob(activeJob.name)}
                  >
                    {cancellingJob ? (
                      <Loader2 size={12} className="wb-spin" aria-hidden="true" />
                    ) : (
                      <Square size={11} aria-hidden="true" />
                    )}
                    <span>{cancellingJob ? tPair(lang, "取消中…", "Cancelling…") : tr(lang, "cancel")}</span>
                  </Button>
                )}
                {activeJob.status === "done" && onOpenImportedSong && (
                  <Button
                    id="importOpenBtn"
                    size="xs"
                    variant="primary"
                    onClick={() => onOpenImportedSong(activeJob.name)}
                  >
                    {tPair(lang, "打开鼓谱", "Open Score")}
                  </Button>
                )}
                {activeJob.status === "error" && onRetryJob && (
                  <Button
                    id="importRetryBtn"
                    size="xs"
                    variant="primary"
                    onClick={() => void onRetryJob(activeJob.name)}
                  >
                    {tPair(lang, "重试", "Retry")}
                  </Button>
                )}
                {activeJob.status !== "running" && onDismissJob && (
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={tr(lang, "close")}
                    title={tr(lang, "close")}
                    onClick={onDismissJob}
                  >
                    <X size={12} aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>

            <div className="wb-import-progress-track" aria-hidden="true">
              <div
                className={`wb-import-progress-bar ${
                  activeJob.status === "done"
                    ? "is-done"
                    : activeJob.status === "error"
                      ? "is-error"
                      : ""
                }`}
                style={{
                  width: `${
                    activeJob.status === "running"
                      ? Math.max(4, Math.min(100, Math.round(shownPct)))
                      : 100
                  }%`,
                }}
              />
            </div>

            {activeJob.status === "running" && (
              <div className="wb-import-progress-footer">
                <span className="wb-import-progress-hint">
                  {tPair(
                    lang,
                    "正在下载或识别中，已暂时锁定其他导入操作以免并发冲突。",
                    "Import in progress; other import actions are temporarily locked.",
                  )}
                </span>
                <span className="wb-import-progress-pct">
                  {Math.max(0, Math.min(100, Math.round(shownPct)))}%
                </span>
              </div>
            )}
            {activeJob.status === "error" && activeJob.error && (
              <div className="wb-error">{activeJob.error}</div>
            )}
          </div>
        )}
      </div>

      <div className="wb-empty-hints">
        <span className="wb-empty-drop-hint">{tr(lang, "dropHint")}</span>
        {onOpenLanReceive && (
          <Button size="sm" variant="ghost" disabled={locked} onClick={onOpenLanReceive}>
            <Radio size={14} aria-hidden="true" />
            {tPair(lang, "接收局域网鼓谱", "Receive LAN score")}
          </Button>
        )}
      </div>
    </div>
  );
};
