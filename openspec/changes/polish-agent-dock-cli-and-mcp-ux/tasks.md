# Tasks: Polish Agent Dock MCP UX, Expand Chinese Local CLIs, and Eliminate Dangerous MCP Env Overrides

- [x] Add/update unit tests in `tests/agent-runtime.test.mjs`, `tests/mcp-server.test.mjs`, and `web/src/workbench/components/agentDock.test.tsx` before implementation
- [x] Create `desktop/mcp-launcher.cjs` and update `desktop/mcp-server.cjs`, `desktop/agent-runtime.cjs`, and `desktop/mcp-stdio.cjs` so `ELECTRON_RUN_AS_NODE` is never emitted in MCP `env`
- [x] Add Chinese CLI presets (`qwen`, `kimi`, `codebuddy`, `iflow`, `qodercli`) in `desktop/agent-settings.cjs`, `desktop/agent-runtime.cjs`, and `web/src/workbench/ui-overlay/types.ts`, including MCP wiring and Kimi JSONL stream parsing
- [x] Add Antigravity CLI (`agy`) preset, ephemeral `.agents/plugins/drumaio/` MCP plugin + `rules/AGENTS.md` injection, `stream-json` (`init`/`step_update`/`result`) parser, and unit + live verification
- [x] Update `web/src/workbench/components/AgentDock.tsx` and `web/src/workbench/styles/workbench.css`:
  - [x] Show bottom hint + direct jump button to Connect & Safety tab when Chat Agent is in `external-mcp` mode
  - [x] Hide uninstalled CLIs (`available === false`) in Local CLI detection chips and preset selector while keeping `custom`
  - [x] Move one-click Copy Prompt, Copy Config, and Stop/Start MCP buttons to the bottom of the Connect & Safety MCP card
- [x] Run `npm run build`, `npm test`, and `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`
