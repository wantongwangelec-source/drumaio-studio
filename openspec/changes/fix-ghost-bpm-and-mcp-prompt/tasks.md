# Tasks

- [x] Inspect ghost note rendering, per-bar BPM label placement, and AgentDock MCP panel.
- [x] Add TDD tests in `web/src/drummer-shared/drummerShared.test.tsx` (gray ghost noteheads & parens for solo + mixed chords + legend; per-bar BPM clearance above high cymbals/stems/accents/tuplets & inside `viewBox`) and `web/src/workbench/components/agentDock.test.tsx` (one-click Copy Agent Prompt & collapsible preview).
- [x] Implement gray ghost styling and collision-free per-bar BPM layout in `web/src/drummer-shared/utils/vexflowRenderer.ts`.
- [x] Implement `buildExternalMcpPrompt` and the one-click Copy Agent Prompt button + preview in `web/src/workbench/components/AgentDock.tsx`.
- [x] Run `npm run build`, `npm test`, and Python `pytest` to verify zero regressions.
