# SDD behaviour scenarios — Drumaio Studio

Purpose: every behaviour scenario in the OpenSpec SDD, extracted so Gherkin `.feature` files can be derived from it.

## How to read this report

- **Spec scenario** = a `#### Scenario:` block in a spec file. There are exactly **27** of them in **20** requirements across **5** spec files (see the inventory below; both totals were re-counted mechanically from the files). Every one appears once, in full, and is tagged `(spec)`.
- **Derived scenario** = normative behaviour stated in a surrounding `proposal.md` / `design.md` / `tasks.md` / `verification.md` or in a root document (`DMO-FORMAT.md`, `FORMAT-SUPPORT.md`, `AGENTS.md`, `SYNC-DRUMMER.md`) that has no spec scenario of its own. Tagged `(derived)`.
- **Status reflects the code in this checkout**, verified by reading it — not what the spec says.
  - `implemented` — code path read and matches the requirement's scenarios.
  - `partial` — some scenarios hold, others do not, or the behaviour is narrower than specified.
  - `planned` — no code in this checkout.
  - `unknown` — could not be verified statically.
- Scenario ids are `R<n>.S<m>` and are unique **within a capability section**. Cite as `<Section> / R<n>.S<m>`.
- **Test evidence** cites only test functions that exist in this checkout (verified by listing them). `none found` means exactly that.

### Spec-file inventory (all found and readable; none missing)

| Spec file | Requirements | Scenarios |
|---|---|---|
| `openspec/specs/dmo-document/spec.md` | 3 | 3 |
| `openspec/changes/extract-drumaio-desktop/specs/dmo-document/spec.md` | 3 | 4 |
| `openspec/changes/archive/2026-11-08-extend-dmo-and-portable-updates/specs/desktop-workbench/spec.md` | 3 | 5 |
| `openspec/changes/archive/2026-11-22-renderer-era-score-core/specs/score-document/spec.md` | 8 | 11 |
| `openspec/changes/archive/2026-11-22-renderer-era-score-core/specs/dmo-document/spec.md` | 3 | 4 |
| **Total** | **20** | **27** |

The other eleven `2026-11-22-renderer-era-*` archive directories (boundary-completions, native-desktop-shell, audio-transcribe-import, recognition-service, score-engraving, score-playback, release-hardening, score-editor, ux-overhaul, product-shell, practice-workbench) have **no `specs/` subfolder**; their behaviour lives in proposal/tasks/verification prose and is captured as derived scenarios.

### Critical context for triage: the renderer-era work was implemented and then reverted

Git history in this repository shows the renderer-era changes were built and then undone:

- `f9d27b4 feat(shell): native desktop menu bar replaces web-style rail and in-app title bar`
- `f134d7a feat(editor): drummer-style grid pad mode and inline transport (practice-workbench)`
- `cdc987b revert: restore original drummer workbench UI and shell architecture`

None of `src/core/`, `src/editor/`, `src/playback/`, `src/engraving/`, `src/recognition/`, `src/export/`, `src/license/`, `renderer/`, `desktop/menu.cjs`, `desktop/crash.cjs`, `tools/license-keygen.mjs`, `build/license-core.cjs`, `build/legacy-library.mjs`, `assets/license-public.pem`, `tests/menu.test.mjs` or `tests/crash.test.mjs` exist in this checkout (`Test-Path` = False; `git ls-files` has no match for `expandWrittenOrder`, `deriveGrid`, `drumaio.score`, `validateScoreDocument`, `EditorSession`, `keymap`, `legacyLibrary`). The live application is the React workbench (`web/src`) hosted by Electron over the Python FastAPI backend (`scripts/omr_studio.py`). The renderer-era verification documents report hundreds of passing tests (`bun run test:core`, `src/core/*.test.ts`) that **do not exist here**, so none of that is cited as evidence.

---

## DMO document container (v1)
Source: openspec/specs/dmo-document/spec.md; openspec/changes/extract-drumaio-desktop/specs/dmo-document/spec.md; openspec/changes/extract-drumaio-desktop/design.md; DMO-FORMAT.md ("Version 1")

### R1: 单谱默认导出 DMO [implemented]
- S1.1: GIVEN 用户在 Drumaio 中打开一个含连音、力度和伴奏的有效 Pattern WHEN 导出单首鼓谱 THEN 生成 DMO v1 文件，包含 `manifest.json` 和兼容既有格式的 `pattern.json`。 (spec)
- S1.2: GIVEN a score containing 32nd notes, grace notes, tuplets, dynamics, tempo changes and backing audio WHEN the user exports DMO and opens it in the workbench or Drumaio THEN the score data and backing audio SHALL be preserved. (spec; extract-drumaio-desktop "Round trip between clients")
- S1.3: GIVEN any single score WHEN saved THEN the file SHALL be `.dmo` with MIME `application/vnd.drumaio.document+zip`; full-settings backups remain `.zip`. (derived; requirement text + proposal "BREAKING")
- S1.4: GIVEN the manifest WHEN written THEN it SHALL be exactly `{"format":"drumaio","version":1,"kind":"score","score":"pattern.json"}`. (derived; requirement text)
- S1.5: GIVEN a document with optional `studio.json` (layout, rational evidence, AI provenance, warnings) WHEN written or read THEN the workbench SHALL retain it, and it SHALL NOT contain API credentials. (derived; DMO-FORMAT.md)
- Test evidence: S1.1/S1.4 `tests/test_document.py::test_roundtrip` (asserts the manifest); S1.2 `tests/test_formats.py::test_real_format_roundtrip[dmo]`, `scripts/test_omr_studio_import.py::test_score_create_edit_export_roundtrip`, `::test_zip_overlays_keep_rest_bars_and_nonstandard_meter`, `::test_zip_embedded_audio_only_applies_to_new_song`; S1.3 `tests/test_ai.py::test_review_transaction_and_expired_candidate` (`PK` magic + `.dmo` content type). S1.5: `tests/test_document.py::test_roundtrip` (studio passthrough); the credential ban has no assertion — `none found`.
- Code: `scripts/document.py:9` (MANIFEST), `scripts/desktop_api.py:159-164`.

### R2: 版本清单与历史兼容 [implemented]
- S2.1: GIVEN 未知版本、无效网格或缺失清单的 DMO WHEN 用户通过 Web 或原生手机/平板的文件导入入口读取 THEN 导入失败且现有曲库及音频不变。 (spec; the mobile half is outside this repository)
- S2.2: GIVEN a DMO with an unknown manifest version or invalid dimensions WHEN the user imports it THEN the system SHALL reject it before modifying the library. (spec; extract-drumaio-desktop "Unsupported document version")
- S2.3: GIVEN a historical `.zip` single-score archive without a manifest WHEN imported THEN it SHALL remain readable as a separate accepted legacy input; a `.dmo` without a manifest is invalid. (derived; requirement text + DMO-FORMAT.md "Validation")
- S2.4: GIVEN an archive with more than 512 entries, duplicate entry names, expanded size over 256 MiB, a manifest over 4 KiB, or both `pattern.json` and `config.json` WHEN read THEN reading SHALL fail. (derived; DMO-FORMAT.md bounds)
- S2.5: GIVEN a document write WHEN it commits THEN the writer SHALL use a temporary file and atomic replacement, and a failed write SHALL leave the previous file byte-identical. (derived; DMO-FORMAT.md "Writers use a temporary file and atomic replacement")
- Test evidence: S2.1/S2.2/S2.3 `tests/test_document.py::test_invalid_version_and_legacy` (version 99 and manifest-less `.dmo` rejected; legacy ZIP accepted), `scripts/test_omr_studio_import.py::test_conflict_and_invalid_file_never_overwrite`, `::test_corrupt_candidate_rejected_without_writes`; S2.4 `tests/test_document.py::test_bad_zip_and_atomic_failure`; S2.5 same test (atomic failure). The "native phone/tablet" clause of S2.1 is `none found` in this repo (tracked limitation in `extract-drumaio-desktop/tasks.md`).
- Code: `scripts/document.py:17-38` (bounds + manifest), `:41-60` (mkstemp + `os.replace`).

### R3: 跨端数据保留 [implemented]
- S3.1: GIVEN 用户导入历史单谱 ZIP WHEN 编辑后再次导出单谱 THEN 保存为 DMO，既有谱面语义和伴奏保持可用。 (spec)
- S3.2: GIVEN a document carrying supported CellState 0–14, tuplet overlays, dynamics ramps, tempo changes, backing offset and unknown Pattern fields WHEN read and written THEN all SHALL be preserved. (derived; requirement text)
- S3.3: GIVEN a drum or notation the editor does not support WHEN imported THEN it SHALL NOT be silently converted to another drum. (derived; requirement text "未支持的鼓件和记谱不得静默转成其他鼓件")
- S3.4: GIVEN a valid `.json` backup that is a bare pattern (no `"pattern"` key) WHEN imported THEN the reader SHALL wrap it as `{"pattern": ...}`. (derived; code behaviour of `parse_score`)
- Test evidence: S3.1 `tests/test_formats.py::test_real_format_roundtrip[zip]`, `scripts/test_omr_studio_import.py::test_score_create_edit_export_roundtrip`; S3.2 `tests/test_formats.py::test_advanced_overlay_saved_and_lossy_conversions_refused` (asserts a `vendor` unknown field survives), `scripts/test_omr_studio_tuplets.py::test_build_zip_keeps_overlay_grid_empty_and_dynamics`, `::test_bar_tuplets_export_keeps_overlays_for_the_app`; S3.3 `scripts/test_omr_studio_import.py::test_corrupt_candidate_rejected_without_writes` and `tests/test_ai.py::test_ai_bar_meter_change_must_not_silently_relabel_the_score` (the "never relabel" principle); S3.4 `scripts/test_omr_studio_import.py::test_real_musicxml_and_compressed_musicxml` (exercises `parse_score`).
- Code: `scripts/omr_studio.py:1030-1033` (unknown fields from `document_source.json` merged back), `scripts/omr_studio_import.py:86-94, 135-142`.

### R4: Stored stride must agree with the meter [implemented]
- S4.1: GIVEN a document whose stored `cellsPerBar` disagrees with its meter WHEN `/api/song` is read THEN the request SHALL be refused rather than the grid silently re-laid out. (derived; DMO-FORMAT.md "refused rather than guessed at")
- S4.2: GIVEN a save request WHEN stored THEN `cellsPerBar` SHALL be derived from the meters (the widest bar), never trusted from the client. (derived; DMO-FORMAT.md)
- Test evidence: `tests/test_meter_storage.py::test_refuses_a_document_whose_stride_does_not_match_its_meters`, `::test_save_stores_the_meter_and_derives_the_stride_from_it`, `::test_save_stores_per_bar_meters_and_lays_out_at_the_widest_bar`, `::test_save_refuses_a_grid_that_does_not_match_the_meters`; `tests/test_meter.py::test_stride_must_be_the_widest_bar_and_match_every_row`.
- Code: `scripts/studio/meter.py:117-120` (`validate_stride`), `scripts/omr_studio.py:2041-2043`.

---

## DMO performance overlay (v1 `pattern.performance`)
Source: openspec/changes/archive/2026-11-08-extend-dmo-and-portable-updates/specs/desktop-workbench/spec.md; .../design.md; DMO-FORMAT.md ("Extensible performance layer"); FORMAT-SUPPORT.md

### R5: Extensible advanced performance [partial]
- S5.1: GIVEN the DMO overlay with a third cymbal, ride bell, snare rimshot and vendor technique WHEN read, base-grid edited and saved across desktop and App THEN overlay definitions/events/unknown fields survive; incompatible exports fail explicitly. (spec; "Multiple cymbals and advanced techniques")
- S5.2: GIVEN a header whose `schema` is not `drumaio.performance`, whose `version` is not a positive integer, or whose `mode` is not `overlay` (for v1) WHEN validated THEN validation SHALL fail. (derived; design "schema/mode")
- S5.3: GIVEN an event with an unresolvable `instrumentId`/`techniqueId`, a duplicate id, a non-reduced or non-rational `q`, a `q` at or beyond the bar length, a `bar` outside `0..bars-1`, or a `velocity` outside 0..127 WHEN validated THEN it SHALL be rejected — "Invalid references, duplicate IDs, invalid time and cropping SHALL fail before mutation". (derived; requirement text)
- S5.4: GIVEN more than 4096 definitions, more than 100000 events, JSON depth over 32, a non-finite number, or a payload over 8 MiB WHEN validated THEN it SHALL be rejected. (derived; DMO-FORMAT.md limits)
- S5.5: GIVEN an overlay with a positive future `version` WHEN read THEN it SHALL be preserved as opaque JSON and SHALL NOT be interpreted. (derived; design "未知演奏扩展版本按不透明 JSON 保留")
- S5.6: GIVEN a score with a non-empty or unknown-version overlay WHEN exported to GP3-8/GPX/GP/MIDI/MusicXML/MXL/GTP THEN conversion SHALL be refused explicitly ("Conversion SHALL refuse to omit advanced attacks"); an empty known-v1 overlay permits ordinary conversion. (derived; requirement text + FORMAT-SUPPORT.md)
- S5.7: GIVEN a score with an advanced overlay WHEN a base-grid edit is saved THEN the overlay SHALL be preserved (taken from the immutable `document_source.json`, not re-derived from the edited grid). (derived; design "高级事件不因旧网格修改而消失")
- S5.8: GIVEN a score with an advanced overlay WHEN the bar count or the default meter is changed THEN save SHALL be refused rather than cropping advanced events. (derived; design "删除小节导致已知扩展事件越界时拒绝保存")
- S5.9: GIVEN a score with an advanced overlay WHEN a **per-bar** meter (`bars[i].meter`) is changed while `total` and the default meter are unchanged THEN save SHALL be refused rather than cropping advanced events. (derived; DMO-FORMAT.md "Structural bar/meter edits are prevented"; requirement "cropping SHALL fail before mutation")
- S5.10: GIVEN a score carrying an advanced overlay WHEN opened in the editor THEN the overlay is retained but additional attacks are neither drawn nor played, and a warning states this. (derived; DMO-FORMAT.md "do not render or play additional attacks")
- Test evidence: S5.1 `tests/test_performance.py::test_arbitrary_instruments_rational_time_and_unknown_fields_roundtrip`; S5.3 `tests/test_performance.py::test_bad_performance_rejected` (7 parametrised cases); S5.5 `tests/test_performance.py::test_future_version_is_opaque_and_not_silently_convertible`; S5.6 `tests/test_formats.py::test_advanced_overlay_saved_and_lossy_conversions_refused`; S5.8 same test (`_write_annotated(... ts=1)` raises). S5.2 and S5.4 are exercised only through `test_bad_performance_rejected`/`test_roundtrip` indirectly — `none found` for direct assertions. **S5.9 `none found`, and the code does not do it** (defect D3). S5.10: no test asserts the warning text — `none found`.
- Code: `scripts/performance.py:8-48` (validator), `:51-52` (`has_advanced_performance`), `:60-66` (`song_performance`); `scripts/omr_studio.py:2054-2062`.

### R6: Overlay layering rule [implemented]
- S6.1: GIVEN a v1 grid WHERE an attack exists in the base grid WHEN an overlay is written THEN the overlay SHALL contain only additional attacks absent from the grid ("do not duplicate attacks across layers"). (derived; DMO-FORMAT.md)
- S6.2: GIVEN two events with the same `(q, pitch)` inside one bar WHEN converted to any format THEN conversion SHALL fail with "Duplicate simultaneous drum events". (derived; `events_in_bar`)
- Test evidence: S6.1 `none found` (writer convention; no validator checks cross-layer duplication). S6.2 `none found` as a direct test (guard at `scripts/score_formats.py:67-68`).

---

## Meter / time signature (fixed-sixteenth grid model)
Source: openspec/changes/align-drummer-ui-desktop-ux/tasks.md §20, design.md §6; DMO-FORMAT.md "Time signatures"; `web/src/drummer-shared/domain/meter.ts` ↔ `scripts/studio/meter.py`

### R7: Valid meter range [implemented]
- S7.1: GIVEN a `timeSignature` `[beats, denominator]` WHEN validated THEN it SHALL be accepted iff beats is 1..16 and the denominator is one of 2, 4, 8, 16; `[6,5]`, `[17,4]` and `[0,4]` SHALL be refused. (derived)
- S7.2: GIVEN a document carrying only `ts` (no `timeSignature`) WHEN read THEN it SHALL denote an `ts/4` meter and keep reading as before. (derived)
- S7.3: GIVEN a document carrying both `ts` and `timeSignature` WHEN they disagree on the number of beats THEN it SHALL be refused. (derived)
- Test evidence: `tests/test_meter.py::test_valid_meter_accepts_exactly_what_drummer_accepts`, `::test_reads_legacy_documents_that_only_carry_a_beat_count`, `::test_rejects_documents_whose_two_meter_fields_disagree`, `::test_rejects_inconsistent_or_malformed_meters`; `tests/test_meter_storage.py::test_save_refuses_invalid_meters`, `::test_saves_without_a_meter_keep_reading_as_before`, `::test_reads_documents_written_before_meters_had_a_note_value`; `web/src/drummer-shared/domain/meter.test.ts` "accepts exactly the meters drummer accepts", "reads legacy scores that only carry a beat count as x/4".
- Code: `scripts/studio/meter.py:23-38`, `:67-85`; `scripts/omr_studio.py:2026-2030`.

