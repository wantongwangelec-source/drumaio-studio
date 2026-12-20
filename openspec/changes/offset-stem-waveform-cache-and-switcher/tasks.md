# Tasks: Persistent Stem Waveform Cache, Offset Switcher & Compact GrooveFeel Labels

- [x] Author OpenSpec `proposal.md`, `design.md`, and `tasks.md`.
- [x] Add tests first in `tests/test_studio_media.py`, `web/src/workbench/components/modals/WorkbenchModals.test.tsx`, and `web/src/workbench/i18n/i18n.test.ts`.
- [x] Implement disk-cached `_load_or_compute_stem_waveforms` in `scripts/omr_studio.py` and warm cache after separation.
- [x] Implement `#offsetWaveformView` switcher, silent-intro fallback, and silent-window hint in `web/src/workbench/components/modals/BackingOffsetModal.tsx`.
- [x] Shorten `feelStraight` and `feelShuffle8` labels in `web/src/workbench/i18n/index.ts`.
- [x] Run `npm run build`, `npm test`, `pytest tests/test_studio_media.py -q -p no:cacheprovider`, and restart `npm run dev`.
