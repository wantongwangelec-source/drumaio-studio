import {
  CELL_OFF,
  canonicalizeDrumOrder,
  type BarSticking,
  type CellState,
  type PatternDynamics,
  type PatternTuplet,
  type TimeSignature,
} from "../../drummer-shared/types/pattern";
import { gridStride, validMeter } from "../../drummer-shared/domain/meter";

export type GrooveFeel = "straight" | "shuffle-8";

export interface VideoJobStatus {
  stage: string;
  pct: number;
  error?: string | null;
  paused?: boolean | null;
}

export interface LibrarySongItem {
  name: string;
  video?: string | null;
  hasVideo?: boolean;
  hasAudio?: boolean;
  hasPdf?: boolean;
  annotated?: boolean;
  processed?: boolean;
  canRestore?: boolean;
  source?: string | null;
  scoreTitle?: string | null;
  author?: string | null;
  scoreFormat?: string | null;
  reviewStatus?: string | null;
  trimToDrums?: boolean;
  bars?: number | null;
  updatedAt?: number | null;
  /** When recognition last replaced the score. */
  transcribedAt?: number | null;
  job?: VideoJobStatus | null;
}

export interface RhythmPack {
  id: string;
  name: string;
  description: string;
  chapters: Array<{ id: string; name: string; items: Array<{
    id: string;
    name: string;
    bars: number;
    bpm: number;
    timeSignature: TimeSignature;
  }> }>;
}

export interface LibraryRestorePreview {
  songs: string[];
  sampleCount: number;
  conflicts: string[];
  preferences: Record<string, unknown>;
}

import type { CellTechniques, DrumTechnique } from "../../drummer-shared/domain/techniques";
import type { LoopRange } from "../../drummer-shared/types/pattern";
import type { SourceTempo } from "../audio/sourceTimeline";
import type {
  AudioCheckResult, GrooveResult, MachineChange, ScoreCheckResult, SimplifyOption, SimplifyResult, SpectrogramResult, StickingResult, TimbreResult,
} from "../editor/scoreTools";
import type { Player } from "../editor/player";
import type {
  AgentCliPreset,
  AgentPublicSettings,
  AgentSettingsPatch,
  CliModelDiscoveryResult,
  DetectedLocalCli,
} from "../ui-overlay/types";

export interface AIAnalyzeCliOptions {
  provider?: "api" | "local-cli";
  cliPreset?: AgentCliPreset;
  cliCommand?: string;
  cliArgs?: string;
  cliModel?: string;
  cliEffort?: string;
}

export interface AICliStatusResponse {
  ok?: boolean;
  detected: DetectedLocalCli[];
  agentConfig: AgentPublicSettings;
}

export interface BarMeta {
  bar: number;
  imgBar: number;
  img?: boolean;
  mr?: number;
  ins?: boolean;
  copied?: boolean;
  rhythmBroken?: boolean;
  tuplets?: PatternTuplet[];
  cellTechniques?: CellTechniques;
  sticking?: BarSticking;
  /** Per-bar meter override `[beats, denominator]`; absent when the bar uses the score default. */
  meter?: TimeSignature;
}

/** Positions use editor bar numbers (one-based) and zero-based local cells. */
export interface ExpertChange {
  bar: number;
  cell: number;
  before: string[];
  after: string[];
  /** An optional playable substitute, never a claim that the kit played this note. */
  practice?: "tambourine" | "shaker" | "clap";
  accent?: true;
}
export type ExpertDecisions = Record<string, "applied" | "kept">;
export interface ExpertReview {
  changes: ExpertChange[];
  total: number;
  meter: TimeSignature;
  bpm: number;
  offsetMs: number;
  barBpm: Record<string, number>;
  grooveFeel: GrooveFeel;
}

