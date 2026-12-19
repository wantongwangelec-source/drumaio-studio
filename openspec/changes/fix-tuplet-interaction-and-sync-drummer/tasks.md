# Tasks: Fix Tuplet Slot Right-Click & Re-Selection UX and Sync Latest Drummer Enhancements

- [x] Add/update failing tests (TDD) in `web/src/workbench/desktopUx.test.tsx`, `web/src/drummer-shared/drummerShared.test.tsx`, `web/src/workbench/audio/engine.test.ts`, and `scripts/test_sticking_and_mix.py`
- [x] Sync Drummer `graceDrums` tuplet flams, lower kick tuplet dimming under sticking, and `DMO-FORMAT.md` / `scripts/studio/notation_data.py` validation
- [x] Regenerate bundled `scripts/studio/rhythm_packs.json` snapshot from latest Drummer rhythm packs
- [x] Fix `.tuplet-slot` drag/Shift marquee re-selection, right-click context menu (hit states, flam, sticking, switch/cancel tuplet), and `T` / cancel note restoration in `DrumGrid.tsx`, `DrumGrid.css`, `BarCard.tsx`, `App.tsx`
- [x] Run `npm run build`, `npm test`, and `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`
