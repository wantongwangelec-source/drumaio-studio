"""Assemble a percussion-score candidate from segmented source frames."""
import sys, os, json, subprocess, hashlib, threading, time
sys.path.insert(0, "scripts")
from dataclasses import dataclass, field
from pathlib import Path
import cv2
import numpy as np
_CODE_ROOT = str(Path(__file__).resolve().parent.parent)
if _CODE_ROOT not in sys.path:
    sys.path.insert(0, _CODE_ROOT)
from scripts.studio.cv_io import imread_unicode
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
import omr_visual
from musicxml_to_grid import parse, DRUMS, is_suspicious_omr_tuplet

AUD = r"C:\Program Files\Audiveris\Audiveris.exe"
SW = "org.audiveris.omr.sheet.ProcessingSwitches.drumNotation=true"
CPB = 16


class JobCancelled(Exception):
    """Raised when a background transcription job is cancelled by the user."""


_CANCEL_CTX = threading.local()


def _kill_process_tree(proc):
    if proc is None or proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
            )
        except Exception:
            pass
    try:
        proc.terminate()
    except OSError:
        pass
    try:
        proc.wait(timeout=0.3)
    except Exception:
        try:
            proc.kill()
        except OSError:
            pass


def staff_lines(gray):
    h, w = gray.shape
    x0, x1 = int(w * 0.03), int(w * 0.98)
    page_bg = float(np.median(gray[:, x0:x1])) if gray.size and x1 > x0 else 0.0
    thresholds = (150, 185, 205) if page_bg >= 220 else (150,)
    for thr in thresholds:
        dark = (gray[:, x0:x1] < thr).sum(axis=1) / max(1, x1 - x0)
        rows = [y for y in range(h) if dark[y] > 0.35]
        groups = []
        if rows:
            s = p = rows[0]
            for y in rows[1:]:
                if y - p > 3:
                    groups.append((s + p) // 2); s = y
                p = y
            groups.append((s + p) // 2)
        for i in range(max(0, len(groups) - 4)):
            five = groups[i:i + 5]
            d = np.diff(five)
            sp = float(np.median(d))
            if 8 <= sp <= 60 and np.all(np.abs(d - sp) <= 5):
                return five, sp
    return [], 0.0


def stem_columns(gray, five, sp):
    """X centroids of the vertical note-stem strokes in a bar image.

    Stems mark the bar's ENGRAVED onset columns. Music engraving spaces
    onsets by duration (a quarter gets more width than a 16th), so the
    old `(0.13 + cell/16) * width` uniform model put cells at the wrong x
    whenever a bar mixed note values. Detecting the actual stems gives
    the true column positions; staff lines and (near-horizontal) beams
    are erased by a vertical morphological opening first.
    """
    h, w = gray.shape
    y0 = max(0, int(five[0] - 3.5 * sp))
    y1 = min(h, int(five[-1] + 3.5 * sp))
    if y1 - y0 < 4:
        return []
    band = (gray[y0:y1] < 150).astype(np.uint8)
    k = max(3, int(2.2 * sp))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, k))
    opened = cv2.morphologyEx(band, cv2.MORPH_OPEN, kernel)
    colsum = opened.sum(axis=0)
    thr = max(2, int(1.6 * sp))
    cols = [x for x in range(w) if colsum[x] >= thr]
    if not cols:
        return []
    clusters = [[cols[0]]]
    for x in cols[1:]:
        if x - clusters[-1][-1] <= 2:
            clusters[-1].append(x)
        else:
            clusters.append([x])
    xs = [sum(c) / len(c) for c in clusters]
    # merge the up-stem/down-stem pair of a two-voice chord into one onset column
    merged = [[xs[0]]]
    for x in xs[1:]:
        if x - merged[-1][-1] <= 1.1 * sp:
            merged[-1].append(x)
        else:
            merged.append([x])
    xs = [sum(c) / len(c) for c in merged]
    # the bar crop has its barlines ~0.6*sp from each edge — drop them
    edge = 1.1 * sp
    return [x for x in xs if edge < x < w - edge]


def uniform_cell_x(c, w):
    """Legacy uniform-spacing fallback (only used when no stems are found)."""
    return (0.13 + c / CPB) * w


