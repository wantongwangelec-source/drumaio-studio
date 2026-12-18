"""Meters with a note value other than 4 survive every export and import.

6/8 must come back as 6/8, never as the same-length 3/4. Before this, import refused any
denominator but 4 and every exporter wrote a denominator of 4.
"""
import io
import json
import subprocess
import sys
from fractions import Fraction
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from scripts import omr_studio as studio
from scripts.score_formats import export_score
from scripts.studio_score_export import load_score


def _grid(total, stride, hits=()):
    grid = [[0] * (total * stride) for _ in studio.DRUMS]
    for drum, col in hits:
        grid[studio.DRUMS.index(drum)][col] = 1
    return grid


@pytest.fixture
def six_eight(tmp_path, monkeypatch):
    """One bar of 6/8: twelve cells, a kick on the dotted-quarter beats."""
    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    path = tmp_path / 'music' / 'SixEight'
    path.mkdir(parents=True)
    data = {'total': 1, 'grid': _grid(1, 12, [('Kick', 0), ('Kick', 6)]), 'drums': studio.DRUMS,
            'cellsPerBar': 12, 'ts': 6, 'timeSignature': [6, 8], 'bpm': 120, 'source': 'score',
            'bars': [{}]}
    (path / 'annotated_grid.json').write_text(json.dumps(data))
    return data


def _read_back(path, format):
    if format in {'dmo', 'zip', 'json'}:
        from scripts.omr_studio_import import parse_score
        return parse_score(path.name, path.read_bytes())['pattern']
    parser = studio.CODE_ROOT / 'build' / 'score-parser.cjs'
    proc = subprocess.run(['node', str(parser), str(path), path.name], capture_output=True, text=True)
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout)['pattern']


@pytest.mark.parametrize('format', ['gp3', 'gp4', 'gp5', 'gp', 'gpx', 'musicxml', 'mxl', 'mid', 'dmo', 'json', 'zip'])
def test_six_eight_survives_every_format(six_eight, format):
    path = export_score(studio, 'SixEight', format)
    assert path.exists()
    p = _read_back(path, format)
    assert p['timeSignature'] == [6, 8], f'{format} turned 6/8 into {p["timeSignature"]}'
    # Twelve sixteenth cells: a 6/8 bar, not a 16-cell 4/4 bar with padding.
    assert len(p['grid'][p['drums'].index('Kick')]) == 12


def test_six_eight_survives_gtp(six_eight):
    """GP2.21 is read back with the project's own reader: the bundled GP3-8 parser cannot read it.

    Before the fix this export did not merely lose the meter, it raised 'GP2 incomplete bar',
    because a twelve-cell bar was filed as 6/4 and came up three quarter notes short.
    """
    from legacy_gtp import read_gtp
    read = read_gtp(export_score(studio, 'SixEight', 'gtp').read_bytes(), details=True)
    assert [list(m) for m in read['meters']] == [[6, 8]]
    # Kicks on the two dotted-quarter beats: cells 0 and 6 of the twelve-cell bar.
    kicks = []
    for _bi, q, pitch, _velocity in read['notes']:
        if pitch == 36:
            kicks.append(q)
    assert sorted(kicks) == [Fraction(0), Fraction(3, 2)], f'kicks at {kicks}'


def test_seven_eight_is_not_rounded_to_the_nearest_four(six_eight):
    # 7/8 is 14 cells: not a multiple of four, so it cannot be expressed as x/4 at all.
    data = dict(six_eight, timeSignature=[7, 8], ts=7, cellsPerBar=14,
                grid=_grid(1, 14, [('Kick', 0)]))
    (studio.song_dir('SixEight') / 'annotated_grid.json').write_text(json.dumps(data))
    p = _read_back(export_score(studio, 'SixEight', 'mid'), 'mid')
    assert p['timeSignature'] == [7, 8]


def test_load_score_reads_the_note_value(six_eight):
    _, bpm, ts, cpb = load_score(studio.song_dir('SixEight'))
    assert (ts, cpb) == (6, 12)


def _write_mixed_meter_score(root):
    """A 4/4 bar followed by a 7/8 bar: stride 16, the 7/8 bar is 14 cells with 2 padding columns."""
    path = root / 'music' / 'Mixed'
    path.mkdir(parents=True)
    data = {'total': 2, 'grid': _grid(2, 16, [('Kick', 0), ('Kick', 16)]), 'drums': studio.DRUMS,
            'cellsPerBar': 16, 'ts': 4, 'timeSignature': [4, 4], 'bpm': 120, 'source': 'score',
            'bars': [{}, {'meter': [7, 8]}]}
    (path / 'annotated_grid.json').write_text(json.dumps(data))
    return data


def test_mixed_meter_gtp_keeps_each_bars_own_meter(tmp_path, monkeypatch):
    """GTP lays its measures out itself, so it must use each bar's own meter and length.

    Writing the score-wide `[ts, 4]` and the `cpb / 4` stride for every measure would file the
    7/8 bar as a 4/4 bar: the wrong signature, and a bar a quarter note too long.
    """
    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    _write_mixed_meter_score(tmp_path)
    path = export_score(studio, 'Mixed', 'gtp')
    from legacy_gtp import read_gtp
    written = read_gtp(path.read_bytes(), details=True)
    assert [list(m) for m in written['meters']] == [[4, 4], [7, 8]], f'GTP wrote {written["meters"]}'


