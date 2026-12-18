"""MT3 (mr_mt3 backend) drum transcription wrapper.

Drop-in replacement for `transcribe_drums.transcribe_drum_stem` that uses
the `mt3-infer` package's MR-MT3 backend (Magenta MT3 + multi-resolution
T5 decoder, ~85M params, Apache 2.0).

MT3 outputs full GM drum-kit pitches with per-note velocities, e.g.:

    35 = Kick                36 = Kick (alt)
    38 = Snare               40 = Snare rim
    41 = Tom Low             43 = Tom Mid-Low
    42 = Hi-Hat Closed       46 = Hi-Hat Open       44 = Hi-Hat Pedal
    47 = Tom Mid             48 = Tom Mid-High      50 = Tom High
    49 = Crash 1             57 = Crash 2
    51 = Ride                53 = Ride Bell         52 = China
    55 = Splash

This is ~14 distinct drum classes vs ADTOF's 5. We skip the HH disambiguation
pass in the pipeline because MT3 emits 42/46 directly.

## Platform requirement: CUDA only

MT3 is an autoregressive T5 decoder. Per-token throughput is dominated by
small-op scheduling, which CUDA tensor cores handle well but Apple MPS and
x86 CPU do not. Measured baselines:

    NVIDIA A100   : 57× realtime   (advertised)
    NVIDIA 3060   : 5-10× realtime (predicted; verify on Windows)
    Apple M-CPU   : 0.06× realtime (16× SLOWER than realtime — unusable)
    Apple MPS     : 0.05× realtime (slower than CPU; small-op overhead)

We refuse to run on non-CUDA devices by default. Override with
`DRUMMER_MT3_ALLOW_CPU=1` for offline batch experiments only — expect a
3-minute song to take 45+ minutes and ~15 GB RAM.

See `openspec/changes/add-stronger-adt-model/proposal.md` for the full
spike notes.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

log = logging.getLogger(__name__)


def _pick_device() -> str:
    """Return 'cuda' if available, else raise unless DRUMMER_MT3_ALLOW_CPU=1.

    MPS is explicitly NOT used — empirically slower than CPU for MT3, and
    we don't want users to silently land on the slowest backend.
    """
    import torch

    if torch.cuda.is_available():
        return "cuda"

    if os.environ.get("DRUMMER_MT3_ALLOW_CPU", "0") == "1":
        log.warning(
            "MT3: CUDA unavailable; falling back to CPU because "
            "DRUMMER_MT3_ALLOW_CPU=1. Expect ~16x slower than realtime."
        )
        return "cpu"

    raise RuntimeError(
        "MT3 requires a CUDA GPU. No CUDA device available on this host.\n"
        "  • On macOS / Linux without NVIDIA: use `transcriber=adtof` instead.\n"
        "  • To override and run on CPU anyway (45+ min per 3-min song),\n"
        "    set DRUMMER_MT3_ALLOW_CPU=1.\n"
        "See docs/WINDOWS-SETUP.md for the supported Windows + RTX setup."
    )


def is_available() -> bool:
    """Quick check the server can use to gate the option in /health."""
    try:
        import torch

        return bool(torch.cuda.is_available())
    except Exception:
        return False


def transcribe_drum_stem(
    drums_wav: str | Path,
    midi_out: str | Path,
    *,
    device: str | None = None,
    model: str = "mr_mt3",
) -> Path:
    """Transcribe ``drums_wav`` (drum-only stem) to ``midi_out`` via MT3.

    Args:
        drums_wav: Path to drum-stem WAV (Demucs output).
        midi_out: Output MIDI path.
        device: Override device picker. Default: auto (CUDA only).
        model: mt3-infer model id. Default 'mr_mt3' (fastest CUDA path).
            Other valid: 'mt3_pytorch' (slower, official baseline),
            'yourmt3' (multi-task; has cache_position bug on tf 4.57).

    Returns:
        Absolute path to the written MIDI file.
    """
    # Experiment hook: YourMT3 is trained on full mixes (multi-instrument).
    # Feeding it the isolated Demucs drum stem is out-of-distribution. Set
    # DRUMMER_MT3_AUDIO=<path> to transcribe that file (e.g. the full mix)
    # instead, while the rest of the pipeline (beats, quantize) is unchanged.
    _override_audio = os.environ.get("DRUMMER_MT3_AUDIO")
    if _override_audio:
        drums_wav = Path(_override_audio).resolve()
    else:
        drums_wav = Path(drums_wav).resolve()
    midi_out = Path(midi_out).resolve()
    midi_out.parent.mkdir(parents=True, exist_ok=True)

    if device is None:
        device = _pick_device()

    # Lazy imports — these pull in transformers/torch, slow to load.
    import librosa
    import numpy as np
    from mt3_infer import transcribe as mt3_transcribe

    # YourMT3's bundled multi-T5 decoder omits `cache_position` on its
    # full-sequence self-attention, which transformers>=4.57 made
    # load-bearing. Install the compatibility shim before inference.
    # No-op for the mr_mt3 path (it already supplies cache_position).
    if model.startswith("yourmt3"):
        from .mt3_t5_compat import apply as _apply_t5_compat

        _apply_t5_compat()

    log.info("MT3[%s] loading audio %s", model, drums_wav.name)
    # MT3 expects 16 kHz mono float32 in [-1, 1].
    samples, _sr = librosa.load(str(drums_wav), sr=16000, mono=True)
    samples = np.asarray(samples, dtype=np.float32)

    log.info(
        "MT3[%s] inferring on %s (%.1fs of audio, device=%s)",
        model, drums_wav.name, len(samples) / 16000.0, device,
    )
    midi = mt3_transcribe(samples, model=model, sr=16000, device=device)
    midi.save(str(midi_out))
    log.info("MT3[%s] wrote %s", model, midi_out)
    return midi_out


if __name__ == "__main__":
    import argparse

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    parser = argparse.ArgumentParser(description="Transcribe drum stem to MIDI via MT3")
    parser.add_argument("drums_wav")
    parser.add_argument("midi_out")
    parser.add_argument("--device", default=None, help="cuda | cpu | mps (default: auto)")
    parser.add_argument(
        "--model",
        default="mr_mt3",
        choices=["mr_mt3", "mt3_pytorch", "yourmt3"],
        help="mt3-infer backend id (default: mr_mt3)",
    )
    args = parser.parse_args()

    out = transcribe_drum_stem(
        args.drums_wav,
        args.midi_out,
        device=args.device,
        model=args.model,
    )
    print(f"wrote {out}")