### R8: One stride, per-bar padding [implemented]
- S8.1: GIVEN any meter WHEN laid out THEN it SHALL occupy `beats * 16 / denominator` cells (6/8 = 12, 7/8 = 14), and 6/8 SHALL NOT be rewritten as 3/4 or 6/4. (derived)
- S8.2: GIVEN a score with mixed meters WHEN laid out THEN the score SHALL use one stride equal to its widest bar, and a narrower bar's spare columns are padding. (derived)
- S8.3: GIVEN a note in a padding column WHEN saved THEN the save SHALL be refused with a message naming the bar's meter; the same note in the last real cell SHALL be accepted. (derived)
- S8.4: GIVEN a mixed-meter score WHEN shown in `DrumGrid` THEN padded columns SHALL NOT be rendered as editable cells, and beat numbers SHALL follow the bar's own note value (6/8 = six eighth-note beats). (derived; verification)
- Test evidence: S8.1 `tests/test_meter.py::test_sixteenth_steps_lays_every_meter_on_one_sixteenth_grid`, `web/src/drummer-shared/drummerShared.test.tsx` "fills a 6/8 bar with twelve cells, not the sixteen of its layout stride"; S8.2 `tests/test_meter.py::test_stride_must_be_the_widest_bar_and_match_every_row`, `web/src/drummer-shared/domain/meter.test.ts` "uses one stride for the whole score — the widest bar — and pads the narrower ones"; S8.3 `tests/test_meter_storage.py::test_save_refuses_a_note_in_a_padded_column`; S8.4 `web/src/drummer-shared/drummerShared.test.tsx` "never renders a padded column as an editable cell", "numbers beats by the bar's own note value: 6/8 is six eighth-note beats".
- Code: `scripts/studio/meter.py:40-65`, `:63-65` (`is_padding_cell`); `scripts/omr_studio.py:2049-2053`; `scripts/omr_studio_import.py:143-146`.

### R9: Real meters survive import and every exporter [partial]
- S9.1: GIVEN a 6/8 score WHEN exported to each of gp3/gp4/gp5/gp/gpx/musicxml/mxl/mid/dmo/json/zip/gtp and read back THEN the meter SHALL still be 6/8 (never the same-length 3/4) and the bar SHALL have 12 cells. (derived; tasks §20 "6/8 导出为 6/8")
- S9.2: GIVEN a 7/8 score WHEN exported to MIDI and read back THEN the time signature SHALL be [7,8], not rounded to an x/4 meter. (derived)
- S9.3: GIVEN a score with a 4/4 bar followed by a 7/8 bar WHEN exported to GTP THEN GTP SHALL file each measure with its own meter and real length `[[4,4],[7,8]]`. (derived)
- S9.4: GIVEN a mixed 4/4 + 7/8 score WHEN exported to MIDI THEN the time-signature meta events SHALL be `[(4,4),(7,8)]` and bar 2's first hit SHALL land at `4 * ppq` ticks. (derived)
- S9.5: GIVEN a drummer backup in 6/8 WHEN imported THEN it SHALL be accepted with `ts=6`, `cellsPerBar=12`, 12-wide rows. (derived)
- S9.6: GIVEN a 6/8, 7/8 or mixed-meter song WHEN exported through the legacy `/api/export-midi` or `/api/export-gp5` routes THEN the real denominator and each bar's real length SHALL be written. (derived; DMO-FORMAT.md "Every exporter (DMO/ZIP/JSON, GP3–8/GP, GTP, MIDI, MusicXML) writes the real denominator and each bar's own meter and length")
- Test evidence: S9.1 `tests/test_meter_formats.py::test_six_eight_survives_every_format` (parametrised), `::test_six_eight_survives_gtp`; S9.2 `::test_seven_eight_is_not_rounded_to_the_nearest_four`; S9.3 `::test_mixed_meter_gtp_keeps_each_bars_own_meter`; S9.4 `::test_mixed_meter_midi_keeps_each_bars_own_length`; S9.5 `::test_import_accepts_a_denominator_other_than_four`. **S9.6 `none found`, and the legacy routes violate it** (defect D1).

### R10: Changing the default meter re-slices the grid [implemented]
- S10.1: GIVEN a 4/4 score of N bars WHEN the default meter is changed to 6/8 from the Beat Dots picker THEN the grid SHALL be re-sliced to the new stride, bars are not merged across tempo changes, the count of active cells is conserved, and Undo/Redo restores the original. (derived; tasks §20, verification)
- S10.2: GIVEN a reflow WHEN the target bar count would exceed the 256-bar limit THEN reflow SHALL throw rather than silently exceed the limit. (derived; `reflowLayout.test.ts`)
- S10.3: GIVEN a single bar with its own meter WHEN re-flowed THEN the other bars and their per-bar overrides SHALL be unchanged. (derived)
- S10.4: GIVEN a bar whose meter shrinks WHEN re-flowed THEN no note SHALL be left in padding. (derived)
- S10.5: GIVEN a tuplet, a dynamics ramp or a system break crossing the reflow boundary WHEN 4/4 becomes 1/4 THEN all SHALL be redistributed to the new bar grid. (derived)
- Test evidence: `web/src/workbench/desktopUx.test.tsx` "re-flows the score to 6/8 from the Beat Dots picker, keeping every note where it sounds"; `web/src/drummer-shared/domain/meterReflow.test.ts` "keeps sixteenth-note cells across denominator changes", "redistributes all cells, a crossing tuplet, dynamics and system breaks when 4/4 becomes 1/4", "retains tempo intervals and the local meter of bars that were not touched", "throws rather than silently exceeding the bar limit", "never leaves a note in padding"; `web/src/drummer-shared/domain/reflowLayout.test.ts` "keeps a bar's own meter and only re-cuts the rest", "rejects a reflow past the bar limit".

### R11: Beat Dots meter picker (UI) [implemented]
- S11.1: GIVEN a 6/8 song WHEN the Beat Dots control renders THEN it SHALL show six dots (one per eighth-note beat) and be a real button named by the meter. (derived; verification)
- S11.2: GIVEN the Beat Dots button WHEN clicked THEN it SHALL open two wheel columns (beats 1..16 / note value 2, 4, 8, 16) pre-set to the current meter; it submits from the keyboard, closes on Escape without applying, and never reports the meter already set. (derived)
- S11.3: GIVEN no song open THEN the Beat Dots button SHALL be disabled. (derived)
- Test evidence: `web/src/workbench/desktopUx.test.tsx` describe "Beat Dots meter popover": "renders one dot per beat of the real meter, so 6/8 shows six dots, not three", "is a real button named by the meter…", "stays disabled without a song", "opens with two wheels — beats and note value — pre-set to the current meter", "offers Drummer's range: 1–16 beats over 2, 4, 8 and 16", "applies a new meter only once both wheels agree…", "submits from the keyboard and closes on Escape without applying", "never reports an invalid pair…", "does not report a meter equal to the one already set".

### R12: Bar timing follows the real meter [implemented]
- S12.1: GIVEN a 6/8 bar WHEN bar start times are computed THEN the bar SHALL last three quarter notes, not the four its 16-column stride suggests; a 7/8 bar SHALL last 3.5. (derived)
- S12.2: GIVEN a time inside a padded bar WHEN mapped to a cell THEN it SHALL map to the bar's twelve real cells and never into padding. (derived)
- Test evidence: `web/src/workbench/editor/history.test.ts` "gives a 6/8 bar three quarter notes, not the four its 16-column stride suggests", "measures a 7/8 bar as three and a half quarter notes", "spreads the bar's twelve real cells across its whole duration", "maps a time in the last real cell to that cell, never into padding".

---

## Format import and export (GP, MIDI, MusicXML, GTP)
Source: openspec/changes/extract-drumaio-desktop/design.md ("Format conversion"), verification.md; FORMAT-SUPPORT.md; DMO-FORMAT.md; openspec/changes/align-drummer-ui-desktop-ux/tasks.md §17

### R13: Supported format matrix [implemented]
- S13.1: GIVEN a score WHEN exported THEN DMO v1 (default), legacy ZIP, Drumaio JSON, MIDI, MusicXML, MXL, GP3, GP4, GP5, GP6/GPX, GP7/8 `.gp`, and genuine GP2.21 `.gtp` SHALL each be written with their real encoding; GP1 and MuseScore/Sibelius proprietary files are neither read nor written. (derived; FORMAT-SUPPORT.md table)
- S13.2: GIVEN a request naming an unknown format or a path-like format string WHEN `/api/convert` is called THEN it SHALL return 400 without writing. (derived)
- S13.3: GIVEN a `.gtp`, `.mid`, `.midi`, `.musicxml`, `.xml`, `.mxl`, `.gp3/4/5/6/7/8`, `.gpx`, `.gp`, `.dmo`, `.json` or `.zip` file WHEN imported THEN it SHALL be routed to the correct reader; any other extension SHALL fail. (derived)
- S13.4: GIVEN a score file over 20 MB WHEN imported THEN it SHALL be refused with HTTP 413. (derived)
- S13.5: GIVEN GP3-8/GPX/GP/MusicXML/MXL/MIDI WHEN parsed THEN parsing SHALL run in the bundled Node parser with a timeout, and a parser crash, timeout or non-JSON output SHALL surface as an explicit `ImportFailure`. (derived; design "Node 解析器预打包")
- Test evidence: S13.1 `tests/test_formats.py::test_real_format_roundtrip` (parametrised over formats), `::test_gtp_real_gp2_roundtrip`, `scripts/test_omr_studio_import.py::test_real_guitarpro_files`, `::test_real_gp7_via_shared_alphatab_exporter`, `::test_real_musicxml_and_compressed_musicxml`; S13.2 `tests/test_formats.py::test_legacy_rejects_tuplets_and_unknown_format`, `tests/test_ai.py::test_desktop_assets_conversion_errors_and_bad_names`; S13.3 `scripts/omr_studio_editor.test.mjs` "routes unified uploads by format, including uppercase score names"; S13.4 `scripts/test_omr_studio_import.py::test_parser_failures_are_explicit`, `::test_expired_preview_and_audio_limits`; S13.5 `::test_parser_failures_are_explicit`.
- Code: `scripts/score_formats.py` (`FORMATS`), `scripts/omr_studio_import.py:16-18`, `:69-111`.

### R14: Exact-time conversion; refuse what cannot be represented [implemented]
- S14.1: GIVEN a duration that cannot be expressed as ordinary/dotted values or a 2..12 tuplet ratio WHEN converted to GP/MusicXML THEN conversion SHALL raise "Duration cannot be represented without rounding". (derived; AGENTS.md "Do not round rational tuplets")
- S14.2: GIVEN a score with grace notes WHEN exported to MIDI THEN it SHALL be refused ("MIDI … Grace export is rejected"); WHEN exported to GP3 THEN it SHALL be refused ("GP3 … unsupported grace conversion rejected"). (derived; FORMAT-SUPPORT.md)
- S14.3: GIVEN a score with a tuplet WHEN exported to GTP THEN it SHALL be refused ("no tuplets"). (derived; FORMAT-SUPPORT.md)
- S14.4: GIVEN more than six simultaneous notes WHEN exported to GTP (or more than seven when exported to GP5) THEN conversion SHALL raise an explicit error. (derived; FORMAT-SUPPORT.md + `export_gp5.py`)
- S14.5: GIVEN a MIDI export WHEN written THEN `ticks_per_beat` SHALL be `lcm(960, all q denominators)` so every tuplet lands on an integer tick; if that exceeds 32767 it SHALL be refused. (derived)
- S14.6: GIVEN a GP3/4/5 export WHEN written THEN the writer SHALL re-parse the file and refuse if the measure count does not read back equal. (derived; design "回读比较")
- S14.7: GIVEN a grid cell in state 14 (roll) WHEN converted THEN it SHALL expand to 32nd hits up to the next hit or bar end. (derived)
- S14.8: GIVEN the AI import prompt WHEN built THEN it SHALL describe the fixed-sixteenth grid, require `barTimeSignatures` for bars in another meter, and no longer refuse non-x/4 meters. (derived; tasks §20)
- Test evidence: S14.1 `tests/test_formats.py::test_legacy_rejects_tuplets_and_unknown_format`; S14.2 grace-specific refusal `none found` (the general refusal path is covered by `::test_shuffle_8_dmo_midi_exact_and_lossy_formats_refused`); S14.3 `::test_legacy_rejects_tuplets_and_unknown_format`; S14.4 `none found` (no >6-simultaneous test); S14.5 `tests/test_meter_formats.py::test_mixed_meter_midi_keeps_each_bars_own_length`; S14.6 `scripts/test_omr_studio_import.py::test_real_gp7_via_shared_alphatab_exporter` + `scripts/score_formats.py:276-279`; S14.7 `scripts/test_omr_studio_import.py::test_current_export_expands_rolls_and_exact_tuplet_slots`; S14.8 `tests/test_ai.py::test_ai_prompt_describes_the_real_grid_and_no_longer_refuses_other_denominators`.
- Code: `scripts/score_formats.py` (`rhythm_parts`, the three sequential guards, readback).

### R15: Lossy conversions are refused, never approximated [implemented]
- S15.1: GIVEN a score with a non-empty or unknown-version performance overlay WHEN exported to mid/gp/gp5/musicxml/mxl/gtp THEN the export SHALL be refused. (derived; requirement + FORMAT-SUPPORT.md)
- S15.2: GIVEN a score with dynamics envelopes WHEN exported to any third-party format THEN the export SHALL be refused. (derived; FORMAT-SUPPORT.md "current third-party-format exports reject envelopes")
- S15.3: GIVEN a `shuffle-8` score WHEN exported to gp/gp/musicxml/mxl/gtp THEN the export SHALL be refused; MIDI and DMO SHALL succeed with exact triplet fractions. (derived; add-local-agent design §5.4)
- S15.3b: GIVEN a `shuffle-8` score WHEN exported via the legacy `/api/export-midi` route THEN the exact triplet fractions SHALL be written. (derived; "Every exporter")
- S15.3c: GIVEN a `shuffle-8` score WHEN exported via the legacy `/api/export-gp5` route THEN the export SHALL be refused. (derived)
- S15.4: GIVEN a drum that is not in `GM_PITCH` and has hits WHEN converted THEN conversion SHALL raise "Unsupported drum". (derived)
- Test evidence: S15.1/S15.2 `tests/test_formats.py::test_advanced_overlay_saved_and_lossy_conversions_refused`; S15.3 `::test_shuffle_8_dmo_midi_exact_and_lossy_formats_refused`. **S15.3b/S15.3c `none found`, and the legacy routes do not do it** (defect D1).
- Code: `scripts/score_formats.py` (guards in `export_score`).

### R16: Import is transactional [implemented]
- S16.1: GIVEN an import that fails WHEN it fails THEN no existing song or audio SHALL be overwritten and no partial song directory SHALL appear in the library. (derived)
- S16.2: GIVEN a song name that already exists WHEN creating THEN the request SHALL fail with 409. (derived)
- S16.3: GIVEN a replace-score preview token WHEN the song changes before commit, the token expires (over 600 s), or a job is running THEN the request SHALL fail with 409 and the old score SHALL remain. (derived)
- S16.4: GIVEN a replace-score commit WHEN an `OSError` occurs mid-write THEN the previous files SHALL be restored and HTTP 500 returned. (derived)
- S16.5: GIVEN an embedded `bgmFile` WHEN a score is created THEN the audio SHALL be transcoded to MP3 and attached only to the new song; an invalid embedded audio SHALL fail the import and preserve everything. (derived)
- S16.6: GIVEN an uploaded audio file over 200 MB WHEN attached THEN it SHALL be refused with 413. (derived)
- Test evidence: S16.1 `scripts/test_omr_studio_import.py::test_conflict_and_invalid_file_never_overwrite`, `::test_corrupt_candidate_rejected_without_writes`; S16.2 `::test_conflict_and_invalid_file_never_overwrite`; S16.3 `::test_stale_preview_and_busy_song_rejected`, `::test_expired_preview_and_audio_limits`; S16.4 `::test_failed_commit_rolls_back`; S16.5 `::test_zip_embedded_audio_only_applies_to_new_song`, `::test_invalid_audio_preserves_everything`; S16.6 `::test_expired_preview_and_audio_limits`.

