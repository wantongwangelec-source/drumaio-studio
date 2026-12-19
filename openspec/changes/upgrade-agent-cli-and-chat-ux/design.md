# Design: Local CLI MCP Bridge & Codex/Antigravity-Aligned Agent Chat

## 1. Security & Permission Boundary for Local CLIs
- Drumaio Studio's local MCP server (`desktop/mcp-server.cjs`) routes every `tools/call` through `desktop/tool-registry.cjs` and `desktop/agent-policy.cjs`.
- Mutating score operations (`editor.mutate`, `library.write`, `library.destructive`, `ui.interaction`, `ui.widget`) continue to require explicit user approval in `ApprovalModal.tsx`, while hard-deny categories (`secrets`, `updater`, `policy`, `shell`, `fs-outside-data`) remain unbypassable.
- Therefore, when launching headless local CLIs from Drumaio's built-in Agent Dock:
  - We MUST NOT grant unrestricted host shell/file write permissions to the CLI.
  - Instead, we scope permissions tightly to Drumaio's own policy-gated `drumaio` MCP server:
    - `claude`: `--permission-mode dontAsk --tools "" --strict-mcp-config --mcp-config <tmp> --allowedTools mcp__drumaio__*` (disables all Claude built-in tools; prevents Claude's `auto` mode classifier from blocking MCP calls on third-party gateways).
    - `codex`: `-s read-only --ephemeral --skip-git-repo-check` + `-c mcp_servers.drumaio.*` running inside an isolated temporary working directory.
    - `gemini`: `-o stream-json --allowed-mcp-server-names drumaio --skip-trust` inside an isolated temporary working directory containing `.gemini/settings.json` with only the `drumaio` MCP server (`trust: true`).
    - `opencode`: `run --format json` with `OPENCODE_CONFIG_CONTENT` declaring only `mcp.servers.drumaio`.
  - Temporary config files and temporary CLI working directories are always deleted in `finally`.

## 2. Structured NDJSON Stream Normalization & Stderr Isolation
- `createCliStreamParser({ preset, runId, emit })` buffers partial chunks line-by-line on `stdout` and parses valid JSON lines according to preset/event shape:
  - Normalizes MCP tool names (`mcp__drumaio__edit_cells`, `drumaio__edit_cells`, `drumaio:edit_cells` → `edit_cells`).
  - Emits `status` transitions (`waiting-cli`, `running`, `thinking`, `calling-tool`), `tool-call` (with `callId`, `tool`, `args`), `tool-result` (with `callId`, `tool`, `ok`, `result`/`error`), and `assistant-delta`.
  - Falls back cleanly to plain-text `assistant-delta` for `custom` preset, custom `cliArgs`, or non-JSON lines.
- `stderr` is collected purely for diagnostics and NEVER emitted as `assistant-delta`.
  - On exit code `0`, `stderr` is discarded (preventing `[claude-code:unrecognized_model]` or `TERM=dumb` warnings from polluting chat).
  - On non-zero exit (or structured stream error), benign diagnostic lines are stripped when building the primary error message; full raw stderr is attached in `event.details` for optional user inspection.

## 3. Agent Dock Layout & Conversation Model
- **Turn-based conversation rendering**:
  - Group transcript items logically by `runId` (or user/assistant turn) while keeping flat transcript state simple:
    - User bubble (right-aligned, compact rounded card).
    - Assistant turn:
      1. Optional **Tool Activity Accordion** grouping all `tool-call` / `tool-result` steps for that `runId`. Shows live status spinner while any call is pending or run is active, and summarizes completed calls (`Used N tools · ...`) with click-to-expand details (tool name, status badge, formatted args & result).
      2. **Assistant Markdown Body** rendered via a zero-XSS React Markdown component (`AgentMarkdown.tsx` — no `dangerouslySetInnerHTML`), supporting headings, paragraphs, bold/italic/strikethrough, inline code, fenced code blocks with copy button, lists, blockquotes, and tables.
      3. Hover actions: Copy response text.
    - Structured Error callout with concise message, **Retry** button (resends that turn's user prompt), and collapsible **Details** toggle when `details` is present.
- **Full-height layout & Composer**:
  - `.wb-agent-tabs` explicitly uses `grid-template-columns: repeat(3, 1fr)`.
  - `.wb-agent-dock-body` is a non-scrolling flex column (`overflow: hidden`); `.wb-agent-dock-body .ui-tabs-panel` preserves `overflow: visible` (matching existing layout contract) while `.wb-agent-chat-shell` fills 100% height with `.wb-agent-transcript` (`flex: 1; overflow-y: auto`) and bottom-pinned `.wb-agent-composer-wrap`.
  - Composer card combines borderless auto-sizing `<textarea>` + bottom toolbar (`Provider/CLI selector pill` that toggles inline config drawer, active skills shortcut pill, and primary `Send` / `Stop` icon button).
  - `Enter` sends (when not composing IME and not `Shift+Enter`); `Shift+Enter` inserts newline.
  - Header adds a **New Chat** button to clear transcript and start a fresh thread cleanly.
