"""Confined read-only helper CLI for autonomous Local CLI AI transcription (Route B).

All inputs and outputs are strictly confined inside the caller-supplied `--work-dir`.
Never modifies the user's song library (`music/`).
"""

from __future__ import annotations

import argparse
import base64
import json
import sys
from pathlib import Path
from typing import Any

CODE_ROOT = Path(__file__).resolve().parent.parent
if str(CODE_ROOT) not in sys.path:
    sys.path.insert(0, str(CODE_ROOT))
SCRIPTS_DIR = CODE_ROOT / 'scripts'
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))


def _emit(payload: dict[str, Any], exit_code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False))
    sys.exit(exit_code)


def _resolve_inside(work_dir: Path, rel_or_abs: str) -> Path:
    root = work_dir.resolve()
    candidate = Path(rel_or_abs)
    resolved = candidate.resolve() if candidate.is_absolute() else (root / candidate).resolve()
    try:
        resolved.relative_to(root)
    except ValueError as exc:
        raise ValueError(f'Path escapes work directory: {rel_or_abs}') from exc
    return resolved


def _find_source(work_dir: Path) -> tuple[Path, str]:
    meta_path = work_dir / 'source_meta.json'
    meta_filename = ''
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding='utf-8'))
            if isinstance(meta, dict) and isinstance(meta.get('filename'), str):
                meta_filename = meta['filename'].strip()
        except (OSError, json.JSONDecodeError):
            pass
    for child in sorted(work_dir.iterdir()):
        if child.is_file() and child.name.startswith('source.') and child.name != 'source_meta.json':
            return child, meta_filename or child.name
    raise ValueError('No source.* file found in work directory')


def _parse_page_spec(spec: str, page_count: int) -> list[int]:
    pages: list[int] = []
    for raw_part in str(spec or '').split(','):
        part = raw_part.strip()
        if not part:
            continue
        if '-' in part:
            left, right = part.split('-', 1)
            start = max(1, int(left.strip()))
            end = min(page_count, int(right.strip()))
            for p in range(start, end + 1):
                if p not in pages:
                    pages.append(p)
        else:
            p = int(part)
            if 1 <= p <= page_count and p not in pages:
                pages.append(p)
    return pages


def _cmd_probe(work_dir: Path) -> dict[str, Any]:
    from scripts import desktop_api
    src_path, filename = _find_source(work_dir)
    raw = src_path.read_bytes()
    meta = desktop_api.probe_source_meta(raw, filename)
    meta['ok'] = True
    meta['sourcePath'] = str(src_path)
    return meta


def _cmd_extract_frames(work_dir: Path, args: argparse.Namespace) -> dict[str, Any]:
    import imageio_ffmpeg
    import shutil
    from scripts import desktop_api

    src_path, filename = _find_source(work_dir)
    raw = src_path.read_bytes()
    out_dir = _resolve_inside(work_dir, 'frames')
    out_dir.mkdir(parents=True, exist_ok=True)
    ffmpeg = shutil.which('ffmpeg') or imageio_ffmpeg.get_ffmpeg_exe()

    saved: list[dict[str, Any]] = []
    if args.smart:
        images, meta = desktop_api._sample_video_frames_smart(raw, filename, max_frames=max(1, int(args.max)))
        for idx, (label, b64) in enumerate(images, start=1):
            p = out_dir / f'frame_{idx:03d}.jpg'
            p.write_bytes(base64.b64decode(b64))
            saved.append({'label': label, 'path': str(p)})
        return {'ok': True, 'frames': saved, 'sampling': meta}

    duration, fps = desktop_api._probe_video_meta(ffmpeg, src_path)
    max_sec = max(0.0, duration - 1.0 / max(fps, 1.0))
    if args.times:
        positions = [max(0.0, min(max_sec, float(t.strip()))) for t in args.times.split(',') if t.strip()]
    else:
        start = max(0.0, float(args.start if args.start is not None else 0.0))
        end = min(max_sec, float(args.end if args.end is not None else max_sec))
        if end < start:
            end = start
        count = max(1, min(120, int(args.count)))
        if count == 1:
            positions = [start]
        else:
            positions = [start + i * (end - start) / (count - 1) for i in range(count)]

    for idx, sec in enumerate(positions, start=1):
        label, b64 = desktop_api._extract_jpeg_at(ffmpeg, src_path, sec)
        p = out_dir / f'frame_{idx:03d}.jpg'
        p.write_bytes(base64.b64decode(b64))
        saved.append({'label': label, 'sec': round(sec, 3), 'path': str(p)})
    return {'ok': True, 'durationSec': round(duration, 3), 'frames': saved}


