## ADDED Requirements

### Requirement: Recognition replaces the shown score without losing it
A finished recognition SHALL become the shown score, and the saved score it replaces SHALL stay available.

#### Scenario: Recognise a song with a saved score
- **WHEN** recognition finishes for a song with a saved score
- **THEN** the new result is shown and the saved score can be swapped back

#### Scenario: Recognition fails
- **WHEN** recognition fails or is cancelled
- **THEN** the saved score stays as it was

#### Scenario: Unsaved edits
- **WHEN** recognition of the open song finishes while it has unsaved edits
- **THEN** the user chooses between the new result and the edits
