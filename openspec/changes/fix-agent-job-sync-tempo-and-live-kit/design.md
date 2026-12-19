# Design: Live Kit Switching, Agent Job Sync & Naming, and Section Tempo Alignment

## 1. Live Drum Sound Switching (`web/src/workbench/audio/engine.ts`)
- Cache key format `${drum}::${variant}::${technique ?? layer}` already isolates kits, variants, layers, and techniques. Clearing the entire `Map` on `setDrumKit` / `setVariants` was both unnecessary and destructive during playback.
- Add `private loadingSamples = new Map<string, Promise<AudioBuffer | null>>()` to coalesce concurrent fetches/decodes for the same cache key.
- Add `private lastDecodedBuffer = new Map<string, AudioBuffer>()` updated whenever `loadSample` decodes a real buffer.
- Add `private activeSongTechniques(): Array<[string, DrumTechnique]>` and `private preloadActiveSongSamples(): void` called by `setDrumKit`, `setVariants`, and `setSoundVariant` whenever `this.song` is loaded (and `this.ctx` exists or playback is active).
- In `setSoundVariant(drum, variant)`: evict only keys matching `${drum}::${activeVariant}::` (preserving all other drums and kits so uploaded same-name replacements still refresh) and immediately preload `normal`, `ghost`, `accent`, and active techniques for `drum`.
- In `triggerDrum`: look up `cacheKey` -> `normalKey`; if missing, kick off `void this.loadSample(drum, layer, technique)` and fall back to `this.lastDecodedBuffer.get(drum)` before ever falling back to `ctx.createOscillator()`.

## 2. Agent Job Visibility, Patience & Library Refresh
- **Backend (`/api/song`)**: Before `load_grid(name)`, check if `omr_grid.json` / `annotated_grid.json` is absent while `JOBS.get(name)` is actively running (`pct < 100 and not error`). If so, return `409` with `{"ok": False, "err": "processing", "processing": True, "job": job}` (or `404` when song does not exist at all, instead of `500`).
- **Backend (`/api/status`)**: Keep synchronous fast response, plus optional `wait` query parameter (`0..30` seconds) that polls `JOBS.get(name)` internally (every 0.25s) until `stage`/`pct`/`error` changes from `(since_stage, since_pct)` or job finishes (`pct >= 100` or `error`), making MCP `get_job_status` fast and low-chatter without external sleep/shell commands.
- **Main Process & Renderer**: Pass `notifyLibraryChanged(payload)` into `createToolRegistry` from `desktop/main.cjs`. Call it after `fetch_video_url` (`{ jobName: res.name, action: 'fetch' }`), `process_video` (`{ jobName: name, action: 'process' }`), `rename_song`, `delete_song`, and `align_song_tempo` (`{ reloadedSongName: name }`).
- **Renderer (`App.tsx`)**: Extend `onLibraryChanged` handler to call `refreshLibrary()`, set `trackedImportName(info.jobName)` when `info.jobName` is present (automatically activating the existing 1s poll + sidebar progress bar + completion refresh), and softly reload the active song when `info.reloadedSongName === songRef.current?.name` and `!dirty`.

## 3. Automatic Video Title Resolution
- In `scripts/studio/fetch.py`: add `is_raw_video_id(name)` (matches raw `BV...`, `av...`, or bare URL/video IDs) and `resolve_video_title(url, platform=None, root=None)`:
  - For Bilibili: query `BILI_VIEW_API` (`data.title`, plus page `part` if `?p=N` > 1).
  - For YouTube: query `https://www.youtube.com/oembed?url=...&format=json` (`title`, fast HTTP without spawning yt-dlp), falling back to `yt-dlp --no-playlist --print title`.
  - Sanitize with `safe_song_name`, trim excessive length (<= 80 chars), and strip trailing platform noise (`_哔哩哔哩_bilibili`).
- In `/api/fetch-url`: if `name` is omitted or `is_raw_video_id(name)` (unless `keepRawName=True`), resolve the real video title (falling back gracefully to the video ID or timestamp if network metadata fails) and deduplicate collisions (`Title (2)`, `Title (3)`).
- In `tool-registry.cjs`: make `name` optional in `fetch_video_url`, document auto-resolution and prefer clean song names over raw video IDs.

## 4. Piecewise-Linear Section Tempo Alignment (`scripts/studio/tempo_map.py`)
- Input: `downbeats: list[float]`, `total: int`, `base_bpm: float`, `first_bar: int = 1`, `numerator: int = 4`, `anchor_sec: float | None = None`.
- Step 1: Align `downbeats` to 1-based score bars starting at `first_bar` using `anchor_sec` (snapping to the nearest downbeat within half a bar).
- Step 2: Clean isolated missed/extra downbeat spikes via local ±3-bar median validation (replacing isolated outliers by linear interpolation or splitting).
- Step 3: Measure cumulative drift of a constant `base_bpm` timeline from `first_bar` across all covered bars.
  - **Steady click-track guard**: If `max_abs_drift_sec <= 0.14` (140 ms) AND no sustained 4-bar run deviates by `>= max(4.0, 0.04 * base_bpm)`, return `{}` so click-track songs keep zero `barBpm` clutter.
- Step 4: Optimal piecewise-linear DP partitioning over aligned bars `[0..M]` with `min_seg_bars = 4` (and `penalty = 0.025` sec² per segment boundary, balancing accuracy vs parsimony).
  - For each segment `[s, e]`, compute phase-closed BPM: `bpm_k = round(60 * numerator * (e - s) / (t_target_end - t_sim), 1)` clamped to `[30.0, 300.0]`, advancing `t_sim += (e - s) * 60 * numerator / bpm_k`.
  - Merge adjacent segments whose rounded BPMs match (within `0.15 BPM`).
  - Emit sparse `barBpm` map `{str(bar_1based): bpm}` for every bar whose segment BPM differs from `round(base_bpm, 1)` (only emitting the bars in segments that deviate, or every bar in non-base segments matching Studio's `barBpm` per-bar override schema!).
  - Wait — verify how `computeBarStarts` and `BarCard` interpret `barBpm`:
    - `computeBarStarts` looks up `barBpm[String(bar + 1)] ?? baseBpm` **per individual bar** (it is a per-bar override map, NOT sticky/carried forward!).
    - And how does `BarCard` / `vexflowRenderer` display BPM markers? Let's verify so we don't accidentally clutter every single bar with repeated `♩=115.8` badges if `BarCard` prints a badge on every bar in `barBpm`! (Check `App.tsx` / `BarCard.tsx` / `vexflowRenderer.ts` before finalizing display!).
- Step 5: Wire into OMR `run_pipeline`, ADT `run_adt_pipeline` (fallback/enhancement when ADT's own `_compute_bar_bpm_overrides` returns `{}` despite large cumulative drift), `/api/auto-tempo-map`, MCP `align_song_tempo`, and `BackingOffsetModal`.
