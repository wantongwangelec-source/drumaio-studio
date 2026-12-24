# Design Notes

## Audio-Invariant Barline Shift Math
Drumaio's audio mapping is:
```ts
backingTrackTime(gridSeconds, offsetMs) = gridSeconds - offsetMs / 1000
```
Shifting **barlines** by `barlineDeltaCells`:
- `barlineDeltaCells > 0` (e.g. `+4`, shift barlines **later / backward** so old beat 2 becomes beat 1) shifts **grid content left** by `rawContentShift = -barlineDeltaCells`.
- `barlineDeltaCells < 0` (e.g. `-4`, shift barlines **earlier / forward** so old barline pulls left to include pickup notes) shifts **grid content right** by `rawContentShift = -barlineDeltaCells`.

To guarantee zero dropped notes:
1. If any active cell/tuplet/dynamic would land at `< 0`, prepend `padBars = ceil(-minIndex / cpb)` empty bars (`contentShift += padBars * cpb`).
2. If any active cell/tuplet/dynamic would land at `>= total * cpb`, append empty bars as needed.
3. If leading bar `0` is completely empty after shifting AND `total > 1`, trim leading empty bars (`contentShift -= trim * cpb`) so repeated back-and-forth shifts stay compact and reversible.
4. Update `offsetMs` by:
   ```ts
   offsetMs_new = Math.round(offsetMs_old + contentShift * cellDurationSec * 1000)
   ```
   Wait: `gridSeconds_new - offsetMs_new / 1000 = gridSeconds_old - offsetMs_old / 1000`, keeping every note locked to its original audio timestamp!

## Quarter-Bar Phase Selection (`_maybe_fix_bar_phase`)
For 4/4 (`numerator == 4`), bucket Kick, Snare, Crash, and Tom onsets into beat indices `0, 1, 2, 3` relative to `first_downbeat_sec`:
- `even_kick = kick[1] + kick[3]`, `odd_kick = kick[0] + kick[2]`
- `odd_snare = snare[0] + snare[2]`, `even_snare = snare[1] + snare[3]`
- When the backbeat inversion gate fires:
  - `odd_snare >= max(4, int(1.5 * odd_kick))` and `odd_snare - odd_kick >= 4`
  - `even_kick >= max(4, int(1.5 * even_snare))` and `even_kick - even_snare >= 4`
  - `even_kick + odd_snare >= max(8, int(1.5 * (odd_kick + even_snare)))`
- Score `k = 1` vs `k = 3`:
  ```python
  score(k) = 2.0 * kick[k] + 1.5 * crash[k] - 1.0 * snare[k] - 0.5 * tom[k]
  ```
  Higher score wins; ties default to `k = 1` (earliest forward shift).
- On the existing half-bar case (Snare on beat 1, Kick on beat 3), `k = 2` retains the exact historical gate and shift.
