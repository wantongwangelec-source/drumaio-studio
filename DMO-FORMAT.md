# DMO document format

## Version 2 — score document (Score Core, in progress)

DMO v2 makes a **score document model** the source of truth. The manifest declares `version: 2` and `score: "score.json"`:

```json
// manifest.json
{"format":"drumaio","version":2,"kind":"score","score":"score.json"}
```

`score.json` carries `{"schema":"drumaio.score","version":2, ...}` followed by:

- `meta` — title, artist, transcriber, provenance (`file|omr|adt|ai|manual`), notes; unknown fields preserved opaquely.
- `tracks[]` — each with a `kit` (instrument instances with stable IDs, MIDI note, staff line, notehead, techniques; same-pitch multi-instances legal) and `bars[]` (voices → events).
- `meterMap` — meter changes at bar boundaries; bar 0 always has the initial meter. Any power-of-two denominator (6/8 preserved as 6/8).
- `tempoMap` — tempo changes anchored `{bar, q}`; mid-bar tempos are legal.
- `structure` — simple repeats (`repeatCount` = total passes), voltas with pass numbers, D.C./D.S./segno/coda as fact-layer navigation marks (never silently expanded or dropped).
- `annotations` — written dynamics and hairpins anchored `{bar, q}` ranges with optional instrument scoping.
- `attachments` — v1 semantic `bgm`, verbatim `studio`, verbatim `performance` (opaque future-version overlays), legacy pattern metadata (`legacy`).

Events carry exact rational times: in-bar position `q` and duration as reduced fraction strings (same `q` convention as the v1 performance overlay). Note events carry instrument ID, optional technique ID, articulations (ghost, accent variants, flam, drag, rimshot, rimclick, choke, roll), integer velocity 0–127, sticking L/R and grace flag (grace = zero duration, consumes no bar capacity). Voices sum to bar duration (explicit rests; pickup bars may be shorter); simultaneous events in a voice share one duration (chord semantics). Nested tuplet groups carry `actual:normal` ratios and their members' durations sum to the group span.

Optional `pattern.json` is a **derived cache** (v1 grid) written for mobile/legacy readers; readers must treat it as disposable and the score as authoritative. Optional `studio.json` semantics unchanged.

Reading rules: v2 → model; v1 DMO / manifest-less legacy ZIP / plain JSON backup → converted into a v2 model (grid, tuplets, dynamics ramps, bar BPMs, bgm, studio and v1 performance overlays are merged; unrepresentable data is rejected with a clear error, never silently degraded). Future positive `score.json` versions are rejected (cannot be interpreted), unlike opaque overlay payloads which are preserved inside attachments. Unknown manifest major versions are refused. Writers validate first, then write via temporary file and atomic replacement. Bounds follow the v1 spirit: ≤512 entries, ≤256 MiB expanded, manifest ≤4 KiB, score.json ≤32 MiB, ≤4096 instruments/techniques, ≤100000 events, JSON depth ≤32.

Workbench status: the current desktop editor reads and writes DMO v1 (`pattern.json` + optional `studio.json` + `pattern.performance` overlay). GP3-8/MusicXML/MIDI import and exact-time conversion run through the bundled Node parsers (`tools/score-parser.mjs`, `tools/modern-gp.mjs`) and Python document/format modules (`scripts/document.py`, `scripts/score_formats.py`). DMO v2 score-document read/write remains planned future work.

---

# Version 1 — pattern documents (legacy, still read and written by the current editor)

## Extensible performance layer

Optional `pattern.performance` adds arbitrary instrument instances, techniques and precise attacks without changing the container version. See [schema](schema/performance-v1.schema.json) and [example](schema/examples/advanced-performance.json). Its header is `schema: "drumaio.performance"`, `version: 1`, `mode: "overlay"`.

`instruments` and `techniques` contain definitions with unique stable IDs, optional names and arbitrary extra fields. Multiple cymbals may share a MIDI pitch while remaining separate instances. Namespaced technique IDs can describe bell, bow, edge, rimshot, cross-stick, choke, pedal, splash and future techniques. Attributes can retain hi-hat openness, contact zone, stick/hand, choke duration, evidence and vendor extensions.

Events contain unique `id`, zero-based `bar`, `q`, `instrumentId`, optional `techniqueId`, integer `velocity` (0–127) and arbitrary attributes. `q` is a reduced nonnegative quarter-note fraction string, including `0/1`, within the bar. Never round it to a grid. References must resolve. Definitions are limited to 4096 each, events to 100000, JSON depth to 32 and UTF-8 payload to 8 MiB. All JSON values must be finite.

The legacy grid is the base layer. The overlay contains only additional attacks absent from that grid; do not duplicate attacks across layers. Additional cymbals do not require new fixed rows or a format version change. Namespace vendor extension fields.

Readers preserve unknown fields and positive future performance versions as opaque JSON. Writers validate before replacing documents and must not crop advanced events. Current desktop/App editors preserve this layer during base-grid edits but do not render or play additional attacks. Structural bar/meter edits are prevented until the editor can apply them correctly. DMO/ZIP/JSON preserve overlays; current GP/MIDI/MusicXML exporters refuse nonempty or unknown-version overlays. Empty known v1 overlays permit ordinary conversion. Advanced rendering/playback and target mappings remain future work.

Extension `.dmo`; MIME `application/vnd.drumaio.document+zip`. A DMO file is a ZIP-based **document**, not a renamed Guitar Pro file. Container technology and document identity are separate, as with Office and modern GP.