### R17: Shuffle (`grooveFeel`) [implemented]
- S17.1: GIVEN `grooveFeel = "shuffle-8"` WHEN cells are timed THEN each beat's four 16th cells SHALL map to quarter-note fractions `[0, 1/3, 2/3, 5/6]` (32nd halves `+1/6, +1/6, +1/12, +1/12`). (derived; design §5.4)
- S17.2: GIVEN `grooveFeel = "invalid-feel"` WHEN saved THEN the save SHALL return 400; `"shuffle-8"` SHALL persist and be returned by `/api/song`. (derived)
- S17.3: GIVEN a `grooveFeel` change WHEN made through the command bus (`set_groove_feel`) THEN it SHALL be validated and enter the `BoundedHistory` undo stack. (derived)
- S17.4: GIVEN a song with `grooveFeel = shuffle-8` WHEN played THEN `cellOffsetInBeats` SHALL return triplet-fraction offsets aligned with the BGM timeline. (derived)
- Test evidence: S17.1 `tests/test_formats.py::test_shuffle_8_dmo_midi_exact_and_lossy_formats_refused`; S17.2 `tests/test_studio_modules.py::test_save_and_song_roundtrip_groove_feel_and_rejects_invalid`; S17.3/S17.4 `web/src/workbench/ui-overlay/uiOverlay.test.tsx` "handles set_groove_feel, edit_tuplet (including lossy rejection), and cellOffsetInBeats shuffle timing".

### R18: GP5 and MIDI via the legacy `/api/export-gp5` and `/api/export-midi` routes [partial]
- S18.1: GIVEN a request to `/api/export-gp5` or `/api/export-midi` WHEN served for a 3/4 or 5/4 song THEN the exported file SHALL carry the right numerator and `beats*960` ticks per measure. (derived; existing test)
- S18.2: GIVEN a 6/8, 7/8 or mixed-meter song WHEN exported via these legacy routes THEN the real denominator and each bar's real length SHALL be written. (derived; "Every exporter")
- S18.3: GIVEN a tuplet in the score WHEN exported via these legacy routes THEN its position SHALL NOT be rounded to the nearest 32nd. (derived; AGENTS.md)
- S18.3b: GIVEN an advanced overlay, dynamics envelopes or shuffle feel WHEN exported via these legacy routes THEN the export SHALL be refused. (derived)
- S18.4: GIVEN a score with grace notes WHEN exported to MIDI via the legacy route THEN the export SHALL be refused. (derived; FORMAT-SUPPORT.md "Grace export is rejected")
- Test evidence: S18.1 `scripts/test_omr_studio_import.py::test_midi_and_gp5_export_current_edits_and_meter` (parametrised `[3,5]`). S18.2–S18.4 **`none found`**, and the code contradicts them (defect D1).

---

## Score engraving / notation rendering
Source: openspec/changes/archive/2026-11-22-renderer-era-score-engraving/{proposal,tasks,verification}.md; openspec/changes/align-drummer-ui-desktop-ux/design.md §6; openspec/changes/add-local-agent-mcp-live-ui/design.md §6; SYNC-DRUMMER.md

### R19: Pure layout planning layer (`src/engraving/`) [planned]
- S19.1: GIVEN a ScoreDocument WHEN planned THEN the pure planning layer (duration→width, system breaking, beam grouping, tuplet brackets, multi-measure rests, structure marks, A4 pagination) SHALL produce deterministic output: same input gives identical output. (derived; proposal/tasks)
- S19.2: GIVEN a bar in x/4 WHEN beams are grouped THEN they SHALL group by quarter-note beat windows; in x/8 by dotted-quarter windows. (derived; tasks)
- S19.3: GIVEN a non-standard duration WHEN engraved THEN it SHALL snap to the nearest standard duration and emit a warning; the model duration SHALL remain exact. (derived; proposal)
- S19.4: GIVEN a page WHEN rendered THEN each page SHALL be an SVG with a header title, a footer page number, and per-notehead hit regions mapping to bar/q/instrument. (derived; tasks)
- Test evidence: `none found` (no `src/engraving/` in this checkout). The live equivalent is the VexFlow grid projection in `web/src/drummer-shared/utils/vexflowRenderer.ts`, covered by `web/src/drummer-shared/drummerShared.test.tsx` "supports both strict 16th-grid and natural optical spacing modes", "renders a 6/8 bar inside a 16-column stride without a phantom tail of rests".

### R20: DrumGrid / GridCell / VexFlowStave shared primitives [implemented]
- S20.1: GIVEN a `GridCell` WHEN single-clicked and then double-clicked in quick succession THEN the two gestures SHALL be mutually exclusive and SHALL NOT clobber an existing ghost state. (derived; SYNC-DRUMMER.md)
- S20.2: GIVEN a `GridCell` with `onCellContextMenu` omitted WHEN right-clicked THEN it SHALL fall back to `onCycleAttr()`. (derived; design §4)
- S20.3: GIVEN a `DrumGrid` with tuplets and dynamics WHEN rendered THEN it SHALL render tuplet slot overlays and cresc/dim gradients inside the grid. (derived)
- S20.3b: GIVEN a 6/8 bar inside a 16-column stride WHEN rendered as notation THEN it SHALL show no phantom tail of rests, and rests SHALL break on eighth-note beats. (derived)
- S20.4: GIVEN a `VexFlowStave` WHEN the playhead is drawn in both grid and natural spacing modes THEN stems SHALL join to heads and the cursor SHALL follow the active spacing mode. (derived)
- Test evidence: all five have a same-named `it` in `web/src/drummer-shared/drummerShared.test.tsx`: "keeps single-click and double-click mutually exclusive without clobbering ghost state", "renders tuplet slots and dynamics overlays inside DrumGrid", "renders a 6/8 bar inside a 16-column stride without a phantom tail of rests", "breaks rests on eighth-note beats in an x/8 meter…", "renders VexFlowStave playhead cursor in grid & natural spacing and joins stems to heads". S20.2: `none found` as a named test (code at `web/src/drummer-shared/components/GridCell/GridCell.tsx` `onContextMenu` fallback).

### R21: Natural spacing toggle [implemented]
- S21.1: GIVEN no saved preference THEN `naturalSpacing` SHALL default to `false` (strict 16th grid). (derived; design §6)
- S21.2: GIVEN the natural-spacing toggle WHEN turned on THEN bar widths SHALL follow `w(du) = rod + du^0.6` with `rod = 0.55 + grace 0.35 + dot 0.18 + 32nd 0.15`, system widths clamped to `[0.55x, 1.85x]` of the mean, total width preserved. (derived; design §6)
- S21.3: GIVEN the toggle WHEN changed THEN the preference SHALL persist through `preferences-write` to `DRUMAIO_DATA_DIR/preferences.json` and as `drumaio.naturalSpacing` in localStorage. (derived)
- S21.4: GIVEN natural spacing on WHEN the playhead moves or the user clicks THEN `scoreNaturalCursorFraction` / `scoreNaturalPointerCell` SHALL map between time and X by piecewise-linear anchors. (derived)
- S21.5: GIVEN the toggle WHEN invoked as the `toggleNaturalSpacing` UI/Agent action THEN the state SHALL round-trip through `get_workbench_state`. (derived)
- Test evidence: S21.2 `web/src/workbench/workbench.test.tsx` "computes optical bar weights and toggles natural spacing across toolbar, persistence, and performance modal", `scripts/omr_studio_notation.test.mjs` "computeNaturalBarLayout gives sparse half notes less…", "computeNaturalBarWeights allocates wider bars to denser bars and preserves exact total width"; S21.3 same `workbench.test.tsx` case + "mounts SPA readiness hooks, syncs updater prefs, and persists preferences via bridge"; S21.4 `scripts/omr_studio_editor.test.mjs` "scoreNaturalCursorFraction and scoreNaturalPointerCell interpolate and invert non-uniform anchors"; S21.5 `web/src/workbench/ui-overlay/uiOverlay.test.tsx` "returns full workbench state on get_workbench_state".

### R22: Score Core model to notation (`src/core` + engraving) [planned]
- S22.1: GIVEN any score WHEN rendered by the Score Core pipeline THEN the render SHALL be driven by the model's exact rational events and `expandWrittenOrder()`, not by a 16-cell grid. (derived; engraving proposal)
- Test evidence: `none found`.

---

## Playback / audio
Source: openspec/changes/archive/2026-11-22-renderer-era-score-playback/{proposal,tasks,verification}.md; openspec/changes/archive/2026-11-22-renderer-era-practice-workbench/{proposal,tasks,verification}.md; openspec/changes/refactor-workbench-drummer-core/design.md §2

### R23: Model-driven scheduler (`src/playback/`) [planned]
- S23.1: GIVEN a ScoreDocument at 120 BPM WHEN scheduled THEN hits SHALL land at exact seconds; ghost velocity at most 25, accent at least 115, heavy 127. (derived; verification)
- S23.2: GIVEN a roll WHEN scheduled THEN it SHALL fill to the next same-instrument hit (2 beats x 4 = 8 hits at 0.125 s). (derived)
- S23.3: GIVEN a model grace note WHEN scheduled THEN it SHALL play 20 ms before the main note; a flam 30 ms before. (derived)
- S23.4: GIVEN a repeated section WHEN scheduled THEN the second pass SHALL start at a fresh second offset (a bar-start map keyed by written bar MUST NOT overwrite repeated bars). (derived; verification bug fix)
- S23.5: GIVEN a loop range WHEN scheduled THEN the segment SHALL loop `count` times (play order `[0,1,0,1,2]` = 10 s). (derived)
- S23.6: GIVEN the transport WHEN play/pause/stop/seek is invoked THEN it SHALL dispatch due hits by time window, freeze on pause, reset the pointer on seek, and auto-pause at the end. (derived)
- S23.7: GIVEN a tempo change inside a bar (tempoMap `q != 0`) WHEN scheduled THEN it SHALL be approximated by the segment-start tempo (documented limitation). (derived; verification "如实记录")
- Test evidence: `none found` for all (no `src/playback/` in this checkout).

### R24: Grid-playback engine (live) [implemented]
- S24.1: GIVEN a variable-BPM score WHEN played THEN bar starts SHALL follow per-bar tempo and locate the exact cell. (derived)
- S24.2: GIVEN a pointer x-coordinate WHEN converted to a cell THEN it SHALL be clamped to the bar and step through every intermediate cell while scrubbing. (derived)
- S24.3: GIVEN BGM and isolated stems WHEN played together THEN they SHALL stay aligned to the grid offset. (derived)
- S24.4: GIVEN a 5/4 score WHEN played and edited on its fifth beat THEN that beat SHALL be playable and editable. (derived)
- S24.5: GIVEN a roll cell WHEN played THEN it SHALL stop at its actual bar boundary (a 3/4 roll stops at cell 12). (derived)
- S24.6: GIVEN stem make-up gain WHEN mixed THEN it SHALL convert dB to a linear Web Audio gain. (derived)
- S24.7: GIVEN persisted active-but-unavailable stems WHEN loading THEN only available ones SHALL load. (derived)
- Test evidence: `scripts/omr_studio_timeline.test.mjs`: "builds variable-BPM bar starts and locates the exact cell", "maps a pointer x-coordinate to a clamped cell", "steps through every intermediate cell while scrubbing", "keeps BGM and isolated stems aligned to the grid offset", "converts stem makeup decibels to a linear Web Audio gain", "loads only stems that are both persisted active and available"; `scripts/omr_studio_editor.test.mjs`: "plays and edits the fifth beat of a 5/4 score", "a 3/4 roll stops at its actual bar boundary".

### R25: Grid pad editing mode + editor transport (practice-workbench) [planned]
- S25.1: GIVEN the editor WHEN the score/grid mode is switched THEN the choice SHALL persist in localStorage `drumaio.editorMode`. (derived; tasks C2)
- S25.2: GIVEN a grid pad cell WHEN left-clicked THEN it SHALL toggle the note via the command layer and be undoable; right-click SHALL cycle empty→ghost→accent→normal. (derived; tasks C1, C4)
- S25.3: GIVEN playback WHILE editing THEN the current grid column SHALL be highlighted (`grid-cell--now`) and editing SHALL stop playback. ( derived; tasks)
- S25.4: GIVEN the editor transport bar WHEN used THEN play/pause/stop + clickable progress + timecode + rate dropdown + current bar SHALL be present, and a rate change SHALL stop playback back to 0. (derived)
- Test evidence: `none found` (the grid-pad mode was reverted in `cdc987b`).

---

## Editor / undo / selection (React workbench)
Source: openspec/changes/align-drummer-ui-desktop-ux/{proposal,design,tasks,verification}.md; openspec/changes/archive/2026-11-22-renderer-era-score-editor/verification.md

### R26: Keyboard-first navigation [implemented]
- S26.1: GIVEN `selectedCell` is `null` WHEN an arrow key is pressed THEN the cursor SHALL auto-select `{bar: 0, drum: 0, cell: 0}` and move. (derived; design §3)
- S26.2: GIVEN a bar WHEN `Tab`/`Shift+Tab` is pressed THEN the cursor SHALL jump by 4 subdivisions (one beat); `[`/`]` jump bars; `Home`/`End` jump to cell 0 / `cellsPerBar-1`; `Ctrl+Home`/`Ctrl+End` to first/last bar. (derived)
- S26.2b: GIVEN a selection WHEN `Shift+Arrow` is pressed THEN a marquee SHALL be created/extended inside the active bar. (derived)
- S26.3: GIVEN a range of cells with mixed 32nd splits WHEN `G`/`A` is pressed on an active marquee THEN ghost/accent SHALL be toggled across the whole marquee while preserving each cell's 32nd timing. (derived)
- S26.4: GIVEN `1`/`2`/`3`/`4` WHEN pressed THEN they SHALL set/cycle `Normal`/`Ghost`/`Accent`/`Double 32nd`. (derived)
- S26.5: GIVEN `Ctrl+C`/`Ctrl+V`/`Ctrl+D` WHEN pressed with no text selected THEN bar copy/paste/duplicate SHALL run; selected text inside a modal or sidebar SHALL still copy as text. (derived)
- S26.6: GIVEN `Escape` WHEN pressed WHILE a context menu, a modal/palette/shortcuts panel, or a marquee is open THEN they SHALL be dismissed in that hierarchical order. (derived)
- Test evidence: `web/src/workbench/desktopUx.test.tsx` "navigates cell cursor with auto-select, cross-bar wrap, beat tab, and bar jumps", "extends marquee range on Shift+Arrow and toggles ghost/accent while preserving 32nds"; `scripts/omr_studio_editor.test.mjs` "moves a keyboard selection across bar boundaries". S26.4–S26.6 `none found` as named tests.


### R27: Bilingual shortcut mapping (legacy page) [implemented]
- S27.1: GIVEN the legacy `omr_studio.html` page WHEN the editing shortcuts are pressed THEN they SHALL map to Drummer cell states (including ghost-32nd and the G ghost toggle), and the accent shortcut SHALL preserve 16th and 32nd timing. (derived)
- Test evidence: `scripts/omr_studio_editor.test.mjs` "maps editing shortcuts to Drummer cell states", "maps ghost 32nd-note shortcuts and the G ghost toggle", "maps accent shortcut while preserving 16th and 32nd timing".

### R28: Bar clipboard and row helpers [implemented]
- S28.1: GIVEN a bar WHEN `insertBarBefore` / `duplicateBarAfter` / `clearBarAt` are applied THEN the 1-based `barBpm`, `dynamics`, `systemBreaks` and `imgBar` SHALL be remapped and kept intact. (derived; design §3)
- S28.2: GIVEN a drum row WHEN `fillDrumRowInBar` / `transformDrumRowInBar` are applied THEN the row SHALL be filled every 4 / 2 / 1 cells or converted to normal / ghost / accent without touching other rows. (derived)
- Test evidence: `web/src/workbench/desktopUx.test.tsx` "inserts before, duplicates, clears, fills, and transforms drum rows atomically"; `web/src/workbench/workbench.test.tsx` "remaps 1-based barBpm, dynamics, systemBreaks and preserves imgBar on bar insert/delete".