def _cmd_render_pdf(work_dir: Path, args: argparse.Namespace) -> dict[str, Any]:
    import pypdfium2 as pdfium
    from scripts import desktop_api

    src_path, _filename = _find_source(work_dir)
    if src_path.suffix.lower() != '.pdf':
        raise ValueError('Source file is not a PDF')
    raw = src_path.read_bytes()
    out_dir = _resolve_inside(work_dir, 'pages')
    out_dir.mkdir(parents=True, exist_ok=True)
    max_dim = max(400, min(3200, int(args.max_dim)))

    saved: list[dict[str, Any]] = []
    with pdfium.PdfDocument(raw) as doc:
        total = len(doc)
        wanted = _parse_page_spec(args.pages, total) if args.pages else list(range(1, min(total, 12) + 1))
        if not wanted:
            raise ValueError('No valid PDF pages selected')
        for page_num in wanted:
            page = doc[page_num - 1]
            scale = min(2.0, max_dim / max(page.get_size()))
            bitmap = page.render(scale=scale)
            try:
                pil_img = bitmap.to_pil().convert('RGB')
                p = out_dir / f'page_{page_num:03d}.jpg'
                p.write_bytes(base64.b64decode(desktop_api._encode_jpeg_b64(pil_img)))
                saved.append({'page': page_num, 'path': str(p)})
            finally:
                bitmap.close()
                page.close()
    return {'ok': True, 'pageCount': total, 'pages': saved}


def _cmd_extract_audio(work_dir: Path) -> dict[str, Any]:
    from scripts import desktop_api, omr_studio_import

    src_path, filename = _find_source(work_dir)
    suffix = src_path.suffix.lower()
    raw = src_path.read_bytes()
    out_path = _resolve_inside(work_dir, 'audio.mp3')
    if suffix in desktop_api.VIDEO_EXTS:
        mp3_bytes = desktop_api._extract_video_audio_mp3(raw, filename)
        if not mp3_bytes:
            return {'ok': False, 'error': 'Video has no extractable audio track'}
    elif suffix in desktop_api.AUDIO_EXTS:
        mp3_bytes = omr_studio_import.convert_audio(raw, suffix)
    else:
        return {'ok': False, 'error': f'Unsupported format for audio extraction: {suffix}'}
    out_path.write_bytes(mp3_bytes)
    return {'ok': True, 'path': str(out_path), 'bytes': len(mp3_bytes)}


def _cmd_parse_score(work_dir: Path) -> dict[str, Any]:
    from scripts import omr_studio_import

    src_path, filename = _find_source(work_dir)
    raw = src_path.read_bytes()
    parsed = omr_studio_import.parse_score(filename, raw)
    out_path = _resolve_inside(work_dir, 'parsed_score.json')
    out_path.write_text(json.dumps(parsed, ensure_ascii=False, indent=2), encoding='utf-8')
    pat = parsed.get('pattern') if isinstance(parsed, dict) and isinstance(parsed.get('pattern'), dict) else {}
    raw_tuplets = pat.get('barTuplets') or {}
    tuplet_bars = sorted(int(k) + 1 for k, v in raw_tuplets.items() if str(k).isdigit() and v)
    return {
        'ok': True,
        'path': str(out_path),
        'format': parsed.get('format') or src_path.suffix.lstrip('.').lower(),
        'bars': pat.get('bars', 0),
        'bpm': pat.get('bpm', 120),
        'timeSignature': pat.get('timeSignature'),
        'barTimeSignatures': pat.get('barTimeSignatures') or {},
        'drums': pat.get('drums') or [],
        'tupletBars': tuplet_bars,
        'warnings': list(parsed.get('warnings') or (parsed.get('studio') or {}).get('warnings') or []),
    }


