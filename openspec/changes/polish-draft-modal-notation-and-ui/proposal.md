# Polish New Score Modal, VexFlow Drum Notation, and Workbench UI Components

## Why

1. **New Score Modal (`DraftModal`)**: The existing modal forced users to toggle between Blank and Rhythm Pack modes and pick from 5 cramped native `<select>` dropdowns with no visual drum score preview. Separating the modal into two always-visible zones—a compact single-row Blank Score creator at the top and a Drummer-style multi-layer tab browser (Pack tabs -> Chapter tabs -> Rhythm items) with a live `VexFlowStave` preview and loop audition below—makes starting a new score dramatically faster and clearer.
2. **VexFlow Drum Notation Rendering (`vexflowRenderer.ts`)**: Real SVG inspection of the Onboarding Starter Groove and multi-note combinations revealed severe visual defects:
   - **Accents (`>`) overlap and drift horizontally**: VexFlow 5's `Articulation("a>")` ignores `note.setXShift(...)` in `grid` and optical `natural` modes, placing `>` up to 39px away from its own notehead (colliding directly with beams, open hi-hat `o` rings, and neighboring notes) and clipping outside the vertical `viewBox` on high cymbals / low kicks.
   - **Grace notes (倚音 / Flam) render with wrong color and position**: Drawing Unicode `"♪"` (`U+266A`) with `font-family: "Bravura, serif"` misses Bravura (SMuFL uses `U+E1D7`) and falls back on macOS to system/emoji fonts with wrong color and text-baseline offsets; first-column lead-in lifted the glyph by 10px onto the wrong drum staff line.
   - **Ghost note parentheses (`(`) drift horizontally and omit the closing `)`**: VexFlow's `Accidental("(")` ignores `note.setXShift(...)`, drifting 14–37px to the right of its own notehead and missing the closing `)`.
   - **Above-staff technique marks, tuplets, and dynamics hairpins collide**: `hihat-half`, `ride-bell`, and `cymbal-choke` draw relative to the notehead right through upward stems/beams; dynamics hairpins draw at a fixed `y` cutting through lower Kick beams/accents/tuplets; chord keys were passed unsorted to VexFlow `StaveNote`.
3. **UI Components & Styles (`ui.css`, `workbench.css`, `TopBar.tsx`, `WheelSelect.tsx`, `SplitExportButton.tsx`, modals)**:
   - Global `button:hover:not(:disabled)` (specificity `(0,2,1)`) overrode component button states and missing hover rules caused filled/active buttons (`accent-ok`, `active-toggle`, `.wb-route-group button.on`, checked `.ui-switch`, active `.ui-tabs-trigger`, `.wb-notices-icon-btn`, `.wb-choice-card.is-selected`, `.wb-theme-chip.active`, `.wb-onboarding-dot.is-active`) to turn white/washed-out or become invisible (white text on near-white hover surface).
   - Dropdown chevrons sat too close to button right edges in `WheelSelect`, `SplitExportButton`, and native `<select>` controls (`AgentDock`, `DraftModal`).
   - `TopBar` Help dropdown used mismatched classes (`.wb-ctx-item` instead of `.wb-context-item`), `#brandHome` inherited bordered button chrome, and `LibraryBackupModal`'s primary `<a className="ui-btn primary">` missed primary button styles.

## What Changes

- **New Score Modal (`DraftModal.tsx`, `App.tsx`, `workbench.css`)**:
  - Split into two clear vertical zones: top single-row **Blank Score** bar (name, bars, wheel-based meter beats/beat-value, Create button) and bottom **Built-in Rhythms** browser with Layer-1 Pack tabs, Layer-2 Chapter tabs, rhythm cards, and a live `VexFlowStave` notation preview with Play/Stop loop audition and playhead cursor.
- **VexFlow Drum Notation (`vexflowRenderer.ts`)**:
  - Canonically sort chord `keys` bottom-to-top in `createVoiceNote`.
  - Render **Accents (`>`)** in a dedicated post-draw SVG pass centered over each note's actual shifted notehead, cleanly stacked above stems/beams/open-hihat/top-techniques (upper voice) or below downward stems/beams (lower voice), with `bounds` expansion.
  - Render **Ghost parentheses `(●)`** in a dedicated post-draw SVG pass hugging both sides of the actual shifted scaled ghost notehead, plus subtle opacity softening in mixed chords.
  - Render **Grace notes (倚音 / Flam)** as crisp ink-colored vector SVG acciaccaturas (tilted small notehead on the parent drum's exact `y` line + stem + flag + diagonal slash + subtle slur) with zero Unicode emoji fallback and clean first-column spacing.
  - Position above-staff technique marks (`hihat-half`, `ride-bell`, `cymbal-choke`) above stem/beam tops with `bounds` updates, keep `snare-rimshot` centered on its notehead, shift tuplet brackets/numbers clear of accents/open-hihat, and position dynamics hairpins below all lower-voice stems/accents/tuplets.
  - Apply consistent rendering across `renderBarNotation`, `renderScoreSystem`, and `renderScoreLegend`.
- **UI Component & Style Audit (`ui.css`, `workbench.css`, `TopBar.tsx`, `WheelSelect.tsx`, `SplitExportButton.tsx`, `LibraryBackupModal.tsx`, `BackingOffsetModal.tsx`, `SampleRecorder.tsx`)**:
  - Lower bare `button` fallback specificity via `:where(button)` so component rules never get hijacked.
  - Add complete, high-contrast `:hover:not(:disabled)` states for every button variant (`default`, `primary`, `save`, `accent`, `danger`, `ghost`, `toggle`, `active-toggle`), switches, tabs, route pills, bar pills, chips, and choice cards across all 11 themes (including dark themes with light pastel primaries via `--ui-on-primary` / `--ui-on-secondary`).
  - Fix chevron padding & label truncation in `WheelSelect`, `SplitExportButton`, and native `<select>` elements; fix `TopBar` Help menu classes and `#brandHome` button chrome.

## Impact

- Purely frontend/UI & notation rendering improvements; zero breaking changes to backend DMO format, file storage, or protected DOM IDs.
