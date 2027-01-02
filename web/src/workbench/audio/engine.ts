import {
  CELL_ACCENT,
  CELL_ACCENT_DOUBLE_32,
  CELL_ACCENT_FIRST_32,
  CELL_ACCENT_SECOND_32,
  CELL_DOUBLE_32,
  CELL_FIRST_32,
  CELL_GHOST,
  CELL_GHOST_DOUBLE_32,
  CELL_GHOST_FIRST_32,
  CELL_GHOST_SECOND_32,
  CELL_GRACE,
  CELL_NORMAL,
  CELL_OFF,
  CELL_ROLL,
  CELL_SECOND_32,
  type CellState,
  type DrumKitId,
  type LoopRange,
} from "../../drummer-shared/types/pattern";
import {
  dynamicsFactorAt,
  getCellVolumeMultiplier,
  getTupletHitVolumeMultiplier,
  rollSpanAt,
  tupletCellState,
  tupletRangeOf,
} from "../../drummer-shared/utils/specialNotes";
import { studioApi, type GrooveFeel, type SongPayload } from "../api/client";
import { computeBarStarts, locateTimeCell } from "../editor/history";
import { barSteps, meterAt } from "../../drummer-shared/domain/meter";
import { getDrumVolumeGain, sanitizeDrumMix, type DrumMixMap } from "../../drummer-shared/domain/drumMix";
import { parseTechniqueKey, techniqueKey, type DrumTechnique } from "../../drummer-shared/domain/techniques";
import { backingTimeline, backingTrackTime, scheduleBackingTrack } from "./sourceTimeline";
export { backingTrackTime } from "./sourceTimeline";

export type StrokeFilter = (drum: string, state: CellState, technique?: DrumTechnique) => boolean;
export type ListenFocus = "" | "kick" | "snare" | "toms" | "cymbals";
/** Bands that isolate one part of the kit by ear. They change what is heard, never the stored audio. */
const FOCUS_FILTERS: Record<Exclude<ListenFocus, "">, Array<[BiquadFilterType, number]>> = {
  kick: [["highpass", 40], ["lowpass", 120]],
  snare: [["highpass", 150], ["lowpass", 5000]],
  toms: [["highpass", 80], ["lowpass", 400]],
  cymbals: [["highpass", 6000]],
};

const SHUFFLE_8_BEAT_OFFSETS = [0, 1 / 3, 2 / 3, 5 / 6] as const;

export interface PracticeOptions {
  loopRange?: LoopRange;
  countIn?: number;
  metronome?: boolean;
  clickLevel?: number;
  subdivisions?: 1 | 2 | 3 | 4;
  accents?: Array<0 | 1 | 2>;
  gap?: [number, number];
  queue?: string[];
  repeatQueue?: boolean;
  speedLadder?: { step: number; every: number; target: number };
  onEnd?: () => void;
  backingStem?: string;
  backingStems?: string[];
  requireBacking?: boolean;
  /** While auditioning one bar, repeat only `[first cell, length]` of it. */
  loopCells?: [number, number];
  /** Play the audition bar or loop range once, then stop instead of repeating. */
  playOnce?: boolean;
  /** Compare by ear: hear only the recording, or only the written part. */
  only?: "recording" | "score";
  beforeStart?: () => void;
}

/**
 * Real sixteenth cells of every bar. Bars share one layout stride (`cellsPerBar`), but a 6/8 bar
 * only holds twelve of them; the rest is padding that is never played.
 */
export function barCellCounts(song: SongPayload): number[] {
  return Array.from({ length: song.total }, (_, bar) => barSteps(song, bar));
}

/**
 * Convert a 16th-note cell index within a bar into beat offsets (quarter-notes).
 * For `shuffle-8`, pairs of straight 8th positions (0, 2) map to 2:1 triplet swing (0, 2/3).
 */
export function cellOffsetInBeats(ci: number, grooveFeel: GrooveFeel = "straight"): number {
  if (grooveFeel !== "shuffle-8") {
    return ci / 4;
  }
  const beat = Math.floor(ci / 4);
  const sub = ((ci % 4) + 4) % 4;
  return beat + SHUFFLE_8_BEAT_OFFSETS[sub];
}

export function cellStepBeats(ci: number, grooveFeel: GrooveFeel = "straight"): number {
  if (grooveFeel !== "shuffle-8") return 0.25;
  const sub = ((ci % 4) + 4) % 4;
  return sub < 2 ? 1 / 3 : 1 / 6;
}

export function playbackPosition(
  gridSec: number, starts: number[], barCells: number[], feel: GrooveFeel,
): { barIndex: number; cellIndex: number; cellFraction: number } {
  const { barIndex } = locateTimeCell(gridSec, starts, 1, barCells);
  const cells = barCells[barIndex];
  const duration = starts[barIndex + 1] - starts[barIndex];
  const end = cells / 4;
  const beat = Math.max(0, Math.min(end, (gridSec - starts[barIndex]) * end / duration));
  let cellIndex = Math.min(cells - 1, Math.floor(beat) * 4);
  while (cellIndex + 1 < cells && cellOffsetInBeats(cellIndex + 1, feel) <= beat + 1e-9) {
    cellIndex++;
  }
  const cellStart = cellOffsetInBeats(cellIndex, feel);
  const cellEnd = Math.min(end, cellStart + cellStepBeats(cellIndex, feel));
  const cellSpan = Math.max(1e-9, cellEnd - cellStart);
  const cellFraction = Math.max(0, Math.min(1, (beat - cellStart) / cellSpan));
  return { barIndex, cellIndex, cellFraction };
}

export interface PlaybackState {
  playing: boolean;
  barIndex: number;
  cellIndex: number;
  auditionBar: number | null;
}

