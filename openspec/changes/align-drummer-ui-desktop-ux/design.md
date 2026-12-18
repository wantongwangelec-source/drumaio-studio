# Design: Visual Alignment with Drummer & Desktop UX

## 1. Visual Language & Theme System
- Extend `web/src/drummer-shared/styles/variables.css` with Drummer typography/button/shadow tokens (`--font-family-alt`, `--font-size-xs/sm/md/lg`, `--button-size: 28px`, `--shadow-sm/md/lg`) while preserving existing `--grid-cell-size` (`28px`), `--grid-cell-real-size` (`24px`), and `--border-radius-sm` (`2px`).
- Align `workbench.css`:
  - Gradient `.wb-brand-title` (`linear-gradient(to right, var(--color-primary), var(--color-secondary))`).
  - Sharp `var(--border-radius-sm)` (`2px`) hardware-sequencer buttons & inputs with subtle tactile press (`scale(0.95)`) and `--accent-glow` focus rings; compact sidebar/toolbar/card separation.
  - Connected transport capsule (`.wb-transport-capsule`) grouping `#play` and `#stop`, paired with Drummer `BeatDots` (`.wb-beat-dots`, Beat 1 `--color-warning`, Beats 2..N `--color-secondary`) and a hero monospace BPM stepper (`−` / `#bpmIn` / `+`).
  - Active keyboard bar focus indicator (`.wb-bar-card.focused`), subtle system-break marker, compact bottom `.wb-statusbar`, dark glass modals with subtle backdrop blur, and clean print overrides (`@media print` hides HUD, menus, palette, and statusbar).
  - Preserve full paper-white `.wb-notation-surface` (`#ffffff`) and `DrumGrid`/`GridCell` styling inside `drummer-shared`.
  - 小节序号旁的拍号和 BPM 在鼠标悬停或键盘聚焦时露出。播放按钮旁可单独切换该小节的谱面与原图／视频，两者共用同一个尺寸不变的预览区域。OMR 谱面在停止和播放时均显示小节原图；其他来源的谱面有原视频时，暂停时定位到小节开头，播放时跟随音频时钟静音播放。
  - 编辑工作台将多小节休止逐小节平铺，无需额外的倍数标记。原图和视频在预览边框内留出间距，点击媒体打开可用键盘关闭的放大弹窗，视频从点击时的位置开始。
  - 拍号选择器的斜杠与两列输入同行居中，音值图标采用谱面同款 Bravura 字形。点击工具栏鼓声和 BGM 的文字分别切换静音并恢复各自上次的非零音量，百分比继续切换音量档位。
  - 工作台和演奏预览的停止按钮把播放游标归到第一小节第一拍，暂停则保留当前播放位置。小节卡片与工具栏共用原图／视频图标。
  - 谱面以同声部的下一次起音和拍界共同约束时值。常规休止符在局部连音开始和结束处拆分，为连音留出位置。
  - 连音槽继续在网格内编辑，连音数字和括号由五线谱绘制。谱面为超出常规范围的连音留出空间，保持小节卡片高度和网格对齐。开播前等待鼓组采样就绪，使临近起播位置的连音使用所选鼓组。

## 2. Desktop Right-Click Context Menu (`ContextMenu.tsx`)
- Single global floating `role="menu"` overlay managed by `App.tsx`, clamped to viewport edges (`window.innerWidth`, `window.innerHeight`).
- Supports `ArrowUp` / `ArrowDown` / `Home` / `End` / `Enter` / `Escape`, skips dividers & disabled items, and dismisses cleanly on outside `mousedown`, window `blur`, scroll, or `Escape`.
- Target zones:
  - **Cell / Marquee**: hit states (`Normal`, `Ghost`, `Grace`, `Accent`, `Roll`), 32nd-note subdivisions (`Double 32nd`, `First 32nd`, `Second 32nd`), `Clear`, `Tuplet (T)`, `Dynamics (D)`, `Clear Marquee` (when marquee is active).
  - **Drum Label**: preview drum audio, quick fill (`Quarter (4)`, `8th (2)`, `16th (1)`), row transforms (`Normal`, `Ghost`, `Accent`), clear row.
  - **Bar Header**: audition (`P`), copy (`Ctrl+C`), paste (`Ctrl+V`), duplicate (`Ctrl+D`), insert before / after (`Ctrl+Enter`), toggle system break, clear bar, delete bar (`Ctrl+Backspace`).
  - **Library Song**: open song, rename (`F2`), re-run recognition (when video/audio exists), restore original (when restorable), delete.

