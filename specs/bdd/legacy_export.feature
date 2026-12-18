@implemented @sdd:R9,R14,R15,R18
Feature: Standalone-page export keeps meters, tuplets and losslessness
  The standalone HTML editor is what the server serves at "/" when the built SPA is missing
  (scripts/studio/web_assets.py). Its export buttons call /api/export-midi and
  /api/export-gp5. Those two routes must obey exactly the rules the unified /api/convert
  route obeys: SDD R9 "real meters survive every exporter", R14 "exact-time conversion",
  R15 "lossy conversions are refused" and R18.

  Scenarios are linked to automated tests by the "@test:" tag, which names a pytest node id.

  Background:
    Given the standalone editor is served because no built SPA exists
    And a stored score with its meter, bars and grid on disk

  @sdd:R9.S9.6
  @test:scripts/test_legacy_export.py::test_mixed_meter_roll_stops_before_padding
  @test:web/src/workbench/audio/engine.test.ts::schedules only the two attacks inside a roll on the final cell of a narrow bar
  Scenario: Rolls stop at the actual end of a narrower bar
    Given a roll in the last cell of a 7/8 bar within a 16-cell grid stride
    When the score plays or exports to MIDI or GP5
    Then only the two attacks in the final cell are played or written

  @sdd:format-support/attack-time-conversion
  @test:scripts/test_legacy_export.py::test_gp5_restores_default_tempo_after_bar_override
  Scenario: A Guitar Pro tempo change ends when the override ends
    Given a three-bar score with a tempo override in the middle bar only
    When the score exports to GP5
    Then the final bar restores the default tempo

  # SDD R9 / R18.2 - the real note value is written

  @sdd:S9.6 @sdd:S18.2
  @test:scripts/test_legacy_export.py::test_midi_writes_the_stored_meter_not_a_quarter_denominator
  Scenario Outline: A compound meter keeps its note value in MIDI
    When the score is exported through /api/export-midi
    Then the MIDI time-signature meta event carries <beats>/<denominator>
    And each bar lasts <quarters> quarter notes

    Examples:
      | beats | denominator | quarters |
      | 6     | 8           | 3        |
      | 7     | 8           | 3.5      |
      | 3     | 4           | 3        |

  @sdd:S9.6 @sdd:S18.2
  @test:scripts/test_legacy_export.py::test_gp5_writes_the_stored_meter_not_a_quarter_denominator
  Scenario: A compound meter keeps its note value in GP5
    Given a 6/8 score
    When the score is exported through /api/export-gp5
    Then the measure's time signature carries 6 beats over an eighth note
    And the measure is exactly three quarter notes long

  # SDD R9 - every bar states its own meter

  @sdd:S9.4 @sdd:S18.2
  @test:scripts/test_legacy_export.py::test_midi_restates_the_signature_where_the_meter_changes
  Scenario: MIDI restates the signature wherever the meter changes
    Given a 4/4 score whose third bar is 7/8
    When the score is exported through /api/export-midi
    Then the time-signature meta events are 4/4 at bar 1 and 7/8 at bar 3
    And bar 3's downbeat lands 8 quarter notes in, never padded out to a 4/4 bar

  @sdd:S9.3 @sdd:S18.2
  @test:scripts/test_legacy_export.py::test_gp5_states_each_bars_own_meter
  Scenario: GP5 states each bar's own meter
    Given a score with a 4/4 bar, a 7/8 bar and a 4/4 bar
    When the score is exported through /api/export-gp5
    Then the measure headers read 4/4, 7/8, 4/4
    And each measure is as long as its own meter: 4, 3.5 and 4 quarter notes

  # SDD R14 / R18.3 - exact tuplet positions

  @sdd:S18.3
  @test:scripts/test_legacy_export.py::test_midi_keeps_a_tuplet_at_its_exact_tick
  Scenario: MIDI keeps a tuplet at its exact tick
    Given a bar with an eighth-note triplet whose third note falls on beat 3
    When the score is exported through /api/export-midi
    Then the tick division is chosen so the triplet lands on a whole tick
    And the hit is written exactly 5/3 quarter notes into the bar

  @sdd:S18.3
  @test:scripts/test_legacy_export.py::test_gp5_keeps_a_tuplet_at_its_exact_position_instead_of_rounding_it
  Scenario: GP5 keeps a tuplet at its exact position instead of rounding it
    Given a bar with an eighth-note triplet whose third note falls on beat 3
    When the score is exported through /api/export-gp5
    Then the hit is written exactly 5/3 quarter notes into the bar
    And the lead-in is a real 12:8 tuplet, never an ordinary duration nudged next to the hit

  @sdd:S18.3
  @test:scripts/test_legacy_export.py::test_gp5_writes_a_septuplet_as_a_real_tuplet_instead_of_refusing_it
  Scenario: GP5 writes a septuplet as a real tuplet instead of refusing it
    Given a bar with a 7-tuplet whose second note falls 1/7 quarter notes in
    When the score is exported through /api/export-gp5
    Then the lead-in is a real 7:4 tuplet, so the position is exact without rounding
    And the measure still totals one 4/4 bar

  # SDD R14 / R18 - data the format cannot carry is refused, never approximated

  @sdd:S14.1 @sdd:S18.3
  @test:scripts/test_legacy_export.py::test_gp5_refuses_a_tuplet_ratio_the_format_cannot_carry
  Scenario: GP5 refuses a tuplet ratio the format cannot carry
    Given a bar with a 13-tuplet
    When the score is exported through /api/export-gp5
    Then the response is HTTP 409 with an error naming the rounding
    And no file is written

  @sdd:S14.2 @sdd:S18.4
  @test:scripts/test_legacy_export.py::test_midi_refuses_grace_notes_instead_of_inventing_an_early_hit
  Scenario: MIDI refuses grace notes instead of inventing an early hit
    Given a score with a grace note
    When the score is exported through /api/export-midi
    Then the response is HTTP 409 with an error naming grace notation
    And no file is written
    But the same score still exports through /api/export-gp5

  @sdd:S14.2
  @test:scripts/test_legacy_export.py::test_gp5_keeps_a_grace_note_as_a_grace_note
  Scenario: GP5 keeps a grace note as a grace note
    Given a score with a grace note
    When the score is exported through /api/export-gp5
    Then both snare hits are present, one beat and two beats in
    And exactly one of them is marked as a grace note

  @sdd:S14
  @test:scripts/test_legacy_export.py::test_gp5_refuses_a_title_outside_the_legacy_text_encoding
  Scenario: GP5 refuses a title outside its legacy text encoding
    Given a song whose name cannot be written in cp1252
    When the score is exported through /api/export-gp5
    Then the response is HTTP 409 with an error naming the encoding
    And no file is written
    But the same score still exports through /api/export-midi

  # SDD R15 - the same lossless rule as /api/convert applies to both routes

  @sdd:S15.1 @sdd:S15.2
  @test:scripts/test_legacy_export.py::test_an_overlay_a_third_party_format_cannot_carry_is_refused_on_both_routes
  Scenario Outline: An overlay a third-party format cannot carry is refused on both routes
    Given a score with <feature>
    When the score is exported through /api/export-midi
    Then the response is HTTP 409 with an error naming the lossy conversion
    And no file is written
    When the score is exported through /api/export-gp5
    Then the response is HTTP 409 with an error naming the lossy conversion
    And no file is written

    Examples:
      | feature              |
      | advanced performance |
      | dynamics envelopes   |

  @sdd:S15.3b @sdd:S15.3c
  @test:scripts/test_legacy_export.py::test_shuffle_feel_is_exact_in_midi_and_refused_in_gp5
  Scenario: Shuffle feel is exact in MIDI and refused in GP5
    Given a score with grooveFeel shuffle-8 and off-beat sixteenths
    When the score is exported through /api/export-midi
    Then each off-beat sixteenth is written a third of a beat after its beat
    When the score is exported through /api/export-gp5
    Then the response is HTTP 409 with an error naming shuffle
    And no file is written

  # Transport-level behaviour of the two routes

  @sdd:S18
  @test:scripts/test_legacy_export.py::test_a_missing_song_is_404_and_a_bad_name_is_400_on_both_routes
  Scenario: A missing song is 404 and a bad name is 400 on both routes
    When a request names a song that does not exist
    Then the response is HTTP 404
    When a request carries a path-like name
    Then the response is HTTP 400

  # Regression guard: an ordinary score keeps every hit

  @sdd:S18.1
  @test:scripts/test_legacy_export.py::test_plain_sixteenth_grid_exports_its_hits_at_the_right_ticks
  Scenario: An ordinary score keeps its hits, dynamics and bar lines
    Given a 4/4 score with ordinary, ghost and accent hits and no grace note
    When the score is exported through /api/export-midi
    Then every hit lands on the tick of its sixteenth cell
    And ghost hits are softer than ordinary hits and the accent is loudest
    When the score is exported through /api/export-gp5
    Then every hit is present with its ghost and accent marks
