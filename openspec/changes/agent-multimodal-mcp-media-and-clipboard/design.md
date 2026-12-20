# Design: Agent Multimodal MCP Source Media Tools & Clipboard Copy Fix

## Backend Read-Only Endpoints (`scripts/desktop_api.py`)
All routes validate song names with `studio.valid_name(name)` and confine resolved paths strictly inside `studio.ROOT`:
1. **`GET /api/song-media?name=...`**:
   - Returns `{ ok, name, totalBars, barImages: { count, barsWithImage, barsWithoutImage, dirPath }, fullScore: { exists, path }, video: { exists, path, sizeBytes, durationSec, width, height, fps }, audio: { exists, path, sizeBytes }, pdf: { exists, path, sizeBytes }, stems: [...] }`.
2. **`GET /api/song-media/bar-images?name=...&bars=...&start_bar=...&end_bar=...&include_full_score=...`**:
   - Accepts 1-based CSV `bars` or `start_bar`/`end_bar` (capped at 8 bars per call).
   - Maps each bar through its `imgBar` field to `music/<name>/bars/bar{imgBar:03d}.png`.
   - Uses `cv_io.imread_unicode` (Windows Unicode-safe), resizes wide images to max width `1200px`, encodes PNG base64.
   - Returns per-bar metadata: `bar` (1-based), `imgBar`, `hasImage`, `startSec`, `endSec`, sparse `hits`, `tuplets`, plus optional resized `fullScore`.
3. **`GET /api/song-media/excerpt?name=...&mode=both&start_bar=...&end_bar=...&start_sec=...&end_sec=...&frame_count=4&stem=mix&include_audio_base64=false`**:
   - Resolves `[start_sec, end_sec]` from 1-based bar numbers (using `bpm`, `barBpm`, `meter`, `offsetMs`) or explicit seconds (max span `30s` for audio clips, `frame_count` clamped `1..8`).
   - Extracts JPEG keyframes (`cv2.VideoCapture`, max width `1024px`, q=`82`) when `mode in ('video-frames', 'both')` and video exists.
   - Extracts audio clips via `ffmpeg` (when available) into `studio.ROOT / '.cache' / 'agent_media' / ...mp3` when `mode in ('audio', 'both')` and source audio/stem/video exists. Includes `dataBase64` only when `include_audio_base64=true` and size ≤ `2MB`.
   - Always includes `videoPath`, `audioPath`, `stems`, and `clipPath` so capable Agents can also process the original files directly.

## MCP Multimodal Passthrough & Tool Registry
- **`desktop/mcp-server.cjs`**: in `tools/call`, if the handler returns `{ __mcpContent: [...] }`, emit `{ content: result.__mcpContent }` directly instead of JSON-stringifying base64 blobs into a text block.
- **`desktop/tool-registry.cjs`**: register `get_song_media`, `get_bar_images`, and `get_song_media_excerpt` under `read.library`. If `args.name` is omitted, resolve active song name via `dispatchWorkbench({ type: 'get_workbench_state' })`. Strip `dataBase64` from the JSON summary text block and emit native `{ type: 'image', data, mimeType }` (and optional `{ type: 'audio', data, mimeType }`) blocks.
- **`desktop/agent-runtime.cjs`**:
  - In `executeToolCall` & `runOpenAiCompatible`: for `{ __mcpContent }`, pass text blocks into `role: 'tool'` and queue image blocks into a follow-up `role: 'user'` multimodal message with `image_url` data URLs.
  - Update `buildSystemPrompt` to document the 3 new tools and encourage verifying disputed bars against original images/video/audio.

## Clipboard Copy Fix
- **`desktop/main.cjs`**: import `clipboard` from `electron`, allow `clipboard-sanitized-write` & `clipboard-write` in `setPermissionRequestHandler`, and register trusted `ipcMain.handle('clipboard-write', ...)`.
- **`desktop/preload.cjs`** & **`web/src/workbench/api/desktopBridge.ts`**: expose `writeClipboardText(text)`.
- **`web/src/workbench/components/AgentDock.tsx`**: add `copyTextToClipboard(text, bridge)` with fallback order `bridge.writeClipboardText` → `navigator.clipboard.writeText` → hidden `<textarea>` + `document.execCommand('copy')`, throwing only if every method fails. Also update `buildExternalMcpPrompt` to list the 3 new media tools.
