# Tasks: Fix Performance Score Alignment, Full-Kit Sound Sync, and Drummer Notation Parity

- [x] 1. Update unit tests first for performance score SVG alignment/click selection, full drum kit sync, Drummer notation parity, and MCP large-score read / CLI direct-edit prompt (`WorkbenchModals.test.tsx`, `engine.test.ts`, `drummerShared.test.tsx`, `desktopUx.test.tsx`, `tests/mcp-server.test.mjs`, `tests/agent-runtime.test.mjs`).
- [x] 2. Fix `renderScoreSystem` `preserveAspectRatio` / inline `aspectRatio`, `workbench.css` `.wb-print-system` / `.wb-print-measures` styles, `scoreCursorX` grid alignment, and `PerformanceScore.tsx` nearest-cell click mapping.
- [x] 3. Fix full drum kit sync in `DrumSoundsPanel` (`WorkbenchModals.tsx`), `handleSelectDrumKit` (`App.tsx`), and `WorkbenchAudioEngine.setDrumKit` (`engine.ts`).
- [x] 4. Align drum notation rendering in `vexflowRenderer.ts` and `vexflowNotation.ts` with Drummer: remove `.vf-grace-slur` (keep slash), replace `ride-bell` notehead with filled parallelogram, render `cymbal-choke` as filled comma/apostrophe, refine `snare-rimshot`/`hihat-half`, and add double-dotted 8th (`units32: 7`).
- [x] 5. Fix large-score `get_song` sparse/ranged responses & compact MCP JSON serialization (`tool-registry.cjs`, `mcp-server.cjs`) and update CLI system prompt (`agent-runtime.cjs`) for direct live score editing without file/shell tools.
- [x] 6. Keep customized per-bar BPM & meter always visible on `BarCard` without hover shift, and make BPM mouse-wheel stepping 1 BPM (`BarCard.tsx`, `EditorToolbar.tsx`, `workbench.css`).
- [x] 7. Make TopBar Help button open `ShortcutsModal` directly (remove submenu) and add drag-to-resize handle for Agent Dock (`TopBar.tsx`, `App.tsx`, `workbench.css`).
- [x] 8. Run `npm run build`, `npm test`, and Python pytest suite and verify all checks pass.