## 3. Keyboard Navigation, Batch Edits & Helpers
- `web/src/workbench/editor/history.ts`: pure immutable helpers `insertBarBefore`, `duplicateBarAfter`, `clearBarAt`, `fillDrumRowInBar`, `transformDrumRowInBar`, preserving 1-based `barBpm`, `dynamics`, `systemBreaks`, and `imgBar` integrity.
- `web/src/workbench/editor/keyboard.ts`: pure cursor/marquee helpers `moveCellCursor`, `extendMarqueeFromKeyboard`, `toggleGhostPreserving32`, `toggleAccentPreserving32`, `applyBatchStateToMarquee`.
- `App.tsx` global `keydown` orchestration:
  - Arrow navigation auto-selects `{ bar: 0, drum: 0, cell: 0 }` when `selectedCell` is `null`.
  - `Shift+Arrow*` creates/extends marquee selection inside the active bar.
  - `Tab` / `Shift+Tab` jump by 4 subdivisions (1 beat); `[` / `]` jump bars; `Home`/`End` jump cell `0` / `cellsPerBar - 1`; `Ctrl+Home`/`Ctrl+End` jump to first/last bar.
  - `1`/`2`/`3`/`4` cycle/set hit types (`Normal`, `Ghost`, `Accent`, `Double 32nd`); `G` and `A` toggle ghost/accent preserving 32nd splits and apply across active marquee when present.
  - `Ctrl+C` / `Ctrl+V` / `Ctrl+D` handle bar copy/paste/duplicate (respecting text selection so copying text in modals/sidebar still works).
  - `Ctrl+K` toggles `#commandPalette`; `?` or `F1` toggles `#shortcutsModal`; `Escape` dismisses hierarchically (`contextMenu` -> `modal`/`commandPalette`/`shortcutsModal` -> `marquee`).

## 4. Protected Invariants
- Keep protected IDs intact: `#drumaio-spa-ready`, `#desktopLanguage`, `#desktopUpdates`, `#updateAutoCheck`, `#updateAutoDownload`, `#updateCheck`, `#agentToggle`, `#save`, `#libraryToggle`, `#desktopTheme`, `#aiSettings`, `#aiImport`, `#convertFormat`, `#convertScore`, `#play`, `#stop`, `#bpmIn`, `#bpmApplyAll`, `#playRate`, `#offIn`, `#grooveFeel`, `#undoEdit`, `#redoEdit`, `#barNotationBtn`, `#naturalSpacingBtn`, `#barVideoBtn`, `#fullScoreBtn`, `#performanceBtn`, `#drumSoundBtn`, `#fetchUrl`, `#fetchName`, `#fetchBtn`, `#fileIn`, `#uploadBtn`, `#songList`.
- Backwards-compatible `GridCell` `onContextMenu`: when `onCellContextMenu` is omitted, falls back to `onCycleAttr()`.

## 5. Shared Fixed Runtime, Game-Style Loading HUD, Custom Scrollbars & Rounded App Icon
- **Shared Per-User Runtime Cache (`desktop/runtime.cjs`, `desktop/main.cjs`)**:
  - Add `resolveSharedRuntimeRoot({ dataRoot, env, platform, homeDir })`: honors explicit `DRUMAIO_RUNTIME_DIR`, preserves `DRUMAIO_DATA_DIR` test/dev isolation by falling back to `dataRoot` when `DRUMAIO_DATA_DIR` is set, and otherwise resolves to a fixed per-user OS cache directory (`win32`: `%LOCALAPPDATA%/DrumaioStudio/runtime`, `darwin`: `~/Library/Caches/DrumaioStudio/runtime`, `linux`: `$XDG_CACHE_HOME/drumaio-studio/runtime`).
  - `prepareRuntime` stores `python/`, `uv-cache/`, `environment/`, `environment.ready`, and model caches (`TORCH_HOME`, `AUDIO_SEPARATOR_MODELS_DIR`, `ADTOF_MODELS_DIR`, `HF_HOME`) under `runtimeRoot` so reinstalls/portable upgrades or clean workspace sessions reuse existing dependencies cleanly.
