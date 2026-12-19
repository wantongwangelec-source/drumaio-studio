# Tasks: Fix Local CLI MCP Integration & Align Agent Dock Chat UX

- [x] 1. Add unit tests in `tests/agent-runtime.test.mjs` covering:
  - `claude` preset args (`--permission-mode dontAsk`, `--tools ""`, `--allowedTools mcp__drumaio__*`, `--strict-mcp-config`, `--output-format stream-json`, `--append-system-prompt`),
  - `codex`, `gemini`, and `opencode` MCP wiring and temp workspace cleanup,
  - NDJSON stream parsing (`claude`, `codex`, `gemini`, `opencode`) emitting `tool-call`, `tool-result`, `assistant-delta`, and normalized tool names,
  - `stderr` isolation (benign stderr never emitted as `assistant-delta`; failure extracts clean error + `details`).
- [x] 2. Implement preset wiring, temp CLI workspace lifecycle, NDJSON stream parser, and `stderr` isolation in `desktop/agent-runtime.cjs`.
- [x] 3. Live-verify `claude` CLI on macOS against a mock Drumaio MCP server confirming `exit 0`, zero `[auto_mode_unchecked]`, structured tool events, and clean stdout/stderr separation.
- [x] 4. Add/update frontend unit tests in `web/src/workbench/components/agentDock.test.tsx` for Codex/Antigravity chat UX:
  - Markdown rendering (headings, bold, inline code, code blocks, lists),
  - Grouped collapsible tool-activity timeline with live & expandable step details,
  - `Enter` send / `Shift+Enter` newline / IME `isComposing` guard & `Stop` button while running,
  - New Chat reset, Copy message, Retry failed turn & collapsible error details,
  - Provider/CLI selector pill & compact configuration drawer.
- [x] 5. Implement `web/src/workbench/components/AgentMarkdown.tsx`, update `web/src/workbench/ui-overlay/types.ts`, refactor `web/src/workbench/components/AgentDock.tsx`, and update `web/src/workbench/styles/workbench.css`.
- [x] 6. Run full checks (`npm run build`, `npm test`, `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`) and verify clean pass.
