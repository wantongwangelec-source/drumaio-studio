"""Piecewise-linear section tempo alignment from audio downbeats.

Detects both large intentional tempo changes (e.g. 100 -> 140 BPM) and sustained
no-click live-band tempo drift (e.g. verses pulling back 2-3 BPM over 16 bars,
accumulating > 500 ms of offset) while returning an empty override map on steady
click-track recordings so constant-tempo scores stay completely clean.
"""

from __future__ import annotations

import math
from statistics import median
from typing import Any, Sequence


def _clean_downbeats(
    ts: list[float],
    expected_bar_dur: float,
) -> tuple[list[float], bool]:
    """Repair isolated single-point tracker glitches via local median checks.

    Returns (cleaned_times, reliable). If > 20% of intervals look corrupted
    (e.g. failed beat tracking), returns reliable=False so callers leave the
    score at its base tempo instead of inventing bogus tempo maps.
    """
    n = len(ts) - 1
    if n < 4 or expected_bar_dur <= 0:
        return ts, False

    cleaned = list(ts)
    dts = [cleaned[i + 1] - cleaned[i] for i in range(n)]
    bad_intervals = 0

    for k in range(1, n):
        win = [
            dts[j]
            for j in range(max(0, k - 3), min(n, k + 4))
            if dts[j] > 0
        ]
        if not win:
            continue
        loc = median(win)
        if loc <= 0:
            continue
        prev_dt = cleaned[k] - cleaned[k - 1]
        next_dt = cleaned[k + 1] - cleaned[k]
        span_avg = 0.5 * (cleaned[k + 1] - cleaned[k - 1])
        # Isolated shifted downbeat: both adjacent intervals deviate strongly,
        # while the 2-bar span average still agrees tightly with local tempo.
        if (
            abs(span_avg - loc) <= 0.08 * loc
            and abs(prev_dt - loc) > 0.12 * loc
            and abs(next_dt - loc) > 0.12 * loc
        ):
            cleaned[k] = 0.5 * (cleaned[k - 1] + cleaned[k + 1])

    # Recompute intervals after isolated single-point repair and verify quality.
    final_dts = [cleaned[i + 1] - cleaned[i] for i in range(n)]
    for i, dt in enumerate(final_dts):
        if dt <= 0:
            bad_intervals += 1
            continue
        win = [
            final_dts[j]
            for j in range(max(0, i - 3), min(n, i + 4))
            if final_dts[j] > 0
        ]
        loc = median(win) if win else expected_bar_dur
        if loc <= 0 or abs(dt - loc) > 0.35 * loc:
            bad_intervals += 1

    reliable = (bad_intervals / max(1, n)) <= 0.20
    return cleaned, reliable


def _has_sustained_tempo_jump(
    ts: list[float],
    base_bpm: float,
    numerator: int,
    min_run: int = 4,
) -> bool:
    n = len(ts) - 1
    if n < min_run or base_bpm <= 0:
        return False
    material = max(4.0, 0.04 * base_bpm)
    run = 0
    for i in range(n):
        dt = ts[i + 1] - ts[i]
        if dt <= 0:
            run = 0
            continue
        bar_bpm = (60.0 * numerator) / dt
        if abs(bar_bpm - base_bpm) >= material:
            run += 1
            if run >= min_run:
                return True
        else:
            run = 0
    return False


