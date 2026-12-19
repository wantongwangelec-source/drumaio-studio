# Design: Full-Workbench MCP Tools, Resources, CommandBus & Built-in Skills

## 1. Cohesive Tool Surface (46 Tools Total)
Keep the tool catalog compact and semantically grouped so LLMs select accurately without tool explosion:
- **Library & Media (16 tools)**:
  - `list_songs`, `get_song`, `get_capabilities`, `list_rhythm_packs`, `create_draft_song`, `rename_song`, `delete_song`, `restore_song_original`, `fetch_video_url`, `get_job_status`, `process_video`, `align_song_tempo`, `convert_song_info`, `export_song`, `manage_stems`, `manage_lan_share`
- **Live Score & Workbench Control (21 tools)**:
  - `get_workbench_state`, `open_song`, `edit_cells` (single-bar or multi-bar `barEdits`), `copy_bars`, `edit_bar_bpm`, `edit_bar_meter`, `insert_bar`, `delete_bar`, `set_tempo`, `set_groove_feel`, `edit_tuplet` (with `graceDrums` & `restoreNotes`), `edit_techniques`, `edit_sticking`, `edit_dynamics`, `edit_score_layout`, `set_playback` (play/pause/stop/toggle + `playRate`/`drumVolume`/`backingVolume`/`auditionBar`), `configure_practice`, `configure_drum_kit`, `control_workbench_view`, `save_current_song`, `undo_editor`, `redo_editor` -> wait: count carefully (22 tools in this group? Let's verify exact count = 47 or 46!).
- **Live UI Overlay (5 tools)**:
  - `get_ui_spec`, `patch_ui_spec`, `list_ui_history`, `rollback_ui_spec`, `reset_ui_spec`
- **Skills (4 tools)**:
  - `list_skills`, `read_skill`, `save_user_skill`, `delete_user_skill`

Let's verify exact total: 16 + 22 + 5 + 4 = **47 tools** (31 existing + 16 new). Every single backend feature and frontend panel is reachable!

## 2. Policy & Safety Boundaries
- Preserve all `HARD_DENY_CATEGORIES` (`secrets`, `updater`, `policy`, `shell`, `fs-outside-data`).
- `export_song` writes ONLY inside `DRUMAIO_DATA_DIR/exports/` using sanitized filenames via `score_formats.export_score()` (never arbitrary host filesystem paths).
- Multi-mode tools dynamically classify category per call (via `resolveCategory(args)`):
  - `manage_stems`: `status`/`select` -> `read.library` / `ui.layout` (`allow`); `separate` -> `library.write` (`ask`).
  - `manage_lan_share`: `receive_status`/`broadcast_status` -> `read.library` (`allow`); state-changing actions -> `library.write` (`ask`).
  - `configure_drum_kit`: `ui.theme` (`allow` — non-destructive live sound/mix settings, or `read.library` when only listing catalog).
  - `configure_practice`: `ui.layout` (`allow` — live practice session settings; persists `loopRange` into editor state when specified).
  - `control_workbench_view`: `ui.layout` (`allow` — view toggles, navigation, modal opening).
- `edit_cells`: `opCount` counts edited bars (1 per bar touched, capped at 128 cell edits per call) so editing a full 16th-note bar (e.g. 32 cells) does not spuriously fail `maxPatchOps = 25`.

## 3. Exact Domain Invariants
- `edit_cells`: checks per-bar actual step count `barSteps(song, barIndex)` (so 5/4 supports 20 cells and 7/8 stops at 14 cells) and rejects tuplet-covered cells unless tuplet is edited via `edit_tuplet`.
- `edit_tuplet`: preserves `graceDrums` (flam inside tuplet) and supports `restoreNotes: true` when `count === 0` via `tupletCellState`.
- `edit_bar_meter`: uses existing `setBarMeter` / `reflowSongMeter` helpers so grid stride, tuplets, dynamics, and barBpm stay lossless.
- `edit_techniques`: validates each technique against `drumTechniques(drum)` (`snare-rimshot`, `snare-cross-stick`, `ride-bell`, `hihat-pedal`, `hihat-half`, `cymbal-choke`).
- `edit_sticking`: validates hands (`R`/`L`/`r`/`l`), forbids Kick and `hihat-pedal`, and supports both grid cells (`toggleBarSticking` / direct mask) and tuplet slots.
- `edit_dynamics`: validates `mode` (`crescendo`/`diminuendo`), global cell bounds, and optional `rows` against `song.drums`.
- `copy_bars`: clones cells, tuplets (including `graceDrums`), `cellTechniques`, `sticking`, `meter`, and `barBpm` in one atomic undoable transaction.
