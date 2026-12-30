## ADDED Requirements

### Requirement: Separate practice arrangements for auxiliary percussion
Hybrid ADT SHALL present optional drum kit parts for locally supported auxiliary percussion, independently from transcription fixes.

#### Scenario: Sparse passage with repeated percussion
- **WHEN** a sustained high percussion pulse or repeated handclap backbeat is detected in a sparse section
- **THEN** suggest closed hi-hat or snare at supported positions with the source marked as uncertain
- **AND** retain existing hits, timing, rests and subdivisions

#### Scenario: Busy or ambiguous material
- **WHEN** there is an existing kit groove, an isolated sound, insufficient evidence or a conflicting edit
- **THEN** do not propose a conflicting practice hit

#### Scenario: Practice requires independent approval
- **WHEN** a user applies general fixes or other expert edits, dismisses practice suggestions or cancels confirmation
- **THEN** no practice hits are added
- **WHEN** a user selects a practice part and confirms
- **THEN** only the chosen hits are written in one undoable edit, with matching hits reversible after local save and reopen
