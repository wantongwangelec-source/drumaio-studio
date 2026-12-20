# Proposal: Agent Multimodal MCP Source Media Tools & Clipboard Copy Fix

## Context
1. When proofreading a drum score, the built-in Agent only had access to the recognized grid and OMR consensus metadata via MCP (`get_song`). It could neither inspect the cropped per-bar source images nor access the original video/audio (or stems) to verify disputed bars or run its own multimodal judgment.
2. Clicking the Copy button (`复制`) under an Agent reply silently failed in Electron because `setPermissionRequestHandler` in `desktop/main.cjs` only allowed `['media']` and `AgentDock.tsx` only tried `navigator.clipboard?.writeText(...)` with no native IPC or `execCommand` fallback.

## Goals
1. Expose read-only backend endpoints (`/api/song-media`, `/api/song-media/bar-images`, `/api/song-media/excerpt`) strictly confined to `DRUMAIO_DATA_DIR`, returning bar image inventories, exact file paths for original video/audio/stems/PDF inside the data dir, resized base64 bar crops with timestamps and sparse hits, and optional video frame/audio excerpts.
2. Enable MCP multimodal content block passthrough (`text`, `image`, `audio`) in `desktop/mcp-server.cjs` and OpenAI-compatible image follow-up in `desktop/agent-runtime.cjs`.
3. Register three `read.library` MCP tools in `desktop/tool-registry.cjs`:
   - `get_song_media`
   - `get_bar_images`
   - `get_song_media_excerpt`
4. Fix clipboard copying across Electron and browser preview via permission allowance (`clipboard-sanitized-write`, `clipboard-write`), native `clipboard-write` IPC (`window.drumaio.writeClipboardText`), and a multi-tier `copyTextToClipboard` helper in `AgentDock.tsx`.

## Non-Goals
- Never expose files outside `DRUMAIO_DATA_DIR`.
- Never auto-modify scores during read-only media inspection.
- Do not change the `.dmo` format contract or round rational tuplets.
