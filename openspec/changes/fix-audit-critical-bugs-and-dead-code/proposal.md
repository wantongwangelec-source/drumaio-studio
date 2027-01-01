# Proposal: Critical Bug & Security Hardening + Safe Dead-Code Cleanup

## Context
Baseline commit `3cfaa03` was audited across all 145,377 LOC, producing 112 verified findings. The user asked us to use engineering judgment to fix real hidden bugs, harden security boundaries, and remove safely dead code without breaking existing product features.

## Scope
### Batch 1 — Critical/High Bug Fixes & Security Hardening (Zero Feature Loss)
- **Desktop security & runtime**:
  - Pin `type` in `configure_practice` and `control_workbench_view` so `args.type` cannot override `commandBus` actions or bypass policy checks.
  - Ignore renderer-supplied `payload.destination` in `diagnostics-export` IPC (always require native Save dialog).
  - Guard `workspace-ui.cjs` `setShortcut`/`removeShortcut` against `__proto__`/`constructor`/`prototype`, block `url(...)` CSS values, and serialize `commitSpec` with a write queue.
  - Fix `mcp-server.cjs` concurrent `start()` race.
  - Fix `rollback_ui_spec` minimum revision (`0` → `1`).
  - Use `detached` + `killProcessTree` in `agent-runtime.cjs` `cancelRun()`, and add an HTTP timeout to `runOpenAiCompatible`.
- **Frontend crashes, security & races**:
  - Move 5 `useMemo` hooks above `if (!isOpen)` in `AgentDock.tsx` (Rules of Hooks crash).
  - Fix side effects in `setSettings` updater and `handleNewChat` late-event resurrection in `AgentDock.tsx`.
  - Allowlist `SandboxedWidget` `postMessage` actions in `App.tsx` and block `url(...)` in `OverlayRenderer.tsx`.
  - Fix `handleCancelAnalyze` race in `WorkbenchModals.tsx`, song-switch races and missing `.catch()` handlers in `App.tsx`, stale/unmount races in `ScoreCheckPanel.tsx`, `barBpm["0"]` shift bug in `barlineShift.ts`, and `retime()`/`setDrumKit` bugs in `engine.ts`.
- **Backend & ADT sidecar bugs/security**:
  - Fix `ai_cli.py` missing `_find_cli_in_dirs` `NameError` and symlink escape on fallback `result.json` / `parsed_score.json`.
  - Fix `omr_studio.py` `rename_song` substring corruption, `/api/separate-stems` dotted-name truncation and permanent 409 lock after failure, `AUDIO_SEPARATOR_MODEL_DIR` typo, `_song_summary_signature` (`original_source.json` → `document_source.json`), `_csrf_guard` (`[::1]` and `Origin: null`), and POSIX subprocess group kill.
  - Fix `desktop_api.py` markdown fence stripping, technique pitch reverse lookup, unique temp export file, atomic `PENDING` pop-before-import, and atomic `song_media_excerpt` cache writes.
  - Fix `separate_drums.py` silence `NaN`, `transcribe_stem_first.py` `_suppress_simultaneous` chaining bug, `pipeline.py` `_band_rms` normalization, `omr_crops.py` unguarded hardcoded Windows Tesseract path, `musicxml_to_grid.py` ghost-overwrites-normal + `divisions<=0` + `.mxl` zip-bomb cap, `document.py` / `library_backup.py` real decompressed-byte caps, `fetch.py` URL scheme/hostname/redirect hardening, and `audio_check.py` simultaneous-hit collision drop.
  - Fix `tools/local-release.mjs` `latest.json` clobber on multi-platform draft uploads.

### Batch 2 — Safe Zero-Reference Dead-Code Removal (Zero Feature Loss)
- Remove unreferenced `legacy/` (18 files, 6,915 LOC).
- Remove obsolete pre-React standalone UI fallback (`scripts/omr_studio.html`, `scripts/omr_studio_{editor,notation,timeline}.js` + 3 tests, `scripts/desktop-{ui.js,theme.css,i18n.json}`) and fallback routes (503 if `build/web/index.html` missing).
- Remove dead modules/files: `TranscriptionChoiceModal.tsx`, `sidecar/src/drummer_adt/mert_features.py`, `scripts/omr_crops_check.py`, `scripts/export_gp5.py`, `scripts/export_midi.py` + legacy routes, `tools/benchmark_video_omr.py`.
- Remove dead helpers/fields: `resolveUiPatchCategory` unused fields, `agent-runtime.cjs` dead ternary, `pipeline._split_crash_by_centroid` & `HYBRID_SNARE_DENSITY_RATIO`, shadowed `omr_crops.ocr_number_above`, dead `pdfImportMode`/`videoImportMode` wiring.
- Prune unused translation keys in `drummerCopy.json` while keeping all 22 extra languages intact.

## Intentionally Deferred (Product Decisions Preserved)
- All 22 extra locales, all 10 CLI presets, AffrescoUI L1/L2, `lan_share.py`, GP2.21, MT3, `server.py` transport, and `SnapAny` are preserved until explicitly chosen to be cut.
