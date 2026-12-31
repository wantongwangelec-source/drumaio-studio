## ADDED Requirements

### Requirement: Check whether one drummer can play the score
The workbench SHALL evaluate the live score locally using exact attack positions and SHALL NOT change it without a user or approved Agent action.

#### Scenario: Three hand strokes at once
- **WHEN** crash, snare and closed hi-hat share a position
- **THEN** the check reports an error and offers to remove the hi-hat stroke as one undoable edit

#### Scenario: Pedal hi-hat
- **WHEN** a pedal hi-hat sounds with ride and snare
- **THEN** it counts as a foot and no hand conflict is reported

#### Scenario: Tuplet positions
- **WHEN** a triplet stroke and a straight sixteenth fall at different exact fractions
- **THEN** they are not treated as simultaneous

### Requirement: Keep rehearsal marks with their bar
The workbench SHALL move rehearsal marks with their bar through insert, delete, meter and barline edits, and SHALL retain them through save and DMO round trips.

### Requirement: Compare the score with separated drums
The workbench SHALL compare attacks with separated stems on the backing clock and report missing and unsupported strokes as evidence only.

#### Scenario: No drum stem
- **WHEN** no separated drum stem exists
- **THEN** the check reports that separation is required and returns no comparison

### Requirement: Focus the backing by frequency
The workbench SHALL offer kick, snare, tom and cymbal listening bands without changing the stored audio or score.

### Requirement: Proofread in three levels
The workbench SHALL apply only validated machine corrections at ADT import, list them and allow them to be taken back. It SHALL start the arrangement and restoration levels only when asked, and SHALL keep the score from before each one.

#### Scenario: Machine correction taken back
- **WHEN** the user takes the machine corrections back
- **THEN** exactly the strokes still in their corrected state return to the transcription, as one undoable edit

#### Scenario: Agent pass stopped
- **WHEN** an Agent pass is cancelled or fails
- **THEN** the score from before the pass can be restored and no finished version is recorded
