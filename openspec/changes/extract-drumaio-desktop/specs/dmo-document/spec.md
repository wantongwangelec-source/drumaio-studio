## ADDED Requirements

### Requirement: Versioned score document
The system SHALL write single scores as DMO v1 archives and read legacy single-score ZIP archives without removing unknown pattern fields.

#### Scenario: Round trip between clients
- **GIVEN** a score containing 32nd notes, grace notes, tuplets, dynamics, tempo changes and backing audio
- **WHEN** the user exports DMO and opens it in the workbench or Drumaio
- **THEN** the score data and backing audio SHALL be preserved.

#### Scenario: Unsupported document version
- **GIVEN** a DMO with an unknown manifest version or invalid dimensions
- **WHEN** the user imports it
- **THEN** the system SHALL reject it before modifying the library.

### Requirement: Independent desktop workbench
The workbench SHALL run from its own repository and release package, prepare its environment automatically, expose Chinese and English UI, and preserve existing editing capabilities.

#### Scenario: Setup failure
- **GIVEN** a first launch without a Python environment
- **WHEN** dependency installation fails
- **THEN** the app SHALL display the failure and offer retry while keeping user documents intact.

### Requirement: Reviewable AI import
The workbench SHALL analyze JPG/PNG/PDF/video through the configured AI endpoint and label results as candidates with provenance and unresolved warnings.

#### Scenario: Invalid model response
- **GIVEN** an invalid or incomplete response
- **WHEN** analysis finishes
- **THEN** no existing score SHALL be overwritten and no partial score SHALL appear in the library.
