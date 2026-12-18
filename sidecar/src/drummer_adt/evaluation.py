"""Leakage-aware metrics shared by ADT and OMR benchmarks.

Production benchmark scores must call :func:`score_grids` with an alignment
locked independently of the reference annotations.  The diagnostic search is
kept separate and labels its output so it cannot be mistaken for a test score.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any


DRUMS = (
    "Crash 1",
    "Crash 2",
    "Hi-Hat Open",
    "Hi-Hat Closed",
    "Ride",
    "Tom 1",
    "Tom 2",
    "Snare",
    "Tom 3",
    "Kick",
)

MERGED_DRUMS = {
    "Kick": ("Kick",),
    "Snare": ("Snare",),
    "HH": ("Hi-Hat Open", "Hi-Hat Closed"),
    "Cym": ("Crash 1", "Crash 2", "Ride"),
    "Tom": ("Tom 1", "Tom 2", "Tom 3"),
}


def _active_rows(pattern: Mapping[str, Any]) -> tuple[dict[str, set[int]], int]:
    drums = list(pattern.get("drums") or ())
    grid = list(pattern.get("grid") or ())
    n_cells = max((len(row) for row in grid), default=0)
    rows: dict[str, set[int]] = {}
    for drum, row in zip(drums, grid):
        rows[drum] = {i for i, value in enumerate(row) if value}
    return rows, n_cells


def _f1(tp: int, fp: int, fn: int) -> float:
    denom = 2 * tp + fp + fn
    return (2 * tp / denom) if denom else 1.0


def _aligned_candidate_set(
    active: set[int], reference_cells: int, stride: int, shift: int
) -> set[int]:
    """Return candidate activity expressed on reference-cell coordinates."""
    return {
        t
        for t in range(reference_cells)
        if stride * t + shift in active
    }


def _score_classes(
    candidate_rows: Mapping[str, set[int]],
    reference_rows: Mapping[str, set[int]],
    classes: Mapping[str, Sequence[str]],
    reference_cells: int,
    stride: int,
    shift: int,
) -> dict[str, Any]:
    total_tp = total_fp = total_fn = 0
    per_class: dict[str, dict[str, float | int]] = {}
    for label, members in classes.items():
        cand: set[int] = set()
        ref: set[int] = set()
        for drum in members:
            cand |= _aligned_candidate_set(
                candidate_rows.get(drum, set()), reference_cells, stride, shift
            )
            ref |= reference_rows.get(drum, set())
        tp = len(cand & ref)
        fp = len(cand - ref)
        fn = len(ref - cand)
        total_tp += tp
        total_fp += fp
        total_fn += fn
        per_class[label] = {"f1": _f1(tp, fp, fn), "tp": tp, "fp": fp, "fn": fn}
    supported = [v["f1"] for v in per_class.values() if v["tp"] + v["fp"] + v["fn"]]
    return {
        "micro_f1": _f1(total_tp, total_fp, total_fn),
        "macro_f1": sum(supported) / len(supported) if supported else 1.0,
        "counts": {"tp": total_tp, "fp": total_fp, "fn": total_fn},
        "per_class": per_class,
    }


def _bar_perfect(
    candidate_rows: Mapping[str, set[int]],
    reference_rows: Mapping[str, set[int]],
    classes: Mapping[str, Sequence[str]],
    reference_cells: int,
    stride: int,
    shift: int,
    cells_per_bar: int,
) -> float:
    if reference_cells == 0:
        return 1.0
    n_bars = (reference_cells + cells_per_bar - 1) // cells_per_bar
    perfect = 0
    for bar in range(n_bars):
        lo = bar * cells_per_bar
        hi = min(reference_cells, lo + cells_per_bar)
        ok = True
        for members in classes.values():
            cand: set[int] = set()
            ref: set[int] = set()
            for drum in members:
                cand |= _aligned_candidate_set(
                    candidate_rows.get(drum, set()), reference_cells, stride, shift
                )
                ref |= reference_rows.get(drum, set())
            if {x for x in cand if lo <= x < hi} != {x for x in ref if lo <= x < hi}:
                ok = False
                break
        perfect += int(ok)
    return perfect / n_bars


def score_grids(
    candidate: Mapping[str, Any],
    reference: Mapping[str, Any],
    *,
    stride: int = 1,
    shift: int = 0,
    cells_per_bar: int = 16,
    alignment_source: str = "locked",
) -> dict[str, Any]:
    """Score a candidate inside the reference window using fixed alignment.

    ``candidate_cell = stride * reference_cell + shift``.  Prefix/suffix
    candidate cells outside that explicitly aligned window are not part of the
    example; the benchmark manifest is responsible for locking the window.
    CellState values are treated as active/inactive, while exact drum identity
    and five-family merged identity are reported separately.
    """
    if stride < 1:
        raise ValueError("stride must be >= 1")
    candidate_rows, _ = _active_rows(candidate)
    reference_rows, reference_cells = _active_rows(reference)
    exact_classes = {drum: (drum,) for drum in DRUMS}
    exact = _score_classes(
        candidate_rows, reference_rows, exact_classes, reference_cells, stride, shift
    )
    merged = _score_classes(
        candidate_rows, reference_rows, MERGED_DRUMS, reference_cells, stride, shift
    )
    return {
        "alignment": {"stride": stride, "shift": shift, "source": alignment_source},
        "reference_cells": reference_cells,
        "exact": exact,
        "merged": merged,
        "bar_perfect": {
            "exact": _bar_perfect(
                candidate_rows,
                reference_rows,
                exact_classes,
                reference_cells,
                stride,
                shift,
                cells_per_bar,
            ),
            "merged": _bar_perfect(
                candidate_rows,
                reference_rows,
                MERGED_DRUMS,
                reference_cells,
                stride,
                shift,
                cells_per_bar,
            ),
        },
    }


def best_diagnostic_alignment(
    candidate: Mapping[str, Any],
    reference: Mapping[str, Any],
    *,
    strides: Iterable[int] = (1, 2),
) -> dict[str, Any]:
    """Truth-searched upper bound for error analysis, never a benchmark gate."""
    candidate_rows, candidate_cells = _active_rows(candidate)
    reference_rows, reference_cells = _active_rows(reference)

    def class_sets(classes: Mapping[str, Sequence[str]]):
        out = []
        for members in classes.values():
            cand: set[int] = set()
            ref: set[int] = set()
            for drum in members:
                cand |= candidate_rows.get(drum, set())
                ref |= reference_rows.get(drum, set())
            out.append((cand, ref))
        return out

    exact_sets = class_sets({drum: (drum,) for drum in DRUMS})
    merged_sets = class_sets(MERGED_DRUMS)

    def micro_f1_at(class_pairs, stride: int, shift: int) -> float:
        tp = fp = fn = 0
        for cand, ref in class_pairs:
            aligned = {
                delta // stride
                for cell in cand
                if (delta := cell - shift) % stride == 0
                and 0 <= delta // stride < reference_cells
            }
            hits = len(aligned & ref)
            tp += hits
            fp += len(aligned) - hits
            fn += len(ref) - hits
        return _f1(tp, fp, fn)

    best: tuple[float, float, int, int, int] | None = None
    for stride in strides:
        for shift in range(-stride * reference_cells, candidate_cells + 1):
            merged_f1 = micro_f1_at(merged_sets, stride, shift)
            exact_f1 = micro_f1_at(exact_sets, stride, shift)
            key = (
                merged_f1,
                exact_f1,
                -abs(shift),
            )
            if best is None or key > best[:3]:
                best = (*key, stride, shift)
    if best is None:
        raise ValueError("at least one stride is required")
    return score_grids(
        candidate,
        reference,
        stride=best[3],
        shift=best[4],
        alignment_source="truth_searched_diagnostic_only",
    )