- **Game-Resource-Loader Setup Screen (`desktop/setup.html`, `desktop/setup.js`, `desktop/setup-copy.mjs`)**:
  - Stream structured `uv sync` / backend progress via `createSetupProgressTracker` and `parseUvProgressLine` across 4 stages (`python` 15%, `download` 55%, `install` 18%, `backend` 12%), emitting `overallPct` (`0..100`), `currentItem`, and per-step percentages.
  - Display centered Drummer emblem + gradient title on clean Dracula canvas, bottom docked overall progress bar with monospace percentage and current asset label, plus 4 per-step mini progress cards and collapsible log drawer. Keep `#setupRoot`, `#heading`, `#description`, `#status`, `#logsLabel`, `#log`, `#retry` intact.
- **Native Menu Suppression (`desktop/main.cjs`)**:
  - Call `Menu.setApplicationMenu(null)`, pass `autoHideMenuBar: true` to `BrowserWindow`, and call `window.setMenuBarVisibility(false)` + `window.removeMenu?.()`.
- **Global Custom Scrollbars (`web/src/workbench/styles/workbench.css`, `desktop/setup.html`)**:
  - Theme-matched `7px` transparent-track pill scrollbars (`scrollbar-width: thin`, neon primary glow on hover/drag).
- **Rounded-Corner Drummer App Icon (`assets/icon.{svg,png,ico,icns}`)**:
  - Render antialiased squircle/rounded-rect Drummer concentric-ring emblem (`~22%` radius, transparent outer corners) across PNG/ICO/ICNS/SVG and bind to `BrowserWindow({ icon })` and HTML favicons.

## 6. Drumaio 1.8.6 Light Default Theme, Wheel Picker & Strict Flat Chrome
- **Light Theme & Default (`web/src/drummer-shared/styles/{themes.ts, variables.css}`, `desktopBridge.ts`, `App.tsx`, `main.cjs`)**:
  - Add `lightTheme` (`#F7F7F7` bg, `#FFFFFF` card/scorePaper, `#E8EEF5` secondary, `#19283B` text, `#0171E3` primary, `#176E3B` secondary, `#2B9C52` saveGreen, `#CAD6E5` border) as `themes[0]` (11 themes total) and default theme across startup, `BrowserWindow`, and preferences.
  - Set `--score-paper`, `--save-green`, `document.documentElement.style.colorScheme` (`light` / `dark`), and `data-theme` inside `applyTheme`.
- **Desktop Wheel Picker (`web/src/workbench/components/WheelSelect.tsx`)**:
  - Matches `MobileSelectColumn` from Drumaio 1.8.6: vertical wheel list (`height: 132px`, `itemHeight: 36px`), upper/lower `1px` center hairline dividers, edge opacity mask, mouse-wheel direct step over trigger button, and synced visually-hidden `<select>` proxy keeping protected IDs (`#desktopTheme`, `#desktopLanguage`, `#convertFormat`, `#playRate`, `#grooveFeel`) compatible with native DOM/change queries.
  - 展开和收起时均由选择器处理纵向滚轮。单次滚轮输入最多移动一项，连续的小幅位移累积后移动一项，停顿或反向滚动会清除残余位移。
- **Strict Flat Chrome (No Extra Glows or Gradients)**:
  - Strip all colored `box-shadow` halos, `text-shadow` glows, and color gradients from `workbench.css` and `setup.html`. Buttons, sliders (`8px` track + solid circular `var(--color-primary)` thumb), capsule transport (`background: var(--color-primary)` pill + white SVG icons), `#save` (`--save-green`), BeatDots, BPM stepper, WheelSelect popovers, modals, and Light setup dock use pure flat Drumaio 1.8.6 surfaces and borders.

## 7. Narrow-Viewport Chrome Alignment with Drummer Header & Transport

**Reference** (read-only, never imported): `drummer/native-mobile/shared/kernel/geometry.ts` (`tempoReadout`, `bpmDecrease`, `bpmIncrease`, `rateDecrease`, `rateIncrease`, `playback`) and `drummer/docs/DESIGN-GUIDELINES.md` §5.2 / §4.2. Only layout ratios and visual tokens are mirrored; `drumaio-desktop` keeps its own DOM and IDs.

