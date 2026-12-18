"""Compare an OMR candidate with independent score annotations at exact times.

The reference JSON maps one-based bar numbers to lists of {"q": "1/3",
"drum": "Kick"} entries. It can cover the full score or a held-out sample.
"""

import argparse
from fractions import Fraction
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from score_formats import events_in_bar
from studio.meter import bar_meters, grid_stride
from studio.notation_data import stored_bar_tuplets
from studio_score_export import GM_PITCH


def compare(candidate, reference):
    total = candidate["total"]
    meters = bar_meters(candidate, total)
    stride = candidate.get("cellsPerBar") or grid_stride(meters)
    bars = candidate.get("bars") or []
    data = {**candidate, "meters": meters,
            "bars": [{**(bars[i] if i < len(bars) else {}), "tuplets": stored_bar_tuplets(candidate, i)}
                     for i in range(total)]}
    expected = {int(bar): {(e["drum"], Fraction(e["q"])) for e in notes}
                for bar, notes in reference.items()}
    if not expected or min(expected) < 1:
        raise ValueError("Provide at least one reference measure with a positive bar number")
    if len(expected) == max(expected):
        expected.update({bar: set() for bar in range(max(expected) + 1, total + 1)})

    drum_names = {pitch: drum for drum, pitch in GM_PITCH.items()}
    tp = fp = fn = 0
    for bar, truth in expected.items():
        notes = events_in_bar(data, bar - 1, stride) if bar <= total else []
        hits = {(drum_names[e["pitch"]], e["q"]) for e in notes}
        tp += len(hits & truth)
        fp += len(hits - truth)
        fn += len(truth - hits)
    denominator = 2 * tp + fp + fn
    return {"bars": len(expected), "tp": tp, "fp": fp, "fn": fn,
            "precision": tp / (tp + fp) if tp + fp else None,
            "recall": tp / (tp + fn) if tp + fn else None,
            "f1": 2 * tp / denominator if denominator else 1.0}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("reference", type=Path)
    args = parser.parse_args()
    candidate = json.loads(args.candidate.read_text(encoding="utf-8"))
    reference = json.loads(args.reference.read_text(encoding="utf-8"))
    print(json.dumps(compare(candidate, reference), indent=2))


if __name__ == "__main__":
    main()
