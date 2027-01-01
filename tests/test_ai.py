import io
import json
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from scripts import omr_studio as studio
from scripts import desktop_api as api


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, 'ROOT', tmp_path)
    (tmp_path/'music').mkdir()
    api.PENDING.clear()
    with TestClient(studio.app, base_url='http://localhost') as c:
        yield c


def picture():
    out=io.BytesIO();Image.new('RGB',(100,100),'white').save(out,'JPEG');return out.getvalue()


def candidate():
    grid=[[0]*16 for d in studio.DRUMS];grid[studio.DRUMS.index("Kick")][0]=1
    return {'pattern':{'id':'c','name':'c','bars':1,'bpm':120,'timeSignature':[4,4],'drums':studio.DRUMS,'grid':grid,'createdAt':0,'updatedAt':0},'warnings':['candidate'], 'events':[{'bar':1,'q':'0/1','drum':'Kick','state':1,'evidence':'observed','source':'image 1'}],'complete':True}


def test_image_pdf_and_video_boundaries():
    assert api.vision_images(picture(),'score.jpg')[0][0]=='image 1'
    from pypdf import PdfWriter
    pdf=PdfWriter();pdf.add_blank_page(100,100);out=io.BytesIO();pdf.write(out);assert api.vision_images(out.getvalue(),'score.pdf')[0][0]=='page 1'
    with pytest.raises(ValueError):api.vision_images(b'invalid','score.unknown')
    with pytest.raises(ValueError):api.vision_images(b'invalid','score.mp4')


def test_review_transaction_and_expired_candidate(client,monkeypatch):
    result=candidate();result.update(format='ai-candidate',studio={'warnings':['candidate'],'events':result['events']})
    monkeypatch.setattr(api,'analyze',lambda *a:result)
    r=client.post('/api/ai/analyze',files={'file':('page.jpg',picture())},data={'endpoint':'http://example.test/chat','model':'vision'})
    assert r.status_code==200,r.text
    assert not list((studio.ROOT/'music').iterdir())
    token=r.json()['token'];r=client.post('/api/ai/import',json={'token':token,'name':'Candidate'})
    assert r.status_code==200,r.text
    assert (studio.song_dir('Candidate')/'document_studio.json').exists()
    assert client.get('/api/videos').json()['videos'][0]['reviewStatus']=='candidate'
    assert client.post('/api/ai/import',json={'token':token,'name':'Again'}).status_code==409
    assert client.get('/api/document?name=Candidate').content[:2]==b'PK'


def test_bad_analysis_and_session_guard_never_modify_library(client,monkeypatch):
    def fail(*args):raise ValueError('invalid response')
    monkeypatch.setattr(api,'analyze',fail)
    r=client.post('/api/ai/analyze',files={'file':('page.jpg',picture())},data={'endpoint':'http://example.test/chat','model':'vision'})
    assert r.status_code==400
    assert not list((studio.ROOT/'music').iterdir())
    monkeypatch.setenv('DRUMAIO_SESSION','test-session')
    assert client.get('/api/songs').status_code==401
    assert client.get('/api/songs',headers={'X-Drumaio-Session':'test-session'}).status_code==200


def test_analyze_validation_uses_mocked_endpoint(monkeypatch):
    value=candidate()
    class Response:
        status_code=200
        content=b'ok'
        def json(self):return {'choices':[{'finish_reason':'stop','message':{'content':json.dumps(value)}}]}
    class Client:
        def __init__(self,**kwargs):pass
        def __enter__(self):return self
        def __exit__(self,*args):pass
        def post(self,*args,**kwargs):return Response()
    monkeypatch.setattr(api.httpx,'Client',Client)
    assert api.analyze(picture(),'score.jpg','https://example.test/chat','vision','secret',studio)['studio']['reviewStatus']=='candidate'
    value['events']=[]
    with pytest.raises(ValueError,match='evidence'):api.analyze(picture(),'score.jpg','https://example.test/chat','vision','secret',studio)


def _capture_prompt(monkeypatch,value):
    """Serve `value` from a mocked vision endpoint and return the prompt text that was sent."""
    sent={}
    class Response:
        status_code=200
        content=b'ok'
        def json(self):return {'choices':[{'finish_reason':'stop','message':{'content':json.dumps(value)}}]}
    class Client:
        def __init__(self,**kwargs):pass
        def __enter__(self):return self
        def __exit__(self,*args):pass
        def post(self,url,**kwargs):
            sent['json']=kwargs.get('json');return Response()
    monkeypatch.setattr(api.httpx,'Client',Client)
    result=api.analyze(picture(),'score.jpg','https://example.test/chat','vision','secret',studio)
    messages=sent['json']['messages']
    return '\n'.join(part.get('text','') for m in messages for part in m['content'] if part.get('type')=='text'),result


def test_ai_prompt_describes_the_real_grid_and_no_longer_refuses_other_denominators(monkeypatch):
    """The prompt told the model to reject any denominator but 4 and to emit `bars*numerator*4`
    cells. Both were false once meters carried a note value: a 6/8 bar is twelve cells, and the
    import path accepts it, so the model was refusing scores the editor can edit."""
    prompt,result=_capture_prompt(monkeypatch,candidate())
    assert result['studio']['reviewStatus']=='candidate'
    assert 'Only denominator 4' not in prompt
    assert 'reject other denominators' not in prompt
    assert 'numerator*4' not in prompt
    assert 'beats*16/denominator' in prompt
    for text in ('2, 4, 8 or 16','1..16','barTimeSignatures'):
        assert text in prompt,text


def test_ai_candidate_in_six_eight_is_imported_not_refused(monkeypatch):
    """A model that reads a 6/8 sheet returns twelve cells per row: that is a valid candidate."""
    grid=[[0]*12 for d in studio.DRUMS];grid[studio.DRUMS.index("Kick")][0]=1;grid[studio.DRUMS.index("Kick")][6]=1
    value={'pattern':{'id':'c','name':'c','bars':1,'bpm':120,'timeSignature':[6,8],'drums':studio.DRUMS,'grid':grid,'createdAt':0,'updatedAt':0},'warnings':['candidate'],
           'events':[{'bar':1,'q':'0/1','drum':'Kick','state':1,'evidence':'observed','source':'image 1'},
                     {'bar':1,'q':'3/2','drum':'Kick','state':1,'evidence':'observed','source':'image 1'}],'complete':True}
    prompt,result=_capture_prompt(monkeypatch,value)
    assert result['studio']['reviewStatus']=='candidate'
    assert result['format']=='ai-candidate'


def test_ai_candidate_with_a_bar_in_another_meter_keeps_that_bar(monkeypatch):
    """The prompt asks for `barTimeSignatures`; the import must keep what the model reported.

    4/4 then 7/8: stride 16, the second bar is 14 cells and its last two are padding.
    """
    stride=16
    grid=[[0]*(2*stride) for d in studio.DRUMS]
    kick=studio.DRUMS.index('Kick')
    grid[kick][0]=1;grid[kick][16]=1;grid[kick][16+12]=1      # cell 12 is the last 16th of a 7/8 bar
    value={'pattern':{'id':'c','name':'c','bars':2,'bpm':120,'timeSignature':[4,4],'drums':studio.DRUMS,'grid':grid,'createdAt':0,'updatedAt':0,
                      'barTimeSignatures':{'1':[7,8]}},'warnings':['candidate'],
           'events':[{'bar':1,'q':'0/1','drum':'Kick','state':1,'evidence':'observed','source':'image 1'},
                     {'bar':2,'q':'0/1','drum':'Kick','state':1,'evidence':'observed','source':'image 1'},
                     {'bar':2,'q':'3/1','drum':'Kick','state':1,'evidence':'observed','source':'image 1'}],'complete':True}
    from scripts.omr_studio_import import score_payload
    payload=score_payload(studio,value,'c')
    assert payload['cellsPerBar']==16
    assert payload['timeSignature']==[4,4]
    assert [b.get('meter') for b in payload['bars']]==[None,[7,8]]
    assert payload['meters']==[[4,4],[7,8]]


