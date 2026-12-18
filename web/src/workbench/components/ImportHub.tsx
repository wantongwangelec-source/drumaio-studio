import React, { useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Download, Link2, Loader2, Radio, Sparkles, Upload, X } from "lucide-react";
import { tPair, tr, type Lang } from "../i18n";
import { Button, Input } from "../ui";

export const ACCEPTED_MEDIA_AND_SCORE_FILES =
  ".mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.mp4,.mov,.mkv,.webm,.pdf,.musicxml,.xml,.mxl,.gp3,.gp4,.gp5,.gpx,.gp,.gp6,.mid,.midi,.zip,.dmo,.json,.gtp,.gp7,.gp8";

export interface ImportJobBanner {
  name: string;
  stage: string;
  pct: number;
  error?: string | null;
  status: "running" | "done" | "error";
}

export interface ImportHubProps {
  lang: Lang;
  busy: boolean;
  route?: "auto" | "omr" | "adt";
  step?: number;
  embedded?: boolean;
  activeJob?: ImportJobBanner | null;
  quickOpenSongName?: string | null;
  onQuickOpenSong?: (name: string) => void;
  onOpenImportedSong?: (name: string) => void;
  onDismissJob?: () => void;
  onStepChange?: (step: number) => void;
  onRouteChange?: (route: "auto" | "omr" | "adt") => void;
  onFetchUrl: (
    url: string,
    name: string,
    route: "auto" | "omr" | "adt",
    step: number,
  ) => Promise<boolean | void>;
  onUploadFile: (file: File, step: number, route: "auto" | "omr" | "adt") => Promise<void>;
  onOpenAIImport: () => void;
  onNewScore?: () => void;
  onOpenLanReceive?: () => void;
}

export const ImportHub: React.FC<ImportHubProps> = ({
  lang,
  busy,
  step = 8,
  embedded = false,
  activeJob = null,
  quickOpenSongName,
  onQuickOpenSong,
  onOpenImportedSong,
  onDismissJob,
  onFetchUrl,
  onUploadFile,
  onOpenAIImport,
  onNewScore,
  onOpenLanReceive,
}) => {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const locked = busy || activeJob?.status === "running";

  const handleFetch = async () => {
    if (!url.trim() || locked) return;
    const ok = await onFetchUrl(url.trim(), name.trim(), "auto", step);
    if (ok !== false) {
      setUrl("");
      setName("");
    }
  };

  return (
    <div className={embedded ? "wb-empty-state wb-import-hub" : "wb-import-hub-modal"}>
      {embedded && <p>{tr(lang, "selectSongHint")}</p>}

      <div className="wb-ingest wb-import-hub-panel">
        <div className="wb-ingest-row">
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
              onKeyDown={(e) => e.key === "Enter" && void handleFetch()}
            />
          </div>
          <Input
            id="fetchName"
            type="text"
            uiSize="sm"
            disabled={locked}
            className="name-in wb-import-name"
            value={name}
            placeholder={tr(lang, "scoreName")}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void handleFetch()}
          />
          <Button
            id="fetchBtn"
            size="sm"
            variant={url.trim() ? "primary" : "default"}
            disabled={locked || !url.trim()}
            onClick={() => void handleFetch()}
          >
            <Download size={13} aria-hidden="true" />
            {tr(lang, "fetch")}
          </Button>
        </div>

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
              if (f && !locked) void onUploadFile(f, step, "auto");
            }}
          />
          <Button
            id="uploadBtn"
            size="sm"
            variant="primary"
            disabled={locked}
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={13} aria-hidden="true" />
            {tr(lang, "uploadFile")}
          </Button>
          {quickOpenSongName && onQuickOpenSong && (
            <Button size="sm" disabled={locked} onClick={() => onQuickOpenSong(quickOpenSongName)}>
              {tPair(lang, `打开「${quickOpenSongName}」`, `Open "${quickOpenSongName}"`)}
            </Button>
          )}
          <Button
            id="aiImportBtn"
            className="wb-import-ai-slot"
            size="sm"
            disabled={locked}
            title={tPair(
              lang,
              "使用你配置的视觉大模型直接识谱（支持图片、PDF 及动态鼓谱视频关键帧去重与伴奏提取），绝不静默切换为规则 OMR",
              "Transcribe images, PDFs, or drum-sheet videos directly with your configured AI vision model (with keyframe dedup & backing audio extraction); never silently switches to OMR",
            )}
            onClick={onOpenAIImport}
          >
            <Sparkles size={13} aria-hidden="true" />
            {tr(lang, "aiImport")}
          </Button>
        </div>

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
                {activeJob.status === "running" && (
                  <span className="wb-import-progress-pct">
                    {Math.max(0, Math.min(100, Math.round(activeJob.pct)))}%
                  </span>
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
                      ? Math.max(4, Math.min(100, Math.round(activeJob.pct)))
                      : 100
                  }%`,
                }}
              />
            </div>

            {activeJob.status === "running" && (
              <span className="wb-import-progress-hint">
                {tPair(
                  lang,
                  "正在下载或识别中，已暂时锁定其他导入操作以免并发冲突。",
                  "Import in progress; other import actions are temporarily locked.",
                )}
              </span>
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