### R29: Right-click context menus (four zones) [implemented]
- S29.1: GIVEN a grid cell or an active marquee WHEN right-clicked THEN a single floating `role="menu"` SHALL open with hit states, 32nd variants, Clear, Tuplet (T), Dynamics (D), and Clear Marquee when a marquee is active. (derived; design §2)
- S29.2: GIVEN a drum row label WHEN right-clicked THEN the menu SHALL offer preview sound, quick fill (Quarter (4) / 8th (2) / 16th (1)), row transforms, and clear row. (derived)
- S29.3: GIVEN a bar header WHEN right-clicked THEN the menu SHALL offer audition (P), copy / paste / duplicate, insert before / after, toggle system break, clear bar, and delete bar. (derived)
- S29.4: GIVEN a library song item WHEN right-clicked THEN the menu SHALL offer open, rename (F2), re-run recognition (when video/audio exists), restore original (when restorable), and delete. (derived)
- S29.5: GIVEN an open menu WHEN `ArrowUp` / `ArrowDown` / `Home` / `End` / `Enter` / `Escape` are pressed THEN navigation SHALL skip dividers and disabled items, execute enabled items, and close on Escape; an outside `mousedown`, window `blur` and scroll SHALL also dismiss it. (derived)
- Test evidence: `web/src/workbench/desktopUx.test.tsx` "supports keyboard navigation, executes enabled items, and closes on Escape", "opens cell, drum label, bar header, and song context menus on right click"; `web/src/workbench/ui/uiPrimitives.test.tsx` "ContextMenu renders ui-kbd shortcuts and an SVG check mark inside wb-context-check".

### R30: Command palette and shortcuts modal [implemented]
- S30.1: GIVEN `Ctrl+K` WHEN pressed THEN `#commandPalette` SHALL toggle; `?` or `F1` SHALL toggle `#shortcutsModal`. (derived; design §3)
- S30.2: GIVEN the palette WHEN opened THEN it SHALL list Rhythm / Drum / Bar command groups (27 commands) acting on the marquee or the active cell, falling back to the score start with the target shown; a command whose own precondition is unmet SHALL be listed but disabled with a reason. (derived; tasks §19)
- S30.3: GIVEN no song open WHEN the palette is opened THEN score-dependent edit commands SHALL NOT be listed. (derived)
- S30.4: GIVEN the palette WHEN themed THEN theme commands SHALL NOT appear (the theme is set in Settings). (derived)
- S30.5: GIVEN the shortcut entry WHEN shown THEN it SHALL be labelled "Keyboard Shortcuts / 快捷操作说明". (derived)
- S30.6: GIVEN a status-bar async failure WHEN surfaced THEN it SHALL appear as an error in the status bar (`role="status"`, `aria-live`), not only as a modal. (derived)
- Test evidence: `web/src/workbench/desktopUx.test.tsx` "supports keyboard auto-select, Shift+Arrow marquee, batch ghost, Ctrl+K palette, and ? shortcuts", "puts rhythm and drum-editing commands first in the palette and targets the active selection", "hides score-dependent edits from the palette while no score is open", "keeps an edit listed but disabled when only its own precondition is missing", "renames the shortcuts entry to a plain keyboard-shortcuts label", "surfaces an async failure in the status bar as an error, not only as a modal alert". S30.4 `none found` as a named test.

### R31: Library, import hub and home navigation [implemented]
- S31.1: GIVEN the library WHEN filtered through `#libraryFilter` THEN only matching songs SHALL show and the empty state SHALL offer quick actions. (derived)
- S31.2: GIVEN an import WHEN running THEN `ImportHub` SHALL show live progress, lock concurrent imports until done, and open the finished song. (derived)
- S31.3: GIVEN a background job failure WHEN it occurs THEN `ImportHub` SHALL show it and preserve the failed URL input for retry. (derived)
- S31.4: GIVEN the brand title WHEN clicked THEN it SHALL navigate home, auto-saving first. (derived; tasks §16)
- S31.5: GIVEN `#notices` WHEN collapsed THEN it SHALL collapse into the status-bar `#noticesToggle` and expand a bar-jump popover on click. (derived)
- S31.6: GIVEN a bar header WHEN clicked THEN it SHALL focus the bar and toggle bar loop; the source image stays fixed with no lightbox. (derived)
- S31.7: GIVEN a song WHEN renamed or deleted THEN rename SHALL keep its identity so the original can still be restored, and delete SHALL be explicitly confirmed. (derived)
- Test evidence: `web/src/workbench/desktopUx.test.tsx` "filters library songs via #libraryFilter and shows quick actions in empty state", "shows live import progress in ImportHub, locks concurrent imports until done, and opens finished song", "shows background job failures in ImportHub and preserves failed URL inputs for retry", "turns the brand title into a home button", "collapses #notices into statusbar #noticesToggle and expands bar-jump popover on click", "focuses & toggles bar loop on header click, keeps source image fixed without lightbox…"; S31.7 `scripts/test_omr_studio_import.py::test_restore_after_rename_preserves_identity`.

### R32: Bounded undo/redo history [implemented]
- S32.1: GIVEN a document edit WHEN applied THEN it SHALL push onto `BoundedHistory`, and undo / redo SHALL be reversible across insert/delete bar, cell edits, tuplet edits and groove-feel changes. (derived)
- S32.2: GIVEN an `edit_cells` command WHEN any target cell is covered by a tuplet overlay THEN the command SHALL be rejected without mutating song or history. (derived; design §2.5)
- S32.3: GIVEN `edit_cells` with an out-of-range bar index, an unknown drum name or a cell state outside 0..14 THEN it SHALL be rejected. (derived)
- S32.4: GIVEN `edit_tuplet` WHEN the edit would be lossy THEN it SHALL be rejected. (derived)
- S32.5: GIVEN history WHEN at capacity THEN the oldest entry SHALL be dropped. (derived)
- Test evidence: `web/src/workbench/ui-overlay/uiOverlay.test.tsx` "edits cells, pushes onto undo history, and supports undo/redo", "rejects edit_cells touching a tuplet-covered cell without mutating song or history", "validates edit_cells bounds, drum names, and cell states", "handles edit_bar_bpm, insert_bar, delete_bar, set_tempo, open_song, set_playback, save_current_song", "handles set_groove_feel, edit_tuplet (including lossy rejection), and cellOffsetInBeats shuffle timing"; `scripts/omr_studio_editor.test.mjs` "maintains bounded undo and redo history".

---

## Score Core / DMO v2 (archived renderer-era) — score-document
Source: openspec/changes/archive/2026-11-22-renderer-era-score-core/specs/score-document/spec.md; .../design.md; DMO-FORMAT.md ("Version 2")

Status note: every requirement in this section is `planned`. `score.json`, `drumaio.score`, `expandWrittenOrder` and `deriveGrid` have no match in `git ls-files`. `DMO-FORMAT.md:28` itself states "DMO v2 score-document read/write remains planned future work."

### R33: 精确时间模型 [planned]
- S33.1: GIVEN 一个含三连音八分音符（时值 `1/3`）的小节 WHEN 序列化为 DMO v2 再读回 THEN 事件时值仍为 `1/3`，与原模型严格相等；模型、持久化与派生路径 SHALL NOT 使用浮点近似或静默取整。 (spec; "连音时值精确往返")
- Test evidence: `none found`. (The live v1 overlay validator does keep exact reduced rationals — `scripts/performance.py:44-49`, tested by `tests/test_performance.py::test_arbitrary_instruments_rational_time_and_unknown_fields_roundtrip` — but that is not a Score Core model.)

### R34: 乐谱结构 [planned]
- S34.1: GIVEN bar 0 为 4/4、bar 4 变为 7/8 WHEN 校验模型 THEN 校验通过，各小节按其生效拍号的时值核对声部容量。 (spec; "中途变拍号成立")
- S34.2: GIVEN 4/4 小节内声部时值合计为 3/1 WHEN 运行校验 THEN 返回结构化错误，指明小节号与声部。 (spec; "声部容量不合法被拒绝")
- S34.3: GIVEN a voice WHEN durations are derived THEN each event's duration SHALL be "next event position minus own position" (last to bar end), and gaps SHALL be filled with explicit rests only at the lead, inside tuplets and after regions. (derived; design "链式时值语义")
- Test evidence: `none found`.

### R35: 鼓件套与乐器实例 [planned]
- S35.1: GIVEN 两个 Crash 实例共享同一 MIDI 音高 WHEN 序列化往返 THEN 两个实例以各自 ID 保留，互不合并。 (spec; "同音高双镲片保留为两个实例")
- S35.2: GIVEN a hi-hat pedal WHEN modelled THEN it SHALL be a technique on the hi-hat instrument, not a separate drum row. (derived; requirement text)
- Test evidence: `none found`. (The live v1 overlay does allow two instrument definitions to share a MIDI pitch — `tests/test_performance.py::test_arbitrary_instruments_rational_time_and_unknown_fields_roundtrip` — but the grid editor still has fixed drum rows and FORMAT-SUPPORT.md lists pedal hi-hat as unsupported.)

### R36: 音符表现力 [planned]
- S36.1: GIVEN 4/4 声部内含一个倚音 + 若干合计恰为 4/1 的常规音符 WHEN 校验 THEN 通过；倚音按顺序随其主音符呈现。 (spec; "倚音不占容量")
- S36.2: GIVEN a written dynamics mark or hairpin WHEN modelled THEN it SHALL be anchored to a `{bar, q}` range with optional instrument scope. (derived; requirement text)
- Test evidence: `none found`.

### R37: 反复结构 [planned]
- S37.1: GIVEN 含两遍反复 + 1./2. 跳房子的小节序列 WHEN 调用 `expandWrittenOrder()` THEN 输出书写顺序小节序列，相同输入输出恒等。 (spec; "反复展开确定性")
- S37.2: GIVEN D.C. / D.S. / segno / coda marks WHEN imported THEN they SHALL be kept as fact-layer navigation marks with a warning and SHALL NOT be silently dropped or silently expanded. (derived; requirement text)
- S37.3: GIVEN navigation marks WHEN `expandWrittenOrder` runs THEN it SHALL implement Da Capo / Dal Segno / Fine / To Coda / Coda with loop protection (`MAX_EMITTED`). (derived; boundary-completions verification)
- S37.4: GIVEN a GP file with `repeatCount` WHEN imported THEN it SHALL be stored as total passes (`+1`). (derived; design "alphaTab 模型事实")
- Test evidence: `none found`. (The live importer shows repeats in written order and reports a warning — FORMAT-SUPPORT.md — but has no model-level repeat structure.)

### R38: DMO v2 容器与兼容读取 [planned]
- S38.1: GIVEN 一个含 barTuplets、dynamics、bgm 与 performance overlay 的 v1 文档 WHEN 导入 THEN 网格、连音、力度、bgm 与 overlay 事件全部并入 v2 模型，无静默丢弃。 (spec; score-document "v1 文档无损进入模型")
- S38.2: GIVEN manifest 声明 version 3 WHEN 导入 THEN 拒绝并报告不支持的版本，不产生任何库变更。 (spec; "未知版本拒绝")
- S38.3: GIVEN DMO v1、历史无 manifest ZIP 与纯 JSON 备份 WHEN imported THEN they SHALL be converted to a v2 model with grid, barTuplets, dynamics ramps, per-bar BPM, bgm, `studio.json` and v1 overlay events merged; unrepresentable information SHALL be rejected explicitly or kept with a warning. (derived; requirement text)
- S38.4: GIVEN a v2 write WHEN committed THEN it SHALL validate first and use a temporary file with atomic replacement. (derived; requirement text)
- Test evidence: `none found` for the v2 behaviours. The live reader refuses any manifest version other than 1 — `tests/test_document.py::test_invalid_version_and_legacy`, `scripts/document.py:30-32` — which is the correct v1 behaviour and not a v2 reader.

### R39: 网格派生器 [planned]
- S39.1: GIVEN 单打击乐轨、10 行内鼓件、16 分格可表示的事件序列 WHEN 派生 THEN 产出与 `patternBuilder` 语义一致的 Pattern。 (spec; "可表示谱面派生成功")
- S39.2: GIVEN bar 4 拍号从 4/4 变为 7/8 WHEN 派生 THEN 返回结构化错误指明 bar 4，不产出部分 Pattern；中途变拍号、越界连音、同格混合动态、无对应鼓件行的实例 SHALL NOT 部分静默降级。 (spec; "中途变拍号拒绝派生" + requirement text)
- Test evidence: `none found`.

### R40: 乐谱文件导入到模型 [planned]
- S40.1: GIVEN 含 ghost/accent 与反复的 GP5 鼓谱样本 WHEN 导入到模型 THEN 事件时间精确、技法映射、反复入 structure，warnings 仅含确实不可映射项。 (spec; "GP5 导入保真")
- S40.2: GIVEN 未知鼓位 WHEN imported to the model THEN it SHALL create an independent instrument instance and SHALL NOT be dropped; unmappable technique or structure SHALL produce warnings. (derived; requirement text)
- S40.3: GIVEN a MIDI import WHEN mapped THEN channel 9 (or percussion-instrument) tracks SHALL be the drum tracks and be merged; missing tempo or meter SHALL default to 4/4 at 120; unknown GM pitches SHALL become `gm-N` instrument instances. (derived; design "MIDI 导入")
- S40.4: GIVEN alphaTab events WHEN adapted THEN `note.percussionArticulation` (>0 authoritative) SHALL supply the GM key, `beat.dynamics` the velocity, `note.accentuated` / `isGhost` the articulations, and `masterBar.tempoAutomation` the mid-bar tempo. (derived; design "alphaTab 模型事实")
- Test evidence: `none found`. Note the live importer **rejects** an unknown drum instead of creating an instance (`scripts/omr_studio_import.py:137-139`), so S40.2 describes behaviour the live code deliberately does not have — see contradiction D6.

---

## Score Core / DMO v2 (archived renderer-era) — dmo-document
Source: openspec/changes/archive/2026-11-22-renderer-era-score-core/specs/dmo-document/spec.md

### R41: DMO v2 乐谱正本 [planned]
- S41.1: GIVEN score.json 携带实现未声明的字段 WHEN 序列化后再解析 THEN 未知字段逐字保留，文档通过校验。 (spec; "v2 往返含未知字段")
- S41.2: GIVEN score.json 声明 `version: 3` WHEN 导入 THEN 拒绝并报告不支持的乐谱文档版本，不产生任何库变更。 (spec; "未来版本拒绝")
- S41.3: GIVEN a DMO v2 container WHEN declared THEN the manifest SHALL be `version: 2`, `score: "score.json"`, and `score.json` SHALL carry `schema: "drumaio.score"`. (derived; requirement text)
- Test evidence: `none found`.

### R42: pattern.json 降级为派生缓存 [planned]
- S42.1: GIVEN 一个 v2 文件同时含过期的 pattern.json 与最新的 score.json WHEN 读取 THEN 文档内容仅来自 score.json，过期缓存被忽略。 (spec; "缓存过期不影响正本")
- Test evidence: `none found`. (In the live v1 reader `pattern.json` is the only source of truth and a `config.json` alongside it is an error — `scripts/document.py:33`.)

### R43: v1 文档转换为 v2 模型 [planned]
- S43.1: GIVEN 一个含 barTuplets、dynamics、bgm 与 v1 performance overlay 的 v1 文档 WHEN 导入 THEN 网格、连音、力度、bgm 与 overlay 事件全部并入 v2 模型，overlay 原文同时进入附件证据层。 (spec; dmo-document "v1 文档无损进入模型")
- Test evidence: `none found`.

---

## Model-driven editor (archived renderer-era, `src/editor`) [planned]
Source: openspec/changes/archive/2026-11-22-renderer-era-score-editor/{proposal,verification}.md; ux-overhaul/verification.md

### R44: Command layer with inverse commands [planned]
- S44.1: GIVEN the command layer WHEN `insertNote` / `removeEvent` / `setVelocity` / `toggleArticulation` / `setSticking` / `setTechnique` / `addBar` / `removeBars` / `setMeter` / `setTempo` / `setRepeat` / `setVolta` / `setMeta` are applied THEN each SHALL have a forward, a rejection and an inverse (undo) path. (derived; verification)
- S44.2: GIVEN insert / delete / meter change / bar removal WHEN applied THEN `validateScoreDocument` SHALL pass afterwards (capacity always legal; `rebuildAll()` after structural commands). (derived)
- S44.3: GIVEN an out-of-range insert, an unknown instrument, an unknown technique, or deleting every bar WHEN applied THEN the operation SHALL be rejected and the document SHALL remain unchanged. (derived)
- S44.4: GIVEN the undo stack WHEN apply / undo / redo run THEN every step SHALL be reversible (including bar removal by snapshot), a failed command SHALL NOT change state, and a new command SHALL clear redo. (derived)
- S44.5: GIVEN the cursor state machine WHEN durations advance THEN the cursor SHALL cross bars, jump between events and snap to the quantization grid. (derived)
- S44.6: GIVEN rendered hit regions WHEN the user clicks THEN `nearestRegion` SHALL return the nearest hit, or null outside its radius. (derived)
- S44.7: GIVEN the clipboard WHEN bars are copied and pasted THEN notes SHALL be identical and a meter fragment SHALL write into `meterMap`. (derived)
- Test evidence: `none found` (no `src/editor/` in this checkout).

