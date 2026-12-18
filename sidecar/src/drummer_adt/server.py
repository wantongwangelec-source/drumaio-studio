"""FastAPI HTTP wrapper around drummer_adt.pipeline.

Same wire shape as the long-running daemon (`drummer_adt.__main__`), but
spoken over a streaming HTTP body instead of stdin/stdout. The browser
posts an audio file once; the server replies with NDJSON progress lines
followed by a single `done` (or `error`) frame.

This module deliberately does NOT pre-load model weights at import time —
the FastAPI lifespan handler does that once on startup so the first
request after deploy isn't paying 80 seconds of warmup. Subsequent
requests just call `run_pipeline` directly.

Run:
    drummer-adt serve --host 0.0.0.0 --port 8000

The same PyInstaller binary that ships the daemon serves HTTP — there's
no separate artifact.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import sys
import tempfile
import threading
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

log = logging.getLogger("drummer_adt.server")


# Single global lock — `pipeline.run_pipeline` loads model weights into
# module-level caches and isn't safe to call concurrently. We serialize
# requests at the HTTP layer so a slow run doesn't corrupt a faster one.
_PIPELINE_LOCK = asyncio.Lock()

# Upload size cap. The pipeline buffers the whole file in memory before
# hashing it into the cache, so an unbounded upload is a trivial
# memory/disk DoS for anyone who can reach the port.
_MAX_UPLOAD_BYTES = int(
    float(os.environ.get("DRUMMER_ADT_MAX_UPLOAD_MB", "100")) * 1024 * 1024
)

# `audio_hash` is interpolated into cache paths; restrict it to exactly
# the shape `_hash_audio_bytes` produces so it can't traverse directories.
_AUDIO_HASH_RE = re.compile(r"^[0-9a-f]{16}$")


# Audio cache: workdirs are keyed by sha256 of the upload bytes (first
# 16 hex chars = 64 bits, collision-free for any realistic library).
#
# When the user re-uploads the same audio we reuse:
#   * the Demucs `drums.wav` (single biggest cost, 30-90 s)
#   * the Jarredou 6-stem drum-kit split (another 20-60 s)
# `run_pipeline(skip_separation=True, workdir=cache_dir)` already does
# the conditional reuse — this layer just makes sure the workdir lives
# at a deterministic content-addressed path so the next request lands
# in the same place.
#
# Default location is `src-tauri/sidecar/audio-cache/` (co-located with
# the server code) so a "separate once on a CUDA box, debug downstream
# on a laptop" workflow just needs an rsync of that one directory.
# `.gitignore` excludes it — the WAVs are too big for the repo.
#
# The cache is intentionally NOT auto-evicted — purge manually with
# `rm -rf <cache>`. Each cached song is roughly 30-50 MB.
def _audio_cache_root() -> Path:
    """Return the persistent stem-cache root.

    Resolution order:
      1. `DRUMMER_ADT_AUDIO_CACHE` env var, if set.
      2. When running as a PyInstaller-frozen binary, a writable temp
         dir — `__file__` points inside the (ephemeral, possibly
         read-only) extraction dir there, so the repo-relative path
         below would be wrong. Production deployments should set the
         env var to get a persistent location.
      3. Source checkout: `<repo>/src-tauri/sidecar/audio-cache`.
    """
    raw = os.environ.get("DRUMMER_ADT_AUDIO_CACHE")
    if raw:
        return Path(raw).expanduser().resolve()
    if getattr(sys, "frozen", False):
        return Path(tempfile.gettempdir()) / "drummer-adt-audio"
    # server.py → drummer_adt → src → sidecar → <here>/audio-cache
    return Path(__file__).resolve().parents[2] / "audio-cache"


def _hash_audio_bytes(data: bytes) -> str:
    """Stable 64-bit content fingerprint as hex. Birthday-collision
    probability is negligible for any individual user's library
    (~6e-10 at 10 000 distinct files)."""
    return hashlib.sha256(data).hexdigest()[:16]


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Warm up model imports once at startup."""
    log.info("server starting; warming up pipeline")
    try:
        # Import lazily so the FastAPI app is importable without torch
        # (useful for tests + Docker layer caching).
        from drummer_adt.separate_drums import _load_model as load_demucs
        from beat_this.inference import File2Beats  # noqa: F401
        import adtof_pytorch  # noqa: F401

        await asyncio.to_thread(load_demucs)
        log.info("server warmup complete")
    except Exception:
        log.exception("server warmup failed; first request will pay the cost")
    yield


