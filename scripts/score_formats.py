"""Exact attack-time conversion; never quantize tuplets to a 32nd grid."""
from collections import defaultdict
from fractions import Fraction
import io
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile

from studio_score_export import load_score, GM_PITCH
from studio.meter import bar_meters, cell_timing as _cell_timing, sixteenth_steps
from studio.notation_data import tuplet_span
from studio.techniques import TECHNIQUES

FORMATS = {'dmo', 'zip', 'json', 'mid', 'musicxml', 'mxl', 'gtp', 'gp3', 'gp4', 'gp5', 'gp', 'gpx'}
GM_TECHNIQUE_FORMATS = {'mid', 'musicxml', 'mxl', 'gp3', 'gp4', 'gp5', 'gp', 'gpx'}
TECHNIQUE_PITCHES = {37: ("Snare Cross-Stick", "C", 5, "x"),
                     44: ("Pedal Hi-Hat", "D", 4, "x"),
                     53: ("Ride Bell", "F", 5, "diamond")}


def events_in_bar(data, bi, cpb):
    shuffle = data.get('grooveFeel') == 'shuffle-8'
    meters = data.get('meters') or bar_meters(data, data['total'])
    width = sixteenth_steps(meters[bi])
    bars = data.get('bars') or []
    bar = bars[bi] if bi < len(bars) else {}
    techniques = bar.get('cellTechniques') or {}
    events = []
    for di, drum in enumerate(data['drums']):
        if drum not in GM_PITCH:
            if any(data['grid'][di]):
                raise ValueError('Unsupported drum: ' + drum)
            continue
        row = data['grid'][di][bi * cpb:(bi + 1) * cpb]
        if len(row) != cpb:
            raise ValueError(f'Bar {bi + 1} has an incomplete grid row')
        if any(row[width:]):
            raise ValueError(f'Bar {bi + 1} has a note in a padded cell')
        for cell, state in enumerate(row[:width]):
            if not state:
                continue
            kind = 2 if state == 2 or 7 <= state <= 9 else 3 if 10 <= state <= 13 else 1
            positions = []
            if state == 14:
                end = next((i for i in range(cell + 1, width) if row[i]), width)
                for idx in range(cell, end):
                    base_q, half_q = _cell_timing(idx, shuffle)
                    positions.extend((base_q, base_q + half_q))
            else:
                base_q, half_q = _cell_timing(cell, shuffle)
                if state not in (6, 9, 13):
                    positions.append(base_q)
                if state in (4, 6, 7, 9, 11, 13):
                    positions.append(base_q + half_q)
            technique = techniques.get(f'{drum}:{cell}')
            pitch = TECHNIQUES[drum][technique][1] if technique else GM_PITCH[drum]
            events.extend({'q': q, 'pitch': pitch or GM_PITCH[drum], 'kind': kind, 'grace': state == 3} for q in positions)
    tuplets = bar.get('tuplets')
    for tuplet in tuplets or []:
        start, length = tuplet_span(tuplet)
        count = tuplet['count']
        if not (0 <= start < width and 1 <= length <= width - start and count >= 2):
            raise ValueError(f'Bar {bi + 1} tuplet start/len/count out of range: {start}/{length}/{count}')
        for hit in tuplet.get('hits', []):
            if not 0 <= hit['slot'] < count:
                raise ValueError(f'Bar {bi + 1} tuplet slot out of range')
            for drum, kind in hit.get('drums', {}).items():
                if drum not in GM_PITCH:
                    raise ValueError('Unsupported tuplet drum')
                events.append({
                    'q': Fraction(start, 4) + Fraction(hit['slot'] * length, 4 * count),
                    'pitch': GM_PITCH[drum],
                    'kind': kind,
                    'grace': drum in (hit.get('graceDrums') or ()),
                })
    if len({(e['q'], e['pitch']) for e in events}) != len(events):
        raise ValueError('Duplicate simultaneous drum events')
    return sorted(events, key=lambda e: (e['q'], e['pitch']))


