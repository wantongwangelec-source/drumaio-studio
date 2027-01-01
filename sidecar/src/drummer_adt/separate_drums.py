"""Demucs htdemucs_ft drum source separation wrapper.

Loads the pretrained Hybrid Transformer Demucs (fine-tuned) model and writes
the drum stem of an input audio file to a wav file.

Memory: Demucs' own ``split=True`` bounds *per-segment* device memory, but the
decoded song and a full 4-stem output per bag member stay alive for the whole
call. A 10 minute song therefore peaks at several GB, and on an Apple Silicon Mac
(where "device" memory *is* system memory) the OS kills the backend outright —
no Python ``except`` ever runs. ``separate_drums`` forecasts that peak first and,
when it would crowd the machine, separates overlapping chunks and cross-fades
them instead.
"""

from __future__ import annotations

import os
import platform
import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf

_MODEL_CACHE: dict[str, object] = {}

# How long a chunk is when separation has to be memory-bounded, and how much
# neighbouring chunks overlap (cross-faded, so no seam ever lands on a hard cut).
CHUNK_SECONDS = 60.0
CHUNK_OVERLAP_SECONDS = 1.0
# Chunk when the forecast peak would take more than this share of the memory that
# is free right now. Below it the common case stays a single fast pass.
CHUNK_FREE_MEMORY_RATIO = 0.6

# Reading the machine's memory touches the OS; once per process is plenty.
_MEMORY_CACHE: dict[str, tuple[int, int] | None] = {}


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


def _cpu_thread_limit(cpu_count: int | None = None) -> int:
    """Cap CPU threads for background separation so audio/UI stay responsive."""
    raw = os.environ.get("DRUMAIO_CPU_THREADS", "").strip()
    if raw:
        try:
            return max(1, int(raw))
        except ValueError:
            pass
    logical = cpu_count if cpu_count is not None else (os.cpu_count() or 1)
    return max(1, min(8, logical // 2))


def _apply_cpu_thread_cap() -> None:
    try:
        import torch

        if hasattr(torch, "set_num_threads"):
            torch.set_num_threads(_cpu_thread_limit())
    except Exception:
        pass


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


# ---------------------------------------------------------------- memory forecast

def _memory_bytes_linux() -> tuple[int, int] | None:
    try:
        info = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            key, _, value = line.partition(":")
            info[key.strip()] = int(value.strip().split()[0]) * 1024
        # MemAvailable is what the kernel can hand out without swapping; MemFree is not.
        return info["MemTotal"], info.get("MemAvailable", info["MemFree"])
    except (OSError, KeyError, ValueError, IndexError):
        return None


def _memory_bytes_darwin() -> tuple[int, int] | None:
    try:
        total = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True).strip())
        # Ask for the page size rather than assume 4096, so the forecast is never off by a
        # constant factor on a future Mac.
        page_size = int(subprocess.check_output(["sysctl", "-n", "hw.pagesize"], text=True).strip())
        pages: dict[str, int] = {}
        for line in subprocess.check_output(["vm_stat"], text=True).splitlines():
            key, _, value = line.partition(":")
            value = value.strip().rstrip(".")
            if value.isdigit():
                pages[key.strip()] = int(value)
        # Free + inactive + speculative is what macOS can reclaim without swapping out
        # the apps the user is actually using.
        free = sum(pages.get(k, 0) for k in ("Pages free", "Pages inactive", "Pages speculative"))
        return total, free * page_size
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def _memory_bytes_windows() -> tuple[int, int] | None:
    try:
        import ctypes

        class MemoryStatusEx(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong),
                ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        status = MemoryStatusEx()
        status.dwLength = ctypes.sizeof(MemoryStatusEx)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            return None
        return status.ullTotalPhys, status.ullAvailPhys
    except Exception:
        return None


def machine_memory() -> tuple[int | None, int | None]:
    """(total, available) physical memory in bytes; either may be None if unknown."""
    if "memory" not in _MEMORY_CACHE:
        reader = {
            "darwin": _memory_bytes_darwin,
            "linux": _memory_bytes_linux,
            "windows": _memory_bytes_windows,
        }.get(platform.system().lower())
        _MEMORY_CACHE["memory"] = reader() if reader else None
    return _MEMORY_CACHE["memory"] or (None, None)


def _peak_rss_darwin() -> int | None:
    try:
        import resource

        # ru_maxrss is in bytes on macOS.
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    except Exception:
        return None


