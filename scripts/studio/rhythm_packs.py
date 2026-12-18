"""The bundled Drummer rhythm catalog and editable pattern snapshots."""
from functools import lru_cache
import copy
import json
from pathlib import Path

from .meter import grid_stride, pattern_bar_meters


@lru_cache(maxsize=1)
def _bundled_packs():
    return json.loads(Path(__file__).with_name("rhythm_packs.json").read_text(encoding="utf-8"))


def _locale(lang):
    return lang if lang in ("en", "zh-TW", "ja", "ko") else "zh-CN" if lang.startswith("zh") else "en"


def catalog(lang):
    return _bundled_packs()["catalog"][_locale(lang)]


def pattern(rhythm_id, lang, preview=False):
    p = copy.deepcopy(_bundled_packs()["patterns"][rhythm_id])
    p["grid"] = [[int(cell, 16) for cell in row] for row in p["grid"]]
    for pack in catalog(lang):
        for chapter in pack["chapters"]:
            item = next((i for i in chapter["items"] if i["id"] == rhythm_id), None)
            if item:
                p["name"] = item["name"]
                break
    if preview:
        meters = pattern_bar_meters(p["timeSignature"], p["bars"], p.get("barTimeSignatures"))
        width = grid_stride(meters[:1])
        p["bars"] = 1
        p["grid"] = [row[:width] for row in p["grid"]]
        p.pop("barTimeSignatures", None)
        p.pop("loopRange", None)
        p["barTuplets"] = {k: v for k, v in p.get("barTuplets", {}).items() if k == "0"}
        if p.get("sticking"):
            trimmed = {}
            for k, v in p["sticking"].items():
                drum, sep, col = k.rpartition(":")
                if sep and col.isdecimal() and int(col) < width:
                    trimmed[k] = v
            if trimmed:
                p["sticking"] = trimmed
            else:
                p.pop("sticking", None)
        p["dynamics"] = [{**d, "len": min(d["len"], width - d["start"])}
                         for d in p.get("dynamics", []) if d["start"] < width]
    return p
