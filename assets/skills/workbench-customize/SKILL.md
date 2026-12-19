---
name: workbench-customize
description: Live-customize Drumaio Studio's theme, layout, view toggles, modals, shortcuts, macros, and sandboxed widgets without rebuilding the app.
tags: [affrescoui, ui, customization, view, shortcuts, widgets]
recommendedTools: [get_workbench_state, control_workbench_view, get_ui_spec, patch_ui_spec, list_ui_history, rollback_ui_spec, reset_ui_spec]
---

# Live Workbench Control & Customization

Use this skill when the user wants to adjust workbench views/preferences OR live-customize the UI overlay.

## Built-in View & Navigation Controls (`control_workbench_view`)
- Toggle `showNotation`, `naturalSpacing`, `showSource`, `showDrumLabels`, `sidebarOpen`, `agentDockOpen`.
- Change `barsPerRow` (`"auto" | "1" | "2" | "3" | "4"`), `cursorStep` (`"sixteenth" | "eighth" | "quarter"`), `themeName`, or `lang`.
- Jump cursor via `selectCell`, return home via `goHome: true`, or open/close modals (`performance`, `offset`, `practice`, `scoreInfo`, `fullScore`, `draft`, `sounds`, `aiImport`, `aiSettings`, `updates`, `libraryBackup`, `lanReceive`, `lanSend`, `shortcuts`, `null`).

## AffrescoUI Overlay (`patch_ui_spec`)
- **L1 Visual Tokens**: `setThemeTokens` (`--bg-color`, `--color-primary`, etc.) and `setDensity` (`default` | `compact` | `spacious`).
- **L2 Declarative Layout & Interactions**: `setSlot` (`topbar.extra`, `toolbar.extra`, `workspace.top`, `rightDock.widgets`), `upsertNode` / `removeNode`, `setState`, `upsertComputed`, `setShortcut`.
- **L3 Macros & Sandboxed Widgets**: `upsertMacro`, `upsertWidget` (`<iframe sandbox="allow-scripts">`).

## Safety Rules
1. Call `get_ui_spec` before patching so IDs and slots stay consistent.
2. Keep patches atomic with a clear `summary`, and offer `rollback_ui_spec` or `reset_ui_spec` if needed.