def test_ai_bar_meter_change_must_not_silently_relabel_the_score(monkeypatch):
    """A bar meter the editor cannot represent (17 beats) is refused, never dropped or clamped."""
    grid=[[0]*32 for d in studio.DRUMS];grid[studio.DRUMS.index('Kick')][0]=1
    value={'pattern':{'id':'c','name':'c','bars':2,'bpm':120,'timeSignature':[4,4],'drums':studio.DRUMS,'grid':grid,'createdAt':0,'updatedAt':0,
                      'barTimeSignatures':{'1':[17,4]}},'warnings':['candidate'],'events':[],'complete':True}
    from scripts.omr_studio_import import ImportFailure, score_payload
    with pytest.raises(ImportFailure):score_payload(studio,value,'c')


def test_ai_event_past_the_real_end_of_a_short_bar_is_refused(monkeypatch):
    """A 6/8 bar is 1.5 quarter notes long. An event at 1.75 is inside a 4/4 bar, which is what
    the old `q < ts` check assumed, but past the end of this bar."""
    grid=[[0]*12 for d in studio.DRUMS];grid[studio.DRUMS.index("Kick")][0]=1
    value={'pattern':{'id':'c','name':'c','bars':1,'bpm':120,'timeSignature':[6,8],'drums':studio.DRUMS,'grid':grid,'createdAt':0,'updatedAt':0},'warnings':['candidate'],
           'events':[{'bar':1,'q':'0/1','drum':'Kick','state':1,'evidence':'observed','source':'image 1'},
                     {'bar':1,'q':'7/4','drum':'Snare','state':1,'evidence':'observed','source':'image 1'}],'complete':True}
    with pytest.raises(ValueError):_capture_prompt(monkeypatch,value)


def test_real_video_sampling_covers_first_and_last_frame(tmp_path):
    import imageio_ffmpeg
    import subprocess
    path=tmp_path/'video.mp4'
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-f','lavfi','-i','testsrc=size=160x120:rate=10','-t','3','-c:v','mpeg4',str(path)],check=True)
    images, meta = api.vision_images_with_meta(path.read_bytes(),'video.mp4')
    assert 1 <= len(images) <= 24
    assert images[0][0]=='frame at 0.000s'
    assert images[-1][0]=='frame at 2.900s'
    assert meta['selectedFrames'] == len(images)
    assert api.vision_images(path.read_bytes(),'video.mp4') == images


def _write_synthetic_video(path, frames_rgb, fps=5, with_audio=False):
    import imageio_ffmpeg
    import subprocess
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    width, height = frames_rgb[0].size
    raw_bytes = b''.join(frame.convert('RGB').tobytes() for frame in frames_rgb)
    duration = len(frames_rgb) / float(fps)
    cmd = [
        ffmpeg, '-v', 'error', '-y',
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{width}x{height}', '-r', str(fps), '-i', 'pipe:0',
    ]
    if with_audio:
        cmd.extend(['-f', 'lavfi', '-i', f'sine=frequency=440:duration={duration:.3f}'])
    cmd.extend(['-c:v', 'mpeg4', '-q:v', '3'])
    if with_audio:
        cmd.extend(['-c:a', 'aac', '-shortest'])
    cmd.append(str(path))
    subprocess.run(cmd, input=raw_bytes, check=True)


def test_smart_video_sampling_deduplicates_static_pages_and_reports_truncation(tmp_path):
    from PIL import ImageDraw

    # Case A: 3 static pages held for 10 frames each (30 frames @ 5fps = 6s)
    page1 = Image.new('RGB', (160, 120), 'white')
    ImageDraw.Draw(page1).rectangle([10, 10, 150, 50], fill='black')
    page2 = Image.new('RGB', (160, 120), 'black')
    ImageDraw.Draw(page2).rectangle([10, 60, 150, 110], fill='white')
    page3 = Image.new('RGB', (160, 120), (240, 240, 240))
    for y in range(0, 120, 12):
        ImageDraw.Draw(page3).line([(0, y), (160, y)], fill=(20, 20, 20), width=4)

    static_pages = tmp_path / 'pages.mp4'
    _write_synthetic_video(static_pages, [page1] * 10 + [page2] * 10 + [page3] * 10, fps=5)
    images, meta = api.vision_images_with_meta(static_pages.read_bytes(), 'pages.mp4', max_frames=24)
    assert meta['mode'] == 'smart_dedup'
    assert meta['candidateFrames'] >= 15
    assert 3 <= meta['distinctFrames'] <= 6
    assert meta['selectedFrames'] == len(images) == meta['distinctFrames']
    assert meta['truncated'] is False
    assert images[0][0] == 'frame at 0.000s'

    # Case B: 20 strongly distinct frames with max_frames=6 -> caps at 6 and sets truncated=True
    changing_frames = []
    for idx in range(20):
        img = Image.new('RGB', (160, 120), (255, 255, 255) if idx % 2 == 0 else (15, 15, 15))
        draw = ImageDraw.Draw(img)
        band = (idx * 8) % 100
        draw.rectangle([0, band, 160, band + 24], fill=(120, 120, 120))
        changing_frames.append(img)
    fast_video = tmp_path / 'fast.mp4'
    _write_synthetic_video(fast_video, changing_frames, fps=5)
    images_fast, meta_fast = api.vision_images_with_meta(fast_video.read_bytes(), 'fast.mp4', max_frames=6)
    assert meta_fast['distinctFrames'] > 6
    assert meta_fast['selectedFrames'] == 6
    assert len(images_fast) == 6
    assert meta_fast['truncated'] is True
    assert images_fast[0][0] == 'frame at 0.000s'


def test_desktop_assets_conversion_errors_and_bad_names(client):
    assert client.get('/desktop-theme.css').status_code==200
    assert client.get('/desktop-ui.js').status_code==200
    assert client.get('/desktop-i18n.json').json()['鼓谱工作台']=='Drumaio Studio'
    assert client.get('/api/document?name=../escape').status_code==400
    assert client.get('/api/convert?name=../escape&format=dmo').status_code==400
    assert client.get('/api/convert?name=Missing&format=invalid').status_code==400
    assert client.post('/api/ai/import',json={'name':'../escape','token':'x'}).status_code==400
    assert client.post('/api/ai/analyze',files={'file':('empty.jpg',b'')},data={'endpoint':'http://example.test/chat','model':'vision'}).status_code==413
    with pytest.raises(ValueError,match='endpoint'):api.analyze(picture(),'score.jpg','file:///tmp/endpoint','vision','secret',studio)


