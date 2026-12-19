import React, { useEffect, useRef } from "react";
import {
  AlignHorizontalSpaceAround,
  AudioLines,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  FileAudio,
  FileText,
  FileUp,
  Gauge,
  Image as ImageIcon,
  Layers,
  Minus,
  Music2,
  Navigation,
  Pause,
  Play,
  Plus,
  Printer,
  Redo2,
  Repeat2,
  Save,
  Share2,
  Square,
  Undo2,
} from "lucide-react";
import type { GrooveFeel } from "../api/client";
import type { TimeSignature } from "../../drummer-shared/types/pattern";
import { tPair, tr, type Lang } from "../i18n";
import { Badge, Button, Separator, Slider } from "../ui";
import { SplitExportButton } from "./SplitExportButton";
import { WheelSelect } from "./WheelSelect";
import { MeterPopover, meterLabel } from "./MeterPopover";

export type BarsPerRowMode = "auto" | "1" | "2" | "3" | "4";

const VOLUME_PRESETS = [0.3, 0.5, 0.8, 1];

function VolumePreset({ lang, label, value, onChange, disabled }: {
  lang: Lang;
  label: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const percent = `${Math.round(value * 100)}%`;
  return (
    <button
      type="button"
      className="ui-mono wb-vol-pct"
      disabled={disabled}
      aria-label={`${label} ${percent}`}
      title={tPair(lang, "点击切换 0%、30%、50%、80%、100%", "Click to cycle 0%, 30%, 50%, 80%, 100%")}
      onClick={() => onChange(VOLUME_PRESETS.find((preset) => preset > value) ?? 0)}
    >
      {percent}
    </button>
  );
}

function ChannelVolume({ lang, channel, value, onChange, disabled = false }: {
  lang: Lang;
  channel: "drum" | "bgm";
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const isDrum = channel === "drum";
  const lastAudible = useRef(value || (isDrum ? 0.85 : 0.7));
  const muteLabel = isDrum ? tPair(lang, "静音鼓声", "Mute drums") : tPair(lang, "静音伴奏", "Mute BGM");
  const restoreLabel = isDrum
    ? tPair(lang, "恢复鼓音量", "Restore drum volume")
    : tPair(lang, "恢复伴奏音量", "Restore BGM volume");
  const volumeLabel = isDrum ? tPair(lang, "鼓音量", "Drum volume") : tPair(lang, "伴奏音量", "BGM volume");
  const changeVolume = (next: number) => {
    if (next || value) lastAudible.current = next || value;
    onChange(next);
  };

  return (
    <div className="wb-field">
      <button type="button" className="wb-volume-mute" disabled={disabled}
        aria-label={muteLabel} aria-pressed={value === 0}
        title={value === 0 ? restoreLabel : muteLabel}
        onClick={() => changeVolume(value === 0 ? lastAudible.current : 0)}>
        {isDrum ? tPair(lang, "鼓", "Drum") : "BGM"}
      </button>
      <Slider ariaLabel={volumeLabel} min={0} max={1.2} step={0.05} disabled={disabled}
        value={value} onValueChange={changeVolume} />
      <VolumePreset lang={lang} label={isDrum ? volumeLabel : tPair(lang, "伴奏音量", "Backing track volume")}
        value={value} onChange={changeVolume} disabled={disabled} />
    </div>
  );
}

export interface EditorToolbarProps {
  lang: Lang;
  hasSong: boolean;
  bpm: number;
  offsetMs: number;
  grooveFeel?: GrooveFeel;
  barsPerRow?: BarsPerRowMode;
  hasAudio: boolean;
  hasFullScore: boolean;
  hasSource?: boolean;
  playing: boolean;
  playingBeat?: number | null;
  beatsPerBar?: number;
  /** The score's default meter `[beats, note value]`; drives the Beat Dots picker. */
  meter?: TimeSignature;
  onMeterChange?: (meter: TimeSignature) => void;
  playRate: number;
  drumVol: number;
  bgmVol: number;
  canUndo: boolean;
  canRedo: boolean;
  showNotation: boolean;
  naturalSpacing?: boolean;
  showSource: boolean;
  followPlayback?: boolean;
  selectionLabel?: string;
  onBpmChange: (bpm: number) => void;
  onApplyBpmAll: () => void;
  onDetectTempo: () => void;
  onOffsetChange: (ms: number) => void;
  onOpenOffset?: () => void;
  onGrooveFeelChange?: (feel: GrooveFeel) => void;
  onBarsPerRowChange?: (mode: BarsPerRowMode) => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onPlayRateChange: (rate: number) => void;
  onDrumVolChange: (vol: number) => void;
  onBgmVolChange: (vol: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleNotation: () => void;
  onToggleNaturalSpacing?: () => void;
  onToggleSource: () => void;
  onToggleFollowPlayback?: () => void;
  onOpenFullScore: () => void;
  onOpenPerformance: () => void;
  onOpenPractice?: () => void;
  practiceActive?: boolean;
  onOpenScoreInfo?: () => void;
  onAttachAudio: (file: File) => void;
  onReplaceScore: (file: File) => void;
  onSeparateStems: () => void;
  onCycleTuplet?: () => void;
  onCycleDynamics?: () => void;
  /** Export in the given format (the split button's main part uses DMO). */
  onExport: (format: string) => void;
  onBroadcastLan?: () => void;
  onSave: () => void;
  dirty?: boolean;
  saving?: boolean;
}

export const EditorToolbar: React.FC<EditorToolbarProps> = React.memo(function EditorToolbar({
  lang,
  hasSong,
  bpm,
  offsetMs,
  grooveFeel = "straight",
  barsPerRow = "auto",
  hasAudio,
  hasFullScore,
  hasSource = false,
  playing,
  playingBeat = null,
  beatsPerBar = 4,
  meter = [beatsPerBar, 4] as TimeSignature,
  onMeterChange,
  playRate,
  drumVol,
  bgmVol,
  canUndo,
  canRedo,
  showNotation,
  naturalSpacing = false,
  showSource,
  followPlayback = true,
  onBpmChange,
  onApplyBpmAll,
  onDetectTempo,
  onOffsetChange,
  onOpenOffset,
  onGrooveFeelChange,
  onBarsPerRowChange,
  onTogglePlay,
  onStop,
  onPlayRateChange,
  onDrumVolChange,
  onBgmVolChange,
  onUndo,
  onRedo,
  onToggleNotation,
  onToggleNaturalSpacing,
  onToggleSource,
  onToggleFollowPlayback,
  onOpenFullScore,
  onOpenPerformance,
  onOpenPractice,
  practiceActive,
  onAttachAudio,
  onReplaceScore,
  onSeparateStems,
  onExport,
  onBroadcastLan,
  onSave,
  dirty = false,
  saving = false,
}) {
  const canSave = hasSong && dirty && !saving;
  const audioInputRef = useRef<HTMLInputElement>(null);
  const scoreInputRef = useRef<HTMLInputElement>(null);
  const bpmInputRef = useRef<HTMLInputElement>(null);
  const bpmWheelTravel = useRef<{ pixels: number; dir: number; time: number } | null>(null);
  const rateMin = 0.25;
  const rateMax = 2.0;
  const ratePresets = [1, 0.75, 0.5];
  const rateActive = Math.abs(playRate - 1) > 0.0001;
  const displayBpm = rateActive ? Math.round(bpm * playRate) : bpm;
  const rateLabel = rateActive ? `x${Number(playRate.toFixed(2))}` : "BPM";
  const stepPlayRate = (dir: 1 | -1) => {
    const next = Math.max(rateMin, Math.min(rateMax, Math.round((playRate + dir * 0.05) * 100) / 100));
    if (Math.abs(next - playRate) > 1e-6) {
      onPlayRateChange(next);
    }
  };
  const cyclePlayRate = () => {
    const idx = ratePresets.findIndex((r) => Math.abs(r - playRate) < 0.0001);
    const next = idx < 0 ? ratePresets[1] : ratePresets[(idx + 1) % ratePresets.length];
    onPlayRateChange(next);
  };

  useEffect(() => {
    const input = bpmInputRef.current;
    if (!input) return;
    const onWheel = (e: WheelEvent) => {
      if (!hasSong || e.ctrlKey) return;
      const amount = Math.abs(e.deltaY);
      if (amount < 1 || Math.abs(e.deltaX) > amount) return;
      e.preventDefault();
      e.stopPropagation();
      const dir: 1 | -1 = e.deltaY < 0 ? 1 : -1;
      const prev = bpmWheelTravel.current;
      const sameGesture = prev && prev.dir === dir && e.timeStamp - prev.time < 180;
      let pixels = sameGesture ? prev.pixels : 0;
      const fine = e.deltaMode === 0 && amount < 24;
      pixels = fine ? pixels + amount : 24;
      const stepped = pixels >= 24;
      bpmWheelTravel.current = { pixels: stepped ? pixels - 24 : pixels, dir, time: e.timeStamp };
      if (!stepped) return;
      if (rateActive) {
        const nextRate = Math.max(rateMin, Math.min(rateMax, Math.round((playRate + dir * 0.05) * 100) / 100));
        if (Math.abs(nextRate - playRate) > 1e-6) onPlayRateChange(nextRate);
        return;
      }
      const step = e.shiftKey ? 5 : 1;
      onBpmChange(Math.max(20, Math.min(360, Math.round(bpm) + dir * step)));
    };
    input.addEventListener("wheel", onWheel, { passive: false });
    return () => input.removeEventListener("wheel", onWheel);
  }, [bpm, hasSong, onBpmChange, onPlayRateChange, playRate, rateActive]);

  return (
    <div className="wb-editor-toolbar">
      <div className="wb-toolbar-row wb-toolbar-transport-row">
        {/* Leading controls may wrap; the transport capsule stays pinned to this row's trailing edge. */}
        <div className="wb-toolbar-lead">
        <div className="wb-toolbar-group wb-toolbar-cluster">
          <MeterPopover
            lang={lang}
            meter={meter}
            disabled={!hasSong || !onMeterChange}
            onChange={onMeterChange!}
            ariaLabel={tPair(lang, `拍号 ${meterLabel(meter)}`, `Time signature ${meterLabel(meter)}`)}
            title={tPair(lang, "拍号（点击修改，会按新拍号重新划分小节）", "Time signature (click to change; bars are re-laid out)")}
          >
            {Array.from({ length: Math.max(1, meter[0]) }, (_, bi) => (
              <span
                key={bi}
                className={`wb-beat-dot ${playing && playingBeat === bi ? "active" : ""}`}
              />
            ))}
          </MeterPopover>

          {/* Drummer header tempo cluster: [◀ rate-] [− bpm-] [BPM readout] [+ bpm+] [▶ rate+] */}
          <div
            id="playRate"
            className="wb-tempo-cluster"
            role="group"
            aria-label={tPair(lang, "倍速 / BPM", "Rate / BPM")}
            data-value={playRate}
          >
            <button
              type="button"
              className="wb-tempo-btn"
              data-toolbar-id="rate-decrease"
              disabled={!hasSong || playRate <= rateMin + 0.0001}
              title={tPair(lang, "倍速 -0.05×", "Decrease rate (-0.05x)")}
              aria-label={tPair(lang, "倍速 -", "Decrease rate")}
              onClick={() => stepPlayRate(-1)}
            >
              <ChevronLeft size={13} strokeWidth={2.4} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="wb-tempo-btn"
              data-toolbar-id="bpm-decrease"
              disabled={!hasSong || bpm <= 20}
              title="BPM -1 (-)"
              aria-label="Decrease BPM"
              onClick={() => onBpmChange(Math.max(20, Math.round(bpm) - 1))}
            >
              <Minus size={12} strokeWidth={2.4} aria-hidden="true" />
            </button>
            <div
              className={`wb-bpm-hero${rateActive ? " rate-active" : ""}`}
              data-toolbar-id="bpm-readout"
              title={
                rateActive
                  ? tPair(
                      lang,
                      `原速 ${bpm} BPM · 当前 ${rateLabel}（点击切换倍速 1× / 0.75× / 0.5×）`,
                      `Base ${bpm} BPM · Playing at ${rateLabel} (click to cycle 1x / 0.75x / 0.5x)`,
                    )
                  : tPair(lang, "BPM（支持滚轮微调 Shift ±5；点击下方 BPM 切换倍速）", "BPM (wheel ±1, Shift ±5; click BPM below to cycle speed)")
              }
            >
              <input
                ref={bpmInputRef}
                id="bpmIn"
                type="number"
                min={20}
                max={360}
                step={1}
                readOnly={rateActive}
                disabled={!hasSong}
                value={displayBpm}
                aria-label="BPM"
                onClick={() => {
                  if (rateActive && hasSong) cyclePlayRate();
                }}
                onChange={(e) => {
                  if (rateActive) return;
                  onBpmChange(Math.max(20, Number(e.target.value) || 120));
                }}
              />
              <button
                type="button"
                className="wb-bpm-rate-btn"
                disabled={!hasSong}
                aria-label={tPair(lang, `切换倍速（当前 ${rateLabel}）`, `Cycle playback speed (${rateLabel})`)}
                title={tPair(lang, "点击切换倍速（1× / 0.75× / 0.5×）", "Click to cycle speed (1x / 0.75x / 0.5x)")}
                onClick={cyclePlayRate}
              >
                {rateLabel}
              </button>
            </div>
            <button
              type="button"
              className="wb-tempo-btn"
              data-toolbar-id="bpm-increase"
              disabled={!hasSong || bpm >= 360}
              title="BPM +1 (=)"
              aria-label="Increase BPM"
              onClick={() => onBpmChange(Math.min(360, Math.round(bpm) + 1))}
            >
              <Plus size={12} strokeWidth={2.4} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="wb-tempo-btn"
              data-toolbar-id="rate-increase"
              disabled={!hasSong || playRate >= rateMax - 0.0001}
              title={tPair(lang, "倍速 +0.05×", "Increase rate (+0.05x)")}
              aria-label={tPair(lang, "倍速 +", "Increase rate")}
              onClick={() => stepPlayRate(1)}
            >
              <ChevronRight size={13} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>

          <Button
            id="autoBpm"
            variant="ghost"
            size="sm"
            disabled={!hasSong || !hasAudio}
            title={tPair(lang, "根据伴奏音频自动重新测算 BPM 与偏移", "Auto-detect BPM and offset from backing audio")}
            onClick={onDetectTempo}
          >
            <Gauge size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "detectTempo")}</span>
          </Button>
          <Button
            id="applyBpmAll"
            variant="ghost"
            size="sm"
            disabled={!hasSong}
            title={tPair(lang, "将全局 BPM 应用到全部小节", "Apply global BPM to all bars")}
            onClick={onApplyBpmAll}
          >
            <CheckCheck size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "applyBpmAll")}</span>
          </Button>
        </div>

        <Separator orientation="vertical" />

        <div className="wb-toolbar-group wb-toolbar-cluster">
          <span className="wb-field">
            <span className="wb-field-label">{tr(lang, "grooveFeelLabel")}</span>
            <WheelSelect
              id="grooveFeel"
              ariaLabel={tr(lang, "grooveFeelLabel")}
              disabled={!hasSong}
              value={grooveFeel}
              options={[
                { value: "straight", label: tr(lang, "feelStraight") },
                { value: "shuffle-8", label: tr(lang, "feelShuffle8") },
              ]}
              onChange={(v) => onGrooveFeelChange?.(v as GrooveFeel)}
            />
          </span>
          {hasSong && grooveFeel === "shuffle-8" && (
            <Badge variant="ok" title={tPair(lang, "8 分音符按 2:1 三连音摇摆播放与导出 MIDI", "8th notes play & export to MIDI as 2:1 triplet shuffle")}>
              Shuffle 𝅘𝅥𝅮𝅘𝅥𝅮=𝅘𝅥𝅘𝅥𝅮
            </Badge>
          )}
        </div>

        <div className="wb-toolbar-group wb-toolbar-cluster wb-toolbar-mix">
          <div className="wb-field wb-offset-field" title={tPair(lang, "伴奏偏移 ms（支持滚轮 ±10ms，Shift ±50ms）", "Offset ms (wheel ±10ms, Shift ±50ms)")}>
            {onOpenOffset ? (
              <Button
                id="backingOffsetWaveform"
                size="sm"
                variant="ghost"
                className="wb-offset-trigger"
                disabled={!hasAudio}
                title={tPair(lang, "伴奏波形对齐（负值跳过开头，正值延后开始）", "Align backing waveform (negative skips ahead, positive delays start)")}
                aria-label={tPair(lang, "伴奏波形对齐", "Align backing waveform")}
                onClick={onOpenOffset}
              >
                <AudioLines size={13} aria-hidden="true" />
                <span className="wb-field-label">{tr(lang, "offsetMs")}</span>
              </Button>
            ) : (
              <span className="wb-field-label" title={tPair(lang, "负值跳过伴奏开头，正值让伴奏延后开始", "Negative skips ahead in the backing track; positive delays its start.")}>{tr(lang, "offsetMs")}</span>
            )}
            <input
              id="offIn"
              type="number"
              step={10}
              aria-label={tr(lang, "offsetMs")}
              disabled={!hasSong}
              value={offsetMs}
              onChange={(e) => onOffsetChange(Number(e.target.value) || 0)}
              onWheel={(e) => {
                if (!hasSong) return;
                e.preventDefault();
                if (Math.abs(e.deltaY) < 1) return;
                const step = e.shiftKey ? 50 : 10;
                const dir = e.deltaY < 0 ? 1 : -1;
                onOffsetChange(Math.round(offsetMs + dir * step));
              }}
            />
          </div>

          <ChannelVolume lang={lang} channel="drum" value={drumVol} onChange={onDrumVolChange} />
          <ChannelVolume lang={lang} channel="bgm" value={bgmVol} onChange={onBgmVolChange} disabled={!hasAudio} />
        </div>

        {onToggleFollowPlayback && (
          <>
            <Separator orientation="vertical" />
            <div className="wb-toolbar-follow">
              <Button
                id="followPlayBtn"
                size="sm"
                variant="toggle"
                active={followPlayback}
                aria-pressed={followPlayback}
                disabled={!hasSong}
                title={tPair(lang, "播放时自动滚动到当前小节", "Auto-scroll to active bar during playback")}
                onClick={onToggleFollowPlayback}
              >
                <Navigation size={12} aria-hidden="true" />
                <span className="wb-btn-label">{tr(lang, "followPlayback")}</span>
              </Button>
            </div>
          </>
        )}
        </div>

        <div className="wb-transport-capsule" data-toolbar-id="transport">
          <Button
            id="play"
            variant="primary"
            className="wb-transport-play"
            data-playing={playing ? "true" : undefined}
            aria-pressed={playing}
            disabled={!hasSong}
            title={`${playing ? tr(lang, "pause") : tr(lang, "play")} (Space)`}
            aria-label={playing ? tr(lang, "pause") : tr(lang, "play")}
            onClick={onTogglePlay}
          >
            {playing ? (
              <Pause size={14} fill="currentColor" aria-hidden="true" />
            ) : (
              <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} aria-hidden="true" />
            )}
          </Button>
          <Button
            id="stop"
            className="wb-transport-stop"
            disabled={!hasSong}
            title={tr(lang, "stop")}
            aria-label={tr(lang, "stop")}
            onClick={onStop}
          >
            <Square size={12} fill="currentColor" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="wb-toolbar-row wb-action-ribbon">
        <div className="wb-segmented-bar">
          <Button
            id="barNotationBtn"
            size="sm"
            variant="toggle"
            active={showNotation && !naturalSpacing && !showSource}
            aria-pressed={showNotation && !naturalSpacing && !showSource}
            disabled={!hasSong}
            title={tPair(lang, "按 16 分网格对齐显示五线谱", "Show VexFlow notation aligned to the 16th-note grid")}
            onClick={onToggleNotation}
          >
            <Music2 size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "notationToggle")}</span>
          </Button>
          <Button
            id="naturalSpacingBtn"
            size="sm"
            variant="toggle"
            active={showNotation && naturalSpacing && !showSource}
            aria-pressed={showNotation && naturalSpacing && !showSource}
            disabled={!hasSong}
            title={tPair(
              lang,
              "按音符时值自然排版五线谱（与网格对齐模式/原图互斥）",
              "Space notes & bars optically by musical density (mutually exclusive with grid-aligned notation & source)",
            )}
            onClick={onToggleNaturalSpacing}
          >
            <AlignHorizontalSpaceAround size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "naturalSpacingToggle")}</span>
          </Button>
          <Button
            id="barVideoBtn"
            size="sm"
            variant="toggle"
            active={showSource && hasSource}
            aria-pressed={showSource && hasSource}
            disabled={!hasSong || !hasSource}
            title={
              hasSong && !hasSource
                ? tPair(lang, "当前曲目没有原图或原视频", "No original image or video for this score")
                : tr(lang, "sourceToggle")
            }
            onClick={onToggleSource}
          >
            <ImageIcon size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "sourceToggle")}</span>
          </Button>
        </div>

        <Separator orientation="vertical" />

        <div className="wb-toolbar-group">
          <Button
            id="fullScoreBtn"
            variant="ghost"
            size="sm"
            disabled={!hasSong || !hasFullScore}
            title={tr(lang, "fullScore")}
            onClick={onOpenFullScore}
          >
            <FileText size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "fullScore")}</span>
          </Button>
          <Button
            id="performanceBtn"
            variant="ghost"
            size="sm"
            disabled={!hasSong}
            title={tr(lang, "performancePrint")}
            onClick={onOpenPerformance}
          >
            <Printer size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "performancePrint")}</span>
          </Button>
          {onOpenPractice && <Button id="practiceBtn" size="sm" variant="toggle" disabled={!hasSong}
            active={practiceActive} title={tPair(lang, "练习", "Practice")} onClick={onOpenPractice}>
            <Repeat2 size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tPair(lang, "练习", "Practice")}</span>
          </Button>}
        </div>

        <Separator orientation="vertical" />

        <div className="wb-toolbar-group">
          <input
            ref={audioInputRef}
            type="file"
            accept=".mp3,.wav,.m4a,.aac,.flac,.ogg,.opus"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) onAttachAudio(f);
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={!hasSong}
            title={tr(lang, "attachAudio")}
            onClick={() => audioInputRef.current?.click()}
          >
            <FileAudio size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "attachAudio")}</span>
          </Button>

          <input
            ref={scoreInputRef}
            type="file"
            accept=".musicxml,.xml,.mxl,.gp3,.gp4,.gp5,.gpx,.gp,.gp6,.mid,.midi,.zip,.dmo,.json,.gtp,.gp7,.gp8"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) onReplaceScore(f);
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={!hasSong}
            title={tr(lang, "replaceScore")}
            onClick={() => scoreInputRef.current?.click()}
          >
            <FileUp size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "replaceScore")}</span>
          </Button>

          {hasAudio && (
            <Button
              variant="ghost"
              size="sm"
              disabled={!hasSong}
              title={tr(lang, "separateStems")}
              onClick={onSeparateStems}
            >
              <Layers size={12} aria-hidden="true" />
              <span className="wb-btn-label">{tr(lang, "separateStems")}</span>
            </Button>
          )}
        </div>

        {/* Trailing cluster: Undo/Redo immediately before Save & filled Export split button. */}
        <div className="wb-toolbar-group wb-ribbon-tail">
          <div className="wb-toolbar-group">
            <Button id="undoEdit" variant="ghost" size="sm" disabled={!canUndo} title={`${tr(lang, "undo")} (Ctrl+Z)`} onClick={onUndo}>
              <Undo2 size={12} aria-hidden="true" />
              <span className="wb-btn-label">{tr(lang, "undo")}</span>
            </Button>
            <Button id="redoEdit" variant="ghost" size="sm" disabled={!canRedo} title={`${tr(lang, "redo")} (Ctrl+Y)`} onClick={onRedo}>
              <Redo2 size={12} aria-hidden="true" />
              <span className="wb-btn-label">{tr(lang, "redo")}</span>
            </Button>
          </div>

          <Separator orientation="vertical" />

          <div className="wb-toolbar-group wb-ribbon-export">
            <Button
              id="save"
              size="sm"
              variant={canSave ? "save" : "default"}
              disabled={!canSave}
              title="Ctrl+S"
              onClick={onSave}
            >
              <Save size={12} aria-hidden="true" />
              <span className="wb-btn-label-keep">{tr(lang, "saveExport")}</span>
            </Button>
            {onBroadcastLan && <Button id="broadcastLanBtn" size="sm" disabled={!hasSong || saving}
              aria-label={tPair(lang, "分享到局域网", "Share on LAN")}
              title={tPair(lang, "分享到局域网", "Share on LAN")}
              onClick={onBroadcastLan}>
              <Share2 size={13} aria-hidden="true" />
            </Button>}
            <SplitExportButton lang={lang} disabled={!hasSong} onExport={onExport} />
          </div>
        </div>
      </div>
    </div>
  );
});
