import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlignHorizontalSpaceAround,
  AudioLines,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Drum,
  FileAudio,
  FileText,
  FileUp,
  Gauge,
  Image as ImageIcon,
  Layers,
  Loader2,
  Metronome,
  Minus,
  MonitorPlay,
  Music2,
  Navigation,
  Pause,
  Play,
  Plus,
  Redo2,
  Repeat2,
  Save,
  Share2,
  Square,
  Timer,
  Undo2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { GrooveFeel } from "../api/client";
import { fromDrumOffsetMs, toDrumOffsetMs } from "../audio/sourceTimeline";
import type { TimeSignature } from "../../drummer-shared/types/pattern";
import { tPair, tr, type Lang } from "../i18n";
import { Button, Separator } from "../ui";
import { ChannelVolume } from "./ChannelVolume";
import { BarlineShiftPopover } from "./BarlineShiftPopover";
import { KitStemMultiSelect } from "./KitStemMultiSelect";
import { SplitExportButton } from "./SplitExportButton";
import { WheelSelect } from "./WheelSelect";
import { MeterPopover, meterLabel } from "./MeterPopover";

export type BarsPerRowMode = "auto" | "1" | "2" | "3" | "4";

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
  bgmStem?: "" | "no_drums" | "drums";
  hasNoDrumsStem?: boolean;
  removeDrumsFromBgm?: boolean;
  separatingNoDrums?: boolean;
  onCycleBgmStem?: () => void;
  onToggleRemoveBgmDrums?: () => void;
  countInActive?: boolean;
  metronomeActive?: boolean;
  onToggleCountIn?: () => void;
  onToggleMetronome?: () => void;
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
  onShiftBarlines?: (barlineDeltaCells: number) => void;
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
  onAttachAudio: (file: File) => void;
  onReplaceScore: (file: File) => void;
  onSeparateStems: () => void;
  availableKitStems?: string[];
  selectedKitStems?: string[];
  onSelectedKitStemsChange?: (next: string[]) => void;
  onCycleTuplet?: () => void;
  onCycleDynamics?: () => void;
  /** Export in the given format (the split button's main part uses DMO). */
  onExport: (format: string, opts?: { expandShuffle?: boolean }) => void;
  onBroadcastLan?: () => void;
  onSave: () => void;
  detectingTempo?: boolean;
  separatingStems?: boolean;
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
  bgmStem,
  hasNoDrumsStem = false,
  removeDrumsFromBgm = false,
  separatingNoDrums = false,
  onCycleBgmStem,
  onToggleRemoveBgmDrums,
  countInActive = false,
  metronomeActive = false,
  onToggleCountIn,
  onToggleMetronome,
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
  onShiftBarlines,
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
  availableKitStems = [],
  selectedKitStems = [],
  onSelectedKitStemsChange,
  onExport,
  onBroadcastLan,
  onSave,
  detectingTempo = false,
  separatingStems = false,
  dirty = false,
  saving = false,
}) {
  const canSave = hasSong && dirty && !saving;
  const audioInputRef = useRef<HTMLInputElement>(null);
  const scoreInputRef = useRef<HTMLInputElement>(null);
  const bpmInputRef = useRef<HTMLInputElement>(null);
  const offInputRef = useRef<HTMLInputElement>(null);
  const bpmWheelTravel = useRef<{ pixels: number; dir: number; time: number } | null>(null);
  const [bpmDraft, setBpmDraft] = useState<string>(String(bpm));
  const [editingBpm, setEditingBpm] = useState(false);
  const skipBpmBlurCommitRef = useRef(false);
  const [offDraft, setOffDraft] = useState<string>(String(toDrumOffsetMs(offsetMs)));
  const [editingOff, setEditingOff] = useState(false);
  const skipOffBlurCommitRef = useRef(false);

  useEffect(() => {
    if (!editingOff) setOffDraft(String(toDrumOffsetMs(offsetMs)));
  }, [editingOff, offsetMs]);

  const commitOffDraft = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "-") {
      setOffDraft(String(toDrumOffsetMs(offsetMs)));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setOffDraft(String(toDrumOffsetMs(offsetMs)));
      return;
    }
    const rounded = Math.round(parsed);
    setOffDraft(String(rounded));
    if (rounded !== toDrumOffsetMs(offsetMs)) {
      onOffsetChange(fromDrumOffsetMs(rounded));
    }
  };

  useEffect(() => {
    const input = offInputRef.current;
    if (!input) return;
    const onWheel = (e: WheelEvent) => {
      if (!hasSong || e.ctrlKey) return;
      if (Math.abs(e.deltaY) < 1) return;
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 50 : 10;
      const dir = e.deltaY < 0 ? 1 : -1;
      const nextDrumOffset = Math.round(toDrumOffsetMs(offsetMs) + dir * step);
      setOffDraft(String(nextDrumOffset));
      onOffsetChange(fromDrumOffsetMs(nextDrumOffset));
    };
    input.addEventListener("wheel", onWheel, { passive: false });
    return () => input.removeEventListener("wheel", onWheel);
  }, [hasSong, offsetMs, onOffsetChange]);

  useEffect(() => {
    if (!editingBpm) {
      setBpmDraft(String(bpm));
    }
  }, [bpm, editingBpm]);

  const commitBpmDraft = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setBpmDraft(String(bpm));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setBpmDraft(String(bpm));
      return;
    }
    const clamped = Math.max(20, Math.min(360, parsed));
    setBpmDraft(String(clamped));
    if (clamped !== bpm) {
      onBpmChange(clamped);
    }
  };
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
      const next = Math.max(20, Math.min(360, Math.round(bpm) + dir * step));
      setBpmDraft(String(next));
      onBpmChange(next);
    };
    input.addEventListener("wheel", onWheel, { passive: false });
    return () => input.removeEventListener("wheel", onWheel);
  }, [bpm, hasSong, onBpmChange, onPlayRateChange, playRate, rateActive]);

  const toolbarRef = useRef<HTMLDivElement>(null);
  const row1Ref = useRef<HTMLDivElement>(null);
  const row1LeadRef = useRef<HTMLDivElement>(null);
  const row2Ref = useRef<HTMLDivElement>(null);

  // Dynamically measure each toolbar row and pick the minimum collapse level that fits the active language.
  // Row 1 must also check .wb-toolbar-lead directly because its overflow-x: auto absorbs horizontal overflow
  // inside the flex item so row1.scrollWidth never exceeds row1.clientWidth.
  useLayoutEffect(() => {
    const measure = () => {
      const r1 = row1Ref.current;
      const lead1 = row1LeadRef.current;
      if (r1) {
        for (let level = 0; level <= 4; level++) {
          r1.dataset.collapse = String(level);
          const rowFits = r1.scrollWidth <= r1.clientWidth + 1;
          const leadFits = !lead1 || lead1.scrollWidth <= lead1.clientWidth + 1;
          if (rowFits && leadFits) break;
        }
      }
      const r2 = row2Ref.current;
      if (r2) {
        for (let level = 0; level <= 2; level++) {
          r2.dataset.collapse = String(level);
          if (r2.scrollWidth <= r2.clientWidth + 1) break;
        }
      }
    };
    measure();
    const el = toolbarRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [lang, hasSong, hasAudio, grooveFeel, availableKitStems.length, selectedKitStems.length, canUndo, canRedo, bgmStem, separatingNoDrums]);

  return (
    <div ref={toolbarRef} className="wb-editor-toolbar">
      <div ref={row1Ref} className="wb-toolbar-row wb-toolbar-transport-row" data-collapse="0">
        {/* Leading controls may wrap; the transport capsule stays pinned to this row's trailing edge. */}
        <div ref={row1LeadRef} className="wb-toolbar-lead">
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
              title={tPair(lang, "BPM -1 (-)", "BPM -1 (-)")}
              aria-label={tPair(lang, "降低 BPM", "Decrease BPM")}
              onClick={() => {
                const next = Math.max(20, Math.round(bpm) - 1);
                setBpmDraft(String(next));
                onBpmChange(next);
              }}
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
                step={0.5}
                readOnly={rateActive}
                disabled={!hasSong}
                value={rateActive ? displayBpm : bpmDraft}
                aria-label="BPM"
                onClick={() => {
                  if (rateActive && hasSong) cyclePlayRate();
                }}
                onFocus={() => {
                  if (rateActive) return;
                  skipBpmBlurCommitRef.current = false;
                  setEditingBpm(true);
                }}
                onChange={(e) => {
                  if (rateActive) return;
                  setBpmDraft(e.target.value);
                }}
                onBlur={(e) => {
                  if (rateActive) return;
                  setEditingBpm(false);
                  if (skipBpmBlurCommitRef.current) {
                    skipBpmBlurCommitRef.current = false;
                    return;
                  }
                  commitBpmDraft(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (rateActive || e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === "Enter") {
                    skipBpmBlurCommitRef.current = true;
                    setEditingBpm(false);
                    commitBpmDraft(e.currentTarget.value);
                    e.currentTarget.blur();
                  } else if (e.key === "Escape") {
                    skipBpmBlurCommitRef.current = true;
                    setEditingBpm(false);
                    setBpmDraft(String(bpm));
                    e.currentTarget.blur();
                  }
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
              title={tPair(lang, "BPM +1 (+)", "BPM +1 (=)")}
              aria-label={tPair(lang, "提高 BPM", "Increase BPM")}
              onClick={() => {
                const next = Math.min(360, Math.round(bpm) + 1);
                setBpmDraft(String(next));
                onBpmChange(next);
              }}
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
            disabled={!hasSong || !hasAudio || detectingTempo}
            aria-label={tr(lang, "detectTempo")}
            title={tPair(lang, "根据伴奏音频自动重新测算 BPM 与偏移", "Auto-detect BPM and offset from backing audio")}
            onClick={onDetectTempo}
          >
            {detectingTempo ? <Loader2 size={12} className="wb-spin" aria-hidden="true" /> : <Gauge size={12} aria-hidden="true" />}
            <span className="wb-btn-label">{tr(lang, "detectTempo")}</span>
          </Button>
          <Button
            id="applyBpmAll"
            variant="ghost"
            size="sm"
            disabled={!hasSong}
            aria-label={tr(lang, "applyBpmAll")}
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
        </div>

        <div className="wb-toolbar-group wb-toolbar-cluster wb-toolbar-mix">
          <div
            className="wb-field wb-offset-field"
            title={tPair(lang, "鼓件偏移 ms（支持滚轮 ±10ms，Shift ±50ms）", "Drum offset ms (wheel ±10ms, Shift ±50ms)")}
          >
            {onOpenOffset ? (
              <Button
                id="backingOffsetWaveform"
                size="sm"
                variant="ghost"
                className="wb-offset-align-btn"
                disabled={!hasAudio}
                title={tPair(
                  lang,
                  "鼓件偏移对齐（正值让鼓谱相对伴奏延后开始，负值让鼓谱提前）",
                  "Align drum offset (positive delays drums relative to backing; negative starts them earlier)",
                )}
                onClick={onOpenOffset}
              >
                <AudioLines size={13} aria-hidden="true" />
                <span className="wb-field-label">{tr(lang, "offsetMs")}</span>
              </Button>
            ) : (
              <label
                htmlFor="offIn"
                className="wb-field-label"
                title={tPair(lang, "正值让鼓谱相对伴奏延后开始，负值让鼓谱提前", "Positive delays the drums relative to the backing track; negative starts them earlier.")}
              >
                {tr(lang, "offsetMs")}
              </label>
            )}
            <input
              ref={offInputRef}
              id="offIn"
              type="number"
              step={10}
              aria-label={tr(lang, "offsetMs")}
              disabled={!hasSong}
              value={offDraft}
              onFocus={() => {
                skipOffBlurCommitRef.current = false;
                setEditingOff(true);
              }}
              onChange={(e) => setOffDraft(e.target.value)}
              onBlur={(e) => {
                setEditingOff(false);
                if (skipOffBlurCommitRef.current) {
                  skipOffBlurCommitRef.current = false;
                  return;
                }
                commitOffDraft(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter") {
                  skipOffBlurCommitRef.current = true;
                  setEditingOff(false);
                  commitOffDraft(e.currentTarget.value);
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  skipOffBlurCommitRef.current = true;
                  setEditingOff(false);
                  setOffDraft(String(toDrumOffsetMs(offsetMs)));
                  e.currentTarget.blur();
                }
              }}
            />
          </div>

          {onShiftBarlines && (
            <BarlineShiftPopover
              lang={lang}
              meter={meter}
              disabled={!hasSong}
              onShift={onShiftBarlines}
            />
          )}

          <ChannelVolume lang={lang} channel="drum" value={drumVol} onChange={onDrumVolChange} />
          <ChannelVolume lang={lang} channel="bgm" value={bgmVol} onChange={onBgmVolChange} disabled={!hasAudio} />
          {(onCycleBgmStem || onToggleRemoveBgmDrums) && (() => {
            const effectiveStem: "" | "no_drums" | "drums" =
              bgmStem !== undefined
                ? bgmStem
                : hasNoDrumsStem && removeDrumsFromBgm
                  ? "no_drums"
                  : "";
            const isActive = effectiveStem !== "";
            const labelText = separatingNoDrums
              ? tPair(lang, "分离中", "Separating")
              : effectiveStem === "no_drums"
                ? tPair(lang, "无鼓伴奏", "No drums")
                : effectiveStem === "drums"
                  ? tPair(lang, "分离鼓轨", "Drums")
                  : tPair(lang, "原音频", "Original audio");
            const tooltip = !hasAudio
              ? tPair(lang, "请先添加伴奏音频", "Attach backing audio first")
              : separatingNoDrums
                ? tPair(lang, "正在分离原曲鼓轨…", "Separating original drums…")
                : effectiveStem === "no_drums"
                  ? tPair(lang, "当前：无鼓伴奏（点击切换为分离鼓轨）", "Current: Minus-drums BGM (click for drums only)")
                  : effectiveStem === "drums"
                    ? tPair(lang, "当前：分离鼓轨（点击切换回原音频）", "Current: Separated drums only (click for original audio)")
                    : !hasNoDrumsStem
                      ? tPair(lang, "当前：原音频（点击分离并循环切换：原音频 → 无鼓伴奏 → 分离鼓轨）", "Current: Original audio (click to separate & cycle: Original → No drums → Drums)")
                      : tPair(lang, "当前：原音频（点击切换为无鼓伴奏）", "Current: Original audio (click for minus-drums BGM)");
            return (
              <Button
                id="removeBgmDrumsBtn"
                size="sm"
                variant="toggle"
                data-bgm-stem={effectiveStem}
                active={isActive}
                aria-pressed={isActive}
                aria-label={labelText}
                disabled={!hasAudio || separatingNoDrums}
                title={tooltip}
                onClick={onCycleBgmStem ?? onToggleRemoveBgmDrums}
              >
                {separatingNoDrums ? (
                  <Loader2 size={12} className="wb-spin" aria-hidden="true" />
                ) : effectiveStem === "no_drums" ? (
                  <VolumeX size={12} aria-hidden="true" />
                ) : effectiveStem === "drums" ? (
                  <Drum size={12} aria-hidden="true" />
                ) : (
                  <Volume2 size={12} aria-hidden="true" />
                )}
                <span className="wb-btn-label">{labelText}</span>
              </Button>
            );
          })()}

          {onToggleCountIn && (
            <Button
              id="countInToggleBtn"
              size="sm"
              variant="toggle"
              active={countInActive}
              aria-pressed={countInActive}
              disabled={!hasSong}
              title={
                countInActive
                  ? tPair(lang, "已开启预备拍（点击关闭）", "Count-in enabled (click to disable)")
                  : tPair(lang, "开启预备拍（播放前打 1 小节拍点）", "Enable count-in (1 bar before playback)")
              }
              aria-label={tPair(lang, "预备拍", "Count-in")}
              onClick={onToggleCountIn}
            >
              <Timer size={12} aria-hidden="true" />
              <span className="wb-btn-label">{tPair(lang, "预备拍", "Count-in")}</span>
            </Button>
          )}
          {onToggleMetronome && (
            <Button
              id="metronomeToggleBtn"
              size="sm"
              variant="toggle"
              active={metronomeActive}
              aria-pressed={metronomeActive}
              disabled={!hasSong}
              title={
                metronomeActive
                  ? tPair(lang, "已开启节拍器 Click（点击关闭）", "Metronome click enabled (click to disable)")
                  : tPair(lang, "开启节拍器 Click（播放全程打拍点）", "Enable metronome click during playback")
              }
              aria-label={tPair(lang, "节拍器", "Click")}
              onClick={onToggleMetronome}
            >
              <Metronome size={12} aria-hidden="true" />
              <span className="wb-btn-label">{tPair(lang, "节拍器", "Click")}</span>
            </Button>
          )}
        </div>
        </div>

        {onToggleFollowPlayback && (
          <>
            <Separator orientation="vertical" className="wb-toolbar-follow-sep" />
            <div className="wb-toolbar-follow">
              <Button
                id="followPlayBtn"
                size="sm"
                variant="toggle"
                active={followPlayback}
                aria-pressed={followPlayback}
                aria-label={tr(lang, "followPlayback")}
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
              <Play size={14} fill="currentColor" style={{ transform: "translateX(0.5px)" }} aria-hidden="true" />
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

      <div ref={row2Ref} className="wb-toolbar-row wb-action-ribbon" data-collapse="0">
        <div className="wb-segmented-bar">
          <Button
            id="barNotationBtn"
            size="sm"
            variant="toggle"
            active={showNotation && !naturalSpacing && !showSource}
            aria-pressed={showNotation && !naturalSpacing && !showSource}
            aria-label={tr(lang, "notationToggle")}
            disabled={!hasSong}
            title={tPair(lang, "按 16 分网格对齐显示五线谱", "Show VexFlow notation aligned to the 16th-note grid")}
            onClick={onToggleNotation}
          >
            <AlignHorizontalSpaceAround size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "notationToggle")}</span>
          </Button>
          <Button
            id="naturalSpacingBtn"
            size="sm"
            variant="toggle"
            active={showNotation && naturalSpacing && !showSource}
            aria-pressed={showNotation && naturalSpacing && !showSource}
            aria-label={tr(lang, "naturalSpacingToggle")}
            disabled={!hasSong}
            title={tPair(
              lang,
              "按音符时值自然排版五线谱（与网格对齐模式/原图互斥）",
              "Space notes & bars optically by musical density (mutually exclusive with grid-aligned notation & source)",
            )}
            onClick={onToggleNaturalSpacing}
          >
            <Music2 size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "naturalSpacingToggle")}</span>
          </Button>
          <Button
            id="barVideoBtn"
            size="sm"
            variant="toggle"
            active={showSource && hasSource}
            aria-pressed={showSource && hasSource}
            aria-label={tr(lang, "sourceToggle")}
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
            aria-label={tr(lang, "fullScore")}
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
            aria-label={tr(lang, "performancePrint")}
            disabled={!hasSong}
            title={tPair(
              lang,
              "演奏 / 动态鼓谱 / 录视频 / 打印 PDF",
              "Perform / Dynamic score / Record video / Print PDF",
            )}
            onClick={onOpenPerformance}
          >
            <MonitorPlay size={12} aria-hidden="true" />
            <span className="wb-btn-label">{tr(lang, "performancePrint")}</span>
          </Button>
          {onOpenPractice && <Button id="practiceBtn" size="sm" variant="toggle" disabled={!hasSong}
            active={practiceActive} aria-pressed={practiceActive} aria-haspopup="dialog"
            aria-label={tPair(lang, "练习", "Practice")}
            title={tPair(lang, "练习", "Practice")} onClick={onOpenPractice}>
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
            aria-label={tr(lang, "attachAudio")}
            disabled={!hasSong || saving}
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
            aria-label={tr(lang, "replaceScore")}
            disabled={!hasSong || saving}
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
              aria-label={tr(lang, "separateStems")}
              disabled={!hasSong || separatingStems}
              title={tr(lang, "separateStems")}
              onClick={onSeparateStems}
            >
              {separatingStems ? <Loader2 size={12} className="wb-spin" aria-hidden="true" /> : <Layers size={12} aria-hidden="true" />}
              <span className="wb-btn-label">{tr(lang, "separateStems")}</span>
            </Button>
          )}
          {hasAudio && availableKitStems.length > 0 && onSelectedKitStemsChange && (
            <KitStemMultiSelect
              lang={lang}
              availableStems={availableKitStems}
              selectedStems={selectedKitStems}
              disabled={!hasSong}
              onChange={onSelectedKitStemsChange}
            />
          )}
        </div>

        {/* Trailing cluster: Undo/Redo immediately before Save & filled Export split button. */}
        <div className="wb-toolbar-group wb-ribbon-tail">
          <div className="wb-toolbar-group">
            <Button id="undoEdit" variant="ghost" size="sm" disabled={!canUndo} aria-label={tr(lang, "undo")} title={`${tr(lang, "undo")} (Ctrl+Z)`} onClick={onUndo}>
              <Undo2 size={12} aria-hidden="true" />
              <span className="wb-btn-label">{tr(lang, "undo")}</span>
            </Button>
            <Button id="redoEdit" variant="ghost" size="sm" disabled={!canRedo} aria-label={tr(lang, "redo")} title={`${tr(lang, "redo")} (Ctrl+Y / Ctrl+Shift+Z)`} onClick={onRedo}>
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
            <SplitExportButton lang={lang} disabled={!hasSong || saving} grooveFeel={grooveFeel} onExport={onExport} />
          </div>
        </div>
      </div>
    </div>
  );
});
