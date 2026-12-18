# Design — 11-Step Comprehensive Onboarding Guide with Instant Directory Jump

## 1. Step Coverage Map (11 Steps)

1. `import-hub` (`.wb-import-hub-panel`, `preferHomeWhenDemo: true`) — File/URL/LAN import, transparent PDF & video engine selection (AI Vision / local OMR / local ADT), and two-zone New Score modal (top single-row blank score + 471 built-in rhythms with live VexFlow preview & loop audition).
2. `grid-notation` (`.wb-bar-card[data-bar="1"]`, `needsScore: true`) — Live VexFlow + 16th-note grid editing, single/double-click 32nd notes, Ghost/Accent/Flam/Roll, and drum techniques (rimshot, cross-stick, ride bell, choke, half-open/pedal hi-hat).
3. `tuplets-bar-edit` (`.wb-bar-card[data-bar="1"] .wb-bar-head`, `needsScore: true`) — Marquee selection (`Shift+Drag`), exact fractional tuplets (`T`) including row-scoped tuplets, dynamics hairpins (`D`), per-bar meter & BPM overrides, bar copy/paste/insert/delete, system breaks, and single-bar loop audition (`P`).
4. `playback-tempo` (`.wb-toolbar-transport-row`, `needsScore: true`) — Playback (`Space`), Beat Dots lossless meter reflow, BPM/rate (`0.5x–1.25x`), auto tempo detection, Straight / Shuffle (2:1) groove feel, backing offset & waveform alignment dialog with source tempo, independent Drum/BGM mix & follow playback.
5. `views-media-stems` (`.wb-action-ribbon .wb-segmented-bar`, `needsScore: true`) — Grid-aligned notation / optical natural spacing / original image & video verification (`N` / `Shift+N`), source lightbox & full original score viewer, attach audio, replace score with backup, and AI drum stem separation (Demucs).
6. `practice-mode` (`#practiceBtn`, `needsScore: true`) — Bar-range loop, automatic Speed Ladder, cross-song Practice Queue, count-in bars, subdivisions, Gap Click training, beat accent customization, metronome level, and Tap Tempo.
7. `performance-video-pdf` (`#performanceBtn`, `needsScore: true`) — Dynamic score view (continuous playback cursor, bilingual drum legend, inline title/subtitle/author editing, wide 32nd-note bars, `Enter`/`Backspace` system breaks), **1920×1080 synchronized score video recording** (original backing or separated drum stem, remuxed seekable MP4/WebM download), and A4 landscape/portrait PDF printing.
8. `save-export-lan` (`.wb-ribbon-export`, `needsScore: true`) — Lossless `.dmo` save (`Ctrl+S`), multi-format export dropdown (DMO, MIDI, MusicXML/MXL, GP5, GP7/8, JSON), and LAN score broadcast to Drummer / Drumaio.
9. `library-shortcuts` (`.wb-sidebar`, `needsSidebar: true`) — Library sidebar search & context actions (`F2` rename, re-run OMR/ADT, restore original, delete), status bar bar-jump & diagnostics popover, `Ctrl+K` Command Palette (25+ commands & `#bar` jump), 80-step undo/redo, and `?` shortcuts cheatsheet.
10. `sounds-settings-backup` (`#desktopSettings`) — Curated drum kits, per-drum custom audio upload, built-in **microphone drum sample recorder** with auto silence trim, 11 themes, 24 languages, layout/cursor/import defaults, full **Library ZIP backup & restore**, and SHA-256 verified updates.
11. `agent-settings` (`#agentToggle`) — Local Agent Dock (`Ctrl+.`), OpenAI-compatible APIs / Ollama / local CLI bridge (Claude, Codex, Gemini, OpenCode), local MCP Server, Skills, safety approval & audit log, Live UI overlay with rollback, and `Help (?)` tour re-entry.

## 2. Step Directory Switcher UX in `OnboardingTour.tsx`

- The header step counter (`1 / 11`) becomes a subtle interactive toggle button (`#onboardingTocToggle`, `aria-expanded`) with a chevron.
- Clicking it reveals an inline scrollable step list (`#onboardingTocList`) inside the tour card showing all 11 numbered titles (highlighting the current step and completed steps).
- Clicking any step invokes `onStepChange(idx)` (triggering `applyOnboardingStepEffects` in `App.tsx`, so jumping from Step 1 straight to Step 7 automatically loads the starter groove sandbox!) and closes the directory list.
- Changing steps automatically closes the directory list so the spotlight content stays immediately visible.
