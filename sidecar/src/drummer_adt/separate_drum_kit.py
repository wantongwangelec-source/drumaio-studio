"""Jarredou MDX23C-DrumSep wrapper — splits a drum stem into 6 sub-stems.

Output stems (file paths returned in same order):
    kick, snare, toms, hh, ride, crash

This sits on top of `audio_separator` (UVR-based pip package). The model
weights (~438 MB) auto-download to ~/.cache/audio-separator-models on first
use. Inference takes ~2-3 min per 5-minute song on Apple Silicon (CoreML).
"""

from __future__ import annotations

import logging
from pathlib import Path


JARREDOU_MODEL = "MDX23C-DrumSep-aufr33-jarredou.ckpt"
STEM_LABELS: list[str] = ["kick", "snare", "toms", "hh", "ride", "crash"]


def _load_separator(output_dir: Path) -> "Separator":
    from audio_separator.separator import Separator

    output_dir.mkdir(parents=True, exist_ok=True)
    sep = Separator(output_dir=str(output_dir), log_level=logging.WARNING)
    sep.load_model(model_filename=JARREDOU_MODEL)
    return sep


def separate_drum_kit(
    drums_wav: str | Path,
    output_dir: str | Path,
) -> dict[str, Path]:
    """Run Jarredou MDX23C drum separation on `drums_wav`.

    Returns a dict mapping stem label -> wav path.
    """
    drums_wav = Path(drums_wav).resolve()
    output_dir = Path(output_dir).resolve()

    sep = _load_separator(output_dir)
    out_files = sep.separate(str(drums_wav))

    # audio-separator returns filenames with stem name in parentheses, e.g.
    # "drums_(kick)_MDX23C-DrumSep-aufr33-jarredou.wav". Map them back to labels.
    mapping: dict[str, Path] = {}
    for label in STEM_LABELS:
        match = next(
            (f for f in out_files if f"({label})" in f),
            None,
        )
        if match is None:
            raise RuntimeError(f"Jarredou output missing stem '{label}' (got: {out_files})")
        mapping[label] = (output_dir / match).resolve()
    return mapping


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Run Jarredou MDX23C drum kit separation")
    parser.add_argument("drums_wav", help="input drum stem wav (typically Demucs output)")
    parser.add_argument("output_dir", help="directory to write 6 sub-stem wavs")
    args = parser.parse_args()
    mapping = separate_drum_kit(args.drums_wav, args.output_dir)
    for k, v in mapping.items():
        print(f"  {k}: {v}")
