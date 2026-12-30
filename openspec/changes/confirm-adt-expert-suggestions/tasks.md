## Implementation
- [x] Cover baseline isolation, exact subdivisions, storage, conflicts and confirmation flows with regressions first.
- [x] Produce optional expert changes in Hybrid and carry them through the local editor API.
- [x] Implement selection, confirmation, undo, redo and local rollback in the warnings panel.
- [x] Compare with the release on identical inputs and check the running UI.
- [x] Run build, tests and clean-profile packaged launch.
- [x] Verify the “校对建议” wording and the apply and rollback prompts in Chinese and English.

## Verification

- Compared two fresh audio transcriptions against v0.5.10 with the same separated stems, identical detector MIDI and identical beats. Both default patterns and offsets matched. Independent re-separation can yield different detections across runs.
- Replayed 69 position changes across six previously captured score pairs. Each round trip restored the original grid. These checks measure edit fidelity, with no new accuracy claim.
- Checked the local workbench with Chrome at 1440 × 900 and 960 × 640. Saved and reopened a single change and a batch, then verified the exported DMO against the release grid, tuplet overlays and clock. Confirmed that the other simultaneous voice survived.
- Build passed. Node passed 256 tests and skipped 6 Windows helpers. Vitest passed 344 and pytest passed 447. Ad hoc macOS arm64 package initialized in a clean temporary profile and rendered its workbench. Other platform builds were not exercised.
