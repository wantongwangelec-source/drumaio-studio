# Hybrid verification

## Protocol

Compared a new run of release 73182c9 with the local Hybrid changes. Only anonymous audio entered inference. The five reviewed scores provided 6,639 reference attacks. They were used for diagnosis and regression checks. A separate audio-derived estimate for a sixth song is excluded. No label-based clock adjustment or per-song branch was used.

For each pair the eight separated audio files, two MIDI files, beat output and neural activation array were byte-identical. Replaying these fixed inputs reproduced every candidate pattern, offset, cleanup count and review list. Both versions were exported to DMO, reimported, then exported again. All 7,666 release and 7,711 candidate events retained their exact times and drum identities. The clock, groove and tuplet metadata remained unchanged. Fresh source separation can still vary slightly between runs.

## Results

Pooled one-to-one matching in absolute audio time at ±50 ms, checked independently with maximum bipartite matching. Hats, other cymbals and toms each form one group. Counts show release → candidate.

| Group | Precision | Recall | F1 | Extra | Missed |
|---|---|---|---|---|---|
| Kick | .93934 → .94466 | .95260 → .95372 | .94592 → .94917 | 109 → 99 | 84 → 82 |
| Snare | .92037 → .92256 | .88382 → .90221 | .90173 → .91227 | 104 → 103 | 158 → 133 |
| Hats | .83649 → .83656 | .84686 → .84726 | .84165 → .84188 | 414 → 414 | 383 → 382 |
| Other cymbals | .91379 → .91860 | .34416 → .38474 | .50000 → .54233 | 20 → 21 | 404 → 379 |
| All | .87404 → .87648 | .82678 → .83476 | .84976 → .85511 | 791 → 781 | 1150 → 1097 |

Grouped F1 at ±25 ms moved from .68968 to .69480, at ±75 ms from .85069 to .85604. Strict voice F1 at ±50 ms moved from .78288 to .78815. Of 539 active bars, perfect kick and snare bars rose from 345 to 365 and perfect grouped bars from 84 to 86.

Kick and snare F1 each held steady or improved on every reviewed song. Omitting any single song left a positive pooled F1 change for both instruments. The ranges were +.00249 to +.00423 for kick and +.00781 to +.01269 for snare. These are development results. Generalization still needs independent songs.

The cymbal gain came from one track. Of 26 new ride strokes, 23 matched ride, two matched a different cymbal and one had no matching cymbal. Only 23 of 169 reference rides were identified. The crash entrance and hat-to-ride revoicing rules passed synthetic tests but did not trigger on these six songs. The sixth song gained two snare strokes absent from its independent estimate. Its grouped agreement fell from .7893 to .7888. The uncertainty remains open for listening review.

## Checks

The build passed. Node ran 256 passing tests with six Windows skips. Vitest passed 338 tests. Frozen Python tests passed 443 tests. A locally ad-hoc-signed macOS arm64 packaged app booted with a new user directory. Its four changed Python modules matched the checked source. Only the earlier public release completed the four-platform build matrix.
