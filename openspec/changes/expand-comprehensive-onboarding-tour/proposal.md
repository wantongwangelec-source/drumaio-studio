# Expand Onboarding Tutorial to Cover All Drumaio Studio Capabilities

## Why

The initial 7-step onboarding walkthrough introduced basic editing and playback, but omitted or compressed several flagship Drumaio Studio features that users cannot easily discover on their own:
- **Dynamic Score & 1920×1080 Video Recording (`PerformanceModal` / `PerformanceVideo`)**: scrolling dynamic score playback, bilingual drum legend, inline title/author editing, manual system breaks, 1080p synchronized MP4/WebM video capture with selectable original backing or separated drum stems, and A4 landscape/portrait PDF pagination.
- **Dedicated Practice System (`PracticeModal`)**: bar-range loop with automatic Speed Ladder, cross-song Practice Queue, count-in bars, subdivisions, Gap Click training, per-beat metronome accent customization, and Tap Tempo.
- **Advanced Bar & Rhythm Editing**: per-bar meter overrides (mixed-meter pieces), per-bar BPM overrides, drum techniques (rimshot, cross-stick, ride bell, cymbal choke, half-open & pedal hi-hat), marquee batch bar, and backing waveform alignment with independent source tempo.
- **Two-Zone New Score Browser & Transparent Media Ingestion**: single-row blank score creation paired with 6 packs / 50 chapters / 471 built-in rhythms with live VexFlow preview & loop audition, plus AI stem separation (Demucs).
- **Custom Drum Kits, Microphone Sample Recording & Full Library Backup (`SettingsModal`)**: curated kits, per-drum sample replacement, built-in mic recording with auto silence trimming, 11 themes, 24 languages, and full ZIP backup/restore.

## What Changes

- Expand `ONBOARDING_STEPS` in `web/src/workbench/onboarding/steps.ts` from 7 broad steps to **11 focused, spotlight-anchored bilingual steps**, each highlighting its exact UI control and covering one cohesive workflow.
- Add a lightweight **Step Directory (`1 / 11 ▾`) jump menu** inside `OnboardingTour.tsx` so users reopening the guide from `Help (?)` can jump directly to any topic (such as Dynamic Score & Video Recording or Practice Mode) in one click while still supporting linear Next/Back, keyboard Left/Right arrows, and Skip.
- Update `web/src/workbench/onboarding.test.tsx` to verify all 11 topics, spotlight step effects, direct directory jumps (including auto-loading the starter demo sandbox when jumping directly to a score-dependent step), and existing first-launch/skip/user-score preservation guarantees.
