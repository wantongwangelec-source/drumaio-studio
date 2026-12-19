# Change: Full-Workbench MCP Tools, Resources, CommandBus & Built-in Skills Coverage

## Why
A full audit of Drumaio Studio's MCP server, tool registry, workbench command bus, and built-in skills showed that only ~45% of desktop workbench capabilities were controllable by AI agents:
- **Notation & editing gaps**: Agents could not set time signatures / per-bar meter changes, drum techniques (`snare-rimshot`, `snare-cross-stick`, `ride-bell`, `hihat-pedal`, `hihat-half`, `cymbal-choke`), sticking (`R/L/r/l`), dynamics (`crescendo`/`diminuendo`), tuplet flams (`graceDrums`), score layout/metadata (`systemBreaks`, `scoreTitle`, `subtitle`, `author`, `sourceTempo`, `trimToDrums`), or copy/duplicate bar ranges; dense 16th-note bars also hit `maxPatchOps=25` during `edit_cells`.
- **Library & format gaps**: Agents could not create blank drafts, inspect/import built-in rhythm packs, actually export scores (`.dmo`, `.gp3/.gp4/.gp5/.gpx/.gp`, `.mid`, `.musicxml`, `.zip`, `.json`), restore original recognition, query OMR/ADT capabilities or consensus, or manage LAN sharing.
- **Playback, practice, stems, drum kits & workbench view gaps**: `set_playback` lacked `playRate`, `drumVolume`, `backingVolume`, and `auditionBar`; practice mode (`loopRange`, metronome, count-in, gap training, speed ladder, practice queue), Demucs stem separation/selection, drum kit / per-drum variant / per-drum mix / preview, and workbench view/navigation/modals had zero MCP exposure; `get_workbench_state` omitted live playback/practice/sound/view state.
- **Skill & protocol gaps**: `mcp-server.cjs` still advertised hardcoded version `0.3.0`, MCP resources lacked library/capabilities/sounds/rhythm-packs, built-in skills lacked core workflows (video transcription, practice coaching, notation/articulation, sound/mix/recording), and `AgentDock`'s external MCP prompt listed only a subset of tools.

## What Changes
1. **Backend (`scripts/desktop_api.py`, `scripts/omr_studio.py`)**:
   - Add `POST /api/export-file` using exact-time `score_formats.export_score()` to export scores safely into `DRUMAIO_DATA_DIR/exports/`.
   - Allow optional `bpm`, `grooveFeel`, `scoreTitle`, `subtitle`, `author` on `POST /api/draft`.
2. **MCP Tool Registry & Server (`desktop/tool-registry.cjs`, `desktop/mcp-server.cjs`, `desktop/agent-runtime.cjs`)**:
   - Expand cohesive MCP tools from 31 to **46** covering 100% of workbench capabilities (adding `get_capabilities`, `list_rhythm_packs`, `create_draft_song`, `restore_song_original`, `export_song`, `manage_stems`, `manage_lan_share`, `copy_bars`, `edit_bar_meter`, `edit_techniques`, `edit_sticking`, `edit_dynamics`, `edit_score_layout`, `configure_practice`, `configure_drum_kit`, `control_workbench_view`, and upgrading `get_workbench_state`, `edit_cells`, `edit_tuplet`, `set_playback`).
   - Support dynamic risk category resolution on multi-mode tools (`manage_stems`, `manage_lan_share`, `configure_drum_kit`) so read/live-playback actions default to `allow` while destructive/disk-mutating actions remain safely gated.
   - Decouple `edit_cells` batch count from UI patch limits (up to 128 cell edits across multiple bars in one undoable transaction).
   - Read `SERVER_INFO.version` from `package.json` and expose 4 new read-only MCP resources (`drumaio://library/songs`, `drumaio://capabilities`, `drumaio://sounds/catalog`, `drumaio://rhythm-packs`).
3. **Frontend Workbench Command Bus (`web/src/workbench/ui-overlay/types.ts`, `web/src/workbench/agent/commandBus.ts`, `web/src/App.tsx`, `web/src/workbench/components/AgentDock.tsx`)**:
   - Wire all new workbench commands into `executeWorkbenchCommand` and `App.tsx`'s live `WorkbenchCommandContext` (preserving full Undo/Redo history and DMO rational-time invariants).
   - Update `buildExternalMcpPrompt` in `AgentDock.tsx` to advertise full workbench MCP coverage.
4. **Built-in Skills (`assets/skills/`)**:
   - Refresh all 4 existing skills (`drum-groove-arrange`, `drum-score-review`, `score-format-export`, `workbench-customize`) and add 4 new workflow skills (`video-transcription-workflow`, `practice-coach-setup`, `drum-notation-articulation`, `sound-mix-and-recording`) for 8 total built-in skills.
