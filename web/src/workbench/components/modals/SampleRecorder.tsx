import { useEffect, useRef, useState } from "react";
import { encodeSample } from "../../audio/sampleRecording";
import { tPair, type Lang } from "../../i18n";
import { Badge, Button, Switch } from "../../ui";

function formatRecTime(sec: number): string {
  const s = Math.max(0, Math.min(15, Math.floor(sec)));
  return `00:${String(s).padStart(2, "0")} / 00:15`;
}

export function SampleRecorder({ drum, lang, onApply, onClose }: {
  drum: string;
  lang: Lang;
  onApply: (file: File) => Promise<void>;
  onClose: () => void;
}) {
  const current = useRef<{ recorder: MediaRecorder; stream: MediaStream; timer: number; ticker: number } | null>(null);
  const active = useRef(true);
  const [stage, setStage] = useState<"idle" | "starting" | "recording" | "saving">("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState("");
  const [take, setTake] = useState<Blob>();
  const [url, setUrl] = useState("");
  const [trim, setTrim] = useState(true);
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      const session = current.current;
      if (session) {
        window.clearTimeout(session.timer);
        window.clearInterval(session.ticker);
        if (session.recorder.state !== "inactive") session.recorder.stop();
        session.stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);
  useEffect(() => {
    if (!take) { setUrl(""); return; }
    const object = URL.createObjectURL(take);
    setUrl(object);
    return () => URL.revokeObjectURL(object);
  }, [take]);
  const start = async () => {
    setError("");
    setTake(undefined);
    setConfirmDiscard(false);
    setElapsedSec(0);
    setStage("starting");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (!active.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const stop = () => { if (recorder.state !== "inactive") recorder.stop(); };
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        stream?.getTracks().forEach((track) => track.stop());
        if (current.current?.recorder === recorder) {
          window.clearTimeout(current.current.timer);
          window.clearInterval(current.current.ticker);
          current.current = null;
        }
        if (!active.current) return;
        setTake(chunks.length ? new Blob(chunks, { type: recorder.mimeType }) : undefined);
        setStage("idle");
      };
      recorder.onerror = () => {
        if (active.current) setError(label("录音失败。", "Could not record."));
        stop();
      };
      recorder.start();
      const startedAt = Date.now();
      const ticker = window.setInterval(() => {
        if (active.current) setElapsedSec((Date.now() - startedAt) / 1000);
      }, 250);
      current.current = { recorder, stream, timer: window.setTimeout(stop, 15000), ticker };
      setStage("recording");
    } catch (err) {
      stream?.getTracks().forEach((track) => track.stop());
      if (active.current) {
        setError(String(err));
        setStage("idle");
      }
    }
  };
  const requestClose = () => {
    if (take && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };
  return <section className="wb-kit-card wb-practice-form" aria-label={label("录制音色", "Record drum sample")}>
    <div className="wb-practice-row">
      <strong>{drum}</strong>
      {stage === "recording" && (
        <Badge variant="danger" role="status">{formatRecTime(elapsedSec)}</Badge>
      )}
    </div>
    <div className="wb-practice-row">
      <Button onClick={() => {
        const recorder = current.current?.recorder;
        if (recorder && recorder.state !== "inactive") recorder.stop();
        else if (stage === "idle") void start();
      }} disabled={stage === "starting" || stage === "saving"}>
        {stage === "recording" ? label("停止录音", "Stop recording") : label("开始录音", "Start recording")}
      </Button>
      {confirmDiscard ? (
        <>
          <Button variant="danger" onClick={onClose}>{label("放弃录音", "Discard take")}</Button>
          <Button onClick={() => setConfirmDiscard(false)}>{label("继续保留", "Keep take")}</Button>
        </>
      ) : (
        <Button onClick={requestClose} disabled={stage === "saving"}>{label("关闭", "Close")}</Button>
      )}
    </div>
    {take && <>
      <audio controls src={url || undefined} />
      <label className="wb-form-check"><Switch checked={trim} onCheckedChange={setTrim} ariaLabel={label("裁掉首尾静音", "Trim leading and trailing silence")} /> {label("裁掉首尾静音", "Trim leading and trailing silence")}</label>
      <Button disabled={stage !== "idle"} onClick={() => {
        setStage("saving");
        void encodeSample(take, trim).then(onApply).then(onClose).catch((err) => {
          if (active.current) { setError(String(err)); setStage("idle"); }
        });
      }}>{label("保存并选用", "Save and use")}</Button>
    </>}
    {error && <span className="wb-error" role="alert">{error}</span>}
  </section>;
}
