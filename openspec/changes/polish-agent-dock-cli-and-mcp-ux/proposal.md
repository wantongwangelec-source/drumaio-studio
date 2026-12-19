# Change: Polish Agent Dock MCP UX, Expand Chinese Local CLIs, and Eliminate Dangerous MCP Env Overrides

## Why
1. **Strict MCP hosts (including Gemini CLI and Gemini-derived CLIs like Qwen Code) reject `ELECTRON_RUN_AS_NODE` in MCP server `env`**:
   - Both `desktop/agent-runtime.cjs` and `desktop/mcp-server.cjs` unconditionally emitted `ELECTRON_RUN_AS_NODE: "1"` in `mcpServers.drumaio.env`.
   - Gemini CLI blocks this with `Blocked dangerous environment variable override for MCP server 'drumaio': ELECTRON_RUN_AS_NODE`, preventing the `drumaio` MCP server from starting.
2. **External MCP mode in Chat tab lacks direct navigation**:
   - When the provider is set to External MCP Only (`external-mcp`), the bottom composer only showed a disabled textarea and disabled Send button instead of a clear prompt and direct jump button to the Connect & Safety (`连接与权限`) tab.
3. **Local CLI detection lacks mainstream Chinese AI coding CLIs and clutters the panel with uninstalled entries**:
   - Only `claude`, `codex`, `gemini`, and `opencode` were detected. Common Chinese CLIs (`qwen`, `kimi`, `codebuddy`, `iflow`, `qodercli`) were missing.
   - Displaying uninstalled CLIs (`Not Found` / `未检测到`) cluttered the compact Agent Dock; uninstalled CLIs should be hidden, keeping only detected CLIs plus the `custom` CLI option.
4. **Connect & Safety tab action button hierarchy**:
   - In the Connect & Safety (`连接与权限`) tab, the action buttons (`一键复制 Prompt` / `Copy Agent Prompt`, `复制配置` / `Copy Config`, and `停止服务` / `启动服务`) were placed at the top above the server details and preview toggles instead of cleanly grouped at the bottom of the MCP connection card.

## What Changes
1. **Safe MCP Stdio Launcher (`desktop/mcp-launcher.cjs`, `desktop/mcp-server.cjs`, `desktop/agent-runtime.cjs`, `desktop/mcp-stdio.cjs`)**:
   - Introduce `resolveMcpStdioSpec` so `ELECTRON_RUN_AS_NODE` is **never** placed in `mcpServers.drumaio.env`:
     - When `execPath` is already a plain `node` / `node.exe` binary, use it directly without `ELECTRON_RUN_AS_NODE`.
     - When `execPath` is an Electron binary and `stdioScript` is a regular file outside `.asar`, prefer a verified standalone system `node` binary if available; otherwise generate a small self-contained launcher wrapper inside `dataRoot` (`mcp-stdio-launcher.sh` on Unix with mode `0700`, or `mcp-stdio-launcher.cmd` invoked via `cmd.exe /d /c` on Windows) that exports `ELECTRON_RUN_AS_NODE=1` internally before execing Electron.
   - Add a `node:http` fallback in `desktop/mcp-stdio.cjs` so any system Node version works reliably with `http://127.0.0.1` loopback.
2. **Antigravity & Chinese Local CLI Support (`desktop/agent-settings.cjs`, `desktop/agent-runtime.cjs`, `web/src/workbench/ui-overlay/types.ts`)**:
   - Add `agy` (Antigravity CLI), `qwen` (Qwen Code), `kimi` (Kimi CLI), `codebuddy` (Tencent CodeBuddy Code), `iflow` (iFlow CLI), and `qodercli` (Qoder CLI) to `CLI_PRESETS`, `DETECTED_CLI_IDS`, and `buildCliSearchDirs`.
   - Wire headless flags, isolated MCP config injection (ephemeral workspace plugin `.agents/plugins/drumaio/` with `plugin.json`, `mcp_config.json`, and `rules/AGENTS.md` for `agy`; `.qwen/settings.json`; `--mcp-config-file` for `kimi`; `--mcp-config` for `codebuddy`; `.iflow/settings.json`; `.qoder/settings.json` + `.mcp.json` for `qodercli`), and structured stream parsing (`agy` `event: init | step_update | result | error` NDJSON with `call_mcp_tool` unwrapping, plus Kimi JSONL `role: "assistant"` / `tool_calls` / `role: "tool"` / `role: "meta"`).
3. **Agent Dock UX (`web/src/workbench/components/AgentDock.tsx`, `web/src/workbench/styles/workbench.css`)**:
   - **External MCP bottom guidance**: When `settings.provider === "external-mcp"`, show an explicit notice inside the bottom composer area with a primary action button (`前往连接与权限` / `Open Connect & Safety`) that jumps directly to the `mcp` tab (and also offer a quick jump button in the External MCP config drawer).
   - **Hide uninstalled CLIs**: Filter detected CLI chips and the CLI preset dropdown to installed CLIs (`available === true`) plus `custom`, auto-selecting the first installed CLI (or `custom`) if the current draft is uninstalled, and displaying a concise hint when no CLIs are installed.
   - **Connect & Safety button placement**: Move the one-click Copy Agent Prompt, Copy Config, and Stop/Start MCP Server action buttons to the bottom footer bar of the MCP connection card, below the status badge, endpoint URL, description, and expandable Prompt/JSON previews.