def rhythm_parts(length):
    # All representable ordinary, dotted and rational tuplet durations.
    candidates = []
    for value in [1, 2, 4, 8, 16, 32, 64, 128]:
        candidates.extend([(Fraction(4, value), value, False, 1, 1), (Fraction(6, value), value, True, 1, 1)])
        for enters in range(3, 13):
            times = 2 ** int(math.log2(enters))
            if enters != times:
                candidates.append((Fraction(4 * times, value * enters), value, False, enters, times))
    candidates.sort(reverse=True)
    length = Fraction(length)
    result = []
    while length:
        match = next((c for c in candidates if c[0] <= length and length.denominator % c[0].denominator == 0), None)
        if not match or len(result) >= 128:
            raise ValueError('Duration cannot be represented without rounding')
        result.append(match)
        length -= match[0]
    return result


def build_gp(data, bpm, ts, cpb, title):
    import guitarpro as gp
    song = gp.Song()
    song.measureHeaders, song.tracks, song.title, song.tempo = [], [], title, round(bpm)
    track = gp.Track(song, measures=[])
    track.name, track.isPercussionTrack = 'Drums', True
    track.channel.channel = track.channel.effectChannel = 9
    track.strings = [gp.GuitarString(i, 0) for i in range(1, 8)]
    song.tracks.append(track)
    current_tempo = song.tempo
    bar_tempos = data.get('barBpm') or {}
    for bi in range(data['total']):
        bar_tempo = round(float(bar_tempos.get(str(bi + 1), bpm)))
        song.newMeasure()
        beats, denominator = data['meters'][bi]
        song.measureHeaders[-1].timeSignature = gp.TimeSignature(beats, gp.Duration(value=denominator))
        groups = defaultdict(list)
        for event in events_in_bar(data, bi, cpb):
            groups[event['q']].append(event)
        positions = sorted({Fraction(0), *groups.keys()})
        measure = track.measures[-1]
        bar_length = Fraction(beats * 4, denominator)   # this bar's real length in quarter notes
        for vi in range(2):
            voice = measure.voices[vi]
            for i, pos in enumerate(positions):
                end = positions[i + 1] if i + 1 < len(positions) else bar_length
                for part, (_, value, dotted, enters, times) in enumerate(rhythm_parts(end - pos)):
                    notes = groups[pos][vi * 7:(vi + 1) * 7] if part == 0 else []
                    duration = gp.Duration(value=value, isDotted=dotted, tuplet=gp.Tuplet(enters=enters, times=times))
                    beat = gp.Beat(voice, duration=duration, status=gp.BeatStatus.normal if notes else gp.BeatStatus.rest)
                    if pos == 0 and part == 0 and vi == 0 and bar_tempo != current_tempo:
                        mix = gp.MixTableChange()
                        mix.tempo = gp.MixTableItem(value=bar_tempo)
                        beat.effect.mixTableChange = mix
                        current_tempo = bar_tempo
                    for ni, event in enumerate(notes):
                        note = gp.Note(beat, value=event['pitch'], velocity={1: 95, 2: 31, 3: 127}[event['kind']], string=ni + 1, type=gp.NoteType.normal)
                        note.effect.ghostNote, note.effect.accentuatedNote = event['kind'] == 2, event['kind'] == 3
                        if event['grace']:
                            note.effect.grace = gp.GraceEffect(fret=event['pitch'], duration=2, velocity=63, isOnBeat=False)
                        beat.notes.append(note)
                    voice.beats.append(beat)
    return song


