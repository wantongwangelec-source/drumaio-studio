import { useEffect, useMemo, useRef, useState } from "react";
import { meterAt } from "../../../drummer-shared/domain/meter";
import type { SongPayload } from "../../api/client";
import { backingTimeline, backingTrackTime, type SourceTempo } from "../../audio/sourceTimeline";
import { offsetAfterDrag, waveformPeaks } from "../../audio/waveform";
import { tPair, type Lang } from "../../i18n";
import { Button, Input, ModalDialog } from "../../ui";

export function BackingOffsetModal({ lang, song, bar, starts, cells, loadAudio, onAutoAlignTempo, onApply, onClose }: {
  lang: Lang;
  song: SongPayload;
  bar: number;
  starts: number[];
  cells: number[];
  loadAudio: () => Promise<AudioBuffer | null>;
  onAutoAlignTempo?: () => Promise<{
    segmentsCount: number;
    beforeMaxDriftMs: number;
    afterMaxDriftMs: number;
  }>;
  onApply: (offset: number, sourceTempo?: SourceTempo) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(song.offsetMs);
  const [separateTempo, setSeparateTempo] = useState(Boolean(song.sourceTempo));
  const [sourceBpm, setSourceBpm] = useState(String(song.sourceTempo?.bpm ?? song.bpm));
  const [barBpm, setBarBpm] = useState(String(song.sourceTempo
    ? song.sourceTempo.barBpmOverrides?.[bar] ?? ""
    : song.barBpm[bar + 1] ?? ""));
  const [audio, setAudio] = useState<AudioBuffer | null>();
  const [aligningTempo, setAligningTempo] = useState(false);
  const [alignNotice, setAlignNotice] = useState("");
  const drag = useRef<{ id: number; x: number; value: number } | null>(null);
  const isValidBpm = (bpm: number) => Number.isFinite(bpm) && bpm >= 20 && bpm <= 360;
  const isValid = !separateTempo || (isValidBpm(Number(sourceBpm)) && (!barBpm || isValidBpm(Number(barBpm))));
  const tempo = useMemo<SourceTempo | undefined>(() => {
    if (!separateTempo || !isValid) return undefined;
    const barBpmOverrides = song.sourceTempo ? { ...song.sourceTempo.barBpmOverrides } :
      Object.fromEntries(Object.entries(song.barBpm).map(([index, bpm]) => [Number(index) - 1, bpm]));
    if (barBpm) barBpmOverrides[bar] = Number(barBpm);
    else delete barBpmOverrides[bar];
    return { bpm: Number(sourceBpm), barBpmOverrides };
  }, [separateTempo, isValid, song.sourceTempo, song.barBpm, bar, sourceBpm, barBpm]);
  const timeline = useMemo(() => backingTimeline(starts, cells, tempo, 0), [starts, cells, tempo]);
  const anchorTime = timeline.timeAt(starts[bar]);
  const beatSeconds = (timeline.timeAt(starts[bar + 1]) - anchorTime) / meterAt(song, bar)[0];
  const span = Math.max(4, Math.min(12, beatSeconds * 8));
  const width = 600;
  const startTime = anchorTime - span / 3;
  const markers = useMemo(() => cells.flatMap((_, index) => {
    if (timeline.timeAt(starts[index + 1]) < startTime || timeline.timeAt(starts[index]) > startTime + span) return [];
    const [beats] = meterAt(song, index);
    const duration = (starts[index + 1] - starts[index]) / beats;
    return Array.from({ length: beats }, (_, beat) => ({
      x: (timeline.timeAt(starts[index] + beat * duration) - startTime) * width / span,
      active: index === bar && beat === 0, key: `${index}:${beat}`,
    })).filter(({ x }) => x >= 0 && x <= width);
  }), [timeline, starts, song, cells, startTime, span, bar]);
  const peaks = useMemo(() => audio && waveformPeaks(audio, backingTrackTime(startTime, value), span, width / 2),
    [audio, span, startTime, value]);
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  useEffect(() => {
    let active = true;
    void loadAudio().then((buffer) => { if (active) setAudio(buffer); });
    return () => { active = false; };
  }, [loadAudio]);
  return <ModalDialog open title={label("伴奏波形对齐", "Align backing track")} closeLabel={label("关闭", "Close")}
    onOpenChange={(open) => { if (!open) onClose(); }}
    footer={<Button variant="primary" disabled={!isValid} onClick={() => { onApply(value, tempo); onClose(); }}>{label("应用", "Apply")}</Button>}>
    <div className="wb-practice-form">
      <div className="wb-practice-row">
        <label>{label("偏移 (ms)", "Offset (ms)")} <Input type="number" step={1} value={value}
          onChange={(e) => setValue(Math.round(Number(e.target.value)) || 0)} /></label>
        <Button size="sm" onClick={() => setValue(0)}>{label("归零", "Reset")}</Button>
        {onAutoAlignTempo && (
          <Button
            size="sm"
            disabled={aligningTempo}
            onClick={() => {
              setAligningTempo(true);
              setAlignNotice("");
              void onAutoAlignTempo()
                .then((res) => {
                  if (res.segmentsCount > 0) {
                    setAlignNotice(
                      label(
                        `已对齐 ${res.segmentsCount} 个分段速度（最大偏差 ${res.beforeMaxDriftMs}ms → ${res.afterMaxDriftMs}ms）`,
                        `Aligned ${res.segmentsCount} tempo sections (max drift ${res.beforeMaxDriftMs}ms → ${res.afterMaxDriftMs}ms)`,
                      ),
                    );
                  } else {
                    setAlignNotice(
                      label(
                        `节拍稳定（最大偏差 ${res.beforeMaxDriftMs}ms），无需分段变速`,
                        `Tempo is already steady (max drift ${res.beforeMaxDriftMs}ms); no section overrides needed`,
                      ),
                    );
                  }
                })
                .catch((err) => {
                  setAlignNotice(err instanceof Error ? err.message : String(err));
                })
                .finally(() => setAligningTempo(false));
            }}
          >
            {aligningTempo
              ? label("分析节拍中…", "Analyzing tempo…")
              : label("按音频自动对齐分段速度", "Auto-align section tempo")}
          </Button>
        )}
        <span>{label(`第 ${bar + 1} 小节第一拍`, `Bar ${bar + 1}, beat 1`)}</span>
      </div>
      {alignNotice && <p role="status" className="wb-hint">{alignNotice}</p>}
      <label className="wb-form-check"><input type="checkbox" checked={separateTempo} onChange={(e) => setSeparateTempo(e.target.checked)} />
        {label("单独设置伴奏原始速度", "Set backing source tempo")}</label>
      {separateTempo && <div className="wb-practice-row">
        <label>{label("伴奏原始 BPM", "Source BPM")} <Input type="number" min={20} max={360} step="0.1"
          value={sourceBpm} onChange={(e) => setSourceBpm(e.target.value)} /></label>
        <label>{label("本小节源 BPM", "Source BPM for this bar")} <Input type="number" min={20} max={360} step="0.1"
          placeholder={sourceBpm} value={barBpm} onChange={(e) => setBarBpm(e.target.value)} /></label>
      </div>}
      <svg viewBox={`0 0 ${width} 116`} className="wb-offset-waveform" role="slider" tabIndex={0}
        aria-label={label("拖动波形调整偏移", "Drag waveform to adjust offset")}
        aria-valuenow={value} aria-valuetext={`${value} ms`}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          e.stopPropagation();
          setValue((current) => current + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1));
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !audio) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX, value };
        }}
        onPointerMove={(e) => {
          if (drag.current?.id !== e.pointerId) return;
          setValue(offsetAfterDrag(drag.current.value, e.clientX - drag.current.x, e.currentTarget.clientWidth, span));
        }}
        onLostPointerCapture={() => { drag.current = null; }}>
        <path d="M0 58H600" stroke="currentColor" opacity=".2" />
        {peaks && <path stroke="currentColor" d={peaks.map((peak, i) => `M${i * 2 + 1} ${58 - peak * 50}v${peak * 100}`).join("")} />}
        {markers.map(({ key, x, active }) => <line key={key} x1={x} x2={x} y1={0} y2={116}
          stroke={active ? "#1677cb" : "currentColor"} opacity={active ? 1 : 0.24}
          strokeWidth={active ? 2 : 1} />)}
      </svg>
      {!audio && <p role="status">{audio === null ? label("伴奏波形加载失败。", "Could not load backing waveform.") : label("正在读取伴奏…", "Loading backing audio…")}</p>}
      <span>{label("负值跳过伴奏开头，正值推迟伴奏。方向键微调 1 ms。", "Negative skips ahead; positive delays the backing track. Arrow keys adjust by 1 ms.")}</span>
    </div>
  </ModalDialog>;
}
