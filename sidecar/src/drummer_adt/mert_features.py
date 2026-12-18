"""MERT-v1-95M feature extractor for the ADT refinement (route D).

Loads the m-a-p/MERT-v1-95M music foundation model and extracts per-frame
hidden states (13 layers × T × 768 @ ~75 Hz) to condition a learned
refinement of ADTOF's frame activations.

Two practical fixes baked in:

* **weight-norm key remap.** The checkpoint stores the positional conv as
  the old `pos_conv_embed.conv.weight_g/weight_v`; transformers >= 4.x
  switched to `parametrizations.weight.original0/original1`. Without a
  remap those weights silently stay randomly-initialised, corrupting the
  features. We rename on load.
* **in-region weights.** HuggingFace is blocked here; weights come from
  ModelScope (`.models/modelscope/m-a-p/MERT-v1-95M`). Pass `model_dir`
  or set `DRUMMER_MERT_DIR`.
"""

from __future__ import annotations

import os
from pathlib import Path

import numpy as np

_DEFAULT_DIR = Path(__file__).resolve().parents[4] / ".models/modelscope/m-a-p/MERT-v1-95M"

_MODEL = None
_PROC = None
_SR = 24000


def _resolve_dir(model_dir: str | Path | None) -> str:
    d = model_dir or os.environ.get("DRUMMER_MERT_DIR") or _DEFAULT_DIR
    d = Path(d)
    if not d.exists():
        raise FileNotFoundError(
            f"MERT weights not found at {d}. Download via ModelScope:\n"
            "  python -c \"from modelscope import snapshot_download; "
            "snapshot_download('m-a-p/MERT-v1-95M', cache_dir='.models/modelscope')\""
        )
    return str(d)


def _remap_weight_norm(model, model_dir: str) -> int:
    """Load the checkpoint's old weight_norm conv into the parametrized one.

    Returns the number of tensors remapped (should be 2: g and v).
    """
    import torch

    raw = torch.load(
        os.path.join(model_dir, "pytorch_model.bin"),
        map_location="cpu",
        weights_only=False,
    )
    msd = model.state_dict()
    remap = {
        "encoder.pos_conv_embed.conv.weight_g":
            "encoder.pos_conv_embed.conv.parametrizations.weight.original0",
        "encoder.pos_conv_embed.conv.weight_v":
            "encoder.pos_conv_embed.conv.parametrizations.weight.original1",
    }
    fixed = {}
    n = 0
    for old, new in remap.items():
        if old in raw and new in msd and raw[old].shape == msd[new].shape:
            fixed[new] = raw[old]
            n += 1
    if fixed:
        model.load_state_dict(fixed, strict=False)
    return n


def load_mert(model_dir: str | Path | None = None, device: str = "cuda"):
    """Load MERT once (cached). Returns (model, processor, sample_rate)."""
    global _MODEL, _PROC
    if _MODEL is not None:
        return _MODEL, _PROC, _SR
    import torch  # noqa: F401
    from transformers import AutoModel, Wav2Vec2FeatureExtractor

    d = _resolve_dir(model_dir)
    model = AutoModel.from_pretrained(d, trust_remote_code=True)
    n = _remap_weight_norm(model, d)
    if n != 2:
        import logging

        logging.getLogger(__name__).warning(
            "MERT weight-norm remap touched %d/2 tensors — features may be degraded", n
        )
    model = model.to(device).eval()
    proc = Wav2Vec2FeatureExtractor.from_pretrained(d, trust_remote_code=True)
    _MODEL, _PROC = model, proc
    return _MODEL, _PROC, _SR


def extract_features(
    audio,
    *,
    sr: int | None = None,
    model_dir: str | Path | None = None,
    device: str = "cuda",
    layers: str = "all",
    chunk_sec: float = 30.0,
) -> np.ndarray:
    """Extract MERT hidden states for `audio`.

    Args:
        audio: float32 mono waveform (np.ndarray) or path to a wav.
        sr: sample rate of `audio` if it's an array (resampled to 24 kHz).
        layers: "all" → [13, T, 768]; "mean" → [T, 768] (layer-mean).
        chunk_sec: process in chunks to bound VRAM on long songs.

    Returns:
        np.ndarray, float32. Frame rate ~75 Hz.
    """
    import librosa
    import torch

    model, proc, msr = load_mert(model_dir, device)
    if isinstance(audio, (str, Path)):
        y, _ = librosa.load(str(audio), sr=msr, mono=True)
    else:
        y = np.asarray(audio, dtype=np.float32)
        if sr and sr != msr:
            y = librosa.resample(y, orig_sr=sr, target_sr=msr)
    y = np.asarray(y, dtype=np.float32)

    chunk = int(chunk_sec * msr)
    outs = []
    with torch.no_grad():
        for start in range(0, len(y), chunk):
            seg = y[start : start + chunk]
            if len(seg) < msr // 10:  # skip <0.1s tail
                continue
            inp = proc(seg, sampling_rate=msr, return_tensors="pt")
            hs = model(
                **{k: v.to(device) for k, v in inp.items()},
                output_hidden_states=True,
            ).hidden_states
            hs = torch.stack(hs)  # [13, 1, t, 768]
            outs.append(hs[:, 0].cpu())
    feats = torch.cat(outs, dim=1)  # [13, T, 768]
    if layers == "mean":
        feats = feats.mean(0)  # [T, 768]
    return feats.numpy().astype(np.float32)


if __name__ == "__main__":
    import argparse

    ap = argparse.ArgumentParser(description="MERT feature extraction probe")
    ap.add_argument("wav")
    ap.add_argument("--device", default="cuda")
    args = ap.parse_args()
    f = extract_features(args.wav, device=args.device)
    print(f"MERT features: shape={f.shape} dtype={f.dtype}")
