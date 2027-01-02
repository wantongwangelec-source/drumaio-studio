# Design Notes

## Batch 1 — Correctness, Contrast, Keyboard/IME, Data Safety & i18n
- **Pure Save**: `handleSaveScore` / `#save` / `cmd-save` / `Ctrl+S` all call `persistCurrentSong()`, update status text on success/failure, and leave `.dmo` export to `SplitExportButton`. `ShortcutsModal` copy matches.
- **Keyboard & IME**:
  - `Tab`/`Shift+Tab` beat-jumping runs only when `target` is inside `#bars .wb-bar-card .drum-grid` and `selectedCell !== null`.
  - `anyBlockingDialogOpen` gates global shortcuts across `modal`, `settingsTab`, `commandPaletteOpen`, `shortcutsOpen`, `confirmDialog`, `intakeState`, `lanShare`, `activeApproval`, and `onboardingOpen`.
  - Add `isComposing || keyCode === 229` guards on global shortcuts, `CommandPalette`, `LibrarySidebar` rename/search, `EditorToolbar` BPM/offset inputs, `BarCard` BPM input, and `barJumpInput`.
  - Guard `Space` against interactive controls and modifiers; guard `-`/`=`/`+` against `Ctrl`/`Meta`/`Alt`.
  - Keep `.wb-btn-label` visually hidden (`sr-only`) rather than `display: none` or add explicit `aria-label` on all collapsible icon buttons.
- **Modals, Data Safety & Async Guards**:
  - `PerformanceModal` `onOpenChange` routes to `handleBack()` and blocks accidental dismissal while `recording === true`.
  - Global `Escape` in `App.tsx` respects `scoreCheckOpen`, avoids bypassing `DraftModal` busy guard (let `BaseDialog` handle modal Escape), and stops `OnboardingTour` TOC dropdown before exiting tour.
  - `lanBroadcastModal` footer places primary action right of Cancel; `BackingOffsetModal` adds Cancel and aborts polling on unmount via `AbortController`; `ApprovalModal` gives Deny a subtle border; `AgentDock` confirms user skill deletion via `window.confirm` (or callback).
  - `refreshLibrary` tracks `libraryError` and renders Retry in `LibrarySidebar`; `LibrarySidebar` keeps rename draft on failure; `EditorToolbar` `#offIn` uses local draft + non-passive `wheel` listener; `onDetectTempo`, `separateCurrentStems`, `attachAudio`, `replaceScore`, and `SplitExportButton` disable/show busy feedback.
  - Destructive edits (`deleteBar`, `clearBar`, clear row, `Fix all`, `Apply BPM all`) surface undoable status hint instead of clearing `statusText`; `confirmActionModal` focuses Cancel by default for `danger`.
- **Contrast, Dark Theme & Setup**:
  - Add dark-theme `--ui-on-primary` for `One`, `Gruvbox`, `Campbell`, `Solarized`; darken Light `saveGreen` / Mist `saveGreen` or switch `--ui-on-secondary` to `#0f172a` so all filled buttons exceed 4.5:1; change `.ui-switch-checked .ui-switch-thumb` to `var(--ui-on-primary)`.
  - Fix dark-theme `--color-text-dim` / Solarized `--warning-text` and native `<select>` chevron contrast.
  - Replace undefined `--font-mono`, `--ui-text-secondary`, `--ui-border-strong`, `--ui-radius-sm`, and hard-coded light literals (`#566981`, `#f59e0b`, `#ffffff`, `#f3f4f6`).
  - Inject resolved theme tokens into `SandboxedWidget` `srcDoc` and update on theme change.
  - Pass persisted `prefs.theme` into `BrowserWindow({ backgroundColor })` and `desktop/setup.js` so startup matches dark/light preferences.
- **DrumGrid, Accessibility & 22-Locale Fixes**:
  - Fix `DrumGrid.tsx:474` `alt-beat` shading using `cellsPerBeat`.
  - Fix `WheelSelect` trigger `aria-label`, `MeterPopover`/`WheelSelect` `useEffect` deps, keyboard-focusable file pickers (`LibraryBackupPanel`, `DrumSoundsPanel`), `CommandPalette` combobox/listbox ARIA + `s.author` search, `ContextMenu` `menuitemcheckbox` + focus entry/return, `LibrarySidebar` `.wb-song-item` keyboard focus, and resize handle ARIA + keyboard.
  - Replace `isChinese` in `OverlayRenderer` with `tPair`; fix `lang === "zh"` in `LibrarySidebar` & `AgentDock`; localize `EditorToolbar` BPM labels & `SplitExportButton` popup `aria-label` & `DrumGrid` marquee/tuplet titles; disambiguate `"Copied"`, `"Original"`, `"Drum"`, `"Stems"` `tPair` homographs and apply confirmed Chinese terminology.
- **Dead Modal Removal**: Remove `ScoreInfoModal` & `LibraryBackupModal` exports/mounts/branches (keep `LibraryBackupPanel` and `SettingsModal` backup tab) and remove `scoreInfo` from `desktop/tool-registry.cjs` `openModal` enum (remap/keep `libraryBackup` → `settingsTab("backup")` if needed or remove dead modal branch cleanly).

## Batch 2 — Design System Tokens, `ui/` Primitives, CSS Cleanup & Layout Resilience
- Define canonical `--wb-header-h` (`48px`, compact `42px`), `--z-*`, `--ui-radius-*`, `--ui-backdrop-*`, `--score-playhead`, `--score-ink`, `--ui-focus-ring` (with `@media (forced-colors: active)` fallback).
- Add `Textarea`, `Checkbox`, `ProgressBar`, `FilePickerButton` (and `Button` `size="icon-xs"`), fix `.ui-tabs-list` default from `repeat(4, 1fr)` to `grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr)`, add `Input` `:disabled`/`:focus-visible`/`aria-invalid` and align `xs` height to `24px`, add `forwardRef` across primitives, localize `Dialog` default `closeLabel`, fix `ScoreCheckPanel` raw `<select>` and double-gap `details`, replace `OverlayRenderer` raw controls & orphan classes, align `.wb-error` to `--color-danger`, replace Unicode chevrons with `lucide-react` where touched, and raise sub-11px readable text floor.
- Remove verified 211L dead CSS, 6 dead partial selectors, 2 broken selectors, duplicate `text-decoration: none`, redundant `.ui-tabs-panel[hidden]`, and non-print `!important` overrides where base selectors permit.
- Align `desktop/setup.html` tokens/scrollbars/button states/disclosure affordance and `desktop/setup-view.mjs` comment + explicit `isZh`.
- Enforce mutual min-center width (`420px`) in left/right pane resize handlers and window resize; portal `SplitExportButton` popup via `usePortalContainer()`; prevent status-bar error squeezing to `0px`; add overflow visual cues on narrow toolbars/bar headers.
