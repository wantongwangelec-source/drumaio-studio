# Design Notes

- Extract `web/src/workbench/components/agent/helpers.ts` (types, formatters, policy labels, `buildExternalMcpPrompt`), `AgentUIOverlayStrip.tsx`, `SkillsTab.tsx`, and `McpSafetyTab.tsx` from `AgentDock.tsx`, keeping `AgentDock.tsx` exporting the same public API (`AgentDock`, `buildExternalMcpPrompt`, `AgentBridgeAPI`, `AgentDockProps`).
- Extract shared AI endpoint/model validation and clear-key/mode helpers into `web/src/workbench/components/AIConfigForm.tsx` (exporting `validateOpenAiConfig` and shared `<AIEndpointFields />` reused across `AgentDock` and `SettingsModal`).
- Keep `SettingsModal` and `AgentDock` DOM labels/IDs compatible with existing workflows and tests while adding client-side URL/model validation in `AgentDock` and an unsaved indicator on `SettingsModal` AI tab.
- Enrich `exportFormats.ts` with localized labels/hints (`ZIP (.zip) — legacy single score`, lossless DMO, compressed/uncompressed MusicXML) and generate Command Palette export commands straight from `EXPORT_FORMATS`, plus Library Backup, Undo, Redo, and Go Home.
- Sync `onboarding/steps.ts` to live labels, `0.25x–2.0x`, 8 drum kits, `Agent 工作台`, `#scoreCheckBtn`, and `帮助 (?) → 新手引导教程`.
- Flatten `ScoreCheckPanel` nested scroll (`#notices` expands naturally inside the single panel scroll body) and add a `"使用当前小节"` sync button in `Arrange`.
- Polish `SampleRecorder` (timer + discard confirm), `DrumSoundsPanel` (outside-click close for color popover), `PerformanceModal`/`PerformanceScore` (`自然间距`, `bar`, localized `Shuffle`, inline metadata placeholders), `ImportHub` (dynamic analyze button label, distinct cancel icon/label), `DraftModal` (slice bar 1 explicitly + multi-bar preview caption), and `DrumGrid.css` playhead token/z-index.