Required root entries:

```json
// manifest.json
{"format":"drumaio","version":1,"kind":"score","score":"pattern.json"}
```

```json
// pattern.json (existing single-score payload)
{"version":"1.0.0","exportedAt":0,"pattern":{"id":"...","name":"...","bpm":120,"timeSignature":[4,4],"bars":1,"drums":["Kick"],"grid":[[1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]],"createdAt":0,"updatedAt":0}}
```

Pattern optional fields include `barBpmOverrides` (zero-based bar indices), `barTuplets` (start, len, count, optional rows, hits), `grooveFeel` (`"straight"` or `"shuffle-8"`, mapping 16th cells within each quarter beat to exact rational fractions `0, 1/3, 2/3, 5/6` for 8th-note shuffle playback/MIDI export), dynamics and loop range. Cell states 0–14 retain ghost/grace/32nd/accent/roll semantics. Covered tuplet grid cells are empty; tuplet hit times use exact rational ratios. Optional `bgmConfig` and `bgmFile` use the legacy embedded Base64 payload so existing streaming mobile adapters can read large audio without decoding it in JavaScript.

Time signatures follow drummer's fixed-sixteenth grid model. `timeSignature` is `[beats, denominator]` with 1–16 beats and a denominator of 2, 4, 8 or 16; a meter occupies `beats * 16 / denominator` sixteenth-note cells, so 6/8 is twelve cells and is always kept as 6/8, never rewritten as the same-length 3/4 or 6/4. A score has one column stride (`cellsPerBar`, equal to its widest bar) and every bar is laid out with it; the columns a narrower bar does not use are padding and are never played, edited, selected or exported. A document whose stored `cellsPerBar` disagrees with its meter is refused rather than guessed at. An individual bar may carry its own `meter` in `bars[i]`; `ts` alone still denotes an x/4 meter, which keeps pre-note-value documents reading as before, and `ts` and `timeSignature` must agree on the number of beats. Changing the default meter re-slices the grid to the new stride (bars are not merged across tempo changes). A note in a padding column, or any other unsupported data, is rejected with a clear error. Every exporter (DMO/ZIP/JSON, GP3–8/GP, GTP, MIDI, MusicXML) writes the real denominator and each bar's own meter and length; the format-specific refusals below are unchanged.

`pattern.cellTechniques` is a sparse map keyed by drum name and absolute grid column, for example `{"Snare:16":"snare-cross-stick"}`. The column is `barIndex * cellsPerBar + localCell` and must contain a hit inside the bar's meter. Studio stores the bar-local form internally. The field carries one technique per occupied cell, independently of ghost/accent and subdivision. Verified MIDI mappings are GM 37 for cross-stick, 44 for pedal hi-hat, and 53 for ride bell. Other technique exports require a verified target mapping.

`pattern.sticking` is a sparse map keyed by drum name and absolute grid column (`"${drum}:${col}"`), storing `"R"`, `"L"`, `"r"`, or `"l"` for single-attack cells and 2-character attack masks (`[RLrl-]{2}`, such as `"RL"`, `"R-"`, `"-L"`) for 32nd-note cells. Tuplet hits may carry `hit.sticking` (`Record<drum, "R"|"L"|"r"|"l">`) and optional `hit.graceDrums` (unique list of drum names whose hit kind is `1` and carry a preceding flam). Sticking is disallowed on `"Kick"`, `"hihat-pedal"`, and empty/padding cells, never alters audio playback, and is stored bar-locally inside Studio while flattening losslessly to `pattern.sticking` on DMO/ZIP/JSON export.

`pattern.loopRange` is an inclusive pair of zero-based bar indices. Optional top-level `sourceTempo` records the original backing tempo independently of the edited score. For example, `{"bpm":90,"barBpmOverrides":{"1":96}}` sets a default of 90 BPM and 96 BPM for the second bar. Both tempos use the score's meter, and playback maps the fraction of each score bar to the same fraction of its backing bar. Without this field, the backing follows the score's tempo map. `bgmConfig.offsetMs` is subtracted from the mapped source time. Negative values skip ahead in the source and positive values delay the start.

Optional `studio.json` contains workbench-native score layout, rational evidence events, AI provenance and warnings. Its `score` object carries the editable title, subtitle, author, one-based system break positions (each opens a new system) and `sectionMarks`, a map of rehearsal marks by one-based bar such as `{"1":"Intro","9":"A"}`. It must not contain API credentials. Files can include additional attachments; readers must not extract arbitrary archive paths. Unknown Pattern fields must be preserved when editing known fields. Editor-supported dimensions can be narrower than the document schema; reject unsupported data instead of silently changing meter or instruments.

Validation: required fields and types, known major manifest version, no duplicate ZIP entries, no ambiguous pattern/config payload, bounded entry count/expanded size, valid JSON and Pattern structure before modifying a library. DMO without a manifest is invalid. Historical `.zip` without a manifest remains a separate accepted legacy input. Writers use a temporary file and atomic replacement.

On import and export, advanced attack offsets and tuplet ranges are checked against their own bar's meter. Replacing or restoring a score also replaces or restores its source Pattern and studio metadata. Re-export uses the current values of editable fields, including cleared per-bar meters, tuplets, dynamics and groove feel, while retaining unknown Pattern fields.

The mobile streaming reader handles the existing single-score payload and manifest; optional standalone `studio.json` is retained by the desktop workbench. Mobile editing preserves unknown Pattern fields, but currently does not re-export arbitrary document attachments; use the desktop original to retain those attachments.
