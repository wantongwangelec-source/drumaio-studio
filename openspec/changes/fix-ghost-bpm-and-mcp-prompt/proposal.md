# Proposal: Ghost Note Gray Styling, Per-Bar BPM Clearance & One-Click MCP Agent Prompt

## Problem Statement
1. **Ghost note color**: In `web/src/drummer-shared/utils/vexflowRenderer.ts`, ghost notes in mixed chords (e.g., normal Hi-Hat + ghost Snare, the most common drum groove pattern) keep black noteheads (`fill-opacity: 0.72`) and black parentheses instead of rendering in distinct gray.
2. **Per-bar custom BPM overlaps notes**: In `renderScoreSystem`, `♩ = <bpm>` labels are placed at `stave.getYForLine(0) - 7`, directly colliding with Hi-Hat/Crash noteheads, upward stems, beams, open hi-hat rings, technique marks, accents, and tuplet brackets.
3. **External AI Agent onboarding via MCP**: In `AgentDock`'s "Connect & Safety" (`连接与权限`) tab, users can only copy raw MCP JSON config. When pasting into another local AI agent (Claude Code, Codex, OpenCode, Cursor, etc.), users also need a ready-to-paste prompt containing the live MCP config, key Drumaio tools, editing/safety rules, and an immediate starter command.

## Proposed Changes
1. Render every ghost notehead and its paired parentheses `( )` in a consistent engraving gray (`#7d808a`) across solo ghost notes, mixed chords, single-bar editor previews, full score systems, PDF/video exports, and score legends.
2. Compute the actual upper visual extent of each measure in `renderScoreSystem` (scanning noteheads, stems, beams, open hi-hats, technique marks, accents, grace markers, and tuplets), place `♩ = <bpm>` strictly above all upper notation with clearance, and expand `bounds.top` so `fitNotationHeight` never clips the tempo marking.
3. Add a one-click **Copy Agent Prompt (`一键复制 Prompt`)** button and collapsible prompt preview in `AgentDock`'s Connect & Safety (`连接与权限`) tab powered by a pure bilingual generator (`buildExternalMcpPrompt`).
