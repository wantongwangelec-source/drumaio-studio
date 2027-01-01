# Proposal: Optimize Agent Prompts, Skill Routing & Multimodal Media Access

## Problem
1. `buildSystemPrompt` repeats ~50+ MCP tool descriptions already sent in tool schemas and duplicates `drum-score-review` instructions, while omitting clear routing to built-in arranging/transcription skills (`drum-transcription-method`, `drum-groove-arrange`, `drum-notation-articulation`, `video-transcription-workflow`).
2. `buildSystemPrompt` tells `local-cli` agents that "no filesystem or shell tools are needed or available" even while `get_song_media` / `get_song_media_excerpt` return real file paths inside `DRUMAIO_DATA_DIR` for direct inspection.
3. `_vision_transcribe_prompt` is appended verbatim into text-only score repair and CLI agent triage, injecting irrelevant visual instructions and conflicting output contracts; `analyze_auto_api` also makes wasted LLM calls for valid parsed scores and pure audio whose backend branch is already hardcoded.
4. `requestTurn` drops all `input_audio` on any `400/404/415/422` whose error message does not match `image|vision|modalit`, even unrelated parameter errors.
5. `get_song_media_excerpt` hard-downmixes audio to mono 22050 Hz / 64 kbps MP3 (losing stereo panning and cymbal transients), caps video excerpts at 8 frames, and chat agents have no way to view original PDF pages (forcing `retranscribePrompt` to say PDF pages cannot be viewed directly).

## Goals
- Make `buildSystemPrompt` concise, mode-accurate (`openai-compatible` vs `local-cli`), and explicit about built-in skill routing (including arranging and transcription experience).
- Keep `compact` mode concise and aligned with the same skill routing.
- Only trigger `dropMedia` for audio when the error indicates audio/modality/content-type incompatibility.
- Split `_vision_transcribe_prompt` into a shared schema/invariant helper plus dedicated visual, text-repair, and CLI-agent triage prompts; eliminate dead LLM calls in `analyze_auto_api` for valid parsed scores and pure audio.
- Upgrade `get_song_media_excerpt` default audio quality to stereo 44.1 kHz / 128 kbps (`audioQuality: "high" | "compact"`), allow up to 12 video frames per excerpt, and add read-only `/api/song-media/pdf-pages` + MCP tool `get_pdf_pages`.
- Update `retranscribePrompt` and `buildExternalMcpPrompt` to reflect PDF page viewing and built-in arranging/notation skills.

## Non-Goals
- Do not change `.dmo` format rules, rational tuplet exactness, or approval/Undo boundaries.
- Do not expose files outside `DRUMAIO_DATA_DIR` or allow agents to mutate library files directly outside MCP.
- Do not silently switch `/api/ai/analyze` to auto-run local OMR/ADT jobs or invent transcriptions for pure audio without user confirmation.
