# Proposal: Integrate Score Check into Right Dock & Reorganize Controls

## Why
The floating bottom-left Score Check popover had grown into four stacked systems (transcription notices, three proofreading levels, five tabs, and nested settings/tools) that felt cramped and covered the song library and bar 1. At the same time, the `Listen` tab disabled its loop and spectrogram controls behind "Select a bar" with no bar picker, and clicking a bar header or `#N` pill only auditioned without selecting the bar.

## Goals
1. Keep the strict 3-column layout (`Library | Editor | Right Dock`) by hosting Score Check inside the existing resizable right sidebar with a crisp `[ Agent | 检查 ]` header switcher (with pending badge count on `检查`).
2. Reorganize Score Check into 4 clear top-level tabs (`概览` / `谱面` / `听辨` / `编排`) with `谱面` sub-tabs (`可演奏 | 段落 | 分层`), clean card grouping, unified `<Checkbox>` / `<Switch>` / `<Badge>` primitives, Lucide icons, and BPM clamping/Enter confirmation.
3. Fix the `Listen` bar-selection gap with a persistent top bar picker (`‹ #N ›` + jump/sync, defaulting to `#1` and tracking canvas selection) and make `BarCard` header / `#N` clicks select the bar via `onFocusBar`.
4. Keep the bottom-left `#scoreCheckBtn` status button opening the right dock straight to `检查`, auto-switch to `Agent` when running Level 2/3 proofreading, remember the last Score Check tab when no notices are pending, and default to `概览` when notices or suggestions exist.
