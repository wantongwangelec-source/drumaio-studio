import io
import zipfile

from fastapi.testclient import TestClient


def test_library_backup_has_an_inspectable_non_overwriting_restore(tmp_path, monkeypatch):
    from scripts import omr_studio as studio

    def use_root(name):
        root = tmp_path / name
        (root / "music").mkdir(parents=True)
        monkeypatch.setattr(studio, "ROOT", root)
        monkeypatch.setattr(studio, "USER_SOUND_DIR", root / ".cache" / "sounds")
        return root

    client = TestClient(studio.app, base_url="http://127.0.0.1")
    root = use_root("before")
    assert client.post("/api/draft", json={"name": "Blank"}).status_code == 200
    (root / "music" / "Blank.mp4").write_bytes(b"video fixture")
    studio.USER_SOUND_DIR.mkdir(parents=True)
    (studio.USER_SOUND_DIR / "snare-sample.mp3").write_bytes(b"sound fixture")
    (root / "ai-settings.json").write_text('{"encryptedKey":"fixture"}')
    archive = client.get("/api/library-backup")
    assert archive.status_code == 200
    with zipfile.ZipFile(io.BytesIO(archive.content)) as document:
        assert "ai-settings.json" not in document.namelist()
    root = use_root("after")
    file = {"file": ("library.zip", archive.content)}
    preview = client.post("/api/library-restore?preview=true", files=file).json()
    assert preview["songs"] == ["Blank"]
    assert preview["sampleCount"] == 1
    assert not list((root / "music").iterdir())
    restored = client.post("/api/library-restore", files=file)
    assert restored.status_code == 200, restored.text
    assert (root / "music" / "Blank.mp4").read_bytes() == b"video fixture"
    assert (studio.USER_SOUND_DIR / "snare-sample.mp3").read_bytes() == b"sound fixture"
    assert client.get("/api/song", params={"name": "Blank"}).json()["total"] == 4
    assert client.post("/api/library-restore", files=file).status_code == 409
