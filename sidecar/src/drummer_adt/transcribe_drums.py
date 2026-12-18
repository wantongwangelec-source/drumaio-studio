"""ADTOF-pytorch drum transcription wrapper.

Runs the Frame-RNN model on a drum-stem wav and emits a MIDI file. The MIDI uses
General MIDI drum pitches:

    35 = Kick (BD)
    38 = Snare (SD)
    42 = Hi-Hat Closed (HH)
    47 = Tom (TT)
    49 = Crash + Ride (CY+RD)

The model has 5 output heads with per-class peak-picking thresholds. ADTOF's
defaults are tuned for class-balanced F1 on its training distribution. For pop
songs with very dense Hi-Hat patterns (e.g. Van Halen "Jump") the default Hat
threshold (0.22) gives low recall — we lower it to 0.15 by default, trading
some precision for the ~16th-note hat lines that dominate those songs.

LABELS_5 order from upstream: [35, 38, 47, 42, 49]
                              [Kick, Snare, Tom, Hat, Crash]
"""

from __future__ import annotations

from pathlib import Path
from typing import Sequence

try:
    from adtof_pytorch import FRAME_RNN_THRESHOLDS as _UPSTREAM_THRESHOLDS
except ImportError:
    _UPSTREAM_THRESHOLDS = [0.22, 0.24, 0.32, 0.22, 0.30]

# Per-class thresholds (LABELS_5 order: [Kick, Snare, Tom, Hat, Crash]).
# Upstream defaults: [0.22, 0.24, 0.32, 0.22, 0.30].
#
# Tuning history:
#   * Hat 0.22 -> 0.15: boosted recall on dense 16th hi-hat (Jump
#     Hat recall 0.38 -> 0.53).
#   * Kick 0.22 -> 0.12 was tested on Rumbling: detected 430 kicks
#     vs 420 ref, but global alignment offset was the real F1
#     bottleneck. Reverted then.
#
# 2026-05-26 "ghost-friendly" pass: per user directive "treat ghost
# and grace notes as normal notes, don't try to identify them
# separately". Lowering Snare threshold catches the quiet ghost-note
# onsets the model was missing (21Guns Snare 68 FNs ≈ 27 of them
# correspond to reference cells marked as CELL_GRACE = 3). The peak-
# picking still uses local-max suppression so this doesn't dump
# spurious neighbour-frames. Same logic for Kick down-tuning since
# soft kicks behave similarly.
#
# These thresholds are intentionally aggressive on recall. Layer-A/B
# cleanup downstream (see cleanup.py) handles the precision side.
TUNED_THRESHOLDS: list[float] = list(_UPSTREAM_THRESHOLDS)
TUNED_THRESHOLDS[0] = 0.15  # Kick (was 0.22)
TUNED_THRESHOLDS[1] = 0.12  # Snare (was 0.24) — captures ghost onsets
TUNED_THRESHOLDS[3] = 0.15  # Hat  (was 0.22)


def _pick_device() -> str:
    # ADTOF-pytorch only checks for "cuda" or "cpu"; MPS triggers code paths
    # that allocate CUDA-only tensors. Stick to CPU on Apple Silicon — model is
    # small (~30MB) and fast enough for an MVP.
    import torch

    if torch.cuda.is_available():
        return "cuda"
    return "cpu"


def transcribe_drum_stem(
    drums_wav: str | Path,
    midi_out: str | Path,
    *,
    device: str | None = None,
    thresholds: Sequence[float] | None = TUNED_THRESHOLDS,
) -> Path:
    """Transcribe ``drums_wav`` (drum-only stem) to ``midi_out``.

    Args:
        thresholds: per-class peak-picking thresholds in LABELS_5 order
            [Kick, Snare, Tom, Hat, Crash]. Pass None to use the upstream
            default. By default uses the locally tuned values that lower the
            Hat threshold for higher recall on dense hat patterns.
    """

    drums_wav = Path(drums_wav).resolve()
    midi_out = Path(midi_out).resolve()
    midi_out.parent.mkdir(parents=True, exist_ok=True)

    device = device or _pick_device()
    kwargs: dict = {"device": device}
    if thresholds is not None:
        kwargs["thresholds"] = list(thresholds)
    ft = _finetuned_weights()
    if ft:
        kwargs["weights"] = ft
    from adtof_pytorch import transcribe_to_midi

    out = transcribe_to_midi(str(drums_wav), str(midi_out), **kwargs)
    return Path(out).resolve()


def _finetuned_weights() -> "str | None":
    """Prefer human-annotation fine-tuned ADTOF weights when present (only written
    once they beat the pretrained baseline). Override via DRUMMER_ADT_FINETUNED."""
    import os

    env = os.environ.get("DRUMMER_ADT_FINETUNED")
    if env and Path(env).exists():
        return env
    cand = Path(__file__).resolve().parents[4] / ".cache" / "adtof_finetuned.pt"
    return str(cand) if cand.exists() else None


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Transcribe drum stem to MIDI via ADTOF")
    parser.add_argument("drums_wav")
    parser.add_argument("midi_out")
    parser.add_argument("--device", default=None)
    args = parser.parse_args()

    out = transcribe_drum_stem(args.drums_wav, args.midi_out, device=args.device)
    print(f"wrote {out}")