def align_cells_to_columns(onset_cells, columns, w, sp):
    """Monotone DP alignment of time-ordered onset cells to detected stem
    columns; returns {cell: x_px}.

    Both sequences are left-to-right in time, so the assignment must be
    monotone. Skips are allowed on both sides (Audiveris may have missed
    an onset; the clef/header or a split chord stem adds extra columns)
    with skipping a column cheaper than skipping an onset. Unmatched
    cells interpolate between their matched neighbours; with no columns
    at all everything falls back to the uniform model.
    """
    cells = sorted(onset_cells)
    n, m = len(cells), len(columns)
    if not n:
        return {}
    if not m:
        return {c: uniform_cell_x(c, w) for c in cells}
    cols = sorted(columns)

    def cost(i, j):
        ri = i / max(1, n - 1)
        rj = j / max(1, m - 1)
        rank = abs(ri - rj)
        prior = abs(uniform_cell_x(cells[i], w) - cols[j]) / max(1.0, w)
        return rank + 0.5 * prior

    SKIP_CELL = 0.40
    SKIP_COL = 0.18
    INF = float("inf")
    D = [[INF] * (m + 1) for _ in range(n + 1)]
    BK = [[0] * (m + 1) for _ in range(n + 1)]  # 1=match 2=skip cell 3=skip col
    D[0][0] = 0.0
    for j in range(1, m + 1):
        D[0][j] = D[0][j - 1] + SKIP_COL
        BK[0][j] = 3
    for i in range(1, n + 1):
        D[i][0] = D[i - 1][0] + SKIP_CELL
        BK[i][0] = 2
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            best = D[i - 1][j - 1] + cost(i - 1, j - 1)
            bk = 1
            if D[i - 1][j] + SKIP_CELL < best:
                best = D[i - 1][j] + SKIP_CELL
                bk = 2
            if D[i][j - 1] + SKIP_COL < best:
                best = D[i][j - 1] + SKIP_COL
                bk = 3
            D[i][j] = best
            BK[i][j] = bk
    matched = {}
    i, j = n, m
    while i > 0 or j > 0:
        bk = BK[i][j]
        if bk == 1:
            matched[cells[i - 1]] = cols[j - 1]
            i -= 1
            j -= 1
        elif bk == 2:
            i -= 1
        else:
            j -= 1

    # interpolate unmatched cells between matched neighbours
    out = {}
    mk = sorted(matched)
    for c in cells:
        if c in matched:
            out[c] = matched[c]
            continue
        lo = max((k for k in mk if k < c), default=None)
        hi = min((k for k in mk if k > c), default=None)
        if lo is not None and hi is not None:
            t = (c - lo) / (hi - lo)
            out[c] = matched[lo] + t * (matched[hi] - matched[lo])
        elif lo is not None:
            out[c] = matched[lo] + (c - lo) * max(sp * 1.5, w / CPB)
        elif hi is not None:
            out[c] = matched[hi] - (hi - c) * max(sp * 1.5, w / CPB)
        else:
            out[c] = uniform_cell_x(c, w)
    return out


def cell_x_map(gray, five, sp, onset_cells):
    """Per-bar {cell: x_px} from detected stems (uniform model as fallback)."""
    w = gray.shape[1]
    return align_cells_to_columns(onset_cells, stem_columns(gray, five, sp), w, sp)


def _bar_png(song, bar_no, bars_dir=None):
    """Path of a bar crop, optionally under an isolated rebuild directory."""
    d = Path(bars_dir) if bars_dir else Path(f"music/{song}/bars")
    return d / f"bar{bar_no:03d}.png"


def ring_score(gray, cx, cy, r):
    vals = []
    for k in range(64):
        a = 2 * np.pi * k / 64
        x = int(round(cx + r * np.cos(a)))
        y = int(round(cy + r * np.sin(a)))
        if 0 <= y < gray.shape[0] and 0 <= x < gray.shape[1]:
            vals.append(gray[y, x] < 150)
    return sum(vals) / (len(vals) or 1)


def dark_count(gray, cx, cy, r):
    patch = gray[max(0, cy - r):min(gray.shape[0], cy + r + 1),
                 max(0, cx - r):min(gray.shape[1], cx + r + 1)]
    return int((patch < 150).sum())


def _bar_onset_cells(grid, b):
    """All distinct onset cells of bar b (union over drums) — each one is an
    engraved x-column in the bar image."""
    return sorted({c for di in range(len(DRUMS)) for c in range(CPB)
                   if grid[di][b * CPB + c]})


