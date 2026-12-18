# Design — DraftModal Two-Zone Browser, VexFlow Engraving Pass, and UI Contrast System

## 1. Two-Zone `DraftModal` Architecture

- **Modal container**: Wide dialog (`wb-draft-modal`, `width: min(880px, 94vw)`, `max-height: min(88vh, 780px)`), split into two stacked `<section>` cards inside the modal body:
  1. **Top Zone — Blank Score (`wb-draft-blank-section`)**:
     - Single horizontal flex row (`wb-draft-blank-row`) at the top:
       - Score name `<Input>` (`flex: 1 1 180px`)
       - Bars compact numeric `<Input>` (`1–256`)
       - Meter pair using two compact `WheelSelect` controls (`1..16` `/` `2, 4, 8, 16`) — zero native `<select>`
       - Primary `Create blank` (`创建空白谱`) `<Button>` right on the same row.
  2. **Bottom Zone — Built-in Rhythms (`wb-draft-rhythm-section`)**:
     - Fetches `studioApi.listRhythmPacks(locale)` immediately on mount.
     - **Layer-1 Tabs (`wb-draft-pack-tabs`, `role="tablist"`)**: One tab per bundled rhythm pack (6 packs).
     - **Layer-2 Tabs (`wb-draft-chapter-tabs`, `role="tablist"`)**: One tab per chapter in the active pack.
     - **Rhythm Item List (`wb-draft-rhythm-grid`, `role="listbox"`)**: Compact multi-column grid of rhythm buttons showing title + compact `meter · BPM · bars` subtitle.
     - **Live Score Preview Card (`wb-draft-preview-card`)**:
       - Preview cache `Map<string, SongPayload>` keyed by `${locale}:${rhythm.id}`.
       - Header bar: Rhythm title, meter/BPM/bars badge, optional custom library name `<Input>` (defaults to rhythm name), Play/Stop loop audition button, and primary `Create from rhythm` (`使用此节奏创建`) button.
       - Paper score surface rendering `<VexFlowStave spacingMode="natural" showClef showTimeSignature ... />` with live `cursorCell` driven by the audio preview `onTick` callback (looped via `auditionBar = 0` in `App.tsx`).

## 2. Deterministic Post-Draw VexFlow Drum Engraving Pipeline

In VexFlow 5, `note.setXShift(...)` moves noteheads, stems, beams, and dots, whereas `Articulation` and `Accidental` read unshifted `tickContext` coordinates and collide with beams/rings. Furthermore, Unicode `"♪"` (`U+266A`) is missing from Bravura and triggers OS emoji font fallback on macOS.

Therefore, after `voices.draw`, `beams.draw`, and `joinDrumStems`, `drawBarNotation` (and `renderScoreLegend`) executes a deterministic vertical-stacking engraving pipeline anchored directly to the ACTUAL rendered notehead coordinates (`renderedHeadsMap`) and stem paths:

1. **Canonical chord key ordering** in `createVoiceNote`: Sort `keys` ascending by staff line/pitch so VexFlow stem joins, ledger lines, and `noteHeads` indices are always deterministic.
2. **Ghost parentheses (`drawGhostParentheses`)**:
   - Remove VexFlow `Accidental("(")`.
   - For each ghost key in `ghostKeysByNote`, compute the scaled ghost notehead's exact `[leftX, rightX]` around `y`, apply `fill-opacity="0.72"` on mixed-chord ghost heads, and append crisp `<g class="vf-ghost-parens">` containing matching left `(` and right `)` SVG `<path>` arcs hugging the notehead cleanly.
3. **Above-staff techniques (`drawTechniqueMarks`)**:
   - Keep `snare-rimshot` diagonal slash centered directly across its Snare notehead (`headX, headY`).
   - Place `hihat-half`, `ride-bell`, and `cymbal-choke` cleanly above the note's stem/beam top (`stemTop - gap`), update `bounds.top`, and record per-note `aboveTopByNote` so accents stack cleanly above them.
4. **Open Hi-Hat markers (`drawOpenHiHats`)**:
   - Place the `o` circle cleanly above the note's stem/beam top (and above any top technique if both exist on the same note), update `bounds.top`, and update `aboveTopByNote`.