- **TopBar single row (`.wb-topbar`, `.wb-topbar-actions`, `.wb-topbar-group`)**: `flex-wrap: nowrap` on all three. `.wb-topbar-actions` gets `margin-left: auto` so the action groups sit flush against the trailing edge. The bar never wraps at any width: when the actions block is wider than the space beside the brand, text labels collapse in stages through container queries on `.wb-topbar` (`container-type: inline-size`, name `wb-topbar`) rather than groups dropping to a second line (that was the reported "换行" bug). Breakpoints are container widths measured with the default English labels, sidebar open and the `DMO (.dmo)` export format — full labels need ~`634px` of actions + ~`102px` brand + `12px` gap:
  - `width < 760px`: every `.wb-topbar-group .ui-btn-md` label except the primary `#save` (`.wb-btn-label-keep`) is hidden and the button collapses to a `30px` square icon. Each collapsible button carries a `title`, so the tooltip and accessible name survive the collapse. Separators keep their `1px` — they are never shrunk to zero, because they are the only grouping cue once labels are gone.
  - `width < 600px`: `.wb-status-pill` `max-width` tightens to `140px` (still the only truncating element).
  - `width < 460px`: `.wb-brand-title` truncates with an ellipsis.
  - `.wb-topbar-group` and its buttons stay `flex-shrink: 0`, so a control is never squeezed out of the bar; the auto margin simply goes to `0` once the actions block fills the remaining space.
- **EditorToolbar first row — Drummer header order**: `[BeatDots] … [◀ rate-] [− bpm-] [BPM readout] [+ bpm+] [▶ rate+]` on the left-start side, with the `#play` / `#stop` transport capsule pushed to the row's trailing edge via `margin-left: auto`. On wide viewports the tempo cluster is centred with `margin-inline: auto` (matches Drummer `tempoCenter = header.x + header.width / 2`).
  - `#playRate` changes from a `WheelSelect` (native `<select>` proxy) to a `role="group"` element (`aria-label="Rate / BPM"`) that wraps the whole tempo cluster; its two chevron buttons cycle the rate list `[0.5, 0.75, 0.85, 1, 1.15, 1.25]` (wrapping past either end). The group exposes `data-value` so the current rate remains queryable, and every control stays keyboard-operable. A `radiogroup` is intentionally not used because the group also contains the BPM `input`.
  - BPM `−` / `+` become standalone outlined square buttons (Drummer `tempoStep = min(button, 28)`), the readout becomes a large primary sans-serif number (`--font-family-ui`, ~`22px`, weight `700`, tabular) over a small mono `BPM` unit, with no enclosing stepper border. `#bpmIn` stays an `input[type=number]` so wheel tuning, typing and `-` / `=` shortcuts are unchanged.
- **WheelSelect `.wb-wheel-trigger`**: `flex-shrink: 0`, label `white-space: nowrap` without ellipsis, and the active label is never clipped. Default (`wide`): the trigger sizes to the widest option in its list via an invisible `.wb-wheel-sizer` holding every label. `wide={false}` (used only by the top bar's `#convertFormat`, `data-wide="false"`): the trigger sizes to its **active** label only, because a selector sized to `Guitar Pro 7/8 (.gp)` alone consumes the top bar's remaining space; the popover still opens at the widest label's width when expanded, so every option is readable in the list. Labels are never shortened or replaced by an alias.
- **Sidebar resizer**: `.wb-sidebar-resizer` becomes a zero-width overlay hit area (`width: 0`) with `margin-inline: -3px` + `padding-inline: 3px` and `cursor: col-resize`, so there is no visible gap between `.wb-sidebar` and `.wb-content-col`. The drag highlight becomes a 2px primary line drawn inside the hit area instead of a filled 4px strip.
- **ImportHub**: `.wb-route-row` (Transcription route) moves into `.wb-import-actions` as its trailing (`margin-left: auto`) element; the duplicate "Keyboard Shortcuts & Mouse Guide" button is removed from the hub because `#workbenchStatusBar` already offers it at the bottom-right. `dropHint` copy now lists `DMO` first ("Drop DMO, MIDI, MusicXML, GP, or media files here to import").
