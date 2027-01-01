"""DMO v1: bounded, versioned ZIP documents with transactional writes."""
import io
import json
import os
from pathlib import Path
import tempfile
import time
import zipfile

MANIFEST = {'format': 'drumaio', 'version': 1, 'kind': 'score', 'score': 'pattern.json'}
try:
    from scripts.performance import validate_pattern_performance
except ModuleNotFoundError:
    from performance import validate_pattern_performance

try:
    from scripts.omr_studio_import import replace_with_retry
except ModuleNotFoundError:
    try:
        from omr_studio_import import replace_with_retry
    except ModuleNotFoundError:
        def replace_with_retry(src, dst, *, delays=(0.01, 0.025, 0.05, 0.1, 0.2, 0.4, None)):
            for delay in delays:
                try:
                    os.replace(src, dst)
                    return
                except PermissionError as exc:
                    winerror = getattr(exc, 'winerror', None)
                    if delay is None or winerror not in (5, 32):
                        raise
                    if winerror == 5 and os.name == 'nt':
                        dst_path = Path(dst)
                        if dst_path.exists() and not os.access(dst_path, os.W_OK):
                            try:
                                os.chmod(dst_path, 0o666)
                            except OSError:
                                pass
                    time.sleep(delay)

MAX_EXPANDED = 256 * 1024 * 1024


def _read_zip_bounded(archive, name, limit):
    with archive.open(name) as fh:
        data = fh.read(limit + 1)
    if len(data) > limit:
        raise ValueError('DMO archive exceeds limits')
    return data


def read_document(raw, require_manifest=False):
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
            names = [e.filename for e in entries]
            if len(entries) > 512 or len(names) != len(set(names)) or sum(e.file_size for e in entries) > MAX_EXPANDED:
                raise ValueError('DMO archive exceeds limits or has duplicate entries')
            if require_manifest and 'manifest.json' not in names:
                raise ValueError('Missing DMO manifest')
            if 'manifest.json' in names:
                manifest = json.loads(_read_zip_bounded(archive, 'manifest.json', 4096))
                if not isinstance(manifest, dict) or any(type(manifest.get(k)) is not type(v) or manifest.get(k) != v for k, v in MANIFEST.items()):
                    raise ValueError('Unsupported DMO manifest')
            if 'pattern.json' not in names or 'config.json' in names:
                raise ValueError('Missing or ambiguous score document')
            backup = json.loads(_read_zip_bounded(archive, 'pattern.json', MAX_EXPANDED))
            validate_pattern_performance(backup)
            return backup, json.loads(_read_zip_bounded(archive, 'studio.json', MAX_EXPANDED)) if 'studio.json' in names else None
    except (zipfile.BadZipFile, KeyError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise ValueError('Invalid DMO document') from exc


def write_document(path, backup, studio=None):
    validate_pattern_performance(backup)
    path = Path(path)
    payload = json.dumps(backup, ensure_ascii=False).encode('utf-8')
    metadata = json.dumps(studio, ensure_ascii=False).encode('utf-8') if studio is not None else None
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, pending = tempfile.mkstemp(prefix='.dmo-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as output:
            with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
                archive.writestr('manifest.json', json.dumps(MANIFEST))
                archive.writestr('pattern.json', payload)
                if metadata is not None:
                    archive.writestr('studio.json', metadata)
            output.flush()
            os.fsync(output.fileno())
        replace_with_retry(pending, path)
    finally:
        try:
            Path(pending).unlink(missing_ok=True)
        except PermissionError:
            pass