def _match_tolerance(cellx, active_cells, w, sp):
    """Snap tolerance for mark→cell matching: just under half the local
    inter-onset gap, floored at 1.6*sp."""
    xs = sorted(cellx.get(c, uniform_cell_x(c, w)) for c in active_cells)
    gaps = [b - a for a, b in zip(xs, xs[1:]) if b > a]
    median_gap = sorted(gaps)[len(gaps) // 2] if gaps else w / CPB
    return max(sp * 1.6, 0.45 * median_gap)


def circled_x_cells(song, bar_no, active_cells, onset_cells=None, bars_dir=None):
    if not active_cells:
        return set()
    p = _bar_png(song, bar_no, bars_dir)
    gray = imread_unicode(p, 0)
    if gray is None:
        return set()
    five, sp = staff_lines(gray)
    if not five:
        return set()
    top = five[0]
    w = gray.shape[1]
    cellx = cell_x_map(gray, five, sp, onset_cells or active_cells)
    cell_x = lambda c: cellx.get(c, uniform_cell_x(c, w))
    tol = _match_tolerance(cellx, active_cells, w, sp)
    y0 = max(0, int(top - 4.0 * sp))
    y1 = min(gray.shape[0], int(top + 0.6 * sp))
    roi = cv2.medianBlur(gray[y0:y1], 5)
    circles = cv2.HoughCircles(
        roi, cv2.HOUGH_GRADIENT, dp=1.2, minDist=int(sp * 1.5),
        param1=80, param2=18, minRadius=int(sp * 0.55), maxRadius=int(sp * 1.05),
    )
    if circles is None:
        return set()
    out = set()
    for x, y, r in np.round(circles[0]).astype(int):
        y += y0
        if dark_count(gray, int(x), int(y), int(r * 1.15)) < int(sp * sp * 1.15):
            continue
        if ring_score(gray, int(x), int(y), int(r)) < 0.35:
            continue
        # Match the visual circle to the closest HHx cell via the bar's REAL
        # engraved column positions (stem detection), not uniform spacing.
        best = min(active_cells, key=lambda c: abs(cell_x(c) - x))
        if abs(cell_x(best) - x) <= max(tol, sp * 3.0):
            out.add(best)
    return out


def open_hh_cells(song, bar_no, active_cells, onset_cells=None, bars_dir=None):
    """Cells whose hi-hat carries the OPEN mark: the small ring ('o') drawn above
    the notehead. Audiveris detects it unreliably. The ring is distinguished from
    an 'x' notehead, beam or accent by being a CLOSED LOOP — it encloses a white
    hole — so we find small roundish contours that have an inner (hole) contour.

    Mark→cell matching uses the bar's real engraved column positions
    (stem detection + monotone alignment); engraving spaces notes by
    duration, so the old uniform 16-cell model snapped marks to the wrong
    cell in any bar mixing note values."""
    if not active_cells:
        return set()
    gray = imread_unicode(_bar_png(song, bar_no, bars_dir), 0)
    if gray is None:
        return set()
    five, sp = staff_lines(gray)
    if not five:
        return set()
    top = five[0]
    w = gray.shape[1]
    cellx = cell_x_map(gray, five, sp, onset_cells or active_cells)
    cell_x = lambda c: cellx.get(c, uniform_cell_x(c, w))
    tol = _match_tolerance(cellx, active_cells, w, sp)
    left_bound = min(cell_x(c) for c in active_cells) - 0.7 * sp   # skip clef/bar-number
    band = (gray[0:max(1, int(top + 0.5 * sp)), :] < 150).astype(np.uint8) * 255
    cnts, hier = cv2.findContours(band, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    out = set()
    if hier is None:
        return out
    hier = hier[0]
    for i, c in enumerate(cnts):
        if hier[i][3] == -1:                      # want holes (inner contours) only
            continue
        if cv2.contourArea(c) < 0.04 * sp * sp:   # ignore tiny gaps (x-cross centre)
            continue
        px, py, pw, ph = cv2.boundingRect(cnts[hier[i][3]])   # the ring's outer bbox
        if not (0.55 * sp <= pw <= 1.9 * sp and 0.55 * sp <= ph <= 1.9 * sp):
            continue                              # small & roundish -> excludes beams
        if not (0.55 <= pw / float(ph) <= 1.8):
            continue
        cx = px + pw / 2.0
        if cx < left_bound:                       # bar number / clef in the left margin
            continue
        best = min(active_cells, key=lambda c: abs(cell_x(c) - cx))
        if abs(cell_x(best) - cx) <= tol:
            out.add(best)
    return out


def apply_open_hihat(song, grid, total, bars_dir=None, *, skip_bars=()):
    """Flip closed hi-hats to OPEN where the visual 'o' mark is present (more
    reliable than Audiveris's own open detection). CellState is preserved."""
    hc = DRUMS.index("Hi-Hat Closed")
    ho = DRUMS.index("Hi-Hat Open")
    for b in range(total):
        if b + 1 in skip_bars:
            continue
        active = [c for c in range(CPB) if grid[hc][b * CPB + c]]
        onsets = _bar_onset_cells(grid, b)
        for c in open_hh_cells(song, b + 1, active, onsets, bars_dir):
            gi = b * CPB + c
            grid[ho][gi] = grid[hc][gi]
            grid[hc][gi] = 0
    return grid


def apply_circled_crash2(song, grid, total, *, allowed_cells=None, bars_dir=None, skip_bars=()):
    hh = DRUMS.index("Hi-Hat Closed")
    c2 = DRUMS.index("Crash 2")
    for b in range(total):
        if b + 1 in skip_bars:
            continue
        active_hh = [c for c in range(CPB) if grid[hh][b * CPB + c]]
        onsets = _bar_onset_cells(grid, b)
        for c in circled_x_cells(song, b + 1, active_hh, onsets, bars_dir):
            if allowed_cells is not None and c not in allowed_cells:
                continue
            gi = b * CPB + c
            if grid[hh][gi] and not grid[c2][gi]:
                grid[hh][gi] = 0
                grid[c2][gi] = 1
    return grid


def apply_visual_articulations(song, grid, total, *, circled_crash2=True,
                               bars_dir=None, skip_bars=()):
    """Apply visual symbol refinements with a conservative circled-X gate.

    The Hough-based circled-X detector is not reliable across the whole bar: on
    reviewed Mofa and Faint fixtures its false positives were all non-downbeat
    hi-hats.  The downbeat-only gate recovered 12 true Crash 2 hits with no false
    promotions on those fixtures.  Non-downbeat detections remain untouched for
    manual review rather than being guessed.
    """
    if circled_crash2:
        grid = apply_circled_crash2(song, grid, total, allowed_cells={0},
                                   bars_dir=bars_dir, skip_bars=skip_bars)
    return apply_open_hihat(song, grid, total, bars_dir, skip_bars=skip_bars)


AUDIVERIS_TIMEOUT = 300  # seconds — normal rows finish in well under a minute;
                         # occasional JVM hangs sat forever (DL rebuild stalled
                         # 50+ min on one 3x super-res row)


def run_audiveris(png, wd):
    """Run Audiveris in batch with a bounded timeout."""
    cancel_event = getattr(_CANCEL_CTX, "cancel_event", None)
    proc_hooks = getattr(_CANCEL_CTX, "proc_hooks", None)
    cmd = [AUD, "-batch", "-export", "-force", "-output", str(wd),
           "-constant", SW, "--", str(png)]
    if cancel_event is None:
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True, text=True, errors="ignore",
                timeout=AUDIVERIS_TIMEOUT)
        except FileNotFoundError:
            raise RuntimeError(f"Audiveris 未安装或路径不对：{AUD}")
        except subprocess.TimeoutExpired:
            print(f"[omr_bars] Audiveris TIMEOUT ({AUDIVERIS_TIMEOUT}s) on {Path(png).name}")
            return False
        if proc.returncode != 0:
            tail = [l for l in ((proc.stderr or "") + (proc.stdout or "")).splitlines() if l.strip()][-3:]
            print(f"[omr_bars] Audiveris exit {proc.returncode} on {Path(png).name}: "
                  + " | ".join(tail))
        return proc.returncode == 0

    if cancel_event.is_set():
        raise JobCancelled()
    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, errors="ignore",
        )
    except FileNotFoundError:
        raise RuntimeError(f"Audiveris 未安装或路径不对：{AUD}")
    if proc_hooks is not None:
        proc_hooks[0](proc)
    try:
        if cancel_event.is_set():
            _kill_process_tree(proc)
            raise JobCancelled()
        deadline = time.monotonic() + AUDIVERIS_TIMEOUT
        while True:
            if cancel_event.is_set():
                _kill_process_tree(proc)
                raise JobCancelled()
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                _kill_process_tree(proc)
                print(f"[omr_bars] Audiveris TIMEOUT ({AUDIVERIS_TIMEOUT}s) on {Path(png).name}")
                return False
            try:
                stdout, stderr = proc.communicate(timeout=min(0.25, remaining))
                break
            except subprocess.TimeoutExpired:
                continue
        if proc.returncode != 0:
            tail = [l for l in ((stderr or "") + (stdout or "")).splitlines() if l.strip()][-3:]
            print(f"[omr_bars] Audiveris exit {proc.returncode} on {Path(png).name}: "
                  + " | ".join(tail))
        return proc.returncode == 0
    finally:
        if proc_hooks is not None:
            proc_hooks[1](proc)


