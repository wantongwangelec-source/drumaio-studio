@implemented
Feature: Recognition and media review

  @sdd:workbench-audio/R1.S1
  @test:tests/test_adt_pipeline.py::test_pipeline_keeps_intro_and_real_note_locations_for_each_transcriber
  Scenario: An audio take with no hi-hat still produces its kick and snare score
    Given the transcriber detects kick and snare with two seconds of opening silence and no hi-hat
    When the pipeline builds a candidate with the default trim behavior
    Then it completes the recognition stages and preserves the intro and note positions

  @sdd:R64.S64.1 @sdd:R64.S64.3 @sdd:R64.S64.5
  @test:tests/test_studio_media.py::test_omr_media_processing_keeps_review_provenance_and_uses_the_printed_tempo_hint
  Scenario: Chart recognition records candidate provenance and keeps the source video
    Given an OMR result with a printed tempo and a visually copied bar
    When the result is written to the library
    Then the workbench records the copied bar and warnings for review
    And the original video remains available to the player

  @sdd:R64.S64.1
  @test:tests/test_omr_recognition.py::test_crop_command_reconciles_repeated_frames_and_chooses_a_cursor_free_row
  Scenario: Chart frames yield numbered rows and cursor-free bar crops
    Given two sampled frames show the same score and one has a blue playback cursor
    When the crop command reconciles the frames
    Then it produces a single ordered set of bar crops and picks a cursor-free image

  @sdd:workbench-audio/R1.S2
  @test:tests/test_studio_media.py::test_drum_stem_jobs_separate_once_and_cover_failures_and_cache_reuse
  Scenario: The workbench streams a separated stem from a successful job
    Given a separated full drum track and a complete drum kit
    When the user selects the full drum track or an isolated instrument
    Then the audio endpoint streams the selected file
    And a request to separate the same song again reuses the complete result

  @sdd:workbench-audio/R1.S3
  @test:web/src/workbench/audio/engine.test.ts::starts backing audio with the chart offset and keeps it synchronized across a rate change
  Scenario: Backing audio stays anchored to the drum chart when playing faster
    Given a chart with an audio offset and an active backing track
    When the user increases the playback rate
    Then the audio rate and chart clock change together at the current playhead

  @sdd:workbench-audio/R2.S2
  @test:web/src/workbench/components/modals/WorkbenchModals.test.tsx::joins staves in one SVG and edits manual line breaks with Enter and Backspace
  Scenario: The performance score joins measures and supports manual line breaks
    Given a performance score with several measures
    When the user inserts or removes a line break from the selected measure
    Then neighboring measures share continuous staff lines and only the affected systems reflow
