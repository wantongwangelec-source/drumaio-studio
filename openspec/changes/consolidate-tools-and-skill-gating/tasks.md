# Tasks

- [x] Add/update tests in `tests/mcp-server.test.mjs`, `tests/agent-runtime.test.mjs`, `tests/skills-manager.test.mjs`, `web/src/workbench/components/agentDock.test.tsx`, and `web/src/workbench/editor/levels.test.ts` for consolidated edit tools, skill gating, presets, and the Chat skills popover.
- [x] Add `desktop/skill-catalog.cjs` and `assets/skills/audio-stem-analysis/SKILL.md`; update `DEFAULT_ACTIVE_SKILLS` to `[]` in `desktop/agent-settings.cjs`.
- [x] Consolidate the 16 fragmented edit tools into `edit_score_notes`, `edit_score_structure`, and `manage_score_history` in `desktop/tool-registry.cjs`, and implement `activeSkills` filtering in `listTools` / `callTool`.
- [x] Wire `activeSkills` gating in `desktop/agent-runtime.cjs`, `desktop/mcp-server.cjs`, and `desktop/main.cjs`; streamline `buildSystemPrompt` for `minimal` mode.
- [x] Update built-in `assets/skills/*/SKILL.md`, `web/src/workbench/editor/levels.ts`, and `web/src/workbench/components/agent/helpers.ts` to reference the consolidated tool names.
- [x] Add `web/src/workbench/components/agent/skillCatalog.ts`, Chat tab categorized skills/presets popover in `AgentDock.tsx`, category/preset grouping in `SkillsTab.tsx`, and popover styles in `workbench.css`.
- [x] Run `npm run typecheck`, `npm run build`, `npm test`, `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`, and macOS arm64 temp-dir packaged smoke test.
