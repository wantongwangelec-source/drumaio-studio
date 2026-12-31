# Design

`scripts/studio/score_check.py` expands a score to attacks with exact in-bar fractions (tuplets, 32nds and shuffle included) and derives seconds from the playback tempo. Every rule reads this one list. The browser posts the live document, so there is one implementation for the panel, Agent tools, saved songs and AI candidates.

Limits are named constants. They are playing guidelines, so only simultaneous limb conflicts are errors. Speed rules are warnings, and structure and variation are information. A fix is offered only when the method gives one answer: a crash replaces the timeline stroke under it, a closed hat under ride and snare becomes a pedal hat, and a two-handed sixteenth timeline yields its stroke to the snare. Other conflicts are reported without a fix. Fix IDs are derived from rule, bar and position and are recomputed against the live score before applying.

Sections are named A, B, C. The software has no evidence for "verse" or "chorus". `sectionMarks` is a 1-based bar map stored next to `systemBreaks`, and follows inserts, deletes, meter reflow and barline shifts in the same way.

`scripts/studio/audio_check.py` finds attacks in each kit stem (or in the drum stem as a whole) and pairs them one-to-one with the chart on the backing clock. Stem bleed exists, so results are evidence to listen to, never edits. Without a drum stem the check says so instead of using the full mix.

Sticking uses a bounded beam search over right/left assignments with stroke gap, travel, crossing and lead-hand costs. Easier arrangements only remove or simplify existing strokes.

Tone is compared only within a voice of the same song. Measurements of the bundled kits overlap between bell and bow and between crash and china, so naming an instrument from absolute values would be wrong on some kits. Layer progress stores a fingerprint of that layer's notes, so edits elsewhere do not reopen it. It is local project state and is not exported. Drummer settings belong to the app, not to a score.

A run stops after eight consecutive identical calls with identical results. Job polling is exempt. Compaction shortens the oldest tool output first and only after the endpoint reports a full context, so models with a large context keep everything.

## Three proofreading levels
1. **Machine**, at every ADT import. A rule runs without asking only if at least 80% of its changes agreed with human-corrected charts. Limb conflicts, cymbals yielding in fast sixteenths, and snares clearly heard in the stem qualify. Other rules stay questions. This replaces the earlier rule that ADT output is never changed without approval, by the user's decision. All changes are listed with the import and can be taken back exactly. Strokes with an open optional suggestion are not touched. ADT itself is unchanged.
2. **Arrangement**, an Agent pass that judges the chart as music.
3. **Exact restoration**, an Agent pass that settles every dispute. `coverage` is its measure and work queue. `get_bar_evidence` gives beats and relative strengths as numbers, so a model without hearing can reason. `judge_strokes` records that the chart is right.

The score is saved as a version before each Agent pass, and after it when it finishes. A stopped pass keeps its edits in the editor and creates no version.
