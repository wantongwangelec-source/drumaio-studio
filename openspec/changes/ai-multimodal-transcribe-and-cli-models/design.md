# Design: Local CLI Model & Thinking Effort Discovery + Unrestricted Multi-Format AI Transcription

## 1. Local CLI Model & Thinking Effort Settings, Injection & Discovery

### 1.1 Shared Settings Schema (`desktop/agent-settings.cjs`, `scripts/ai_cli.py`)
- Add fields to `agent-settings.json` (preserving `encryptedKey` and unrelated fields):
  - `cliModel: string` (default `""`, max 200 chars, rejects `[\r\n\0]`).
  - `cliEffort: string` (default `""`, lowercase value in `CLI_EFFORT_LEVELS = ["", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]`).
- Both Electron `agentSettings.readPublic()` and Python `ai_cli.read_agent_cli_config()` expose `cliModel` and `cliEffort` without ever exposing `encryptedKey`.

### 1.2 Incremental Preset Argument Injection (`desktop/agent-runtime.cjs`, `scripts/ai_cli.py`)
- Per-preset effort capability map (`CLI_EFFORT_SUPPORT`):
  - `claude`: `["low", "medium", "high", "xhigh", "max"]` -> `--model <m>`, `--effort <e>`
  - `codex`: `["minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]` -> `-m <m>`, `-c model_reasoning_effort=<e>` (inserted after `exec`, before positional prompt)
  - `agy`: `["none", "low", "medium", "high", "xhigh", "max"]` -> `--model <m>`, `--effort <e>`
  - `opencode`: `["minimal", "low", "medium", "high", "max"]` -> `-m <m>`, `--variant <e>` (inserted after `run`, before positional prompt)
  - `custom`: `["none", "minimal", "low", "medium", "high", "xhigh", "max"]`
  - `gemini`, `qwen`, `kimi`, `codebuddy`, `iflow`, `qodercli`: `[]` -> `--model <m>`
