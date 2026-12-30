## ADDED Requirements

### Requirement: Hybrid transcription uses local kit evidence
Hybrid MUST use independent acoustic support for inferred strokes and retain the playing timeline.

#### Scenario: Simultaneous drums
- **GIVEN** a kick under a hand fill or a quiet snare on a recurring pulse
- **WHEN** the corresponding stem shows a new attack supported by the detectors or local rhythm
- **THEN** propose supported strokes for review without propagating the pattern through silence or adding an extra pedal stroke from a tail.

#### Scenario: Cymbal roles and hand availability
- **GIVEN** a repeated ride pulse or a sustained crash at a phrase entrance
- **WHEN** the matching stem supports the attack
- **THEN** propose changes using local context and available hands to distinguish them and preserve fills, independent hats and exact subdivisions.

#### Scenario: Insufficient evidence
- **GIVEN** missing or inconclusive evidence
- **WHEN** the candidate is generated
- **THEN** abstain from the corresponding inference and preserve existing timing and user edits.
