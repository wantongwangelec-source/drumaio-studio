## ADDED Requirements

### Requirement: Explicit consent for expert changes
The Studio SHALL preserve the v0.5.10 default Hybrid score and offer expert changes separately in bottom-left diagnostics.

#### Scenario: Reviewing suggestions
- **WHEN** the user opens the bottom-left review panel
- **THEN** label the proposed corrections “校对建议” in Simplified Chinese and “Suggested edits” in English
- **AND** use neutral wording for the counter, title, confirmation and rollback prompts while keeping practice arrangements separate

#### Scenario: A proposed change is pending
- **WHEN** a user opens, plays, saves, exports, runs an ordinary fix or cancels confirmation
- **THEN** the proposed change remains unapplied

#### Scenario: Select and confirm changes
- **WHEN** a user selects eligible proposals, requests application and explicitly confirms the separate prompt
- **THEN** only selected positions change and the batch can be undone and redone with its review state

#### Scenario: Reopen a saved ADT project
- **WHEN** a user requests rollback and confirms
- **THEN** only matching approved positions are restored and later edits elsewhere are preserved
- **AND** conflicting manual changes and exact subdivisions are protected
