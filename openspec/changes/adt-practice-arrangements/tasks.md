## Implementation
- [x] Add failing acoustic, routing, persistence, UI and conflict tests.
- [x] Derive repeatable practice options while protecting the baseline and expert changes.
- [x] Add opt-in section review, selective approval, history and rollback.
- [x] Check real music, the running UI, DMO round trips, build, suites and packaged first launch.

## Verification

- Compared a 121-bar Hybrid import with v0.5.10 using shared stems. The two detector MIDI files, beats, pattern and backing offset matched. Eight bars contained 32 proposed closed hats, including 13 accents. Six sparse passages on four additional development tracks yielded no substitutions. No general accuracy claim follows from these examples.
- Verified normal corrections and practice selection independently in Chrome. Applying 31 hits, undoing, redoing, applying all 32, saving, reopening and reverting produced the intended grids. Five DMO exports matched the selected notes and preserved the clock, audio and tuplets. Import of the arrangement into another empty library preserved every grid cell.
- Production build passed. Node passed 256 tests with 6 Windows-only skips, Vitest passed 348 and pytest passed 462. A macOS arm64 packaged first launch initialized a temporary profile and rendered the workbench. Windows and Linux builds were not exercised.