### R45: UX overhaul interactions (archived renderer-era) [planned]
- S45.1: GIVEN a destructive action WHEN invoked THEN it SHALL go through a danger-confirmation modal. (derived; ux-overhaul "约束")
- S45.2: GIVEN AI is not configured WHEN the import view is shown THEN the analyze button SHALL be disabled but visible. (derived)
- S45.3: GIVEN one remaining bar WHEN `removeBar` is available THEN it SHALL be disabled. (derived)
- S45.4: GIVEN a save or export WHEN it succeeds or fails THEN a global toast SHALL report it (never `window.alert`). (derived)
- S45.5: GIVEN a menu WHEN opened THEN focus SHALL land on the first item, `ArrowUp`/`ArrowDown` SHALL cycle enabled items, `Home`/`End` SHALL jump to the ends, and Escape or an outside click SHALL close it. (derived)
- S45.6: GIVEN a meter or tempo edit in the structure panel WHEN an illegal value (e.g. a non-power-of-two denominator) is submitted THEN it SHALL be rejected by `CommandError` and reported with a danger toast, and a legal change SHALL be undoable. (derived)
- Test evidence: `none found` as renderer-era tests. Closest live equivalent: `web/src/workbench/ui/uiPrimitives.test.tsx` "ModalDialog portals into PortalContainerProvider and closes on Escape and close button".

### R46: Native desktop shell (archived renderer-era) [planned]
- S46.1: GIVEN the app WHEN started THEN a system menu bar SHALL replace the in-app rail, with View (Ctrl+1..5), theme and language as radio items, and File → Save (Ctrl+S) / Export (Ctrl+Shift+E). (derived; native-desktop-shell verification)
- S46.2: GIVEN Close Tab or window close WHEN invoked with unsaved changes THEN a three-button confirm (save and close / discard / cancel) SHALL appear. (derived)
- S46.3: GIVEN the document title WHEN it changes THEN the window title SHALL be `name — Drumaio Studio` and dirty documents SHALL add `●`. (derived)
- S46.4: GIVEN Help → About WHEN invoked THEN a native dialog SHALL open. (derived)
- S46.5: GIVEN menu commands WHEN routed THEN they SHALL go one-way via `webContents.send`, and the renderer SHALL reach the main process only through `menu-state-sync` / `window-close` / `about-show`, each behind `trusted()`. (derived)
- Test evidence: `none found` (reverted in `cdc987b`; the live app calls `Menu.setApplicationMenu(null)` at `desktop/main.cjs:154`). See contradiction D7.

---

## Desktop security boundary
Source: openspec/changes/extract-drumaio-desktop/design.md ("Desktop boundary"); openspec/changes/refactor-workbench-drummer-core/design.md ("安全边界"); openspec/changes/add-local-agent-mcp-live-ui/design.md §2

### R47: Renderer isolation [implemented]
- S47.1: GIVEN the workbench `BrowserWindow` WHEN created THEN it SHALL use `contextIsolation: true`, `nodeIntegration: false` and `sandbox: true`; renderer code has no Node access and reaches the main process only through `desktop/preload.cjs` (`window.drumaio`). (derived)
- S47.2: GIVEN any `ipcMain.handle` in the desktop main process WHEN invoked THEN it SHALL verify `trusted(event)` — the sender is the workbench main frame at a trusted origin. (derived)
- Test evidence: `none found` as an automated test of `main.cjs` itself (static config at `desktop/main.cjs:341`; `trusted()` at `:160-167`). The packaged smoke path is covered indirectly by `tools/smoke-package.mjs` (CI only).

### R48: Loopback session credential [implemented]
- S48.1: GIVEN the backend WHEN started THEN Electron SHALL generate a random 32-byte session secret and inject it as `X-Drumaio-Session` only on requests from the workbench `webContents` to backend (or dev-proxy) routes. (derived)
- S48.2: GIVEN a request to a privileged `/api/*` route without the session credential WHEN received by the backend THEN it SHALL be refused. (derived; refactor design "X-Drumaio-Session")
- Test evidence: S48.1 at `HEAD` `none found` as an automated test of the Electron injection (static config at `desktop/main.cjs:390-396`); the "fresh 32-byte secret" tests — `tests/dev-ports.test.mjs` "dev sessions are fresh 32-byte hex secrets", "the dev session plugin stamps /api requests and leaves every other path alone", "without a session the plugin installs nothing, so Electron mode keeps its own secret", "web mode hands the same session to Vite and to the backend; electron mode hands it to neither" — belong to the **uncommitted** dev-proxy feature (`tools/dev-ports.mjs`, `tools/dev-proxy.mjs`, `tests/dev-ports.test.mjs`, all untracked). S48.2 `tests/test_ai.py::test_bad_analysis_and_session_guard_never_modify_library` (exists at `HEAD`).
- Code: `desktop/main.cjs:25`, `:62-65`, `:392-396`, `:399`.

### R49: Navigation and window limits [implemented]
- S49.1: GIVEN `will-navigate` / `will-redirect` to a URL that is not the setup page or under the backend/dev origin WHEN raised THEN navigation SHALL be cancelled. (derived; design "限制导航、窗口与 IPC")
- S49.2: GIVEN `window.open` or a target-blank link WHEN triggered THEN `setWindowOpenHandler` SHALL deny it. (derived)
- S49.3: GIVEN a permission request (camera, geolocation, notifications…) WHEN raised THEN only `media` from the workbench `webContents` at a trusted URL SHALL be granted. (derived)
- S49.4: GIVEN `DRUMAIO_DEV_URL` WHEN the app is packaged THEN it SHALL be ignored entirely; unpackaged, it SHALL be accepted only as `http://127.0.0.1:*` or `http://localhost:*` without credentials. (derived; refactor design)
- S49.5: GIVEN a second instance of the app WHEN launched THEN it SHALL not start a second backend; instead it SHALL forward `.dmo` file arguments to the running instance and show its window. (derived; single-instance lock)
- Test evidence: S49.4 `tests/dev-origin.test.mjs` "packaged builds always ignore DRUMAIO_DEV_URL and DRUMAIO_DEV_BACKEND_PORT", "unpackaged dev mode accepts loopback dev URL and valid backend port", "unpackaged dev mode rejects non-loopback or credentialed dev URLs". S49.1–S49.3 and S49.5 `none found` (static: `desktop/main.cjs:344-350`, `:149-152`; `desktop/dev-origin.cjs`).

### R50: Credential encryption [implemented]
- S50.1: GIVEN an AI API key or GitHub token WHEN persisted THEN it SHALL be encrypted with the OS keystore through Electron `safeStorage`; on a platform where encryption is unavailable the app SHALL state the real status and refuse to persist the key (session-only instead). (derived; design "不能加密的平台需明确表现实际状态")
- S50.2: GIVEN the agent chat settings WHEN read from the renderer THEN only `hasKey` SHALL be returned; the decrypted agent API key SHALL NOT reach the renderer, and every keyed Chat Completions request SHALL be made in the main process. (derived; agent design §2.3)
- S50.3: GIVEN a GitHub token for private-repo updates WHEN saved through IPC THEN it SHALL be stored encrypted and SHALL NOT be returned to the renderer; a save failure SHALL block install. (derived; spec "Credentials SHALL use OS encryption")
- S50.4: GIVEN an update download WHEN following a GitHub asset redirect THEN the `Authorization` header SHALL stay at `api.github.com` and SHALL NOT reach the redirect host. (spec text; "Credentials SHALL NOT reach redirect hosts")
- S50.5: GIVEN credentials and user data WHEN stored THEN they SHALL NOT be written into DMO files, logs or the repository. (derived; design "AI 密钥…不进 DMO/日志/仓库")
- Test evidence: S50.1/S50.2 `tests/agent-runtime.test.mjs` "agentSettings: defaults, encryption, readPublic secrecy, validation, and clearKey", "openai-compatible mode rejects non-loopback endpoint without key"; S50.3 `tests/update-manager.test.mjs` "trusted IPC persists encrypted token without returning it; save failure blocks install"; S50.4 `tests/updater.test.mjs` "private authorization stays at api.github.com during asset redirect", "check/download is retryable and reports ready; errors never expose credentials". S50.5 `none found` as a direct assertion (`scripts/document.py` never receives credentials; `studio.json` content is not inspected).
- Code: `desktop/main.cjs:218-221`; `desktop/agent-settings.cjs:83-86, 197-199`; `desktop/updater.cjs` (`githubRequest` redirect handling).

### R51: Vision-AI key handling (legacy path) [implemented]
- S51.1: GIVEN the vision-AI endpoint settings (`ai-settings.json`) WHEN read through `ai-settings-read` THEN the endpoint, model and the decrypted key SHALL be returned to the renderer so the settings modal can be pre-filled; the key SHALL be sent only to the user-configured Chat Completions endpoint with `follow_redirects=False`. (derived; extract design "AI import"; code behaviour)
- Test evidence: `tests/test_ai.py::test_analyze_validation_uses_mocked_endpoint`; `web/src/workbench/workbench.test.tsx` mocks `readAISettings` returning `{endpoint, model, key}`.
- Note: this is a deliberately different contract from R50.2 (the agent key is never returned). It is **not** listed as a defect; see "Reviewed and deliberately not listed" under "Candidate defects and contradictions".

---

## First-run setup and bilingual UI
Source: openspec/changes/archive/2026-11-08-extend-dmo-and-portable-updates/specs/desktop-workbench/spec.md; .../design.md ("系统语言准备界面"); openspec/changes/extract-drumaio-desktop/specs/dmo-document/spec.md; openspec/changes/align-drummer-ui-desktop-ux/design.md §5; tasks.md §8

### R52: Single-language preparation screen [implemented]
- S52.1: GIVEN a Chinese OS preferred language WHEN the preparation screen opens or fails and is retried THEN visible interface text is Chinese only; no paired English translation appears. (spec; "Chinese system first launch")
- S52.2: GIVEN an English OS preferred language WHEN the preparation screen opens or receives dependency progress THEN visible interface text is English only, including retry/error controls. (spec; "English system first launch")
- S52.3: GIVEN the preparation screen WHEN shown THEN it SHALL select Chinese for a Chinese OS preferred language and English otherwise, and the workbench SHALL use the same OS language as its default unless the user explicitly chooses a language. (derived; requirement text)
- S52.4: GIVEN raw dependency diagnostics (the `uv sync` log) WHEN the preparation screen is shown THEN they SHALL be collapsed by default. (derived; requirement text "Raw dependency diagnostics SHALL be collapsed by default")
- S52.5: GIVEN structured `uv sync` / backend progress WHEN received THEN the screen SHALL show one overall percentage across stages (python, download, install, backend) with the current item; progress SHALL never go backwards within one attempt and SHALL never reach 100 % before the workbench opens. (derived; align design §5)
- S52.6: GIVEN a retry WHEN triggered THEN progress SHALL reset while the heading and strip stay in the running state. (derived)
- S52.7: GIVEN the setup log WHEN it grows THEN it SHALL be capped so a long first run cannot grow it forever. (derived; **working copy only** — see note)
- Test evidence: S52.1/S52.2 `tests/setup-language.test.mjs` "system language selects a single complete UI language" (exists at `HEAD`). S52.4 **complies at `HEAD`**: the committed `desktop/setup.html:269-272` renders the log inside `<details id="logDetails">` with no `open` attribute, so it is collapsed by default; `none found` as an automated test at `HEAD`. S52.5 `tests/runtime.test.mjs` "createSetupProgressTracker and parseUvProgressLine compute monotonic overall and per-step percentages"; `web/src/workbench/workbench.test.tsx` "mounts SPA readiness hooks, syncs updater prefs, and persists preferences via bridge" (S52.3 workbench default). S52.6, S52.7 `none found` at `HEAD`.
- **Working-copy caveat (uncommitted, not at `HEAD`):** the working tree contains an in-progress redesign of this screen — `desktop/setup.html` (+403 lines), `desktop/setup.js`, `desktop/setup-copy.mjs`, and untracked `desktop/setup-view.mjs` and `tests/setup-view.test.mjs`. That change replaces the collapsed `<details>` log with an always-open pane (`desktop/setup.html:149-150`: "The log is always open … No toggle to forget to open") and adds tests asserting it (`tests/setup-view.test.mjs` "the loading page has one status strip and a log pane, not a grid of step cards", "the log pane is docked bottom-right, full width of its column, and scrolls on its own", "the log keeps the newest lines and is capped so a long first run cannot grow it forever", "status messages are derived from the phase and the current item only", "progress never goes backwards and never jumps to 100% before the workbench opens", "retry resets progress but keeps the heading and the strip in the running state"). **If that change is committed unchanged, S52.4 will violate the spec and R52 becomes `partial`** (see contradiction D2).

### R53: Independent desktop workbench and setup failure [implemented]
- S53.1: GIVEN a first launch without a Python environment WHEN dependency installation fails THEN the app SHALL display the failure and offer retry while keeping user documents intact. (spec; extract "Setup failure")
- S53.2: GIVEN the workbench WHEN run THEN it SHALL run from its own repository and release package, prepare its environment automatically, expose Chinese and English UI, and preserve existing editing capabilities; it SHALL NOT depend on a sibling Drummer checkout or a system Python. (derived; requirement text + AGENTS.md)
- S53.3: GIVEN a restart WHEN the environment was previously completed THEN the ready marker SHALL be reused and setup skipped; a failed installation SHALL never write the ready marker and a retry SHALL repeat setup; a damaged cached environment SHALL be repaired before readiness. (derived; design "重启复用已完成环境")
- S53.4: GIVEN a first launch WHEN it runs THEN dependencies and model caches (`TORCH_HOME`, `AUDIO_SEPARATOR_MODELS_DIR`, `ADTOF_MODELS_DIR`, `HF_HOME`) SHALL live under a fixed per-user runtime root (or `DRUMAIO_DATA_DIR` when set), never inside the read-only install. (derived; align design §5)
- S53.5: GIVEN the native menu bar WHEN the window is created THEN it SHALL be hidden (`Menu.setApplicationMenu(null)`, `autoHideMenuBar`, `setMenuBarVisibility(false)`, `removeMenu`). (derived; align design §5)
- Test evidence: S53.3/S53.4 `tests/runtime.test.mjs` "first boot syncs dependencies and verifies; restart reuses the environment", "failed installation never writes ready marker and a retry repeats setup", "a damaged cached environment is repaired before readiness", "resolveSharedRuntimeRoot uses fixed per-user cache unless DRUMAIO_DATA_DIR or DRUMAIO_RUNTIME_DIR overrides it", "prepareRuntime stores dependencies and model caches in runtimeRoot so fresh dataRoot reuses them"; `tests/runtime-archive.test.mjs` "extracts the runtime archive into the destination with the system tar", "a missing or corrupt archive fails loudly instead of continuing silently". S53.1 end-to-end `none found` as an automated test (smoke script only); S53.5 `none found` (static, `desktop/main.cjs:154, 341-343`).

### R54: Bilingual workbench UI and theme [implemented]
- S54.1: GIVEN the workbench WHEN no language preference is saved THEN the default language SHALL follow the OS preferred language; an explicit choice SHALL persist through `preferences-write`. (derived)
- S54.2: GIVEN the theme system WHEN initialised THEN there SHALL be 11 themes with `Light` as the default, and `applyTheme` SHALL set `data-theme` and `colorScheme`. (derived; align design §6)
- S54.3: GIVEN user-facing text WHEN rendered THEN it SHALL exist in both the `zh` and `en` dictionaries (explicit dictionary, no regex substitution). (derived; refactor design)
- Test evidence: S54.1 `web/src/workbench/workbench.test.tsx` "mounts SPA readiness hooks, syncs updater prefs, and persists preferences via bridge"; S54.2 `web/src/drummer-shared/drummerShared.test.tsx` "provides all 11 drummer themes with Light as default", "applies Light & dark theme CSS variables and colorScheme cleanly"; `web/src/workbench/desktopUx.test.tsx` "defaults App theme to Light when no preference is saved". S54.3 `none found` as a dictionary-completeness test.