def _segment_piecewise_linear(
    ts: list[float],
    numerator: int,
    *,
    min_seg_bars: int = 4,
    penalty: float = 0.025,
) -> list[tuple[int, int]]:
    """Optimal piecewise-linear partition over cumulative bar downbeats.

    Minimizes sum of squared time residuals (seconds^2) plus `penalty` per
    segment boundary using O(1) prefix-sum SSE queries.
    """
    n = len(ts) - 1
    if n <= min_seg_bars:
        return [(0, n)]

    # Prefix sums over indices 0..n (inclusive)
    p_y = [0.0] * (n + 2)
    p_y2 = [0.0] * (n + 2)
    p_ky = [0.0] * (n + 2)
    for k, y in enumerate(ts):
        p_y[k + 1] = p_y[k] + y
        p_y2[k + 1] = p_y2[k] + y * y
        p_ky[k + 1] = p_ky[k] + k * y

    def segment_sse(i: int, j: int) -> float | None:
        m_bars = j - i
        if m_bars <= 0:
            return None
        dur = ts[j] - ts[i]
        if dur <= 0:
            return None
        slope = dur / m_bars
        seg_bpm = (60.0 * numerator) / slope
        if seg_bpm < 30.0 or seg_bpm > 300.0:
            return None

        # Shift origin to (i, ts[i]): u = k - i in 0..m_bars, y' = ts[k] - ts[i]
        count = m_bars + 1
        y0 = ts[i]
        sy = p_y[j + 1] - p_y[i]
        sy2 = p_y2[j + 1] - p_y2[i]
        sky = p_ky[j + 1] - p_ky[i]

        sum_u = m_bars * (m_bars + 1) * 0.5
        sum_u2 = m_bars * (m_bars + 1) * (2 * m_bars + 1) / 6.0
        sum_yp2 = sy2 - 2.0 * y0 * sy + count * y0 * y0
        sum_u_yp = (sky - i * sy) - y0 * sum_u
        sse = sum_yp2 - 2.0 * slope * sum_u_yp + (slope * slope) * sum_u2
        return max(0.0, sse)

    inf = float("inf")
    dp = [inf] * (n + 1)
    prev = [-1] * (n + 1)
    dp[0] = 0.0

    for j in range(min_seg_bars, n + 1):
        best_cost = inf
        best_i = -1
        for i in range(0, j - min_seg_bars + 1):
            if dp[i] == inf:
                continue
            sse = segment_sse(i, j)
            if sse is None:
                continue
            cand = dp[i] + sse + (penalty if i > 0 else 0.0)
            if cand < best_cost:
                best_cost = cand
                best_i = i
        dp[j] = best_cost
        prev[j] = best_i

    if prev[n] == -1:
        return [(0, n)]

    segs: list[tuple[int, int]] = []
    cur = n
    while cur > 0:
        start = prev[cur]
        if start < 0:
            return [(0, n)]
        segs.append((start, cur))
        cur = start
    segs.reverse()
    return segs


