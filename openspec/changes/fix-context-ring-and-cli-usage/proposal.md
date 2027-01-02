# Fix Context Window Ring & CLI Usage Quota Lookup

## Why

1. On real Codex CLI installations, the newest `rate_limits` event in `~/.codex/sessions/**/*.jsonl` can be a `limit_id: "premium"` record with `primary: null` and `secondary: null` while the preceding `limit_id: "codex"` record holds valid `5h` and `7d` usage windows. `readCodexLocalUsage` stopped on the first record with `plan_type`/`credits`, returning `windows: []` without a `hint`, which made the UI display `"当前 CLI 未提供订阅余额查询接口。"`.
2. In `AgentDock.tsx`, reopening the context/quota popover called `readCliUsage(..., refresh: false)` (serving cached results), switching `cliPreset`/`cliCommand` left the previous CLI's `cliUsage` in state, and finishing an agent run did not refresh quota.
3. `contextStats` omitted base system prompt + active tool schema tokens, failed to resolve `cliContextWindows` when `cliModel` was empty (default model), and rendered a sub-pixel SVG arc for small ratios, making the ring appear frozen while closed.
4. When `bridge.readCliUsage` is unavailable (browser mode or an un-restarted Electron main process), the fallback copy blamed the CLI instead of explaining that desktop IPC is required.

## What Changes

- Scan past empty-window `rate_limits` records in `readCodexLocalUsage` to recover the latest valid `windows`, merge newer `plan`/`credits` metadata if present, and fall back to `hint: "codex /status"` when no windows exist.
- Clear stale `cliUsage` on provider/preset/command change (with sequence guarding), pass `refresh: true` when opening the popover for instant local-file presets (`codex`/`claude`), and refresh after run `done` (keeping `agy` and `opencode` manual-only).
- Display `credits` even without `windows`, format snapshot timestamp (`updatedAt`), and show an accurate message when `bridge.readCliUsage` is missing.
- Include estimated system prompt + active tool schema tokens in `contextStats` (`系统与工具` / `System & tools`), resolve `cliContextWindows` using `cliDefaultModels[cliPreset]` when `cliModel` is blank, and enforce a minimum visible SVG arc when `total > 0`.
