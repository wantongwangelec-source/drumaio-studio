# Change: Fix Local CLI MCP Integration & Align Agent Dock Chat UX with Modern Desktop AI Clients

## Why
1. **Local CLI MCP execution fails under user auto-mode / third-party gateways and leaks diagnostics**:
   - Invoking `claude -p ... --output-format text` inherited the user's `~/.claude/settings.json` `auto` permission mode, which fails with `[auto_mode_unchecked]` when requests route through third-party gateways (such as `open.bigmodel.cn` / GLM models), refusing every `mcp__drumaio__*` tool call.
   - `codex`, `gemini`, and `opencode` presets did not inject Drumaio's local MCP server configuration or Drumaio's system prompt / active skills.
   - Raw `stderr` output (e.g. `[claude-code:unrecognized_model] {...}`, `TERM=dumb` warnings) was streamed as `assistant-delta` directly into the assistant message bubble and duplicated into raw error text.
   - Local CLIs ran in plain text mode, so the UI could not display live streaming tool steps or separate thinking/tool activity from the final answer.
2. **Agent Dock conversation UX diverges from modern desktop AI clients (Codex / Antigravity)**:
   - The transcript was capped at `max-height: 280px` inside a scrolling form instead of filling the dock height with a bottom-pinned composer card.
   - Messages rendered as plain `pre-wrap` text inside bordered boxes without Markdown rendering, copy actions, retry, or New Chat controls.
   - Tool calls and tool results dumped noisy raw JSON boxes directly into the message stream instead of collapsible grouped tool-activity timelines.
   - Pressing `Enter` inserted a newline instead of sending (without `Enter` send / `Shift+Enter` newline + IME safety), and `.wb-agent-tabs` inherited a 4-column grid leaving an empty fourth track.

## What Changes
1. **Local CLI Runtime (`desktop/agent-runtime.cjs`)**:
   - Wire Drumaio's policy-gated local MCP server and active-skill system prompt for all 4 built-in presets (`claude`, `codex`, `gemini`, `opencode`):
     - `claude`: `--permission-mode dontAsk --tools "" --allowedTools mcp__drumaio__* --strict-mcp-config --mcp-config <path> --no-session-persistence --output-format stream-json --verbose --include-partial-messages --append-system-prompt <prompt>`. Disables Claude built-in host tools while allowing Drumaio's own MCP server (which enforces `agent-policy.cjs` + `ApprovalModal`), bypassing the third-party gateway `auto` classifier failure.
     - `codex`: `exec --skip-git-repo-check --ephemeral --json -s read-only -c mcp_servers.drumaio.*` with isolated temp working directory.
     - `gemini`: `-p <prompt> -o stream-json --allowed-mcp-server-names drumaio --skip-trust` with an ephemeral `.gemini/settings.json` registering `drumaio` (`trust: true`) inside an isolated temp working directory.
     - `opencode`: `run --format json <prompt>` with `OPENCODE_CONFIG_CONTENT` registering `mcp.servers.drumaio`.
   - Parse structured NDJSON streams (`claude`, `codex`, `gemini`, `opencode`) into normalized `AgentChatEvent` events (`status`, `tool-call`, `tool-result`, `assistant-delta`, `assistant-message`, `error`), normalizing MCP tool prefixes (`mcp__drumaio__*` → tool name).
   - Never forward `stderr` into `assistant-delta`; filter benign CLI startup noise and surface structured error messages plus optional `details` only on failure.
2. **Codex / Antigravity–Aligned Agent Dock UX (`web/src/workbench/components/AgentDock.tsx`, `AgentMarkdown.tsx`, `workbench.css`)**:
   - Full-height flex chat layout: compact header with **New Chat** action, symmetrical 3-column tab track (`.wb-agent-tabs`), full-height auto-scrolling thread viewport, and bottom-pinned unified composer card.
   - Unified composer card: auto-resizing `<textarea>` supporting `Enter` to send, `Shift+Enter` for newline, and IME composition guard (`isComposing`); bottom bar with clickable **Provider / Model / CLI status pill** (opens compact configuration drawer), active skills badge, and primary circular **Send / Stop** button.
   - Rich message presentation: crisp right-aligned user bubbles, clean assistant prose with safe React Markdown rendering (headings, lists, tables, blockquotes, inline code, fenced code blocks with copy), hover Copy action, **collapsible grouped tool-activity timeline** (live spinner while running, expandable step list with args/results), and structured error card with **Retry** and collapsible diagnostic details.