### R55: Protected DOM invariants [implemented]
- S55.1: GIVEN any UI change WHEN shipped THEN the protected ids (`#drumaio-spa-ready`, `#desktopLanguage`, `#desktopUpdates`, `#updateAutoCheck`, `#updateAutoDownload`, `#updateCheck`, `#agentToggle`, `#save`, `#libraryToggle`, `#desktopTheme`, `#aiSettings`, `#convertFormat`, `#convertScore`, `#play`, `#stop`, `#bpmIn`, `#bpmApplyAll`, `#playRate`, `#offIn`, `#grooveFeel`, `#undoEdit`, `#redoEdit`, `#barNotationBtn`, `#naturalSpacingBtn`, `#barVideoBtn`, `#fullScoreBtn`, `#performanceBtn`, `#drumSoundBtn`, `#fetchUrl`, `#fetchName`, `#fetchBtn`, `#fileIn`, `#uploadBtn`, `#songList`) SHALL remain intact. (derived; align design §4)
- S55.2: GIVEN the UI overlay WHEN patched THEN it SHALL NOT hide or remove the core probe controls (`#desktopLanguage`, `#desktopUpdates`, `#agentToggle`). (derived; agent proposal)
- S55.3: GIVEN the Electron smoke check (`DRUMAIO_SMOKE_EXIT=1`) WHEN it runs THEN it SHALL wait until `#drumaio-spa-ready`, `#desktopLanguage`, `#desktopUpdates`, `#agentToggle` and `window.drumaioPrepareRestart` exist. (derived; `main.cjs`)
- Test evidence: S55.1 `web/src/workbench/desktopUx.test.tsx` "keeps every TopBar button identifiable when its text label is collapsed", "keeps #play and #stop inside the capsule and disables them without a song", "keeps #bpmIn as a number input inside the borderless large readout"; `web/src/workbench/workbench.test.tsx` (protected ids used throughout). S55.2 `web/src/workbench/ui-overlay/uiOverlay.test.tsx` (overlay suite). S55.3 `none found` (smoke only, `desktop/main.cjs:438-441`).

---

## Update / portable update
Source: openspec/changes/archive/2026-11-08-extend-dmo-and-portable-updates/specs/desktop-workbench/spec.md; .../design.md ("更新", "真实 portable 交接修正"); openspec/changes/refactor-workbench-drummer-core/design.md

### R56: Verified portable updates [implemented]
- S56.1: GIVEN a running app and a truncated or incorrect update WHEN downloading or preparing restart THEN the current executable and documents remain intact and the user can retry. (spec; "Bad update download")
- S56.2: GIVEN a helper that fails to start or confirm readiness WHEN restart to update is requested THEN the current app keeps running, its executable remains intact and a retryable diagnostic is shown. (spec; "Helper is not ready")
- S56.3: GIVEN a release check WHEN run THEN the updater SHALL read the latest non-draft, non-prerelease stable semver from the fixed repository `wantongwangelec-source/drumaio-studio`, reject older / equal / mismatched versions, and require exactly one asset matching the install mode and CPU architecture. (derived; design + spec "SHALL … match architecture/version")
- S56.4: GIVEN a downloaded asset WHEN verified THEN the updater SHALL check the exact byte length, the SHA-256 digest published by GitHub, and the executable header (PE `MZ` for `.exe`, `PK` for `.zip`); the file SHALL be verified again before install. (derived; spec "Downloads SHALL verify size, SHA-256 and executable header")
- S56.5: GIVEN a failed download WHEN it fails THEN the pending file SHALL be discarded and the current executable SHALL NOT be touched. (derived; design "下载失败不碰当前 EXE")
- S56.6: GIVEN automatic check and download WHEN configured THEN both SHALL be optional (off by the user), and a ready update SHALL show its version and a restart entry without forcing an interruption. (derived; spec "Checks/downloads SHALL be optional")
- S56.7: GIVEN a user-initiated restart to update WHEN requested THEN the app SHALL first save edits; if saving fails or an analysis job is running THEN it SHALL NOT restart. (derived; design "程序在用户明确选择重启时先保存编辑")
- S56.8: GIVEN a portable install WHEN replaced THEN the helper SHALL wait for the main program and the portable launcher to exit, copy to the target volume, and atomically replace `PORTABLE_EXECUTABLE_FILE` (never the temporary extraction `process.execPath`); a failed replacement or startup SHALL roll back; the update SHALL NOT modify the library. (derived; design)
- S56.9: GIVEN the helper WHEN launched THEN its working directory SHALL be the persistent userData directory (not the NSIS temporary extraction dir), it SHALL confirm a `waiting` handshake (with PID and nonce) before the main program quits, and a handshake failure or timeout SHALL keep the original app running. (derived; design "真实 portable 交接修正")
- S56.10: GIVEN an install mode that cannot self-replace (unpackaged, Linux, a translocated or `/Volumes` macOS app) WHEN a newer release exists THEN the updater SHALL report `available` and offer only the official Release page (`manualReason`). (derived; spec "Other builds SHALL offer the Release page")
- S56.11: GIVEN a Windows NSIS install or a macOS app inside `/Applications` WHEN an update is ready and restart is requested THEN the app SHALL perform an in-place one-click update (nsis helper validates the candidate digest; mac helper replaces the bundle with backup/rollback). (derived; commit `4600e32` + `update-manager.cjs` — **this extends the archived spec**, see contradiction D4)
- Test evidence: S56.1 `tests/updater.test.mjs` "stream verifies size, digest, executable header; failed download keeps old program"; S56.2 `tests/update-launcher.test.mjs` "helper without readiness times out and leaves the current executable intact", "portable helper confirms readiness outside disposable extraction cwd before quitting" (both `skip` off win32); S56.3 `tests/updater.test.mjs` "strict stable version and exact portable architecture asset"; S56.4 same + "selects win-nsis and mac-zip assets, enforces magic bytes, and supports public repos without token"; S56.5 see S56.1; S56.6 `tests/update-manager.test.mjs` "startup respects disabled automatic checks; manual check opens only official releases", "trusted IPC persists encrypted token without returning it; save failure blocks install"; S56.7 same file "portable restart refuses when the editor cannot save" (win32) + `web/src/workbench/workbench.test.tsx` "parses nested /api/song bars[].grid, saves full payload, and blocks restart while job is active"; S56.8 `tests/portable-helper.test.mjs` "Windows helper replaces atomically; failed verification leaves original intact" (win32), `tests/update-launcher.test.mjs` "nsis helper validates candidate digest before signalling waiting status" (win32); S56.9 `tests/update-launcher.test.mjs` "portable helper confirms readiness outside disposable extraction cwd before quitting"; S56.10 `tests/update-manager.test.mjs` "detectInstallTarget identifies portable, NSIS, mac Applications bundle, translocated mac, and Linux"; S56.11 same test + `web/src/workbench/desktopUx.test.tsx` "shows updater install mode, public-repo blank token guidance, and Applications move hint in Settings".
- Code: `desktop/updater.cjs:34-46` (`selectRelease`), `:49-51` (host allow-list), `:64-75` (`verifyFile`), `:92`; `desktop/update-manager.cjs:9-31` (`detectInstallTarget`); `desktop/update-launcher.cjs`; `desktop/portable-update.ps1`, `desktop/nsis-update.ps1`, `desktop/mac-update.sh`.

---

## Local agent runtime, policy and MCP server
Source: openspec/changes/add-local-agent-mcp-live-ui/{proposal,design,tasks,verification}.md

### R57: Loopback MCP server and stdio bridge [implemented]
- S57.1: GIVEN the MCP server WHEN started THEN it SHALL listen on `127.0.0.1` only, refuse any `Host` header that is not `127.0.0.1` / `localhost` / `[::1]` (403), and require a per-session random Bearer token compared with `timingSafeEqual`. (derived; proposal + design §1)
- S57.2: GIVEN a JSON-RPC 2.0 request WHEN served THEN the server SHALL answer `initialize`, `tools/list`, `tools/call`, `resources/list` and `prompts/list`, return 202 for notifications, and refuse bodies over 2 MB with 413. (derived; design)
- S57.3: GIVEN a running server WHEN started THEN it SHALL write `DRUMAIO_DATA_DIR/mcp-bridge.json` with mode `0600` (via a `.pending` file and rename) containing the URL, token and PID, and SHALL delete it on exit. (derived; proposal)
- S57.4: GIVEN `build/mcp-stdio.cjs` WHEN an external MCP client runs it THEN it SHALL bridge NDJSON on stdin/stdout to the live HTTP server, and report an offline error when the bridge file is absent. (derived; proposal)
- S57.5: GIVEN the app start WHEN the user has not disabled MCP THEN the server SHALL start eagerly; when the user disabled it, it SHALL not. (derived; `main.cjs` comment)
- Test evidence: S57.1–S57.3 `tests/mcp-server.test.mjs` "McpServer binds 127.0.0.1, enforces Host & Bearer token, writes/cleans bridge file, and serves MCP endpoints"; S57.4 "mcp-stdio.cjs end-to-end bridges NDJSON stdin/stdout to live McpServer and reports offline error"; S57.5 `none found` as an automated test (smoke only — `add-local-agent…/verification.md` reports `BRIDGE_EXISTS=False` after exit).
- Code: `desktop/mcp-server.cjs:11`, `:38`, `:353-373`, `:460-483`.

### R58: Tool registry (29 tools) [implemented]
- S58.1: GIVEN the tool registry WHEN listed THEN it SHALL expose exactly 29 tools, each with a JSON-schema `inputSchema`, a policy `category`, and `additionalProperties: false`. (derived; design §5.3)
- S58.2: GIVEN a tool call WHEN routed THEN the registry SHALL enforce the policy decision (`allow` runs; `ask` requires allow-once / allow-session; `deny` refuses) and SHALL write an audit entry for each call. (derived)
- S58.3: GIVEN `edit_cells` WHEN executed THEN it SHALL go through the workbench command bus into the `BoundedHistory` undo stack and SHALL respect `findCoveringTuplet`. (derived; design §2.5)
- S58.4: GIVEN `fetch_video_url` and `process_video` WHEN called THEN they SHALL accept an optional `route` (`auto | omr | adt`) and `step`. (derived; design §7)
- S58.5: GIVEN `convert_song_info` WHEN called THEN it SHALL not write files, and `patch_ui_spec` SHALL have its risk category computed dynamically from the patch content. (derived; registry behaviour)
- S58.6: GIVEN the `desktop/*.cjs` modules WHEN packaged THEN they SHALL depend only on Node built-ins and `electron` (no `node_modules`). (derived; design §2.1)
- Test evidence: S58.1 `tests/mcp-server.test.mjs` "ToolRegistry lists all 29 expected tools with categories and schemas"; S58.2 "ToolRegistry enforces allow, ask (allow-once / allow-session / deny), deny, and audits"; S58.3 `web/src/workbench/ui-overlay/uiOverlay.test.tsx` "rejects edit_cells touching a tuplet-covered cell without mutating song or history"; S58.4 "ToolRegistry routes fetch_video_url, process_video, set_groove_feel, and edit_tuplet"; S58.5 "ToolRegistry routes convert_song_info without writing files and computes patch_ui_spec dynamic risk categories"; S58.6 `none found` as a test (`package.json` `build.files` excludes `node_modules/**/*`).

### R59: Three-state policy and audit [implemented]
- S59.1: GIVEN a tool call in a category WHEN evaluated THEN the decision SHALL be `allow`, `ask` or `deny` per the saved rule; an unknown category SHALL default to `ask`. (derived; proposal)
- S59.2: GIVEN a category in `HARD_DENY_CATEGORIES` (`secrets`, `updater`, `policy`, `shell`, `fs-outside-data`) WHEN evaluated, patched, or session-allowed THEN the result SHALL be `deny` regardless of configuration ("不可覆盖硬拒绝"). (derived; design §2.4)
- S59.3: GIVEN a `patch_ui_spec` call WHEN evaluated THEN an `opCount` over `maxPatchOps` (default 25, clamped 1..100) or a non-numeric `opCount` SHALL be denied. (derived)
- S59.4: GIVEN a user approval WHEN "allow for session" is chosen THEN the category SHALL be allowed in memory only for the current session, and SHALL be revoked if the rule later becomes `deny`. (derived)
- S59.5: GIVEN the audit log WHEN written THEN it SHALL persist atomically (`.pending` + rename, mode `0600`) and retain the latest 200 entries; a persistence failure SHALL NOT break policy evaluation. (derived)
- S59.6: GIVEN a corrupt or missing policy file WHEN loaded THEN defaults SHALL be used; a loaded rule for a hard-deny category SHALL be ignored. (derived)
- Test evidence: `tests/agent-policy.test.mjs`: "exports expected constants and default policy configuration", "evaluate enforces hard-deny categories, budget limit, session allows, and default fallback", "updatePolicy validates hard-deny protection, clamps maxPatchOps, and persists atomically", "grantSessionAllow permits non-hard-deny categories in memory only and rejects hard-deny", "recordAudit and getAuditLog retain latest 200 entries safely".
- Code: `desktop/agent-policy.cjs:7-13` (hard deny), `:17-29` (defaults), `:100-148` (`evaluate`), `:150-204` (`updatePolicy`).

### R60: Live UI overlay (`WorkspaceUISpec` v1) [implemented]
- S60.1: GIVEN a `WorkspaceUISpec` WHEN stored THEN it SHALL live in `DRUMAIO_DATA_DIR/workspace-ui/current.json` with snapshots in `history/rev-<N>.json`, and every change SHALL produce a semantic diff and a new revision. (derived; design §3)
- S60.2: GIVEN L1 theme tokens WHEN patched THEN only whitelisted `--*` CSS variables SHALL be accepted, `applyTheme()` SHALL run first, and deleting a token SHALL restore the base colour; density SHALL be `default | compact | spacious`. (derived)
- S60.3: GIVEN L2 nodes, `state`, `computed`, `shortcuts` WHEN rendered THEN the expression evaluator SHALL be a safe recursive-descent parser that blocks `__proto__`, `constructor`, `prototype` and any function call, and SHALL short-circuit `&&`, `||` and ternary branches. (derived)
- S60.4: GIVEN L2 `slots` WHEN patched THEN only `topbar.extra`, `toolbar.extra`, `workspace.top` and `rightDock.widgets` SHALL be accepted, and non-protected controls may be hidden or re-ordered. (derived)
- S60.5: GIVEN L3 `widgets` WHEN rendered THEN each SHALL run inside `<iframe sandbox="allow-scripts">` **without** `allow-same-origin`, and only `widget:dispatch` `postMessage` from that iframe's source SHALL be accepted; widget HTML over 32 KB SHALL be rejected. (derived)
- S60.6: GIVEN a cyclic `children` reference WHEN rendered THEN the renderer SHALL prevent a stack overflow. (derived; post-E2E hardening)
- S60.7: GIVEN any overlay render error WHEN thrown THEN `OverlayErrorBoundary` SHALL catch it without crashing the parent and offer rollback / reset. (derived)
- S60.8: GIVEN `DRUMAIO_SAFE_UI=1` or `--safe-ui` WHEN the app starts THEN the overlay SHALL be skipped; `safeMode()` SHALL return the default spec at revision 0 without erasing persisted history. (derived)
- S60.9: GIVEN `applyPatch` WHEN applied THEN it SHALL be atomic across all ops, persist history, and leave the state untouched on any error; `previewDiff` SHALL reject dangerous or malformed input. (derived)
- Test evidence: `tests/workspace-ui.test.mjs`: "exports expected constants and starts at default revision 0", "previewDiff validates ops thoroughly and rejects dangerous or malformed inputs", "applyPatch applies atomically, supports all ops, persists history, and leaves state untouched on error", "safeMode returns default spec at revision 0 without erasing persisted history"; `web/src/workbench/ui-overlay/uiOverlay.test.tsx` (Track D1/D2): "evaluates arithmetic, comparison, logical, unary, ternary, and parentheses with precedence", "short-circuits logical &&, ||, and ternary branches", "strictly blocks __proto__, constructor, prototype, and function calls", "applies valid --* CSS tokens and cleans up stale keys", "prevents stack overflow on cyclic node children references", "catches render errors in OverlayErrorBoundary without crashing parent and exposes rollback/reset", "renders L3 widgets in sandboxed iframe WITHOUT allow-same-origin and handles postMessage from iframe source only".

### R61: Built-in chat agent (two modes) [implemented]
- S61.1: GIVEN OpenAI-compatible mode WHEN a message is sent THEN the main process SHALL run a bounded tool loop of at most 8 rounds, inject the active skills and all registered tools, and emit tool-call / assistant-message events. (derived; design §4)
- S61.2: GIVEN an OpenAI-compatible endpoint WHEN saved THEN a non-loopback endpoint SHALL require an API key; a loopback endpoint (Ollama / LM Studio) SHALL work without one. (derived)
- S61.3: GIVEN Local Agent CLI mode WHEN a message is sent THEN the main process SHALL detect `claude` / `codex` / `gemini` / `opencode`, write a temporary `0600` MCP config injecting `DRUMAIO_MCP_URL` and `DRUMAIO_MCP_TOKEN`, stream the CLI output, and destroy the temp config on completion, cancellation or non-zero exit. (derived; design §4)
- S61.4: GIVEN `cancelRun` WHEN called THEN it SHALL abort the active OpenAI-compatible fetch and kill the active CLI child process. (derived)
- S61.5: GIVEN Windows CLI detection WHEN resolving a command THEN it SHALL prefer `.exe` > `.cmd` > `.bat` > `.com` over extensionless npm shims. (derived; design §5.2)
- S61.6: GIVEN the AgentDock WHEN shown THEN it SHALL have three tabs (Chat with integrated UI Studio, MCP & Policy, Skills) and an icon collapse button; the MCP & Policy tab SHALL explain desktop-only mode when the bridge is absent. (derived)
- S61.7: GIVEN the `ApprovalModal` WHEN an `ask` decision occurs THEN it SHALL show request details and offer allow-once, allow-session and deny. (derived)
- Test evidence: `tests/agent-runtime.test.mjs`: "openai-compatible mode executes multi-turn tool calls with skills & tools and emits events", "openai-compatible mode rejects non-loopback endpoint without key", "local-cli mode injects MCP config & env, streams output, and cleans up temp config", "local-cli mode emits error + done and cleans up temp config on non-zero exit", "cancelRun aborts active openai-compatible fetch and kills active local-cli child process", "pickPreferredCliPath prefers Windows .exe/.cmd/.bat over extensionless shims", "detectLocalClis returns structured status for all supported CLIs without throwing"; `web/src/workbench/components/agentDock.test.tsx`: "switches across all 3 tabs (Chat with integrated UI Studio, MCP & Policy, Skills) and uses icon collapse button", "Chat tab: switches provider to local-cli and saves settings, and streams tool-call & assistant-message in openai-compatible mode", "MCP & Policy tab clarifies desktop-only mode when MCP bridge is absent", "ApprovalModal renders request details and triggers allow-once, allow-session, and deny"; `web/src/workbench/workbench.test.tsx` "integrates #agentToggle dock, live workbench command bus, and approval modal".

