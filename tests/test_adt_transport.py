import asyncio
import hashlib
import importlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace

from fastapi.testclient import TestClient
import pytest


@pytest.fixture
def adt(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "sidecar" / "src"))
    return SimpleNamespace(
        pipeline=importlib.import_module("drummer_adt.pipeline"),
        server=importlib.import_module("drummer_adt.server"),
        separation=importlib.import_module("drummer_adt.separate_drums"),
    )


@pytest.fixture
def cli(adt, monkeypatch):
    # The real entry point deliberately reserves process stdout for NDJSON.
    # Load a fresh copy and restore pytest's stream after executing its setup.
    module_path = Path(adt.pipeline.__file__).with_name("__main__.py")
    spec = importlib.util.spec_from_file_location("_drumaio_fixture_daemon", module_path)
    module = importlib.util.module_from_spec(spec)
    stdout = sys.stdout
    monkeypatch.delenv("DRUMMER_ADT_MODELS", raising=False)
    try:
        spec.loader.exec_module(module)
    finally:
        sys.stdout = stdout
    try:
        yield module
    finally:
        os.close(module._STDOUT_FD)


def test_cli_health_reports_manifest_integrity_and_runtime_device(cli, tmp_path, monkeypatch, capsys):
    model_root = tmp_path / "models"
    for folder in ("torch", "audio_separator", "adtof"):
        (model_root / folder).mkdir(parents=True, exist_ok=True)
    data = b"fixture weights"
    (model_root / "adtof" / "model.bin").write_bytes(data)
    manifest_path = model_root / "manifest.json"
    manifest = {"files": {"adtof/model.bin": {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}}}
    manifest_path.write_text(json.dumps(manifest))
    monkeypatch.setenv("DRUMMER_ADT_MODELS", str(model_root))
    monkeypatch.setenv("DRUMMER_ADT_VERIFY_HASH", "1")
    for name in ("TORCH_HOME", "AUDIO_SEPARATOR_MODELS_DIR", "MODEL_FILE_DIR", "ADTOF_MODELS_DIR", "MT3_CHECKPOINT_DIR"):
        monkeypatch.setenv(name, "")
        monkeypatch.delenv(name)
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(
        __version__="fixture-torch", backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False)),
        cuda=SimpleNamespace(is_available=lambda: True, get_device_name=lambda _: "Test GPU",
                             get_device_properties=lambda _: SimpleNamespace(total_memory=8 * 1024**3)),
    ))
    cli._wire_bundled_model_dirs()
    assert Path(os.environ["TORCH_HOME"]) == model_root / "torch"
    assert Path(os.environ["AUDIO_SEPARATOR_MODELS_DIR"]) == model_root / "audio_separator"
    assert Path(os.environ["ADTOF_MODELS_DIR"]) == model_root / "adtof"
    assert Path(os.environ["MT3_CHECKPOINT_DIR"]) == model_root / "mt3"

    events = []
    monkeypatch.setattr(cli, "_emit", events.append)
    assert cli.main(["health"]) == 0
    info = events.pop()["info"]
    assert info["cuda_device"] == "Test GPU"
    assert info["cuda_mem_gb"] == 8
    assert info["mt3_available"] and info["models_ok"]
    (model_root / "adtof" / "model.bin").write_bytes(b"x" * len(data))
    assert not cli._health_payload()["models_ok"]
    (model_root / "adtof" / "model.bin").write_bytes(b"short")
    assert not cli._health_payload()["models_ok"]
    (model_root / "adtof" / "model.bin").unlink()
    assert not cli._health_payload()["models_ok"]
    manifest_path.write_text("invalid")
    assert "manifest_error" in cli._health_payload()
    manifest_path.unlink()
    assert "manifest_missing" in cli._health_payload()
    assert capsys.readouterr().out == ""


def test_daemon_handles_bad_requests_then_still_reports_health(cli, monkeypatch):
    events = []
    monkeypatch.setattr(cli, "_emit", events.append)
    monkeypatch.setattr(cli, "_warmup", lambda: None)
    monkeypatch.setattr(cli, "_health_payload", lambda: {"device": "cpu"})
    monkeypatch.setattr(sys, "stdin", io.StringIO(
        '\nnot-json\n{"id":"x","op":"unknown"}\n'
        '{"id":"cancel","op":"cancel","params":{"target":"missing"}}\n'
        '{"id":"ok","op":"health"}\n'
    ))
    assert cli.main(["daemon"]) == 0
    assert events[0] == {"event": "ready", "ok": True, "info": {"device": "cpu"}}
    assert events[1]["code"] == "bad-json"
    assert events[2]["id"] == "x" and events[2]["code"] == "unknown-op"
    assert events[3]["target"] == "missing" and events[3]["status"] == "not-running"
    assert events[4] == {"id": "ok", "event": "health", "info": {"device": "cpu"}}

    def warmup_failure():
        raise RuntimeError("weights unavailable")
    monkeypatch.setattr(cli, "_warmup", warmup_failure)
    assert cli.main(["daemon"]) == 2
    assert not events[-1]["ok"] and "weights unavailable" in events[-1]["error"]


