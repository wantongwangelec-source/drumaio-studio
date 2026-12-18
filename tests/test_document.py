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