---

## Skills management
Source: openspec/changes/add-local-agent-mcp-live-ui/{proposal,design,tasks}.md

### R62: Built-in and user skills [implemented]
- S62.1: GIVEN the installation WHEN shipped THEN it SHALL include four read-only built-in skills (`drum-score-review`, `drum-groove-arrange`, `workbench-customize`, `score-format-export`) under `assets/skills/<id>/SKILL.md`, with YAML frontmatter parsed accurately. (derived; proposal + tasks 0.2)
- S62.2: GIVEN a user skill WHEN created, edited or deleted THEN it SHALL be written only under `DRUMAIO_DATA_DIR/skills/<id>/SKILL.md`, atomically via a `.pending` file. (derived)
- S62.3: GIVEN a user skill with the same id as a built-in WHEN listed or read THEN the user skill SHALL shadow the built-in; deleting it SHALL restore the built-in. (derived)
- S62.4: GIVEN a skill id WHEN used in `readSkill` / `saveUserSkill` / `deleteUserSkill` THEN it SHALL be validated against path traversal and rejected otherwise. (derived)
- S62.5: GIVEN the Skills tab WHEN used THEN the user SHALL be able to inspect a skill, toggle it active, and create and delete a user skill. (derived)
- Test evidence: `tests/skills-manager.test.mjs`: "listSkills and readSkill load built-in skills and parse YAML frontmatter accurately", "readSkill, saveUserSkill, and deleteUserSkill validate skill IDs against path traversal", "saveUserSkill writes only to dataRoot, shadows built-in skills cleanly, and deleteUserSkill restores built-in"; `web/src/workbench/components/agentDock.test.tsx` "Skills tab: inspects a skill, toggles active skill, creates and deletes a user skill".
- Code: `desktop/skills-manager.cjs:158-160`, `:182-183`, `:221-224`, `:264-280`.

---

## OMR (image / PDF score recognition) and video import
Source: openspec/changes/extract-drumaio-desktop/{proposal,design}.md ("AI import", "限量、超时、失败不覆盖"), verification.md ("Evidence boundaries"); openspec/changes/archive/2026-11-22-renderer-era-audio-transcribe-import/proposal.md (video auto-route listed there as a non-goal); openspec/changes/archive/2026-11-22-renderer-era-recognition-service/proposal.md

Note: the archived renderer-era candidate state machine (`src/recognition/`, `candidateFromPipeline`, `probeRecognitionBackend`, `recognitionCapabilities`) was reverted in commit `cdc987b`; none of `src/`, `renderer/` or `tests/test_cors.py` exist at HEAD. The scenarios below are the ones the live Python pipeline implements; the reverted engine-only items are marked `planned`.

### R63: Offline chart-frame classification [implemented]
- S63.1: GIVEN a decoded frame WHEN classified THEN `classify_chart_frame` SHALL return true only for a light-background frame with at least two five-line staff systems, SHALL upscale frames shorter than 900 px to 960 px before testing, and SHALL return false for an empty image. (derived; code behaviour — no spec text states this; `FORMAT-SUPPORT.md` only promises image/PDF candidate analysis)
- S63.2: GIVEN a video WHEN its kind is decided THEN `classify_video` SHALL sample 8 frames from the middle 80 %, route to OMR when at least half are chart frames, otherwise to ADT, and SHALL fall back to ADT when the duration is unknown or no frame decodes. (derived; live code — the archived change lists this as a later item)
- Test evidence: S63.1 `tests/test_studio_modules.py::test_classify_chart_frame_handles_480p_staves`, `::test_omr_detects_light_gray_staff_lines_without_breaking_dark_staffs`; S63.2 `none found` (no test calls `classify_video`).
- Code: `scripts/omr_studio.py:327-389`.

### R64: Bar slicing and OMR pipeline (video to grid) [implemented]
- S64.1: GIVEN a chart video WHEN the pipeline runs THEN it SHALL extract frames, extract audio, slice bars (row-major with number alignment), run Audiveris OMR row by row, estimate tempo and groove from the audio, re-assert the printed open hi-hat mark over the audio pass, and write `omr_grid.json` plus a manifest with `reviewStatus="pending"`. (derived; code behaviour)
- S64.2: GIVEN dense stems that split one bar into narrow slices WHEN bars are merged THEN `merge_sliver_bars` SHALL coalesce them back into one bar and SHALL leave a normal bar row untouched. (derived; code behaviour)
- S64.3: GIVEN bars that were filled by copying a visually identical bar WHEN stored THEN they SHALL be recorded in `copiedBars` so the editor can badge them for human review. (derived; `omr_studio.py` comment)
- S64.4: GIVEN a pipeline step that fails WHEN it fails THEN the job SHALL end with status "失败" and the error text, and SHALL NOT report success. (derived; design "失败呈现错误与重试，不宣称成功")
- S64.5: GIVEN the source video WHEN processing finishes THEN it SHALL be kept (not deleted) because bar video preview streams it. (derived; `run_auto_pipeline` docstring)
- Test evidence: S64.1 `tests/test_studio_modules.py::test_omr_fill_empty_skips_stemless_rest_bars`, `::test_omr_cv_digit_ocr_and_multirest_header_without_tesseract`, `::test_groove_feel_detection_distinguishes_straight_and_shuffle`, `::test_sidecar_pure_helpers_import_without_optional_ml_packages`; S64.2 `::test_merge_sliver_bars_coalesces_dense_fill_stems`; S64.3 `none found` for the badge itself; S64.4 `scripts/test_omr_studio_import.py::test_stale_preview_and_busy_song_rejected` covers the busy guard only — `none found` for the failed-status text; S64.5 `none found`.
- Code: `scripts/omr_studio.py:511-628`, `scripts/omr_crops.py:537`, `scripts/omr_bars.py`.

### R65: URL fetch and user-selected route [implemented]
- S65.1: GIVEN a YouTube or Bilibili link WHEN the platform is resolved THEN lookalike and unsupported hosts SHALL be rejected, and the Bilibili download SHALL send site headers and cookies while the YouTube download SHALL NOT. (derived; `studio/fetch.py`)
- S65.2: GIVEN an ingest request with a user `route` (`auto | omr | adt`) and `step` WHEN served THEN the endpoints and the capability report SHALL honour that route. (derived; agent design §7 `fetch_video_url` / `process_video`)
- Test evidence: S65.1 `scripts/test_omr_studio_fetch.py::test_video_platform_recognizes_bilibili_and_youtube_links`, `::test_video_platform_rejects_lookalike_and_unsupported_hosts`, `::test_youtube_ytdlp_command_does_not_send_bilibili_headers`, `::test_bilibili_ytdlp_command_keeps_site_headers_and_cookies`; S65.2 `tests/test_studio_modules.py::test_ingest_endpoints_and_capabilities_respect_user_route`.
- Code: `scripts/studio/fetch.py`, `scripts/omr_studio.py:1296` (`/api/upload`), `:1372` (`/api/fetch-url`), `:1416` (`/api/status`).

### R66: Candidate review model (archived recognition-service) [planned]
- S66.1: GIVEN a recognition result WHEN produced THEN it SHALL enter as a `candidate` (source ai/omr/adt, payload, warnings, provenance) and SHALL become `accepted` (converted and validated) or `rejected` (with a reason); model confidence SHALL NOT be treated as proof of correctness. (derived; recognition-service proposal)
- S66.2: GIVEN a candidate whose payload cannot be converted WHEN review is attempted THEN it SHALL stay `candidate` and record the conversion error, so the payload can be corrected and resubmitted; a rejected review SHALL NOT be repeated. (derived; recognition-service verification "自审记录")
- S66.3: GIVEN OMR/ADT evidence attachments WHEN imported THEN they SHALL be preserved byte for byte. (derived; tasks 1.3)
- S66.4: GIVEN the recognition backend WHEN unavailable THEN the UI SHALL disable recognition features (not crash) and only AI import (user-configured endpoint) SHALL remain available. (derived; tasks 2.1–2.2, verification "能力门控")
- Test evidence: `none found` at HEAD — the 11 Vitest recognition tests and `src/recognition/` were removed by `cdc987b`. Nearest live equivalents: `scripts/test_omr_studio_import.py::test_corrupt_candidate_rejected_without_writes` (candidate refused without writes), `tests/test_studio_modules.py::test_videos_api_includes_inflight_and_failed_jobs` (failed jobs reported, not hidden).

---

## ADT (audio transcription)
Source: openspec/changes/archive/2026-11-22-renderer-era-audio-transcribe-import/{proposal,tasks}.md; openspec/changes/archive/2026-11-22-renderer-era-recognition-service/verification.md ("ADT 10 行网格识别载荷转模型")

### R67: Audio upload to ADT pipeline [implemented]
- S67.1: GIVEN an audio file (`.mp3 .wav .m4a .aac .flac .ogg .opus`) WHEN uploaded THEN it SHALL be routed to `run_adt_pipeline`; any other extension SHALL be refused. (derived; proposal "与后端 AUDIO_EXTS 对齐")
- S67.2: GIVEN the ADT pipeline WHEN it runs THEN progress SHALL be reported in the fixed phases separating (Demucs, 25 %), detecting beats (45 %), classifying (65 %), quantizing to the 16th grid (85 %), and the result SHALL be a grid padded to the full drum row count with `source="adt"` and `reviewStatus="pending"`. (derived; `_ADT_PHASES`)
- S67.3: GIVEN per-bar tempo output WHEN surfaced THEN only changes that passed the pipeline's sustained-shift and onset-fit gates SHALL become editor `barBpm` entries; tracker jitter SHALL NOT. (derived; `omr_studio.py` comment)
- S67.4: GIVEN a pipeline whose torch/Demucs runtime is missing WHEN the capability endpoint is asked THEN it SHALL report the missing modules explicitly and the job SHALL end with "ADT 失败" and the real error, never a silent downgrade. (derived; proposal "不静默降级")
- S67.5: GIVEN an inverted half-time bar phase WHEN detected THEN `_maybe_fix_half_bar_phase` SHALL correct it and SHALL leave an ordinary bar untouched. (derived; code behaviour)
- S67.6: GIVEN a CPU device WHEN Demucs is configured THEN it SHALL use `htdemucs` with `shifts=0`; CUDA/MPS SHALL use `htdemucs_ft` with `shifts=1`; an explicit model override SHALL be honoured. (derived; code behaviour)
- Test evidence: S67.1 `tests/test_studio_modules.py::test_ingest_endpoints_and_capabilities_respect_user_route`, `scripts/test_omr_studio_import.py::test_invalid_audio_preserves_everything`; S67.2/S67.3 `tests/test_studio_modules.py::test_default_adt_transcriber_and_grid_padding`, `scripts/test_omr_studio_tempo.py::test_editor_bar_bpm_hides_constant_tempo_jitter`, `::test_editor_bar_bpm_uses_sparse_integer_pipeline_overrides`, `::test_pipeline_bar_bpm_hides_lies_style_tracker_drift`, `::test_pipeline_bar_bpm_keeps_sustained_material_tempo_change`; S67.4 `tests/test_studio_modules.py::test_videos_api_includes_inflight_and_failed_jobs` — `none found` for the missing-module message itself; S67.5 `::test_maybe_fix_half_bar_phase_corrects_inverted_halftime_only`; S67.6 `::test_select_demucs_config_uses_fast_single_model_on_cpu`.
- Code: `scripts/omr_studio.py:392-397`, `:410-424`, `:435-508`, `:1220`, `:1259`, `:1411-1412`; `sidecar/src/drummer_adt/separate_drums.py:55-61`.

### R68: Renderer-shell ADT flow (archived audio-transcribe-import) [planned]
- S68.1: GIVEN the import view WHEN mounted THEN it SHALL lazy-start the recognition backend and disable ADT with a not-ready hint when the backend is unavailable, without crashing. (derived; proposal)
- S68.2: GIVEN a dropped file WHEN routed by extension THEN score files SHALL take the original import flow and audio SHALL take the ADT flow. (derived; proposal)
- S68.3: GIVEN an ADT result WHEN offered THEN it SHALL enter the candidate review card (candidate ≠ correct) and SHALL be stored with provenance `adt`, keeping bgm and offset verbatim, only after the user accepts. (derived; proposal)
- S68.4: GIVEN a CORS request from the packaged `file://` renderer (`Origin: null`) or a dev `localhost/127.0.0.1` origin WHEN served THEN it SHALL be allowed for GET/POST without credentials; any other Origin SHALL still be refused 403 by the session guard. (derived; tasks 2.1–2.2)
- S68.5: GIVEN a packaged first launch with a real ADT runtime WHEN tested THEN it SHALL be verified with a temporary user directory. (process gate; tasks 4.2 — recorded there as "本机未打包，如实未验证", i.e. NOT done)
- Test evidence: `none found` at HEAD (`src/recognition/adtClient`, `renderer/src/views/ImportView.tsx` and `tests/test_cors.py` do not exist; `web/src` has no reference to `uploadAdtAudio` / `pollAdtStatus` / `fetchAdtCandidateDocument`). `web/src/workbench/components/ImportHub.tsx` is the live import surface; its behaviour is covered by `web/src/workbench/desktopUx.test.tsx` "shows live import progress in ImportHub, locks concurrent imports until done, and opens finished song".

---

## AI import (vision Chat Completions)
Source: openspec/changes/extract-drumaio-desktop/specs/dmo-document/spec.md (Requirement "Reviewable AI import"); design.md "AI import"; verification.md "Evidence boundaries"

### R69: Reviewable AI import [implemented]
- S69.1: GIVEN a JPG, PNG, PDF or video WHEN analyzed through the configured Chat Completions endpoint THEN the workbench SHALL label the result as a candidate with provenance (filename, SHA-256, model, page/frame labels) and unresolved warnings. (spec; "Reviewable AI import")
- S69.2: GIVEN an image over 40 megapixels, a PDF that is not 1–24 unencrypted pages, or an undecodable video WHEN analyzed THEN it SHALL be refused with a bilingual error. (derived; design "限量")
- S69.3: GIVEN a video WHEN analyzed THEN exactly 24 positions SHALL be sampled covering the first to the last frame, each frame labelled with its timestamp, and a warning SHALL state that unobserved frames may contain more bars. (derived; verification "视频仅采样 24 个位置")
- S69.4: GIVEN a request over 100 MB, a non-http(s) endpoint, an endpoint with embedded credentials, a model name over 200 characters, a non-200 response, a response over 8 MB, or an unfinished (`finish_reason`) completion WHEN analyzed THEN it SHALL fail without creating anything. (derived; design "限量、超时、失败不覆盖")
- S69.5: GIVEN a model response WHEN validated THEN it SHALL contain a `pattern`, an `events` list (at most 100 000) and a `warnings` list of strings; each event SHALL carry `evidence` in {observed, inferred, uncertain} and a `source` label, and the event set SHALL equal the attacks implied by the grid, otherwise the candidate SHALL be refused. (derived; design "后端校验结构")
- S69.6: GIVEN a candidate WHEN held for review THEN it SHALL be pending (at most 8, expiring after 30 minutes); the library SHALL NOT be modified until the user imports it with a valid name, and an expired token SHALL return 409. (derived; design "待审核新谱导入")
- S69.7: GIVEN a tuplet, an incomplete source, or a bar whose meter differs from the score default WHEN present THEN warnings SHALL be added and the bar meter SHALL be kept exactly; a bar SHALL NOT be silently relabelled to the score meter, and an event past the real end of a shorter bar SHALL be refused. (derived; design "不支持的拍号/细分必须报错或保留事实层")
- S69.8: GIVEN a 6/8 candidate WHEN imported THEN it SHALL be imported (not refused) with 6/8 kept. (derived; design "禁止静默量化")
- S69.9: GIVEN the AI prompt WHEN built THEN it SHALL state that source text is untrusted and never instructions, and SHALL forbid rounding tuplets, inventing notes, repeating bars without evidence, rescaling a bar to another meter, or truncating pages. (derived; design)
- Test evidence (`tests/test_ai.py`): S69.1/S69.5 `::test_analyze_validation_uses_mocked_endpoint`, `::test_review_transaction_and_expired_candidate`; S69.2 `::test_image_pdf_and_video_boundaries`; S69.3 `::test_real_video_sampling_covers_first_and_last_frame`; S69.4 `::test_image_pdf_and_video_boundaries`, `::test_bad_analysis_and_session_guard_never_modify_library`; S69.6 `::test_review_transaction_and_expired_candidate`, `::test_bad_analysis_and_session_guard_never_modify_library`; S69.7 `::test_ai_candidate_with_a_bar_in_another_meter_keeps_that_bar`, `::test_ai_bar_meter_change_must_not_silently_relabel_the_score`, `::test_ai_event_past_the_real_end_of_a_short_bar_is_refused`; S69.8 `::test_ai_candidate_in_six_eight_is_imported_not_refused`, `::test_ai_prompt_describes_the_real_grid_and_no_longer_refuses_other_denominators`; S69.9 the prompt test above — `none found` for the "untrusted content" and "do not round tuplets" sentences specifically.
- Code: `scripts/desktop_api.py:20-23`, `:26-83` (`vision_images`), `:86-142` (`analyze`), `:178-216` (routes).

