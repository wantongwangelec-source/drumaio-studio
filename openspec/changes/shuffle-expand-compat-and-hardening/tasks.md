# Tasks: Lossless Shuffle-to-Tuplet Compatibility Export & Workbench Hardening

- [x] 1. Write OpenSpec proposal, design, and task checklist
- [x] 2. Add failing tests first:
  - [x] Python: `tests/test_shuffle_expand.py` (exact event/MIDI equivalence for 3/6/12-tuplet expansion, cross-beat roll, grace/sticking, straight-only beat kept clean, `7/8` half-beat expansion and barline 32nd refusal, `cellTechniques` refusal, overlapping tuplet refusal, source score immutability, `export_score(..., expand_shuffle=True)`, `/api/convert`, `/api/export-file`, `lan_share.LanBroadcaster.start` + `/api/lan/broadcast/start`)
  - [x] Frontend: `engine.ts` odd-meter (`7/8`) `shuffle-8` `playbackPosition` & `beatSec`, `SplitExportButton` compat toggle, `#lanBroadcastModal` compat pre-send flow for `shuffle-8` songs, and `PerformanceScoreHeader` `Shuffle` indicator
- [x] 3. Implement `scripts/studio/shuffle_expand.py`
- [x] 4. Wire `expand_shuffle` into `scripts/score_formats.py`, `scripts/desktop_api.py`, `scripts/studio/lan_share.py`, and `scripts/omr_studio.py`
- [x] 5. Implement odd-meter `shuffle-8` playback fix (`engine.ts`, `performanceRecording.ts`), `PerformanceScoreHeader` `Shuffle` badge, `SplitExportButton` compat toggle, `client.ts`, and `App.tsx` LAN share compat flow
- [x] 6. Run `npm run build`, `npm test`, and `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`