- Template vs. Extra Args rule:
  - When `cliArgs` is non-empty AND (`preset === "custom"` OR contains `{{prompt}}` / `{{mcpConfig}}` / `{{images}}` / `{{imageDir}}` / `{{model}}` / `{{effort}}`), treat it as a full template and expand placeholders (still respecting vision's rule that built-in presets ignore `{{mcpConfig}}` templates).
  - Otherwise, keep the preset's built-in structured JSON / MCP / vision args intact, inject `buildCliModelEffortArgs(...)`, and append any plain extra `cliArgs` tokens before the positional prompt.

### 1.3 Multi-Source Model Discovery
- Shared return shape across Electron IPC (`agent-discover-cli-models`) and FastAPI (`GET /api/ai/cli-models?preset=...&command=...&refresh=...`):
  ```json
  {
    "preset": "codex",
    "source": "command | cache | config | preset | none",
    "models": [{ "id": "...", "label": "...", "efforts": ["..."], "defaultEffort": "..." }],
    "defaultModel": "",
    "efforts": ["..."],
    "supportsEffort": true,
    "cached": false,
    "error": ""
  }
  ```
- 60s in-memory TTL cache keyed by `${preset}|${command || ""}`, bypassed when `refresh=true` or when custom test `env`/`homeDir` overrides are passed.
- Always strip ANSI escape codes and spawn via `buildCliSpawnSpec` / `build_cli_spawn_spec` with strict 4s timeout and process-tree kill on timeout (`opencode models` can stall refreshing `models.dev`).
- Sources per preset:
  - `agy`: `agy models` tab-separated `<id>\t<label>`.
  - `codex`: `${CODEX_HOME:-~/.codex}/models_cache.json` (filtering `visibility !== "hide"`, extracting `supported_reasoning_levels` and `default_reasoning_level`) + `config.toml` top-level `model = "..."`.
  - `opencode`: `opencode models` (filtering `INFO|WARN|DEBUG|ERROR` log lines, keeping `provider/model` entries up to 200).
  - `claude`: `~/.claude/settings.json` (`model`) + official aliases (`sonnet`, `opus`, `haiku`).
  - `gemini`: `~/.gemini/settings.json` if present + curated `gemini-2.5-pro`, `gemini-2.5-flash`.
  - Others / `custom`: config hint if found, otherwise `source: "none"` (editable combobox fallback).

### 1.4 Shared `CliModelPicker` (`web/src/workbench/components/CliModelPicker.tsx`)
- Calls `window.drumaio.discoverCliModels` in Electron mode or `GET /api/ai/cli-models` in browser `dev:web` mode.
- Guards against stale async responses when switching presets quickly.
- Offers clickable model dropdown (`Follow CLI default`, discovered models, `Custom / Manual…`) + editable input fallback + Refresh button + status badge.
- Offers thinking effort dropdown scoped to the selected model's `efforts` (falling back to preset `efforts`) when `supportsEffort` is true.
- Integrated in **AgentDock**, **SettingsModal (AI tab)**, and **AIImportModal**.

## 2. Unrestricted Multi-Format AI Transcription (Hybrid Route A + Route B)

### 2.1 Accepted Formats & Source Probing
- `IMAGE_EXTS`: `.jpg`, `.jpeg`, `.png`, `.webp`
- `PDF_EXTS`: `.pdf`
- `VIDEO_EXTS`: `.mp4`, `.mov`, `.mkv`, `.webm`, `.avi`
- `AUDIO_EXTS`: `.mp3`, `.wav`, `.m4a`, `.aac`, `.flac`, `.ogg`, `.opus`
- `SCORE_EXTS`: `.mid`, `.midi`, `.musicxml`, `.xml`, `.mxl`, `.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`, `.gp6`, `.gp7`, `.gp8`, `.gtp`, `.dmo`, `.json`, `.zip`
- `ALL_AI_EXTS` = union of all five sets.
- `probe_source_meta(raw, filename)` extracts category, size, suffix, duration/fps/hasAudio (media via bundled FFmpeg), and pageCount (PDF via `pypdfium2`).

### 2.2 Confined Read-Only Helper Tool (`scripts/ai_transcribe_tools.py`)
- Executed via `sys.executable` with required `--work-dir <dir>`; every input/output path is resolved and asserted inside `work_dir` (rejecting traversal).
- Subcommands:
  - `probe`
  - `extract-frames` (`--smart --max N` | `--start S --end E --count N` | `--times t1,t2,...`)
  - `render-pdf` (`--pages 1-12` or `1,3,5`, `--max-dim 2400`)
  - `extract-audio` (writes `work_dir/audio.mp3`)
  - `parse-score` (runs `omr_studio_import.parse_score`, writes lossless `work_dir/parsed_score.json`, prints compact summary)
  - `run-adt` (best-effort local ADT draft into `work_dir/adt_draft.json`; returns clear `{ok: false, error}` if sidecar/models unavailable)
  - `validate-candidate <file>` (dry-run validates JSON inside `work_dir` using `desktop_api._finalize_ai_candidate`)

### 2.3 Route A (`analyze_auto_api`) — Unified Smart Orchestrator
- `score`: deterministically parses via `parse_score`; sends compact summary (or error + safe UTF-8 excerpt for text score formats) to the configured API model. Clean adoption passes the full parsed structure directly to `_finalize_adopted_parsed_candidate` (zero tuplet rounding or overlay loss); repaired candidate JSON is validated through `_finalize_ai_candidate`.
- `audio`: probes audio metadata and asks the model for triage (normally returning `strategy: "adt_suggested"` without inventing drum hits).
- `video`: samples 3 preview frames + audio presence for 3-way triage (`omr` -> `omr_suggested`, `adt` -> `adt_suggested`, `vision` -> `analyze`).
- `pdf`: inspects page count + up to 2 preview pages for triage (`omr` -> `omr_suggested`, `vision` -> `analyze`; >24 pages advises Local CLI Agent or Local OMR).
- `image`: runs `analyze`.

### 2.4 Route B (`analyze_agent_with_cli`) — Autonomous Local CLI Agent
- Used when `provider == "local-cli"` and `strategy in {"auto", "agent"}`.
- Stages raw `source<ext>`, `source_meta.json`, and initial preview JPEGs (image/PDF first 3 pages/video 4 frames) in an isolated temp directory cleaned up on completion, error, or cancellation.
- Grants scoped workspace tool access per preset:
  - `claude`: `--tools Read,Bash --allowedTools Read,Bash --add-dir <work_dir>`
  - `codex`: `-s workspace-write` + `-i` for preview images
  - `agy`: `--add-dir <work_dir>`
  - Others: `cwd=work_dir`
- Accepts structured JSON via stdout OR `work_dir/result.json` referenced as `{"resultFile": "result.json"}` (or present when stdout lacks a structured action payload).
- Outcomes:
  - `action: "delegate_local_omr"` -> `{ok: true, strategy: "omr_suggested", name, reason}`
  - `action: "delegate_local_adt"` -> `{ok: true, strategy: "adt_suggested", name, reason}`
  - `action: "adopt_parsed"` -> loads `work_dir/parsed_score.json` (or parses `raw` deterministically) and stages via `_finalize_adopted_parsed_candidate`
  - `action: "candidate"` (or direct `{pattern, events, warnings}`) -> validates via `_finalize_ai_candidate`

### 2.5 API & UI Integration
- `/api/ai/analyze` accepts `strategy` in `{"auto", "vision", "suggest", "agent"}` (retaining `"vision"` default for legacy callers), `cli_model`, and `cli_effort`.
- Audio extraction/attachment on staging: videos extract MP3 via `_extract_video_audio_mp3`; audio files convert best-effort via `omr_studio_import.convert_audio`.
- `ImportHub` opens `#aiFileIn` to `ACCEPTED_MEDIA_AND_SCORE_FILES`; `AIImportModal` exposes strategy selection (`auto`, `agent` for local-cli, `vision` for visual media), handles both `omr_suggested` and `adt_suggested` with explicit user confirmation buttons, displays `adopted_parsed` and `agent` provenance cleanly, and passes `cliModel`/`cliEffort`.
