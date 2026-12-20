# Design: Persistent Stem Waveform Cache, Offset Switcher & Compact GrooveFeel Labels

## Backend (`scripts/omr_studio.py`)
- `_stem_waveforms_cache_path(name: str, bins_per_sec: int) -> Path`: `song_dir(name) / f"stem_waveforms_{bins_per_sec}.json"`.
- `_load_or_compute_stem_waveforms(name: str, bins_per_sec: int = 200) -> dict`:
  - Loads existing cache JSON if valid.
  - For each stem in `(*STEM_LABELS, "drums")`, checks `(str(wav.resolve()), stat.st_size, stat.st_mtime_ns)` against `meta[label]`. Reuses cached base64 + duration on match; recomputes `_compute_peak_envelope` only on cache miss or change.
  - Removes stale entries whose `.wav` no longer exists.
  - Atomically writes the JSON cache via temp file + `os.replace` whenever dirty and at least one stem exists.
- `@app.get("/api/stem-waveforms")` delegates directly to `_load_or_compute_stem_waveforms`.
- `_separate_stems_thread` eagerly calls `_load_or_compute_stem_waveforms(name, 200)` (wrapped in `try/except`) right before returning in `drums_only` mode and right after `marker.touch()` in full 6-stem mode.

## Frontend (`BackingOffsetModal.tsx`)
- Add `OffsetWaveformView = "all-drums" | "mix" | "drums" | DrumStemId` and state `selectedView`.
- Smart default `activeView`:
  - Honors valid `selectedView` when chosen by the user.
  - Prefers `"all-drums"` when per-drum stems exist.
  - When only `"drums"` exists, checks `envelopePeaks` in the current bar window; if silent (`max < 0.03`) and `mix` audio exists, defaults to `"mix"` so the waveform is never blank on silent intros.
  - Otherwise `"mix"`.
- Top-right slot:
  - When `!hasAnySeparatedStem && song.hasAudio`: keep `分离分鼓件波形` button.
  - When `hasAnySeparatedStem`: render `<WheelSelect id="offsetWaveformView">` listing `全部鼓件` (if per-drum), each separated drum stem, `鼓轨` (if present), and `原伴奏` (if audio present). If `!hasPerDrumStems && song.hasAudio`, show a compact `拆分6鼓件` / `Split 6 stems` button alongside it.
- Keep the per-drum chip legend visible when `hasPerDrumStems && activeView === "all-drums"`.
- Show a subtle hint when all visible lanes in the current bar window are nearly silent (`peak < 0.015`).

## Compact GrooveFeel Labels (`web/src/workbench/i18n/index.ts`)
- `feelStraight`: `{ zh: "直拍", en: "Straight" }`
- `feelShuffle8`: `{ zh: "Shuffle", en: "Shuffle" }`
