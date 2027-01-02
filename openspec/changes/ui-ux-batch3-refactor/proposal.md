# Batch 3 UI & Interaction-Design Refactor

## Why
After Batch 1+2 fixed contrast, keyboard/IME safety, dark themes, 22-locale collisions, `ui/` primitives, dead CSS, and `ghostNoteStyle`, Batch 3 addresses the remaining structural UX debt:
- `AgentDock.tsx` (2,977L) bundles 6 sub-apps in one file.
- `AgentDock` and `SettingsModal` duplicate AI configuration logic with divergent validation (no client-side URL/model validation in `AgentDock`).
- `ScoreCheckPanel` nests two scrollable containers (`#notices` inside the scrollable panel) and `Arrange` never offers quick sync to the selected bar.
- `SampleRecorder`, `DrumSoundsPanel`, `PerformanceScore`/`PerformanceModal`, `ImportHub`, and `DraftModal` have discoverability, dismissal, and naming gaps.
- `exportFormats.ts` lacks localized `ZIP (.zip)` / format hints and `CommandPalette` has zero export or backup actions.
- `onboarding/steps.ts` contains stale button names, speed ranges, kit counts, and terminology.
