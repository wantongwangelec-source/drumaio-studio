## ADDED Requirements

### Requirement: Extensible advanced performance
DMO SHALL support arbitrary stable instrument/technique identities, rational quarter-note attack times, optional velocity/attributes, unknown fields and opaque future performance versions inside Pattern. Invalid references, duplicate IDs, invalid time and cropping SHALL fail before mutation. Legacy editors SHALL preserve overlays during base edits and prevent unsupported structural changes. Conversion SHALL refuse to omit advanced attacks.

#### Scenario: Multiple cymbals and advanced techniques
- **GIVEN** a DMO overlay with a third cymbal, ride bell, snare rimshot and vendor technique
- **WHEN** read, base-grid edited and saved across desktop and App
- **THEN** overlay definitions/events/unknown fields survive; incompatible exports fail explicitly.

### Requirement: Verified portable updates
Windows portable builds SHALL check the latest stable official release and match architecture/version. Downloads SHALL verify size, SHA-256 and executable header. Credentials SHALL use OS encryption and SHALL NOT reach redirect hosts. Checks/downloads SHALL be optional. User-initiated restart SHALL save edits, replace the outer EXE after exit and roll back failed replacement/startup. Other builds SHALL offer the Release page.

#### Scenario: Bad update download
- **GIVEN** a running app and truncated or incorrect update
- **WHEN** downloading or preparing restart
- **THEN** the current executable/documents remain intact and the user can retry.

#### Scenario: Helper is not ready
- **GIVEN** a helper that fails to start or confirm readiness
- **WHEN** restart to update is requested
- **THEN** the current app keeps running, its executable remains intact and a retryable diagnostic is shown.

### Requirement: Single-language preparation screen
The preparation screen SHALL select Chinese for a Chinese OS preferred language and English otherwise. It SHALL show one language at a time for introductory text, progress stages, errors and retry controls. Raw dependency diagnostics SHALL be collapsed by default. The workbench SHALL use the same OS language as its default unless the user explicitly chooses a language.

#### Scenario: Chinese system first launch
- **GIVEN** a Chinese OS preferred language
- **WHEN** the preparation screen opens or fails and is retried
- **THEN** visible interface text is Chinese only; no paired English translation appears.

#### Scenario: English system first launch
- **GIVEN** an English OS preferred language
- **WHEN** the preparation screen opens or receives dependency progress
- **THEN** visible interface text is English only, including retry/error controls.
