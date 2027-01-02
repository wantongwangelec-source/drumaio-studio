## ADDED Requirements

### Requirement: Default to 17 pure objective core tools
The agent runtime and MCP server SHALL expose 48 total registered tools when unfiltered, and SHALL default `activeSkills` to `[]` (`minimal` preset), exposing only the 17 objective core tools (`get_workbench_state`, `list_songs`, `open_song`, `get_song`, `get_song_media`, `get_bar_images`, `get_pdf_pages`, `get_song_media_excerpt`, `get_bar_spectrogram`, `align_song_tempo`, `get_job_status`, `edit_score_notes`, `edit_score_structure`, `manage_score_history`, `set_playback`, `list_skills`, `read_skill`). `align_song_tempo` uses mix-level beat tracking (without Demucs stems) and evaluates under `read.library` when `apply: false` vs `library.write` when applying changes.

#### Scenario: Minimal mode hides heuristic and stem-ML tools while keeping the beat ruler
- **WHEN** `activeSkills` is `[]`
- **THEN** `listTools({ activeSkills: [] })` returns exactly those 17 tools (including `align_song_tempo`) and excludes `check_score`, `manage_stems`, `compare_score_audio`, `match_groove`, and `patch_ui_spec`

#### Scenario: Calling a gated tool without its skill fails loudly
- **WHEN** `callTool('check_score', {}, { activeSkills: [] })` is invoked directly or over MCP `tools/call`
- **THEN** it rejects with an error naming the skill pack(s) required to unlock the tool

### Requirement: Consolidate fragmented score editing into 3 high-cohesion tools
The tool registry SHALL replace the 16 fragmented edit/history tools with `edit_score_notes`, `edit_score_structure`, and `manage_score_history`, preserving exact validation, undoability, and policy categories.

#### Scenario: Multi-bar cell edit limit and opCount
- **WHEN** `edit_score_notes` is called with `op: "cells"` and `barEdits` totaling more than 128 edits
- **THEN** it throws an error without dispatching to the workbench; valid batches report `opCount === barEdits.length`

#### Scenario: History save vs undo/redo policy category
- **WHEN** `manage_score_history` is called
- **THEN** `action: "save"` evaluates under `library.write`, while `action: "undo"` and `action: "redo"` evaluate under `editor.mutate`

#### Scenario: Layout trimToDrums best-effort sync
- **WHEN** `edit_score_structure` is called with `op: "layout"` and boolean `trimToDrums`
- **THEN** it dispatches `edit_score_layout` and posts `{ name, trimToDrums }` to `/api/start-mode` without failing the layout edit if the backend sync errors

### Requirement: Dynamic MCP and OpenAI-compatible gating
The MCP server and OpenAI-compatible chat runtime SHALL evaluate the live `activeSkills` list for every listing and invocation without requiring an app restart.

#### Scenario: Enabling audio-stem-analysis dynamically unlocks ML tools over MCP
- **WHEN** `getActiveSkills()` changes from `[]` to `['audio-stem-analysis']`
- **THEN** subsequent MCP `tools/list` includes `manage_stems`, `compare_score_audio`, `get_bar_evidence`, `judge_strokes`, `analyze_timbre`, and `align_song_tempo`, and `tools/call` allows them while still rejecting unrelated gated tools

### Requirement: Categorized skills popover and parity with backend catalog
The Chat composer SHALL always display a skills/tier pill opening a categorized popover with 3 tier presets (`minimal`, `standard`, `full`), `+N` tool unlock counts, live total tool count, and a shortcut to the `Skills` tab, and the frontend catalog SHALL stay identical to `desktop/skill-catalog.cjs`.

#### Scenario: Presets and custom selection labels
- **WHEN** active skills match `minimal` (`[]`), `standard` (3 skills / 24 tools), or `full` (8 skills / 32 tools)
- **THEN** the pill shows the preset label; selecting an arbitrary subset displays `${count} 技能` (`${count} skill(s)`)

#### Scenario: Popover keyboard and outside dismissal
- **WHEN** the skills popover is open and the user presses `Escape` or clicks outside
- **THEN** the popover closes cleanly (`Escape` stops propagation and returns focus to the skills pill)
