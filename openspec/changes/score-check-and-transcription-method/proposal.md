# Deterministic score checks and a staged transcription method

## Why
The workbench can produce a chart but cannot answer the questions an experienced transcriber asks of it: can two hands and two feet play this, where do the sections and fills fall, does it match the recording, and what can be removed for an easier version. Agents had the same gap. They also worked from the saved file while the editor held newer edits, and several of their tools reported success without doing the work.

## Scope
- Local, model-free score checks for the live (unsaved) score: limb conflicts, foot conflicts, fast timelines, stroke rates, stray one-off variations and tom consistency. Safe fixes are optional and undoable.
- Suggested sections, fills and landings, with rehearsal marks that survive editing, saving, DMO round trips and printing.
- Comparison of written attacks with separated stems, including a drift report. It never edits notes.
- Suggested sticking and an easier arrangement, both applied only on request.
- Frequency-focused listening on the backing track.
- The same functions as Agent tools, a staged transcription skill, and updated prompts.
- Repair the defects listed in `defects.md`.

No new models, services or kit rows. ADT and OMR output is unchanged.

## Second pass
- Agent runs have no round limit. Only a repeated identical call ends a run, with a summary. Temporary errors are retried, a full context is compacted, and audio is sent to models that accept it.
- Results are paged and can be narrowed by bars. Skills and prompts describe a default method and leave the choice of tools and order to the Agent.
- Layer view, solo and progress, one-beat loop, spectrogram, tone comparison, known-groove matching, and drummer and kit settings.
