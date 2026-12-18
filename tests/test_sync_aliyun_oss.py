from __future__ import annotations

import importlib.util
from pathlib import Path

_SCRIPT_PATH = Path(__file__).resolve().parent.parent / "tools" / "sync-aliyun-oss.py"
_SPEC = importlib.util.spec_from_file_location("sync_aliyun_oss", _SCRIPT_PATH)
assert _SPEC and _SPEC.loader
sync_aliyun_oss = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(sync_aliyun_oss)


def test_build_upload_plan_assigns_immutable_version_keys_and_short_ttl_latest_keys(tmp_path: Path) -> None:
    (tmp_path / "Drumaio.Studio-0.4.0-mac-arm64.dmg").write_bytes(b"dmg")
    (tmp_path / "latest.json").write_text('{"version":"0.4.0"}', encoding="utf-8")
    (tmp_path / "SHA256SUMS.txt").write_text("abc  file\n", encoding="utf-8")

    plan = sync_aliyun_oss.build_upload_plan(tmp_path, "v0.4.0", prefix="releases")
    by_key = {key: (path.name, cache) for path, key, cache in plan}

    assert by_key["releases/v0.4.0/Drumaio.Studio-0.4.0-mac-arm64.dmg"] == (
        "Drumaio.Studio-0.4.0-mac-arm64.dmg",
        "public, max-age=31536000, immutable",
    )
    assert by_key["releases/v0.4.0/latest.json"] == (
        "latest.json",
        "public, max-age=31536000, immutable",
    )
    assert by_key["releases/latest.json"] == (
        "latest.json",
        "public, max-age=300",
    )
    assert by_key["releases/SHA256SUMS.txt"] == (
        "SHA256SUMS.txt",
        "public, max-age=300",
    )
