"""Guitar Pro 5 export for the standalone editor page (via pyguitarpro).

Writes a native .gp5 drum track — Guitar Pro 8 opens it directly as a percussion score with
per-drum notation, no MIDI-import remapping needed.

Positions come from :mod:`score_formats`, the same exact converter the unified ``/api/convert``
route uses, so both routes obey one set of rules:

* every bar states its stored ``[beats, denominator]`` meter — 6/8 stays 6/8;
* a tuplet is written as a real tuplet at its exact position, never rounded onto a 32nd grid;
* a position GP5 cannot carry without rounding raises ``ValueError`` instead of being approximated.

GM drum map: Kick 36, Snare 38, HH-C 42, HH-O 46, Crash1 49, Crash2 57,
Ride 51, Tom1 50, Tom2 47, Tom3 43, China 52.
"""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

GP5_VERSION = (5, 1, 0)


def gp5_payload(name: str, root: Path | None = None) -> bytes:
    """The .gp5 bytes of a stored score, exactly as ``/api/convert?format=gp5`` produces them."""
    import io

    import guitarpro as gp

    from score_formats import build_gp, refuse_lossy
    from studio_score_export import load_score

    # GP5 stores text in a legacy 8-bit charset. Refuse a title it cannot carry instead of
    # letting the writer fail half way or silently replacing the characters.
    title = name.encode("cp1252", "strict").decode("cp1252")
    song_dir = (root or ROOT) / "music" / name
    data, bpm, ts, cpb = load_score(song_dir)
    refuse_lossy(data, song_dir, "gp5")
    song = build_gp(data, bpm, ts, cpb, title)
    out = io.BytesIO()
    gp.write(song, out, version=GP5_VERSION)
    return out.getvalue()


def export_gp5(name: str, out_path: Path | None = None, root: Path | None = None) -> Path:
    out = out_path or ((root or ROOT) / "music" / name / f"{name}.gp5")
    # Render first, write last: a refused conversion must not leave a partial file behind.
    out.write_bytes(gp5_payload(name, root))
    return out


if __name__ == "__main__":
    import sys
    if len(sys.argv) < 2:
        sys.exit("usage: python scripts/export_gp5.py <song>")
    p = export_gp5(sys.argv[1])
    print(f"wrote {p}")