export interface SongPayload {
  name: string;
  drums: string[];
  /** Original server drum row order so canonical UI reordering (China-first) saves losslessly. */
  storageDrums?: string[];
  grid: CellState[][];
  total: number;
  /**
   * Beats per bar of the default meter. Kept for the many call sites that only need the
   * count; `meter` is authoritative because it also carries the note value (6/8 vs 3/4).
   */
  ts: number;
  /** Default meter `[beats, denominator]`, e.g. `[6, 8]`. */
  meter: TimeSignature;
  /**
   * Layout stride: the widest bar's sixteenth-note cell count. Every bar occupies exactly this
   * many columns of `grid`; narrower bars end early and their remaining columns are padding.
   */
  cellsPerBar: number;
  bpm: number;
  offsetMs: number;
  sourceTempo?: SourceTempo;
  grooveFeel?: GrooveFeel;
  /** 1-based bar number string keys ("1", "2", ...) matching scripts/omr_studio.py */
  barBpm: Record<string, number>;
  bars: BarMeta[];
  dynamics: PatternDynamics[];
  systemBreaks: number[];
  /** Rehearsal marks by one-based bar, e.g. `{ "1": "A" }`. */
  sectionMarks?: Record<string, string>;
  /** Finished transcription layers, each with a fingerprint of its notes at that time. */
  layerReview?: Record<string, string>;
  /** Audio reports the user listened to and rejected. */
  audioReview?: Record<string, "kept" | "agent">;
  loopRange?: LoopRange;
  hasAudio: boolean;
  hasVideo: boolean;
  hasFullScore: boolean;
  source?: string;
  reviewStatus?: string;
  transcribedAt?: number | null;
  warnings: string[];
  expertReview?: ExpertReview;
  /** Changes the machine level made at import, relative to the raw transcription. */
  machineReview?: { changes: MachineChange[] };
  expertDecisions?: ExpertDecisions;
  trimToDrums?: boolean;
  removeDrumsFromBgm?: boolean;
  scoreTitle: string;
  subtitle: string;
  author: string;
}

export interface SongSavePayload {
  name: string;
  grid: CellState[][];
  total: number;
  bpm: number;
  offsetMs: number;
  sourceTempo?: SourceTempo | null;
  ts: number;
  /** Default meter `[beats, denominator]`. */
  meter: TimeSignature;
  grooveFeel?: GrooveFeel;
  barBpm: Record<string, number>;
  bars: Array<{
    imgBar: number;
    mr: number;
    ins: boolean;
    tuplets?: PatternTuplet[];
    cellTechniques: CellTechniques;
    sticking?: BarSticking;
    meter?: TimeSignature;
    rhythmBroken?: boolean;
  }>;
  dynamics: PatternDynamics[];
  scoreTitle: string;
  subtitle: string;
  author: string;
  systemBreaks: number[];
  sectionMarks: Record<string, string>;
  layerReview: Record<string, string>;
  audioReview: Record<string, "kept" | "agent">;
  loopRange?: LoopRange | null;
  warnings?: string[];
  expertDecisions?: ExpertDecisions;
  removeDrumsFromBgm?: boolean;
}

export interface LanOffer {
  id: string;
  name: string;
  sender: string;
  size: number;
}

export interface LanReceiveStatus {
  listening: boolean;
  deviceName?: string;
  port?: number;
  token?: string;
  state: "idle" | "offering" | "receiving" | "imported" | "error";
  offer: LanOffer | null;
  imported: { offerId: string; name: string; sender: string } | null;
  error: string | null;
}

export interface LanBroadcastPeer {
  id: string;
  name: string;
  status: "connecting" | "waiting" | "sending" | "done" | "rejected" | "error";
  error?: string;
}

export interface LanBroadcastStatus {
  jobId: string;
  state: "searching" | "sending" | "done" | "cancelled" | "failed";
  peers: LanBroadcastPeer[];
  sent: number;
  failed: number;
  error: string | null;
}

export interface SoundVariantEntry {
  id: string;
  origin: "builtin" | "user";
}

export interface StemStatusResponse {
  name?: string;
  stems: string[];
  complete?: boolean;
}

export interface StemWaveformsResponse {
  name?: string;
  binsPerSecond: number;
  duration: number;
  complete: boolean;
  stems: Record<string, string>;
}

export type AIAnalyzeStrategy = "auto" | "vision" | "suggest" | "agent";

export interface AISamplingMeta {
  mode: string;
  candidateFrames?: number;
  distinctFrames?: number;
  selectedFrames: number;
  maxFrames?: number;
  durationSec?: number;
  truncated?: boolean;
}

export interface AIAnalyzeResponse {
  ok: boolean;
  strategy?: "omr" | "omr_suggested" | "adt_suggested" | "vision" | "agent" | "adopted_parsed";
  name?: string;
  reason?: string;
  token?: string;
  bars?: number;
  bpm?: number;
  warnings?: string[];
  complete?: boolean;
  events?: number;
  sampling?: AISamplingMeta | null;
  hasAudio?: boolean;
}

export interface ScorePreviewResponse {
  ok: boolean;
  token: string;
  name: string;
  bars: number;
  bpm: number;
  ts: number;
  warnings?: string[];
}

