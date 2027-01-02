## ADDED Requirements

### Requirement: Recover valid Codex quota windows past empty-window records
`readCodexLocalUsage` SHALL scan recent `~/.codex/sessions/**/*.jsonl` files (up to 10 most recent, last 512KB each) backwards and SHALL NOT stop on auxiliary `rate_limits` entries (such as `limit_id: "premium"`) whose `primary` and `secondary` windows are null.

#### Scenario: Auxiliary empty-window record precedes valid codex record
- **WHEN** a newer `rate_limits` line has `plan_type: "plus"`, `credits`, and null `primary`/`secondary`, and an earlier line (same file or older recent file) has valid `primary`/`secondary` windows
- **THEN** `readCliUsage('codex')` returns those valid `windows`, merges newer `plan`/`credits` metadata, and sets `updatedAt` to the windowed record's timestamp

#### Scenario: No windows exist in any recent session
- **WHEN** recent session files contain only `plan_type` or `credits` with null windows
- **THEN** `readCliUsage('codex')` returns `hint: 'codex /status'` alongside any `plan`/`credits` so the UI does not falsely claim the CLI lacks quota support

#### Scenario: Unlimited credits and missing timestamp fallback
- **WHEN** `credits.unlimited` is `true` and a session line has no `timestamp`
- **THEN** `credits` is `"unlimited"` and `updatedAt` falls back to the file's ISO `mtimeMs`

### Requirement: Keep CLI usage state fresh and isolated across presets
`AgentDock` SHALL clear stale `cliUsage` when provider/preset/command changes, discard out-of-order async responses, refresh instant local-file presets (`codex`, `claude`) on popover open and run `done`, and keep subprocess CLIs (`agy`, `opencode`) strictly manual.

#### Scenario: Preset switch clears stale quota and ignores late response
- **WHEN** a slow `readCliUsage` call for `codex` resolves after switching `cliPreset` to `claude`
- **THEN** the stale `codex` result is discarded and never overwrites `claude`'s quota display

#### Scenario: Popover open and run done force fresh local read
- **WHEN** the user opens or reopens the quota popover on `codex`/`claude`, or an active run emits `done`
- **THEN** `bridge.readCliUsage` is invoked with `refresh: true`

#### Scenario: Subprocess CLIs remain manual
- **WHEN** the user opens the quota popover on `agy` or `opencode`
- **THEN** `bridge.readCliUsage` is not called until the user clicks Query

### Requirement: Accurate missing-IPC, credits, and timestamp display
The quota popover SHALL distinguish missing desktop IPC from unsupported CLIs, show `credits` even without `windows`, and display a short local timestamp for `session` snapshots.

#### Scenario: Missing readCliUsage bridge
- **WHEN** `settings.provider === "local-cli"` and `bridge.readCliUsage` is undefined
- **THEN** the popover explains that local CLI quota requires the desktop app (or restarting it after updates)

#### Scenario: Credits-only response with hint
- **WHEN** `cliUsage` has `credits` and `hint` with `windows: []`
- **THEN** the popover renders the `Credits` row and the terminal hint

### Requirement: Context window ring reflects system/tool schemas and default models
`contextStats` SHALL include estimated base system prompt + active tool schema tokens (`500 + countUnlockedTools(activeSkills) * 210`), resolve `cliContextWindows` using `cliDefaultModels[cliPreset]` when `cliModel` is blank, and render a visible minimum SVG arc (`0.025`) whenever `total > 0`.

#### Scenario: Default model window lookup
- **WHEN** `settings.cliPreset === "codex"`, `settings.cliModel === ""`, and `discoverCliModels` returns `defaultModel: "gpt-6.3-astra"` with `contextWindow: 272000`
- **THEN** the context popover shows `272k tokens` instead of the `200k` fallback

#### Scenario: Tool tier change updates system token estimate
- **WHEN** the user switches from `minimal` (16 tools) to `full` (32 tools)
- **THEN** the `System & tools` (`系统与工具`) estimate increases accordingly and updates the ring arc
