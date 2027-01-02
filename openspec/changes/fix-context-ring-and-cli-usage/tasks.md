# Tasks

- [x] Update tests in `tests/agent-runtime.test.mjs` and `web/src/workbench/components/agentDock.test.tsx` (Codex empty-window `premium` event fallback, `hint: 'codex /status'`, popover `refresh: true`, preset switch reset, run `done` refresh, default-model `cliContextWindows`, `system` tool estimate, missing `readCliUsage` message).
- [x] Fix `readCodexLocalUsage` in `desktop/agent-runtime.cjs`.
- [x] Fix `contextStats`, ring arc minimum, `cliUsage` refresh/reset/staleness guards, credits/timestamp rendering, and missing-IPC copy in `web/src/workbench/components/AgentDock.tsx`.
- [x] Run full verification gate (`npm run typecheck`, `npm run build`, `npm test`, `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`, and macOS arm64 temp-dir packaged smoke test).