def _audiveris_export(png, prepared):
    """Reuse either outcome only for the same raster and recognizer."""
    mxl = png.with_suffix(".mxl")
    stamp = png.with_suffix(".input.json")
    encoded, image = cv2.imencode(".png", prepared)
    if not encoded:
        return None
    image = image.tobytes()
    exe = Path(AUD)
    try:
        exe_mtime_ns = exe.stat().st_mtime_ns
    except OSError:
        exe_mtime_ns = None
    key = {
        "image_sha256": hashlib.sha256(image).hexdigest(),
        "audiveris": str(exe),
        "audiveris_mtime_ns": exe_mtime_ns,
    }
    try:
        previous = json.loads(stamp.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        previous = {}
    if previous.get("key") == key:
        if previous.get("ok") is False:
            return None
        if mxl.exists():
            return mxl
    stamp.unlink(missing_ok=True)
    mxl.unlink(missing_ok=True)
    png.write_bytes(image)
    ok = run_audiveris(png, png.parent) and mxl.exists()
    stamp.write_text(json.dumps({"key": key, "ok": ok}), encoding="utf-8")
    return mxl if ok else None


def _audiveris_base_scale(sp: float) -> int:
    """Pick an initial upscale factor targeting Audiveris's ~20-26px interline sweet spot."""
    if sp <= 0:
        return 1
    if sp < 10:
        return 3
    if sp < 16:
        return 2
    return 1


def _prepare_audiveris_image(crop, sp: float, scale: int):
    """Upscale low-DPI crops and pad all borders so beams/brackets never clip."""
    out = (
        cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_LANCZOS4)
        if scale > 1
        else crop
    )
    pad = max(36, int(round(2.5 * max(sp, 8.0) * scale)))
    return cv2.copyMakeBorder(out, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(255, 255, 255))


