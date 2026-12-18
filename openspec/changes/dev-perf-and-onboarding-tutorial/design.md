# Design: Dev Server / Workbench Responsiveness & Interactive Onboarding Tutorial

## 1. Dev Server & Interaction Latency Fixes
- **Vite Dev Server (`vite.config.ts`)**:
  - Create a persistent `http.Agent({ keepAlive: true, keepAliveMsecs: 30_000, maxSockets: 32 })` for the `/api` proxy to eliminate Windows loopback TCP handshake churn.
  - Pre-bundle heavy & barrel-exported dependencies via `optimizeDeps.include` (`react`, `react-dom`, `react-dom/client`, `lucide-react`, `vexflow`, and `@base-ui/react/*` subpaths) and warm up `./src/main.tsx` & `./src/App.tsx` via `server.warmup.clientFiles`.
  - Ignore backend/build/cache/dist/music/runtime/tests paths in `server.watch.ignored`.
- **Render Isolation (`web/src/App.tsx`, `BarCard.tsx`, `DrumGrid.tsx`, `GridCell.tsx`, `VexFlowStave.tsx`, `TopBar.tsx`, `LibrarySidebar.tsx`, `EditorToolbar.tsx`)**:
  - `dynamicsByBar` depends only on `[song?.dynamics, song?.total, song?.cellsPerBar]` and assigns the shared `EMPTY_DYNAMICS` constant to bars without dynamics. `BarCard` returns a shared `EMPTY_NOTATION_DYNAMICS` constant when `dynamics.length === 0`.
  - `openCellContextMenu` reads `marqueeRef.current`; `openBarContextMenu` and `pasteBarAt` read `copiedBarRef.current`. `songBarTiming` memoizes on timing fields rather than the full `song` object.
  - `barGrids` keeps a previous-grid fast path so unchanged drum rows skip per-cell comparisons and only changed bars slice new arrays.
  - `commandPaletteActions` short-circuits to a constant empty array when `!commandPaletteOpen`.
  - `SettingsModal` mounts only when `settingsTab !== null`.
  - `TopBar`, `LibrarySidebar`, and `EditorToolbar` are wrapped in `React.memo` with stabilized callbacks from `App.tsx`.
  - Home-screen LAN receive polling diffs key snapshot fields before calling `setLanReceiveStatus`.
  - `DrumGrid` removes `useState(false)` for `dragging` (using ref + `window` pointer listeners only during an active press) and passes stable indexed callbacks to `GridCell` (preserving full backwards compatibility for existing zero-arg `GridCellProps`), while only marking `isCurrentBeat` on active cells (`cs !== CELL_OFF`).
  - `VexFlowStave` uses `IntersectionObserver` (`rootMargin: "450px 0px"`) when available to engrave visible/nearby bars immediately and defer far off-screen bars until near-viewport, `cursorCell !== null`, or `beforeprint` (falling back to immediate engraving in jsdom/SSR).
- **Backend, Audio Engine & macOS Shell (`scripts/omr_studio.py`, `web/src/workbench/audio/engine.ts`, `desktop/main.cjs`)**:
  - Cache per-song metadata summaries in `/api/videos` keyed by file stat tuples `(mtime_ns, size)` across `annotated_grid.json`, `omr_grid.json`, `omr_manifest.json`, `document_studio.json`, `rows.json`, audio/video/pdf files.
  - Add `Cache-Control: public, max-age=86400` to immutable built-in kit sound responses (`variant=kit:*`) in `/api/sound`.
  - Cache `barCellCounts` and `computeBarStarts` per `song` reference inside `WorkbenchAudioEngine`'s 40ms `scheduleAhead` loop.
  - On macOS (`process.platform === "darwin"`), install a minimal `appMenu` + `editMenu` template when `Menu.buildFromTemplate` is available so `Cmd+C/V/X/A/Z` work inside inputs, while keeping `Menu.setApplicationMenu(null)` on Windows/Linux.

