# Proposal: Consolidate Edit Tools & Gate Non-Objective Tools by Skill Packs

## Problem
Drumaio Studio currently exposes 61 MCP/Agent tools by default regardless of model capability:
- 16 fragmented editing tools add schema bloat without adding capabilities.
- Subjective/heuristic rules (`check_score`, `review_layers`, `match_groove`, `suggest_sticking`, `simplify_score`) and error-prone model pipelines (`manage_stems` / Demucs, `compare_score_audio`, `get_bar_evidence`, `analyze_timbre`, `align_song_tempo`, `process_video`) are always exposed, biasing strong multimodal models.
- UI customization, export, practice, drum-kit, and skill-mutation tools crowd every chat turn.
- The Chat tab skills pill only jumps to the Skills tab instead of offering categorized selection and one-click tier presets.

## Solution
1. Consolidate 16 fragmented editing tools into 3 high-cohesion objective tools:
   - `edit_score_notes` (`op`: `cells | tuplet | techniques | sticking | dynamics`)
   - `edit_score_structure` (`op`: `copy_bars | insert_bar | delete_bar | bar_bpm | bar_meter | tempo | groove_feel | layout`)
   - `manage_score_history` (`action`: `save | undo | redo`)
2. Keep only 17 pure objective core tools always enabled (state, score data, raw images/PDF/audio/video, physical spectrogram, mix-level beat/tempo ruler `align_song_tempo`, job status, consolidated editing, playback, `list_skills`, `read_skill`).
3. Gate all heuristic, model-dependent, practice/mix/export, UI-customization, and skill-mutation tools behind categorized built-in skills (including a new `audio-stem-analysis` skill with explicit model-error caveats).
4. Add 3 one-click presets (`minimal` default for strong multimodal models, `standard`, `full` for weaker / non-multimodal models) and a categorized skills popover directly in the Chat composer bar.
5. Update `agent-runtime.cjs` and `mcp-server.cjs` to filter exposed tools and guard `callTool` by `activeSkills`, and streamline the system prompt so strong models receive minimal constraints.