def test_mixed_meter_midi_keeps_each_bars_own_length(tmp_path, monkeypatch):
    """Playback timing: a 7/8 bar is 3.5 quarter notes long, never the 4 of the 4/4 stride."""
    import mido
    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    _write_mixed_meter_score(tmp_path)
    midi = mido.MidiFile(file=io.BytesIO(export_score(studio, 'Mixed', 'mid').read_bytes()))
    signatures = [(m.numerator, m.denominator) for m in midi
                  if isinstance(m, mido.MetaMessage) and m.type == 'time_signature']
    assert signatures == [(4, 4), (7, 8)], f'MIDI restated {signatures}'
    # Bar 2's kick lands where its bar really starts, one beat before a 4/4 bar 2 would.
    track = midi.tracks[0]
    kicks, elapsed = [], 0
    for msg in track:
        elapsed += msg.time
        if isinstance(msg, mido.Message) and msg.type == 'note_on':
            kicks.append(elapsed)
    assert kicks == [0, 4 * midi.ticks_per_beat], f'kicks at {kicks} ticks'


def test_import_accepts_a_denominator_other_than_four(tmp_path, monkeypatch):
    """A drummer backup in 6/8 imports instead of being refused."""
    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    (tmp_path / 'music').mkdir(parents=True)
    from scripts.omr_studio_import import score_payload
    pattern = {'id': 'x', 'name': 'X', 'bpm': 120, 'timeSignature': [6, 8], 'bars': 1,
               'drums': ['Kick'], 'grid': [[1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
               'createdAt': 0, 'updatedAt': 0}
    stored = score_payload(studio, {'pattern': pattern}, 'X')
    assert stored['ts'] == 6 and stored['cellsPerBar'] == 12
    assert stored['timeSignature'] == [6, 8]
    assert len(stored['grid'][studio.DRUMS.index('Kick')]) == 12


def test_import_still_refuses_meters_drummer_refuses(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    (tmp_path / 'music').mkdir(parents=True)
    from scripts.omr_studio_import import ImportFailure, score_payload
    for signature in ([6, 5], [17, 4], [0, 4]):
        pattern = {'id': 'x', 'name': 'X', 'bpm': 120, 'timeSignature': signature, 'bars': 1,
                   'drums': ['Kick'], 'grid': [[1] * 12], 'createdAt': 0, 'updatedAt': 0}
        with pytest.raises(ImportFailure):
            score_payload(studio, {'pattern': pattern}, 'X')


def test_dmo_export_preserves_removed_values_and_unknown_pattern_fields(tmp_path, monkeypatch):
    from scripts.document import read_document

    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    _write_mixed_meter_score(tmp_path)
    folder = studio.song_dir('Mixed')
    path = folder / 'annotated_grid.json'
    stored = json.loads(path.read_text())
    (folder / 'omr_grid.json').write_text(json.dumps({**stored, 'grooveFeel': 'shuffle-8'}))
    stored['bars'][1].pop('meter')
    studio._write_annotated('Mixed', stored['grid'], stored['total'], bpm=120, ts=4,
                            bars=stored['bars'], groove_feel='straight')
    (folder / 'document_source.json').write_text(json.dumps({'pattern': {
        'barTimeSignatures': {'1': [7, 8]},
        'barTuplets': {'0': [{'start': 4, 'len': 4, 'count': 3, 'hits': []}]},
        'dynamics': [{'start': 4, 'len': 4, 'mode': 'cresc'}],
        'grooveFeel': 'shuffle-8',
        'vendor': {'keep': True},
    }}))
    backup, _ = read_document(export_score(studio, 'Mixed', 'dmo').read_bytes(), True)
    pattern = backup['pattern']
    assert {'barTimeSignatures', 'barTuplets', 'dynamics', 'grooveFeel'}.isdisjoint(pattern)
    assert pattern['vendor'] == {'keep': True}


def test_dmo_accepts_tuplet_only_china_as_a_declared_drum(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    data = _write_mixed_meter_score(tmp_path)
    data['bars'][0]['tuplets'] = [
        {'start': 4, 'len': 4, 'count': 3, 'rows': ['China'], 'hits': [{'slot': 0, 'drums': {'China': 1}}]},
    ]
    (studio.song_dir('Mixed') / 'annotated_grid.json').write_text(json.dumps(data))
    pattern = _read_back(export_score(studio, 'Mixed', 'dmo'), 'dmo')
    assert 'China' in pattern['drums']
    assert pattern['barTuplets']['0'][0]['hits'] == [{'slot': 0, 'drums': {'China': 1}}]


def test_tuplet_in_padding_is_refused_on_save_import_and_conversion(tmp_path, monkeypatch):
    from scripts.omr_studio_import import ImportFailure, score_payload

    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    data = _write_mixed_meter_score(tmp_path)
    folder = studio.song_dir('Mixed')
    path = folder / 'annotated_grid.json'
    original = path.read_bytes()
    tuplet = {'start': 13, 'len': 3, 'count': 3, 'hits': [{'slot': 2, 'drums': {'Kick': 1}}]}
    data['bars'][1]['tuplets'] = [tuplet]
    with pytest.raises(ValueError, match='tuplet.*out of range'):
        studio._write_annotated('Mixed', data['grid'], 2, ts=4, bars=data['bars'])
    assert path.read_bytes() == original

    pattern = {'bars': 2, 'bpm': 120, 'timeSignature': [4, 4], 'barTimeSignatures': {'1': [7, 8]},
               'barTuplets': {'1': [tuplet]}, 'drums': studio.DRUMS, 'grid': data['grid']}
    with pytest.raises(ImportFailure, match='tuplet.*out of range'):
        score_payload(studio, {'pattern': pattern}, 'Mixed')

    path.write_text(json.dumps(data))
    with pytest.raises(ValueError, match='tuplet.*out of range'):
        export_score(studio, 'Mixed', 'mid')