export class WorkbenchAudioEngine {
  private ctx: AudioContext | null = null;
  private sampleBuffers = new Map<string, AudioBuffer>();
  private loadingSamples = new Map<string, Promise<AudioBuffer | null>>();
  private lastDecodedBuffer = new Map<string, AudioBuffer>();
  private activeSources = new Set<AudioScheduledSourceNode>();
  private bgmBuffer: AudioBuffer | null = null;
  private bgmSongName: string | null = null;
  private bgmStem = "";
  private stemBufferCache = new Map<string, AudioBuffer>();
  private bgmBlobUrl: string | null = null;
  private bgmMediaEl: HTMLAudioElement | null = null;
  private bgmMediaNode: MediaElementAudioSourceNode | null = null;
  private bgmMediaNodeCtx: AudioContext | null = null;
  private bgmMediaActive = false;
  private bgmMediaTimeline: ReturnType<typeof backingTimeline> | null = null;
  private bgmMediaStartTimer: number | null = null;
  private bgmMediaPending: { playAtCtx: number; offset: number; duration: number } | null = null;
  private activeBackingBuffer: AudioBuffer | null = null;
  private bgmSource: AudioBufferSourceNode | null = null;
  private bgmGain: GainNode | null = null;
  private focus: ListenFocus = "";
  private only: PracticeOptions["only"];
  private strokeFilter: StrokeFilter | null = null;
  private focusNodes: BiquadFilterNode[] = [];
  private timeline: { cells: number[]; starts: number[] } | null = null;

  private rafId: number | null = null;
  private schedTimer: number | null = null;
  private playGeneration = 0;
  private isPlaying = false;
  private auditionBar: number | null = null;
  private loopRange: LoopRange | undefined;
  private startCtxTime = 0;
  private startGridSec = 0;
  private lastScheduledSec = 0;
  private rate = 1;
  private practiceBaseRate = 1;
  private drumVolume = 0.85;
  private bgmVolume = 0.7;

  private song: SongPayload | null = null;
  private drumKit: DrumKitId = "rock";
  private variants: Record<string, string> = {};
  private drumMix: DrumMixMap = {};
  private onTick: ((state: PlaybackState) => void) | null = null;
  private lastTickKey = "";

  constructor(context?: AudioContext, private readonly mixDestination?: AudioNode) {
    this.ctx = context ?? null;
  }

  private destination(ctx: AudioContext): AudioNode {
    return this.mixDestination ?? ctx.destination;
  }

  getGridTime(): number | undefined {
    if (!this.isPlaying || !this.ctx) return;
    return this.startGridSec + Math.max(0, this.ctx.currentTime - this.startCtxTime) * this.rate;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    if (!this.ctx) this.ctx = new AC();
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  private trackSource(src: AudioScheduledSourceNode): void {
    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
    };
  }

