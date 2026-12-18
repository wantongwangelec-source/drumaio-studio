# Drummer ↔ Drumaio Desktop Shared Core Alignment

`drumaio-desktop` is a standalone repository and **never** imports from or depends on a sibling `../drummer` checkout at build or runtime.

To keep drum score rendering, grid cell editing, note semantics, and theme tokens aligned between both apps, all shared foundation modules live in `web/src/drummer-shared/` with a 1:1 structural mapping to `drummer/src/`:

| `drumaio-desktop` (`web/src/drummer-shared/`) | `drummer` (`src/`) | Synced Contract |
|---|---|---|
| `types/pattern.ts` | `types/index.ts` | `CellState` (0–14), `DrumType` (10 canonical drums + desktop optional `China`), `PatternTuplet`, `PatternDynamics`, `isRowToneAlt` |
| `styles/themes.ts` | `styles/themes.ts` | 11 themes, including the default `Light`, and `applyTheme()` CSS variable names |
| `styles/variables.css` | `styles/variables.css` | Default Light CSS tokens and shared palette variables |
| `utils/specialNotes.ts` | `utils/specialNotes.ts` | Long-press cycle (`normal → ghost → grace → accent → roll`), double-click 32nd rings, roll span, volume multipliers (`0.3` / `1.0` / `1.2`), tuplet coverage & dynamics ramps |
| `utils/vexflowNotation.ts` | `utils/vexflowDurations.ts`, `vexflowNotation.ts`, `vexflowTuplets.ts` | `DRUM_TO_VEXFLOW` pitch mapping, upper/lower voices, duration splitting, tuplet ratio calculation |
| `utils/vexflowRenderer.ts` | `utils/vexflowRenderer.ts` | VexFlow 5 percussion stave rendering (beams, ghost, grace, accent, open hi-hat, tremolo roll, tuplets) |
| `components/GridCell/` | `components/PatternEditor/GridCell.{tsx,css}` | Dark-green alternating pads, neon-green notes, 0–14 state visuals, click/long-press/double-click gestures |
| `components/DrumGrid/` | `components/PatternEditor/Grid.{tsx,css}` | Row-tone alternation, 4-col beat groups, tuplet slot overlays, `cresc`/`dim` dynamics gradient, marching-ants marquee |
| `components/VexFlowStave/` | `components/PatternEditor/VexFlowDrumNotation.tsx` | Single-bar VexFlow SVG renderer component |

## Sync Checklist (when updating either repo)
1. When `CellState`, `PatternTuplet`, or `PatternDynamics` changes in `drummer`, update `web/src/drummer-shared/types/pattern.ts`, `specialNotes.ts`, `scripts/studio/notation_data.py`, and `DMO-FORMAT.md`.
2. When `drummer` adds or adjusts a theme in `src/styles/themes.ts`, mirror it into `web/src/drummer-shared/styles/themes.ts`.
3. Keep desktop-only workbench layout, OMR/ADT source views, AI candidate import, format conversion, and portable updater strictly under `web/src/workbench/` so `drummer-shared/` remains clean and diff-friendly.
