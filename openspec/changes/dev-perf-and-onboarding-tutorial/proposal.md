# Proposal: Dev Server / Workbench Responsiveness & Interactive Step-by-Step Onboarding Tutorial

## Problem / Motivation
1. **Dev Server & Workbench Interaction Latency (especially on Windows)**:
   - Editing a single note cell in `App.tsx` triggers `dynamicsByBar` (`useMemo(..., [song])`), which allocates fresh `[]` arrays for every bar in the score. That breaks `React.memo(BarCard)`, `React.memo(VexFlowStave)`, and `React.memo(DrumGrid)` across every bar simultaneously — causing every bar's VexFlow SVG and all 192 `GridCell`s per bar to re-render on every single click (doubled in Vite dev server's `React.StrictMode`).
   - `openCellContextMenu` depends on `marquee` and `openBarContextMenu`/`pasteBarAt` depend on `copiedBar`, causing full-score `BarCard` re-renders during marquee drags and bar copy operations.
   - `DrumGrid.tsx` toggles React state `dragging` (`setDragging(true)` / `setDragging(false)`) on every plain `pointerDown`/`pointerUp` and allocates 6 inline closures per `GridCell` (1,152 closures per bar), completely defeating `React.memo(GridCell)`.
   - Opening a long multi-bar score synchronously engraves every bar's `VexFlowStave` on the main thread, even bars far below the fold.
   - Closed modals/palettes (`SettingsModal`, `commandPaletteActions`) reconcile and rebuild on every selection/playback tick, and home-screen LAN polling calls `setLanReceiveStatus` every 900ms even when the snapshot is unchanged.
   - `vite.config.ts` does not pass a persistent keep-alive `http.Agent` to its `/api` proxy (causing per-request loopback TCP socket churn on Windows), does not pre-bundle/warm heavy deps (`lucide-react`, `vexflow`, `@base-ui/react/*`), and does not ignore backend/cache directories in `server.watch`.
   - `scripts/omr_studio.py`'s `/api/videos` re-reads and JSON-parses every song's files on every library refresh/save, and immutable built-in kit samples (`/api/sound?variant=kit:*`) lack cache headers.
   - On macOS, calling `Menu.setApplicationMenu(null)` disables native `Cmd+C/V/X/A` clipboard roles inside `<input>` and `<textarea>` elements.

2. **First-Run Interactive Onboarding Tutorial**:
   - New users launching Drumaio Studio for the first time land on an empty Home hub with rich features (import/OMR/ADT/AI, interactive drum grid + live VexFlow notation, playback/meter/BPM/mix, views/practice/performance print, multi-format export & LAN share, library/command palette, local AI Agent/MCP/settings) that are not introduced in a connected workflow.
   - Users need a step-by-step interactive onboarding tutorial that connects these core features end-to-end, supports stepping forward/back/jumping and skipping at any time, and appears **only on first install** (persisted via `onboardingCompleted` in desktop preferences + `localStorage`) or **when the user manually clicks Help**.

## Goals
1. Eliminate full-score React & VexFlow re-render cascades, optimize Vite Windows dev proxy / pre-bundling / watcher, cache `/api/videos` stat-keyed metadata and built-in kit sound responses, and preserve macOS native Edit menu clipboard shortcuts.
2. Deliver a bilingual (zh/en) interactive 7-step Onboarding Tutorial (`OnboardingTour.tsx`) with spotlight highlight, built-in playable starter groove sandbox when no score is open, step-by-step navigation + Skip, first-launch auto-trigger persisted in `preferences.json` & `localStorage`, and manual re-launch from TopBar Help (`#shortcutsBtn`), `ShortcutsModal`, and `CommandPalette`.

## Non-Goals
- Do not change DMO format semantics (`DMO-FORMAT.md`), `GridCell` mutually exclusive single/double-click semantics, or any protected DOM IDs.
- Do not add dependencies on any sibling Drummer checkout.