def test_cli_transcription_reports_progress_results_errors_and_cancellation(adt, cli, monkeypatch, tmp_path):
    events = []
    monkeypatch.setattr(cli, "_emit", events.append)
    path = tmp_path / "input.wav"
    work = tmp_path / "work"
    output = tmp_path / "result.json"
    args = ["transcribe", "--audio", str(path), "--workdir", str(work), "--out", str(output)]
    assert cli.main(args) == 1
    assert events.pop()["code"] == "decode-failure"
    path.write_bytes(b"fixture audio")

    def run(*, grid_out, progress_cb, transcriber, workdir, **_):
        assert transcriber == "hybrid" and workdir == work
        progress_cb("quantizing", 1)
        grid_out.write_text(json.dumps({"pattern": {"bars": 1}}))

    monkeypatch.setattr(adt.pipeline, "run_pipeline", run)
    assert cli.main(args) == 0
    assert [event["event"] for event in events] == ["progress", "done"]
    params = {"audio": str(path), "workdir": str(work), "out": str(output), "transcriber": "hybrid"}
    cli._run_pipeline("success", params)
    assert events[-1]["result"] == {"pattern": {"bars": 1}}
    assert cli._CURRENT_TASK == {}

    def cancel(**kwargs):
        cli._dispatch({"id": "request", "op": "cancel", "params": {"target": "t1"}})
        kwargs["progress_cb"]("classifying", 0)

    monkeypatch.setattr(adt.pipeline, "run_pipeline", cancel)
    cli._run_pipeline("t1", params)
    assert events[-2]["status"] == "cancelling"
    assert events[-1]["code"] == "cancelled"
    assert cli._CURRENT_TASK == {}

    def failed(**_kwargs):
        raise ValueError("unreadable audio")

    monkeypatch.setattr(adt.pipeline, "run_pipeline", failed)
    cli._run_pipeline("broken", params)
    assert events[-1]["code"] == "analysis-failure"
    assert "unreadable audio" in events[-1]["message"]
    assert cli._CURRENT_TASK == {}


@pytest.fixture
def http_app(adt, monkeypatch, tmp_path):
    monkeypatch.setenv("DRUMMER_ADT_AUDIO_CACHE", str(tmp_path / "cache"))
    monkeypatch.delenv("VITE_ADT_HTTP_ALLOW_ORIGIN", raising=False)
    monkeypatch.setattr(adt.server, "_PIPELINE_LOCK", asyncio.Lock())
    monkeypatch.setattr(adt.separation, "_load_model", lambda: None)
    monkeypatch.setitem(sys.modules, "beat_this.inference", SimpleNamespace(File2Beats=object))
    monkeypatch.setitem(sys.modules, "adtof_pytorch", SimpleNamespace())
    return adt.server.create_app()


def test_http_transcription_stream_reuses_identical_audio_and_reports_stage_progress(adt, http_app, monkeypatch):
    runs = []
    raw = b"fixture raw audio"

    def run(*, audio_path, grid_out, workdir, skip_separation, transcriber, progress_cb):
        stem = workdir / "stems" / audio_path.stem / "drums.wav"
        runs.append((workdir, audio_path.name, stem.exists()))
        assert transcriber == "hybrid" and skip_separation and audio_path.read_bytes() == raw
        stem.parent.mkdir(parents=True, exist_ok=True)
        stem.write_bytes(raw)
        progress_cb("classifying", 0.5)
        grid_out.write_text(json.dumps({"pattern": {"bars": 2}}))

    monkeypatch.setattr(adt.pipeline, "run_pipeline", run)
    with TestClient(http_app) as client:
        for filename in ("test.wav", "other.wav"):
            result = client.post("/transcribe", files={"audio": (filename, raw)})
            assert result.status_code == 200
            assert result.headers["content-type"].startswith("application/x-ndjson")
            assert [json.loads(line) for line in result.text.splitlines()] == [
                {"event": "progress", "phase": "classifying", "progress": 0.5},
                {"event": "done", "result": {"pattern": {"bars": 2}}},
            ]
    file_hash = hashlib.sha256(raw).hexdigest()[:16]
    assert runs[0][0] == runs[1][0]
    assert runs[0][1] == runs[1][1] == f"{file_hash}.wav"
    assert [run[2] for run in runs] == [False, True]


def test_http_rejects_oversize_uploads_and_emits_worker_failures_as_final_frames(adt, http_app, monkeypatch):
    calls = []

    def fail(**kwargs):
        calls.append(kwargs["transcriber"])
        raise ValueError("cannot decode synthetic data")

    monkeypatch.setattr(adt.pipeline, "run_pipeline", fail)
    with TestClient(http_app) as client:
        monkeypatch.setattr(adt.server, "_MAX_UPLOAD_BYTES", 4)
        too_large = client.post("/transcribe", files={"audio": ("x.wav", b"12345")})
        assert json.loads(too_large.text)["code"] == "upload-too-large"
        assert calls == []
        failure = client.post("/transcribe", files={"audio": ("x.wav", b"1234")}, data={"transcriber": "adtof"})
        message = json.loads(failure.text)
        assert message["code"] == "analysis-failure"
        assert "cannot decode" in message["message"]
        assert calls == ["adtof"]
        cors_request = {"Access-Control-Request-Method": "POST"}
        trusted = client.options("/transcribe", headers={**cors_request, "Origin": "http://localhost:5173"})
        foreign = client.options("/transcribe", headers={**cors_request, "Origin": "https://example.invalid"})
        assert trusted.headers["access-control-allow-origin"] == "http://localhost:5173"
        assert "access-control-allow-origin" not in foreign.headers
