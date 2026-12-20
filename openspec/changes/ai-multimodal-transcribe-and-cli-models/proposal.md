# Proposal: Local CLI Model & Thinking Effort Discovery + Unrestricted Multi-Format AI Transcription

## Summary

Two complementary upgrades remove unnecessary friction and hard-coded limits in Drumaio Studio's AI workflows:

1. **Local CLI Model & Thinking Effort Discovery + Picker**: Today, users selecting a local CLI (`claude`, `codex`, `agy`, `opencode`, `gemini`, etc.) must manually type raw `cliArgs` to select a specific model or reasoning/thinking effort—and filling `cliArgs` silently replaces the preset's built-in `stream-json`, MCP, or vision arguments. We add structured `cliModel` and `cliEffort` settings, incremental preset flag injection, automatic model & effort discovery (CLI subcommand, local cache/config, curated fallback) across both Electron IPC and FastAPI, and a shared `CliModelPicker` across Agent Dock, AI Import Modal, and Settings Modal.
2. **Unrestricted Multi-Format AI Transcription (Hybrid Route A + Route B)**: Today, AI transcription is hard-gated to rasterized images (`JPG/PNG/WebP`, PDF up to 24 pages, and deduplicated video frames up to 24 frames). We open AI Import to all media and score formats (`IMAGE_EXTS`, `PDF_EXTS`, `VIDEO_EXTS`, `AUDIO_EXTS`, `SCORE_EXTS`) and combine:
   - **Route A (Unified AI Smart Triage & Orchestrator)** for API and CLI `auto` mode: deterministically parses structured scores (`MusicXML/MIDI/GP/DMO/JSON`) via Drumaio's exact parsers and lets AI triage adopt/validate losslessly; probes audio and recommends local ADT without hallucinating drum hits from raw binary; performs 3-way video triage (`omr` | `adt` | `vision`); and performs PDF triage (`omr` | `vision`).
   - **Route B (Autonomous Local CLI Agent)** when running a capable local CLI in `auto` / `agent` mode: stages the raw source file, metadata, and optional initial previews inside an isolated temporary `work_dir`, exposes a confined read-only helper CLI (`scripts/ai_transcribe_tools.py`) for on-demand probe, arbitrary video frame extraction (>24 frames), arbitrary PDF page rendering, audio extraction, deterministic score parsing, optional local ADT drafting, and dry-run candidate validation, then funnels every outcome through Drumaio's `candidate` review contract.

## Non-Goals & Invariants

- Never copy user songs, cached models, API keys, environments, or release binaries into source control.
- Never silently mutate `music/` or auto-start local OMR/ADT jobs from `/api/ai/analyze` without explicit user confirmation.
- Never round rational tuplets, suppress notes, drop advanced performance overlays, or fake format suffixes (`DMO-FORMAT.md`).
- Keep `desktop/main.cjs` as the sole owner of OS-encrypted credentials and private runtime; renderer remains Node-free.
- Preserve existing `vision_images(...)` and `strategy="vision"` / `"suggest"` contracts for backwards compatibility.
