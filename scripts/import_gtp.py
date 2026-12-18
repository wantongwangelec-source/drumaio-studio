"""Bounded GP2.21 support, with explicit refusal of unrepresentable detail."""
import time
from fractions import Fraction
from legacy_gtp import read_gtp
from musicxml_to_grid import DRUMS
from studio_score_export import GM_PITCH


def import_gtp(raw):
    source=read_gtp(raw,details=True)
    if not source['meters'] or len(source['meters'])>256:
        raise ValueError('GTP score exceeds editable bar limit')
    signature=source['meters'][0]
    if signature[1]!=4 or not 1<=signature[0]<=12 or any(m!=signature for m in source['meters']):
        raise ValueError('GTP changing or non-quarter meter cannot be represented')
    cpb=signature[0]*4;grid=[[0]*(len(source['meters'])*cpb) for _ in DRUMS]
    reverse={pitch:drum for drum,pitch in GM_PITCH.items()}
    for bi,q,pitch,velocity in source['notes']:
        if pitch not in reverse or q<0 or q>=signature[0] or (q*8).denominator!=1:
            raise ValueError('GTP note cannot be represented without loss')
        row=DRUMS.index(reverse[pitch]);cell=int(q*4);second=q*4-cell==Fraction(1,2)
        kind=2 if velocity<50 else 3 if velocity>110 else 1
        normal={1:1,2:2,3:10}[kind];current=grid[row][(bi-1)*cpb+cell]
        if not second:
            if current:raise ValueError('Duplicate GTP attack')
            state=normal
        elif current==normal:state={1:4,2:7,3:11}[kind]
        elif current==0:state={1:6,2:9,3:13}[kind]
        else:raise ValueError('Mixed GTP note attributes cannot be represented')
        grid[row][(bi-1)*cpb+cell]=state
    now=int(time.time()*1000)
    return {'pattern':{'id':'gtp-'+str(now),'name':source['title'],'bpm':source['bpm'],'timeSignature':list(signature),'bars':len(source['meters']),'drums':DRUMS,'grid':grid,'createdAt':now,'updatedAt':now},'format':'gtp','warnings':['GP2 bounded reader: merged voices and performance dynamics; review against the source.']}