def _peak_rss_linux() -> int | None:
    try:
        for line in Path("/proc/self/status").read_text().splitlines():
            if line.startswith("VmHWM:"):
                return int(line.split()[1]) * 1024
    except (OSError, ValueError, IndexError):
        pass
    try:
        import resource

        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024  # kB on Linux
    except Exception:
        return None


def _peak_rss_windows() -> int | None:
    try:
        import ctypes
        from ctypes import wintypes

        class ProcessMemoryCounters(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
                (name, ctypes.c_size_t) for name in (
                    "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage",
                    "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage")]

        counters = ProcessMemoryCounters()
        counters.cb = ctypes.sizeof(counters)
        # GetCurrentProcess returns a HANDLE (pointer-sized); without restype ctypes truncates
        # it to 32 bits and the call fails.
        kernel32 = ctypes.windll.kernel32
        kernel32.GetCurrentProcess.restype = wintypes.HANDLE
        psapi = ctypes.windll.psapi
        psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessMemoryCounters), wintypes.DWORD]
        if not psapi.GetProcessMemoryInfo(kernel32.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
            return None
        return counters.PeakWorkingSetSize
    except Exception:
        return None


def peak_rss_bytes() -> int | None:
    """High-water mark of this process's resident memory, or None if the OS will not say."""
    reader = {
        "darwin": _peak_rss_darwin,
        "linux": _peak_rss_linux,
        "windows": _peak_rss_windows,
    }.get(platform.system().lower())
    try:
        return reader() if reader else None
    except Exception:
        return None


def estimate_peak_bytes(*, seconds: float, samplerate: int, channels: int, stems: int, shifts: bool = True) -> int:
    """Bytes Demucs 4.1 keeps alive at the peak for a song of ``seconds`` (float32).

    ``mix`` on the host (one track) plus, per model, all ``stems`` outputs materialised at
    once for: the running bag estimate, the current sub-model's output, and — while shifts
    are averaged — one more full output. Read off ``demucs.apply.apply_model`` in 4.1.0.
    """
    one_track = max(1, int(seconds)) * samplerate * channels * 4
    return one_track * (1 + (3 if shifts else 2) * stems)


def should_chunk(
    *,
    seconds: float,
    samplerate: int,
    channels: int,
    stems: int,
    available_bytes: int | None,
    shifts: bool = True,
) -> bool:
    """Whether the whole-song peak would crowd the machine.

    Unknown memory never chunks: a missing number must not slow the common case down.
    On Apple Silicon MPS shares system memory, so one rule covers CPU, MPS and CUDA alike
    (the mix and every output come back to host RAM in all three cases).
    """
    if not available_bytes:
        return False
    peak = estimate_peak_bytes(seconds=seconds, samplerate=samplerate, channels=channels, stems=stems, shifts=shifts)
    return peak > CHUNK_FREE_MEMORY_RATIO * available_bytes


# ------------------------------------------------------------------- separation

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


def _apply(apply_model, model, mix, *, device: str, shifts: int):
    return apply_model(
        model, mix[None], device=device, shifts=shifts, split=True, overlap=0.25,
        progress=False, num_workers=0,
    )[0]


def _crossfade(left, right, overlap: int):
    """Join ``left`` and ``right`` along time; their last/first ``overlap`` samples are
    the same moment of the song and are blended with a linear ramp."""
    import torch

    overlap = min(overlap, left.shape[-1], right.shape[-1])
    if overlap <= 0:
        return torch.cat([left, right], dim=-1)
    ramp = torch.linspace(0.0, 1.0, overlap, dtype=left.dtype, device=left.device)
    shape = (1,) * (left.ndim - 1) + (overlap,)
    ramp = ramp.reshape(shape)
    seam = left[..., left.shape[-1] - overlap:] * (1 - ramp) + right[..., :overlap] * ramp
    return torch.cat([left[..., : left.shape[-1] - overlap], seam, right[..., overlap:]], dim=-1)


def _chunk_starts(total: int, chunk: int, overlap: int) -> list[int]:
    """Start offsets so that consecutive chunks overlap by ``overlap`` and the last chunk
    ends exactly at ``total`` (it is pulled back rather than cut short, so the tail of the
    song gets the same model context as everything else)."""
    step = chunk - overlap
    if total <= chunk:
        return [0]
    starts = list(range(0, total - chunk, step)) + [total - chunk]
    return starts


def _separate_in_chunks(apply_model, model, wav, *, device: str, shifts: int, samplerate: int):
    """Separate ``wav`` in overlapping time chunks and cross-fade the seams.

    Each ``apply_model`` call sees one chunk, so the peak is bounded by the chunk length
    rather than the song length. The requested device and shift count are kept on every
    chunk: chunking trades time, not separation quality.
    """
    total = wav.shape[-1]
    chunk = max(1, int(CHUNK_SECONDS * samplerate))
    overlap = max(1, int(CHUNK_OVERLAP_SECONDS * samplerate))
    if overlap >= chunk:
        overlap = chunk // 4
    starts = _chunk_starts(total, chunk, overlap)
    result = None
    for index, start in enumerate(starts):
        out = _apply(apply_model, model, wav[..., start:start + chunk], device=device, shifts=shifts)
        if result is None:
            result = out
            continue
        # How much of this chunk the result already covers. That is `overlap` for a chunk
        # on the regular step and more for a final chunk pulled back to end exactly at the
        # end of the song; either way the seam is the rest of the chunk's length.
        seam = result.shape[-1] - start
        result = _crossfade(result, out, seam)
    if len(starts) > 1:
        print(f"  memory-safe mode: separated in {len(starts)} overlapping chunks of {CHUNK_SECONDS:g}s")
    return result


def separate_drums(
    audio_path: str | Path,
    output_path: str | Path,
    *,
    model_name: str | None = None,
    device: str | None = None,
    safe: bool = False,
    no_drums_output_path: str | Path | None = None,
) -> Path:
    """Run Demucs on ``audio_path`` and write the drum stem to ``output_path``.

    When ``no_drums_output_path`` is provided, also writes the sum of all
    non-drum stems (``bass + other + vocals``) atomically in the same pass —
    zero extra model inference.

    ``safe=True`` forces chunked separation regardless of the memory forecast; the shell
    restarts a job this way after the OS killed the backend for running out of memory.

    Returns the absolute path to the written drum stem wav file.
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
    ref_mean = ref.mean()
    ref_std = ref.std()
    wav = (wav - ref_mean) / ref_std if ref_std > 0 else wav - ref_mean

    samplerate = model.samplerate
    _total, available = machine_memory()
    chunked = safe or should_chunk(
        seconds=wav.shape[-1] / samplerate,
        samplerate=samplerate,
        channels=model.audio_channels,
        stems=len(model.sources),
        available_bytes=available,
        shifts=shifts > 0,
    )

    last_error: Exception | None = None
    from demucs.apply import apply_model

    for dev in candidate_devices:
        try:
            dev_shifts = shifts if dev == device else 0
            if chunked:
                sources = _separate_in_chunks(apply_model, model, wav, device=dev, shifts=dev_shifts, samplerate=samplerate)
            else:
                sources = _apply(apply_model, model, wav, device=dev, shifts=dev_shifts)
            break
        except Exception as exc:  # noqa: BLE001 — fall back across backends
            last_error = exc
            print(f"  Demucs on {dev!r} failed ({exc}); falling back…")
    else:
        raise RuntimeError(f"Demucs failed on all devices") from last_error

    sources = sources * ref_std + ref_mean if ref_std > 0 else sources + ref_mean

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
    def _write_atomic_wav(target: Path, arr) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        out_arr = arr if arr.ndim == 1 else arr.T
        tmp_path = target.with_name(target.name + ".tmp")
        try:
            sf.write(str(tmp_path), out_arr, sr, format="WAV", subtype="PCM_16")
            os.replace(tmp_path, target)
        finally:
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)

    _write_atomic_wav(output_path, drums)

    if no_drums_output_path is not None:
        no_drums_target = Path(no_drums_output_path).resolve()
        other_indices = [i for i in range(len(model.sources)) if i != drums_idx]
        if other_indices:
            no_drums_tensor = sources[other_indices[0]]
            for idx in other_indices[1:]:
                no_drums_tensor = no_drums_tensor + sources[idx]
            no_drums_np = no_drums_tensor.cpu().numpy()
            _write_atomic_wav(no_drums_target, no_drums_np)

    return output_path


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Run Demucs htdemucs_ft and dump drums.wav")
    parser.add_argument("audio", help="input audio file")
    parser.add_argument("output", help="output drums wav path")
    parser.add_argument("--no-drums-output", default=None, help="optional output no_drums wav path")
    parser.add_argument("--device", default=None, help="cpu | mps | cuda")
    parser.add_argument("--safe", action="store_true", help="force memory-safe chunked separation")
    args = parser.parse_args()

    resolved_device = args.device or _pick_device()
    if resolved_device == "cpu":
        _apply_cpu_thread_cap()

    out = separate_drums(
        args.audio,
        args.output,
        device=resolved_device,
        safe=args.safe,
        no_drums_output_path=args.no_drums_output,
    )
    print(f"wrote {out}")
