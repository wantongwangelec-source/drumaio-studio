"""Lossless, additive advanced-attack overlay; never coerce unknown techniques."""
import json
import math
import re
from fractions import Fraction


def validate_performance(value, bars, signature, bar_meters=None):
    """Validate an overlay against the score it belongs to.

    ``bar_meters`` can be a list of meters or the Pattern's zero-based override map.
    Events without an override use the default signature.
    """
    if value is None:
        return
    def check(v, depth=0):
        if depth > 32: raise ValueError('DMO performance too deep')
        if v is None or type(v) in (str, bool): return
        if type(v) in (int, float) and math.isfinite(v): return
        if isinstance(v, list):
            for x in v: check(x, depth+1)
            return
        if isinstance(v, dict):
            for k,x in v.items():
                if not isinstance(k,str): raise ValueError('Invalid JSON key')
                check(x,depth+1)
            return
        raise ValueError('Invalid DMO performance JSON')
    check(value)
    if len(json.dumps(value,ensure_ascii=False,separators=(',',':')).encode('utf-8')) > 8*1024*1024 or not isinstance(value,dict) or value.get('schema')!='drumaio.performance' or type(value.get('version')) is not int or value['version']<1:
        raise ValueError('Invalid DMO performance schema')
    if value['version']!=1: return
    if type(bars) is not int or bars<1 or not isinstance(signature,(list,tuple)) or len(signature)!=2 or any(type(n) is not int or n<1 for n in signature) or value.get('mode')!='overlay':
        raise ValueError('Invalid DMO performance dimensions')
    def ids(items):
        if not isinstance(items,list) or len(items)>4096: raise ValueError('Invalid performance definitions')
        result=set()
        for item in items:
            key=item.get('id') if isinstance(item,dict) else None
            if not isinstance(key,str) or not 0<len(key)<=200 or key in result: raise ValueError('Invalid or duplicate performance identity')
            result.add(key)
        return result
    instruments=ids(value.get('instruments'));techniques=ids(value.get('techniques'));seen=set()
    if not isinstance(value.get('events'),list) or len(value['events'])>100000: raise ValueError('Invalid performance events')
    if isinstance(bar_meters, dict):
        meter_for = lambda bar: bar_meters.get(str(bar), signature)
    elif bar_meters is not None:
        meter_for = bar_meters.__getitem__
    else:
        meter_for = lambda bar: signature
    for event in value['events']:
        if not isinstance(event,dict): raise ValueError('Invalid performance event')
        key=event.get('id');bar=event.get('bar');q=event.get('q');velocity=event.get('velocity')
        if not isinstance(key,str) or not 0<len(key)<=200 or key in seen or type(bar) is not int or not 0<=bar<bars or not isinstance(event.get('instrumentId'),str) or event['instrumentId'] not in instruments or 'techniqueId' in event and (not isinstance(event['techniqueId'],str) or event['techniqueId'] not in techniques) or 'velocity' in event and (type(velocity) is not int or not 0<=velocity<=127):
            raise ValueError('Invalid performance identity, reference or range')
        seen.add(key)
        if not isinstance(q,str) or len(q)>40 or not re.fullmatch(r'(0|[1-9][0-9]*)/[1-9][0-9]*',q): raise ValueError('Expected rational performance time')
        n,d=map(int,q.split('/'))
        beats, denominator = meter_for(bar)
        bar_length = Fraction(beats * 4, denominator)
        if math.gcd(n,d)!=1 or Fraction(n,d)>=bar_length: raise ValueError('Performance time outside bar or not reduced')


def has_advanced_performance(value):
    return value is not None and (not isinstance(value,dict) or value.get('version')!=1 or not isinstance(value.get('events'),list) or bool(value['events']))


def validate_pattern_performance(backup):
    if isinstance(backup,dict):
        p=backup.get('pattern',backup)
        if isinstance(p, dict):
            value, bars, signature = p.get('performance'), p.get('bars'), p.get('timeSignature')
            overrides = None
            if isinstance(value, dict) and value.get('version') == 1 and type(bars) is int and bars > 0:
                if __package__:
                    from .studio.meter import valid_bar_meters
                else:
                    from studio.meter import valid_bar_meters
                overrides = p.get('barTimeSignatures')
                if not valid_bar_meters(overrides, bars):
                    raise ValueError('Invalid bar time signatures')
            validate_performance(value, bars, signature, bar_meters=overrides)


def song_performance(directory):
    """The immutable source is authoritative for overlays the legacy UI cannot edit."""
    path=directory/'document_source.json'
    if path.exists():
        source=json.loads(path.read_text(encoding='utf-8'))
        return source.get('pattern',{}).get('performance')
    for filename in ('annotated_grid.json', 'omr_grid.json'):
        path = directory / filename
        if path.exists():
            return json.loads(path.read_text(encoding='utf-8')).get('performance')
    return None