def create_app() -> FastAPI:
    app = FastAPI(
        title="drummer-adt",
        version="0.1.0",
        lifespan=lifespan,
    )

    # Default to localhost-only CORS. A `*` wildcard (the old default)
    # let any web page drive a LAN-exposed server; production deployments
    # that genuinely need it can still opt in explicitly via the env var.
    allow_origin = os.environ.get("VITE_ADT_HTTP_ALLOW_ORIGIN", "").strip()
    if allow_origin == "*":
        app.add_middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_methods=["POST", "GET", "OPTIONS"],
            allow_headers=["*"],
        )
    elif allow_origin:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=[allow_origin],
            allow_methods=["POST", "GET", "OPTIONS"],
            allow_headers=["*"],
        )
    else:
        app.add_middleware(
            CORSMiddleware,
            allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
            allow_methods=["POST", "GET", "OPTIONS"],
            allow_headers=["*"],
        )

    @app.get("/health")
    async def health() -> JSONResponse:
        # Reuse __main__._health_payload — it covers torch / device /
        # bundled-model manifest in one go.
        from drummer_adt.__main__ import _health_payload
        info = _health_payload()
        return JSONResponse({"ok": True, "info": info})

    @app.post("/transcribe")
    async def transcribe(
        request: Request,
        audio: UploadFile = File(...),
        # Default locked to `hybrid`: it dominates adtof / jarredou /
        # stem-first / mt3 on every committed fixture (see
        # docs/F1-OPTIMIZATION-STATUS.md). The old `auto` router only
        # chose between adtof and jarredou and never picked hybrid.
        transcriber: str = Form("hybrid"),
        # Kept for protocol compatibility; cleanup options are ignored.
        cleanup: str = Form("skip"),
    ) -> StreamingResponse:
        return StreamingResponse(
            _stream_pipeline(request, audio, transcriber, cleanup),
            media_type="application/x-ndjson",
        )

    return app

