# Change: Per-Song Drum-Removed BGM Toggle Across All Transcription Modes

## Why
Drummers practicing or recording play-alongs want the original song's drum track muted out of the backing audio across **all** transcription modes (ADT, OMR, AI Vision, and imported scores with attached audio). Currently Demucs computes all 4 stems (`drums`, `bass`, `other`, `vocals`) and throws away the 3 non-drum stems, leaving only `drums.wav`.

## What Changes
1. **Generate & cache `no_drums.wav` in the same Demucs pass (`sidecar/src/drummer_adt/separate_drums.py`, `pipeline.py`).**
   - Add optional `no_drums_output_path` to `separate_drums(...)` that atomically writes the sum of all non-drum stems (`bass + other + vocals`) as 16-bit PCM WAV alongside `drums.wav` — zero extra inference cost.
   - `pipeline.py` always passes `no_drums_output_path=stems_dir / "no_drums.wav"` so every ADT import ships with minus-drums ready immediately.
2. **Backend stem & persistence APIs (`scripts/omr_studio.py`, `scripts/desktop_api.py`, `scripts/score_formats.py`).**
   - `_no_drums_wav_path(name)` resolves `music/<name>/no_drums.wav` or cached ADT dirs.
   - `POST /api/separate-stems` supports `{"stem": "no_drums"}` (as well as `"drums"` and full 6-stem), always generating both `drums.wav` and `no_drums.wav` whenever Demucs runs — works for **all** transcription modes as long as audio/video exists.
   - `GET /api/stem-status?name=...` includes `"no_drums"` when available; `GET /api/stem?name=...&stem=no_drums` streams it.
   - Persist per-song `removeDrumsFromBgm` (boolean, default `false`) in `annotated_grid.json` via `/api/save`, `/api/export`, and return it in `/api/song`.
   - `build_zip(..., remove_drums_bgm=None)` lazily encodes cached `no_drums.mp3` via ffmpeg and embeds it instead of the original `audio.mp3` when minus-drums is enabled and `no_drums.wav` exists (reporting `bgmSource: "no_drums" | "original"` and falling back safely if missing).
   - `/api/document`, `/api/convert`, `/api/export-file`, and `score_formats.export_score` forward explicit `bgm=no_drums|original` overrides across `dmo`, `zip`, `json`, and `compat.*`.
3. **Frontend toggle & end-to-end playback/preview/export wiring (`EditorToolbar.tsx`, `App.tsx`, `PerformanceModal.tsx`, `PerformanceVideo.tsx`, `client.ts`).**
   - Place `#removeBgmDrumsBtn` immediately after the BGM `<ChannelVolume>` slider in `EditorToolbar`.
   - When `no_drums` exists, clicking toggles `removeDrumsFromBgm` (immediately restarting playback from the active position if playing for instant A/B listening).
   - When `no_drums` does not exist yet and the song has audio, clicking triggers `POST /api/separate-stems { name, stem: "no_drums" }` and enables `removeDrumsFromBgm` once complete.
   - Workbench edit playback, `PerformanceModal` dynamic preview/recording, and `DMO`/`ZIP`/`JSON`/`compat` exports all follow `removeDrumsFromBgm`.

## Impact
- Affected code: `sidecar/src/drummer_adt/separate_drums.py`, `sidecar/src/drummer_adt/pipeline.py`, `scripts/omr_studio.py`, `scripts/desktop_api.py`, `scripts/score_formats.py`, `web/src/workbench/api/client.ts`, `web/src/workbench/components/EditorToolbar.tsx`, `web/src/workbench/components/modals/PerformanceModal.tsx`, `web/src/workbench/components/modals/PerformanceVideo.tsx`, `web/src/App.tsx`, and tests.