def test_ai_analyze_explicit_strategy_never_silently_starts_omr(client, monkeypatch):
    import imageio_ffmpeg
    import subprocess
    video_path = studio.ROOT / 'sample.mp4'
    subprocess.run(
        [imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-t', '1', '-c:v', 'mpeg4', str(video_path)],
        check=True,
    )
    video_bytes = video_path.read_bytes()

    started = []
    monkeypatch.setattr(studio, 'start_media_pipeline', lambda name, mp4_path, step=8.0, route='auto', trim_to_drums=False: started.append((name, mp4_path, step, route)))

    # 1. Default strategy="vision" skips choose_ai_strategy completely and runs AI vision directly
    result = candidate()
    result.update(
        format='ai-candidate',
        sampling={'mode': 'smart_dedup', 'candidateFrames': 10, 'distinctFrames': 3, 'selectedFrames': 3, 'maxFrames': 24, 'truncated': False},
        studio={'warnings': ['candidate'], 'events': result['events']},
    )
    def fail_strategy(*a):
        raise AssertionError('choose_ai_strategy must NOT run when strategy is default vision')
    monkeypatch.setattr(api, 'choose_ai_strategy', fail_strategy)
    monkeypatch.setattr(api, 'analyze', lambda *a: result)

    res_direct = client.post(
        '/api/ai/analyze',
        files={'file': ('ChartVideo.mp4', video_bytes)},
        data={'endpoint': 'http://example.test/chat', 'model': 'vision', 'name': 'ChartVideo'},
    )
    assert res_direct.status_code == 200, res_direct.text
    body_direct = res_direct.json()
    assert body_direct['ok'] is True
    assert body_direct['strategy'] == 'vision'
    assert 'token' in body_direct
    assert body_direct['sampling']['selectedFrames'] == 3
    assert body_direct['hasAudio'] is False
    assert started == []
    assert not list((studio.ROOT / 'music').iterdir())

    # 2. Explicit strategy="suggest" when AI recommends OMR -> returns omr_suggested WITHOUT starting OMR or writing files
    monkeypatch.setattr(api, 'choose_ai_strategy', lambda *a: ('omr', 'Clean scrolling drum chart'))
    def fail_vision(*a):
        raise AssertionError('vision analyze should not run when strategy=suggest recommends omr')
    monkeypatch.setattr(api, 'analyze', fail_vision)

    res_suggest_omr = client.post(
        '/api/ai/analyze',
        files={'file': ('ChartVideo.mp4', video_bytes)},
        data={'endpoint': 'http://example.test/chat', 'model': 'vision', 'name': 'ChartVideo', 'strategy': 'suggest'},
    )
    assert res_suggest_omr.status_code == 200, res_suggest_omr.text
    assert res_suggest_omr.json() == {
        'ok': True,
        'strategy': 'omr_suggested',
        'name': 'ChartVideo',
        'reason': 'Clean scrolling drum chart',
    }
    assert started == []
    assert not list((studio.ROOT / 'music').iterdir())
    assert not (studio.ROOT / '.cache' / 'omr_uploads').exists()

    # 3. Explicit strategy="suggest" when AI recommends Vision -> runs api.analyze and returns candidate token
    monkeypatch.setattr(api, 'choose_ai_strategy', lambda *a: ('vision', 'Handwritten or non-standard chart'))
    monkeypatch.setattr(api, 'analyze', lambda *a: result)

    res_suggest_vision = client.post(
        '/api/ai/analyze',
        files={'file': ('Handwritten.mp4', video_bytes)},
        data={'endpoint': 'http://example.test/chat', 'model': 'vision', 'strategy': 'suggest'},
    )
    assert res_suggest_vision.status_code == 200, res_suggest_vision.text
    body_vision = res_suggest_vision.json()
    assert body_vision['ok'] is True
    assert body_vision['strategy'] == 'vision'
    assert body_vision['reason'] == 'Handwritten or non-standard chart'
    assert 'token' in body_vision

    # 4. Invalid strategy is rejected with 400
    res_invalid = client.post(
        '/api/ai/analyze',
        files={'file': ('Handwritten.mp4', video_bytes)},
        data={'endpoint': 'http://example.test/chat', 'model': 'vision', 'strategy': 'bogus'},
    )
    assert res_invalid.status_code == 400

    # 5. Static image -> choose_ai_strategy skips video classifier and returns vision directly
    strategy, _ = api.choose_ai_strategy(picture(), 'page.jpg', 'http://example.test/chat', 'vision', '')
    assert strategy == 'vision'


def test_ai_video_analyze_extracts_backing_audio_and_attaches_on_import(client, monkeypatch, tmp_path):
    frame = Image.new('RGB', (160, 120), 'white')
    with_audio = tmp_path / 'with_audio.mp4'
    silent = tmp_path / 'silent.mp4'
    _write_synthetic_video(with_audio, [frame] * 5, fps=5, with_audio=True)
    _write_synthetic_video(silent, [frame] * 5, fps=5, with_audio=False)

    def fake_analyze(*args):
        res = candidate()
        res.update(
            format='ai-candidate',
            sampling={'mode': 'smart_dedup', 'candidateFrames': 5, 'distinctFrames': 1, 'selectedFrames': 1, 'maxFrames': 24, 'truncated': False},
            studio={'warnings': ['candidate'], 'events': res['events']},
        )
        return res

    monkeypatch.setattr(api, 'analyze', fake_analyze)

    # Video with audio -> hasAudio=True, import writes <name>.audio.mp3
    r1 = client.post(
        '/api/ai/analyze',
        files={'file': ('GrooveClip.mp4', with_audio.read_bytes())},
        data={'endpoint': 'http://example.test/chat', 'model': 'vision'},
    )
    assert r1.status_code == 200, r1.text
    b1 = r1.json()
    assert b1['hasAudio'] is True
    assert b1['sampling']['distinctFrames'] == 1
    imp1 = client.post('/api/ai/import', json={'token': b1['token'], 'name': 'GrooveClip'})
    assert imp1.status_code == 200, imp1.text
    audio_file = studio.song_dir('GrooveClip') / 'GrooveClip.audio.mp3'
    assert audio_file.exists() and audio_file.stat().st_size >= 128
    videos = {v['name']: v for v in client.get('/api/videos').json()['videos']}
    assert videos['GrooveClip']['hasAudio'] is True

    # Silent video -> hasAudio=False, import still succeeds cleanly without audio file
    r2 = client.post(
        '/api/ai/analyze',
        files={'file': ('SilentClip.mp4', silent.read_bytes())},
        data={'endpoint': 'http://example.test/chat', 'model': 'vision'},
    )
    assert r2.status_code == 200, r2.text
    b2 = r2.json()
    assert b2['hasAudio'] is False
    imp2 = client.post('/api/ai/import', json={'token': b2['token'], 'name': 'SilentClip'})
    assert imp2.status_code == 200, imp2.text
    assert not (studio.song_dir('SilentClip') / 'SilentClip.audio.mp3').exists()


def test_ai_analyze_existing_pdf_song_and_replace_import(client, monkeypatch):
    from pypdf import PdfWriter

    pdf_buf = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(100, 100)
    writer.write(pdf_buf)
    pdf_bytes = pdf_buf.getvalue()

    sdir = studio.song_dir('faint')
    sdir.mkdir(parents=True, exist_ok=True)
    grid = [[0] * 16 for _ in studio.DRUMS]
    (sdir / 'omr_grid.json').write_text(json.dumps({'grid': grid, 'total': 1, 'drums': studio.DRUMS}), encoding='utf-8')
    (sdir / 'omr_manifest.json').write_text(json.dumps({'source': 'omr_studio', 'scoreFormat': 'pdf', 'bars': 1}), encoding='utf-8')
    studio.source_pdf('faint').write_bytes(pdf_bytes)

    result = candidate()
    result.update(format='ai-candidate', studio={'warnings': ['candidate'], 'events': result['events']})
    monkeypatch.setattr(api, 'analyze', lambda *a: result)

    # Re-analyze existing stored PDF song without re-uploading the file
    res = client.post(
        '/api/ai/analyze',
        data={'source_song': 'faint', 'endpoint': 'http://example.test/chat', 'model': 'vision'},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body['ok'] is True
    assert body['strategy'] == 'vision'
    token = body['token']

    imp = client.post('/api/ai/import', json={'token': token, 'name': 'faint', 'replace': True})
    assert imp.status_code == 200, imp.text
    assert imp.json()['ok'] is True
    assert imp.json()['name'] == 'faint'
    assert studio.source_pdf('faint').exists()
    faint_entry = next(v for v in client.get('/api/videos').json()['videos'] if v['name'] == 'faint')
    assert faint_entry['hasPdf'] is True

    # Creating a brand-new song from an uploaded PDF preserves <name>.source.pdf
    res_new = client.post(
        '/api/ai/analyze',
        files={'file': ('new_sheet.pdf', pdf_bytes)},
        data={'endpoint': 'http://example.test/chat', 'model': 'vision'},
    )
    assert res_new.status_code == 200, res_new.text
    new_token = res_new.json()['token']
    imp_new = client.post('/api/ai/import', json={'token': new_token, 'name': 'NewPdfAI'})
    assert imp_new.status_code == 200, imp_new.text
    assert studio.source_pdf('NewPdfAI').exists()
    new_entry = next(v for v in client.get('/api/videos').json()['videos'] if v['name'] == 'NewPdfAI')
    assert new_entry['hasPdf'] is True


def test_ai_analyze_force_vision_skips_omr_routing_and_supports_existing_video_song(client, monkeypatch):
    studio.root_video('ClipSong').write_bytes(b'fake-mp4')

    def fail_classifier(*_a, **_kw):
        raise AssertionError('must not call classifier when strategy=vision')

    result = candidate()
    result.update(format='ai-candidate', studio={'warnings': ['candidate'], 'events': result['events']})
    monkeypatch.setattr(api, 'choose_ai_strategy', fail_classifier)
    monkeypatch.setattr(api, 'analyze', lambda *a: result)
    monkeypatch.setattr(api, '_extract_video_audio_mp3', lambda *_a, **_kw: None)

    # 1. Uploaded video with strategy=vision skips OMR classifier completely
    r_up = client.post(
        '/api/ai/analyze',
        files={'file': ('clip.mp4', b'fake-mp4', 'video/mp4')},
        data={'endpoint': 'http://example.test/chat', 'model': 'vision', 'strategy': 'vision'},
    )
    assert r_up.status_code == 200, r_up.text
    assert r_up.json()['strategy'] == 'vision'
    assert r_up.json()['token']

    # 2. Stored video song via source_song + strategy=vision
    r_src = client.post(
        '/api/ai/analyze',
        data={'source_song': 'ClipSong', 'endpoint': 'http://example.test/chat', 'model': 'vision', 'strategy': 'vision'},
    )
    assert r_src.status_code == 200, r_src.text
    assert r_src.json()['strategy'] == 'vision'
    assert r_src.json()['token']


def test_ai_cli_config_and_secret_preservation(tmp_path):
    from scripts import ai_cli

    # Defaults safely when agent-settings.json is absent
    cfg = ai_cli.read_agent_cli_config(tmp_path)
    assert cfg == {
        'provider': 'openai-compatible',
        'cliPreset': 'claude',
        'cliCommand': '',
        'cliArgs': '',
        'cliModel': '',
        'cliEffort': '',
        'endpoint': '',
        'model': '',
        'hasKey': False,
        'mcpEnabled': True,
        'activeSkills': [],
    }

    # Existing secrets and unrelated Agent settings are preserved and never returned
    raw_file = tmp_path / 'agent-settings.json'
    raw_file.write_text(
        json.dumps({
            'provider': 'local-cli',
            'endpoint': 'https://example.test/v1/chat/completions',
            'model': 'gpt-4o',
            'encryptedKey': 'c2VjcmV0LWVuY3J5cHRlZA==',
            'cliPreset': 'claude',
            'cliCommand': '',
            'cliArgs': '',
            'mcpEnabled': False,
            'activeSkills': ['beat-helper'],
        }),
        encoding='utf-8',
    )

    updated = ai_cli.write_agent_cli_config(tmp_path, {
        'cliPreset': 'codex',
        'cliCommand': 'codex',
        'cliArgs': '',
        'cliModel': 'gpt-6.3-astra',
        'cliEffort': 'high',
    })
    assert updated['cliPreset'] == 'codex'
    assert updated['cliCommand'] == 'codex'
    assert updated['cliModel'] == 'gpt-6.3-astra'
    assert updated['cliEffort'] == 'high'
    assert updated['hasKey'] is True
    assert 'encryptedKey' not in updated

    stored = json.loads(raw_file.read_text(encoding='utf-8'))
    assert stored['encryptedKey'] == 'c2VjcmV0LWVuY3J5cHRlZA=='
    assert stored['mcpEnabled'] is False
    assert stored['activeSkills'] == ['beat-helper']
    assert stored['endpoint'] == 'https://example.test/v1/chat/completions'
    assert stored['provider'] == 'local-cli'

    with pytest.raises(ValueError):
        ai_cli.write_agent_cli_config(tmp_path, {'cliPreset': 'invalid-cli'})
    with pytest.raises(ValueError):
        ai_cli.write_agent_cli_config(tmp_path, {'cliCommand': 'bad\ncmd'})
    with pytest.raises(ValueError):
        ai_cli.write_agent_cli_config(tmp_path, {'cliArgs': 'bad\x00arg'})
    with pytest.raises(ValueError):
        ai_cli.write_agent_cli_config(tmp_path, {'cliModel': 'bad\nmodel'})
    with pytest.raises(ValueError):
        ai_cli.write_agent_cli_config(tmp_path, {'cliEffort': 'turbo'})


def test_ai_cli_detection_command_building_and_win_cmd_spec(tmp_path, monkeypatch):
    from scripts import ai_cli

    assert ai_cli.pick_preferred_cli_path(
        ['C:\\bin\\codex.bat', 'C:\\bin\\codex.cmd', 'C:\\bin\\codex.exe', 'C:\\bin\\codex.com'],
        platform='win32',
    ) == 'C:\\bin\\codex.exe'
    assert ai_cli.pick_preferred_cli_path(
        ['C:\\bin\\claude.bat', 'C:\\bin\\claude.cmd'],
        platform='win32',
    ) == 'C:\\bin\\claude.cmd'

    work_dir = tmp_path / 'imgs'
    work_dir.mkdir()
    img1 = work_dir / 'image_01.jpg'
    img2 = work_dir / 'image_02.jpg'
    img1.write_bytes(b'jpg1')
    img2.write_bytes(b'jpg2')

    monkeypatch.setattr(ai_cli, 'resolve_cli_executable', lambda cmd, **kw: f'/usr/bin/{cmd}')

    exe, codex_args = ai_cli.build_cli_vision_command('codex', '', '', 'PROMPT', [img1, img2], work_dir)
    assert exe == '/usr/bin/codex'
    assert codex_args[:6] == ['exec', '--skip-git-repo-check', '--ephemeral', '--json', '-s', 'read-only']
    assert '-i' in codex_args and str(img1) in codex_args and str(img2) in codex_args
    assert codex_args[-1] == 'PROMPT'

    # Built-in preset ignores Agent-only cli_args containing {{mcpConfig}}
    _, claude_args = ai_cli.build_cli_vision_command(
        'claude', '', '--mcp-config {{mcpConfig}} -p {{prompt}}', 'PROMPT', [img1], work_dir,
    )
    assert '--tools' in claude_args and 'Read' in claude_args
    assert '--allowedTools' in claude_args
    assert '--add-dir' in claude_args and str(work_dir) in claude_args
    assert '--output-format' in claude_args and 'stream-json' in claude_args
    assert '--verbose' in claude_args
    assert '--mcp-config' not in claude_args

    for preset, flag in (
        ('agy', 'stream-json'),
        ('gemini', 'stream-json'),
        ('opencode', 'json'),
        ('qwen', 'stream-json'),
        ('kimi', '--print'),
        ('codebuddy', 'stream-json'),
        ('iflow', '--yolo'),
        ('qodercli', 'stream-json'),
    ):
        _, args = ai_cli.build_cli_vision_command(preset, '', '', 'PROMPT', [img1], work_dir)
        assert flag in args, preset

    # Custom preset expands {{images}}, {{imageDir}}, and {{prompt}}
    _, custom_args = ai_cli.build_cli_vision_command(
        'custom', 'my-vision', '--dir {{imageDir}} --img {{images}} --ask {{prompt}}', 'PROMPT', [img1, img2], work_dir,
    )
    assert custom_args == ['--dir', str(work_dir), '--img', str(img1), str(img2), '--ask', 'PROMPT']

    # Windows .cmd shim returns a single verbatim string; .exe returns argv list
    cmd_spec, _ = ai_cli.build_cli_spawn_spec(
        'C:\\npm\\claude.cmd', ['-p', 'hello world'], platform='win32', env={'ComSpec': 'C:\\Windows\\System32\\cmd.exe'},
    )
    assert isinstance(cmd_spec, str)
    assert cmd_spec.startswith('"C:\\Windows\\System32\\cmd.exe" /d /s /c "')

    exe_spec, _ = ai_cli.build_cli_spawn_spec(
        'C:\\bin\\codex.exe', ['exec', 'hello'], platform='win32',
    )
    assert exe_spec == ['C:\\bin\\codex.exe', 'exec', 'hello']


def test_ai_cli_extract_text_and_json_formats():
    from scripts import ai_cli

    payload_dict = candidate()
    payload_json = json.dumps(payload_dict)

    # Claude stream-json result frame
    claude_out = '\n'.join([
        json.dumps({'type': 'system', 'subtype': 'init'}),
        json.dumps({'type': 'assistant', 'message': {'content': [{'type': 'text', 'text': 'working...'}]}}),
        json.dumps({'type': 'result', 'result': payload_json}),
    ])
    assert ai_cli.extract_json_object(ai_cli.extract_cli_text(claude_out, preset='claude'))['pattern']['bars'] == 1

    # Codex JSONL agent_message
    codex_out = '\n'.join([
        json.dumps({'type': 'thread.started'}),
        json.dumps({'type': 'item.completed', 'item': {'type': 'agent_message', 'text': f'```json\n{payload_json}\n```'}}),
        json.dumps({'type': 'turn.completed'}),
    ])
    assert ai_cli.extract_json_object(ai_cli.extract_cli_text(codex_out, preset='codex'))['complete'] is True

    # Antigravity agy result + step_update
    agy_out = '\n'.join([
        json.dumps({'event': 'init'}),
        json.dumps({'event': 'step_update', 'step_update': {'step_type': 'agent_response', 'text_delta': 'partial'}}),
        json.dumps({'event': 'result', 'result': {'status': 'SUCCESS', 'response': payload_json}}),
    ])
    assert ai_cli.extract_json_object(ai_cli.extract_cli_text(agy_out, preset='agy'))['pattern']['bpm'] == 120

    # Gemini stream-json
    gemini_out = json.dumps({'type': 'message', 'role': 'assistant', 'content': payload_json})
    assert ai_cli.extract_json_object(ai_cli.extract_cli_text(gemini_out, preset='gemini'))['pattern']['bars'] == 1

    # OpenCode JSON
    opencode_out = json.dumps({'type': 'text', 'part': {'text': f'Result:\n{payload_json}'}})
    assert ai_cli.extract_json_object(ai_cli.extract_cli_text(opencode_out, preset='opencode'))['pattern']['bars'] == 1

    # Kimi stream-json
    kimi_out = json.dumps({'role': 'assistant', 'content': payload_json})
    assert ai_cli.extract_json_object(ai_cli.extract_cli_text(kimi_out, preset='kimi'))['pattern']['bars'] == 1

    # Raw single-line drum JSON without type/event/role
    assert ai_cli.extract_json_object(ai_cli.extract_cli_text(payload_json, preset='custom'))['pattern']['bars'] == 1

    # Structured errors raise ValueError
    with pytest.raises(ValueError, match='rate limit'):
        ai_cli.extract_cli_text(json.dumps({'event': 'error', 'error': {'message': 'rate limit'}}), preset='agy')
    with pytest.raises(ValueError, match='boom'):
        ai_cli.extract_cli_text(json.dumps({'type': 'turn.failed', 'error': {'message': 'boom'}}), preset='codex')
    with pytest.raises(ValueError, match='denied'):
        ai_cli.extract_cli_text(json.dumps({'type': 'result', 'is_error': True, 'result': 'denied'}), preset='claude')


def test_ai_cli_endpoints_and_local_cli_analyze(client, monkeypatch):
    from scripts import ai_cli
    real_run_cli = ai_cli.run_cli_vision_json

    raw_file = studio.ROOT / 'agent-settings.json'
    raw_file.write_text(
        json.dumps({
            'provider': 'local-cli',
            'encryptedKey': 'c2VjcmV0',
            'cliPreset': 'codex',
            'cliCommand': '',
            'cliArgs': '',
        }),
        encoding='utf-8',
    )
    monkeypatch.setattr(ai_cli, 'detect_local_clis', lambda **kw: [
        {'id': 'codex', 'available': True, 'command': '/usr/bin/codex'},
        {'id': 'claude', 'available': False, 'command': ''},
    ])

    st = client.get('/api/ai/cli-status')
    assert st.status_code == 200, st.text
    st_body = st.json()
    assert st_body['ok'] is True
    assert st_body['agentConfig']['cliPreset'] == 'codex'
    assert st_body['agentConfig']['hasKey'] is True
    assert isinstance(st_body['agentConfig']['mcpEnabled'], bool)
    assert isinstance(st_body['agentConfig']['activeSkills'], list)
    assert 'encryptedKey' not in st_body['agentConfig']
    assert st_body['detected'][0]['id'] == 'codex'

    sv = client.post('/api/ai/cli-config', json={'cliPreset': 'claude', 'cliCommand': 'claude', 'cliArgs': ''})
    assert sv.status_code == 200, sv.text
    assert sv.json()['agentConfig']['cliPreset'] == 'claude'
    assert json.loads(raw_file.read_text(encoding='utf-8'))['encryptedKey'] == 'c2VjcmV0'

    # Reset to codex and run /api/ai/analyze with provider=local-cli
    ai_cli.write_agent_cli_config(studio.ROOT, {'cliPreset': 'codex', 'cliCommand': ''})
    captured_temp_dirs = []
    valid_payload = candidate()

    def fake_run_cli(preset, command, cli_args, prompt, images, *, cli_model='', cli_effort='', cancel_event=None, timeout=300):
        assert preset == 'codex'
        assert images
        return valid_payload

    monkeypatch.setattr(ai_cli, 'run_cli_vision_json', fake_run_cli)
    r = client.post(
        '/api/ai/analyze',
        files={'file': ('page.jpg', picture())},
        data={'provider': 'local-cli'},
    )
    assert r.status_code == 200, r.text
    token = r.json()['token']
    stored_pending = api.PENDING[token]['result']
    assert stored_pending['studio']['provenance']['model'] == 'cli:codex'
    assert stored_pending['studio']['provenance']['provider'] == 'local-cli'
    assert stored_pending['studio']['provenance']['cliPreset'] == 'codex'

    imp = client.post('/api/ai/import', json={'token': token, 'name': 'CliCandidate'})
    assert imp.status_code == 200, imp.text
    assert imp.json()['reviewStatus'] == 'candidate'

    # Mismatched evidence is still rejected with HTTP 400
    bad_payload = candidate()
    bad_payload['events'] = []
    monkeypatch.setattr(ai_cli, 'run_cli_vision_json', lambda *a, **kw: bad_payload)
    r_bad = client.post(
        '/api/ai/analyze',
        files={'file': ('page.jpg', picture())},
        data={'provider': 'local-cli', 'cli_preset': 'codex'},
    )
    assert r_bad.status_code == 400
    assert 'evidence' in r_bad.json()['error'].lower()

    # Temp directory cleanup and cancellation kill subprocess
    import threading

    cancel_ev = threading.Event()
    killed = []
    real_tmpdir = ai_cli.tempfile.TemporaryDirectory

    class TrackingTmpDir:
        def __init__(self, *args, **kwargs):
            self._inner = real_tmpdir(*args, **kwargs)
            self.name = self._inner.name
            captured_temp_dirs.append(Path(self.name))
        def __enter__(self):
            return self._inner.__enter__()
        def __exit__(self, *args):
            return self._inner.__exit__(*args)

    class HangingProc:
        pid = 99999
        returncode = None
        stdout = io.BytesIO(b'')
        stderr = io.BytesIO(b'')
        def poll(self):
            return self.returncode
        def terminate(self):
            self.returncode = -15
        def kill(self):
            self.returncode = -9
        def wait(self, timeout=None):
            return self.returncode

    def fake_popen(*args, **kwargs):
        cancel_ev.set()
        return HangingProc()

    monkeypatch.setattr(ai_cli, 'run_cli_vision_json', real_run_cli)
    monkeypatch.setattr(ai_cli.tempfile, 'TemporaryDirectory', TrackingTmpDir)
    monkeypatch.setattr(ai_cli, 'resolve_cli_executable', lambda cmd, **kw: '/usr/bin/codex')
    monkeypatch.setattr(ai_cli.subprocess, 'Popen', fake_popen)
    monkeypatch.setattr(ai_cli, '_kill_process_tree', lambda proc: killed.append(proc.pid))

    with pytest.raises(ai_cli.CLIAnalysisCancelled):
        ai_cli.run_cli_vision_json(
            'codex', '', '', 'PROMPT', api.vision_images(picture(), 'score.jpg'), cancel_event=cancel_ev,
        )
    assert killed == [99999]
    assert captured_temp_dirs and not captured_temp_dirs[0].exists()


def test_ai_cli_model_effort_injection_and_discovery(client, tmp_path, monkeypatch):
    from scripts import ai_cli

    work_dir = tmp_path / 'imgs'
    work_dir.mkdir()
    img1 = work_dir / 'image_01.jpg'
    img1.write_bytes(b'jpg1')

    monkeypatch.setattr(ai_cli, 'resolve_cli_executable', lambda cmd, **kw: f'/usr/bin/{cmd}')

    _, claude_args = ai_cli.build_cli_vision_command(
        'claude', '', '', 'PROMPT', [img1], work_dir, cli_model='opus', cli_effort='high',
    )
    assert claude_args[claude_args.index('--model') + 1] == 'opus'
    assert claude_args[claude_args.index('--effort') + 1] == 'high'
    assert '--output-format' in claude_args

    _, codex_args = ai_cli.build_cli_vision_command(
        'codex', '', '--verbose', 'PROMPT', [img1], work_dir, cli_model='gpt-6.3-astra', cli_effort='xhigh',
    )
    assert codex_args[0] == 'exec'
    assert codex_args[codex_args.index('-m') + 1] == 'gpt-6.3-astra'
    assert 'model_reasoning_effort=xhigh' in codex_args
    assert '--verbose' in codex_args
    assert codex_args[-1] == 'PROMPT'

    _, opencode_args = ai_cli.build_cli_vision_command(
        'opencode', '', '', 'PROMPT', [img1], work_dir, cli_model='openai/gpt-5', cli_effort='medium',
    )
    assert opencode_args[0] == 'run'
    assert opencode_args[opencode_args.index('-m') + 1] == 'openai/gpt-5'
    assert opencode_args[opencode_args.index('--variant') + 1] == 'medium'

    # Codex cache + config discovery
    codex_home = tmp_path / 'codex_home'
    codex_home.mkdir()
    (codex_home / 'models_cache.json').write_text(json.dumps({
        'models': [
            {
                'slug': 'gpt-6.3-astra',
                'display_name': 'GPT-6.3-Astra',
                'visibility': 'list',
                'default_reasoning_level': 'low',
                'supported_reasoning_levels': [{'effort': 'low'}, {'effort': 'high'}],
            },
            {'slug': 'hidden', 'visibility': 'hide'},
        ],
    }), encoding='utf-8')
    (codex_home / 'config.toml').write_text('model = "gpt-6.3-astra"\n', encoding='utf-8')
    codex_res = ai_cli.discover_cli_models('codex', home_dir=tmp_path, env={'CODEX_HOME': str(codex_home)})
    assert codex_res['source'] == 'cache'
    assert codex_res['defaultModel'] == 'gpt-6.3-astra'
    assert codex_res['supportsEffort'] is True
    assert [m['id'] for m in codex_res['models']] == ['gpt-6.3-astra']
    assert codex_res['models'][0]['efforts'] == ['low', 'high']

    # Claude preset + settings.json discovery
    claude_dir = tmp_path / '.claude'
    claude_dir.mkdir()
    (claude_dir / 'settings.json').write_text(json.dumps({'model': 'claude-custom-x'}), encoding='utf-8')
    claude_res = ai_cli.discover_cli_models('claude', home_dir=tmp_path, env={})
    assert claude_res['source'] == 'preset'
    assert claude_res['defaultModel'] == 'claude-custom-x'
    assert any(m['id'] == 'claude-custom-x' for m in claude_res['models'])
    assert any(m['id'] == 'sonnet' for m in claude_res['models'])

    # FastAPI /api/ai/cli-models endpoint
    monkeypatch.setattr(ai_cli, 'discover_cli_models', lambda preset, command='', **kw: {
        'preset': preset,
        'source': 'cache',
        'models': [{'id': 'gpt-6.3-astra', 'label': 'GPT-6.3-Astra', 'efforts': ['low', 'high']}],
        'defaultModel': 'gpt-6.3-astra',
        'efforts': ['low', 'high'],
        'supportsEffort': True,
        'cached': False,
    })
    resp = client.get('/api/ai/cli-models?preset=codex&refresh=1')
    assert resp.status_code == 200, resp.text
    assert resp.json()['models'][0]['id'] == 'gpt-6.3-astra'


def test_ai_transcribe_tools_subcommands_and_confinement(tmp_path):
    import subprocess
    import sys
    import imageio_ffmpeg
    from pypdf import PdfWriter

    work = tmp_path / 'work'
    work.mkdir()
    tool_script = Path(__file__).resolve().parent.parent / 'scripts' / 'ai_transcribe_tools.py'

    def run_tool(*args):
        proc = subprocess.run(
            [sys.executable, str(tool_script), '--work-dir', str(work), *args],
            capture_output=True,
            text=True,
            encoding='utf-8',
            check=False,
        )
        assert proc.stdout.strip(), f'No stdout (rc={proc.returncode}, stderr={proc.stderr})'
        return proc.returncode, json.loads(proc.stdout)

    # 1. Path confinement rejects traversal outside work_dir
    rc, bad = run_tool('validate-candidate', '../outside.json')
    assert rc != 0
    assert bad['ok'] is False

    # 2. PDF probe & render-pdf
    pdf_path = work / 'source.pdf'
    writer = PdfWriter()
    writer.add_blank_page(200, 200)
    writer.add_blank_page(200, 200)
    writer.add_blank_page(200, 200)
    with pdf_path.open('wb') as f:
        writer.write(f)
    (work / 'source_meta.json').write_text(json.dumps({'filename': 'chart.pdf'}), encoding='utf-8')
    rc, probed = run_tool('probe')
    assert rc == 0 and probed['category'] == 'pdf' and probed['pageCount'] == 3
    rc, rendered = run_tool('render-pdf', '--pages', '1,3', '--max-dim', '800')
    assert rc == 0 and len(rendered['pages']) == 2
    assert all(Path(item['path']).exists() for item in rendered['pages'])

    # 3. Video probe, extract-frames (>24 supported), extract-audio
    video_path = work / 'source.mp4'
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    subprocess.run(
        [
            ffmpeg, '-v', 'error', '-y',
            '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10',
            '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
            '-t', '3', '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest', str(video_path),
        ],
        check=True,
    )
    pdf_path.unlink()
    (work / 'source_meta.json').write_text(json.dumps({'filename': 'demo.mp4'}), encoding='utf-8')
    rc, vprobe = run_tool('probe')
    assert rc == 0 and vprobe['category'] == 'video' and vprobe['hasAudio'] is True
    rc, frames = run_tool('extract-frames', '--start', '0', '--end', '2.5', '--count', '26')
    assert rc == 0 and len(frames['frames']) == 26
    rc, aud = run_tool('extract-audio')
    assert rc == 0 and aud['ok'] is True and Path(aud['path']).stat().st_size > 128

    # 4. parse-score on JSON score with exact tuplets preserved
    video_path.unlink()
    score_data = {
        'pattern': {
            'id': 't',
            'name': 'TripletScore',
            'bars': 1,
            'bpm': 110,
            'timeSignature': [4, 4],
            'drums': studio.DRUMS,
            'grid': [[0] * 16 for _ in studio.DRUMS],
            'barTuplets': {'0': [{'start': 0, 'len': 4, 'count': 3, 'hits': [
                {'slot': 0, 'drums': {'Snare': 1}},
                {'slot': 1, 'drums': {'Snare': 1}},
                {'slot': 2, 'drums': {'Snare': 1}},
            ]}]},
            'createdAt': 0,
            'updatedAt': 0,
        },
    }
    (work / 'source.json').write_text(json.dumps(score_data), encoding='utf-8')
    (work / 'source_meta.json').write_text(json.dumps({'filename': 'triplet.json'}), encoding='utf-8')
    rc, parsed = run_tool('parse-score')
    assert rc == 0 and parsed['ok'] is True and parsed['bars'] == 1
    assert 1 in parsed['tupletBars']
    assert (work / 'parsed_score.json').exists()

    # 5. validate-candidate accepts valid JSON and rejects mismatched events
    valid_c = candidate()
    (work / 'good.json').write_text(json.dumps(valid_c), encoding='utf-8')
    rc, v_ok = run_tool('validate-candidate', 'good.json')
    assert rc == 0 and v_ok['ok'] is True
    bad_c = candidate()
    bad_c['events'] = []
    (work / 'bad.json').write_text(json.dumps(bad_c), encoding='utf-8')
    rc, v_bad = run_tool('validate-candidate', 'bad.json')
    assert rc != 0 and v_bad['ok'] is False


def test_route_a_auto_api_handles_score_audio_video_pdf(client, monkeypatch):
    # 1. Structured score with exact tuplet -> adopt_parsed preserves tuplets losslessly
    score_doc = {
        'pattern': {
            'id': 's1',
            'name': 'ExactTuplet',
            'bars': 1,
            'bpm': 126,
            'timeSignature': [4, 4],
            'drums': studio.DRUMS,
            'grid': [[0] * 16 for _ in studio.DRUMS],
            'barTuplets': {'0': [{'start': 0, 'len': 4, 'count': 3, 'hits': [
                {'slot': 0, 'drums': {'Snare': 1}},
                {'slot': 1, 'drums': {'Snare': 1}},
                {'slot': 2, 'drums': {'Snare': 1}},
            ]}]},
            'createdAt': 0,
            'updatedAt': 0,
        },
    }

    def fail_if_called(*args, **kwargs):
        raise AssertionError('Should not make a wasted LLM call for deterministic adopt_parsed or delegate_local_adt')

    monkeypatch.setattr(api.httpx, 'Client', fail_if_called)
    r_score = client.post(
        '/api/ai/analyze',
        files={'file': ('tuplet.json', json.dumps(score_doc).encode('utf-8'), 'application/json')},
        data={'endpoint': 'https://example.test/chat', 'model': 'm1', 'strategy': 'auto'},
    )
    assert r_score.status_code == 200, r_score.text
    sj = r_score.json()
    assert sj['strategy'] == 'adopted_parsed'
    assert sj['token']
    imp = client.post('/api/ai/import', json={'token': sj['token'], 'name': 'ExactTupletImported'})
    assert imp.status_code == 200, imp.text
    assert imp.json()['reviewStatus'] == 'candidate'
    loaded = client.get('/api/song?name=ExactTupletImported').json()
    assert loaded['bars'][0]['tuplets']

    # 2. Audio file -> suggests local ADT immediately without mutating music/ or wasting tokens
    before_songs = set(p.name for p in (studio.ROOT / 'music').iterdir())
    monkeypatch.setattr(api, 'probe_source_meta', lambda raw, fn: {'category': 'audio', 'filename': fn, 'suffix': '.mp3', 'bytes': len(raw), 'durationSec': 12.0})
    r_aud = client.post(
        '/api/ai/analyze',
        files={'file': ('groove.mp3', b'ID3fakeaudio', 'audio/mpeg')},
        data={'endpoint': 'https://example.test/chat', 'model': 'm1', 'strategy': 'auto'},
    )
    assert r_aud.status_code == 200, r_aud.text
    assert r_aud.json()['strategy'] == 'adt_suggested'
    assert set(p.name for p in (studio.ROOT / 'music').iterdir()) == before_songs


def test_transcription_prompts_are_split_and_non_conflicting(tmp_path):
    from scripts import ai_cli

    vision = api._vision_transcribe_prompt(studio)
    assert 'Transcribe only visible drum notation' in vision
    assert 'Return ONLY a JSON object:' in vision
    assert 'page/frame label' in vision

    repair = api._score_repair_prompt(studio, 'broken.musicxml', 'bad tag', '<score/>')
    assert 'broken.musicxml' in repair
    assert '<score/>' in repair
    assert 'Transcribe only visible drum notation' not in repair
    assert 'page/frame label' not in repair
    assert 'barTuplets' in repair

    triage = api._agent_triage_prompt(studio)
    assert 'Return ONLY a JSON object:' not in triage
    assert 'barTuplets' in triage

    workspace_prompt = ai_cli._build_agent_workspace_prompt(
        triage,
        source_path=tmp_path / 'source.mp4',
        source_meta={'filename': 'source.mp4', 'category': 'video'},
        preview_entries=[],
        work_dir=tmp_path,
        helper_script=tmp_path / 'helper.py',
    )
    assert workspace_prompt.count('{"action":"candidate"') == 1
    assert 'cross-check' in workspace_prompt.lower()
    assert 'readable notation first, audio second' not in workspace_prompt.lower()


def test_route_b_local_cli_agent_commands_and_outcomes(client, tmp_path, monkeypatch):
    from scripts import ai_cli

    work_dir = tmp_path / 'agent_work'
    work_dir.mkdir()
    prev = work_dir / 'preview_01.jpg'
    prev.write_bytes(b'jpg')
    monkeypatch.setattr(ai_cli, 'resolve_cli_executable', lambda cmd, **kw: f'/usr/bin/{cmd}')

    _, claude_args = ai_cli.build_cli_agent_command(
        'claude', '', '', 'AGENT_PROMPT', [prev], work_dir, cli_model='opus', cli_effort='high',
    )
    assert claude_args[claude_args.index('--tools') + 1] == 'Read,Bash'
    assert claude_args[claude_args.index('--allowedTools') + 1] == 'Read,Bash'
    assert claude_args[claude_args.index('--add-dir') + 1] == str(work_dir)
    assert claude_args[claude_args.index('--model') + 1] == 'opus'
    assert claude_args[claude_args.index('--effort') + 1] == 'high'

    _, codex_args = ai_cli.build_cli_agent_command(
        'codex', '', '', 'AGENT_PROMPT', [prev], work_dir, cli_model='gpt-6.3-astra', cli_effort='medium',
    )
    assert codex_args[codex_args.index('-s') + 1] == 'workspace-write'
    assert codex_args[codex_args.index('-m') + 1] == 'gpt-6.3-astra'
    assert 'model_reasoning_effort=medium' in codex_args
    assert '-i' in codex_args

    _, agy_args = ai_cli.build_cli_agent_command(
        'agy', '', '', 'AGENT_PROMPT', [prev], work_dir, cli_model='gemini-4-neon-high', cli_effort='max',
    )
    assert agy_args[agy_args.index('--add-dir') + 1] == str(work_dir)
    assert agy_args[agy_args.index('--model') + 1] == 'gemini-4-neon-high'
    assert agy_args[agy_args.index('--effort') + 1] == 'max'

    # Test /api/ai/analyze with provider=local-cli and strategy=agent across all 4 actions
    raw_file = studio.ROOT / 'agent-settings.json'
    raw_file.write_text(json.dumps({'provider': 'local-cli', 'cliPreset': 'claude', 'cliModel': 'opus', 'cliEffort': 'high'}), encoding='utf-8')

    # Outcome 1: delegate_local_adt
    monkeypatch.setattr(api, 'probe_source_meta', lambda raw, fn: {'category': 'audio', 'filename': fn, 'suffix': '.mp3', 'bytes': len(raw)})
    monkeypatch.setattr(ai_cli, 'run_cli_agent_json', lambda *a, **kw: ({'action': 'delegate_local_adt', 'reason': 'Live drum audio'}, None))
    r1 = client.post('/api/ai/analyze', files={'file': ('live.mp3', b'ID3fake', 'audio/mpeg')}, data={'provider': 'local-cli', 'strategy': 'auto'})
    assert r1.status_code == 200, r1.text
    assert r1.json()['strategy'] == 'adt_suggested'

    # Outcome 2: delegate_local_omr
    monkeypatch.setattr(api, 'probe_source_meta', lambda raw, fn: {'category': 'video', 'filename': fn, 'suffix': '.mp4', 'bytes': len(raw)})
    monkeypatch.setattr(api, '_sample_video_frames', lambda *a, **kw: [('frame 1', 'AAAA')])
    monkeypatch.setattr(ai_cli, 'run_cli_agent_json', lambda *a, **kw: ({'action': 'delegate_local_omr', 'reason': 'Crisp engraved video'}, None))
    r2 = client.post('/api/ai/analyze', files={'file': ('sheet.mp4', b'fake', 'video/mp4')}, data={'provider': 'local-cli', 'strategy': 'agent'})
    assert r2.status_code == 200, r2.text
    assert r2.json()['strategy'] == 'omr_suggested'

    # Outcome 3: candidate returned directly
    c_payload = candidate()
    monkeypatch.setattr(api, '_extract_video_audio_mp3', lambda *a, **kw: None)
    monkeypatch.setattr(ai_cli, 'run_cli_agent_json', lambda *a, **kw: ({'action': 'candidate', 'reason': 'Read all frames', **c_payload}, None))
    r3 = client.post('/api/ai/analyze', files={'file': ('sheet.mp4', b'fake', 'video/mp4')}, data={'provider': 'local-cli', 'strategy': 'agent'})
    assert r3.status_code == 200, r3.text
    assert r3.json()['strategy'] == 'agent'
    assert api.PENDING[r3.json()['token']]['result']['studio']['provenance']['cliModel'] == 'opus'
    assert api.PENDING[r3.json()['token']]['result']['studio']['provenance']['cliEffort'] == 'high'

    # Outcome 4: adopt_parsed with parsed_score dict from work_dir
    parsed_doc = {
        'pattern': {
            'id': 'p',
            'name': 'Parsed',
            'bars': 1,
            'bpm': 100,
            'timeSignature': [4, 4],
            'drums': studio.DRUMS,
            'grid': [[0] * 16 for _ in studio.DRUMS],
            'barTuplets': {'0': [{'start': 0, 'len': 4, 'count': 3, 'hits': [
                {'slot': 0, 'drums': {'Kick': 1}},
                {'slot': 2, 'drums': {'Kick': 1}},
            ]}]},
            'createdAt': 0,
            'updatedAt': 0,
        },
        'format': 'json',
    }
    monkeypatch.setattr(ai_cli, 'run_cli_agent_json', lambda *a, **kw: ({'action': 'adopt_parsed', 'reason': 'Exact parse'}, parsed_doc))
    r4 = client.post(
        '/api/ai/analyze',
        files={'file': ('p.json', json.dumps(parsed_doc).encode('utf-8'), 'application/json')},
        data={'provider': 'local-cli', 'strategy': 'auto'},
    )
    assert r4.status_code == 200, r4.text
    assert r4.json()['strategy'] == 'adopted_parsed'
    assert r4.json()['token']


def test_build_cli_spawn_spec_unwraps_windows_cmd_shims(tmp_path):
    from scripts import ai_cli

    exe_dir = tmp_path / 'node_modules' / '@anthropic-ai' / 'claude-code' / 'bin'
    exe_dir.mkdir(parents=True)
    fake_exe = exe_dir / 'claude.exe'
    fake_exe.write_bytes(b'MZ')
    exe_cmd = tmp_path / 'claude.cmd'
    exe_cmd.write_text(
        '@ECHO off\r\nSETLOCAL\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n',
        encoding='utf-8',
    )
    spawn_cmd, spawn_opts = ai_cli.build_cli_spawn_spec(str(exe_cmd), ['-p', 'hello'], platform='win32')
    assert spawn_cmd == [str(fake_exe), '-p', 'hello']
    assert spawn_opts == {}

    pkg_dir = tmp_path / 'node_modules' / 'demo-cli'
    pkg_dir.mkdir(parents=True)
    fake_js = pkg_dir / 'cli.js'
    fake_js.write_text('console.log("ok")', encoding='utf-8')
    fake_node = tmp_path / 'node.exe'
    fake_node.write_bytes(b'MZ')
    js_cmd = tmp_path / 'demo.cmd'
    js_cmd.write_text(
        '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\demo-cli\\cli.js" %*\r\n',
        encoding='utf-8',
    )
    js_spawn_cmd, js_spawn_opts = ai_cli.build_cli_spawn_spec(str(js_cmd), ['--help'], platform='win32')
    assert js_spawn_cmd == [str(fake_node), str(fake_js), '--help']
    assert js_spawn_opts == {}

    custom_cmd = tmp_path / 'custom.cmd'
    custom_cmd.write_text('@echo off\r\necho custom %*\r\n', encoding='utf-8')
    fallback_cmd, _ = ai_cli.build_cli_spawn_spec(
        str(custom_cmd),
        ['hi'],
        platform='win32',
        env={'ComSpec': r'C:\Windows\System32\cmd.exe'},
    )
    assert isinstance(fallback_cmd, str)
    assert '/d /s /c' in fallback_cmd


def test_desktop_api_extract_json_text_handles_single_line_fences():
    assert api._extract_json_text('```json {"ok": true}```') == '{"ok": true}'
    assert api._extract_json_text('```\n{"ok": 2}\n```') == '{"ok": 2}'
    assert api._extract_json_text('{"raw": 3}') == '{"raw": 3}'


def test_rename_and_stem_errors_do_not_corrupt_or_lock_songs():
    # Covered end-to-end in test_studio_media.py; ensure win32 shim lookup helper no longer fails with NameError.
    from scripts import ai_cli
    assert callable(ai_cli._unwrap_windows_cmd_shim)
