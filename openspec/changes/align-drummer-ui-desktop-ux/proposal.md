# Proposal: Align Visual Design with Drummer & Upgrade Desktop Interactions

## Problem / Motivation
- Companion client (`drummer`) uses a cohesive terminal-neon hardware sequencer aesthetic (Dracula + 10 synced themes, monospace numeric readouts, sharp `2px` controls with glowing accents, gradient title, connected capsule transport buttons, BeatDots beat indicators, hero BPM readout, and dark glass surfaces). `drumaio-desktop` currently shares themes and grid/notation primitives in `drummer-shared`, while its workbench chrome (TopBar, Sidebar, EditorToolbar, BarCard, Modals) looks generic and underuses desktop-native mouse and keyboard ergonomics.
- Right-clicking a grid cell currently silently cycles note attributes without showing all options, while drum row labels, bar headers, and library song cards lack desktop context menus.
- Keyboard editing requires manual initial pointer selection and lacks beat-jumping (`Tab`), bar-jumping (`[`/`]`), keyboard marquee (`Shift+Arrow`), batch ghost/accent formatting, 32nd-note toggling preserving timing (`G`/`A`), bar clipboard/duplication (`Ctrl+C`/`Ctrl+V`/`Ctrl+D`), a quick command palette (`Ctrl+K`), and an accessible shortcut cheat sheet (`?`).

## Goals
1. **Visual Alignment with Drummer**: Upgrade workbench chrome, typography, radii, shadows, transport capsule, live `BeatDots`, hero BPM stepper, glassmorphic modals, and bottom status bar to match Drummer's terminal-neon aesthetic across all 10 themes without introducing any dependency on `../drummer`.
2. **Desktop Right-Click Context Menus**: Provide structured, keyboard-accessible (`role="menu"`) context menus for:
   - Grid cells & active marquee selections (toggle, ghost, flam, accent, roll, 32nd variants, clear, apply across selection, tuplet, dynamics).
   - Drum row headers (preview sound, fill every beat / 8th / 16th note, convert row hits to normal/ghost/accent, clear row).
   - Bar headers (audition bar, copy, paste, duplicate bar, insert before/after, toggle system break, clear bar, delete bar).
   - Library song items (open, rename inline, re-run recognition, restore original, delete).
3. **Keyboard-First Workflow & Quick Commands**: Upgrade keyboard navigation/editing (`keyboard.ts` + `history.ts`), add `Ctrl+K` Command Palette, `?` / `F1` Shortcuts Modal, and a live bottom HUD status bar while preserving all existing protected DOM IDs and contracts.

## Non-Goals
- No imports or runtime coupling to sibling `drummer` checkout.
- No changes to Python backend endpoints, DMO format contract (`DMO-FORMAT.md`), or MCP schema definitions.
