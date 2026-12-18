import copy
import json
from pathlib import Path
import pytest
from scripts.performance import validate_performance, has_advanced_performance
from scripts.document import read_document, write_document


def example():
    return json.loads((Path(__file__).parents[1] / 'schema/examples/advanced-performance.json').read_text(encoding='utf-8'))


def test_arbitrary_instruments_rational_time_and_unknown_fields_roundtrip(tmp_path):
    value=example();validate_performance(value,1,[4,4])
    path=tmp_path/'advanced.dmo';backup={'pattern':{'bars':1,'timeSignature':[4,4],'performance':value}}
    write_document(path,backup)
    assert read_document(path.read_bytes(),True)[0]==backup
    assert has_advanced_performance(value)


@pytest.mark.parametrize('change',[{'instrumentId':'missing'},{'techniqueId':'missing'},{'q':'0.333'},{'q':'2/6'},{'q':'4/1'},{'bar':1},{'velocity':128}])
def test_bad_performance_rejected(change):
    value=example();value['events']=[{**value['events'][0],**change}]
    with pytest.raises(ValueError):validate_performance(value,1,[4,4])


def test_future_version_is_opaque_and_not_silently_convertible(tmp_path):
    value={'schema':'drumaio.performance','version':99,'future':{'opaque':[1,2,3]}}
    validate_performance(value,1,[4,4]);assert has_advanced_performance(value)
    assert not has_advanced_performance(None)
    value=example();value['events']=[];assert not has_advanced_performance(value)