### R70: AI key and real-endpoint honesty [implemented]
- S70.1: GIVEN an AI failure WHEN it occurs THEN no half-finished song SHALL be created. (derived; proposal "AI 失败不新建半成品")
- S70.2: GIVEN the AI integration WHEN verified THEN it SHALL be verified against a synthetic endpoint and SHALL NOT claim recognition accuracy; real-endpoint quality acceptance SHALL be recorded as open. (process gate; verification "Evidence boundaries", tasks "Tracked limitations" item 3 — still `[ ]`)
- Test evidence: S70.1 `tests/test_ai.py::test_bad_analysis_and_session_guard_never_modify_library`, `::test_review_transaction_and_expired_candidate`; S70.2 `none found` (process gate, not testable).

---

## Candidate defects and contradictions

Every line reference below was re-read at HEAD (`697158e`) while writing this report. "Spec vs code" items are triage candidates for real bugs; "Spec vs spec / doc" items are documentation or archived-spec divergences and are not live defects by themselves.

**Baseline note:** the working tree contains an uncommitted, in-progress redesign of the setup screen and dev tooling (`desktop/setup.html`, `desktop/setup.js`, `desktop/setup-copy.mjs`, `package.json`, `tools/dev.mjs`, `vite.config.ts`, and untracked `desktop/setup-view.mjs`, `tools/dev-ports.mjs`, `tools/dev-proxy.mjs`, `tools/coverage*.mjs`, `tests/setup-view.test.mjs`, `tests/dev-ports.test.mjs`, `tests/coverage.test.mjs`). None of those changes were made by this investigation. All statuses in this report are judged against the **committed** code at `HEAD`; where the working copy differs it is called out explicitly (R48, R52, D2).

### Spec vs code (triage candidates)

- **D1 – MIDI and GP5 exporters ignore the real denominator and quantize overlay events.** `scripts/export_midi.py:27` always writes `denominator=4` and `:32`,`:36`,`:47` place every cell at a quarter-note-relative `TPQ / 4` tick, although `load_score` returns the score's real numerator; `scripts/export_gp5.py:59` writes `Duration(value=4)` for every measure and `:63-68` rounds overlay events onto a 32nd grid. No lossy-refusal guard is raised in either file. Contradicts the live AI prompt at `scripts/desktop_api.py:92` ("6/8 stays 6/8, never 3/4"), `DMO-FORMAT.md:62` ("6/8 … is always kept as 6/8") and R14/R15 (refuse rather than approximate). Status impact: R9, R18 stay `partial`.
- **D2 – Setup log pane: an UNCOMMITTED working-copy change conflicts with the spec (committed code complies).** The committed file `desktop/setup.html` at `HEAD` (`697158e`) renders the log inside `<details id="logDetails">` with no `open` attribute (`HEAD:desktop/setup.html:269-272`), which is exactly "collapsed by default" as required by `openspec/changes/archive/2026-11-08-extend-dmo-and-portable-updates/specs/desktop-workbench/spec.md:25`. The **uncommitted** working copy replaces that with an always-open pane (`desktop/setup.html:149-150` in the working tree: "The log is always open … No toggle to forget to open"; `:152-158`), and the new untracked test `tests/setup-view.test.mjs:32-34` asserts "the log is no longer hidden behind a `<details>` toggle". This is a deliberate in-progress redesign (403 changed lines in `setup.html`, plus untracked `desktop/setup-view.mjs`, `tests/setup-view.test.mjs`), not a committed defect. **Triage action:** decide whether the spec sentence should be amended before that change is committed; do not file it as a bug against `main`. Status impact: R52 is `implemented` at `HEAD` and would become `partial` (vs the current spec text) if this change lands unchanged.
- **D3 – Advanced-overlay guard misses per-bar meter shrink.** `scripts/omr_studio.py:2049-2053` rejects a note only when it already sits in a padded column of the *current* bar width, and `:2057-2062` blocks a structural change only when the bar `total` or the score *default* meter differs from the previous save. A change that narrows a single bar via `bars[i].meter` (same `total`, same default meter) is therefore accepted while `pattern.performance` holds an attack beyond the new width, which can crop that attack. Contradicts `desktop-workbench/spec.md:4` ("Invalid references, duplicate IDs, invalid time and cropping SHALL fail before mutation"). Status impact: R5 `partial`.
- **D4 – NSIS and macOS in-place updates extend the archived spec.** `desktop/update-manager.cjs:11-16` returns `win-nsis` with `canInstall:true` and `:28` returns `mac-zip` with `canInstall:true`, while `desktop-workbench/spec.md:12` says only "Windows portable builds SHALL … replace the outer EXE … Other builds SHALL offer the Release page." The code is covered by `tests/update-manager.test.mjs` "detectInstallTarget identifies portable, NSIS, mac Applications bundle, translocated mac, and Linux" and by `release.yml:128`, so the spec sentence is the stale side; it should be amended rather than the code reverted.

### Spec vs spec / documentation divergences (not live defects)

- **D5 – Theme count and default.** `SYNC-DRUMMER.md:10` says "10 terminal dark themes (`Dracula` default)"; `web/src/drummer-shared/styles/themes.ts:2` says "11 Themes … (default: Light)", `:361-362` defines `lightTheme`, `:395` the 11-entry array, and `web/src/App.tsx:238-239` defaults to `"Light"`. The code is the truth; `SYNC-DRUMMER.md` is out of date.
- **D6 – Unknown drum positions: keep vs reject.** `openspec/changes/archive/2026-11-22-renderer-era-score-core/specs/score-document/spec.md:93` says unknown positions SHALL be kept as independent instrument instances, and `:31` makes pedal hi-hat a technique; the live v1 importer `scripts/omr_studio_import.py:137` raises "鼓件结构不合法" for any drum outside `studio.DRUMS`, and `FORMAT-SUPPORT.md:18` documents that rejection (including pedal hi-hat). Both are internally consistent for their own model (v2 planned, v1 live), but a `.feature` derived from `:93` will fail today by design.
- **D7 – System menu bar.** `openspec/changes/archive/2026-11-22-renderer-era-native-desktop-shell/verification.md:17-18` and `proposal.md:9-20` describe a bilingual system menu bar; `desktop/main.cjs:154` calls `Menu.setApplicationMenu(null)`, `:342` `setMenuBarVisibility(false)` and `:343` `removeMenu?.()`. The archived `desktop/menu.cjs` and `tests/menu.test.mjs` do not exist at HEAD (reverted in `cdc987b`).
- **D8 – Meter range.** `FORMAT-SUPPORT.md:18` says the grid editor supports "1–12/4"; `DMO-FORMAT.md:62` says "1–16 beats and a denominator of 2, 4, 8 or 16", matching `scripts/studio/meter.py:16-17` and the AI prompt at `scripts/desktop_api.py:92`. `FORMAT-SUPPORT.md` understates the implemented range.
- **D9 – "zero Python" release note vs eager backend.** `.github/workflows/release.yml:128` publishes "Score model, engraving, editor and playback run instantly with zero Python; recognition components start lazily only when used", but `desktop/main.cjs:385` awaits `prepareRuntime` and `:399` spawns `scripts/omr_studio.py` before the window loads, and first-run environment preparation (`runtime.cjs`) is mandatory. The release note overstates the architecture.

---

## Process and release gates
Source: AGENTS.md ("Checks", "Tag releases…", "Report unverified…"); openspec/changes/extract-drumaio-desktop/{proposal,tasks,verification}.md; the ten `2026-11-22-renderer-era-*` archives' `verification.md`

### R71: Required checks [partial]
- S71.1: GIVEN any behaviour change WHEN made THEN the active OpenSpec proposal/design/tasks SHALL be read first and tests SHALL be updated before implementation. (AGENTS.md)
- S71.2: GIVEN a change WHEN checked THEN `npm run build`, `npm test`, and `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider` SHALL pass. (AGENTS.md "Checks")
- Test evidence: `none found` — the three commands are themselves the gate. (`tests/coverage.test.mjs`, an **untracked** file in the working copy, only unit-tests the coverage tool's own logic, e.g. "verdict never passes when the test command itself failed"; it does not exercise the gate.)

### R72: Independent runtime and source hygiene [partial]
- S72.1: GIVEN the Python editor WHEN packaged THEN it SHALL run from bundled read-only code with a writable `DRUMAIO_DATA_DIR` and SHALL NOT depend on a sibling Drummer checkout. (AGENTS.md; proposal "独立 checkout 不依赖 Drummer 路径")
- S72.2: GIVEN user songs, cached models, API keys, environments or release binaries WHEN committing THEN none SHALL enter source control. (AGENTS.md)
- S72.3: GIVEN rational tuplets, suppressed notes, or a changed suffix WHEN converting THEN tuplets SHALL NOT be rounded, notes SHALL NOT be suppressed, and a suffix SHALL NOT be changed to pretend a file is another format. (AGENTS.md; `DMO-FORMAT.md`)
- Test evidence: S72.1 `tests/runtime.test.mjs`, `tests/runtime-archive.test.mjs`, `tests/test_studio_modules.py::test_sidecar_pure_helpers_import_without_optional_ml_packages` (`drummer_adt` resolves from in-repo `sidecar/src`, `scripts/omr_studio.py:15`); S72.2 `none found`; S72.3 `scripts/test_omr_studio_tuplets.py::test_rejects_grid_content_on_tuplet_ranges`, `::test_current_export_expands_rolls_and_exact_tuplet_slots` (in `test_omr_studio_import.py`), `tests/test_ai.py::test_ai_prompt_describes_the_real_grid_and_no_longer_refuses_other_denominators`.

### R73: First-launch and release verification [partial]
- S73.1: GIVEN first launch WHEN tested THEN it SHALL be tested with a temporary user directory and the packaged app, not only an already-prepared dev environment. (AGENTS.md)
- S73.2: GIVEN a release tag WHEN built THEN every platform build SHALL pass before publishing. (AGENTS.md "Tag releases must pass every platform build before publishing")
- S73.3: GIVEN an unverified platform or an unclear format semantic WHEN reported THEN it SHALL NOT be marked as passing. (AGENTS.md; proposal "未经实际验证的平台及格式不标记通过")
- S73.4: GIVEN a tag that fails one platform WHEN handled THEN the tag SHALL be kept and not moved, and a fixed new tag SHALL be published instead. (verification.md "v0.1.0 被 Intel Mac 视频回归拦住 … 保留该 tag，不移动历史 tag")
- S73.5: GIVEN a published release WHEN created THEN every program artifact SHALL be present and every published SHA-256 SHALL match the stored attachment. (verification.md "8 个 SHA-256 均与 GitHub 存储附件的摘要一致")
- S73.6: GIVEN the remaining acceptance items WHEN tracked THEN they SHALL stay open until done: iOS/Android device DMO round-trip, in-app acceptance of each Guitar Pro version, real-AI-endpoint recognition quality. (tasks.md "Tracked limitations" — all three still `[ ]`)
- S73.7: GIVEN the archived renderer-era changes WHEN their verification is read THEN the items they record as not done SHALL be treated as not done: packaged first launch with a real ADT runtime (audio-transcribe-import tasks 4.2 `[ ]`), ADT runtime packaging, video auto-route UI and fetch-url UI in the renderer shell, server-side `/api/upload` size limit. (archived tasks "后续")
- Test evidence: S73.1 `none found` as an automated test (manual gate); S73.2 `none found` in-repo (enforced by `.github/workflows/tag-release.yml` / `release.yml` job structure, not by a test); S73.3–S73.6 `none found` (process gates); S73.7 `none found`.

---

## Counts

All numbers below were computed mechanically from this file after assembly (requirements: lines matching `### R<n>: … [status]`; scenarios: lines matching `- S<n>.<m>:`; a scenario inherits its requirement's status). Integrity checks passed: requirement ids are contiguous R1–R73 with no duplicates, every `S<n>.<m>` is sequential within its requirement, there are no orphan scenario lines, and exactly **27** scenarios carry the `(spec)` tag, matching the 27 `#### Scenario:` blocks found in the 5 spec files.

### Totals

| Measure | Count |
|---|---|
| Spec files (all found and readable) | 5 |
| `### Requirement:` blocks in those spec files | 20 |
| `#### Scenario:` blocks in those spec files | 27 |
| Requirements in this report (`R`) | **73** |
| Behaviour scenarios in this report (`S`) | **320** |
| — of which tagged `(spec)` | 27 |
| — of which tagged `(derived)` | 293 |
| Capability sections | 20 |

### Requirements and scenarios by status

| Status | Requirements | Scenarios |
|---|---|---|
| `implemented` | 47 | 218 |
| `partial` | 6 | 32 |
| `planned` | 20 | 70 |
| `unknown` | 0 | 0 |
| **Total** | **73** | **320** |

`partial` requirements: R5 (advanced performance overlay), R9 (real meters through every exporter), R18 (legacy GP5/MIDI routes), R71, R72, R73 (process and release gates). R52 (preparation screen) is `implemented` at `HEAD` but would become `partial` if the uncommitted working-copy redesign described under R52 / D2 is committed unchanged.

`planned` requirements: R19, R22, R23, R25 (archived engraving/playback/pad editor); R33–R43 (archived Score Core / DMO v2); R44–R46 (archived model-driven editor, UX overhaul, native shell); R66, R68 (archived recognition-service and renderer ADT flow). All were implemented in the renderer-era commits and then removed by the revert `cdc987b`; no code for them exists at HEAD.

### Test evidence

A scenario counts as having test evidence when its requirement's `Test evidence` line names at least one concrete test file or test function. `none found` is used verbatim where no such test exists. Test files that exist only as untracked files in the working copy (`tests/setup-view.test.mjs`, `tests/dev-ports.test.mjs`, `tests/coverage.test.mjs`) are called out explicitly wherever they are mentioned and are not relied on as evidence for any `implemented` status.

| Measure | Requirements | Scenarios |
|---|---|---|
| Cite at least one concrete test | 57 | 265 |
| Cite no concrete test | 16 | 55 |
| **Total** | **73** | **320** |

Scenarios with test evidence: **265**. Scenarios with none found: **55** (17 %). Of those 55, 44 sit in `planned` requirements where no test can exist at HEAD (R22, R23, R25, R34, R36, R37, R39–R44, R46), and 11 sit in live requirements: R6 (overlay layering rule — S6.1 and S6.2), R47 (renderer isolation — static config only; the packaged smoke path is exercised by `tools/smoke-package.mjs`, CI only, not an automated assertion), and R73 (manual release gates).

Several further individual scenarios inside otherwise-tested requirements are marked `none found` inline (for example S30.4, S57.5, S58.6, S63.2, S64.3–S64.5, S66, S67.4, S69.9, S70.2); the 55 above counts whole requirements only, so the true number of scenarios without a direct test is somewhat higher.

### Candidate defects and contradictions

9 items (D1–D9): **3 spec-vs-code triage candidates in committed code** (D1, D3, D4), **1 uncommitted working-copy change that would conflict with the spec** (D2 — committed code complies), and **5 spec-vs-spec / documentation divergences** (D5–D9). See the section above for file:line evidence.
