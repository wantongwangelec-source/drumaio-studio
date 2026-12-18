@implemented
@sdd:advanced-performance
Feature: Advanced performance overlay under structural edits
  An advanced-performance overlay stores extra attacks (a third crash, ride bell, rimshot, a vendor
  technique) at a bar plus an exact rational time. The grid editor cannot draw or play them, so it
  must keep them untouched and must never make one fall outside its bar. Anything that would crop
  an advanced attack is refused before anything is written.

  Background:
    Given a score whose immutable source document carries an advanced-performance overlay
    And the overlay's attacks are stored as a bar index and a rational quarter-note time

  @sdd:dmo-format/bar-meter-validation
  @test:tests/test_advanced_performance_guards.py::test_dmo_read_write_and_import_validate_performance_with_the_bar_meter
  Scenario: DMO validates an attack against its own bar's meter
    Given a score with a per-bar time-signature override
    When DMO validates an advanced attack within that bar
    Then it accepts positions within the actual bar and refuses positions at or past its end

  @sdd:R5.S5.7
  @test:tests/test_advanced_performance_guards.py::test_saving_an_untouched_structure_keeps_every_advanced_attack
  Scenario: Saving an untouched structure keeps every advanced attack
    When the score is saved with its bar count and every bar's meter unchanged
    Then the saved score still carries the overlay, including vendor extensions

  @sdd:R5.S5.8
  @test:tests/test_advanced_performance_guards.py::test_changing_the_bar_count_under_an_advanced_attack_is_refused
  Scenario: Removing bars that still hold an advanced attack is refused
    Given an advanced attack in the second bar
    When the score is saved with one bar instead of two
    Then the save is refused
    And nothing is written: the two-bar score is still on disk

  @sdd:R5.S5.8
  @test:tests/test_advanced_performance_guards.py::test_changing_the_default_meter_under_an_advanced_attack_is_refused
  Scenario: Narrowing the default meter under an advanced attack is refused
    Given an advanced attack on the fourth quarter of a bar
    When the score is saved with a 3/4 default meter
    Then the save is refused
    And every bar is still 4/4

  @sdd:R5.S5.9
  @test:tests/test_advanced_performance_guards.py::test_narrowing_one_bars_meter_under_an_advanced_attack_is_refused
  Scenario: Narrowing one bar's meter under an advanced attack is refused
    Given an advanced attack on the fourth quarter of the first bar
    And the default meter is 4/4 and the score still has two bars
    When the first bar alone is saved as 3/4
    Then the save is refused with a message naming the retained advanced performance
    And nothing is written: both bars are still 4/4

  @sdd:R5.S5.9
  @test:tests/test_advanced_performance_guards.py::test_narrowing_a_bar_that_holds_no_advanced_attack_is_allowed
  Scenario: Narrowing a bar that holds no advanced attack is allowed
    Given the only advanced attack is in the second bar
    When the first bar alone is saved as 3/4
    Then the save succeeds
    And the bars are 3/4 then 4/4

  @sdd:R5.S5.9
  @test:tests/test_advanced_performance_guards.py::test_an_advanced_attack_must_stay_inside_its_own_bars_real_length
  Scenario: An attack is judged against the real length of its own bar
    Given a first bar in 4/4 with an advanced attack three and a half quarters into it
    When the first bar is saved as 6/8, which lasts three quarters
    Then the save is refused and nothing is written
    When the first bar is saved as 7/4 instead
    Then the save succeeds, because a longer bar cannot crop anything

  @sdd:R5.S5.9
  @test:tests/test_advanced_performance_guards.py::test_an_attack_that_still_fits_a_narrowed_bar_does_not_block_the_edit
  Scenario: An attack that still fits a narrowed bar does not block the edit
    Given a first bar in 4/4 with its only advanced attack two and a half quarters into it
    When the first bar is saved as 6/8, which lasts three quarters
    Then the save succeeds, because the attack is still inside the bar
    And the bars are 6/8 then 4/4

  @sdd:R5.S5.9
  @test:tests/test_advanced_performance_guards.py::test_without_an_advanced_overlay_any_bar_may_be_narrowed
  Scenario: Without an advanced overlay any bar may be narrowed
    Given a score with no advanced-performance overlay
    When the first bar is saved as 3/4
    Then the save succeeds

  @sdd:R5.S5.6
  @test:tests/test_advanced_performance_guards.py::test_an_empty_known_overlay_does_not_block_structural_edits
  Scenario: An empty known overlay does not block structural edits
    Given a known version-1 overlay that carries no events
    When the first bar is saved as 3/4
    Then the save succeeds
