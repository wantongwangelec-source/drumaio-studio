# Design

## Single Source of Truth: `desktop/skill-catalog.cjs`
Defines:
- `CORE_TOOL_NAMES`: 17 always-open objective tools (incl. mix-level beat/tempo ruler `align_song_tempo` without Demucs dependency):
  `get_workbench_state`, `list_songs`, `open_song`, `get_song`, `get_song_media`, `get_bar_images`, `get_pdf_pages`, `get_song_media_excerpt`, `get_bar_spectrogram`, `align_song_tempo`, `get_job_status`, `edit_score_notes`, `edit_score_structure`, `manage_score_history`, `set_playback`, `list_skills`, `read_skill`.
- `SKILL_CATEGORIES` (6 categories):
  - `review` (`审校与扒谱方法` / `Review & Transcription`)
  - `audio-models` (`音频分轨与识谱模型` / `Audio & Model Pipelines`)
  - `notation-arrange` (`编曲与记谱规则` / `Notation & Arrangement`)
  - `workflow-export` (`练习、音色与导出` / `Practice, Mix & Export`)
  - `workbench` (`工作台定制` / `Workbench Customization`)
  - `custom` (`我的自定义` / `Custom`)
- `SKILL_META` (12 built-in skills covering all 31 gated tools):
  - `drum-score-review` (`review`): `check_score`, `review_layers`
  - `drum-transcription-method` (`review`): `check_score`, `review_layers`, `match_groove`, `suggest_sticking`, `simplify_score`
  - `arrangement-proofreading` (`review`): `check_score`, `match_groove`, `suggest_sticking`
  - `exact-restoration` (`review`): `check_score`
  - `audio-stem-analysis` (`audio-models`): `manage_stems`, `compare_score_audio`, `get_bar_evidence`, `judge_strokes`, `analyze_timbre`
  - `video-transcription-workflow` (`audio-models`): `get_capabilities`, `fetch_video_url`, `process_video`
  - `drum-groove-arrange` (`notation-arrange`): `list_rhythm_packs`, `create_draft_song`, `check_score`, `match_groove`, `suggest_sticking`, `simplify_score`
  - `drum-notation-articulation` (`notation-arrange`): `check_score`, `suggest_sticking`
  - `practice-coach-setup` (`workflow-export`): `configure_practice`, `manage_stems`
  - `sound-mix-and-recording` (`workflow-export`): `configure_drum_kit`, `control_workbench_view`
  - `score-format-export` (`workflow-export`): `convert_song_info`, `export_song`, `manage_lan_share`, `control_workbench_view`, `create_draft_song`, `rename_song`, `delete_song`, `restore_song_original`
  - `workbench-customize` (`workbench`): `control_workbench_view`, `get_ui_spec`, `patch_ui_spec`, `list_ui_history`, `rollback_ui_spec`, `reset_ui_spec`, `save_user_skill`, `delete_user_skill`
- `SKILL_PRESETS`:
  - `minimal` (`极简` / `Minimal`): `[]` -> **17 core objective tools** (new default in `DEFAULT_ACTIVE_SKILLS`).
  - `standard` (`标准` / `Standard`): `['drum-score-review', 'drum-notation-articulation', 'drum-groove-arrange']` -> **24 tools**.
  - `full` (`完整` / `Full`): `['drum-score-review', 'drum-transcription-method', 'arrangement-proofreading', 'exact-restoration', 'audio-stem-analysis', 'video-transcription-workflow', 'drum-notation-articulation', 'drum-groove-arrange']` -> **32 tools**.
- Helpers:
  - `resolveAllowedTools(activeSkills, allToolNames)`: unions `CORE_TOOL_NAMES` with `SKILL_META[id].unlocksTools` for known active skill IDs, then intersects with `allToolNames` when supplied.
  - `requiredSkillsForTool(toolName)`: returns `[]` for core tools, or the array of built-in skill IDs that unlock a gated tool.

## Tool Consolidation Matrix (`desktop/tool-registry.cjs`: 61 → 48 total tools)
| Consolidated Tool | Replaces (16 old tools) | Dispatch / Parameters | Policy Category |
| --- | --- | --- | --- |
| `edit_score_notes` | `edit_cells`, `edit_tuplet`, `edit_techniques`, `edit_sticking`, `edit_dynamics` | `op`: `cells` (`barIndex`+`edits` or `barEdits`, max 128 total cell edits, `opCount` = `barEdits.length` in multi-bar mode), `tuplet` (`barIndex`, `start`, `len`, `count` 0..12, optional `rows`/`hits`/`restoreNotes`), `techniques` (`edits`), `sticking` (`edits`), `dynamics` (`action`: `add`/`set`/`remove`/`clear`, optional `startBar`/`startCell`/`len`/`mode`/`rows`/`dynamics`) | `editor.mutate` |
| `edit_score_structure` | `copy_bars`, `insert_bar`, `delete_bar`, `edit_bar_bpm`, `edit_bar_meter`, `set_tempo`, `set_groove_feel`, `edit_score_layout` | `op`: `copy_bars` (`sourceStartBar`, `sourceEndBar`, `mode` `insert`/`overwrite`, `targetBarIndex`, `repeatCount` 1..16), `insert_bar` (`afterBarIndex >= -1`), `delete_bar` (`barIndex >= 0`), `bar_bpm` (`barIndex >= 0`, `bpm` positive finite or `null`), `bar_meter` (`meter: [num, den]` positive integers, optional `barIndex`), `tempo` (`bpm`/`offsetMs`), `groove_feel` (`straight`/`shuffle-8`), `layout` (`scoreTitle`, `subtitle`, `author`, `systemBreaks`, `sectionMarks`, `toggleSystemBreakBar`, `sourceTempo`, `trimToDrums` with best-effort `POST /api/start-mode` sync) | `editor.mutate` |
| `manage_score_history` | `save_current_song`, `undo_editor`, `redo_editor` | `action`: `save` / `undo` / `redo` | Dynamic `resolveCategory`: `library.write` for `save`, `editor.mutate` for `undo`/`redo` |

