"""Export the CURRENT edited score as GM drum MIDI.

The standalone editor page (served when the built SPA is missing) downloads through this module.
Timing is produced by :mod:`score_formats`, the same exact converter the unified ``/api/convert``
route uses, so both routes obey one set of rules:

* every bar states its stored ``[beats, denominator]`` meter and is laid out by its real length,
  so 6/8 is written as 6/8 — never as the same-length 3/4, nor as 6/4;
* tuplet positions stay exact rational ticks;
* data MIDI cannot carry (grace notation, a tick division over the format limit) is refused with
  ``ValueError`` rather than silently approximated.

The unedited imported or recognized grid is only a fallback when no annotation exists.
"""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def midi_payload(name: str, root: Path | None = None) -> bytes:
    """The MIDI bytes of a stored score, exactly as ``/api/convert?format=mid`` produces them."""
    from score_formats import midi_bytes, refuse_lossy
    from studio_score_export import load_score

    song_dir = (root or ROOT) / "music" / name
    data, bpm, ts, cpb = load_score(song_dir)
    refuse_lossy(data, song_dir, "mid")
    return midi_bytes(data, bpm, ts, cpb)


def export_midi(name: str, out_path: Path | None = None, root: Path | None = None) -> Path:
    out = out_path or ((root or ROOT) / "music" / name / f"{name}.mid")
    # Render first, write last: a refused conversion must not leave a partial file behind.
    out.write_bytes(midi_payload(name, root))
    return out


if __name__ == "__main__":
    import sys
    if len(sys.argv) < 2:
        sys.exit("usage: python scripts/export_midi.py <song>")
    song = sys.argv[1]
    p = export_midi(song)
    print(f"wrote {p}")