@dataclass
class Measure:
    cells: dict = field(default_factory=dict)
    tuplets: list = field(default_factory=list)
    unresolved: list = field(default_factory=list)


def parsed_measures(mxl, meta_out=None, broken_out=None, shuffle_8=False):
    tuplets, unresolved = {}, {}
    g, nb, _, _ = parse(mxl, meta_out=meta_out, broken_out=broken_out, shuffle_8=shuffle_8,
                        tuplets_out=tuplets, unresolved_out=unresolved)
    out = []
    for b in range(nb):
        rows = {drum: {c: state for c, state in enumerate(row[b * CPB:(b + 1) * CPB]) if state}
                for drum, row in zip(DRUMS, g)}
        out.append(Measure({drum: row for drum, row in rows.items() if row},
                           tuplets.get(b, []), unresolved.get(b, [])))
    return out


def empty_measure(measure):
    return not (measure.cells or measure.tuplets or measure.unresolved)


def omr_single_bar(song, row, wd, img, bar_no, xa, xb, shuffle_8=False):
    sp = max(float(row.get("sp", 24)), 1.0)
    first_x = int(row["cells"][0][0])
    header_w = min(img.shape[1], max(first_x + int(1.2 * sp), int(6 * sp)))
    band = img[row["ytop"]:row["ybot"]]
    body, header = band[:, max(0, xa):xb], band[:, :header_w]
    if not body.size or not header.size:
        return Measure()
    # Prepend the percussion clef to isolated bars.
    single = np.concatenate((header, body), axis=1)
    png = wd / f"row{row['start']:03d}_v2_bar{bar_no:03d}.png"
    mxl = _audiveris_export(png, _prepare_audiveris_image(single, sp, _audiveris_base_scale(sp)))
    if mxl is None:
        return Measure()
    meas = parsed_measures(mxl, shuffle_8=shuffle_8)
    for m in meas:
        if not empty_measure(m):
            return m
    return meas[0] if meas else Measure()


def bar_image_fingerprint(song, bar_no, bars_dir=None):
    p = _bar_png(song, bar_no, bars_dir)
    if not p.exists():
        return None
    gray = imread_unicode(p, 0)
    if gray is None:
        return None
    five, sp = staff_lines(gray)
    if five:
        y0 = max(0, int(five[0] - 4.5 * sp))
        y1 = min(gray.shape[0], int(five[-1] + 5.5 * sp))
        gray = gray[y0:y1, :]
    gray = cv2.resize(gray, (192, 64), interpolation=cv2.INTER_AREA)
    return (gray < 185).astype(np.uint8)


def fill_empty_bars_from_visual_matches(song, grid, total, bars_dir=None, *, skip_bars=()):
    """Fill OMR-empty bars by copying a visually near-identical bar's content.

    Returns (grid, copied) where `copied` maps {filled_bar_no: source_bar_no}.
    The copies are plausible-but-unverified data: downstream MUST surface them
    for human review and exclude unreviewed copies from model training.
    """
    bdir = Path(bars_dir) if bars_dir is not None else Path(f"music/{song}/bars")
    fps = {}
    stem_counts = {}
    non_empty = []
    copied = {}
    for bar_no in range(1, total + 1):
        fp = bar_image_fingerprint(song, bar_no, bars_dir)
        if fp is not None:
            fps[bar_no] = fp
            img = imread_unicode(bdir / f"bar{bar_no:03d}.png", cv2.IMREAD_GRAYSCALE)
            if img is not None:
                five, sp = staff_lines(img)
                if len(five) == 5:
                    stem_counts[bar_no] = len(stem_columns(img, five, sp))
        if bar_no not in skip_bars and any(
            grid[di][(bar_no - 1) * CPB + c] for di in range(len(DRUMS)) for c in range(CPB)
        ):
            non_empty.append(bar_no)

    for bar_no, fp in fps.items():
        if bar_no in skip_bars:
            continue
        if any(grid[di][(bar_no - 1) * CPB + c] for di in range(len(DRUMS)) for c in range(CPB)):
            continue
        # Rest-only bars (quarter rests or multi-measure rests) carry zero note stems;
        # never copy another groove bar onto them just because white pixels match.
        if stem_counts.get(bar_no) == 0:
            continue
        best = None
        for other in non_empty:
            ofp = fps.get(other)
            if ofp is None:
                continue
            sim = 1.0 - (fp ^ ofp).mean()
            union = int((fp | ofp).sum())
            iou = float((fp & ofp).sum()) / union if union else 0.0
            if iou < 0.55:
                continue
            if best is None or sim > best[0]:
                best = (sim, other)
        if best is None or best[0] < 0.935:
            continue
        src = best[1]
        for di in range(len(DRUMS)):
            a = (bar_no - 1) * CPB
            b = (src - 1) * CPB
            grid[di][a:a + CPB] = grid[di][b:b + CPB]
        copied[bar_no] = src
    return grid, copied


