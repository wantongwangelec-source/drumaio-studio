# Proposal: Persistent Stem Waveform Cache, Offset Switcher & Compact GrooveFeel Labels

## Context
1. After separating drum stems in the 「鼓件偏移对齐」 (`BackingOffsetModal`) dialog, reopening the modal automatically jumps to the `drums` lane — which looks completely blank during silent drum intros (e.g., `Delusion All` has `max_abs = 0.0014` in the first 5 seconds of `drums.wav`), while offering no switcher back to the original backing mix (`原伴奏`) or individual separated drum tracks.
2. `/api/stem-waveforms` recomputed peak envelopes from `.wav` files on every request instead of persisting them to disk after separation.
3. The Straight / Shuffle groove feel dropdown in the toolbar displays parenthetical suffixes (`直拍 (Straight)`, `Shuffle (2:1 摇摆)`), taking unnecessary horizontal width.

## Goals
1. Persist stem peak envelopes in `music/<name>/stem_waveforms_{rate}.json` (pre-computed right after separation, invalidated automatically via resolved path + file size + `st_mtime_ns`).
2. Replace the top-right separation button inside `BackingOffsetModal` with a `<WheelSelect id="offsetWaveformView">` track switcher once stems exist, auto-fall back from a silent `drums` intro to `mix` (`原伴奏`) when audio is available, and display a subtle silent-window hint.
3. Shorten the groove feel labels to `直拍` / `Shuffle` (Chinese) and `Straight` / `Shuffle` (English).
