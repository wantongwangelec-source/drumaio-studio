# Design

## Codex Session Snapshot Parsing (`desktop/agent-runtime.cjs`)

In `readCodexLocalUsage(codexHome)`:
- Iterate through the 10 most recent `.jsonl` files under `sessions/`, reading the last 512KB of each file in reverse line order.
- When encountering a `rate_limits` object:
  - Parse `primary` and `secondary` via `parseCodexWindow`.
  - If `windows.length === 0`: save the newest metadata (`plan`, `credits`, `updatedAt`) into `fallbackMeta` if not already set, and **continue scanning** instead of returning immediately.
  - If `windows.length > 0`: return `{ source: 'session', windows, stats: [], plan, credits, updatedAt }`, preferring the entry's own `plan`/`credits` and filling gaps from `fallbackMeta`.
- If no windowed entry is found across the recent files, return `fallbackMeta` with `hint: 'codex /status'` (or `null` so the caller sets `hint: 'codex /status'`).

## Refresh & State Lifecycle (`web/src/workbench/components/AgentDock.tsx`)

- Add `cliUsageReqRef` counter to discard stale async responses after preset/command/provider changes.
- On changes to `settings.provider`, `settings.cliPreset`, or `settings.cliCommand`, reset `cliUsage` to `null` and increment `cliUsageReqRef`.
- On popover open for instant local-file presets (`codex`, `claude`), call `loadCliUsage(true)` (reads local files directly without subprocess/network). Keep `agy` and `opencode` strictly manual until Query is clicked.
- On streamed `done` event, if active provider is `local-cli` and preset is `codex` or `claude`, call `loadCliUsageRef.current(true)`.
- Fallback rendering in the quota popover:
  - If `settings.provider === 'local-cli' && !bridge?.readCliUsage`, explain that local CLI quota requires the desktop app (or restarting it after updates).
  - If `cliUsage.credits` is present without `windows`, render the `Credits` row alongside any `hint`.
  - When `cliUsage.source === 'session'` and `updatedAt` is present, show a compact local timestamp.

## Context Window Ring (`web/src/workbench/components/AgentDock.tsx`)

- Compute `activeCliModel = settings.cliModel?.trim() || cliDefaultModels[settings.cliPreset]?.trim() || ""` and look up `cliContextWindows[`${settings.cliPreset}:${activeCliModel}`]`.
- Estimate `system` tokens as `500 + countUnlockedTools(settings.activeSkills) * 210` (measured against serialized `desktop/tool-registry.cjs` schemas: 16 core ≈ 3.3k, 23 standard ≈ 5.1k, 32 full ≈ 6.7k) and include it in `total` and the popover breakdown grid.
- Render the SVG ring arc using `contextStats.total > 0 ? Math.max(0.025, contextStats.ratio) : 0` so non-zero context is visibly represented while closed.
