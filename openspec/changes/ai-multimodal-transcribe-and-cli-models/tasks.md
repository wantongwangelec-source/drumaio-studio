# Tasks: Local CLI Model & Thinking Effort Discovery + Unrestricted Multi-Format AI Transcription

- [x] Author OpenSpec `proposal.md`, `design.md`, and `tasks.md`.
- [x] Add/update tests for `cliModel`/`cliEffort` settings, incremental preset flag injection, model/effort discovery, and preload IPC contract.
- [x] Implement `cliModel`/`cliEffort` settings, injection, and discovery in `desktop/agent-settings.cjs`, `desktop/agent-runtime.cjs`, `desktop/main.cjs`, `desktop/preload.cjs`, `scripts/ai_cli.py`, and `scripts/desktop_api.py`.
- [x] Add tests for `scripts/ai_transcribe_tools.py`, Route A (`analyze_auto_api`), and Route B (`analyze_agent_with_cli`).
- [x] Implement `scripts/ai_transcribe_tools.py`, extend `scripts/ai_cli.py` and `scripts/desktop_api.py` for unrestricted multi-format AI transcription.
- [x] Add shared `CliModelPicker` and integrate across `AgentDock.tsx`, `SettingsModal`, `AIImportModal`, `ImportHub.tsx`, `App.tsx`, types, bridge, and API client.
- [x] Add/update frontend tests in `agentDock.test.tsx`, `transcriptionChoice.test.tsx`, and `WorkbenchModals.test.tsx`.
- [x] Run `npm run build`, `npm test`, full pytest suite, and real-CLI read-only discovery smoke check.
