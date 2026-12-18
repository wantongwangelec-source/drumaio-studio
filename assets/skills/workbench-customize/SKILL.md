---
name: workbench-customize
description: Live-customize Drumaio Studio's theme tokens, layout density, declarative UI slots, shortcuts, macros, and sandboxed widgets without rebuilding the app.
tags: [affrescoui, ui, customization, shortcuts, widgets]
recommendedTools: [get_ui_spec, patch_ui_spec, list_ui_history, rollback_ui_spec, reset_ui_spec]
---

# Live Workbench Customization (AffrescoUI Overlay)

Use this skill when the user asks to change the workbench look, layout, controls, shortcuts, or custom practice widgets live.

## Capabilities
- **L1 Visual Tokens**: `setThemeTokens` (CSS variables such as `--bg-color`, `--color-primary`, `--grid-cell-bg`) and `setDensity` (`default` | `compact` | `spacious`).
- **L2 Declarative Layout & Interactions**:
  - `setSlot` on `topbar.extra`, `toolbar.extra`, `workspace.top`, `rightDock.widgets` (core `#desktopLanguage`, `#desktopUpdates`, `#agentToggle` remain protected).
  - `upsertNode` / `removeNode` using primitives: `panel`, `row`, `column`, `text`, `button`, `badge`, `metric`, `toggle`, `slider`.
  - `setState` & `upsertComputed` using safe arithmetic/comparison/ternary expressions (e.g. `song.bpm >= 140 ? "Fast" : "Steady"`).
  - `setShortcut` / `removeShortcut` to map keys to whitelisted editor actions or macros.
- **L3 Macros & Sandboxed Widgets**:
  - `upsertMacro` for multi-step editor/playback sequences.
  - `upsertWidget` for isolated `<iframe sandbox="allow-scripts">` tools communicating via `postMessage`.

## Safety Rules
1. Call `get_ui_spec` first so patches build cleanly on current IDs and slots.
2. Prefer small, atomic `patch_ui_spec` calls with a clear `summary` so history revisions are readable.
3. If anything looks wrong, immediately offer `rollback_ui_spec` or `reset_ui_spec`.
