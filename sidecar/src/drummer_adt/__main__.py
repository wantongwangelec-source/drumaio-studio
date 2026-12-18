"""drummer-adt CLI entrypoint with one-shot and daemon modes.

Daemon mode protocol (line-buffered NDJSON):

  in:  {"id": "<uuid>", "op": "transcribe", "params": {"audio": "...", "transcriber": "auto"}}
       {"id": "<uuid>", "op": "cancel", "params": {"target": "<other-uuid>"}}
       {"id": "<uuid>", "op": "health"}
       {"id": "<uuid>", "op": "shutdown"}
  out: {"event": "ready", ...}                                                  (once at startup)
       {"id": "...", "event": "progress", "phase": "...", "progress": 0..1}
       {"id": "...", "event": "done", "result": {...}}
       {"id": "...", "event": "error", "code": "...", "message": "..."}

Stdout is reserved for NDJSON. All `print()` from pipeline modules is rerouted to
stderr so it cannot corrupt the protocol.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import tempfile
import threading
import time
import traceback
import uuid
from pathlib import Path
from typing import Any

_STDOUT_FD = os.dup(1)
sys.stdout = sys.stderr  # any print() in dependencies now goes to stderr

logging.basicConfig(
    stream=sys.stderr,
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
log = logging.getLogger("drummer_adt")


def _wire_bundled_model_dirs() -> None:
    """If DRUMMER_ADT_MODELS is set, point the model libraries at that dir.

    The bundled tree is laid out as:
        $DRUMMER_ADT_MODELS/torch/         → TORCH_HOME (Demucs / beat_this)
        $DRUMMER_ADT_MODELS/audio_separator/  → audio-separator model cache
        $DRUMMER_ADT_MODELS/adtof/         → ADTOF weights
        $DRUMMER_ADT_MODELS/manifest.json  → sha256 lock from prefetch script

    Falls back to the system caches (~/.cache/torch, ~/.cache/audio-separator-models)
    when the env var is empty, so dev mode without bundled models still works.
    """
    root_raw = os.environ.get("DRUMMER_ADT_MODELS", "").strip()
    if not root_raw:
        return
    root = Path(root_raw).expanduser().resolve()
    if not root.exists():
        log.warning("DRUMMER_ADT_MODELS=%s does not exist; falling back to system cache", root)
        return

    torch_home = root / "torch"
    if torch_home.exists():
        os.environ.setdefault("TORCH_HOME", str(torch_home))
        log.info("TORCH_HOME=%s", torch_home)

    asep_dir = root / "audio_separator"
    if asep_dir.exists():
        # audio-separator honors AUDIO_SEPARATOR_MODELS_DIR (used by recent
        # versions) and reads MODEL_FILE_DIR for the legacy code path.
        os.environ.setdefault("AUDIO_SEPARATOR_MODELS_DIR", str(asep_dir))
        os.environ.setdefault("MODEL_FILE_DIR", str(asep_dir))
        log.info("AUDIO_SEPARATOR_MODELS_DIR=%s", asep_dir)

    adtof_dir = root / "adtof"
    if adtof_dir.exists():
        os.environ.setdefault("ADTOF_MODELS_DIR", str(adtof_dir))
        log.info("ADTOF_MODELS_DIR=%s", adtof_dir)

    # MT3 (mt3-infer) honors MT3_CHECKPOINT_DIR for cache location. Point
    # it at the same bundle so MT3 weights live alongside the others. The
    # dir is created on demand by mt3-infer; we don't pre-stage it.
    mt3_dir = root / "mt3"
    os.environ.setdefault("MT3_CHECKPOINT_DIR", str(mt3_dir))
    log.info("MT3_CHECKPOINT_DIR=%s", mt3_dir)


_wire_bundled_model_dirs()


def _emit(payload: dict[str, Any]) -> None:
    line = (json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")
    os.write(_STDOUT_FD, line)


_CURRENT_TASK: dict[str, threading.Event] = {}
_TASK_LOCK = threading.Lock()


def _run_pipeline(task_id: str, params: dict[str, Any]) -> None:
    from drummer_adt.pipeline import run_pipeline

    audio = Path(params["audio"]).expanduser().resolve()
    if not audio.exists():
        _emit({"id": task_id, "event": "error", "code": "decode-failure",
               "message": f"audio not found: {audio}"})
        return

    workdir_raw = params.get("workdir")
    workdir = Path(workdir_raw).expanduser().resolve() if workdir_raw else Path(tempfile.mkdtemp(prefix="drummer-adt-"))
    workdir.mkdir(parents=True, exist_ok=True)
    out_path = Path(params.get("out") or workdir / f"{audio.stem}.json").resolve()
    transcriber = params.get("transcriber", "auto")

    cancel_event = threading.Event()
    with _TASK_LOCK:
        _CURRENT_TASK[task_id] = cancel_event

    def progress(phase: str, value: float) -> None:
        if cancel_event.is_set():
            raise _Cancelled()
        _emit({"id": task_id, "event": "progress", "phase": phase, "progress": float(value)})

    try:
        run_pipeline(
            audio_path=audio,
            grid_out=out_path,
            transcriber=transcriber,
            workdir=workdir,
            progress_cb=progress,
        )
    except _Cancelled:
        _emit({"id": task_id, "event": "error", "code": "cancelled", "message": "task cancelled"})
        return
    except Exception as exc:  # noqa: BLE001
        log.exception("pipeline failed")
        _emit({"id": task_id, "event": "error", "code": "analysis-failure",
               "message": f"{type(exc).__name__}: {exc}"})
        return
    finally:
        with _TASK_LOCK:
            _CURRENT_TASK.pop(task_id, None)

    try:
        result = json.loads(out_path.read_text())
    except Exception as exc:  # noqa: BLE001
        _emit({"id": task_id, "event": "error", "code": "analysis-failure",
               "message": f"failed to read result: {exc}"})
        return

    _emit({"id": task_id, "event": "done", "result": result, "result_path": str(out_path)})


class _Cancelled(Exception):
    pass


def _health_payload() -> dict[str, Any]:
    info: dict[str, Any] = {"version": "0.1.0-spike"}
    try:
        import torch  # noqa: WPS433
        info["torch"] = torch.__version__
        info["device"] = (
            "cuda" if torch.cuda.is_available()
            else "mps" if torch.backends.mps.is_available()
            else "cpu"
        )
        # MT3 requires CUDA — expose it so the client can grey out the
        # MT3 option when running against a non-CUDA backend (mac dev,
        # Linux without NVIDIA, etc.). Note: ADTOF still works without.
        info["mt3_available"] = bool(torch.cuda.is_available())
        if torch.cuda.is_available():
            try:
                info["cuda_device"] = torch.cuda.get_device_name(0)
                info["cuda_mem_gb"] = round(
                    torch.cuda.get_device_properties(0).total_memory / 1024**3, 1
                )
            except Exception:  # noqa: BLE001
                pass
    except Exception as exc:  # noqa: BLE001
        info["torch_error"] = str(exc)
        info["mt3_available"] = False
    info["python"] = sys.version.split()[0]
    info["env_models"] = os.environ.get("DRUMMER_ADT_MODELS", "")

    root_raw = os.environ.get("DRUMMER_ADT_MODELS", "").strip()
    if root_raw:
        manifest_path = Path(root_raw).expanduser() / "manifest.json"
        if manifest_path.exists():
            try:
                manifest = json.loads(manifest_path.read_text())
                info["models_manifest"] = manifest
                info["models_ok"] = _verify_manifest(manifest, Path(root_raw).expanduser())
            except Exception as exc:  # noqa: BLE001
                info["manifest_error"] = str(exc)
        else:
            info["manifest_missing"] = str(manifest_path)
    return info


def _verify_manifest(manifest: dict[str, Any], root: Path) -> bool:
    """Check that each listed file exists and (if size matches) matches sha256.

    Returns True when every entry checks out. We log mismatches via stderr.
    Heavy ML weights (~80MB each) would slow down warmup if rehashed every boot,
    so by default we only verify *size*; sha256 is rehashed when env var
    DRUMMER_ADT_VERIFY_HASH=1 is set (used by CI / release).
    """
    import hashlib

    verify_hash = os.environ.get("DRUMMER_ADT_VERIFY_HASH", "0") == "1"
    entries = manifest.get("files", {})
    ok = True
    for rel, meta in entries.items():
        path = root / rel
        if not path.exists():
            log.warning("manifest entry missing on disk: %s", rel)
            ok = False
            continue
        expected_size = meta.get("size")
        if expected_size is not None and path.stat().st_size != expected_size:
            log.warning(
                "manifest size mismatch: %s (expected %s, got %s)",
                rel, expected_size, path.stat().st_size,
            )
            ok = False
            continue
        if verify_hash:
            expected_hash = meta.get("sha256")
            if expected_hash:
                h = hashlib.sha256()
                with path.open("rb") as fp:
                    for chunk in iter(lambda: fp.read(1 << 20), b""):
                        h.update(chunk)
                if h.hexdigest() != expected_hash:
                    log.warning("manifest sha256 mismatch: %s", rel)
                    ok = False
    return ok


def _warmup() -> None:
    """Preload heavy modules + model weights so the first transcribe is fast."""
    log.info("warmup: importing torch / demucs / beat_this / adtof")
    t0 = time.time()
    import torch  # noqa: F401, WPS433
    from drummer_adt.separate_drums import _load_model as load_demucs  # noqa: WPS433
    load_demucs()
    log.info("warmup: demucs loaded (%.1fs)", time.time() - t0)

    t0 = time.time()
    from beat_this.inference import File2Beats  # noqa: WPS433, F401
    log.info("warmup: beat_this imported (%.1fs)", time.time() - t0)

    t0 = time.time()
    import adtof_pytorch  # noqa: WPS433, F401
    log.info("warmup: adtof imported (%.1fs)", time.time() - t0)


def _dispatch(req: dict[str, Any]) -> None:
    task_id = req.get("id") or str(uuid.uuid4())
    op = req.get("op")
    params = req.get("params") or {}

    if op == "health":
        _emit({"id": task_id, "event": "health", "info": _health_payload()})
        return

    if op == "transcribe":
        thread = threading.Thread(
            target=_run_pipeline,
            args=(task_id, params),
            name=f"transcribe-{task_id[:8]}",
            daemon=True,
        )
        thread.start()
        return

    if op == "cancel":
        target = params.get("target") or task_id
        with _TASK_LOCK:
            ev = _CURRENT_TASK.get(target)
        if ev:
            ev.set()
            _emit({"id": task_id, "event": "ack", "target": target, "status": "cancelling"})
        else:
            _emit({"id": task_id, "event": "ack", "target": target, "status": "not-running"})
        return

    if op == "shutdown":
        _emit({"id": task_id, "event": "ack", "status": "shutting-down"})
        os._exit(0)

    _emit({"id": task_id, "event": "error", "code": "unknown-op", "message": f"unknown op: {op}"})


def cmd_daemon(_args: argparse.Namespace) -> int:
    try:
        _warmup()
    except Exception as exc:  # noqa: BLE001
        log.exception("warmup failed")
        _emit({"event": "ready", "ok": False, "error": f"{type(exc).__name__}: {exc}"})
        return 2

    _emit({"event": "ready", "ok": True, "info": _health_payload()})

    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            _emit({"event": "error", "code": "bad-json", "message": line[:200]})
            continue
        try:
            _dispatch(req)
        except Exception:  # noqa: BLE001
            log.error("dispatch crashed:\n%s", traceback.format_exc())
            _emit({
                "id": req.get("id"),
                "event": "error",
                "code": "internal",
                "message": traceback.format_exc(limit=2),
            })
    return 0


def cmd_transcribe(args: argparse.Namespace) -> int:
    """One-shot CLI mode kept for ad-hoc testing — daemon is the real path."""
    from drummer_adt.pipeline import run_pipeline

    audio = Path(args.audio).expanduser().resolve()
    if not audio.exists():
        _emit({"event": "error", "code": "decode-failure", "message": f"audio not found: {audio}"})
        return 1

    workdir = Path(args.workdir).expanduser().resolve() if args.workdir else Path(tempfile.mkdtemp(prefix="drummer-adt-"))
    workdir.mkdir(parents=True, exist_ok=True)
    out_json = Path(args.out).expanduser().resolve() if args.out else workdir / f"{audio.stem}.json"

    def progress(phase: str, value: float) -> None:
        _emit({"event": "progress", "phase": phase, "progress": float(value)})

    try:
        run_pipeline(
            audio_path=audio,
            grid_out=out_json,
            transcriber=args.transcriber,
            workdir=workdir,
            progress_cb=progress,
        )
    except Exception as exc:  # noqa: BLE001
        _emit({"event": "error", "code": "analysis-failure", "message": str(exc)})
        raise

    _emit({"event": "done", "result_path": str(out_json)})
    return 0


def cmd_health(_args: argparse.Namespace) -> int:
    _emit({"event": "health", "info": _health_payload()})
    return 0


def cmd_serve(args: argparse.Namespace) -> int:
    """Run the FastAPI HTTP server (factor out of the daemon protocol)."""
    import uvicorn

    uvicorn.run(
        "drummer_adt.server:app",
        host=args.host,
        port=args.port,
        log_level="info",
        # Single worker — pipeline isn't thread-safe; we serialize at the
        # asyncio.Lock layer inside server.py.
        workers=1,
        # Don't reload in production. dev users can pass --reload.
        reload=args.reload,
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="drummer-adt")
    sub = parser.add_subparsers(dest="cmd", required=True)

    d = sub.add_parser("daemon", help="long-running NDJSON request/response server")
    d.set_defaults(func=cmd_daemon)

    t = sub.add_parser("transcribe", help="one-shot transcription")
    t.add_argument("--audio", required=True)
    t.add_argument("--out", default=None)
    t.add_argument("--workdir", default=None)
    t.add_argument(
        "--transcriber",
        choices=["adtof", "jarredou", "mt3", "hybrid", "stem-first", "auto"],
        default="hybrid",
        help=(
            "mt3 requires CUDA — see docs/WINDOWS-SETUP.md. auto never picks mt3."
            " stem-first uses Jarredou 6-stem split + within-stem audio-physics"
            " disambiguation (Tom 1/2/3 by spectral centroid, Crash 1/2 by centroid)."
        ),
    )
    t.set_defaults(func=cmd_transcribe)

    h = sub.add_parser("health", help="report binary/runtime health")
    h.set_defaults(func=cmd_health)

    s = sub.add_parser("serve", help="FastAPI HTTP server (web frontend backend)")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8000)
    s.add_argument("--reload", action="store_true", help="dev reload")
    s.set_defaults(func=cmd_serve)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
