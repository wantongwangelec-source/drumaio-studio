# Verification: Local AI Agent, MCP, Skills, Live UI Overlay, Shuffle / Natural Spacing & ADT Quality

- **Web / TypeScript Build (`npm run build`)**: passed (`vite build` succeeded, exit code 0, 151 modules transformed).
- **Node & Vitest Suite (`npm test`)**:
  - Node test runner: **122 passed, 0 failed** (covering DMO conversion, Agent policy & runtime, ToolRegistry 29 tools, MCP HTTP & stdio bridge, UI spec overlay & safeMode, skills registry, portable updater, natural notation layout, and runtime sync/repair).
  - Vitest suite: **37 passed, 0 failed** across 4 test files (`uiOverlay.test.tsx` 15, `drummerShared.test.tsx` 9, `agentDock.test.tsx` 7, `workbench.test.tsx` 6).
- **Backend / Studio Python Suite (`uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`)**: **109 passed, 0 failed** (covering notation data/tuplet validation, shuffle `grooveFeel` preservation, `/api/capabilities` + `/api/fetch-url` + `/api/upload` route forwarding, Demucs CPU config `select_demucs_config`, OMR dense-fill `merge_sliver_bars`, ADT half-bar phase detector `_maybe_fix_half_bar_phase`, CPU default transcriber `_default_adt_transcriber`, and 11-row grid padding `_pad_grid_to_drums`).
- **Isolated First-Launch Electron Smoke Test (`DRUMAIO_SMOKE_EXIT=1`)**: passed with clean temporary `DRUMAIO_DATA_DIR`, confirming default SPA build availability (`spa: true`), local MCP HTTP server readiness (`mcpRunning: true`), and pre-first-launch state (`BRIDGE_EXISTS=False`) without touching user data or dev workspace caches.
- **Isolated Real-Media Re-Verification (`BV1rZ421K7zZ` / *Delusion:All*, `4/4`, `~145 BPM`)**:
  - `merge_sliver_bars` on the fragmented `f0155.png` coordinates (`sp=12.0`) coalesced 11 raw bar slices cleanly into 4 bars (`[(68, 398), (398, 777), (777, 1076), (1076, 1623)]`).
  - ADT CPU pipeline with `_default_adt_transcriber("cpu") == "adtof"` + `_maybe_fix_half_bar_phase` reduced transcription time after Demucs stem separation from `1192.57s` (`hybrid`) to `7.92s` (`adtof`), triggered `phase-fix` (`first_downbeat -> 1.647s (+0.828s)`), aligned `Kick` to Beat 1 (`cell 1`) and `Snare` to Beat 3 (`cell 9`), and output an 11-row `omr_grid.json` matching `DRUMS`.
- **Scope & Limitations**:
  - All media downloads and model caches during real-song tests were isolated outside source control (`DRUMAIO_DATA_DIR` / scratch directory).
  - Tag release multi-platform CI builds (`macos`/`linux`/`windows`) run on GitHub Actions upon tagging and were not triggered by local verification.