def midi_bytes(data, bpm, ts, cpb):
    import mido
    meters = data['meters']
    event_bars = [events_in_bar(data, bi, cpb) for bi in range(data['total'])]
    division = math.lcm(960, *(e['q'].denominator for bar in event_bars for e in bar))
    if division > 32767:
        raise ValueError('MIDI tick resolution exceeds limit')
    midi = mido.MidiFile(ticks_per_beat=division, type=0)
    track = mido.MidiTrack(); midi.tracks.append(track)
    stream = []
    # Bars are laid end to end by their REAL length (a 6/8 bar is 12 cells, not the 16-cell stride),
    # so a mixed-meter score keeps its timing. The meter is restated wherever it changes.
    cursor_bar = 0
    for bi, events in enumerate(event_bars):
        beats, denominator = meters[bi]
        if bi == 0 or meters[bi] != meters[bi - 1]:
            stream.append((cursor_bar, 0, mido.MetaMessage('time_signature', numerator=beats, denominator=denominator)))
        start = cursor_bar
        cursor_bar += int(Fraction(meters[bi][0] * 4, meters[bi][1]) * division)
        tempo = float((data.get('barBpm') or {}).get(str(bi + 1), bpm))
        stream.append((start, 0, mido.MetaMessage('set_tempo', tempo=mido.bpm2tempo(tempo))))
        for event in events:
            if event['grace']:
                raise ValueError('MIDI cannot retain grace notation; export GP/MusicXML or DMO')
            tick = start + int(event['q'] * division)
            stream.append((tick, 2, mido.Message('note_on', channel=9, note=event['pitch'], velocity={1: 95, 2: 31, 3: 127}[event['kind']])))
            stream.append((tick + max(1, division // 64), 1, mido.Message('note_off', channel=9, note=event['pitch'], velocity=0)))
    stream.sort(key=lambda v: (v[0], v[1]))
    cursor = 0
    for tick, _, message in stream:
        track.append(message.copy(time=tick - cursor)); cursor = tick
    track.append(mido.MetaMessage('end_of_track', time=max(0, cursor_bar - cursor)))
    out = io.BytesIO(); midi.save(file=out); return out.getvalue()


def musicxml_bytes(data, bpm, ts, cpb, title):
    root = ET.Element('score-partwise', version='4.0')
    ET.SubElement(ET.SubElement(root, 'work'), 'work-title').text = title
    listing = ET.SubElement(root, 'part-list')
    score_part = ET.SubElement(listing, 'score-part', id='P1')
    ET.SubElement(score_part, 'part-name').text = 'Drums'
    instruments = [*GM_PITCH.items(), *((details[0], pitch) for pitch, details in TECHNIQUE_PITCHES.items())]
    for drum, pitch in instruments:
        instrument = ET.SubElement(score_part, 'score-instrument', id=f'I{pitch}')
        ET.SubElement(instrument, 'instrument-name').text = drum
    for _, pitch in instruments:
        midi = ET.SubElement(score_part, 'midi-instrument', id=f'I{pitch}')
        ET.SubElement(midi, 'midi-channel').text = '10'
        ET.SubElement(midi, 'midi-unpitched').text = str(pitch + 1)
    part = ET.SubElement(root, 'part', id='P1')
    meters = data['meters']
    for bi in range(data['total']):
        events = events_in_bar(data, bi, cpb)
        division = math.lcm(960, *(e['q'].denominator for e in events))
        measure = ET.SubElement(part, 'measure', number=str(bi + 1))
        attributes = ET.SubElement(measure, 'attributes')
        ET.SubElement(attributes, 'divisions').text = str(division)
        # Every measure states its own meter, so a mixed-meter score keeps each bar's signature.
        beats, denominator = meters[bi]
        time_node = ET.SubElement(attributes, 'time'); ET.SubElement(time_node, 'beats').text = str(beats); ET.SubElement(time_node, 'beat-type').text = str(denominator)
        clef = ET.SubElement(attributes, 'clef'); ET.SubElement(clef, 'sign').text = 'percussion'
        direction = ET.SubElement(measure, 'direction'); ET.SubElement(direction, 'direction-type')
        ET.SubElement(direction, 'sound', tempo=str((data.get('barBpm') or {}).get(str(bi + 1), bpm)))
        groups = defaultdict(list)
        for event in events: groups[event['q']].append(event)
        positions = sorted({Fraction(0), *groups.keys()})
        bar_length = Fraction(beats * 4, denominator)   # this bar's real length in quarter notes
        for i, pos in enumerate(positions):
            end = positions[i + 1] if i + 1 < len(positions) else bar_length
            for pi, (length, value, dotted, enters, times) in enumerate(rhythm_parts(end - pos)):
                entries = groups[pos] if pi == 0 else []
                for ni, event in enumerate(entries or [None]):
                    _, step, octave, head = TECHNIQUE_PITCHES.get(event['pitch'], ("", "C", 5, "normal")) if event else ("", "C", 5, "normal")
                    if event and event['grace']:
                        g = ET.SubElement(measure, 'note'); ET.SubElement(g, 'grace', slash='yes'); u = ET.SubElement(g, 'unpitched'); ET.SubElement(u, 'display-step').text = step; ET.SubElement(u, 'display-octave').text = str(octave); ET.SubElement(g, 'instrument', id=f'I{event["pitch"]}'); ET.SubElement(g, 'type').text = '32nd'
                        if head != 'normal':
                            ET.SubElement(g, 'notehead').text = head
                    node = ET.SubElement(measure, 'note')
                    if ni: ET.SubElement(node, 'chord')
                    if event:
                        u = ET.SubElement(node, 'unpitched'); ET.SubElement(u, 'display-step').text = step; ET.SubElement(u, 'display-octave').text = str(octave)
                    else: ET.SubElement(node, 'rest')
                    ET.SubElement(node, 'duration').text = str(int(length * division))
                    if event: ET.SubElement(node, 'instrument', id=f'I{event["pitch"]}')
                    ET.SubElement(node, 'voice').text = '1'
                    ET.SubElement(node, 'type').text = {1:'whole',2:'half',4:'quarter',8:'eighth',16:'16th',32:'32nd',64:'64th',128:'128th'}[value]
                    if dotted: ET.SubElement(node, 'dot')
                    if enters != times:
                        mod = ET.SubElement(node, 'time-modification'); ET.SubElement(mod, 'actual-notes').text = str(enters); ET.SubElement(mod, 'normal-notes').text = str(times)
                    if event and (event['kind'] == 2 or head != 'normal'):
                        attributes = {'parentheses': 'yes'} if event['kind'] == 2 else {}
                        ET.SubElement(node, 'notehead', attributes).text = head
                    if event and event['kind'] == 3: ET.SubElement(ET.SubElement(ET.SubElement(node, 'notations'), 'articulations'), 'accent')
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def refuse_lossy(data, song_dir, format):
    """Raise ``ValueError`` when a third-party format would silently drop part of the score.

    Both export routes call this — the unified ``/api/convert`` and the standalone page's
    ``/api/export-midi`` and ``/api/export-gp5`` — so they refuse exactly the same scores.
    ``format`` is one of ``FORMATS``; DMO, ZIP and JSON never come here because they carry
    everything.
    """
    from scripts.performance import has_advanced_performance, song_performance
    if has_advanced_performance(song_performance(song_dir)):
        raise ValueError('Advanced performance requires DMO; refusing a lossy conversion / 高级演奏请使用 DMO 无损保存')
    if data.get('dynamics'):
        raise ValueError('Dynamics envelopes require DMO; refusing a lossy conversion / 力度渐变请使用 DMO 无损保存')
    for bar in data.get('bars') or []:
        for key, technique in (bar.get('cellTechniques') or {}).items():
            drum = key.rsplit(':', 1)[0]
            if format not in GM_TECHNIQUE_FORMATS or TECHNIQUES[drum][technique][1] is None:
                raise ValueError(f'{format.upper()} cannot preserve {technique}; use DMO / 请使用 DMO 保存鼓件技法')
    if format != 'mid' and data.get('grooveFeel') == 'shuffle-8':
        raise ValueError('Shuffle feel requires DMO or MIDI; refusing a lossy conversion / Shuffle 律动请使用 DMO 无损保存或导出 MIDI')


def export_score(studio, name, format, *, expand_shuffle=False, remove_drums_bgm=None):
    if format not in FORMATS:
        raise ValueError('Unsupported output format')
    data, bpm, ts, cpb = load_score(studio.song_dir(name))
    orig_grid = data['grid']
    from scripts.omr_studio_import import atomic_write
    if expand_shuffle:
        from studio.shuffle_expand import expand_shuffle_backup, expand_shuffle_score
        data = expand_shuffle_score(data, cpb)
        path = studio.song_dir(name) / (name + '.compat.' + format)
        if format in {'dmo', 'zip', 'json'}:
            from document import read_document, write_document
            with tempfile.TemporaryDirectory(prefix='score-compat-') as td:
                tmp_dmo = Path(td) / (name + '.dmo')
                studio.build_zip(name, orig_grid, data['total'],
                                 bpm_override=bpm, bar_bpm=data.get('barBpm'), out_path=tmp_dmo,
                                 remove_drums_bgm=remove_drums_bgm)
                backup, metadata = read_document(tmp_dmo.read_bytes(), True)
            backup = expand_shuffle_backup(backup)
            if isinstance(metadata, dict) and isinstance(metadata.get('score'), dict):
                score_meta = dict(metadata['score'])
                score_meta['grid'] = data['grid']
                score_meta['grooveFeel'] = 'straight'
                score_meta['bars'] = data['bars']
                metadata = {**metadata, 'score': score_meta}
                backup.setdefault('pattern', {})['documentData'] = metadata
            if format == 'dmo':
                write_document(path, backup, metadata); return path
            payload = json.dumps(backup, ensure_ascii=False).encode()
            if format == 'zip':
                out = io.BytesIO()
                with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z: z.writestr('pattern.json', payload)
                payload = out.getvalue()
            atomic_write(path, payload); return path
    else:
        if format == 'dmo':
            return studio.build_zip(name, data['grid'], data['total'], bpm_override=bpm, bar_bpm=data.get('barBpm'),
                                    remove_drums_bgm=remove_drums_bgm)[0]
        path = studio.song_dir(name) / (name + '.' + format)
        if format in {'zip', 'json'}:
            from document import read_document
            backup, _ = read_document(export_score(studio, name, 'dmo', remove_drums_bgm=remove_drums_bgm).read_bytes(), True)
            payload = json.dumps(backup, ensure_ascii=False).encode()
            if format == 'zip':
                out = io.BytesIO()
                with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z: z.writestr('pattern.json', payload)
                payload = out.getvalue()
            atomic_write(path, payload); return path
    from scripts.performance import song_performance
    refuse_lossy(data, song_dir=studio.song_dir(name), format=format)
    if format == 'mid':
        atomic_write(path, midi_bytes(data, bpm, ts, cpb)); return path
    if format in {'musicxml', 'mxl'}:
        payload = musicxml_bytes(data, bpm, ts, cpb, name)
        if format == 'mxl':
            out = io.BytesIO()
            with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
                z.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>')
                z.writestr('score.musicxml', payload)
            payload = out.getvalue()
        atomic_write(path, payload); return path
    import guitarpro as gp
    song = build_gp(data, bpm, ts, cpb, 'Drumaio Score' if format in {'gp', 'gpx'} else name.encode('cp1252', 'strict').decode('cp1252'))
    with tempfile.TemporaryDirectory(prefix='score-export-') as td:
        pending = Path(td) / ('candidate.' + format)
        if format == 'gtp':
            from legacy_gtp import write_gtp
            measures = []
            for bi in range(data['total']):
                events = events_in_bar(data, bi, cpb)
                if any(e['q'].denominator & (e['q'].denominator - 1) for e in events):
                    raise ValueError('GTP cannot represent tuplets without loss')
                # Each measure states its own meter and real length, so a 7/8 bar in a 4/4-stride
                # score is filed as 7/8 (3.5 quarter notes), never padded out to a 4/4 bar.
                beats, denominator = data['meters'][bi]
                measures.append({'bpm': round(float((data.get('barBpm') or {}).get(str(bi + 1), bpm))), 'meter':[beats, denominator], 'length_q':str(Fraction(beats * 4, denominator)), 'section':None, 'voices':[{'beats':[{'q':str(e['q']), 'length_q':'1/8', 'text':'', 'notes':[{'attack':True,'pitch':e['pitch'],'ghost':e['kind']==2,'accent':e['kind']==3,'grace':{'pitch':e['pitch']} if e['grace'] else None}]} for e in events]}]})
            write_gtp({'metadata':{'title':name},'measures':measures}, pending)
        elif format in {'gp3', 'gp4', 'gp5'}:
            if format in {'gp3', 'gp4'} and any(
                beat.notes for measure in song.tracks[0].measures for beat in measure.voices[1].beats
            ):
                raise ValueError(f'{format.upper()} cannot preserve more than seven simultaneous drum hits')
            if format == 'gp3' and any(e['grace'] for bi in range(data['total']) for e in events_in_bar(data, bi, cpb)):
                raise ValueError('GP3 cannot preserve grace notation in this writer')
            gp.write(song, str(pending), version={'gp3':(3,0,0),'gp4':(4,0,6),'gp5':(5,1,0)}[format])
            reread = gp.parse(str(pending))
            if len(reread.measureHeaders) != data['total']:
                raise ValueError('Guitar Pro readback failed')
        else:
            bridge = Path(td) / 'bridge.gp5'; gp.write(song, str(bridge), version=(5,1,0))
            runtime = os.environ.get('DRUMAIO_NODE') or shutil.which('node')
            proc = subprocess.run([runtime, str(studio.CODE_ROOT / 'build' / 'modern-gp.cjs'), str(bridge), str(pending), format, name], capture_output=True, timeout=60, env={**os.environ, 'ELECTRON_RUN_AS_NODE':'1'})
            if proc.returncode:
                raise ValueError('Modern GP conversion failed: ' + proc.stderr.decode('utf-8', errors='replace')[-500:])
        atomic_write(path, pending.read_bytes())
    return path