def _run_row_audiveris(row, wd, scale, broken_out=None, meta_out=None, shuffle_8=False):
    """OMR the row band at `scale`x with white padding; returns per-measure list or None."""
    img = imread_unicode(row["path"])
    if img is None:
        return None
    crop = img[row["ytop"]:row["ybot"]]
    if not crop.size:
        return None
    png = wd / f"row{row['start']:03d}_v2_{scale}x.png"
    mxl = _audiveris_export(png, _prepare_audiveris_image(crop, float(row.get("sp", 24)), scale))
    if mxl is not None:
        return parsed_measures(mxl, meta_out=meta_out, broken_out=broken_out, shuffle_8=shuffle_8)
    return None


def omr_row(song, row, wd, meta_out=None, broken_out=None, shuffle_8=False):
    """Crop the full-width row band (incl. clef), OMR it, return the list of
    per-measure 16-cell grids — or None when Audiveris produced no MusicXML
    (caller falls back to per-bar OMR).

    Starts at `_audiveris_base_scale(sp)` (2x for 480p ~12px staff spacing) with
    white border padding so Audiveris sees clean ~24px interlines; retries alternate
    scales if the primary scale fails to export or leaves broken measures."""
    sp = float(row.get("sp", 24))
    base_scale = _audiveris_base_scale(sp)
    fallbacks = {2: (3, 1), 1: (3, 2), 3: (2, 1)}[base_scale]
    scales = [base_scale, *fallbacks]

    best = None  # (scale, meas, bro)
    for idx, scale in enumerate(scales):
        bro: list[int] = []
        meas = _run_row_audiveris(row, wd, scale, broken_out=bro, shuffle_8=shuffle_8)
        if meas is None:
            continue
        aligned = measure_plan(row["cells"], meas) is not None
        candidate = (scale, meas, bro)
        if best is None:
            best = candidate
        else:
            _, best_meas, best_bro = best
            best_aligned = measure_plan(row["cells"], best_meas) is not None
            if (aligned and not best_aligned) or (aligned == best_aligned and len(bro) < len(best_bro)):
                if len(bro) < len(best_bro):
                    print(f"[omr_bars] {song} row@bar{row['start']}: {scale}x improved rhythm "
                          f"({len(best_bro)}->{len(bro)} broken)")
                best = candidate
        if (idx == 0 and not bro) or (aligned and not bro):
            break

    if best is None:
        return None
    chosen, meas, chosen_bro = best
    if broken_out is not None:
        broken_out.extend(chosen_bro)
    if meta_out is not None:  # capture warnings (tuplet/overflow/ts) from chosen scale
        m = wd / f"row{row['start']:03d}_v2_{chosen}x.mxl"
        if m.exists():
            parsed_measures(m, meta_out=meta_out, shuffle_8=shuffle_8)
    return meas


def omr_row_per_bar(song, row, wd, shuffle_8=False):
    """Per-bar fallback OMR for one row. Returns a list aligned 1:1 with
    row['cells'] (multi-rest cells get {})."""
    img = imread_unicode(row["path"])
    out = []
    bar_no = row["start"]
    for xa, xb, mult in row["cells"]:
        if mult > 1 or img is None:
            out.append(Measure())
        else:
            out.append(omr_single_bar(song, row, wd, img, bar_no, xa, xb, shuffle_8=shuffle_8))
        bar_no += mult
    return out


def measure_plan(cells, meas):
    """Map row cells to Audiveris measure indices, or None when they can't be
    reconciled.

    The old consumption loop assumed measures and cells lined up 1:1 (with a
    multi-rest eating exactly ONE empty measure) and shifted EVERY following
    bar of the row when they didn't — Audiveris exports an N-bar multi-rest
    as N measures, sometimes adds an empty header measure, and sometimes
    merges/splits barlines. This validates the count before consuming:

      * 'expanded': a multi-rest cell of span m consumes m EMPTY measures.
      * 'flat': every cell consumes one measure (multi-rest must be empty).
      * either may be preceded by one empty header measure.

    Returns a list aligned with `cells`: measure index for normal cells,
    None for rest cells.
    """
    n_meas = len(meas)
    flat = len(cells)
    expanded = sum(m for _, _, m in cells)
    for offset in (0, 1):
        if offset and not (n_meas >= 1 and empty_measure(meas[0])):
            continue
        for mode_total, mode in ((expanded, "expanded"), (flat, "flat")):
            if n_meas - offset != mode_total:
                continue
            plan, mi, ok = [], offset, True
            for _, _, mult in cells:
                if mult > 1:
                    span = mult if mode == "expanded" else 1
                    if not all(empty_measure(meas[mi + k]) for k in range(span)):
                        ok = False
                        break
                    plan.append(None)
                    mi += span
                else:
                    plan.append(mi)
                    mi += 1
            if ok:
                return plan
    return None


