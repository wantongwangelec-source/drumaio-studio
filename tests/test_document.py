import io
import json
import zipfile
import pytest
from scripts.document import read_document, write_document, MANIFEST


def test_roundtrip(tmp_path):
    path = tmp_path / 'score.dmo'
    value = {'version': '1.0.0', 'pattern': {'name': '鼓谱'}, 'future': {'x': 1}}
    write_document(path, value, {'warnings': ['candidate']})
    result, studio = read_document(path.read_bytes(), require_manifest=True)
    assert result == value
    assert studio == {'warnings': ['candidate']}
    with zipfile.ZipFile(path) as z:
        assert json.loads(z.read('manifest.json')) == MANIFEST


def test_invalid_version_and_legacy():
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w') as z:
        z.writestr('pattern.json', '{}')
    assert read_document(stream.getvalue())[0] == {}
    with pytest.raises(ValueError, match='manifest'):
        read_document(stream.getvalue(), require_manifest=True)
    with zipfile.ZipFile(stream, 'a') as z:
        z.writestr('manifest.json', json.dumps({**MANIFEST, 'version': 99}))
    with pytest.raises(ValueError, match='DMO'):
        read_document(stream.getvalue())


def test_bad_zip_and_atomic_failure(tmp_path):
    with pytest.raises(ValueError):
        read_document(b'bad zip')
    path = tmp_path / 'keep.dmo'
    path.write_bytes(b'original')
    with pytest.raises(TypeError):
        write_document(path, {'x': object()})
    assert path.read_bytes() == b'original'


def test_write_document_retries_transient_windows_errors(tmp_path, monkeypatch):
    import os
    from scripts import document as doc_mod

    path = tmp_path / 'retry.dmo'
    real_replace = os.replace
    attempts = 0

    def flaky_replace(src, dst):
        nonlocal attempts
        attempts += 1
        if attempts < 3:
            exc = PermissionError('access denied')
            exc.winerror = 5 if attempts == 1 else 32
            raise exc
        return real_replace(src, dst)

    monkeypatch.setattr(doc_mod.os, 'replace', flaky_replace)
    write_document(path, {'version': '1.0.0', 'pattern': {'name': 'Retry'}})
    assert attempts == 3
    assert list(tmp_path.glob('.dmo-*')) == []
    assert read_document(path.read_bytes(), require_manifest=True)[0]['pattern']['name'] == 'Retry'


def test_read_document_rejects_limits_duplicates_and_config_collision(monkeypatch):
    from scripts import document as doc_mod

    # config.json collision
    s1 = io.BytesIO()
    with zipfile.ZipFile(s1, 'w') as z:
        z.writestr('pattern.json', '{}')
        z.writestr('config.json', '{}')
    with pytest.raises(ValueError, match='ambiguous'):
        read_document(s1.getvalue())

    # duplicate entry names
    s2 = io.BytesIO()
    with zipfile.ZipFile(s2, 'w') as z:
        z.writestr('pattern.json', '{}')
        z.writestr('pattern.json', '{}')
    with pytest.raises(ValueError, match='duplicate'):
        read_document(s2.getvalue())

    # bounded read overflow
    s3 = io.BytesIO()
    with zipfile.ZipFile(s3, 'w') as z:
        z.writestr('manifest.json', json.dumps(MANIFEST))
        z.writestr('pattern.json', '{"a": "' + 'x' * 50 + '"}')
    monkeypatch.setattr(doc_mod, 'MAX_EXPANDED', 10)
    with pytest.raises(ValueError, match='limits'):
        read_document(s3.getvalue())