function extractErrorMessage(data: unknown, status: number): string {
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (typeof obj.error === "string" && obj.error) return obj.error;
    if (typeof obj.err === "string" && obj.err) return obj.err;
    if (typeof obj.detail === "string" && obj.detail) return obj.detail;
    if (Array.isArray(obj.errors) && obj.errors.length > 0) {
      return obj.errors.map((e) => String(e)).join("; ");
    }
    if (Array.isArray(obj.detail) && obj.detail.length > 0) {
      return obj.detail
        .map((d) => (typeof d === "object" && d && "msg" in d ? String((d as { msg: unknown }).msg) : String(d)))
        .join("; ");
    }
  }
  return `HTTP ${status}`;
}

async function parseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(res.ok ? "Invalid JSON response from server" : `HTTP ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(extractErrorMessage(data, res.status));
  }
  if (data && typeof data === "object" && "ok" in data && (data as { ok: unknown }).ok === false) {
    throw new Error(extractErrorMessage(data, res.status));
  }
  return data as T;
}

async function getJson<T>(url: string): Promise<T> {
  return parseJson<T>(await fetch(url));
}

async function postJson<T>(url: string, body: unknown, options?: Pick<RequestInit, "keepalive">): Promise<T> {
  return parseJson<T>(
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      ...options,
    }),
  );
}

export function buildSavePayload(song: SongPayload): SongSavePayload {
  let grid = song.grid;
  if (song.storageDrums && song.storageDrums.length === song.drums.length) {
    const idxByDrum = new Map(song.drums.map((d, idx) => [d, idx]));
    grid = song.storageDrums.map((d, fallbackIdx) => {
      const i = idxByDrum.get(d);
      return song.grid[i !== undefined ? i : fallbackIdx] || [];
    });
  }
  return {
    name: song.name,
    grid,
    total: song.total,
    bpm: song.bpm,
    offsetMs: song.offsetMs,
    sourceTempo: song.sourceTempo ?? null,
    ts: song.ts,
    meter: song.meter,
    ...(song.grooveFeel ? { grooveFeel: song.grooveFeel } : {}),
    ...(song.removeDrumsFromBgm !== undefined ? { removeDrumsFromBgm: Boolean(song.removeDrumsFromBgm) } : {}),
    barBpm: song.barBpm,
    bars: song.bars.map((b) => ({
      imgBar: b.imgBar ?? 0,
      mr: b.mr && b.mr > 1 ? b.mr : 0,
      ins: Boolean(b.ins),
      ...(b.tuplets?.length ? { tuplets: b.tuplets } : {}),
      cellTechniques: b.cellTechniques ?? {},
      sticking: b.sticking ?? {},
      ...(b.meter ? { meter: b.meter } : {}),
      rhythmBroken: Boolean(b.rhythmBroken),
    })),
    dynamics: song.dynamics,
    scoreTitle: song.scoreTitle,
    subtitle: song.subtitle,
    author: song.author,
    systemBreaks: song.systemBreaks,
    sectionMarks: song.sectionMarks ?? {},
    layerReview: song.layerReview ?? {},
    audioReview: song.audioReview ?? {},
    loopRange: song.loopRange ?? null,
    warnings: song.warnings,
    ...(song.expertReview ? { expertDecisions: song.expertDecisions ?? {} } : {}),
  };
}

function readSongPayload(raw: Record<string, unknown>, name: string, metaHint?: LibrarySongItem | null): SongPayload {
  const tempo = (raw.tempo as Record<string, unknown> | undefined) || {};
  // The stored meter is authoritative; `ts` alone is the numerator of an x/4 meter (older docs).
  const storedMeter = tempo.timeSignature ?? raw.timeSignature;
  const meter: TimeSignature = validMeter(storedMeter) ? [storedMeter[0], storedMeter[1]] : [Number(tempo.ts || raw.ts || 4), 4];
  const ts = meter[0];
  const drums = (raw.drums as string[]) || [];
  const rawBars = (raw.bars as Array<Record<string, unknown>>) || [];
  const total = Number(raw.total || Math.max(1, rawBars.length));
  // The layout stride: the stored `cellsPerBar` if the server sent one, else the widest bar.
  const cpb = Number(raw.cellsPerBar || gridStride({ meter, bars: rawBars }));
  const bpm = Number(tempo.bpm || raw.bpm || 120);
  const offsetMs = Number(tempo.offsetMs ?? raw.offsetMs ?? 0);

  // FastAPI /api/song returns per-bar matrices in bars[i].grid ([drumIdx][cpb]).
  // Assemble the flat [drumIdx][total * cpb] grid, while also supporting top-level raw.grid.
  const toCell = (v: unknown): CellState =>
    typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 14 ? (v as CellState) : CELL_OFF;
  let grid: CellState[][];
  if (Array.isArray(raw.grid) && (raw.grid as unknown[]).length === drums.length) {
    grid = (raw.grid as unknown[][]).map((row) => row.map(toCell));
  } else {
    grid = drums.map(() => Array<CellState>(total * cpb).fill(CELL_OFF));
    for (let bi = 0; bi < total; bi++) {
      const bGrid = rawBars[bi]?.grid as unknown[][] | undefined;
      if (!Array.isArray(bGrid)) continue;
      for (let di = 0; di < drums.length; di++) {
        const row = bGrid[di];
        if (!Array.isArray(row)) continue;
        for (let c = 0; c < cpb; c++) {
          grid[di][bi * cpb + c] = toCell(row[c]);
        }
      }
    }
  }

  const bars: BarMeta[] = Array.from({ length: total }, (_, i) => {
    const b = rawBars[i] || {};
    return {
      bar: Number(b.bar || i + 1),
      imgBar: b.imgBar !== undefined ? Number(b.imgBar) : i + 1,
      img: Boolean(b.img ?? b.has_img),
      mr: Number(b.mr || 0),
      ins: Boolean(b.ins),
      copied: Boolean(b.copied),
      rhythmBroken: Boolean(b.rhythmBroken),
      tuplets: (b.tuplets as PatternTuplet[]) || [],
      cellTechniques: b.cellTechniques as CellTechniques | undefined,
      sticking: (b.sticking as BarSticking | undefined) && Object.keys(b.sticking as BarSticking).length
        ? (b.sticking as BarSticking)
        : undefined,
      ...(validMeter(b.meter) ? { meter: [b.meter[0], b.meter[1]] as TimeSignature } : {}),
    };
  });

  const source = (raw.source as string | undefined) || metaHint?.source || undefined;
  const hasAnyImg = bars.some((b) => b.img);
  const storageDrums = [...drums];
  const canonical = canonicalizeDrumOrder(drums, grid);

  return {
    name: String(raw.name || name),
    drums: canonical.drums,
    storageDrums,
    grid: canonical.grid,
    total,
    ts,
    meter,
    cellsPerBar: cpb,
    bpm,
    offsetMs,
    sourceTempo: (raw.sourceTempo as SourceTempo | null) ?? undefined,
    grooveFeel: raw.grooveFeel === "shuffle-8" ? "shuffle-8" : "straight",
    removeDrumsFromBgm: Boolean(raw.removeDrumsFromBgm),
    barBpm: (raw.barBpm as Record<string, number>) || {},
    bars,
    dynamics: (raw.dynamics as PatternDynamics[]) || [],
    systemBreaks: (raw.systemBreaks as number[]) || [],
    sectionMarks: (raw.sectionMarks as Record<string, string>) || {},
    layerReview: (raw.layerReview as Record<string, string>) || {},
    audioReview: (raw.audioReview as Record<string, "kept" | "agent">) || {},
    loopRange: Array.isArray(raw.loopRange) && raw.loopRange.length === 2 ? raw.loopRange as LoopRange : undefined,
    hasAudio: Boolean(raw.hasAudio ?? metaHint?.hasAudio),
    hasVideo: Boolean(raw.hasVideo ?? metaHint?.hasVideo),
    hasFullScore: Boolean(raw.hasFullScore ?? (source === "omr" || hasAnyImg)),
    source,
    reviewStatus: (raw.reviewStatus as string | undefined) || metaHint?.reviewStatus || undefined,
    warnings: (raw.warnings as string[]) || [],
    ...(source === "adt" && raw.expertReview ? {
      expertReview: raw.expertReview as ExpertReview,
      expertDecisions: (raw.expertDecisions as ExpertDecisions) ?? {},
    } : {}),
    ...(raw.machineReview ? { machineReview: raw.machineReview as { changes: MachineChange[] } } : {}),
    transcribedAt: typeof raw.transcribedAt === "number" ? raw.transcribedAt : null,
    trimToDrums: Boolean(raw.trimToDrums),
    scoreTitle: String(raw.scoreTitle || name),
    subtitle: String(raw.subtitle || ""),
    author: String(raw.author || ""),
  };
}

/** `previous` is the score that the last recognition replaced. */
export interface ScoreVersion { version: "before-arrange" | "arrange" | "before-detail" | "detail" | "previous"; savedAt: number }

/** The live document as the local score tools read it, including edits that are not saved yet. */
function scoreToolBody(song: SongPayload) {
  return { name: song.name, song: { ...buildSavePayload(song), drums: song.storageDrums ?? song.drums } };
}

export const studioApi = {
  checkScore: (song: SongPayload, player?: Player) =>
    postJson<ScoreCheckResult>("/api/score-tools/check", { ...scoreToolBody(song), player }),
  compareTimbre: (song: SongPayload, startBar?: number, endBar?: number) =>
    postJson<TimbreResult>("/api/score-tools/timbre", { ...scoreToolBody(song), startBar, endBar }),
  matchGroove: (song: SongPayload, startBar: number, endBar: number, lang: string) =>
    postJson<GrooveResult>("/api/score-tools/groove", { ...scoreToolBody(song), startBar, endBar, lang }),
  barEvidence: (song: SongPayload, startBar: number, endBar: number) =>
    postJson<Record<string, unknown>>("/api/score-tools/evidence", { ...scoreToolBody(song), startBar, endBar }),
  listVersions: async (name: string) =>
    (await getJson<{ versions: ScoreVersion[] }>(`/api/versions?name=${encodeURIComponent(name)}`)).versions ?? [],
  changeVersion: (name: string, action: "save" | "restore", version: ScoreVersion["version"]) =>
    postJson<{ ok: boolean }>("/api/versions", { name, action, version }),
  swapPreviousScore: (name: string) => postJson<{ ok: boolean }>("/api/swap-previous-score", { name }),
  spectrogram: (song: SongPayload, startBar: number, endBar: number, stem: string) =>
    postJson<SpectrogramResult>("/api/score-tools/spectrogram", { ...scoreToolBody(song), startBar, endBar, stem }),
  checkScoreAudio: (song: SongPayload) => postJson<AudioCheckResult>("/api/score-tools/audio", scoreToolBody(song)),
  suggestSticking: (song: SongPayload, startBar: number, endBar: number, player?: Player) =>
    postJson<StickingResult>("/api/score-tools/sticking", { ...scoreToolBody(song), startBar, endBar, player }),
  simplifyScore: (song: SongPayload, options: SimplifyOption[], player?: Player) =>
    postJson<SimplifyResult>("/api/score-tools/simplify", { ...scoreToolBody(song), options, player }),

  libraryBackupUrl: (preferences: Record<string, unknown>) =>
    `/api/library-backup?preferences=${encodeURIComponent(JSON.stringify(preferences))}`,

  async restoreLibrary(file: File, preview: boolean) {
    const body = new FormData();
    body.set("file", file);
    return parseJson<LibraryRestorePreview>(await fetch(`/api/library-restore?preview=${preview}`, { method: "POST", body }));
  },

  listRhythmPacks: async (lang: string) => parseJson<RhythmPack[]>(await fetch(`/api/rhythm-packs?lang=${encodeURIComponent(lang)}`)),

  async previewRhythm(id: string, lang: string): Promise<SongPayload> {
    const query = new URLSearchParams({ id, lang });
    const raw = await parseJson<Record<string, unknown>>(await fetch(`/api/rhythm-preview?${query}`));
    return readSongPayload(raw, String(raw.scoreTitle || id));
  },

  createDraft: (payload: { name: string; bars: number; meter: TimeSignature; lang: string; rhythmId?: string }) =>
    postJson<{ ok: boolean; name: string }>("/api/draft", payload),

  async listVideos(): Promise<LibrarySongItem[]> {
    const res = await fetch("/api/videos");
    const data = await parseJson<LibrarySongItem[] | { videos: LibrarySongItem[] }>(res);
    const list = Array.isArray(data) ? data : data.videos || [];
    return list.map((item) => ({
      ...item,
      hasVideo: Boolean(item.hasVideo ?? (item as unknown as Record<string, unknown>).has_video),
      hasAudio: Boolean(item.hasAudio ?? (item as unknown as Record<string, unknown>).has_audio),
      annotated: Boolean(item.annotated ?? (item as unknown as Record<string, unknown>).has_annotated),
    }));
  },

  async loadSong(name: string, metaHint?: LibrarySongItem | null): Promise<SongPayload> {
    const res = await fetch(`/api/song?name=${encodeURIComponent(name)}`);
    const raw = await parseJson<Record<string, unknown>>(res);
    return readSongPayload(raw, name, metaHint);
  },

  async saveSong(payload: SongSavePayload): Promise<{ ok: boolean }> {
    const res = await fetch("/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async exportSong(payload: SongSavePayload): Promise<{ ok: boolean; path?: string; info?: Record<string, unknown> }> {
    const res = await fetch("/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async fetchVideoUrl(
    url: string,
    name: string,
    route: "auto" | "omr" | "adt" = "auto",
    step = 8,
  ): Promise<{ ok: boolean; name?: string; route?: string }> {
    const res = await fetch("/api/fetch-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, name, route, step }),
    });
    return parseJson(res);
  },

  async uploadMedia(
    file: File,
    step: number,
    route: "auto" | "omr" | "adt" = "auto",
    options?: AbortSignal | { signal?: AbortSignal; name?: string; replace?: boolean },
  ): Promise<{ ok: boolean; name: string; route?: string }> {
    const opts = options instanceof AbortSignal ? { signal: options } : (options ?? {});
    const form = new FormData();
    form.append("file", file);
    form.append("step", String(step));
    form.append("route", route);
    if (opts.name && opts.name.trim()) form.append("name", opts.name.trim());
    if (opts.replace) form.append("replace", "true");
    const res = await fetch("/api/upload", { method: "POST", body: form, signal: opts.signal });
    return parseJson(res);
  },

  async cancelJob(name: string): Promise<{ ok: boolean; cancelled: boolean; name: string }> {
    return postJson("/api/cancel-job", { name });
  },

  async processVideo(
    name: string,
    step: number,
    route: "auto" | "omr" | "adt",
    trimToDrums?: boolean,
  ): Promise<{ ok: boolean; name: string; route: string }> {
    const res = await fetch("/api/process", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        step,
        ...(route !== "auto" ? { route } : {}),
        ...(typeof trimToDrums === "boolean" ? { trimToDrums } : {}),
      }),
    });
    return parseJson(res);
  },

  async autoTempoMap(
    name: string,
    apply = true,
  ): Promise<{
    ok: boolean;
    name: string;
    applied: boolean;
    barBpm: Record<string, number>;
    segments: Array<{ startBar: number; endBar: number; bpm: number }>;
    beforeMaxDriftMs: number;
    beforeMedianDriftMs: number;
    afterMaxDriftMs: number;
    afterMedianDriftMs: number;
    coveredBars: number;
  }> {
    const res = await fetch("/api/auto-tempo-map", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, apply }),
    });
    return parseJson(res);
  },

  async importScore(file: File, name = ""): Promise<{ ok: boolean; name: string; warnings?: string[] }> {
    const form = new FormData();
    form.append("file", file);
    if (name) form.append("name", name);
    const res = await fetch("/api/import-score", { method: "POST", body: form });
    return parseJson(res);
  },

  async previewReplaceScore(name: string, file: File): Promise<ScorePreviewResponse> {
    const form = new FormData();
    form.append("file", file);
    form.append("name", name);
    form.append("preview", "true");
    const res = await fetch("/api/import-score", { method: "POST", body: form });
    return parseJson(res);
  },

  async confirmReplaceScore(name: string, token: string): Promise<{ ok: boolean; name: string; warnings?: string[] }> {
    const res = await fetch("/api/replace-score", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, token }),
    });
    return parseJson(res);
  },

  async uploadAudio(name: string, file: File, replace: boolean): Promise<{ ok: boolean }> {
    const form = new FormData();
    form.append("file", file);
    form.append("name", name);
    form.append("replace", String(Boolean(replace)));
    const res = await fetch("/api/upload-audio", { method: "POST", body: form });
    return parseJson(res);
  },

  async renameSong(
    oldName: string,
    newName: string,
    author?: string,
  ): Promise<{ ok: boolean; new: string; author?: string | null }> {
    const payload: Record<string, string> = { old: oldName, new: newName };
    if (author !== undefined) payload.author = author;
    const res = await fetch("/api/rename", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async deleteSong(name: string): Promise<{ ok: boolean }> {
    const res = await fetch("/api/delete-song", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    return parseJson(res);
  },

  async restoreOriginal(name: string): Promise<{ ok: boolean }> {
    const res = await fetch("/api/delete-annotated", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    return parseJson(res);
  },

  async detectTempo(name: string): Promise<{ bpm: number; offsetMs?: number; ts?: number }> {
    const res = await fetch(`/api/detect-tempo?name=${encodeURIComponent(name)}`);
    return parseJson(res);
  },

  async fetchConsensus(name: string): Promise<{
    suggestions?: Array<{ bar: number; drum: string; cell: number; action: "add" | "drop" }>;
    contested?: Array<{ bar: number; drum: string; cell: number }>;
  }> {
    const res = await fetch(`/api/consensus?name=${encodeURIComponent(name)}`);
    if (!res.ok) return {};
    return res.json().catch(() => ({}));
  },

  async stemStatus(name: string): Promise<StemStatusResponse> {
    const res = await fetch(`/api/stem-status?name=${encodeURIComponent(name)}`);
    if (!res.ok) return { stems: [] };
    return res.json().catch(() => ({ stems: [] }));
  },

  async jobStatus(name: string): Promise<VideoJobStatus & { done?: boolean; running?: boolean }> {
    const res = await fetch(`/api/status?name=${encodeURIComponent(name)}`);
    return parseJson(res);
  },

  async stemWaveforms(name: string, rate = 200): Promise<StemWaveformsResponse | null> {
    const res = await fetch(`/api/stem-waveforms?name=${encodeURIComponent(name)}&rate=${encodeURIComponent(rate)}`);
    if (!res.ok) return null;
    return res.json().catch(() => null);
  },

  async separateStems(name: string, stem?: "drums" | "no_drums"): Promise<{ ok: boolean; cached?: boolean }> {
    const res = await fetch("/api/separate-stems", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, ...(stem ? { stem } : {}) }),
    });
    return parseJson(res);
  },

  async listSounds(): Promise<Record<string, SoundVariantEntry[]>> {
    const { sounds } = await this.listSoundCatalog();
    return sounds;
  },

  async listSoundCatalog(): Promise<{ sounds: Record<string, SoundVariantEntry[]>; kits: string[] }> {
    const res = await fetch("/api/sounds");
    if (!res.ok) return { sounds: {}, kits: [] };
    const data = await res.json().catch(() => ({}));
    return {
      sounds: (data.sounds as Record<string, SoundVariantEntry[]>) || {},
      kits: Array.isArray(data.kits) ? (data.kits as string[]) : [],
    };
  },

  async uploadSound(drum: string, file: File): Promise<{ ok: boolean; drum: string; variant: string }> {
    const form = new FormData();
    form.append("drum", drum);
    form.append("file", file);
    const res = await fetch("/api/sound-upload", { method: "POST", body: form });
    return parseJson(res);
  },

  async getAICliStatus(): Promise<AICliStatusResponse> {
    return getJson<AICliStatusResponse>("/api/ai/cli-status");
  },

  async getAICliModels(
    preset: string,
    command = "",
    refresh = false,
  ): Promise<CliModelDiscoveryResult> {
    const params = new URLSearchParams({ preset });
    if (command.trim()) params.set("command", command.trim());
    if (refresh) params.set("refresh", "1");
    return getJson<CliModelDiscoveryResult>(`/api/ai/cli-models?${params.toString()}`);
  },

  async saveAICliConfig(
    patch: Pick<AgentSettingsPatch, "provider" | "cliPreset" | "cliCommand" | "cliArgs" | "cliModel" | "cliEffort">,
  ): Promise<AICliStatusResponse> {
    return postJson<AICliStatusResponse>("/api/ai/cli-config", patch);
  },

  async analyzeAI(
    file: File,
    endpoint: string,
    model: string,
    key: string,
    name?: string,
    strategy?: AIAnalyzeStrategy,
    options?: { signal?: AbortSignal; forceVision?: boolean } & AIAnalyzeCliOptions,
  ): Promise<AIAnalyzeResponse> {
    const form = new FormData();
    form.append("file", file);
    form.append("endpoint", endpoint);
    form.append("model", model);
    form.append("key", key);
    if (name && name.trim()) form.append("name", name.trim());
    const effectiveStrategy = options?.forceVision ? "vision" : strategy;
    if (effectiveStrategy) form.append("strategy", effectiveStrategy);
    if (options?.provider === "local-cli") {
      form.append("provider", "local-cli");
      if (options.cliPreset) form.append("cli_preset", options.cliPreset);
      if (options.cliCommand !== undefined) form.append("cli_command", options.cliCommand);
      if (options.cliArgs !== undefined) form.append("cli_args", options.cliArgs);
      if (options.cliModel !== undefined) form.append("cli_model", options.cliModel);
      if (options.cliEffort !== undefined) form.append("cli_effort", options.cliEffort);
    }
    const res = await fetch("/api/ai/analyze", { method: "POST", body: form, signal: options?.signal });
    return parseJson(res);
  },

  async analyzeExistingPdfAI(
    sourceSong: string,
    endpoint: string,
    model: string,
    key: string,
    name?: string,
    options?: { signal?: AbortSignal; forceVision?: boolean; strategy?: AIAnalyzeStrategy } & AIAnalyzeCliOptions,
  ): Promise<AIAnalyzeResponse> {
    const form = new FormData();
    form.append("source_song", sourceSong);
    form.append("endpoint", endpoint);
    form.append("model", model);
    form.append("key", key);
    if (name && name.trim()) form.append("name", name.trim());
    const effectiveStrategy = options?.forceVision ? "vision" : options?.strategy;
    if (effectiveStrategy) form.append("strategy", effectiveStrategy);
    if (options?.provider === "local-cli") {
      form.append("provider", "local-cli");
      if (options.cliPreset) form.append("cli_preset", options.cliPreset);
      if (options.cliCommand !== undefined) form.append("cli_command", options.cliCommand);
      if (options.cliArgs !== undefined) form.append("cli_args", options.cliArgs);
      if (options.cliModel !== undefined) form.append("cli_model", options.cliModel);
      if (options.cliEffort !== undefined) form.append("cli_effort", options.cliEffort);
    }
    const res = await fetch("/api/ai/analyze", { method: "POST", body: form, signal: options?.signal });
    return parseJson(res);
  },

  async analyzeExistingSourceAI(
    sourceSong: string,
    endpoint: string,
    model: string,
    key: string,
    name?: string,
    options?: { signal?: AbortSignal; forceVision?: boolean; strategy?: AIAnalyzeStrategy } & AIAnalyzeCliOptions,
  ): Promise<AIAnalyzeResponse> {
    return studioApi.analyzeExistingPdfAI(sourceSong, endpoint, model, key, name, options);
  },

  async importAICandidate(name: string, token: string, replace = false): Promise<{ ok: boolean; name: string }> {
    const payload: Record<string, unknown> = { name, token };
    if (replace) payload.replace = true;
    const res = await fetch("/api/ai/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return parseJson(res);
  },

  async convertDownload(
    name: string,
    format: string,
    opts?: { expandShuffle?: boolean; bgm?: "no_drums" | "original" },
  ): Promise<{ blob: Blob; filename: string }> {
    const expandQuery = opts?.expandShuffle ? "&expandShuffle=1" : "";
    const bgmQuery = opts?.bgm ? `&bgm=${encodeURIComponent(opts.bgm)}` : "";
    const res = await fetch(
      `/api/convert?name=${encodeURIComponent(name)}&format=${encodeURIComponent(format)}${expandQuery}${bgmQuery}`,
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(extractErrorMessage(err, res.status));
    }
    const cd = res.headers.get("content-disposition") || "";
    const match = cd.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
    const filename = match ? decodeURIComponent(match[1] || match[2]) : `${name}.${format}`;
    return { blob: await res.blob(), filename };
  },

  lanReceiveStart: () =>
    postJson<LanReceiveStatus>("/api/lan/receive/start", {}),

  lanReceiveStop: () =>
    postJson<{ listening: boolean }>("/api/lan/receive/stop", {}, { keepalive: true }),

  lanReceiveStatus: () =>
    getJson<LanReceiveStatus>("/api/lan/receive/status"),

  lanReceiveRespond: (offerId: string, accept: boolean) =>
    postJson<{ ok: boolean }>("/api/lan/receive/respond", { offerId, accept }),

  lanBroadcastStart: (name: string, opts?: { expandShuffle?: boolean }) =>
    postJson<LanBroadcastStatus>(
      "/api/lan/broadcast/start",
      opts?.expandShuffle ? { name, expandShuffle: true } : { name },
    ),

  lanBroadcastStatus: (jobId: string) =>
    getJson<LanBroadcastStatus>(`/api/lan/broadcast/status?jobId=${encodeURIComponent(jobId)}`),

  lanBroadcastCancel: (jobId: string) =>
    postJson<{ ok: boolean }>("/api/lan/broadcast/cancel", { jobId }, { keepalive: true }),

  barImgUrl: (name: string, imgBar: number) =>
    `/api/img?name=${encodeURIComponent(name)}&bar=${imgBar}`,
  fullScoreUrl: (name: string) =>
    `/api/fullscore?name=${encodeURIComponent(name)}`,
  audioUrl: (name: string) =>
    `/api/audio?name=${encodeURIComponent(name)}`,
  videoUrl: (name: string) =>
    `/api/video?name=${encodeURIComponent(name)}`,
  stemUrl: (name: string, stem: string) =>
    `/api/stem?name=${encodeURIComponent(name)}&stem=${encodeURIComponent(stem)}`,
  soundUrl: (drum: string, variant = "", layer: "normal" | "ghost" | "accent" = "normal", technique?: DrumTechnique) =>
    `/api/sound?drum=${encodeURIComponent(drum)}&variant=${encodeURIComponent(variant)}${
      variant.startsWith("kit:") ? `&layer=${encodeURIComponent(layer)}` : ""
    }${technique ? `&technique=${encodeURIComponent(technique)}` : ""}`,
};
