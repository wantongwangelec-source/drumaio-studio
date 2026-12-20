# Tasks: Agent Multimodal MCP Source Media Tools & Clipboard Copy Fix

- [x] Author OpenSpec `proposal.md`, `design.md`, and `tasks.md`.
- [x] Add tests first in `tests/test_studio_media.py`, `tests/mcp-server.test.mjs`, `tests/desktop-preload-setup.test.mjs`, and `web/src/workbench/components/agentDock.test.tsx`.
- [x] Implement `/api/song-media`, `/api/song-media/bar-images`, and `/api/song-media/excerpt` in `scripts/desktop_api.py`.
- [x] Implement MCP `__mcpContent` passthrough, `get_song_media` / `get_bar_images` / `get_song_media_excerpt` tools, OpenAI-compatible image follow-up, and updated prompts in `desktop/mcp-server.cjs`, `desktop/tool-registry.cjs`, and `desktop/agent-runtime.cjs`.
- [x] Implement Electron clipboard permission fix, `clipboard-write` IPC, `writeClipboardText` preload/bridge, and `copyTextToClipboard` fallback in `desktop/main.cjs`, `desktop/preload.cjs`, `web/src/workbench/api/desktopBridge.ts`, and `web/src/workbench/components/AgentDock.tsx`.
- [x] Run `npm run build`, `npm test`, full `pytest tests scripts -q -p no:cacheprovider`, and restart `npm run dev`.
