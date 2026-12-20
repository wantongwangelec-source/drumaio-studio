"""Unicode-safe OpenCV image I/O helpers (fixes Windows non-ASCII path failures)."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import cv2
import numpy as np


def imread_unicode(path: str | Path, flags: int = cv2.IMREAD_COLOR) -> Any:
    """Read an image from any Unicode path without relying on OpenCV's ANSI fopen."""
    try:
        p = Path(path)
        if not p.is_file():
            return None
        data = p.read_bytes()
        if not data:
            return None
        buf = np.frombuffer(data, dtype=np.uint8)
        return cv2.imdecode(buf, flags)
    except OSError:
        return None


def imwrite_unicode(path: str | Path, img: Any, params: list[int] | None = None) -> bool:
    """Encode and write an image to any Unicode path, creating parent dirs if needed."""
    if img is None:
        return False
    try:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        ext = p.suffix or ".png"
        ok, buf = cv2.imencode(ext, img, params or [])
        if not ok:
            return False
        p.write_bytes(buf.tobytes())
        return True
    except OSError:
        return False
