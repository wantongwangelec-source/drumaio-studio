import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Download, Square, Video } from "lucide-react";
import type { ScoreLegendEntry, ScoreMeasure } from "../../../drummer-shared/utils/vexflowRenderer";
import { studioApi, type SongPayload } from "../../api/client";
import { tPair, type Lang } from "../../i18n";
import { Button } from "../../ui";
import { WheelSelect } from "../WheelSelect";
import type { ScorePosition } from "./PerformanceScore";
import type { PerformanceMix } from "../../audio/performanceMix";

type CaptureState = "idle" | "preparing" | "recording" | "finishing";

export function PerformanceVideo({ lang, song, systems, naturalSpacing, legend, controlsHost, statusHost, exitPreviewRef, position, onStateChange, onBegin, stem, onStemChange, separatingStem = false, mix, children }: {
  lang: Lang;
  song: SongPayload;
  systems: ScoreMeasure[][];
  naturalSpacing: boolean;
  legend: ScoreLegendEntry[];
  controlsHost: HTMLDivElement | null;
  statusHost?: HTMLDivElement | null;
  exitPreviewRef?: MutableRefObject<(() => boolean) | null>;
  position: ScorePosition;
  stem: string;
  onStemChange: (stem: string) => void;
  separatingStem?: boolean;
  mix: PerformanceMix;
  onStateChange: (busy: boolean) => void;
  onBegin?: () => void;
  children: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useRef<AbortController | null>(null);
  const stopCapture = useRef<(() => void) | null>(null);
  const [state, setState] = useState<CaptureState>("idle");
  const [stems, setStems] = useState<string[]>([]);
  const [failure, setFailure] = useState("");
  const [video, setVideo] = useState<{ url: string; mp4: boolean; indexed: boolean } | null>(null);

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => () => { if (video) URL.revokeObjectURL(video.url); }, [video]);
  useEffect(() => {
    if (!exitPreviewRef) return;
    exitPreviewRef.current = () => {
      if (!video) return false;
      setVideo(null);
      return true;
    };
    return () => { exitPreviewRef.current = null; };
  }, [exitPreviewRef, video]);
  useEffect(() => {
    if (!song.hasAudio) return;
    let mounted = true;
    void studioApi.stemStatus(song.name).then(({ stems }) => {
      if (mounted) setStems(stems ?? []);
    }).catch(() => {});
    return () => { mounted = false; };
  }, [song.name, song.hasAudio]);

  const busy = state !== "idle";
  const videoTitle = (song.scoreTitle || song.name).trim().replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ") || "drum-score";
  useEffect(() => onStateChange(busy), [busy, onStateChange]);
  const supported = typeof globalThis.MediaRecorder !== "undefined" && Boolean(HTMLCanvasElement.prototype.captureStream);
  async function start() {
    if (active.current || !canvas.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    onBegin?.();
    setFailure("");
    setVideo(null);
    setState("preparing");
    const AudioCtx = typeof window !== "undefined"
      ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined;
    const audioContext = AudioCtx ? new AudioCtx() : undefined;
    if (audioContext && audioContext.state === "suspended") {
      void audioContext.resume().catch(() => {});
    }
    let handedOff = false;
    try {
      const { recordScoreVideo, scoreVideoMimeType } = await import("../../audio/performanceRecording");
      signal.throwIfAborted();
      const mimeType = scoreVideoMimeType();
      if (!mimeType) throw new Error(tPair(lang, "当前环境不支持视频录制", "Video recording is unavailable in this browser"));
      handedOff = true;
      const capture = await recordScoreVideo({ canvas: canvas.current, song, systems, naturalSpacing, legend, position, stem, mix, mimeType, signal, audioContext });
      stopCapture.current = capture.stop;
      if (!signal.aborted) setState("recording");
      const captured = await capture.result;
      signal.throwIfAborted();
      if (!captured.size) throw new Error(tPair(lang, "没有录到视频帧", "The recording contains no video frames"));
      setState("finishing");
      let blob = captured;
      let indexed = false;
      try {
        const response = await fetch("/api/fix-recording", {
          method: "POST", signal, body: captured,
          headers: { "Content-Type": captured.type.startsWith("video/mp4") ? "video/mp4" : "video/webm" },
        });
        if (response.ok) {
          const remuxed = await response.blob();
          if (remuxed.size) { blob = remuxed; indexed = true; }
        }
      } catch { /* Native capture stays downloadable if muxing is unavailable. */ }
      signal.throwIfAborted();
      setVideo({ url: URL.createObjectURL(blob), mp4: blob.type.startsWith("video/mp4"), indexed });
    } catch (error) {
      if (!handedOff) void audioContext?.close().catch(() => {});
      if (!signal.aborted) setFailure(String((error as Error)?.message || error));
    } finally {
      active.current = null;
      stopCapture.current = null;
      if (!signal.aborted) setState("idle");
    }
  }

  const statusText = !song.hasAudio
    ? tPair(lang, "请先添加伴奏音频，再录制动态鼓谱。", "Attach audio before recording a score video.")
    : !supported
      ? tPair(lang, "当前环境不支持视频录制。", "Video recording is unavailable in this browser.")
      : failure ||
        (state === "preparing"
          ? tPair(lang, "正在准备谱面和音频…", "Preparing notation and audio…")
          : state === "recording"
            ? tPair(lang, "正在录制 1920×1080", "Recording at 1920×1080")
            : state === "finishing"
              ? tPair(lang, "正在封装视频…", "Finalizing video…")
              : video && !video.indexed
                ? tPair(lang, "视频可下载，原始录制可能无法拖动进度。", "The recording can be downloaded. Seeking may be unavailable.")
                : "");

  const statusNode = (
    <div
      role="status"
      className={[
        "wb-performance-status",
        state === "recording" ? "is-recording" : "",
        failure ? "is-error" : "",
      ].filter(Boolean).join(" ")}
    >
      {statusText}
    </div>
  );

  const isMediaView = state === "recording" || Boolean(video);

  return (
    <div className={`wb-performance-video no-print${isMediaView ? " is-media-view" : ""}`}>
      {controlsHost && createPortal(<>
        <label className="wb-field">
          <span className="wb-field-label">{tPair(lang, "试听／录制音轨", "Preview / recording audio")}</span>
          <WheelSelect
            ariaLabel={tPair(lang, "试听／录制音轨", "Preview / recording audio")}
            disabled={busy || separatingStem || !song.hasAudio}
            value={stem === "no_drums" || stem === "drums" ? stem : ""}
            options={[
              { value: "", label: tPair(lang, "原始伴奏", "Original audio") },
              {
                value: "no_drums",
                label:
                  stems.includes("no_drums")
                    ? tPair(lang, "无鼓伴奏", "No drums (minus)")
                    : tPair(lang, "无鼓伴奏（分离）", "No drums (separate)"),
              },
              {
                value: "drums",
                label:
                  stems.includes("drums")
                    ? tPair(lang, "分离鼓轨", "Separated drums")
                    : tPair(lang, "分离鼓轨（分离）", "Separated drums (separate)"),
              },
            ]}
            onChange={onStemChange}
          />
        </label>
        {state === "recording" ? (
          <Button key="stop" size="sm" variant="danger" onClick={() => { setState("finishing"); stopCapture.current?.(); }}>
            <Square size={11} fill="currentColor" aria-hidden="true" />
            <span>{tPair(lang, "停止录制", "Stop recording")}</span>
          </Button>
        ) : (
          <Button key="start" size="sm" variant="primary" disabled={busy || !supported || !song.hasAudio || song.total === 0} onClick={() => void start()}>
            <Video size={13} aria-hidden="true" />
            <span>{tPair(lang, "开始录制", "Start recording")}</span>
          </Button>
        )}
        {video && (
          <a className="ui-btn ui-btn-sm wb-performance-download" href={video.url} download={`${videoTitle}.${video.mp4 ? "mp4" : "webm"}`}>
            <Download size={12} aria-hidden="true" />
            <span>{tPair(lang, "下载视频", "Download video")}</span>
          </a>
        )}
      </>, controlsHost)}
      {statusHost ? createPortal(statusNode, statusHost) : statusNode}
      <canvas ref={canvas} hidden={state !== "recording"} aria-label={tPair(lang, "录制预览", "Recording preview")} />
      {video && <video src={video.url} controls playsInline aria-label={tPair(lang, "已录制的视频", "Recorded video")} />}
      {!isMediaView && children}
    </div>
  );
}