## 2. Interactive Step-by-Step Onboarding Tutorial
- **Persistence (`desktop/main.cjs`, `web/src/workbench/api/desktopBridge.ts`)**:
  - Add `onboardingCompleted?: boolean` to `DesktopPreferences`, persisted in `DRUMAIO_DATA_DIR/preferences.json` and mirrored in `localStorage` (`drumaio.onboardingCompleted = "1"`).
  - Auto-open the tutorial on startup **only** when `onboardingCompleted` is not `true` (first install / fresh user data dir). Never auto-open again after the user completes or skips it.
  - Never auto-open if `onboardingCompleted === true`; always allow manual replay via Help.
- **Help Entry Points (`TopBar.tsx`, `ShortcutsModal.tsx`, `App.tsx`)**:
  - Upgrade `#shortcutsBtn` in `TopBar` into a clear Help trigger (`? 帮助` / `? Help`, keeping `#shortcutsBtn`, `aria-label`, `title`, `.wb-btn-label`, and narrow-viewport icon collapse) that opens a crisp 2-item Help menu when `onStartTour` is provided:
    1. **新手引导教程 / Guided Tour** (starts step-by-step tutorial from step 1)
    2. **快捷操作说明 / Keyboard Shortcuts (`?`)** (opens `#shortcutsModal`)
  - Also expose a **Guided Tour** replay button inside `ShortcutsModal` and an action in `CommandPalette`.
- **7-Step Core Feature Walkthrough (`web/src/workbench/components/OnboardingTour.tsx`, `web/src/workbench/onboarding/steps.ts`)**:
  1. **Import & Create** (`.wb-import-hub-panel` / `#brandHome`): drag-and-drop DMO/MIDI/MusicXML/GP/PDF/audio/video, URL fetch, New Score, AI Transcribe. Advancing from Step 1 seamlessly loads an in-memory playable 2-bar **Starter Rock Groove** preview if no score is currently open (leaving any existing open user score untouched).
  2. **Drum Grid & Live VexFlow Notation** (`.wb-bar-card[data-bar="1"]`): click/double-click/right-click articulations, `Shift+Drag` tuplets/dynamics, live VexFlow stave. Interactive: user can click cells directly in Bar 1 during the step.
  3. **Playback, Meter, Tempo & Mix** (`.wb-toolbar-transport-row`): Space/Play, Beat Dots meter reflow, BPM/Rate, Shuffle feel, Drum/BGM volume & Offset. Interactive: user can press Play right away.
  4. **Views, Practice & Performance/PDF** (`.wb-action-ribbon`): 16th-Grid vs Natural Spacing vs Source comparison, Practice loop/metronome/ladder, Performance score/PDF/video.
  5. **Save, Multi-Format Export & LAN Share** (`.wb-ribbon-export`): lossless Save (`Ctrl+S`), Split Export (DMO/MIDI/MusicXML/GP5/GP7-8/JSON), LAN Share.
  6. **Library, Command Palette & Shortcuts** (`.wb-sidebar`): expands sidebar if collapsed; library filter & song right-click menu, `Ctrl+K` Command Palette, `?` Shortcuts.
  7. **Local AI Agent, MCP & Settings** (`#agentToggle` / `#desktopSettings`): AI Chat Agent + local CLI/MCP + UI Studio + Skills, 11 themes, Drum Kits, Backups & Updates, plus reminder that Help replays the tour anytime.
- **UX & Lifecycle**:
  - Non-modal spotlight (`role="region"`, `id="onboardingTour"`): 4-panel dimmed scrim leaving the target element clickable, crisp flat `2px` primary border highlight frame, responsive auto-positioned card (or centered fallback when target has no layout box).
  - Step indicator (`N / 7`), clickable step dots, **Skip**, **Back**, **Next / Finish**, `Escape` to skip/close.
  - On Skip or Finish: persists `onboardingCompleted: true`, stops any demo playback, and cleanly closes the in-memory starter demo score if it was opened by the tutorial (never touching real user scores).
