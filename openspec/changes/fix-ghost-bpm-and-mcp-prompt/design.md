# Design: Ghost Note Gray, Per-Bar BPM Clearance & External MCP Prompt

## 1. Consistent Gray Ghost Notes (`web/src/drummer-shared/utils/vexflowRenderer.ts`)
- Define `GHOST_COLOR = "#7d808a"` (high-legibility engraving gray on both light and dark notation surfaces, canvas-safe for 1080p recording and PDF print).
- In `joinDrumStems`: for any `isGhostHead`, apply `fill` and `stroke` = `GHOST_COLOR` (and remove `fill-opacity` dimming hack).
- In `drawGhostParentheses`: always stroke both parentheses arcs with `GHOST_COLOR` regardless of `allGhost`, and also ensure the matched ghost notehead glyph has `fill` and `stroke` set to `GHOST_COLOR` (covering unstemmed legend ghost notes too).
- Normal notes sharing a mixed chord stem retain `inkColor`.

## 2. Collision-Free Per-Bar BPM Placement (`renderScoreSystem`)
- Add `measureUpperVisualTop(group, defaultTop)` to inspect all rendered upper notation elements inside a measure `<g>` (`.vf-notehead text`, `.vf-stem path`, `.vf-beam path`, `.vf-open-hihat-marker`, `.vf-accent-marker`, `.vf-grace-marker`, `[class*="vf-technique-"]`, `.vf-tuplet text`, `.vf-tuplet path`).
- For measures with `bar.bpmChange`:
  - `bpmY = Math.min(stave.getYForLine(0) - 18, upperTop - 8)`.
  - `bpmX = index === 0 ? SCORE_SYSTEM_INSET : (multi ? x + 40 : x + 6)`.
  - Render `♩ = ${bar.bpmChange}` with class `vf-bpm-change` and `data-y` attribute for deterministic verification.
  - Update `bounds.top = Math.min(bounds.top, Math.floor(bpmY - 14))` so `fitNotationHeight` expands the SVG `viewBox` cleanly above the tempo label.

## 3. One-Click External AI Agent Prompt (`web/src/workbench/components/AgentDock.tsx`)
- Export `buildExternalMcpPrompt(mcpStatus, lang)` generating a bilingual (ZH/EN) copy-ready prompt that includes:
  - Drumaio Studio MCP server connection details (`mcpStatus.clientConfig` JSON and live loopback `mcpStatus.url` when running, with a brief note to ensure Drumaio's MCP service is running).
  - Concise list of core MCP tools (`get_workbench_state`, `list_songs`, `get_song`, `open_song`, `edit_cells`, `edit_bar_bpm`, `edit_tuplet`, `insert_bar`, `delete_bar`, `set_tempo`, `set_groove_feel`, `set_playback`, `save_current_song`, `undo_editor`, `patch_ui_spec`, `list_skills`, `read_skill`).
  - Core accuracy & safety guidelines (1-based bars, inspect before editing, preserve exact rational tuplets & `.dmo` fidelity, respect approval dialogs).
  - Ready-to-run starter instruction asking the external agent to connect and inspect the active score.
- Add an `#copyMcpPrompt` button (`一键复制 Prompt` / `Copy Agent Prompt`) and a collapsible `预览 Prompt` / `Show Prompt` toggle in the `Connect & Safety` tab (collapsed by default).