5. **Accents (`drawAccents`)**:
   - Remove VexFlow `Articulation("a>")`.
   - For each accented note (upper or lower voice), compute the actual rendered notehead center `cx` and true visual top/bottom:
     - Upper voice: `y = min(aboveTopByNote, stemTop, highestHeadY - 6) - ACCENT_GAP` (clears beams, stems, high cymbal heads, open hi-hat `o`, and top techniques!).
     - Lower voice: `y = max(stemBottom, lowestHeadY + 6) + ACCENT_GAP`.
   - Shrink accent chevron width slightly (`3.6px` half-width vs `4.6px`) if two neighboring accents in the same voice are `< 12px` apart (e.g., `CELL_ACCENT_DOUBLE_32`), preventing horizontal overlap.
   - Draw `<path class="vf-accent-marker">` in `ink`, update `bounds.top`/`bounds.bottom`, and record `aboveTopByNote` / `belowBottomByNote`.
6. **Tuplet clearance (`drawTuplets`)**:
   - Draw `vfTuplets` after `drawOpenHiHats`, `drawTechniqueMarks`, and `drawAccents` (or compute `yShift` before drawing) so any upper tuplet whose notes carry accents/open-hihat/top-techniques shifts cleanly above `minNoteTop - TUPLET_GAP`, and any lower tuplet whose notes carry lower accents shifts cleanly below `maxNoteBottom + TUPLET_GAP`. Update `bounds.top` / `bounds.bottom` and track `lowerContentBottom`.
7. **Grace notes / 倚音 (`drawGraceNotes`)**:
   - Render each grace drum as a crisp pure-vector `<g class="vf-grace-marker" data-x="..." data-y="...">` in `ink` color (zero Unicode `♪` text node!):
     - Small tilted filled oval notehead centered at `(gx, headY)` — on the EXACT same vertical staff line/space as its parent drum notehead!
     - Horizontal placement: `gx = Math.max(left + 3.2, headX - 8.2)` (leaving clear space before the main head even in column 0 without lifting to the wrong pitch line!).
     - Short upward stem (`13px`), curved 8th flag, diagonal acciaccatura slash, and subtle slur arc connecting to the main notehead.
   - Expand `bounds.top` if a high-cymbal grace stem extends above `0`.
8. **Dynamics hairpins (`drawHairpins`)**:
   - Compute `baseline = Math.max(stave.getYForLine(4) + 26, lowerContentBottom + 10)` so cresc/dim hairpins ALWAYS sit cleanly below lower-voice stems, beams, lower accents, and lower tuplet labels, updating `bounds.bottom`.

## 3. UI Button Contrast & Dropdown Spacing System

- Wrap bare element defaults in `:where(button)` / `:where(button:hover:not(:disabled))` in `ui.css` so component-scoped selectors always win cleanly.
- Introduce `--ui-on-primary` and `--ui-on-secondary` CSS variables in `ui.css` (dark ink on bright-pastel dark themes like Monokai, Nord, Night, Rose, Dracula, Yellow; crisp `#ffffff` on Light, Campbell, Solarized, Gruvbox, One).
- Add explicit `:hover:not(:disabled)` states for:
  - `.ui-btn` default (tinted `--ui-surface-hover-solid` over elevated surface so white buttons show a crisp, unmistakable hover state)
  - `.ui-btn[data-variant="accent"]` / `button.accent-ok`
  - `.ui-btn[data-active="true"]` / `button.active-toggle` (and `.ui-btn-toggle[data-active="true"]`)
  - `.ui-btn.primary` / `a.ui-btn.primary` (including `text-decoration: none`)
  - `.ui-switch.ui-switch-checked:hover`, `.ui-tabs-trigger[data-active]:hover`, `.wb-route-group button.on:hover`, `.wb-bar-num-pill:hover`, `.wb-bar-meter-btn:hover`, `.wb-notices-icon-btn:hover`, `.wb-choice-card.is-selected:hover`, `.wb-theme-chip.active:hover`, `.wb-onboarding-dot.is-active:hover`, `button.wb-brand-title`.
- Dropdown chevron spacing:
  - `WheelSelect`: widen `.wb-wheel-sizer` (`padding: 0 28px`), give `.wb-wheel-trigger` `padding: 0 11px 0 10px; gap: 7px;` (`.wb-action-ribbon .wb-wheel-trigger { padding: 0 10px 0 9px; }`), and apply `min-width: 0; overflow: hidden; text-overflow: ellipsis;` to `.wb-wheel-trigger-label` globally.
  - `SplitExportButton`: widen `.wb-split-btn-menu` to `padding: 0 8px; min-width: 26px;`.
  - Native `<select:not(.wb-wheel-native-proxy)>`: custom SVG chevron inset `10px` from the right border with `padding-right: 28px` and `appearance: none`.
  - `TopBar`: switch Help menu items from broken `.wb-ctx-item` / `.wb-ctx-label` to `.wb-context-item` / `.wb-context-label`.
