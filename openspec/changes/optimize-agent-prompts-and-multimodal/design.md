# Design

## 1. System Prompt (`desktop/agent-runtime.cjs`)
- Accept `{ compact = false, mode = '' }` in `buildSystemPrompt(activeSkills, skillsManager, options)`.
- Pass `mode: 'openai-compatible'` from `runOpenAiCompatible` and `mode: 'local-cli'` from `runLocalCli` (both full and compact).
- Remove the redundant wall-of-text inventory of ~50+ tool names; rely on the live tool schema / MCP list while keeping core routing anchors (`edit_cells`, `edit_tuplet`, `save_current_song`, `startBar`, `patch_ui_spec`, `get_song_media`, `get_bar_images`, `get_pdf_pages`, `get_song_media_excerpt`, `get_job_status`, `fetch_video_url`).
- Separate environment statement by mode:
  - `openai-compatible` (or omitted): workbench and media access go exclusively through `drumaio` tools; no filesystem or shell tools are available.
  - `local-cli`: `drumaio` MCP handles score edits, approvals and Undo; original media paths returned by `get_song_media` / `get_song_media_excerpt` inside `DRUMAIO_DATA_DIR` may be inspected read-only if the CLI has local file/media tools enabled, while library files must never be mutated outside MCP.
- Add a concise **Skill routing** block naming every domain skill (`drum-transcription-method`, `drum-groove-arrange`, `drum-notation-articulation`, `arrangement-proofreading`, `exact-restoration`, `video-transcription-workflow`, `workbench-customize`) so free-form chat requests still reach built-in drum expertise.

## 2. `dropMedia` Guard (`desktop/agent-runtime.cjs`)
- In `requestTurn`, drop `image_url` only when `/image|vision|modalit/i` matches (and not audio-only), and drop `input_audio` only when `/audio|input_audio|modalit|unsupported.*(content|type|part|block|format)|invalid.*(content|type|part|block)/i` matches.
- Unrelated `400/404/415/422` responses surface immediately without falsely disabling audio for the rest of the run.

## 3. Split Transcription Prompts & Remove Dead Calls (`scripts/desktop_api.py`, `scripts/ai_cli.py`)
- Extract `_score_json_schema_prompt(studio, *, include_source_labels=True, include_top_level_contract=True)` containing `DRUMS`, sixteenth-grid stride rules, meters, `barTimeSignatures`, states, exact `q` events, `barTuplets`, non-invention and playability verification rules.
- `_vision_transcribe_prompt(studio)`: image/video reading instructions + `_score_json_schema_prompt(studio, include_source_labels=True, include_top_level_contract=True)`.
- `_score_repair_prompt(studio, filename, exc, excerpt)`: text-only repair instructions + `_score_json_schema_prompt(studio, include_source_labels=False, include_top_level_contract=True)` + `EXCERPT:`.
- `_agent_triage_prompt(studio)`: autonomous agent preamble + `_score_json_schema_prompt(studio, include_source_labels=True, include_top_level_contract=False)`, eliminating the conflicting standalone top-level schema against `_build_agent_workspace_prompt`'s `{"action":"candidate",...}` contract.
- `_build_agent_workspace_prompt`: instruct cross-checking readable notation with audio when both exist (flagging conflicts rather than suppressing notes) and allow direct inspection of audio/video when supported.
- `analyze_auto_api`:
  - `category == 'score'` (parsed successfully): return `'adopted_parsed'` immediately without a dead LLM round trip.
  - `category == 'audio'`: return `'adt_suggested'` immediately without a dead LLM round trip, clearly noting local ADT or Local CLI Agent / multimodal excerpt options.

## 4. Multimodal Media Endpoints & MCP Tool (`scripts/desktop_api.py`, `desktop/tool-registry.cjs`, `web/src/workbench/editor/levels.ts`, `web/src/workbench/components/AgentDock.tsx`)
- `/api/song-media/excerpt`:
  - Add `audio_quality` query param: `'high'` (default: `-ac 2 -ar 44100 -b:a 128k`) or `'compact'` (`-ac 1 -ar 22050 -b:a 64k`).
  - Include `audio_quality` in the cache key so switching quality never serves a stale file.
  - Raise `frame_count` cap from `8` to `12` (default remains `4`).
- `/api/song-media/pdf-pages`:
  - Locate the song's PDF via `_find_song_pdf(safe_name)` and enforce `_is_inside_root`.
  - Accept `name`, `pages` (e.g. `"1,3-4"`), or `start_page`/`end_page`, and `max_dim` (default `1600`, clamped `600..2400`).
  - Render up to `4` pages per call with `pypdfium2` as JPEG base64 images, returning `totalPages`, `truncated`, and `pages`.
- Register `get_pdf_pages` (`read.library`, tool count 60 -> 61) in `desktop/tool-registry.cjs` returning `__mcpContent` text + image blocks.
- Update `get_song_media_excerpt` schema with `audioQuality` (`"high" | "compact"`) and `frameCount` maximum `12`.
- Update `retranscribePrompt` so PDF songs instruct the Agent to inspect full pages via `get_pdf_pages` plus cropped bars via `get_bar_images`.
- Update `buildExternalMcpPrompt` (zh & en) to list `get_pdf_pages`, `audioQuality`, and route arranging/notation skills alongside `drum-transcription-method`.
