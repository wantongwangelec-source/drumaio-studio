# Proposal: Fix Performance Score Alignment, Full-Kit Sound Sync, and Drummer Notation Parity

## Context
Three user-reported regressions / discrepancies were identified after `v0.4.5`:

1. **Performance / Print Modal score rendering & bar selection misalignment**:
   - `.wb-performance-stage .wb-print-system svg` applies `aspect-ratio: 1188 / 114` (~12% vertical compaction for 6-row preview), while `createNotationSurface` sets `preserveAspectRatio="xMinYMid meet"` on the `1188 × 130` SVG viewBox.
   - As a result, every normal system row shrinks uniformly to `114 / 130 = 87.7%` width and left-aligns (`xMin`), leaving ~133px empty space on the right under the centered `1080px` score header.
   - Meanwhile `.wb-print-measures button`, `.wb-performance-cursor`, and click-to-seek calculations map `0..1188` across `0..100%` of the container width, shifting bar hitboxes and the playhead progressively to the right by up to 133px.
   - Furthermore, rows with tall annotations call `fitNotationHeight`, which sets inline `svg.style.aspectRatio = "1188 / 130"` and `preserveAspectRatio="none"`, making annotated rows jump to 100% width and taller height than adjacent normal rows.
   - In addition, `.wb-print-measures button` inherits global `:where(button)` padding/radius/`:active { transform: scale(0.97) }`, lacks an `[aria-pressed="true"]` visual indicator, and single-bar grid cursor/click matching is offset by half a cell.

2. **Full drum kit preset fails to sync individually customized drums**:
   - `DrumSoundsPanel` caches individual drum dropdown changes in component-local `localSelected` state that is never cleared when `drumKit` changes or `Reset to Kit` is clicked, so individual rows visually stay stuck on their old override.
   - `App.tsx` (`handleSelectDrumKit`) and `WorkbenchAudioEngine.setDrumKit(kit, true)` only cleared `kit:*` overrides while keeping custom/uploaded per-drum variants. Selecting a full drum kit preset should synchronize every drum to the newly chosen kit.

3. **Drum notation parity with Drummer (`../drummer`)**:
   - **Grace notes (flams)**: `drawGraceNotes()` currently draws an extra `.vf-grace-slur` arc beneath the grace note. Remove the extra slur while keeping the vector tilted notehead, stem, flag, and stem slash (acciaccatura).
   - **Ride bell (`ride-bell`)**: Drummer replaces the Ride `×` notehead directly on `f/5` with a filled parallelogram (`polygon.vf-technique-ride-bell`) with ghost scaling/color and stem-join adjustment, rather than drawing a hollow diamond above the staff.
   - **Cymbal choke (`cymbal-choke`)**: Drummer draws a filled vertical comma/apostrophe teardrop above the stem (standard choke symbol `'`), whereas Studio currently draws a `+` cross (closed hi-hat symbol).
   - **Snare rimshot (`snare-rimshot`) & half-open hi-hat (`hihat-half`)**: Match Drummer's cleaner slash proportions (`-6.8, +4.8` to `+6.8, -4.8`, `stroke-width: 1.45`) and `hihat-half` `stroke-width: 1.2`.
   - **Double-dotted 8th (`units32: 7`)**: Add `{ base: 8, dots: 2, units32: 7 }` to `NOTE_TOKENS` in `vexflowNotation.ts` so a solo second-32nd hit fills the beat cleanly without an artificial trailing 32nd rest, matching Drummer's `vexflowDurations.ts`.

4. **External CLI reading large scores (e.g. 125 bars) & direct score editing via MCP**:
   - `desktop/mcp-server.cjs` previously formatted `tools/call` responses with `JSON.stringify(result, null, 2)` and `get_song` returned the full zero-padded 2D `grid` (`11 × 125 × 16 = 22,000` numbers → >220 KB pretty-printed JSON). External CLIs like Claude Code spill oversized MCP outputs to a temp file and ask for `Read`/`Bash`, which are disabled in Drumaio's MCP-only sandbox.
   - `desktop/agent-runtime.cjs` (`buildSystemPrompt`) did not explicitly inform external CLIs that they can directly inspect and edit the open score live via `drumaio` MCP tools (`edit_cells`, `edit_tuplet`, `edit_bar_bpm`, `insert_bar`, `delete_bar`, `set_tempo`, `set_groove_feel`, `save_current_song`, `undo_editor`, `redo_editor`) without filesystem or shell tools, and referenced outdated UI tool names (`preview_ui_patch`/`apply_ui_patch`).