Validation rejects unsupported `op`/`action` values and invalid ranges/shapes before dispatching to `commandBus.ts`. Descriptions of `judge_strokes`, `suggest_sticking`, and `commandBus.ts` missing-note errors reference `edit_score_notes (op="cells" | "sticking")` instead of the removed tool names.

## Runtime & MCP Enforcement
- `toolRegistry.listTools({ activeSkills })`: when `activeSkills` is an array, returns only core + unlocked tools; when omitted, returns all **48** tools.
- `toolRegistry.callTool(name, args, ctx)`: when `Array.isArray(ctx.activeSkills)`, denies gated tools whose owning skill is inactive with an actionable error listing the owning built-in skills.
- `desktop/agent-runtime.cjs`:
  - `toOpenAiTools(toolRegistry, settings.activeSkills)` filters schemas sent in `openai-compatible` requests.
  - `executeToolCall(runId, tc, settings.activeSkills)` passes `activeSkills` into `toolRegistry.callTool`.
  - `buildSystemPrompt`:
    - `compact` mode (Windows `.cmd`/`.bat` shims): concise consolidated-tool reminder (`edit_score_notes`, `edit_score_structure`, `manage_score_history`, `align_song_tempo(apply=false)`), multimodal vs clock-ruler boundary, tuplet/evidence/no-auto-section invariants, and active skill IDs if any.
    - Full mode: minimal prompt (< 2,500 chars when `activeSkills` is empty) naming core objective tools (incl. `align_song_tempo`), indexing rules (1-based `get_bar_images`/`sectionMarks` vs 0-based `barIndex`/`startBar`), multimodal inspection including `get_bar_spectrogram`, explicit guidance that raw audio excels at feel/structure/timbre/arrangement while exact timing uses `align_song_tempo(apply=false)` and `get_bar_spectrogram`, and minimal-mode vs `hasSkills` guidance (treating ML/stem/rule outputs as secondary hints). Active skill bodies are appended when present.
- `desktop/mcp-server.cjs`: accepts optional `getActiveSkills` callback, invoked dynamically on both `tools/list` and `tools/call` so local CLIs and external MCP clients stay synchronized without restarting.
- `desktop/main.cjs`: passes `getActiveSkills: async () => (await agentSettings.read()).activeSkills` to `createMcpServer`.

## Chat Tab Skills Popover & `SkillsTab`
- `web/src/workbench/components/agent/skillCatalog.ts` mirrors `CORE_TOOL_COUNT` (16), `SKILL_CATEGORIES`, `SKILL_META`, and `SKILL_PRESETS` for instant synchronous UI rendering (guarded by a cross-file parity unit test).
- Chat composer always renders the skills/tier pill (`.wb-agent-skills-pill`): shows preset label (`极简` / `标准` / `完整` or EN) when matching a preset, otherwise `${activeSkills.length} 技能` (`${N} skill(s)`).
- Clicking opens `.wb-agent-skills-popover` (mutually exclusive with the context/quota popover; closes on outside `pointerdown` or `Escape`, refocusing the pill): 3 one-click tier presets, categorized checkboxes with `+N` unlocked tool deltas, live total tool count badge, and `"管理技能"` button jumping to the `Skills` tab.
- `SkillsTab` mirrors the 3 preset buttons, live total tool badge, category headings, and `+N` tool unlock badges (custom user skills fall into `custom` unless shadowing a built-in skill ID).

## Built-in Skills & Prompt Copy
- `assets/skills/audio-stem-analysis/SKILL.md`: new built-in skill (12th built-in skill) covering Demucs separation, ADTOF comparison, bar evidence, stroke judgment, timbre outliers, and piecewise tempo drift alignment with explicit bleed/miss caveats.
- Existing built-in `SKILL.md` files and `web/src/workbench/components/agent/helpers.ts` (`buildExternalMcpPrompt`) reference `edit_score_notes`, `edit_score_structure`, and `manage_score_history` with exact `op` / `action` parameters.
