import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { meterAt } from "../../../drummer-shared/domain/meter";
import { studioApi, type SongPayload, type StemWaveformsResponse } from "../../api/client";
import {
  backingTimeline,
  backingTrackTime,
  fromDrumOffsetMs,
  toDrumOffsetMs,
  type SourceTempo,
} from "../../audio/sourceTimeline";
import {
  decodePeakEnvelope,
  DRUM_STEM_TRACKS,
  envelopePeaks,
  offsetAfterDrag,
  waveformPeaks,
  type DrumStemId,
} from "../../audio/waveform";
import { tPair, type Lang } from "../../i18n";
import { Button, Input, ModalDialog } from "../../ui";

const LANE_HEIGHT = 36;
const MIX_LANE_HEIGHT = 76;
const MIX_COLOR = "#64748b";
const WAVE_WIDTH = 640;

export function BackingOffsetModal({
  lang,
  song,
  bar,
  starts,
  cells,
  loadAudio,
  loadStemWaveforms,
  onSeparateStems,
  onAutoAlignTempo,
  onApply,
  onClose,
}: {
  lang: Lang;
  song: SongPayload;
  bar: number;
  starts: number[];
  cells: number[];
  loadAudio: () => Promise<AudioBuffer | null>;
  loadStemWaveforms?: () => Promise<StemWaveformsResponse | null>;
  onSeparateStems?: () => Promise<void>;
  onAutoAlignTempo?: () => Promise<{
    segmentsCount: number;
    beforeMaxDriftMs: number;
    afterMaxDriftMs: number;
  }>;
  onApply: (offset: number, sourceTempo?: SourceTempo) => void;
  onClose: () => void;
}) {
  // Internal value keeps DMO v1 stored polarity (`bgmConfig.offsetMs`); UI displays negated drum offset.
  const [value, setValue] = useState(song.offsetMs);
  const [separateTempo, setSeparateTempo] = useState(Boolean(song.sourceTempo));
  const [sourceBpm, setSourceBpm] = useState(String(song.sourceTempo?.bpm ?? song.bpm));
  const [barBpm, setBarBpm] = useState(String(song.sourceTempo
    ? song.sourceTempo.barBpmOverrides?.[bar] ?? ""
    : song.barBpm[bar + 1] ?? ""));
  const [audio, setAudio] = useState<AudioBuffer | null>();
  const [stemData, setStemData] = useState<StemWaveformsResponse | null>(null);
  const [hiddenStems, setHiddenStems] = useState<Set<string>>(() => new Set());
  const [showMixWithStems, setShowMixWithStems] = useState(false);
  const [separating, setSeparating] = useState(false);
  const [separateMsg, setSeparateMsg] = useState("");
  const [aligningTempo, setAligningTempo] = useState(false);
  const [alignNotice, setAlignNotice] = useState("");
  const drag = useRef<{ id: number; x: number; value: number } | null>(null);
  const drumOffset = toDrumOffsetMs(value);
  const label = (zh: string, en: string) => tPair(lang, zh, en);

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
  const startTime = anchorTime - span / 3;
  const sourceWindowStart = backingTrackTime(startTime, value);

  const fetchStems = useCallback(() => {
    const loader = loadStemWaveforms ?? (() => studioApi.stemWaveforms(song.name));
    return loader().catch(() => null);
  }, [loadStemWaveforms, song.name]);

  useEffect(() => {
    let active = true;
    void loadAudio().then((buffer) => { if (active) setAudio(buffer); });
    void fetchStems().then((res) => { if (active && res) setStemData(res); });
    return () => { active = false; };
  }, [loadAudio, fetchStems]);

  const decodedEnvelopes = useMemo(() => {
    const map = new Map<string, Uint8Array>();
    if (!stemData?.stems) return map;
    for (const [id, b64] of Object.entries(stemData.stems)) {
      if (!b64) continue;
      try {
        map.set(id, decodePeakEnvelope(b64));
      } catch {
        // skip corrupt envelope
      }
    }
    return map;
  }, [stemData]);

  const availableDrumTracks = useMemo(
    () => DRUM_STEM_TRACKS.filter((track) => decodedEnvelopes.has(track.id)),
    [decodedEnvelopes],
  );
  const hasPerDrumStems = availableDrumTracks.length > 0;
  const binsPerSec = stemData?.binsPerSecond ?? 200;

  const lanes = useMemo(() => {
    const cols = WAVE_WIDTH / 2;
    const out: Array<{
      id: string;
      name: string;
      color: string;
      height: number;
      peaks: number[];
    }> = [];
    if (hasPerDrumStems) {
      for (const track of availableDrumTracks) {
        if (hiddenStems.has(track.id)) continue;
        const bins = decodedEnvelopes.get(track.id)!;
        out.push({
          id: track.id,
          name: label(track.zh, track.en),
          color: track.color,
          height: LANE_HEIGHT,
          peaks: envelopePeaks(bins, binsPerSec, sourceWindowStart, span, cols),
        });
      }
      if (showMixWithStems && audio) {
        out.push({
          id: "mix",
          name: label("原伴奏", "Mix"),
          color: MIX_COLOR,
          height: LANE_HEIGHT,
          peaks: waveformPeaks(audio, sourceWindowStart, span, cols),
        });
      }
    } else if (decodedEnvelopes.has("drums")) {
      out.push({
        id: "drums",
        name: label("鼓轨", "Drums"),
        color: "#06b6d4",
        height: MIX_LANE_HEIGHT,
        peaks: envelopePeaks(decodedEnvelopes.get("drums")!, binsPerSec, sourceWindowStart, span, cols),
      });
    } else if (audio) {
      out.push({
        id: "mix",
        name: label("原伴奏", "Mix"),
        color: MIX_COLOR,
        height: MIX_LANE_HEIGHT,
        peaks: waveformPeaks(audio, sourceWindowStart, span, cols),
      });
    }
    return out;
  }, [
    availableDrumTracks,
    audio,
    binsPerSec,
    decodedEnvelopes,
    hasPerDrumStems,
    hiddenStems,
    lang,
    showMixWithStems,
    sourceWindowStart,
    span,
  ]);

  const totalHeight = useMemo(
    () => Math.max(MIX_LANE_HEIGHT, lanes.reduce((sum, lane) => sum + lane.height, 0)),
    [lanes],
  );

  const markers = useMemo(() => cells.flatMap((_, index) => {
    if (timeline.timeAt(starts[index + 1]) < startTime || timeline.timeAt(starts[index]) > startTime + span) return [];
    const [beats] = meterAt(song, index);
    const duration = (starts[index + 1] - starts[index]) / beats;
    return Array.from({ length: beats }, (_, beat) => ({
      x: (timeline.timeAt(starts[index] + beat * duration) - startTime) * WAVE_WIDTH / span,
      active: index === bar && beat === 0,
      key: `${index}:${beat}`,
    })).filter(({ x }) => x >= 0 && x <= WAVE_WIDTH);
  }), [timeline, starts, song, cells, startTime, span, bar]);

  const toggleStem = (id: DrumStemId) => {
    setHiddenStems((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSeparateStems = async () => {
    if (separating) return;
    setSeparating(true);
    setSeparateMsg(label("正在分离分鼓件…", "Separating drum stems…"));
    try {
      if (onSeparateStems) {
        await onSeparateStems();
        const refreshed = await fetchStems();
        if (refreshed) setStemData(refreshed);
        setSeparateMsg("");
        return;
      }
      await studioApi.separateStems(song.name);
      for (let i = 0; i < 180; i++) {
        await new Promise((r) => window.setTimeout(r, 1500));
        const res = await fetch(`/api/status?name=${encodeURIComponent(song.name)}`);
        if (!res.ok) continue;
        const job = await res.json().catch(() => ({}));
        if (job.error) {
          setSeparateMsg(String(job.error));
          return;
        }
        if (job.stage) {
          setSeparateMsg(`${job.stage}${typeof job.pct === "number" ? ` ${job.pct}%` : ""}`);
        }
        if ((job.pct ?? 0) >= 100) break;
      }
      const refreshed = await fetchStems();
      if (refreshed) setStemData(refreshed);
      setSeparateMsg("");
    } catch (err) {
      setSeparateMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSeparating(false);
    }
  };

  const canDrag = Boolean(audio || decodedEnvelopes.size > 0);
  let yCursor = 0;

  return (
    <ModalDialog
      open
      className="wb-offset-modal"
      title={label("鼓件偏移对齐", "Align drum offset")}
      closeLabel={label("关闭", "Close")}
      onOpenChange={(open) => { if (!open) onClose(); }}
      footer={
        <Button variant="primary" disabled={!isValid} onClick={() => { onApply(value, tempo); onClose(); }}>
          {label("应用", "Apply")}
        </Button>
      }
    >
      <div className="wb-practice-form">
        <div className="wb-practice-row">
          <label>
            {label("鼓件偏移 (ms)", "Drum offset (ms)")}{" "}
            <Input
              type="number"
              step={1}
              value={drumOffset}
              onChange={(e) => setValue(fromDrumOffsetMs(Math.round(Number(e.target.value)) || 0))}
            />
          </label>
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
          {!hasPerDrumStems && song.hasAudio && (
            <Button
              size="sm"
              className="wb-offset-separate-btn"
              disabled={separating}
              onClick={() => void handleSeparateStems()}
            >
              {separating ? label("分离中…", "Separating…") : label("分离分鼓件波形", "Separate drum stems")}
            </Button>
          )}
        </div>
        {alignNotice && <p role="status" className="wb-hint">{alignNotice}</p>}
        {separateMsg && <span className="wb-offset-status" role="status">{separateMsg}</span>}

        <label className="wb-form-check">
          <input type="checkbox" checked={separateTempo} onChange={(e) => setSeparateTempo(e.target.checked)} />
          {label("单独设置伴奏原始速度", "Set backing source tempo")}
        </label>
        {separateTempo && (
          <div className="wb-practice-row">
            <label>
              {label("伴奏原始 BPM", "Source BPM")}{" "}
              <Input type="number" min={20} max={360} step="0.1" value={sourceBpm} onChange={(e) => setSourceBpm(e.target.value)} />
            </label>
            <label>
              {label("本小节源 BPM", "Source BPM for this bar")}{" "}
              <Input type="number" min={20} max={360} step="0.1" placeholder={sourceBpm} value={barBpm} onChange={(e) => setBarBpm(e.target.value)} />
            </label>
          </div>
        )}

        {hasPerDrumStems && (
          <div className="wb-offset-legend" role="group" aria-label={label("分鼓件波形图层", "Drum stem waveform layers")}>
            {availableDrumTracks.map((track) => {
              const active = !hiddenStems.has(track.id);
              return (
                <button
                  key={track.id}
                  type="button"
                  aria-pressed={active}
                  className={`wb-offset-chip ${active ? "is-active" : ""}`.trim()}
                  onClick={() => toggleStem(track.id)}
                >
                  <span className="wb-offset-dot" style={{ background: track.color }} aria-hidden="true" />
                  <span>{label(track.zh, track.en)}</span>
                </button>
              );
            })}
            {audio && (
              <button
                type="button"
                aria-pressed={showMixWithStems}
                className={`wb-offset-chip ${showMixWithStems ? "is-active" : ""}`.trim()}
                onClick={() => setShowMixWithStems((v) => !v)}
              >
                <span className="wb-offset-dot" style={{ background: MIX_COLOR }} aria-hidden="true" />
                <span>{label("原伴奏", "Mix")}</span>
              </button>
            )}
          </div>
        )}

        <div className={`wb-offset-stage ${lanes.length > 0 ? "has-labels" : ""}`.trim()}>
          {lanes.length > 0 && (
            <div className="wb-offset-labels" aria-hidden="true">
              {lanes.map((lane) => (
                <div key={lane.id} className="wb-offset-label" style={{ height: lane.height }}>
                  <span className="wb-offset-dot" style={{ background: lane.color }} />
                  <span>{lane.name}</span>
                </div>
              ))}
            </div>
          )}
          <svg
            viewBox={`0 0 ${WAVE_WIDTH} ${totalHeight}`}
            preserveAspectRatio="none"
            style={{ height: totalHeight }}
            className="wb-offset-waveform"
            role="slider"
            tabIndex={0}
            aria-label={label("拖动波形调整偏移", "Drag waveform to adjust offset")}
            aria-valuenow={drumOffset}
            aria-valuetext={`${drumOffset} ms`}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              e.stopPropagation();
              const delta = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1);
              setValue((current) => fromDrumOffsetMs(toDrumOffsetMs(current) + delta));
            }}
            onPointerDown={(e) => {
              if (e.button !== 0 || !canDrag) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { id: e.pointerId, x: e.clientX, value };
            }}
            onPointerMove={(e) => {
              if (drag.current?.id !== e.pointerId) return;
              setValue(offsetAfterDrag(drag.current.value, e.clientX - drag.current.x, e.currentTarget.clientWidth, span));
            }}
            onLostPointerCapture={() => { drag.current = null; }}
          >
            {lanes.map((lane) => {
              const top = yCursor;
              const mid = top + lane.height / 2;
              const amp = lane.height / 2 - 4;
              yCursor += lane.height;
              const d = lane.peaks
                .map((peak, i) => {
                  const h = peak * amp;
                  return h > 0.2 ? `M${i * 2 + 1} ${mid - h}v${h * 2}` : "";
                })
                .join("");
              return (
                <g key={lane.id}>
                  <path d={`M0 ${mid}H${WAVE_WIDTH}`} stroke="currentColor" opacity="0.16" />
                  {top > 0 && <path d={`M0 ${top}H${WAVE_WIDTH}`} stroke="currentColor" opacity="0.12" />}
                  {d && (
                    <path
                      className="wb-offset-lane-path"
                      data-stem={lane.id}
                      stroke={lane.color}
                      strokeWidth={1.3}
                      opacity={0.92}
                      d={d}
                    />
                  )}
                </g>
              );
            })}
            {lanes.length === 0 && <path d={`M0 ${totalHeight / 2}H${WAVE_WIDTH}`} stroke="currentColor" opacity=".2" />}
            {markers.map(({ key, x, active }) => (
              <line
                key={key}
                x1={x}
                x2={x}
                y1={0}
                y2={totalHeight}
                stroke={active ? "#1677cb" : "currentColor"}
                opacity={active ? 1 : 0.24}
                strokeWidth={active ? 2 : 1}
              />
            ))}
          </svg>
        </div>

        {!audio && !hasPerDrumStems && (
          <p role="status">
            {audio === null ? label("伴奏波形加载失败。", "Could not load backing waveform.") : label("正在读取伴奏…", "Loading backing audio…")}
          </p>
        )}
        <span>
          {label(
            "正值让鼓谱相对伴奏延后开始，负值让鼓谱提前。方向键微调 1 ms。",
            "Positive delays the drums relative to the backing track; negative starts them earlier. Arrow keys adjust by 1 ms.",
          )}
        </span>
      </div>
    </ModalDialog>
  );
}