## Proposed Changes
- **Performance / Print Modal**:
  - In `renderScoreSystem`, always set `preserveAspectRatio="none"` and avoid writing inline `svg.style.aspectRatio` so CSS `--score-system-aspect` controls row height uniformly across all rows (`1188 / 114` in `.wb-performance-stage`, `1188 / 130` in `.wb-print-page`) while `0..1188` always spans 100% centered width.
  - Reset `.wb-print-measures button` padding/radius/active transform and add a subtle `[aria-pressed="true"]` selected-bar tint (hidden on `@media print` via `.no-print`).
  - Center `scoreCursorX` on notehead centers in single-bar grid mode and select the nearest cell midpoint on click in `PerformanceScore.tsx`.
- **Drum Kit Sync**:
  - Clear all per-drum variants in `handleSelectDrumKit` (`App.tsx`) and `WorkbenchAudioEngine.setDrumKit(kit, true)` (`engine.ts`) while keeping `setDrumKit(kit, false)` non-destructive for initial state hydration.
  - Clear `localSelected` in `DrumSoundsPanel` on kit switch, kit reset, and parent `drumKit`/`drumVariants` updates.
- **Notation Parity**:
  - Remove `.vf-grace-slur` from `drawGraceNotes` while preserving `.vf-grace-head`, `.vf-grace-stem`, `.vf-grace-flag`, `.vf-grace-slash`.
  - Implement Drummer's `replaceRideBellNoteHeads` (filled parallelogram replacing `×`, ghost-aware, stem-joined, after accent/grace placement, with sticking & BPM clearance support) and Drummer's filled vertical comma/apostrophe for `cymbal-choke`.
  - Align `snare-rimshot` / `hihat-half` stroke proportions and add `{ base: 8, dots: 2, units32: 7 }` to `NOTE_TOKENS`.
- **Agent / External CLI Large-Score Read & Live Score Editing**:
  - Switch `mcp-server.cjs` `tools/call` JSON serialization to compact `JSON.stringify(result)`.
  - Upgrade `get_song` in `tool-registry.cjs` with optional `startBar`, `endBar`, and `includeGrid` parameters: songs >24 bars default to a lossless `sparseBars` encoding (bounded to ~48 KB with `nextStartBar` pagination if even sparse bars are huge), while small songs (`<= 24` bars) and bounded `startBar`/`endBar` slices return full dense grids.
  - Update `buildSystemPrompt` in `agent-runtime.cjs` and tool descriptions in `tool-registry.cjs` to clearly document direct score editing via `drumaio` MCP tools (no filesystem/shell tools needed), `edit_cells` `0..14` CellState values and `<= 25` op batching, `get_song` pagination, and accurate UI tool names (`patch_ui_spec`, `rollback_ui_spec`, `reset_ui_spec`).
- **Per-Bar Custom BPM / Meter Visibility & 1-BPM Wheel Step**:
  - Keep customized per-bar meter (`hasMeterOverride`) and customized per-bar BPM (`barBpm != null`) always visible on `BarCard` via `.is-override` (ordered before hidden non-overridden siblings so hover reveals the other control without layout shift).
  - Change BPM number inputs (`#bpmIn` and `.wb-bar-bpm-input`) to `step={1}` and attach native `{ passive: false }` wheel listeners so mouse-wheel adjustment steps cleanly by 1 BPM (without native 0.5 stepping or page scroll).
- **Direct Help -> Shortcuts Modal & Resizable Agent Dock**:
  - Clicking TopBar `#shortcutsBtn` ("Help") opens `ShortcutsModal` directly without an intermediate dropdown menu (Guided Tour remains accessible via `#shortcutsStartTourBtn` inside `ShortcutsModal`).
  - Add a drag-to-resize separator (`.wb-right-resizer`) on the left seam of `.wb-right-pane` matching `.wb-sidebar-resizer`, persisting `drumaio.agentDockWidth` (`300..720px`, default `390px`).

## Verification
- Update tests before implementation across `WorkbenchModals.test.tsx`, `engine.test.ts`, `drummerShared.test.tsx`, `desktopUx.test.tsx`, `tests/mcp-server.test.mjs`, and `tests/agent-runtime.test.mjs`.
- Run `npm run build`, `npm test`, and `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`.
