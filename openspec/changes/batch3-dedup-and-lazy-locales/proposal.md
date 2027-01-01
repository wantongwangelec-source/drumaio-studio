# Proposal: Batch 3 — Architecture Consolidation & Lazy Locale Loading

## Goals (Zero Feature Loss)
1. Reuse `isExecutableFile` and `listVersionedNodeBins` from `desktop/mcp-launcher.cjs` inside `desktop/agent-runtime.cjs`.
2. Reuse `validateEndpoint` and `assertEncryptionAvailable` from `desktop/agent-settings.cjs` inside `desktop/main.cjs`, and let `ai-settings-read` fall back to `agent-settings.json` when `ai-settings.json` is empty/missing (keeping full backwards compatibility).
3. Extract `resolveActiveSongName` in `desktop/tool-registry.cjs` (removing 4 identical copies) and `_parse_bgm_flag` in `scripts/desktop_api.py` (removing 3 identical copies).
4. Reuse `AI_CLI_PRESETS` and `formatCliPresetLabel` from `web/src/workbench/utils/aiConfig.ts` inside `AgentDock.tsx`.
5. Split `web/src/workbench/i18n/drummerCopy.json` (1.1 MB / 16,136 lines) into per-locale lazy JSON chunks under `web/src/workbench/i18n/locales/*.json` loaded on demand via `ensureLocaleLoaded(lang)` so users on English / Simplified Chinese pay zero extra bundle parse cost while keeping all 24 UI languages working.
