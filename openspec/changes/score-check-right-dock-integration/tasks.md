# Tasks

- [x] Update tests (`scoreCheckPanel.test.tsx`, `uiUxBatch3.test.tsx`, `desktopUx.test.tsx`) for docked `[ Agent | 检查 ]` mode switching, 4-tab layout (`概览` / `谱面` / `听辨` / `编排`) with `谱面` sub-tabs, `Listen` bar picker, and `BarCard` bar selection.
- [x] Reorganize `ScoreCheckPanel.tsx` and `ReviewLevels.tsx` with card grouping, unified `<Checkbox>`/`<Switch>`/`<Badge>` primitives, Lucide icons, clamped BPM inputs, `Listen` bar picker, and shared `Arrange` range header + per-card errors.
- [x] Extend `AgentDock.tsx` with optional header mode switch `[ Agent | 检查 ]` and full-height `checkPanel` slot (keeping standalone `<AgentDock />` backwards compatible).
- [x] Wire `rightDockMode` in `App.tsx` (remove floating `ScoreCheckPanel` & outside-click close), update `BarCard.tsx` to call `onFocusBar` on header/`#N` click, and update `workbench.css` for full-height docked layout.
- [x] Run `npm run typecheck`, `npm run build`, `npm test`, `pytest tests scripts`, and macOS arm64 packaged smoke test.
