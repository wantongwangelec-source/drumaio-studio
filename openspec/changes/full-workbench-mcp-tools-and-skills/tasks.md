# Tasks: Full-Workbench MCP Tools, Resources, CommandBus & Built-in Skills

- [x] Backend: add `POST /api/export-file` in `scripts/desktop_api.py` and allow optional `bpm`, `grooveFeel`, `scoreTitle`, `subtitle`, `author` on `POST /api/draft` in `scripts/omr_studio.py`
- [x] MCP & Tool Registry: implement all 16 new cohesive tools + 4 upgraded tools in `desktop/tool-registry.cjs`, dynamic `SERVER_INFO.version` and 4 new MCP resources in `desktop/mcp-server.cjs`, and updated system prompt in `desktop/agent-runtime.cjs`
- [x] Frontend Workbench: extend `WorkbenchCommand` in `web/src/workbench/ui-overlay/types.ts`, implement all handlers in `web/src/workbench/agent/commandBus.ts`, wire full live state & controls in `web/src/App.tsx`, and update `buildExternalMcpPrompt` in `web/src/workbench/components/AgentDock.tsx`
- [x] Built-in Skills: upgrade 4 existing skills and add 4 new workflow skills in `assets/skills/` (8 built-in skills total)
- [x] Tests & Verification: update and add unit/integration tests across `tests/mcp-server.test.mjs`, `tests/skills-manager.test.mjs`, `web/src/workbench/ui-overlay/uiOverlay.test.tsx`, `scripts/test_omr_studio_fetch.py`, then run `npm run build`, `npm test`, and full Python pytest suite