async def _stream_pipeline(
    request: Request,
    audio: UploadFile,
    transcriber: str,
    cleanup_mode: str,
) -> AsyncIterator[bytes]:
    """Run pipeline.run_pipeline and yield NDJSON lines back to the client.

    The raw transcription is the only result. The former model cleanup pass
    was removed; ``cleanup_mode`` remains only for older clients.
    """
    # 1. Persist upload to a content-addressed cache workdir. Re-uploads
    #    of the same audio land in the same directory and skip Demucs +
    #    Jarredou (the two expensive separation steps, 60-90 s combined).
    #    Reads are chunked with a hard size cap — the bytes are buffered
    #    in memory for hashing, so an unbounded body is a trivial DoS.
    chunks: list[bytes] = []
    received = 0
    while True:
        chunk = await audio.read(1024 * 1024)
        if not chunk:
            break
        received += len(chunk)
        if received > _MAX_UPLOAD_BYTES:
            yield (
                json.dumps(
                    {
                        "event": "error",
                        "code": "upload-too-large",
                        "message": (
                            f"upload exceeds {_MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit"
                        ),
                    },
                    ensure_ascii=False,
                )
                + "\n"
            ).encode("utf-8")
            return
        chunks.append(chunk)
    audio_bytes = b"".join(chunks)
    del chunks
    audio_hash = _hash_audio_bytes(audio_bytes)
    workdir = _audio_cache_root() / audio_hash
    workdir.mkdir(parents=True, exist_ok=True)

    # Pin the on-disk filename to the hash so `audio_path.stem` (used by
    # run_pipeline as the song slug for derived paths) is deterministic
    # regardless of what the browser called the file.
    ext = Path(audio.filename or "input.bin").suffix or ".bin"
    audio_path = workdir / f"{audio_hash}{ext}"
    if not audio_path.exists():
        audio_path.write_bytes(audio_bytes)

    # Cache hit iff Demucs already produced drums.wav for this hash —
    # the Jarredou stems live alongside it and have their own existence
    # check inside run_pipeline.
    prior_drums = workdir / "stems" / audio_hash / "drums.wav"
    if prior_drums.exists():
        log.info(
            "audio cache HIT hash=%s reusing %s",
            audio_hash, workdir,
        )
    else:
        log.info(
            "audio cache MISS hash=%s separating fresh into %s",
            audio_hash, workdir,
        )

    out_path = workdir / f"{audio_path.stem}.json"

    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
    loop = asyncio.get_running_loop()
    cancel_event = threading.Event()
    disconnect_task: asyncio.Task[None] | None = None

    def progress_cb(phase: str, value: float) -> None:
        # Called from the pipeline worker thread.
        if cancel_event.is_set():
            raise _ClientGone()
        loop.call_soon_threadsafe(
            queue.put_nowait,
            {"event": "progress", "phase": phase, "progress": float(value)},
        )

    def hybrid_worker() -> dict | None:
        """Run the audio pipeline. Emits `done` on success and returns
        the result dict. On failure emits `error` and returns None.

        Runs under `_PIPELINE_LOCK` — the audio model caches inside
        run_pipeline aren't thread-safe.
        """
        try:
            from drummer_adt.pipeline import run_pipeline

            run_pipeline(
                audio_path=audio_path,
                grid_out=out_path,
                transcriber=transcriber,
                # `skip_separation=True` is safe whether or not the cache
                # is warm: run_pipeline falls through to Demucs / Jarredou
                # when their outputs don't exist, and reuses them when
                # they do. The branching lives there, not here.
                skip_separation=True,
                workdir=workdir,
                progress_cb=progress_cb,
            )
            result = json.loads(out_path.read_text())
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {"event": "done", "result": result},
            )
            return result
        except _ClientGone:
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {"event": "error", "code": "cancelled", "message": "client disconnected"},
            )
            return None
        except Exception as exc:  # noqa: BLE001
            log.exception("transcribe failed")
            loop.call_soon_threadsafe(
                queue.put_nowait,
                {
                    "event": "error",
                    "code": "analysis-failure",
                    "message": f"{type(exc).__name__}: {exc}",
                },
            )
            return None

    async def watch_disconnect() -> None:
        # Poll FastAPI's disconnect signal so cancellation propagates.
        try:
            while True:
                if await request.is_disconnected():
                    cancel_event.set()
                    return
                await asyncio.sleep(0.5)
        except asyncio.CancelledError:
            pass

    async def orchestrate() -> None:
        """Run the raw transcription under the pipeline lock."""
        try:
            async with _PIPELINE_LOCK:
                if cancel_event.is_set():
                    return
                await asyncio.to_thread(hybrid_worker)
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)  # sentinel

    disconnect_task = asyncio.create_task(watch_disconnect())
    orchestrate_task = asyncio.create_task(orchestrate())
    try:
        while True:
            msg = await queue.get()
            if msg is None:
                break
            yield (json.dumps(msg, ensure_ascii=False) + "\n").encode("utf-8")
    finally:
        cancel_event.set()
        if disconnect_task is not None:
            disconnect_task.cancel()
        await orchestrate_task

    # NB: the workdir is intentionally NOT cleaned up — it's the
    # content-addressed audio cache and we want the next upload of the
    # same file to find the separated stems still there.


class _ClientGone(Exception):
    pass


# Public symbol for `uvicorn drummer_adt.server:app` invocation.
app = create_app()
