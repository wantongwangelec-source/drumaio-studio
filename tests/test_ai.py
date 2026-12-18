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