def build_grid(song, progress=None, rows_override=None, bars_dir=None, cache_dir=None, shuffle_8=None,
               *, allow_visual=True, cancel_event=None, proc_hooks=None):
    """OMR the whole song. Returns (grid, total, info) where info carries
    review metadata: visually-copied bars and row-alignment fallbacks.

    progress: optional callback(done_rows, total_rows) invoked after each row
    so callers can show row-by-row progress during the slow Audiveris pass.
    rows_override: corrected rows (same manifest schema) for an isolated
    rebuild. bars_dir: where the per-bar crops for the visual passes live.
    cache_dir: isolated OCR cache for changed source geometry; corrected
    segmentation must not reuse MusicXML solely because a row number matches."""
    rows = rows_override if rows_override is not None else \
        json.loads(Path(f"music/{song}/rows.json").read_text())
    if shuffle_8 is None:
        hdr_path = Path(f"music/{song}/omr_header.json")
        if hdr_path.exists():
            try:
                shuffle_8 = json.loads(hdr_path.read_text(encoding="utf-8")).get("grooveFeel") == "shuffle-8"
            except Exception:
                shuffle_8 = False
        else:
            shuffle_8 = False
    total = max(r["start"] + sum(c[2] for c in r["cells"]) - 1 for r in rows)
    grid = [[0] * (total * CPB) for _ in DRUMS]
    wd = Path(cache_dir) if cache_dir is not None else Path(f".cache/omr_bars/{song}")
    wd.mkdir(parents=True, exist_ok=True)
    misaligned_rows = []
    rhythm_broken: list[int] = []
    unresolved_bars: dict[int, list] = {}
    drifted_tuplet_bars: dict[int, list[int]] = {}
    visual_bars = set()
    bar_tuplets = {}
    parse_meta: dict = {}
    overlap_cells = 0
    written: set[int] = set()   # bars already filled — first writer wins
    n_rows = len(rows)
    prev_cancel = getattr(_CANCEL_CTX, "cancel_event", None)
    prev_hooks = getattr(_CANCEL_CTX, "proc_hooks", None)
    _CANCEL_CTX.cancel_event = cancel_event
    _CANCEL_CTX.proc_hooks = proc_hooks
    try:
        for ri, row in enumerate(rows):
            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()
            row_broken: list[int] = []
            visuals = {}
            staff = row.get("staff")
            frame = imread_unicode(row["path"], cv2.IMREAD_GRAYSCALE) if allow_visual and staff and len(staff) == 5 else None
            if frame is not None:
                for ci, (xa, xb, mult) in enumerate(row["cells"]):
                    if mult > 1:
                        continue
                    visual = omr_visual.read_bar(frame, staff, xa, xb, bool(shuffle_8))
                    if visual is not None:
                        visuals[ci] = visual
            unresolved = any(mult == 1 and ci not in visuals for ci, (_, _, mult) in enumerate(row["cells"]))
            meas = omr_row(song, row, wd, meta_out=parse_meta, broken_out=row_broken,
                           shuffle_8=bool(shuffle_8)) if unresolved else None
            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()
            plan = measure_plan(row["cells"], meas) if meas is not None else None
            if not unresolved:
                contents = [Measure()] * len(row["cells"])
                plan_idx = [None] * len(row["cells"])
            elif plan is not None:
                contents = [meas[mi] if mi is not None else Measure() for mi in plan]
                plan_idx = plan
            else:
                if meas is not None:
                    print(f"[omr_bars] {song} row@bar{row['start']}: {len(meas)} measures "
                          f"vs {len(row['cells'])} cells "
                          f"(expanded {sum(m for _, _, m in row['cells'])}) — misaligned, "
                          f"falling back to per-bar OMR")
                misaligned_rows.append(row["start"])
                contents = omr_row_per_bar(song, row, wd, shuffle_8=bool(shuffle_8))
                if cancel_event is not None and cancel_event.is_set():
                    raise JobCancelled()
                plan_idx = [None] * len(row["cells"])
            broken_set = set(row_broken)
            row_img = None
            row_img_loaded = False
            bar_no = row["start"]
            for ci, ((xa, xb, mult), m, mi) in enumerate(zip(row["cells"], contents, plan_idx)):
                if ci in visuals and bar_no not in written:
                    m = Measure(*visuals[ci])
                    visual_bars.add(bar_no)
                if bar_no in written:
                    # overlapping placement (rows.json drift survived cropping) —
                    # the earlier row already owns this bar; skip instead of the
                    # old silent last-writer-wins overwrite
                    overlap_cells += 1
                elif mult <= 1 and not empty_measure(m):
                    if plan is not None and ci not in visuals:
                        needs_retry = bool(
                            m.unresolved or any(is_suspicious_omr_tuplet(t) for t in m.tuplets)
                        )
                        if needs_retry and row.get("path"):
                            if not row_img_loaded:
                                row_img = imread_unicode(row["path"])
                                row_img_loaded = True
                            if row_img is not None:
                                alt = omr_single_bar(song, row, wd, row_img, bar_no, xa, xb,
                                                     shuffle_8=bool(shuffle_8))
                                if (
                                    not empty_measure(alt)
                                    and not alt.unresolved
                                    and not any(is_suspicious_omr_tuplet(t) for t in alt.tuplets)
                                ):
                                    m = alt
                                    broken_set.discard(mi)
                    if m.unresolved:
                        unresolved_bars[bar_no] = list(m.unresolved)
                    if m.tuplets:
                        bar_tuplets[str(bar_no - 1)] = m.tuplets
                        drifted = sorted({
                            int(t["count"]) for t in m.tuplets if is_suspicious_omr_tuplet(t)
                        })
                        if drifted:
                            drifted_tuplet_bars[bar_no] = drifted
                    for dr, cells in m.cells.items():
                        for c, st in cells.items():
                            gi = (bar_no - 1) * CPB + c
                            if 0 <= gi < len(grid[0]):
                                grid[DRUMS.index(dr)][gi] = st
                    written.add(bar_no)
                if (
                    (ci not in visuals and mi is not None and mi in broken_set)
                    or bar_no in unresolved_bars
                    or bar_no in drifted_tuplet_bars
                ):
                    rhythm_broken.append(bar_no)
                bar_no += mult
            if progress is not None:
                try:
                    progress(ri + 1, n_rows)
                except Exception:
                    pass
        if cancel_event is not None and cancel_event.is_set():
            raise JobCancelled()
        rhythm_broken_sorted = sorted(set(rhythm_broken))
        unresolved_set = set(unresolved_bars)
        protected = visual_bars | set(rhythm_broken_sorted) | unresolved_set | {int(b) + 1 for b in bar_tuplets}
        grid, copied = fill_empty_bars_from_visual_matches(song, grid, total, bars_dir, skip_bars=protected)
        if cancel_event is not None and cancel_event.is_set():
            raise JobCancelled()
        grid = apply_visual_articulations(song, grid, total, bars_dir=bars_dir,
                                          skip_bars=visual_bars | unresolved_set | {int(b) + 1 for b in bar_tuplets})
    finally:
        _CANCEL_CTX.cancel_event = prev_cancel
        _CANCEL_CTX.proc_hooks = prev_hooks
    warnings = []
    ts = parse_meta.get("timeSignature")
    if ts and parse_meta.get("effectiveCells") not in (None, CPB):
        warnings.append(f"拍号 {ts}：网格固定 16 格/小节，仅前 "
                        f"{parse_meta['effectiveCells']} 格有效，请人工核对")
    if misaligned_rows:
        warnings.append(f"{len(misaligned_rows)} 行小节线对齐失败，已回退逐小节识别："
                        f"行起始小节 {misaligned_rows}")
    if overlap_cells:
        warnings.append(f"{overlap_cells} 个小节存在行重叠放置，已按先到先得保留"
                        "（请核对小节总数）")
    if unresolved_bars:
        for bar_no in sorted(unresolved_bars):
            detail = ", ".join(f"{dr}@{q}" for dr, q in unresolved_bars[bar_no])
            warnings.append(
                f"第 [{bar_no}] 小节存在无法精确表示的音符，请对照原谱手动修订：{detail}"
            )
    for bar_no, counts in sorted(drifted_tuplet_bars.items()):
        if bar_no in unresolved_bars:
            continue
        label = "/".join(str(c) for c in counts)
        warnings.append(
            f"第 [{bar_no}] 小节识别出疑似漂移的高阶连音（{label} 连音），请对照原谱核对修订"
        )
    rhythm_only = sorted(set(rhythm_broken_sorted) - unresolved_set - set(drifted_tuplet_bars))
    if rhythm_only:
        warnings.append(f"{len(rhythm_only)} 个小节的声部时值未对齐，请对照原谱：{rhythm_only}")
    info = {"copiedBars": copied, "misalignedRows": misaligned_rows,
            "rhythmBroken": rhythm_broken_sorted,
            "unresolvedBars": {str(k): v for k, v in sorted(unresolved_bars.items())},
            "warnings": warnings, "parseMeta": parse_meta,
            "visualBars": sorted(visual_bars), "barTuplets": bar_tuplets}
    return grid, total, info


if __name__ == "__main__":
    for name in sys.argv[1:]:
        _, count, info = build_grid(name)
        print(f"{name}: {count} bars, {len(info['visualBars'])} read from frame symbols")