def _cmd_run_adt(work_dir: Path) -> dict[str, Any]:
    """Run the bundled ADT pipeline inside the work directory. Its output is a draft for review."""
    from contextlib import redirect_stdout

    # The pipeline logs to stdout, which this helper reserves for one JSON reply.
    with redirect_stdout(sys.stderr):
        from scripts import omr_studio as studio
        try:
            from drummer_adt.pipeline import run_pipeline
        except ImportError as exc:
            return {
                'ok': False,
                'error': f'Local ADT dependencies are not installed ({exc}); return {{"action":"delegate_local_adt","reason":"..."}} to let Drumaio run local ADT directly.',
            }
        src_path, filename = _find_source(work_dir)
        audio_path = _resolve_inside(work_dir, 'audio.mp3')
        target = audio_path if audio_path.is_file() else src_path
        out_path = _resolve_inside(work_dir, 'adt_draft.json')
        try:
            res = run_pipeline(target, _resolve_inside(work_dir, 'adt/grid.json'), skip_separation=True,
                               transcriber=studio._default_adt_transcriber(), workdir=_resolve_inside(work_dir, 'adt'))
            out_path.write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding='utf-8')
        except Exception as exc:
            return {'ok': False, 'error': str(exc)}
    pattern = res.get('pattern') or {}
    return {'ok': True, 'path': str(out_path), 'source': filename,
            'bars': pattern.get('bars'), 'bpm': pattern.get('bpm')}


def _cmd_validate_candidate(work_dir: Path, target_file: str) -> dict[str, Any]:
    from scripts import desktop_api, omr_studio as studio

    path = _resolve_inside(work_dir, target_file)
    if not path.is_file():
        raise ValueError(f'File not found: {target_file}')
    data = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(data, dict):
        raise ValueError('Candidate JSON must be an object')
    src_path, filename = _find_source(work_dir)
    raw = src_path.read_bytes()
    finalized = desktop_api._finalize_ai_candidate(
        data,
        raw,
        filename,
        'validator',
        [],
        {'mode': 'validate', 'selectedFrames': 0, 'truncated': False},
        studio,
    )
    pat = finalized['pattern']
    return {
        'ok': True,
        'bars': pat['bars'],
        'bpm': pat['bpm'],
        'events': len(finalized['events']),
        'warnings': finalized['warnings'],
        'playability': [f for f in desktop_api._candidate_check(finalized)['findings'] if f['severity'] != 'info'][:40],
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description='Drumaio AI Transcription Helper Tools')
    parser.add_argument('--work-dir', required=True)
    sub = parser.add_subparsers(dest='cmd', required=True)

    sub.add_parser('probe')

    p_frames = sub.add_parser('extract-frames')
    p_frames.add_argument('--smart', action='store_true')
    p_frames.add_argument('--max', type=int, default=24)
    p_frames.add_argument('--start', type=float, default=None)
    p_frames.add_argument('--end', type=float, default=None)
    p_frames.add_argument('--count', type=int, default=12)
    p_frames.add_argument('--times', type=str, default='')

    p_pdf = sub.add_parser('render-pdf')
    p_pdf.add_argument('--pages', type=str, default='')
    p_pdf.add_argument('--max-dim', type=int, default=2400)

    sub.add_parser('extract-audio')
    sub.add_parser('parse-score')
    sub.add_parser('run-adt')

    p_val = sub.add_parser('validate-candidate')
    p_val.add_argument('file')

    args = parser.parse_args(argv)
    work_dir = Path(args.work_dir).resolve()
    if not work_dir.is_dir():
        _emit({'ok': False, 'error': f'Work dir does not exist: {work_dir}'}, 1)

    try:
        if args.cmd == 'probe':
            res = _cmd_probe(work_dir)
        elif args.cmd == 'extract-frames':
            res = _cmd_extract_frames(work_dir, args)
        elif args.cmd == 'render-pdf':
            res = _cmd_render_pdf(work_dir, args)
        elif args.cmd == 'extract-audio':
            res = _cmd_extract_audio(work_dir)
        elif args.cmd == 'parse-score':
            res = _cmd_parse_score(work_dir)
        elif args.cmd == 'run-adt':
            res = _cmd_run_adt(work_dir)
        elif args.cmd == 'validate-candidate':
            res = _cmd_validate_candidate(work_dir, args.file)
        else:
            raise ValueError(f'Unknown subcommand: {args.cmd}')
        _emit(res, 0 if res.get('ok', True) else 1)
    except Exception as exc:
        _emit({'ok': False, 'error': str(exc)}, 1)


if __name__ == '__main__':
    main()
