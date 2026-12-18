"""Demucs htdemucs_ft drum source separation wrapper.

Loads the pretrained Hybrid Transformer Demucs (fine-tuned) model and writes
the drum stem of an input audio file to a wav file.
"""

from __future__ import annotations

import os
from pathlib import Path

import soundfile as sf

_MODEL_CACHE: dict[str, object] = {}


def _load_track(audio_path: Path, channels: int, samplerate: int):
    """Load and normalize channel/rate shape across Demucs 4.x releases."""
    try:  # Demucs 4.0 exported this helper; 4.1 moved loading behind AudioFile.
        from demucs.separate import load_track as legacy_load_track
    except ImportError:  # pragma: no cover - branch depends on installed Demucs
        legacy_load_track = None
    if legacy_load_track is not None:
        return legacy_load_track(audio_path, channels, samplerate)
    from demucs.audio import AudioFile

    return AudioFile(audio_path).read(
        streams=0,
        samplerate=samplerate,
        channels=channels,
    )


def _pick_device() -> str:
    import torch

    if torch.backends.mps.is_available():
        return "mps"
    if torch.cuda.is_available():
        return "cuda"
    return "cpu"


def _load_model(model_name: str = "htdemucs_ft"):
    if model_name in _MODEL_CACHE:
        return _MODEL_CACHE[model_name]
    from demucs.pretrained import get_model

    model = get_model(model_name)
    model.eval()
    _MODEL_CACHE[model_name] = model
    return model


def select_demucs_config(device: str, model_name: str | None = None) -> tuple[str, int]:
    """Pick Demucs model and shift count tuned for compute device.

    On CPU-only Desktop setups, the 4-bag `htdemucs_ft` ensemble with shift
    averaging takes 8x longer (20+ min per song); single-model `htdemucs` with
    `shifts=0` cuts CPU separation time drastically while keeping clean drum
    stems. GPU/MPS runs keep `htdemucs_ft` + `shifts=1`.
    """
    env_model = os.environ.get("DRUMMER_DEMUCS_MODEL", "").strip()
    if model_name:
        resolved = model_name
    elif env_model:
        resolved = env_model
    elif device == "cpu":
        resolved = "htdemucs"
    else:
        resolved = "htdemucs_ft"
    shifts = 0 if device == "cpu" else 1
    return resolved, shifts


def separate_drums(
    audio_path: str | Path,
    output_path: str | Path,
    *,
    model_name: str | None = None,
    device: str | None = None,
) -> Path:
    """Run Demucs on ``audio_path`` and write only the drum stem to ``output_path``.

    Returns the absolute path to the written wav file.
    """

    audio_path = Path(audio_path).resolve()
    output_path = Path(output_path).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    device = device or _pick_device()
    resolved_model, shifts = select_demucs_config(device, model_name)
    model = _load_model(resolved_model)

    # Demucs prefers float32 on CPU/MPS; mps + bag-of-models can be flaky.
    # Try requested device first, fall back to CPU on numerical errors.
    candidate_devices: list[str] = [device]
    if device != "cpu":
        candidate_devices.append("cpu")

    wav = _load_track(audio_path, model.audio_channels, model.samplerate)
    ref = wav.mean(0)
    wav = (wav - ref.mean()) / ref.std()

    last_error: Exception | None = None
    from demucs.apply import apply_model

    for dev in candidate_devices:
        try:
            sources = apply_model(
                model,
                wav[None],
                device=dev,
                shifts=shifts if dev == device else 0,
                split=True,
                overlap=0.25,
                progress=False,
                num_workers=0,
            )[0]
            break
        except Exception as exc:  # noqa: BLE001 — fall back across backends
            last_error = exc
            print(f"  Demucs on {dev!r} failed ({exc}); falling back…")
    else:
        raise RuntimeError(f"Demucs failed on all devices") from last_error

    sources = sources * ref.std() + ref.mean()

    drums_idx = model.sources.index("drums")
    drums = sources[drums_idx].cpu().numpy()  # (channels, samples)
    sr = model.samplerate

    # soundfile expects (samples, channels)
    if drums.ndim == 1:
        data = drums
    else:
        data = drums.T

    # Atomic write: render to a temp file in the same dir, then os.replace
    # into place. Guarantees that `drums.wav` only ever exists in its
    # complete form — a SIGKILL/OOM mid-encode leaves the .tmp behind, not
    # a truncated drums.wav that the content-addressed cache would happily
    # reuse forever. os.replace is atomic on POSIX and Windows.
    tmp_path = output_path.with_name(output_path.name + ".tmp")
    try:
        sf.write(str(tmp_path), data, sr, format="WAV", subtype="PCM_16")
        os.replace(tmp_path, output_path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
    return output_path


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Run Demucs htdemucs_ft and dump drums.wav")
    parser.add_argument("audio", help="input audio file")
    parser.add_argument("output", help="output drums wav path")
    parser.add_argument("--device", default=None, help="cpu | mps | cuda")
    args = parser.parse_args()

    out = separate_drums(args.audio, args.output, device=args.device)
    print(f"wrote {out}")
