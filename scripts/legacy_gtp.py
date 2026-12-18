"""True GP2.21 writer. Legacy degradation is explicit; never rename a GP5 file."""
from collections import defaultdict
from fractions import Fraction
import math
import struct

def require(value,message):
    if not value:raise ValueError(message)

def sizes(length):
    candidates=sorted([(Fraction(4,d),d,False) for d in [1,2,4,8,16,32,64]]+
                      [(Fraction(6,d),d,True) for d in [1,2,4,8,16,32,64]],reverse=True)
    result=[];left=Fraction(length)
    while left:
        match=next((c for c in candidates if c[0]<=left),None)
        require(match,'GP2 cannot represent this duration without rounding')
        result.append(match);left-=match[0]
    return result

def write_gtp(plan,path):
    u8=lambda v:bytes([v&255])
    i32=lambda v:struct.pack('<i',v)
    def text(s):
        data=str(s).encode('cp1252')
        require(len(data)<256,'GP2 text exceeds 255 encoded bytes')
        return u8(len(data))+data
    def header(s):
        data=s.encode('ascii');return u8(len(data))+data+bytes(30-len(data))
    blocks=[];expected=[];last_bpm=plan['measures'][0]['bpm']
    for bi,m in enumerate(plan['measures'],1):
        groups=defaultdict(list);words=defaultdict(list);starts={Fraction(0)}
        for voice in m['voices']:
            for b in voice['beats']:
                start=Fraction(b['q']);starts.add(start)
                for value in [start,Fraction(b['length_q'])]:
                    require(value.denominator&(value.denominator-1)==0,
                            'Legacy GTP exporter does not approximate tuplets')
                if b['text']:words[start].append(b['text'])
                for n in b['notes']:
                    require(n['attack'],'Legacy GTP tie conversion is not supported')
                    require(n['pitch']<100,'GP2 readers cannot reliably retain MIDI pitches >=100')
                    groups[start].append((n['pitch'],31 if n['ghost'] else 127 if n['accent'] else 95))
                    if n['grace']:
                        require(n['grace']['pitch']<100,'Legacy grace pitch out of range')
                        lead=start-Fraction(1,16)
                        require(lead>=0,'Before-bar grace cannot be realized in this GP2 conversion')
                        require(not any(lead<k<start for k in starts),'Grace lead-in overlaps an authored attack')
                        groups[lead].append((n['grace']['pitch'],47));starts.add(lead);words[lead].append('flam')
        if m['section']:words[Fraction(0)].insert(0,'['+m['section']+']')
        starts=sorted(starts|set(groups));beats=[]
        for index,start in enumerate(starts):
            end=starts[index+1] if index+1<len(starts) else Fraction(m['length_q'])
            for part,(length,value,dotted) in enumerate(sizes(end-start)):
                notes=groups[start] if part==0 else []
                require(len(notes)<=6,'GP2 supports at most six simultaneous notes')
                label=' '.join(dict.fromkeys(words[start])) if part==0 else ''
                flags=(16 if dotted else 0)|(8 if not notes else 0)|(1 if label else 0)
                tempo_change=(bi>1 and start==0 and part==0 and m['bpm']!=last_bpm)
                data=i32(int(start*960))+u8(int(math.log2(value))-2)+u8(flags)+u8(2 if tempo_change else 0)
                if tempo_change:data+=u8(32)+i32(m['bpm'])+u8(0)
                if label:data+=text(label)
                if notes:
                    # Each simultaneous drum receives its own GP2 string bit.
                    data+=u8(sum(1<<(5-i) for i in range(len(notes))))+bytes(2)
                    for pitch,velocity in notes:
                        data+=u8(pitch)+u8((velocity+1)//16)
                        expected.append((bi,start,pitch,velocity))
                beats.append(data);start+=length
        require(len(beats)<128,'GP2 per-track beat count exceeds 127')
        blocks.append(beats);last_bpm=m['bpm']
    meta=plan['metadata'];title=meta.get('legacy_title') or meta.get('title','Drum Score')
    data=header('FICHIER GUITAR PRO v2.21')+text(title)+text(meta.get('artist',''))
    data+=text('GP2 legacy: drums=track 8; flam=short lead-in; R/L=sticking')
    data+=i32(plan['measures'][0]['bpm'])+i32(0)+i32(0)
    for track in range(8):
        data+=i32(6)+b''.join(i32(0 if track==7 else pitch) for pitch in [64,59,55,50,45,40])
    data+=i32(len(blocks))
    for track in range(8):
        data+=i32(0)+i32(100 if track==7 else 24)+text('Drum Set' if track==7 else f'Unused {track+1}')
        data+=u8(track==7)+i32(104 if track==7 else 0)+i32(64)+i32(0)+i32(0)+i32(0)
    data+=bytes(10)
    for m,beats in zip(plan['measures'],blocks):
        data+=bytes(m['meter'])+bytes(6)
        for track in range(8):data+=bytes(2)+u8(len(beats) if track==7 else 0)+bytes(9)
        data+=bytes(3)+b''.join(beats)
    path.write_bytes(data)
    actual=read_gtp(data)
    require(sorted(expected)==sorted(actual),'GP2 byte-level roundtrip mismatch')
    return {'notes_including_flam_leadins':len(expected),'readback':'byte-level structural check passed',
            'limitations':['GP2 has eight fixed tracks; drums occupy track 8 and seven tracks are silent.',
                           'Flams become explicit 1/64-note lead-ins. Accents/ghosts retain loudness, not native glyphs.',
                           'Notated voices are flattened; validate with an independent GP2 reader before delivery.']}

def read_gtp(data, details=False):
    """Bounded structural reader for own output; not independent interoperability proof."""
    offset=0
    def take(n):
        nonlocal offset
        require(offset+n<=len(data),'Truncated GP2 file');result=data[offset:offset+n];offset+=n;return result
    def byte():return take(1)[0]
    def integer():return struct.unpack('<i',take(4))[0]
    def small():return take(byte())
    size=byte();require(take(30)[:size]==b'FICHIER GUITAR PRO v2.21','Not GP2.21')
    title=small().decode('cp1252');small();small()
    tempo=integer();integer();integer()
    for _ in range(8):take(integer()*4)
    count=integer()
    for _ in range(8):integer();integer();small();take(21)
    take(10);notes=[];meters=[]
    for bi in range(1,count+1):
        numerator,denominator=take(2);meters.append((numerator,denominator));take(6);counts=[]
        for _ in range(8):take(2);counts.append(byte());take(9)
        take(2);require(byte()==0,'Unexpected repeat flags')
        for track,beat_count in enumerate(counts):
            cursor=Fraction(0)
            for _ in range(beat_count):
                integer();value=struct.unpack('b',take(1))[0];f1,f2=take(2)
                if f2&2:require(byte()==32,'Unexpected mix change');integer();byte()
                if f1&1:small()
                if not f1&8:
                    mask,effects,graces=take(3);require(not effects and not graces,'Unexpected legacy effects')
                    for bit in range(5,-1,-1):
                        if mask&(1<<bit):
                            pitch,dynamic=take(2)
                            if track==7:notes.append((bi,cursor,pitch,dynamic*16-1))
                cursor+=Fraction(4,2**(value+2))*(Fraction(3,2) if f1&16 else 1)
            if beat_count:require(cursor==Fraction(4*numerator,denominator),'GP2 incomplete bar')
    require(offset==len(data),'Trailing/unparsed GP2 bytes')
    return {'notes':notes,'title':title,'bpm':tempo,'meters':meters} if details else notes
