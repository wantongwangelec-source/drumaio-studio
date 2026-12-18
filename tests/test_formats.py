import json
import os
from pathlib import Path
import subprocess
import sys
import pytest
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from scripts import omr_studio as studio
from scripts.score_formats import export_score


@pytest.fixture
def score(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    path = tmp_path / 'music' / 'Test'
    path.mkdir(parents=True)
    grid = [[0] * 16 for _ in studio.DRUMS]
    grid[studio.DRUMS.index('Kick')][0] = 1
    grid[studio.DRUMS.index('Snare')][4] = 10
    grid[studio.DRUMS.index('Hi-Hat Closed')][8] = 4
    data = {'total': 1, 'grid': grid, 'drums': studio.DRUMS, 'cellsPerBar': 16, 'ts': 4, 'bpm': 120, 'source': 'score', 'bars': [{'tuplets': [{'start': 12, 'len': 4, 'count': 3, 'rows': ['Snare'], 'hits': [{'slot': i, 'drums': {'Snare': 1}} for i in range(3)]}]}]}
    (path / 'annotated_grid.json').write_text(json.dumps(data))
    return data


@pytest.mark.parametrize('format', ['gp3', 'gp4', 'gp5', 'gp', 'gpx', 'musicxml', 'mxl', 'mid', 'dmo', 'json', 'zip'])
def test_real_format_roundtrip(score, format):
    path = export_score(studio, 'Test', format)
    assert path.exists() and path.stat().st_size > 20
    if format in {'dmo', 'zip', 'json'}:
        from scripts.omr_studio_import import parse_score
        parsed = parse_score(path.name, path.read_bytes())
    else:
        parser = studio.CODE_ROOT / 'build' / 'score-parser.cjs'
        proc = subprocess.run(['node', str(parser), str(path), path.name], capture_output=True, text=True)
        assert proc.returncode == 0, proc.stderr
        parsed = json.loads(proc.stdout)
    p = parsed['pattern']
    assert p['bars'] == 1
    assert p['grid'][p['drums'].index('Kick')][0] == 1
    assert any(t['count'] == 3 for t in p.get('barTuplets', {}).get('0', []))


def test_legacy_rejects_tuplets_and_unknown_format(score):
    with pytest.raises(ValueError, match='[Tt]uplet|GTP'):
        export_score(studio, 'Test', 'gtp')
    with pytest.raises(ValueError):
        export_score(studio, 'Test', '../../bad')


@pytest.mark.parametrize('format', ['gp3', 'gp4'])
def test_single_voice_formats_refuse_a_chord_that_needs_two_voices(score, format):
    score['grid'] = [[1] + [0] * 15 for _ in studio.DRUMS]
    (studio.song_dir('Test') / 'annotated_grid.json').write_text(json.dumps(score))
    with pytest.raises(ValueError, match='simultaneous'):
        export_score(studio, 'Test', format)
    assert not (studio.song_dir('Test') / f'Test.{format}').exists()

    import guitarpro
    written = guitarpro.parse(str(export_score(studio, 'Test', 'gp5')))
    voices = written.tracks[0].measures[0].voices
    assert sum(len(voice.beats[0].notes) for voice in voices) == len(studio.DRUMS)


def test_gtp_real_gp2_roundtrip(score):
    data=score.copy();data['bars']=[{}]
    (studio.song_dir('Test')/'annotated_grid.json').write_text(json.dumps(data))
    path=export_score(studio,'Test','gtp')
    assert b'FICHIER GUITAR PRO v2.21' in path.read_bytes()[:31]
    from scripts.omr_studio_import import parse_score
    result=parse_score(path.name,path.read_bytes())
    assert result['pattern']['grid']==data['grid']


def test_advanced_overlay_saved_and_lossy_conversions_refused(score):
    from scripts.document import read_document
    performance=json.loads((studio.CODE_ROOT/'schema/examples/advanced-performance.json').read_text(encoding='utf-8'))
    source={'pattern':{'performance':performance,'vendor':{'keep':True}}}
    (studio.song_dir('Test')/'document_source.json').write_text(json.dumps(source))
    for fmt in ['dmo','zip','json']:
        path=export_score(studio,'Test',fmt)
        if fmt=='dmo': result=read_document(path.read_bytes(),True)[0]
        elif fmt=='json':result=json.loads(path.read_bytes())
        else:
            import zipfile
            with zipfile.ZipFile(path) as z:result=json.loads(z.read('pattern.json'))
        assert result['pattern']['performance']==performance
        assert result['pattern']['vendor']=={'keep':True}
    for fmt in ['mid','gp','gp5','musicxml','mxl','gtp']:
        with pytest.raises(ValueError,match='[Pp]erformance|高级'):
            export_score(studio,'Test',fmt)
    before=(studio.song_dir('Test')/'annotated_grid.json').read_bytes()
    with pytest.raises(ValueError):
        studio._write_annotated('Test',score['grid'],1,ts=1)
    assert (studio.song_dir('Test')/'annotated_grid.json').read_bytes()==before


def test_shuffle_8_dmo_midi_exact_and_lossy_formats_refused(tmp_path, monkeypatch):
    from fractions import Fraction
    import mido
    from scripts.document import read_document
    from scripts.score_formats import events_in_bar

    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    sdir = tmp_path / 'music' / 'LemonShuffle'
    sdir.mkdir(parents=True)
    grid = [[0] * 16 for _ in studio.DRUMS]
    grid[studio.DRUMS.index('Hi-Hat Closed')][0] = 1
    grid[studio.DRUMS.index('Hi-Hat Closed')][2] = 1
    grid[studio.DRUMS.index('Kick')][0] = 1
    data = {
        'total': 1, 'grid': grid, 'drums': studio.DRUMS, 'cellsPerBar': 16,
        'ts': 4, 'bpm': 87, 'source': 'score', 'grooveFeel': 'shuffle-8', 'bars': [{}],
    }
    (sdir / 'annotated_grid.json').write_text(json.dumps(data), encoding='utf-8')

    ev = events_in_bar(data, 0, 16)
    hh_qs = [e['q'] for e in ev if e['pitch'] == 42]
    assert hh_qs == [Fraction(0), Fraction(2, 3)]

    dmo_path = export_score(studio, 'LemonShuffle', 'dmo')
    backup, _ = read_document(dmo_path.read_bytes(), True)
    assert backup['pattern']['grooveFeel'] == 'shuffle-8'

    from scripts.omr_studio_import import parse_score
    reimported = parse_score(dmo_path.name, dmo_path.read_bytes())
    assert reimported['pattern']['grooveFeel'] == 'shuffle-8'

    mid_path = export_score(studio, 'LemonShuffle', 'mid')
    mid = mido.MidiFile(str(mid_path))
    hh_ticks = []
    tick = 0
    for msg in mid.tracks[0]:
        tick += msg.time
        if msg.type == 'note_on' and msg.note == 42 and msg.velocity > 0:
            hh_ticks.append(tick)
    assert hh_ticks == [0, int(mid.ticks_per_beat * 2 // 3)]

    for lossy_fmt in ['gp5', 'gp', 'musicxml', 'mxl', 'gtp']:
        with pytest.raises(ValueError, match='Shuffle|DMO'):
            export_score(studio, 'LemonShuffle', lossy_fmt)