def detect_section_bar_bpm(
    downbeats: Sequence[float],
    total: int,
    base_bpm: float,
    *,
    first_bar: int = 1,
    numerator: int = 4,
    anchor_sec: float | None = None,
    drift_threshold_ms: float = 140.0,
    min_seg_bars: int = 4,
    penalty: float = 0.025,
) -> dict[str, Any]:
    """Derive sparse section-level `barBpm` overrides ({1-based bar: bpm}).

    Returns a dictionary containing:
      - `barBpm`: sparse 1-based `{str(bar): float}` map (empty when steady)
      - `segments`: list of `{startBar, endBar, bpm}` dicts (1-based inclusive)
      - `beforeMaxDriftMs`: max cumulative timing error at constant `base_bpm`
      - `beforeMedianDriftMs`: median cumulative error at constant `base_bpm`
      - `afterMaxDriftMs`: max cumulative timing error with `barBpm`
      - `afterMedianDriftMs`: median cumulative error with `barBpm`
      - `coveredBars`: number of bars aligned to downbeats
    """
    empty: dict[str, Any] = {
        "barBpm": {},
        "segments": [],
        "beforeMaxDriftMs": 0,
        "beforeMedianDriftMs": 0,
        "afterMaxDriftMs": 0,
        "afterMedianDriftMs": 0,
        "coveredBars": 0,
    }
    if not downbeats or total <= 0 or numerator <= 0 or not base_bpm or base_bpm <= 0:
        return empty

    ds = sorted(
        float(t)
        for t in downbeats
        if t is not None and math.isfinite(float(t))
    )
    if len(ds) < 5:
        return empty

    base_bpm = float(base_bpm)
    base_round = round(base_bpm, 1)
    bar_dur0 = (60.0 * numerator) / base_bpm
    first_bar = max(1, int(first_bar))

    if anchor_sec is not None and math.isfinite(float(anchor_sec)):
        anchor = float(anchor_sec)
        nearest_idx = min(range(len(ds)), key=lambda idx: abs(ds[idx] - anchor))
        if abs(ds[nearest_idx] - anchor) <= 0.6 * bar_dur0:
            start_idx = nearest_idx
        else:
            start_idx = next((idx for idx, t in enumerate(ds) if t >= anchor - 0.05), len(ds))
    else:
        start_idx = 0

    aligned = ds[start_idx:]
    available_bars = min(max(0, total - (first_bar - 1)), len(aligned) - 1)
    if available_bars < min_seg_bars:
        return empty

    ts_raw = aligned[: available_bars + 1]
    ts, reliable = _clean_downbeats(ts_raw, bar_dur0)
    if not reliable:
        return empty

    # Measure cumulative timing error at constant `base_bpm`
    t0 = ts[0]
    before_errs = [abs(ts[k] - (t0 + k * bar_dur0)) * 1000.0 for k in range(len(ts))]
    before_max = max(before_errs)
    before_med = median(before_errs)

    sustained_jump = _has_sustained_tempo_jump(ts, base_bpm, numerator, min_run=min_seg_bars)
    if before_max <= drift_threshold_ms and not sustained_jump:
        return {
            "barBpm": {},
            "segments": [],
            "beforeMaxDriftMs": int(round(before_max)),
            "beforeMedianDriftMs": int(round(before_med)),
            "afterMaxDriftMs": int(round(before_max)),
            "afterMedianDriftMs": int(round(before_med)),
            "coveredBars": available_bars,
        }

    raw_segs = _segment_piecewise_linear(
        ts,
        numerator,
        min_seg_bars=min_seg_bars,
        penalty=penalty,
    )

    # Phase-closed BPM per segment so quantization residuals do not accumulate
    t_sim = t0
    fitted: list[tuple[int, int, float]] = []
    for s, e in raw_segs:
        seg_bars = e - s
        target_dur = ts[e] - t_sim
        if target_dur <= 0:
            target_dur = ts[e] - ts[s]
        raw_bpm = (60.0 * numerator * seg_bars) / target_dur
        seg_bpm = round(max(30.0, min(300.0, raw_bpm)), 1)
        if abs(seg_bpm - base_round) <= 0.25:
            alt_end = t_sim + seg_bars * ((60.0 * numerator) / base_round)
            if abs(alt_end - ts[e]) <= 0.045:
                seg_bpm = base_round
        fitted.append((s, e, seg_bpm))
        t_sim += seg_bars * ((60.0 * numerator) / seg_bpm)

    # Merge adjacent segments that ended up with the same BPM
    merged: list[tuple[int, int, float]] = []
    for s, e, seg_bpm in fitted:
        if merged and abs(merged[-1][2] - seg_bpm) < 1e-6:
            merged[-1] = (merged[-1][0], e, merged[-1][2])
        else:
            merged.append((s, e, seg_bpm))

    # Simulate exact bar timeline using the emitted per-bar BPM map
    after_errs: list[float] = []
    t_cur = t0
    for s, e, seg_bpm in merged:
        step = (60.0 * numerator) / seg_bpm
        for k in range(s, e):
            after_errs.append(abs(t_cur - ts[k]) * 1000.0)
            t_cur += step
    after_errs.append(abs(t_cur - ts[-1]) * 1000.0)
    after_max = max(after_errs)
    after_med = median(after_errs)

    improved = (after_max < before_max * 0.70) or ((before_max - after_max) >= 90.0)
    if not improved and not sustained_jump:
        return {
            "barBpm": {},
            "segments": [],
            "beforeMaxDriftMs": int(round(before_max)),
            "beforeMedianDriftMs": int(round(before_med)),
            "afterMaxDriftMs": int(round(before_max)),
            "afterMedianDriftMs": int(round(before_med)),
            "coveredBars": available_bars,
        }

    bar_bpm: dict[str, float] = {}
    segments: list[dict[str, Any]] = []
    for s, e, seg_bpm in merged:
        start_bar = first_bar + s
        end_bar = first_bar + e - 1
        segments.append({"startBar": start_bar, "endBar": end_bar, "bpm": seg_bpm})
        if abs(seg_bpm - base_round) > 1e-6:
            for bar_num in range(start_bar, end_bar + 1):
                bar_bpm[str(bar_num)] = seg_bpm

    return {
        "barBpm": bar_bpm,
        "segments": segments if bar_bpm else [],
        "beforeMaxDriftMs": int(round(before_max)),
        "beforeMedianDriftMs": int(round(before_med)),
        "afterMaxDriftMs": int(round(after_max)),
        "afterMedianDriftMs": int(round(after_med)),
        "coveredBars": available_bars,
    }