  private scheduleClick(ctx: AudioContext, when: number, accent: boolean, level = 1): void {
    if (level <= 0) return;
    const tone = ctx.createOscillator();
    const gain = ctx.createGain();
    tone.frequency.setValueAtTime(accent ? 1460 : 960, when);
    gain.gain.setValueAtTime(Math.max(0.002, (accent ? 0.22 : 0.13) * level), when);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.045);
    tone.connect(gain).connect(this.destination(ctx));
    this.trackSource(tone);
    tone.start(when);
    tone.stop(when + 0.05);
  }

  private revokeBgmBlobUrl(): void {
    if (this.bgmBlobUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(this.bgmBlobUrl);
      } catch {
        // ignore
      }
    }
    this.bgmBlobUrl = null;
  }

  private canUsePitchPreservedMedia(ctx: AudioContext): boolean {
    return Boolean(
      this.bgmBlobUrl &&
      typeof Audio !== "undefined" &&
      typeof ctx.createMediaElementSource === "function",
    );
  }

  private shouldPreservePitch(timeline: ReturnType<typeof backingTimeline>, rate: number): boolean {
    return Math.abs(rate - 1) > 1e-4 || timeline.ratios.some((r) => Math.abs(rate * r - 1) > 1e-4);
  }

  private ensureMediaElement(ctx: AudioContext): { el: HTMLAudioElement; node: MediaElementAudioSourceNode } {
    if (!this.bgmMediaEl || !this.bgmMediaNode || this.bgmMediaNodeCtx !== ctx) {
      if (this.bgmMediaEl) {
        try {
          this.bgmMediaEl.pause();
        } catch {
          // ignore
        }
      }
      const el = new Audio();
      el.preload = "auto";
      this.setPreservesPitch(el);
      const node = ctx.createMediaElementSource(el);
      this.bgmMediaEl = el;
      this.bgmMediaNode = node;
      this.bgmMediaNodeCtx = ctx;
    }
    this.setPreservesPitch(this.bgmMediaEl);
    if (this.bgmBlobUrl && this.bgmMediaEl.src !== this.bgmBlobUrl) {
      this.bgmMediaEl.src = this.bgmBlobUrl;
    }
    return { el: this.bgmMediaEl, node: this.bgmMediaNode };
  }

  private setPreservesPitch(el: HTMLAudioElement): void {
    const pitchEl = el as HTMLAudioElement & {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
      mozPreservesPitch?: boolean;
    };
    pitchEl.preservesPitch = true;
    if ("webkitPreservesPitch" in pitchEl) pitchEl.webkitPreservesPitch = true;
    if ("mozPreservesPitch" in pitchEl) pitchEl.mozPreservesPitch = true;
  }

  private waitForMediaMetadata(el: HTMLAudioElement): Promise<void> {
    if (el.readyState >= 1) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        el.removeEventListener("loadedmetadata", finish);
        el.removeEventListener("error", finish);
        resolve();
      };
      const timer = window.setTimeout(finish, 500);
      el.addEventListener("loadedmetadata", finish);
      el.addEventListener("error", finish);
    });
  }

  private stopBgmOnly(): void {
    if (this.bgmMediaStartTimer !== null) {
      window.clearTimeout(this.bgmMediaStartTimer);
      this.bgmMediaStartTimer = null;
    }
    this.bgmMediaPending = null;
    this.bgmMediaTimeline = null;
    this.bgmMediaActive = false;
    if (this.bgmMediaEl && !this.bgmMediaEl.paused) {
      try {
        this.bgmMediaEl.pause();
      } catch {
        // ignore
      }
    }
    if (this.bgmMediaNode) {
      try {
        this.bgmMediaNode.disconnect();
      } catch {
        // ignore
      }
    }
    if (this.bgmSource) {
      try {
        this.bgmSource.stop();
      } catch {
        // already stopped
      }
      try {
        this.bgmSource.disconnect();
      } catch {
        // ignore
      }
      this.activeSources.delete(this.bgmSource);
      this.bgmSource = null;
    }
    this.bgmGain?.disconnect();
    this.bgmGain = null;
    this.clearFocusNodes();
  }

  private clearFocusNodes(): void {
    for (const node of this.focusNodes) node.disconnect();
    this.focusNodes = [];
  }

  private connectBacking(ctx: AudioContext, gain: GainNode): void {
    this.clearFocusNodes();
    let from: AudioNode = gain;
    for (const [type, frequency] of this.focus ? FOCUS_FILTERS[this.focus] : []) {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      from.connect(filter);
      this.focusNodes.push(filter);
      from = filter;
    }
    from.connect(this.destination(ctx));
  }

  /** Limit the played score to some strokes, such as one transcription layer. The score is not changed. */
  setStrokeFilter(filter: StrokeFilter | null): void {
    this.strokeFilter = filter;
  }

  setListenFocus(focus: ListenFocus): void {
    if (focus === this.focus) return;
    this.focus = focus;
    if (this.bgmGain && this.ctx) {
      this.bgmGain.disconnect();
      this.connectBacking(this.ctx, this.bgmGain);
    }
  }

  private timelineOf(song: SongPayload): { cells: number[]; starts: number[] } {
    const cells = barCellCounts(song);
    return { cells, starts: computeBarStarts(song.total, song.bpm, song.barBpm || {}, song.ts, cells) };
  }

  /** Keep the sounding note under the playhead when bar lengths or tempo change mid-playback. */
  private retime(song: SongPayload): void {
    const old = this.timeline;
    if (!this.isPlaying || !this.ctx || !old) return;
    const next = this.timelineOf(song);
    if (next.starts.length === old.starts.length && next.starts.every((t, i) => Math.abs(t - old.starts[i]) < 1e-9)
        && next.cells.every((n, i) => n === old.cells[i])) return;
    const lastBar = this.auditionBar ?? this.loopRange?.[1] ?? 0;
    const move = (sec: number): number | null => {
      const found = old.starts.findIndex((_, i) => i < old.cells.length && sec < old.starts[i + 1]);
      const bar = found < 0 ? old.cells.length - 1 : found;
      let cell = old.cells.slice(0, bar).reduce((a, b) => a + b, 0)
        + (sec - old.starts[bar]) / (old.starts[bar + 1] - old.starts[bar]) * old.cells[bar];
      for (let i = 0; i < next.cells.length; i++) {
        if (cell < next.cells[i]) return next.starts[i] + cell / next.cells[i] * (next.starts[i + 1] - next.starts[i]);
        cell -= next.cells[i];
      }
      return null;
    };
    const position = move(this.getGridTime() ?? this.startGridSec);
    if (position === null || lastBar >= next.cells.length) {
      this.stop();
      return;
    }
    // Strokes up to here are already queued. Do not queue them again on the new clock.
    this.lastScheduledSec = Math.max(position - 0.001, move(this.lastScheduledSec) ?? position);
    this.startGridSec = position;
    this.startCtxTime = Math.max(this.ctx.currentTime, this.startCtxTime);
    this.timeline = next;
    if (this.activeBackingBuffer) this.startBgmAt(this.ctx, this.activeBackingBuffer, position, this.startCtxTime);
  }

  private startBgmBufferSource(
    ctx: AudioContext,
    buf: AudioBuffer,
    timeline: ReturnType<typeof backingTimeline>,
    gridSec: number,
    whenCtx: number,
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = this.bgmVolume;
    src.connect(g);
    this.connectBacking(ctx, g);
    if (!scheduleBackingTrack(src, timeline, gridSec, whenCtx, this.rate)) {
      src.disconnect();
      g.disconnect();
      this.clearFocusNodes();
      return;
    }
    this.trackSource(src);
    this.bgmSource = src;
    this.bgmGain = g;
  }

  private playMediaOrFallback(
    ctx: AudioContext,
    el: HTMLAudioElement,
    buf: AudioBuffer,
    timeline: ReturnType<typeof backingTimeline>,
    gen: number,
  ): void {
    const result = el.play?.();
    if (!result || typeof result.catch !== "function") return;
    void result.catch(() => {
      if (!this.isPlaying || gen !== this.playGeneration || !this.bgmMediaActive) return;
      const nowGrid = this.getGridTime() ?? this.startGridSec;
      this.stopBgmOnly();
      this.startBgmBufferSource(ctx, buf, timeline, nowGrid, Math.max(ctx.currentTime, this.startCtxTime));
    });
  }

  private startBgmAt(
    ctx: AudioContext,
    buf: AudioBuffer,
    gridSec: number,
    whenCtx: number,
    forceMedia = false,
  ): void {
    this.stopBgmOnly();
    if (!this.song || this.only === "score") return;
    const { total, bpm, barBpm, ts, sourceTempo, offsetMs } = this.song;
    const cells = barCellCounts(this.song);
    const timeline = backingTimeline(computeBarStarts(total, bpm, barBpm, ts, cells), cells, sourceTempo, offsetMs);
    const position = Math.max(gridSec, timeline.gridTimeAt(0));
    const offset = Math.max(0, timeline.timeAt(position));

    if (this.canUsePitchPreservedMedia(ctx) && (forceMedia || this.shouldPreservePitch(timeline, this.rate))) {
      if (position >= timeline.starts.at(-1)! || offset >= buf.duration) return;
      const { el, node } = this.ensureMediaElement(ctx);
      this.setPreservesPitch(el);
      const targetRate = Math.max(0.25, Math.min(4, this.rate * timeline.rateAt(position)));
      el.playbackRate = targetRate;
      const g = ctx.createGain();
      g.gain.value = this.bgmVolume;
      node.connect(g);
      this.connectBacking(ctx, g);
      this.bgmGain = g;
      this.bgmMediaActive = true;
      this.bgmMediaTimeline = timeline;
      try {
        el.currentTime = offset;
      } catch {
        // element metadata not yet ready; syncMediaBgm will align
      }
      const playAtCtx = whenCtx + (position - gridSec) / this.rate;
      const gen = this.playGeneration;
      if (playAtCtx <= ctx.currentTime + 0.015) {
        this.bgmMediaPending = null;
        this.playMediaOrFallback(ctx, el, buf, timeline, gen);
      } else {
        this.bgmMediaPending = { playAtCtx, offset, duration: buf.duration };
        const waitMs = Math.max(0, (playAtCtx - ctx.currentTime) * 1000 - 8);
        this.bgmMediaStartTimer = window.setTimeout(() => {
          this.bgmMediaStartTimer = null;
          if (!this.isPlaying || gen !== this.playGeneration || !this.bgmMediaActive || !this.bgmMediaEl || !this.bgmMediaPending) return;
          const pending = this.bgmMediaPending;
          this.bgmMediaPending = null;
          try {
            const elapsedAfter = Math.max(0, ctx.currentTime - pending.playAtCtx);
            this.bgmMediaEl.currentTime = Math.min(pending.duration, pending.offset + elapsedAfter * this.bgmMediaEl.playbackRate);
          } catch {
            // ignore
          }
          this.playMediaOrFallback(ctx, this.bgmMediaEl, buf, timeline, gen);
        }, waitMs);
      }
      return;
    }

    this.startBgmBufferSource(ctx, buf, timeline, gridSec, whenCtx);
  }

  private syncMediaBgm(ctx: AudioContext): void {
    if (!this.bgmMediaActive || !this.bgmMediaEl || !this.bgmMediaTimeline || !this.activeBackingBuffer) return;
    const el = this.bgmMediaEl;
    if (this.bgmMediaPending) {
      if (ctx.currentTime >= this.bgmMediaPending.playAtCtx - 0.008) {
        if (this.bgmMediaStartTimer !== null) {
          window.clearTimeout(this.bgmMediaStartTimer);
          this.bgmMediaStartTimer = null;
        }
        const pending = this.bgmMediaPending;
        this.bgmMediaPending = null;
        try {
          const elapsedAfter = Math.max(0, ctx.currentTime - pending.playAtCtx);
          el.currentTime = Math.min(pending.duration, pending.offset + elapsedAfter * el.playbackRate);
        } catch {
          // ignore
        }
        this.playMediaOrFallback(ctx, el, this.activeBackingBuffer, this.bgmMediaTimeline, this.playGeneration);
      }
      return;
    }
    const elapsed = ctx.currentTime - this.startCtxTime;
    if (elapsed < 0) return;
    const nowGrid = this.startGridSec + elapsed * this.rate;
    const expected = this.bgmMediaTimeline.timeAt(nowGrid);
    const targetRate = Math.max(0.25, Math.min(4, this.rate * this.bgmMediaTimeline.rateAt(nowGrid)));
    if (expected < 0 || expected >= this.activeBackingBuffer.duration) {
      if (!el.paused) {
        try {
          el.pause();
        } catch {
          // ignore
        }
      }
      return;
    }
    if (!el.paused && !el.seeking) {
      const drift = el.currentTime - expected;
      if (Math.abs(drift) > 0.06) {
        try {
          el.currentTime = expected;
        } catch {
          // ignore
        }
        el.playbackRate = targetRate;
      } else if (Math.abs(drift) > 0.018) {
        el.playbackRate = Math.max(0.25, Math.min(4, targetRate * (drift > 0 ? 0.97 : 1.03)));
      } else if (Math.abs(el.playbackRate - targetRate) > 1e-4) {
        el.playbackRate = targetRate;
      }
    }
  }

  setSong(song: SongPayload | null): void {
    const realign = song && song.name === this.song?.name &&
      (song.offsetMs !== this.song.offsetMs || song.sourceTempo !== this.song.sourceTempo);
    const sameSong = song && song.name === this.song?.name;
    this.song = song;
    if (sameSong) this.retime(song);
    if (!song || song.name !== this.bgmSongName) {
      this.bgmBuffer = null;
      this.revokeBgmBlobUrl();
      this.bgmSongName = song?.name ?? null;
    }
    const pos = realign ? this.getGridTime() : undefined;
    if (pos !== undefined && this.activeBackingBuffer && this.ctx) {
      this.startBgmAt(this.ctx, this.activeBackingBuffer, pos, Math.max(this.ctx.currentTime, this.startCtxTime));
    }
  }

  invalidateBgm(): void {
    this.bgmBuffer = null;
    this.revokeBgmBlobUrl();
  }

  setVolumes(drumVol: number, bgmVol: number): void {
    this.drumVolume = drumVol;
    this.bgmVolume = bgmVol;
    if (this.bgmGain && this.ctx) {
      this.bgmGain.gain.setTargetAtTime(Math.max(0, bgmVol), this.ctx.currentTime, 0.02);
    }
  }

  setRate(nextRate: number): void {
    const clamped = Math.max(0.25, Math.min(2, nextRate));
    this.practiceBaseRate = clamped;
    if (this.isPlaying && this.ctx && clamped !== this.rate) {
      // Re-anchor grid clock and BGM rate simultaneously to prevent drift
      const nowCtx = this.ctx.currentTime;
      if (nowCtx >= this.startCtxTime) {
        this.startGridSec += (nowCtx - this.startCtxTime) * this.rate;
        this.startCtxTime = nowCtx;
      }
      this.rate = clamped;
      if (this.bgmMediaActive && this.bgmMediaEl && this.bgmMediaTimeline) {
        if (this.bgmMediaPending || backingTrackTime(this.startGridSec, this.song?.offsetMs ?? 0) < 0) {
          if (this.activeBackingBuffer) {
            this.startBgmAt(this.ctx, this.activeBackingBuffer, this.startGridSec, Math.max(nowCtx, this.startCtxTime), true);
          }
        } else {
          this.bgmMediaEl.playbackRate = Math.max(0.25, Math.min(4, clamped * this.bgmMediaTimeline.rateAt(this.startGridSec)));
        }
      } else if (this.activeBackingBuffer && this.song) {
        if (
          (this.canUsePitchPreservedMedia(this.ctx) && (Math.abs(clamped - 1) > 1e-4 || Boolean(this.song.sourceTempo))) ||
          this.song.sourceTempo ||
          !this.bgmSource ||
          backingTrackTime(this.startGridSec, this.song.offsetMs) < 0
        ) {
          this.startBgmAt(this.ctx, this.activeBackingBuffer, this.startGridSec, Math.max(nowCtx, this.startCtxTime));
        } else if (this.bgmSource) {
          this.bgmSource.playbackRate.setValueAtTime(clamped, nowCtx);
        }
      } else if (this.bgmSource) {
        this.bgmSource.playbackRate.setValueAtTime(clamped, nowCtx);
      }
      return;
    }
    this.rate = clamped;
  }

  private activeVariantFor(drum: string, technique?: DrumTechnique): string {
    const override = this.variants[drum];
    return override && (!technique || override.startsWith("kit:")) ? override : `kit:${this.drumKit}`;
  }

  private songTechniques(song: SongPayload): Array<[string, DrumTechnique]> {
    const usedTechniques = new Map<string, [string, DrumTechnique]>();
    for (const bar of song.bars) {
      for (const [key, technique] of Object.entries(bar.cellTechniques ?? {})) {
        const [drum] = parseTechniqueKey(key);
        usedTechniques.set(`${drum}:${technique}`, [drum, technique]);
      }
    }
    return Array.from(usedTechniques.values());
  }

  private preloadActiveSongSamples(): void {
    if (!this.song || (!this.isPlaying && !this.ctx)) return;
    void this.preloadSamples(this.song.drums);
    for (const [drum, technique] of this.songTechniques(this.song)) {
      void this.loadSample(drum, "normal", technique);
    }
  }

  setDrumKit(kit: DrumKitId, clearOverrides = true): void {
    const changed = this.drumKit !== kit || (clearOverrides && Object.keys(this.variants).length > 0);
    this.drumKit = kit;
    if (clearOverrides) {
      this.variants = {};
    }
    if (changed) {
      this.preloadActiveSongSamples();
    }
  }

  setVariants(variants: Record<string, string>): void {
    const prevKeys = Object.keys(this.variants);
    const nextKeys = Object.keys(variants);
    const changed =
      prevKeys.length !== nextKeys.length ||
      nextKeys.some((k) => this.variants[k] !== variants[k]);
    this.variants = { ...variants };
    if (changed) {
      this.preloadActiveSongSamples();
    }
  }

  setDrumMix(mix: DrumMixMap): void {
    this.drumMix = sanitizeDrumMix(mix);
  }

  setSoundVariant(drum: string, variant: string): void {
    if (!variant) delete this.variants[drum];
    else this.variants[drum] = variant;
    const activeVariant = this.activeVariantFor(drum);
    const prefix = `${drum}::${activeVariant}::`;
    for (const key of Array.from(this.sampleBuffers.keys())) {
      if (key.startsWith(prefix)) {
        this.sampleBuffers.delete(key);
      }
    }
    const normalLoad = this.loadSample(drum, "normal");
    if (this.song) {
      const techs = this.songTechniques(this.song).filter(([techDrum]) => techDrum === drum);
      void normalLoad.then(() => {
        void this.loadSample(drum, "ghost");
        void this.loadSample(drum, "accent");
        for (const [, technique] of techs) {
          void this.loadSample(drum, "normal", technique);
        }
      });
    }
  }

  async loadSample(drum: string, layer: "normal" | "ghost" | "accent" = "normal", technique?: DrumTechnique): Promise<AudioBuffer | null> {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    const variant = this.activeVariantFor(drum, technique);
    const cacheKey = `${drum}::${variant}::${technique ?? layer}`;
    if (this.sampleBuffers.has(cacheKey)) return this.sampleBuffers.get(cacheKey)!;
    const pending = this.loadingSamples.get(cacheKey);
    if (pending) return pending;
    const urls = [studioApi.soundUrl(drum, variant, technique ? "normal" : layer, technique)];
    if (!technique && variant.startsWith("kit:")) {
      urls.push(studioApi.soundUrl(drum, ""));
    }
    const task = (async (): Promise<AudioBuffer | null> => {
      for (const url of urls) {
        try {
          const res = await fetch(url);
          if (!res.ok) continue;
          const arr = await res.arrayBuffer();
          const buf = await ctx.decodeAudioData(arr);
          this.sampleBuffers.set(cacheKey, buf);
          this.lastDecodedBuffer.set(drum, buf);
          return buf;
        } catch {
          // try next fallback URL
        }
      }
      return null;
    })().finally(() => {
      if (this.loadingSamples.get(cacheKey) === task) {
        this.loadingSamples.delete(cacheKey);
      }
    });
    this.loadingSamples.set(cacheKey, task);
    return task;
  }

  async preloadSamples(drums: string[]): Promise<void> {
    await Promise.all(
      drums.flatMap((d) => [
        this.loadSample(d, "normal"),
        this.loadSample(d, "ghost"),
        this.loadSample(d, "accent"),
      ]),
    );
  }

  async previewKitGroove(): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return;
    await this.preloadSamples(["Kick", "Snare", "Hi-Hat Closed", "Crash 1"]);
    const base = ctx.currentTime + 0.04;
    const step = 0.125; // 120 BPM 16th-note pulse
    const seq: Array<[number, string, "normal" | "ghost" | "accent", number]> = [
      [0, "Crash 1", "normal", 0.9],
      [0, "Kick", "accent", 1.0],
      [2, "Hi-Hat Closed", "normal", 0.85],
      [4, "Snare", "accent", 1.0],
      [4, "Hi-Hat Closed", "normal", 0.85],
      [6, "Hi-Hat Closed", "normal", 0.8],
      [6, "Kick", "normal", 0.9],
      [7, "Snare", "ghost", 0.7],
      [8, "Kick", "accent", 1.0],
      [8, "Hi-Hat Closed", "normal", 0.85],
      [10, "Hi-Hat Closed", "normal", 0.8],
      [12, "Snare", "accent", 1.0],
      [12, "Hi-Hat Closed", "normal", 0.85],
      [14, "Hi-Hat Closed", "normal", 0.85],
    ];
    for (const [idx, drum, layer, mul] of seq) {
      this.triggerDrum(ctx, drum, base + idx * step, mul, layer);
    }
  }

  private async fetchSingleStemBuffer(ctx: AudioContext, name: string, stem: string): Promise<AudioBuffer | null> {
    const key = `${name}::${stem}`;
    const cached = this.stemBufferCache.get(key);
    if (cached) return cached;
    try {
      const res = await fetch(studioApi.stemUrl(name, stem));
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const buf = await ctx.decodeAudioData(arr.slice(0));
      this.stemBufferCache.set(key, buf);
      return buf;
    } catch {
      return null;
    }
  }

  async loadMixedStems(name: string, stems: string[]): Promise<AudioBuffer | null> {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    const normalized = Array.from(new Set(stems.map((s) => s.trim()).filter(Boolean))).sort();
    if (normalized.length === 0) return this.loadBgm(name, "");
    if (normalized.length === 1) return this.loadBgm(name, normalized[0]);
    const key = `mix:${normalized.join("+")}`;
    if (this.bgmBuffer && this.bgmSongName === name && this.bgmStem === key) return this.bgmBuffer;
    const buffers = (
      await Promise.all(normalized.map((st) => this.fetchSingleStemBuffer(ctx, name, st)))
    ).filter((b): b is AudioBuffer => b !== null);
    if (buffers.length === 0) return null;
    const channels = Math.max(...buffers.map((b) => b.numberOfChannels));
    const length = Math.max(...buffers.map((b) => b.length));
    const sampleRate = buffers[0].sampleRate;
    const mixed = ctx.createBuffer(channels, length, sampleRate);
    for (const buf of buffers) {
      for (let ch = 0; ch < channels; ch++) {
        const src = buf.getChannelData(Math.min(ch, buf.numberOfChannels - 1));
        const dst = mixed.getChannelData(ch);
        for (let i = 0; i < src.length; i++) dst[i] += src[i];
      }
    }
    this.revokeBgmBlobUrl();
    this.bgmBlobUrl = null;
    this.bgmBuffer = mixed;
    this.bgmSongName = name;
    this.bgmStem = key;
    return mixed;
  }

  async loadBgm(name: string, stem = ""): Promise<AudioBuffer | null> {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (this.bgmBuffer && this.bgmSongName === name && this.bgmStem === stem) return this.bgmBuffer;
    try {
      const res = await fetch(stem ? studioApi.stemUrl(name, stem) : studioApi.audioUrl(name));
      if (!res.ok) return null;
      const contentType = res.headers?.get?.("content-type") || (stem ? "audio/wav" : "audio/mpeg");
      const arr = await res.arrayBuffer();
      const canCreateBlobUrl = typeof URL !== "undefined" && typeof URL.createObjectURL === "function";
      const nextBlobUrl = canCreateBlobUrl ? URL.createObjectURL(new Blob([arr], { type: contentType })) : null;
      // Clone buffer before decodeAudioData because Chromium may detach the passed ArrayBuffer.
      const buf = await ctx.decodeAudioData(arr.slice(0));
      this.revokeBgmBlobUrl();
      this.bgmBlobUrl = nextBlobUrl;
      this.bgmBuffer = buf;
      this.bgmSongName = name;
      this.bgmStem = stem;
      return buf;
    } catch {
      return null;
    }
  }

  previewDrum(drum: string, gain = 1, layer: "normal" | "ghost" | "accent" = "normal", technique?: DrumTechnique): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    void this.loadSample(drum, layer, technique).then(() => {
      this.triggerDrum(ctx, drum, ctx.currentTime + 0.005, gain, layer, technique);
    });
  }

  private triggerDrum(
    ctx: AudioContext,
    drum: string,
    when: number,
    gainMul: number,
    layer: "normal" | "ghost" | "accent" = "normal",
    technique?: DrumTechnique,
  ): void {
    const drumGain = getDrumVolumeGain(this.drumMix, drum);
    if (this.drumVolume <= 0.001 || gainMul <= 0.001 || drumGain <= 0.001) return;
    const variant = this.activeVariantFor(drum, technique);
    const cacheKey = `${drum}::${variant}::${technique ?? layer}`;
    const normalKey = `${drum}::${this.activeVariantFor(drum)}::normal`;
    const isKit = variant.startsWith("kit:");
    let buf = this.sampleBuffers.get(cacheKey) || this.sampleBuffers.get(normalKey);
    if (!buf) {
      const fallback = this.lastDecodedBuffer.get(drum);
      if (fallback) {
        buf = fallback;
        if (!this.loadingSamples.has(cacheKey)) {
          void this.loadSample(drum, layer, technique);
        }
      }
    }
    const hasDedicatedLayer = !technique && isKit && this.sampleBuffers.has(cacheKey) && layer !== "normal";
    const effectiveMul = hasDedicatedLayer ? gainMul / (layer === "ghost" ? 0.3 : 1.2) : gainMul;
    const vol = Math.min(2.5, this.drumVolume * effectiveMul * drumGain);
    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, when);
      src.connect(g).connect(this.destination(ctx));
      this.trackSource(src);
      src.start(when);
      return;
    }
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const isKick = drum === "Kick";
    const isCym = /Crash|Ride|Hi-Hat|China/.test(drum);
    osc.type = isCym ? "triangle" : "sine";
    osc.frequency.setValueAtTime(isKick ? 130 : isCym ? 900 : 210, when);
    if (isKick) osc.frequency.exponentialRampToValueAtTime(42, when + 0.11);
    g.gain.setValueAtTime(vol * 0.45, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + (isCym ? 0.09 : 0.14));
    osc.connect(g).connect(this.destination(ctx));
    this.trackSource(osc);
    osc.start(when);
    osc.stop(when + 0.16);
  }

  private scheduleHitState(
    ctx: AudioContext,
    drum: string,
    drumIdx: number,
    state: CellState,
    when: number,
    stepSec: number,
    globalSub: number,
  ): void {
    if (state === CELL_OFF || !this.song) return;
    const dynMul = dynamicsFactorAt(this.song.dynamics, globalSub, drum);
    const baseMul = getCellVolumeMultiplier(state) * dynMul;
    const stride = this.song.cellsPerBar;
    const bar = Math.floor(globalSub / stride);
    const technique = this.song.bars[bar]?.cellTechniques?.[techniqueKey(drum, globalSub % stride)];
    if (this.only === "recording" || (this.strokeFilter && !this.strokeFilter(drum, state, technique))) return;
    const isGhost =
      state === CELL_GHOST ||
      state === CELL_GHOST_DOUBLE_32 ||
      state === CELL_GHOST_FIRST_32 ||
      state === CELL_GHOST_SECOND_32;
    const isAccent =
      state === CELL_ACCENT ||
      state === CELL_ACCENT_DOUBLE_32 ||
      state === CELL_ACCENT_FIRST_32 ||
      state === CELL_ACCENT_SECOND_32;
    const layer: "normal" | "ghost" | "accent" = isAccent ? "accent" : isGhost ? "ghost" : "normal";

    if (state === CELL_GRACE) {
      this.triggerDrum(ctx, drum, Math.max(ctx.currentTime, when - 0.028), baseMul * 0.45, "ghost", technique);
      this.triggerDrum(ctx, drum, when, baseMul, "normal", technique);
      return;
    }
    if (state === CELL_ROLL) {
      const remaining = barSteps(this.song, bar) - (globalSub % stride);
      const span = Math.min(remaining, rollSpanAt(this.song.grid, drumIdx, globalSub, stride / 4));
      const count = span * 2;
      for (let i = 0; i < count; i++) {
        this.triggerDrum(ctx, drum, when + i * (stepSec / 2), baseMul * 0.85, "normal", technique);
      }
      return;
    }
    const isDouble =
      state === CELL_DOUBLE_32 || state === CELL_GHOST_DOUBLE_32 || state === CELL_ACCENT_DOUBLE_32;
    const isFirst =
      state === CELL_FIRST_32 || state === CELL_GHOST_FIRST_32 || state === CELL_ACCENT_FIRST_32;
    const isSecond =
      state === CELL_SECOND_32 || state === CELL_GHOST_SECOND_32 || state === CELL_ACCENT_SECOND_32;
    if (isDouble) {
      this.triggerDrum(ctx, drum, when, baseMul, layer, technique);
      this.triggerDrum(ctx, drum, when + stepSec / 2, baseMul, layer, technique);
    } else if (isFirst) {
      this.triggerDrum(ctx, drum, when, baseMul, layer, technique);
    } else if (isSecond) {
      this.triggerDrum(ctx, drum, when + stepSec / 2, baseMul, layer, technique);
    } else if (
      state === CELL_NORMAL ||
      state === CELL_GHOST ||
      state === CELL_ACCENT
    ) {
      this.triggerDrum(ctx, drum, when, baseMul, layer, technique);
    }
  }

  async start(
    song: SongPayload,
    fromBar: number,
    fromCell: number,
    onTick: (state: PlaybackState) => void,
    auditionBar: number | null = null,
    practice: PracticeOptions = {},
  ): Promise<void> {
    this.stop();
    this.rate = this.practiceBaseRate;
    const gen = ++this.playGeneration;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.song = song;
    this.only = practice.only;
    this.onTick = onTick;
    this.auditionBar = auditionBar;
    const range = practice.loopRange;
    const loop = auditionBar !== null ? [auditionBar, auditionBar] as LoopRange
      : range && range[0] >= 0 && range[1] >= range[0] && range[1] < song.total ? range : undefined;
    this.loopRange = auditionBar === null ? loop : undefined;
    const usedTechniques = this.songTechniques(song);
    const [bgmBuf] = await Promise.all([
      song.hasAudio
        ? (practice.backingStems?.length
            ? this.loadMixedStems(song.name, practice.backingStems)
            : this.loadBgm(song.name, practice.backingStem))
        : null,
      this.preloadSamples(song.drums),
      ...usedTechniques.map(([drum, technique]) => this.loadSample(drum, "normal", technique)),
    ]);
    // Stop or another Start can supersede this one while audio is being decoded.
    if (gen !== this.playGeneration) return;
    if (practice.requireBacking && song.hasAudio && !bgmBuf) throw new Error("Backing audio could not be loaded");
    this.activeBackingBuffer = bgmBuf;

    const barCells = barCellCounts(song);
    const barStarts = computeBarStarts(song.total, song.bpm, song.barBpm || {}, song.ts, barCells);
    this.timeline = { cells: barCells, starts: barStarts };
    if (bgmBuf && this.canUsePitchPreservedMedia(ctx)) {
      const previewTimeline = backingTimeline(barStarts, barCells, song.sourceTempo, song.offsetMs);
      if (this.shouldPreservePitch(previewTimeline, this.rate)) {
        const { el } = this.ensureMediaElement(ctx);
        await this.waitForMediaMetadata(el);
        if (gen !== this.playGeneration) return;
      }
    }
    const insideLoop = !loop || (fromBar >= loop[0] && fromBar <= loop[1]);
    const bi = auditionBar ?? (loop && !insideLoop ? loop[0] : Math.max(0, Math.min(song.total - 1, fromBar)));
    const feel = song.grooveFeel ?? "straight";
    const width = barCells[bi];
    const part = auditionBar !== null && practice.loopCells;
    const loopCells = part && part[0] >= 0 && part[1] >= 1 && part[0] + part[1] <= width ? part : undefined;
    /** Loop ends on the current clock, so a tempo edit moves them with the music. */
    const loopEnds = (): [number, number] | undefined => {
      if (!loop || !this.timeline) return undefined;
      const { cells, starts } = this.timeline;
      const [first, last] = [starts[loop[0]], starts[loop[1] + 1]];
      if (!loopCells || cells[loop[0]] !== width) return [first, last];
      const at = (cell: number) => first + (last - first) * cellOffsetInBeats(cell, this.song?.grooveFeel ?? "straight") / (width / 4);
      return [at(loopCells[0]), at(loopCells[0] + loopCells[1])];
    };
    const from = loopCells ? loopCells[0] : auditionBar === null && insideLoop ? Math.max(0, Math.min(fromCell, barCells[bi] - 1)) : 0;
    const startSec = barStarts[bi] + (barStarts[bi + 1] - barStarts[bi]) *
      cellOffsetInBeats(from, feel) / (barCells[bi] / 4);

    practice.beforeStart?.();
    // Establish clocks strictly AFTER async decode completes
    this.startGridSec = startSec;
    this.lastScheduledSec = startSec - 0.001;
    const readyAt = ctx.currentTime + 0.04;
    const countIn = auditionBar === null ? Math.max(0, Math.min(4, Math.trunc(practice.countIn ?? 0))) : 0;
    const [beats] = meterAt(song, bi);
    const barDuration = (barStarts[bi + 1] - barStarts[bi]) / this.rate;
    this.startCtxTime = readyAt + countIn * barDuration;
    for (let beat = 0; beat < countIn * beats; beat++) {
      this.scheduleClick(ctx, readyAt + beat * barDuration / beats, beat % beats === 0, practice.clickLevel);
    }
    this.isPlaying = true;

    if (bgmBuf) {
      this.startBgmAt(ctx, bgmBuf, startSec, this.startCtxTime);
    }

    let loopPass = 0;
    const scheduleAhead = () => {
      if (!this.isPlaying || gen !== this.playGeneration || !this.song || !this.ctx || !this.timeline) return;
      this.syncMediaBgm(this.ctx);
      const elapsed = (this.ctx.currentTime - this.startCtxTime) * this.rate;
      const nowGrid = this.startGridSec + elapsed;
      const ends = loopEnds();
      const horizon = Math.min(nowGrid + 0.18 * this.rate, ends ? ends[1] - 1e-6 : Infinity);
      const s = this.song;
      const { cells, starts } = this.timeline;

      for (let bi = loop?.[0] ?? 0; bi <= (loop?.[1] ?? s.total - 1); bi++) {
        const bStart = starts[bi];
        const bEnd = starts[bi + 1];
        if (bEnd < this.lastScheduledSec || bStart > horizon) continue;
        const barDur = Math.max(0.01, bEnd - bStart);
        // Sixteenth cells are a quarter of a beat however long the bar is, so a 6/8 bar's
        // twelve cells fill its three quarter notes and its padding columns stay silent.
        const stepSec = barDur / cells[bi];
        const feel: GrooveFeel = s.grooveFeel === "shuffle-8" ? "shuffle-8" : "straight";
        const beatSec = barDur / (cells[bi] / 4);
        const [playBars, muteBars] = practice.gap ?? [1, 0];
        const practiceBar = bi - (loop?.[0] ?? 0) + (loop ? loopPass * (loop[1] - loop[0] + 1) : 0);
        if (practice.metronome && practiceBar % (playBars + muteBars) < playBars) {
          const [beats] = meterAt(s, bi);
          const subdivisions = practice.subdivisions ?? 1;
          for (let step = 0; step < beats * subdivisions; step++) {
            const gridTime = bStart + barDur * step / (beats * subdivisions);
            const beat = Math.floor(step / subdivisions);
            const accent = practice.accents?.[beat] ?? (beat === 0 ? 2 : 1);
            if (gridTime > this.lastScheduledSec && gridTime <= horizon) {
              const primary = step % subdivisions === 0;
              if (accent) this.scheduleClick(this.ctx, this.startCtxTime + (gridTime - this.startGridSec) / this.rate,
                primary && accent === 2, (practice.clickLevel ?? 1) * (primary ? 1 : 0.47));
            }
          }
        }

        for (let ci = 0; ci < cells[bi]; ci++) {
          const hitSec = bStart + cellOffsetInBeats(ci, feel) * beatSec;
          if (hitSec <= this.lastScheduledSec || hitSec > horizon) continue;
          const when = this.startCtxTime + (hitSec - this.startGridSec) / this.rate;
          const cellDurSec = Math.min(Math.max(0, bEnd - hitSec), cellStepBeats(ci, feel) * beatSec);
          const globalSub = bi * s.cellsPerBar + ci;
          s.drums.forEach((drum, di) => {
            const st = (s.grid[di]?.[globalSub] ?? CELL_OFF) as CellState;
            if (st !== CELL_OFF) {
              this.scheduleHitState(this.ctx!, drum, di, st, when, cellDurSec / this.rate, globalSub);
            }
          });
        }

        for (const tp of s.bars[bi]?.tuplets || []) {
          const r = tupletRangeOf(tp, s.cellsPerBar);
          if (!r || tp.count < 2) continue;
          for (const hit of tp.hits || []) {
            const hitSec = bStart + (r.start + (hit.slot * r.len) / tp.count) * stepSec;
            if (hitSec <= this.lastScheduledSec || hitSec > horizon) continue;
            const when = this.startCtxTime + (hitSec - this.startGridSec) / this.rate;
            const approxGlobal = bi * s.cellsPerBar + r.start;
            for (const [drum, kind] of Object.entries(hit.drums || {})) {
              if (this.only === "recording" || (this.strokeFilter && !this.strokeFilter(drum, tupletCellState(hit, drum)))) continue;
              const mul =
                getTupletHitVolumeMultiplier(kind) *
                dynamicsFactorAt(s.dynamics, approxGlobal, drum);
              if (kind === 1 && hit.graceDrums?.includes(drum)) {
                this.triggerDrum(this.ctx!, drum, Math.max(this.ctx!.currentTime, when - 0.028), mul * 0.45, "ghost");
                this.triggerDrum(this.ctx!, drum, when, mul, "normal");
                continue;
              }
              const layer: "normal" | "ghost" | "accent" =
                kind === 3 ? "accent" : kind === 2 ? "ghost" : "normal";
              this.triggerDrum(this.ctx!, drum, when, mul, layer);
            }
          }
        }
      }
      this.lastScheduledSec = Math.max(this.lastScheduledSec, horizon);
    };

    this.schedTimer = window.setInterval(scheduleAhead, 40);
    scheduleAhead();

    const tick = () => {
      if (!this.isPlaying || gen !== this.playGeneration || !this.ctx || !this.song || !this.timeline) return;
      const { cells: barCells, starts: barStarts } = this.timeline;
      const elapsed = (this.ctx.currentTime - this.startCtxTime) * this.rate;
      let gridSec = this.startGridSec + Math.max(0, elapsed);
      const ends = loopEnds();
      if (ends) {
        const [bStart, bEnd] = ends;
        if (gridSec >= bEnd) {
          if (practice.playOnce) {
            this.stop();
            practice.onEnd?.();
            return;
          }
          loopPass++;
          const ladder = auditionBar === null && practice.speedLadder;
          if (ladder && loopPass % ladder.every === 0 && this.rate < ladder.target) {
            this.rate = Math.min(ladder.target, this.rate + ladder.step);
          }
          this.startGridSec = bStart;
          this.lastScheduledSec = bStart - 0.001;
          this.startCtxTime = this.ctx.currentTime + 0.02;
          gridSec = bStart;
          if (bgmBuf) {
            this.startBgmAt(this.ctx, bgmBuf, bStart, this.startCtxTime);
          }
        }
      } else if (gridSec >= barStarts[barCells.length]) {
        this.stop();
        practice.onEnd?.();
        return;
      }
      const pos = playbackPosition(gridSec, barStarts, barCells, this.song.grooveFeel ?? "straight");
      const tickKey = `${pos.barIndex}:${pos.cellIndex}:${this.auditionBar ?? ""}`;
      if (tickKey !== this.lastTickKey) {
        this.lastTickKey = tickKey;
        this.onTick?.({
          playing: true,
          barIndex: pos.barIndex,
          cellIndex: pos.cellIndex,
          auditionBar: this.auditionBar,
        });
      }
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  stop(): void {
    const resetBar = this.loopRange?.[0] ?? 0;
    this.playGeneration += 1;
    this.isPlaying = false;
    this.auditionBar = null;
    this.loopRange = undefined;
    this.lastTickKey = "";
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.schedTimer !== null) {
      window.clearInterval(this.schedTimer);
      this.schedTimer = null;
    }
    this.stopBgmOnly();
    this.activeBackingBuffer = null;
    for (const src of Array.from(this.activeSources)) {
      try {
        src.stop();
      } catch {
        // already ended
      }
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    this.onTick?.({ playing: false, barIndex: resetBar, cellIndex: 0, auditionBar: null });
  }
}
