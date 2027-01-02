# Batch 1 + Batch 2 UI & Interaction-Design Refactor

## Why
A full read-only audit of Drumaio Studio's CSS/design system, core shell, modals/flows, drum grid, UI overlay, and 24-language copy identified WCAG contrast failures across built-in themes, dark-theme iframe/startup flashes, keyboard traps (`Tab` hijack, global shortcuts behind modals, missing IME guards), data-loss gaps (silent `Esc` dismissal, uncancelled polling, missing undo/confirm feedback), broken 22-locale `tPair` homographs, undefined/dead CSS, inconsistent header heights/tokens/`ui/` primitives, and obsolete unreachable modal branches.

## Decisions (confirmed by user)
1. `Ctrl+S`, `#save`, and `cmd-save` perform **pure save** (`persistCurrentSong`); `.dmo` export lives exclusively in `SplitExportButton` (`Export`) and Command Palette export actions.
2. Pane header height aligns with existing workbench topbar/sidebar: **`48px`** (`42px` in compact density) via `--wb-header-h`.
3. Remove unreachable `ScoreInfoModal` and `LibraryBackupModal` modal branches (`LibraryBackupPanel` stays inside `SettingsModal`).
4. Canonical Chinese terms: `无鼓伴奏`, `分离鼓轨`, `Agent 工作台`, `分享到局域网`, and `可演奏` (for the ScoreCheck playability tab).
5. Execute **Batch 1 + Batch 2** together while keeping all normal user-facing features intact.

## Out of Scope (Batch 3 / later)
- Full `AgentDock.tsx` decomposition, shared `<AIConfigForm />`, `ScoreCheckPanel` tab hierarchy redesign, `onboarding/steps.ts` full rewrite, technique glyph SVG redesign, `wb-sr-only` probe IPC replacement, and removing `AISettingsModal`/`UpdateModal`/`DrumSoundsModal` wrappers.
