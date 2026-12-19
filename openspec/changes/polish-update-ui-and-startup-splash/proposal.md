# Change: Polish Update Settings UX, Official Release Link, and Minimal Localized Startup Splash

## Why
1. **Update Settings UX**:
   - Users want an explicit manual **Check for updates** (`检测更新`) button in Settings → Updates rather than a combined "Save & check now" button.
   - When an update is ready, the action button should read concisely **Restart to update** (`重启更新`) instead of "Save and restart" (`保存并重启更新`).
   - Clicking **Release page** (`发布页面`) still opened GitHub Releases instead of the official website Desktop download page (`https://wantongwang-elec.com/drummer/download/studio/`), even though `package.json` already specifies `drumaioUpdate.releasePageUrl`.
2. **Startup / Loading Screen UX & Localization**:
   - `desktop/setup.js` passed raw OS locales (e.g. `zh-Hans-CN`) directly to `setupCopy(language)`, which checked strict `language === 'zh'`, causing the loading screen to always render in English.
   - Every normal launch (when dependencies were already installed) still set `python: 100, download: 100, install: 50` (= `79%`) and emitted `phase: 'preparing'`, displaying first-run dependency-installation copy ("Preparing Workbench Environment" / "Downloading and syncing dependencies…") and jumping immediately to 79%.

3. **Agent Dock Configuration Drawer Layout**:
   - Clicking the bottom-left provider/CLI pill previously expanded `.wb-agent-config-drawer` with `max-height: 55%` in-flow above `.wb-agent-transcript`, squeezing the conversation thread underneath and clipping the config form behind an internal scrollbar.
4. **Source Image/Video Toggle Availability (`#barVideoBtn`)**:
   - The toolbar's "Original / Video" (`原图 / 视频`) view button remained clickable even when the active score had neither per-bar source images nor a source video, hiding notation without any source media to display.
5. **Library Sidebar Rename & Active Song Context Menu**:
   - Entering inline rename overflowed the sidebar's right boundary and expanded `.wb-song-top` height from 22px to 28px, causing a visible layout jump.
   - Right-clicking or opening the action menu on the currently active score still showed a redundant "Open Score" (`打开鼓谱`) item.
6. **Top Toolbar BPM / Speed Multiplier & Backing Offset Trigger**:
   - The BPM cluster's `<` / `>` buttons changed `playRate` invisibly without displaying effective BPM or `x<rate>`, did not match Drummer's `±0.05` stepping or click-to-cycle `1× → 0.75× → 0.5× → 1×` multiplier behavior.
   - The backing offset waveform icon sat to the right of the number input instead of preceding the "Offset" (`伴奏偏移`) label as one shared clickable trigger.

## What Changes
1. **Updater & Settings UI (`desktop/updater.cjs`, `desktop/update-manager.cjs`, `web/src/workbench/components/modals/WorkbenchModals.tsx`)**:
   - Read `drumaioUpdate.releasePageUrl` (`https://wantongwang-elec.com/drummer/download/studio/`) in `desktop/updater.cjs` and use it (or trusted `manifest.downloadPageUrl`) as the default & opened `releaseURL` for `update-release-open`.
   - Auto-persist update preference toggles/channel changes in Settings → Updates, rename the manual check button to **Check for updates** (`检测更新`), and rename the ready restart button (`#updateRestart`) to **Restart to update** (`重启更新`).
2. **Startup Localization & Launch Mode (`desktop/runtime.cjs`, `desktop/main.cjs`, `desktop/setup-copy.mjs`, `desktop/setup-view.mjs`, `desktop/setup.html`, `desktop/setup.js`)**:
   - Normalize BCP-47 locale tags in `setupCopy()` and `setup.js` (honoring saved user language preference if non-`system`, otherwise OS preferred language).
   - Distinguish normal launch (`mode: 'launch'`, when `environment.ready` matches) from first-time setup / repair (`mode: 'setup'`). Normal launches progress smoothly from `20% → 50% → 60% → 100%` without emitting `preparing` or jumping to `79%`.
   - Render a clean minimal centered progress bar with localized startup status in `launch` mode (hiding first-run dependency installation prose and bottom setup strip), while automatically showing full setup progress and error retry controls in `setup` / `error` mode. Clicking `#heading` continues to toggle the hidden diagnostic log pane.
3. **Full-Height Agent Connection Drawer (`web/src/workbench/components/AgentDock.tsx`, `web/src/workbench/styles/workbench.css`)**:
   - When the AI connection configuration drawer is open, render it across the full upper viewport above the bottom composer instead of stacking above the transcript with a `55%` cap, and collapse it automatically when sending a message, saving settings, or toggling the bottom-left pill.
   - Tuck optional custom CLI command/args under a collapsible Advanced toggle (auto-expanded when `custom` preset or custom values are set) so the local CLI view fits cleanly without inner scrolling.
4. **Disable Source Image/Video Toggle When Score Has No Source (`web/src/App.tsx`, `web/src/workbench/components/EditorToolbar.tsx`)**:
   - Compute `hasBarSource` from whether the active song has a source video (`barSourceKind === "video"`) or at least one bar with a source image (`barSourceKind === "image"` and `b.img && b.imgBar > 0`).
   - Disable `#barVideoBtn` when `!hasSong || !hasSource`, show an informative tooltip, and automatically fall back from `showSource` to notation view if switching to a score without source media.
5. **Library Sidebar Rename & Active-Song Menu Polish (`web/src/workbench/components/LibrarySidebar.tsx`, `web/src/App.tsx`, `web/src/workbench/styles/workbench.css`)**:
   - Constrain `.wb-song-rename-row` and its input (`flex: 1 1 0%; min-width: 0; width: 0`) within the sidebar width and lock `.wb-song-top` to a fixed `24px` height so clicking or renaming causes zero row height shift.
   - Omit "Open Score" (`打开鼓谱`) from the song context/action menu when that song is already open and selected.
6. **Drummer-Aligned Tempo Speed Control & Unified Offset Trigger (`web/src/workbench/components/EditorToolbar.tsx`, `web/src/workbench/styles/workbench.css`)**:
   - Align `<` / `>` rate buttons to Drummer's `±0.05` stepping (clamped `[0.25, 2.0]` matching the audio engine), display effective BPM (`Math.round(bpm * playRate)`) and `x<rate>` readout when `playRate !== 1`, and make clicking the `BPM` / `x<rate>` label (and readout when rate-shifted) cycle Drummer's `1× → 0.75× → 0.5× → 1×` presets.
   - Place the `<AudioLines />` waveform icon directly before the "Offset" (`伴奏偏移`) label inside a single clickable `#backingOffsetWaveform` button so icon and text together open the offset alignment modal.
