"""Cut a scrolling drum-chart video into per-BAR images (the ground-truth unit for
the next step to read). PURE rule-based (no Audiveris). Bars are numbered to match
the video's OWN printed bar numbers, so they line up with the reference exactly.

Pipeline per song:
  1. each frame -> detect staff systems (5-line groups) + barlines (CV).
  2. ROW-FIRST cut: a row's top/bottom = the longest blank band in the gap to the
     neighbouring system, so EVERY bar in a row shares one height and nothing from
     the row above/below bleeds in. The drum-clef+time-signature header is merged
     into bar 1 (not a phantom bar).
  3. multi-measure rest = an empty measure (no hi-hat above / kick below) with a
     bold count on top; OCR the count -> that cell stands for N bars.
  4. NUMBERING anchored to the video's printed bar numbers (OCR'd at each system
     start). Per frame the first-row number = consensus of (row number - bars
     above); frames are kept along the longest non-decreasing run of that value so
     a misreading frame can't create phantom bars. This is the ONLY thing that
     pins absolute position for a REPEATED song (identical rows are otherwise
     indistinguishable). If the printed numbers don't OCR (e.g. 720p Jump) it
     falls back to chaining rows by ink-fingerprint and numbering sequentially.
  5. each physical bar number -> crop from the cleanest source frame (no blue
     cursor > not in the top/bottom watermark zone > most vertically interior).

NO beat sub-splitting: bar is the minimum granularity (equal-quarter splitting
truncated note stems/heads — left to the next step).

Outputs (local-only / gitignored, 1-based bar numbers):
  music/<song>/bars/bar<NNN>.png   music/<song>/_frames/f<sec>_annot.png
  music/<song>/index.txt
Check vs reference: python scripts/omr_crops_check.py <song>

Usage: python scripts/omr_crops.py <song> [--step 8]
"""
import sys, re, collections
from pathlib import Path
import numpy as np, cv2

_CODE_ROOT = str(Path(__file__).resolve().parent.parent)
if _CODE_ROOT not in sys.path:
    sys.path.insert(0, _CODE_ROOT)
from scripts.studio.cv_io import imread_unicode, imwrite_unicode

try:
    import pytesseract
    _win_tess = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    if os.name == "nt" and os.path.exists(_win_tess):
        pytesseract.pytesseract.tesseract_cmd = _win_tess
except Exception:
    pytesseract = None


def fnum(p):
    m = re.search(r"(\d+)", Path(p).stem)
    return int(m.group(1)) if m else 0


def staff_lines(gray, x0, x1, thresh=150):
    dark = (gray[:, x0:x1] < thresh).sum(axis=1); w = x1 - x0
    rows = [y for y in range(gray.shape[0]) if dark[y] > 0.45 * w]
    g = []
    if rows:
        s = p = rows[0]
        for y in rows[1:]:
            if y - p > 3:
                g.append((s + p) // 2); s = y
            p = y
        g.append((s + p) // 2)
    return g


def systems(lines):
    out = []; i = 0
    while i + 4 < len(lines):
        five = lines[i:i + 5]; d = np.diff(five); sp = np.median(d)
        if np.all(np.abs(d - sp) <= 5) and 8 <= sp <= 40:
            out.append((five, float(sp))); i += 5
        else:
            i += 1
    return out


def detect_frame_systems(gray, x0, x1):
    """Detect 5-line systems, adapting threshold up on bright pages with light-gray staff lines."""
    best_lines = staff_lines(gray, x0, x1, thresh=150)
    best_sys = systems(best_lines)
    best_thresh = 150
    page_bg = float(np.median(gray[:, x0:x1])) if gray.size and x1 > x0 else 0.0
    if page_bg >= 220:
        for cand in (185, 205):
            cand_lines = staff_lines(gray, x0, x1, thresh=cand)
            cand_sys = systems(cand_lines)
            if len(cand_sys) > len(best_sys):
                best_lines, best_sys, best_thresh = cand_lines, cand_sys, cand
    return best_lines, best_sys, best_thresh


def barlines(gray, five, x0, x1, sp, thresh=150):
    """Barline = column dark for ~the full staff height (cov>=0.9) AND thin
    (<= sp*0.55). Excludes the drum clef (cov~0.55), time signature (wide), note
    stems (cov<=0.7). Double/section barlines merged."""
    top, bot = five[0], five[-1]; band = gray[top:bot + 1, x0:x1]
    h = bot - top + 1
    cov = (band < thresh).sum(axis=0) / h
    # A stem can traverse the whole staff when its head and beam lie at opposite
    # ends. Barline strokes stop at the outside lines.
    inner = max(2, round(sp * 0.2))
    outer = max(inner + 3, round(sp * 0.65))
    above = gray[max(0, top - outer):max(0, top - inner), x0:x1]
    below = gray[bot + inner + 1:bot + outer + 1, x0:x1]
    is_barline = cov >= 0.9
    for outside in (above, below):
        if outside.size:
            is_barline &= (outside < thresh).sum(axis=0) < 3
    cols = (np.flatnonzero(is_barline) + x0).tolist()
    cands = []
    if cols:
        s = p = cols[0]
        for x in cols[1:]:
            if x - p > 3:
                cands.append((s, p)); s = x
            p = x
        cands.append((s, p))
    maxw = max(6, sp * 0.55)
    bars = [(a + b) // 2 for a, b in cands if (b - a) <= maxw]
    merged = []
    for x in bars:
        if merged and x - merged[-1] < sp * 0.9:
            merged[-1] = (merged[-1] + x) // 2
        else:
            merged.append(x)
    return merged


def refine_staff_window(gray, all_lines, five, sp, x0, x1):
    """A busy row (dense accents/'o' marks above the staff) can yield a 6th
    near-staff horizontal line, so systems() greedily picks the wrong 5 of the 6
    and the window is misaligned by one line — barlines then span none of it. When
    a group yields < 2 barlines, try ONLY the two windows shifted by a single line
    (sharing 4 of 5 lines, still evenly spaced) and adopt one if its barlines
    clearly span it. The single-line restriction keeps genuine low-barline rows
    (multi-rests, partial tails) from grabbing a neighbouring staff's barlines."""
    best_n = len(barlines(gray, five, x0, x1, sp))
    if best_n >= 2:
        return five, sp
    try:
        i = all_lines.index(five[0])
    except ValueError:
        return five, sp
    best = (five, sp)
    for j in (i - 1, i + 1):                       # shift the 5-window by one line
        if j < 0 or j + 5 > len(all_lines):
            continue
        w = all_lines[j:j + 5]
        d = np.diff(w); s = float(np.median(d))
        if not (np.all(np.abs(d - s) <= 5) and 8 <= s <= 40):   # still a real staff
            continue
        n = len(barlines(gray, w, x0, x1, max(s, 6.0)))
        if n > best_n:
            best_n = n; best = (list(w), max(s, 6.0))
    return best


def has_blue_cursor(bgr):
    """Detect the translucent light-blue playback cursor as a near-full-height
    VERTICAL blue band (robust regardless of crop width — a row-wide mean would
    dilute the thin band below threshold)."""
    if bgr.size == 0:
        return False
    b = bgr[:, :, 0].astype(int); g = bgr[:, :, 1].astype(int); r = bgr[:, :, 2].astype(int)
    mask = (b - np.maximum(r, g) > 12) & (b > 80)
    col = mask.mean(axis=0)            # fraction of blue rows per column
    return int((col > 0.4).sum()) >= 3  # >=3 columns are mostly-blue -> cursor band


def longest_white_center(ink, lo, hi, width):
    """Center of the LONGEST near-white run in ink[lo:hi] — the true blank band
    that separates two rows (longer than the small staff-to-notehead gaps), so the
    cut lands below this row's kicks / above its hi-hat, not through them."""
    lo = max(0, lo); hi = min(len(ink), hi)
    if hi <= lo:
        return lo
    thr = max(3, 0.002 * width)
    best_len, best_c = -1, (lo + hi) // 2
    run = None
    for y in range(lo, hi):
        if ink[y] < thr:
            run = y if run is None else run
        else:
            if run is not None:
                if y - run > best_len:
                    best_len = y - run; best_c = (run + y) // 2
                run = None
    if run is not None and hi - run > best_len:
        best_c = (run + hi) // 2
    return best_c


def row_fp(gray, ytop, ybot, x0, x1, n=128):
    """Per-row horizontal ink fingerprint (note pattern), resampled to n points."""
    band = (gray[max(0, ytop):ybot, x0:x1] < 150).sum(axis=0).astype(float)
    if band.size < 2:
        return np.zeros(n)
    fp = np.interp(np.linspace(0, band.size - 1, n), np.arange(band.size), band)
    return fp - fp.mean()


def ncc(a, b):
    return float((a * b).sum() / ((np.linalg.norm(a) * np.linalg.norm(b)) + 1e-9))


def rows_advanced(fpsA, fpsB):
    """How many rows the sheet scrolled between frame A and B: the row-shift k
    (>=0) that best aligns A.rows[k+j] with B.rows[j] by fingerprint corr. Matching
    a whole screen of rows at once is robust to staff-line periodicity & repeats."""
    best = (-1e18, 0)
    for k in range(0, len(fpsA)):
        m = min(len(fpsA) - k, len(fpsB))
        if m < 1:
            break
        sc = sum(ncc(fpsA[k + j], fpsB[j]) for j in range(m)) / m
        # prefer higher corr; tie-break smaller advance
        if (sc, -k) > (best[0], -best[1]):
            best = (sc, k)
    return best[1]


def ocr_number_above(gray, top, sp, xa, xb):
    """Read the bold repeat count printed above a multi-measure rest. Tesseract
    needs the digits isolated with a white quiet-zone (else the bold music-font
    '12' misreads as '42'), so locate the number blob, upscale, and pad.

    Only the CENTRAL 40% of the cell is sampled: rest counts are centered
    above the rest bar, while the printed BAR NUMBER sits at the row's left
    edge — sampling the full width read DL's bar number "29" as a count and
    turned a normal bar into a phantom 9-bar rest."""
def _normalize_glyph_24x32(patch):
    """Resize binary glyph preserving aspect ratio, centered inside a 24x32 frame."""
    h, w = patch.shape[:2]
    scale = min(22.0 / max(1, w), 30.0 / max(1, h))
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))
    resized = (cv2.resize(patch.astype(np.uint8), (nw, nh), interpolation=cv2.INTER_AREA) > 0)
    canvas = np.zeros((32, 24), dtype=bool)
    y0 = (32 - nh) // 2
    x0 = (24 - nw) // 2
    canvas[y0:y0 + nh, x0:x0 + nw] = resized
    return canvas


def _build_digit_templates():
    """Pre-render aspect-preserved 24x32 binary digit templates across OpenCV fonts."""
    fonts = [
        cv2.FONT_HERSHEY_SIMPLEX,
        cv2.FONT_HERSHEY_DUPLEX,
        cv2.FONT_HERSHEY_COMPLEX,
        cv2.FONT_HERSHEY_TRIPLEX,
    ]
    out = {}
    for ch in "0123456789":
        variants = []
        for font in fonts:
            for thick in (2, 3, 4):
                canvas = np.zeros((64, 64), dtype=np.uint8)
                cv2.putText(canvas, ch, (12, 48), font, 1.35, 255, thick, cv2.LINE_AA)
                ys, xs = np.where(canvas > 110)
                if not xs.size:
                    continue
                patch = (canvas[ys.min():ys.max() + 1, xs.min():xs.max() + 1] > 110).astype(np.uint8)
                variants.append(_normalize_glyph_24x32(patch))
        out[ch] = variants
    return out


_DIGIT_TEMPLATES = None


def _ocr_digits_cv(bw_mask, max_digits=3):
    """Zero-dependency OpenCV template digit reader for clean music-chart numerals.

    `bw_mask` is a boolean / 0-1 foreground mask or low-res uint8 patch (if grayscale
    is passed via `_ocr_gray_digits_cv`, upscales 4x bicubic + Otsu first). Here
    horizontally overlapping strokes (like open '4' or broken thin loops) are merged
    into one character bounding box before template matching.
    """
    global _DIGIT_TEMPLATES
    mask = (bw_mask > 0).astype(np.uint8)
    if mask.size == 0 or int(mask.sum()) < 8:
        return ""
    if _DIGIT_TEMPLATES is None:
        _DIGIT_TEMPLATES = _build_digit_templates()
    n, _, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    comps = []
    for k in range(1, n):
        x, y, w, h, area = [int(v) for v in stats[k]]
        if area < 10 or w < 1 or h < 6:
            continue
        comps.append([x, y, x + w, y + h, area])
    if not comps:
        return ""
    comps.sort(key=lambda c: c[0])
    # Merge sub-components whose x-intervals overlap meaningfully (e.g. two strokes of '4')
    merged = [comps[0][:4]]
    for x0, y0, x1, y1, _area in comps[1:]:
        px0, py0, px1, py1 = merged[-1]
        overlap = min(px1, x1) - max(px0, x0)
        min_w = min(px1 - px0, x1 - x0)
        if overlap >= max(2, int(0.25 * min_w)):
            merged[-1] = [min(px0, x0), min(py0, y0), max(px1, x1), max(py1, y1)]
        else:
            merged.append([x0, y0, x1, y1])
    heights = [c[3] - c[1] for c in merged]
    med_h = float(np.median(heights)) if heights else 0.0
    digits = []
    for x0, y0, x1, y1 in merged:
        cw, ch = x1 - x0, y1 - y0
        if ch < max(6, int(0.45 * med_h)) or cw > max(ch * 1.4, 48):
            continue
        patch = mask[y0:y1, x0:x1]
        resized = _normalize_glyph_24x32(patch)
        best_ch, best_score = "", 0.0
        for dch, tpls in _DIGIT_TEMPLATES.items():
            for tpl in tpls:
                inter = int(np.logical_and(resized, tpl).sum())
                union = int(np.logical_or(resized, tpl).sum())
                iou = inter / max(1, union)
                if iou > best_score:
                    best_score = iou
                    best_ch = dch
        if best_ch and best_score >= 0.36:
            digits.append(best_ch)
            if len(digits) >= max_digits:
                break
    return "".join(digits)


def _ocr_gray_digits_cv(gray_crop, max_digits=3):
    """Upscale a small grayscale numeral crop 4x and binarize cleanly for _ocr_digits_cv."""
    if gray_crop is None or gray_crop.size == 0:
        return ""
    up = cv2.resize(gray_crop, None, fx=4, fy=4, interpolation=cv2.INTER_CUBIC)
    bg = float(np.percentile(up, 90)) if up.size else 255.0
    thr = min(205, max(120, int(bg * 0.78)))
    return _ocr_digits_cv(up < thr, max_digits=max_digits)


def ocr_number_above(gray, top, sp, xa, xb):
    """Number printed centred above the staff (multi-measure rest count: 4, 8, 12...).
    Looks ONLY in the middle 40% horizontally so a neighbouring clef/accent is
    excluded, and ignores blobs smaller than 24 px."""
    w = xb - xa
    cx0 = xa + int(0.30 * w); cx1 = xb - int(0.30 * w)
    if cx1 <= cx0:
        cx0, cx1 = xa, xb
    t = max(0, int(top - 4.7 * sp)); b = int(top - 0.4 * sp)
    region = gray[t:b, cx0:cx1]
    if region.size == 0:
        return 1
    bw = (region < 175).astype(np.uint8)
    n, _, stats, _ = cv2.connectedComponentsWithStats(bw, 8)
    blobs = [stats[k] for k in range(1, n) if stats[k][4] > 24]
    if not blobs:
        return 1
    xs = min(s[0] for s in blobs); xe = max(s[0] + s[2] for s in blobs)
    ys = min(s[1] for s in blobs); ye = max(s[1] + s[3] for s in blobs)
    txt = ""
    num = region[max(0, ys - 4):ye + 4, max(0, xs - 4):xe + 4]
    if pytesseract is not None and num.size:
        up = cv2.resize(num, None, fx=5, fy=5, interpolation=cv2.INTER_CUBIC)
        _, up_bin = cv2.threshold(up, 150, 255, cv2.THRESH_BINARY)
        up_bin = cv2.copyMakeBorder(up_bin, 40, 40, 40, 40, cv2.BORDER_CONSTANT, value=255)
        try:
            txt = pytesseract.image_to_string(
                up_bin, config="--psm 8 -c tessedit_char_whitelist=0123456789").strip()
        except Exception:
            txt = ""
    if not (txt.isdigit() and 1 <= int(txt) <= 99):
        txt = _ocr_gray_digits_cv(num, max_digits=2)
    if txt.isdigit() and 1 <= int(txt) <= 99:
        k = max(range(1, n), key=lambda i: stats[i][4])
        sx, sy, sw, sh = stats[k][:4]
        widths = bw[sy:sy + sh, sx:sx + sw].sum(axis=1)
        h = len(widths)
        if h:
            top_w = int(widths[: int(h * 0.35)].max())
            mid_w = int(widths[int(h * 0.30): int(h * 0.70)].min())
            bot_w = int(widths[int(h * 0.65):].max())
            if txt == "6" and sh > sw and min(top_w, bot_w) >= 0.75 * max(top_w, bot_w) \
                    and mid_w <= 0.65 * max(top_w, bot_w):
                txt = "8"
            elif txt == "7" and bot_w >= 0.6 * max(top_w, bot_w) \
                    and mid_w <= 0.75 * max(top_w, bot_w):
                txt = "5"
        return int(txt)
    return 1


def ocr_row_number(gray, top, sp, left):
    """Read the bar number printed at the start of a system (left, above the
    staff). Returns int or None. Used to ANCHOR numbering to the video's own bar
    numbers so per-row count errors can't accumulate into drift."""
    reg = gray[max(0, int(top - 3.3 * sp)):int(top - 0.2 * sp),
               max(0, left - int(2.6 * sp)):left + int(3.0 * sp)]
    if reg.size == 0:
        return None
    bw = (reg < 175).astype(np.uint8)
    n, _, stats, _ = cv2.connectedComponentsWithStats(bw, 8)
    blobs = [stats[k] for k in range(1, n) if stats[k][4] > 12]
    if not blobs:
        return None
    xs = min(s[0] for s in blobs); xe = max(s[0] + s[2] for s in blobs)
    ys = min(s[1] for s in blobs); ye = max(s[1] + s[3] for s in blobs)
    txt = ""
    num = reg[max(0, ys - 4):ye + 4, max(0, xs - 4):xe + 4]
    if pytesseract is not None and num.size:
        up = cv2.resize(num, None, fx=5, fy=5, interpolation=cv2.INTER_CUBIC)
        _, up_bin = cv2.threshold(up, 150, 255, cv2.THRESH_BINARY)
        up_bin = cv2.copyMakeBorder(up_bin, 40, 40, 40, 40, cv2.BORDER_CONSTANT, value=255)
        try:
            txt = pytesseract.image_to_string(
                up_bin, config="--psm 8 -c tessedit_char_whitelist=0123456789").strip()
        except Exception:
            txt = ""
    if not (txt.isdigit() and 1 <= int(txt) <= 999):
        txt = _ocr_gray_digits_cv(num, max_digits=3)
    return int(txt) if txt.isdigit() and 1 <= int(txt) <= 999 else None


MAX_MULTIREST = 16  # drum-chart multi-rests stay far below this; bigger = OCR garbage
                   # (DL misread a watermark as 73 and phantom-inflated 60 bars)


def cell_multiplicity(gray, top, bot, sp, xa, xb, M=None):
    """How many bars this written cell represents. A multi-measure rest is an EMPTY
    measure (no hi-hat above the staff, no kick below) carrying a thick continuous
    horizontal beam in the staff interior and a count number centered on top.

    Crucial: staff lines themselves can sit at gray ~160..205 on light charts, so
    checking raw `any(axis=0)` on `< 165` would match thin 1-2px staff lines across
    EVERY normal measure! Instead, erode vertically by `k = max(3, int(0.25*sp))`
    (3-4px minimum beam thickness) so thin staff lines vanish completely while
    the thick multi-rest bar remains continuous across >= 75% of the inner width.
    """
    w = xb - xa
    gx0 = xa + (int(0.12 * w) if w > 4.0 * sp else 0)
    gx1 = xb - (int(0.04 * w) if w > 4.0 * sp else 0)
    if gx1 <= gx0:
        gx0, gx1 = xa, xb
    hh_band = gray[max(0, int(top - 2.2 * sp)):max(0, int(top - 0.3 * sp)), gx0:gx1]
    kk_band = gray[int(bot + 0.3 * sp):int(bot + 2.2 * sp), gx0:gx1]
    hh = (hh_band < 160).mean() if hh_band.size else 0
    kk = (kk_band < 160).mean() if kk_band.size else 0
    if hh < 0.03 and kk < 0.03:           # empty above/below -> multi-measure rest?
        interior = (gray[int(top + 0.15 * sp):int(bot - 0.15 * sp), gx0:gx1] < 175).astype(np.uint8)
        if interior.shape[1] and interior.shape[0] >= 4:
            beam_h = max(3, int(round(0.25 * sp)))
            thick_beam = cv2.erode(interior, np.ones((beam_h, 1), dtype=np.uint8))
            col_cov = float(thick_beam.any(axis=0).mean())
            if col_cov < 0.75:            # noteheads or thin staff lines only, not a multi-rest
                return 1
            n = ocr_number_above(gray, top, sp, xa, xb)
            return max(1, min(n, MAX_MULTIREST))
    return 1


def _distrust_leading_multirest(cells):
    """Treat a narrow leading clef or meter cell as one bar."""
    if len(cells) >= 2 and cells[0][2] > 1:
        median_width = float(np.median([right - left for left, right, _ in cells]))
        left, right, _ = cells[0]
        if median_width > 0 and right - left < 0.55 * median_width:
            return [(left, right, 1), *cells[1:]]
    return cells


def detect_score_header_meta(bgr_img, first_staff_top, sp):
    """Extract chart header tempo (`= <bpm>`) and Shuffle/Swing pill badge above the first system."""
    import re
    if bgr_img is None or getattr(bgr_img, "size", 0) == 0:
        return {}
    _H, W = bgr_img.shape[:2]
    gray = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2GRAY) if bgr_img.ndim == 3 else bgr_img
    y1 = max(20, int(first_staff_top - 0.4 * sp))
    y0 = max(0, int(y1 - 12.5 * sp))
    band = gray[y0:y1, 0:min(W, int(W * 0.48))]
    if band.size == 0:
        return {}
    out = {}

    if pytesseract is not None:
        try:
            _, bin_img = cv2.threshold(band, 175, 255, cv2.THRESH_BINARY)
            txt = pytesseract.image_to_string(bin_img, config="--psm 6")
            low = txt.lower()
            if "shuffle" in low or "swing" in low:
                out["grooveFeel"] = "shuffle-8"
            m = re.search(r"=\s*(\d{2,3})", txt)
            if m:
                val = int(m.group(1))
                if 35 <= val <= 260:
                    out["bpmHint"] = val
        except Exception:
            pass

    bw = (band < 180).astype(np.uint8)
    if "grooveFeel" not in out:
        contours, _ = cv2.findContours(bw, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in contours:
            rx, ry, rw, rh = cv2.boundingRect(cnt)
            if 36 <= rw <= 220 and 14 <= rh <= 54 and 1.8 <= (rw / max(1, rh)) <= 5.5:
                inner = bw[ry + 3:max(ry + 4, ry + rh - 3), rx + 3:max(rx + 4, rx + rw - 3)]
                if inner.size:
                    ni, _, istats, _ = cv2.connectedComponentsWithStats(inner, 8)
                    glyph_blobs = [istats[k] for k in range(1, ni) if istats[k][4] >= 6]
                    fill_ratio = float(inner.mean())
                    if glyph_blobs and 0.05 <= fill_ratio <= 0.65:
                        gx_span = max(int(s[0] + s[2]) for s in glyph_blobs) - min(int(s[0]) for s in glyph_blobs)
                        if gx_span >= 0.45 * rw:
                            out["grooveFeel"] = "shuffle-8"
                            break
    if "bpmHint" not in out:
        n, _, stats, _ = cv2.connectedComponentsWithStats(bw, 8)
        bars = [stats[k] for k in range(1, n) if 6 <= stats[k][2] <= 24 and 1 <= stats[k][3] <= 6]
        eq_right = None
        eq_yc = 0
        for i, a in enumerate(bars):
            for b in bars[i + 1:]:
                if abs(int(a[0]) - int(b[0])) <= 4 and abs(int(a[2]) - int(b[2])) <= 4 and 3 <= abs(int(a[1]) - int(b[1])) <= 12:
                    eq_right = max(int(a[0] + a[2]), int(b[0] + b[2]))
                    eq_yc = (int(a[1] + a[3] / 2) + int(b[1] + b[3] / 2)) // 2
                    break
            if eq_right is not None:
                break
        if eq_right is not None:
            ry0 = max(0, eq_yc - int(1.4 * sp))
            ry1 = min(bw.shape[0], eq_yc + int(1.4 * sp))
            rx1 = min(bw.shape[1], eq_right + int(4.5 * sp))
            digits = _ocr_gray_digits_cv(band[ry0:ry1, eq_right + 1:rx1], max_digits=3)
            if digits.isdigit():
                val = int(digits)
                if 35 <= val <= 260:
                    out["bpmHint"] = val
    return out


def row_band(ink, five, prev_five, next_five, sp, H, width):
    """Vertical extent of this system's row: cut at the center of the blank band
    that separates it from each neighbour. Uses the LONGEST white run so the cut
    falls past this row's kicks (below) and hi-hat (above), never through them.
    Adjacent rows share the cut, so all bars in a row get one uniform height.

    A hard height clamp guards against a runaway band: when the white-run
    search lands 2 systems away the crop swallowed TWO staves (DL rows 60-67
    rendered double-height). A staff plus its hat/kick margins never needs
    more than seven staff-spaces above the top line."""
    top = five[0]; bot = five[-1]
    if prev_five is not None:
        ytop = longest_white_center(ink, prev_five[-1] + 1, top, width)
    else:  # top system in frame: blank band within ~8*sp above the top line
        ytop = longest_white_center(ink, int(top - 8 * sp), int(top - sp), width)
    if next_five is not None:
        ybot = longest_white_center(ink, bot + 1, next_five[0], width)
    else:  # bottom system: blank band within ~5.5*sp below the bottom line
        ybot = longest_white_center(ink, int(bot + sp), int(bot + 5.5 * sp), width)
    # anchor the clamp to the STAFF itself so its own hat/kick margins and triplet brackets survive
    ytop = max(ytop, int(top - 7.0 * sp))
    ybot = min(ybot, int(bot + 5.0 * sp))
    return ytop, ybot


def merge_sliver_bars(
    bars: list[tuple[int, int]], sp: float
) -> list[tuple[int, int]]:
    """Coalesce narrow false barline slivers caused by clefs, repeats, or dense drum fills."""
    if len(bars) < 2:
        return list(bars)

    widths = [b - a for a, b in bars]
    wide = [w for w in widths if w >= max(8.0 * sp, 1.0)]
    ref_w = float(np.median(wide if wide else widths))
    if ref_w <= 0:
        return list(bars)

    # First collapse multi-sliver clusters (e.g., dense 16th/triplet fill stems
    # cut a single bar into 2..8 narrow fragments) before looking at neighbours.
    coalesced: list[tuple[int, int]] = []
    i = 0
    while i < len(bars):
        a, b = bars[i]
        if (b - a) < 0.45 * ref_w:
            j = i
            while j + 1 < len(bars) and (bars[j + 1][1] - bars[j + 1][0]) < 0.45 * ref_w:
                j += 1
            if j > i:
                # Multiple consecutive slivers belong to one fragmented bar; if the
                # tail slice right after them is also narrower than a normal bar,
                # fold it into the same bar rather than leaving a stub bar.
                end_x = bars[j][1]
                while j + 1 < len(bars) and (bars[j + 1][1] - bars[j + 1][0]) < 0.65 * ref_w:
                    j += 1
                    end_x = bars[j][1]
                coalesced.append((a, end_x))
                i = j + 1
                continue
        coalesced.append((a, b))
        i += 1

    # Single interior sliver (<30% of reference bar width): merge into its LEFT neighbour.
    if len(coalesced) >= 3:
        merged = [coalesced[0]]
        for a, b in coalesced[1:]:
            if (b - a) < 0.30 * ref_w and merged:
                pa, _pb = merged[-1]
                merged[-1] = (pa, b)
            else:
                merged.append((a, b))
        coalesced = merged

    # Leading sliver (drum clef + time signature) merges into the first measure.
    if len(coalesced) >= 2 and (coalesced[0][1] - coalesced[0][0]) < 0.40 * ref_w:
        coalesced = [(coalesced[0][0], coalesced[1][1])] + coalesced[2:]

    # Trailing sliver (end repeat / final barline pair) merges into the last measure.
    if len(coalesced) >= 2 and (coalesced[-1][1] - coalesced[-1][0]) < 0.30 * ref_w:
        coalesced = coalesced[:-2] + [(coalesced[-2][0], coalesced[-1][1])]

    return coalesced


def main():
    for _stream in (sys.stdout, sys.stderr):
        if hasattr(_stream, "reconfigure"):
            try:
                _stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass
    args = sys.argv[1:]
    song = [a for a in args if not a.startswith("--")][0]
    paged = "--paged" in args
    frames_dir = f".cache/omr/{song}/frames"
    out = Path("music") / song
    for sub in ("bars", "_frames"):
        (out / sub).mkdir(parents=True, exist_ok=True)

    files = [str(p) for p in sorted(Path(frames_dir).glob("f[0-9]*.png"), key=fnum)]
    if not files:
        print(f"no frames in {frames_dir}"); return

    # --- pass 1: detect rows + barlines per frame, build ink profiles -----------
    frames = []  # (fn, path, H, W, profile, rows)  rows: list of dicts
    for f in files:
        img = imread_unicode(f)
        if img is None:
            continue
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        H, W = gray.shape; x0, x1 = int(W * 0.04), int(W * 0.985)
        ink = (gray[:, x0:x1] < 150).sum(axis=1)
        all_lines, sysz, staff_thresh = detect_frame_systems(gray, x0, x1)
        if not sysz:
            continue
        nsys = len(sysz)
        rows = []
        for si, (five, sp) in enumerate(sysz):
            sp = max(sp, 6.0)
            # fix one-line staff misalignment on busy rows (recovers their barlines)
            five, sp = refine_staff_window(gray, all_lines, five, sp, x0, x1)
            prev_five = sysz[si - 1][0] if si > 0 else None
            next_five = sysz[si + 1][0] if si + 1 < nsys else None
            ytop, ybot = row_band(ink, five, prev_five, next_five, sp, H, x1 - x0)
            bl = barlines(gray, five, x0, x1, sp)
            if len(bl) < 2 and staff_thresh > 150:
                bl_light = barlines(gray, five, x0, x1, sp, thresh=staff_thresh)
                if len(bl_light) > len(bl):
                    bl = bl_light
            rowmask = (gray[five[0], x0:x1] < staff_thresh)
            left = x0 + int(np.argmax(rowmask)) if rowmask.any() else x0
            bounds = [left] + [b for b in bl if b > left + 3.5 * sp]
            bars = [(bounds[i], bounds[i + 1]) for i in range(len(bounds) - 1)
                    if bounds[i + 1] - bounds[i] >= sp * 2]

            def _col_dark(x):
                col = gray[five[0]:five[-1] + 1, max(x - 1, 0):x + 2]
                return float((col < 150).mean()) if col.size else 0.0

            # recover missed (faint) barlines geometrically: bars in a row are
            # ~equal width, so split any bar ~2x+ the row's median — but ONLY at
            # split points where a real (possibly faint) vertical line exists.
            # The old blind split fabricated cells with no barline evidence
            # (DL: phantom 60px slivers + inflated bar counts).
            if len(bars) >= 2:
                med = float(np.median([b - a for a, b in bars]))
                split = []
                for a, b in bars:
                    k = int(round((b - a) / med)) if med > 0 else 1
                    ok = False
                    if k >= 2 and (b - a) > 1.6 * med:
                        step = (b - a) / k
                        xs = [int(a + t * step) for t in range(1, k)]
                        if all(_col_dark(x) > 0.35 for x in xs):
                            ok = True
                            for t in range(k):
                                split.append((int(a + t * step), int(a + (t + 1) * step)))
                    if not ok:
                        split.append((a, b))
                bars = split
            bars = merge_sliver_bars(bars, sp)
            yc = (five[0] + five[-1]) / 2.0
            rows.append({"si": si, "nsys": nsys, "top": five[0], "bot": five[-1], "staff": five,
                         "ytop": ytop, "ybot": ybot, "bars": bars, "sp": sp,
                         "x0": x0, "x1": x1, "staff_thresh": staff_thresh,
                         "fp": row_fp(gray, ytop, ybot, x0, x1),
                         "in_wm": yc < 0.10 * H or yc > 0.90 * H})
        frames.append({"fn": fnum(f), "path": f, "H": H, "W": W, "rows": rows})

    # --- per row: cells (with multi-rest multiplicity), span, OCR'd bar number ---
    for fr in frames:
        _fr_img = imread_unicode(fr["path"])
        if _fr_img is None:
            continue
        gray = cv2.cvtColor(_fr_img, cv2.COLOR_BGR2GRAY)
        for r in fr["rows"]:
            rm = (gray[r["top"], r["x0"]:r["x1"]] < r.get("staff_thresh", 150))
            left = r["x0"] + int(np.argmax(rm)) if rm.any() else r["x0"]
            cells = [(xa, xb, cell_multiplicity(gray, r["top"], r["bot"], r["sp"], xa, xb))
                     for (xa, xb) in r["bars"]]
            r["cells"] = _distrust_leading_multirest(cells)
            r["span"] = sum(m for _, _, m in r["cells"])
            r["ocr"] = ocr_row_number(gray, r["top"], r["sp"], left)


    # --- decide if the printed bar numbers are reliable (song-dependent) ---------
    # The OCR'd row numbers must increase top-to-bottom within a frame. 1080p sheets
    # (21Guns/Faint) read cleanly and monotonically; 720p (Jump) returns garbage
    # like [92,56,70,4,16]. (We test monotonicity, not span-match, because faint
    # barlines make spans imperfect even when the printed numbers are correct.)
    consistent = total = 0
    for fr in frames:
        nums = [r["ocr"] for r in fr["rows"] if r["ocr"]]
        if len(nums) < 2:
            continue
        total += 1
        if all(nums[i] < nums[i + 1] for i in range(len(nums) - 1)):
            consistent += 1
    ocr_reliable = total >= 2 and consistent / total >= 0.5
    print(f"  [ocr] frames-with>=2-nums={total} monotonic={consistent} reliable={ocr_reliable}")

    # --- reconcile multi-rest spans against the printed bar-number gaps ----------
    # The bold rest count is the least reliable OCR ('12' bold-misreads as '42',
    # '8' as '6'), and a wrong count shifts every following row of that frame
    # (phantom bars). When the printed row numbers are trustworthy, the bars
    # between two readable rows must equal their difference. A LONE multi-rest
    # takes the gap outright; with SEVERAL rest cells park the residual on the
    # last one so the row's span is exact before placement votes on it.
    if ocr_reliable:
        for fr in frames:
            rws = fr["rows"]
            for i, r in enumerate(rws):
                mr = [k for k, (_, _, m) in enumerate(r["cells"]) if m > 1]
                if not mr or not r["ocr"]:
                    continue
                if i + 1 < len(rws) and rws[i + 1]["ocr"]:
                    gap_total = rws[i + 1]["ocr"] - r["ocr"]
                    if len(mr) == 1:
                        others = sum(m for k, (_, _, m) in enumerate(r["cells"])
                                     if k != mr[0])
                        gap = gap_total - others
                        if 1 <= gap <= 30 and gap != r["cells"][mr[0]][2]:
                            xa, xb, _ = r["cells"][mr[0]]
                            r["cells"][mr[0]] = (xa, xb, gap)
                            r["span"] = sum(m for _, _, m in r["cells"])
                    else:
                        residual = gap_total - r["span"]
                        if residual != 0 and abs(residual) <= 8:
                            k = mr[-1]
                            xa, xb, m = r["cells"][k]
                            if m + residual >= 1:
                                r["cells"][k] = (xa, xb, m + residual)
                                r["span"] = sum(m2 for _, _, m2 in r["cells"])

    # --- assign each (frame,row) an ABSOLUTE start bar ---------------------------
    placed = collections.defaultdict(list)  # start_bar -> [(frame_idx, row)]
    if paged:
        cur = 1
        for fi, fr in enumerate(frames):
            for r in fr["rows"]:
                if r["span"] > 0:
                    placed[cur].append((fi, r))
                    cur += r["span"]
    elif ocr_reliable:
        # OCR-anchored. Per frame, the first-row bar number s0 = consensus of
        # (each readable row's number - cumulative span above it); a single misread
        # is outvoted. Then, since the sheet scrolls forward, s0 must be
        # NON-DECREASING across frames in time order — keep the longest such run and
        # DROP outlier frames whose OCR went wrong (e.g. one frame reading the
        # 12-bar rest as "42" and landing it at bar 46). Dropped frames' rows are
        # covered by the kept overlapping frames. Pins numbering to the video.
        s0s = []
        for fr in frames:
            rows = fr["rows"]; pref = [0]
            for r in rows:
                pref.append(pref[-1] + r["span"])
            votes = collections.Counter(r["ocr"] - pref[k]
                                        for k, r in enumerate(rows) if r["ocr"])
            s0s.append(votes.most_common(1)[0][0] if votes else None)
        # longest non-decreasing subsequence over frames with a value
        idx = [i for i, s in enumerate(s0s) if s is not None]
        keep = set()
        if idx:
            dp = {i: 1 for i in idx}; par = {i: -1 for i in idx}
            for a in range(len(idx)):
                for b in range(a):
                    if s0s[idx[b]] <= s0s[idx[a]] and dp[idx[b]] + 1 > dp[idx[a]]:
                        dp[idx[a]] = dp[idx[b]] + 1; par[idx[a]] = idx[b]
            cur = max(idx, key=lambda i: dp[i])
            while cur != -1:
                keep.add(cur); cur = par[cur]
        for fi, fr in enumerate(frames):
            if fi not in keep:
                continue
            rows = fr["rows"]; pref = [0]
            for r in rows:
                pref.append(pref[-1] + r["span"])
            s0 = s0s[fi]
            for k, r in enumerate(rows):
                start = s0 + pref[k]
                if start >= 1 and r["span"] > 0:
                    placed[start].append((fi, r))
    else:
        # fingerprint chain: match each row's ink fingerprint across frames to get a
        # global row order, then number rows sequentially by their bar span.
        base = [0]
        for i in range(1, len(frames)):
            fpsA = [r["fp"] for r in frames[i - 1]["rows"]]
            fpsB = [r["fp"] for r in frames[i]["rows"]]
            base.append(base[-1] + rows_advanced(fpsA, fpsB))
        gi_groups = collections.defaultdict(list)
        for i, fr in enumerate(frames):
            for j, r in enumerate(fr["rows"]):
                gi_groups[base[i] + j].append((i, r))
        cur = 1
        for gi in sorted(gi_groups):
            members = gi_groups[gi]
            spspan = collections.Counter(r["span"] for _, r in members if r["span"] > 0)
            if not spspan:
                continue
            placed[cur] = members
            cur += spspan.most_common(1)[0][0]

    # --- global continuity repair: physical rows can never OVERLAP in bar
    # numbers. Overlapping placements are drift artifacts (a mis-spanned row
    # in one frame shifts every later row of that frame; DL produced 9/12,
    # 17/18 double placements and m-inflated chains). A row fully inside the
    # kept chain is redundant → drop. A PARTIAL overlap usually carries
    # unique tail bars → re-anchor it at the chain end (empirically lands
    # drifted duplicates back onto their true positions).
    _chain = {}
    cur_end = 1
    dropped_rows = reanchored = 0
    for orig in sorted(placed):
        members = placed[orig]
        spans = collections.Counter(r["span"] for _, r in members)
        span = spans.most_common(1)[0][0]
        if span <= 0:
            continue
        start = orig
        if orig < cur_end:
            if orig + span <= cur_end:
                dropped_rows += 1
                continue
            start = cur_end
            reanchored += 1
        _chain[start] = members
        cur_end = start + span
    if dropped_rows or reanchored:
        print(f"  [continuity] dropped {dropped_rows} redundant, re-anchored "
              f"{reanchored} drifted rows; chain covers 1..{cur_end - 1}")
    placed = _chain

    # --- close multi-rest gaps against the printed row numbers on the FINAL chain
    # Even loop-checked digits can misread by a bar or two (DL row 79 read 8+7
    # where the printed numbers prove 8+5). Consecutive kept rows must tile the
    # bar line exactly: when a row's cells fall short or overshoot the next
    # row's number, park the residual on its LAST multi-rest cell so no bar
    # numbers are skipped or double-covered. Rest cells are empty either way —
    # only their count label moves.
    if ocr_reliable and not paged:
        starts = sorted(placed)
        anchored = 0
        for j, s in enumerate(starts[:-1]):
            nxt = starts[j + 1]
            for _, r in placed[s]:
                if not any(c[2] > 1 for c in r["cells"]):
                    continue
                residual = (nxt - s) - sum(c[2] for c in r["cells"])
                if residual == 0 or abs(residual) > 8:
                    continue
                k = max(k for k, c in enumerate(r["cells"]) if c[2] > 1)
                xa, xb, m = r["cells"][k]
                if m + residual >= 1:
                    r["cells"][k] = (xa, xb, m + residual)
                    r["span"] = sum(c[2] for c in r["cells"])
                    anchored += 1
        if anchored:
            print(f"  [multirest] anchored {anchored} rest counts to printed row numbers")

    def row_cursor(fr_idx, r):
        img = imread_unicode(frames[fr_idx]["path"])
        if img is None:
            return False
        return has_blue_cursor(img[r["ytop"]:r["ybot"], r["x0"]:r["x1"]])

    def row_bar_numbers(start, r):
        nums = []
        bar_no = start
        for _, _, mult in r["cells"]:
            nums.extend(range(bar_no, bar_no + mult))
            bar_no += mult
        return nums

    def row_quality(fr_idx, r, cur):
        H = frames[fr_idx]["H"]
        sp = max(float(r["sp"]), 1.0)
        edge_margin = min(max(0, r["ytop"]), max(0, H - r["ybot"])) / sp
        interior = -abs(r["si"] - (r["nsys"] - 1) / 2.0)
        return (not cur, not r["in_wm"], edge_margin, interior)

    # --- per physical row (unique start bar) pick cleanest source, crop ----------
    index = {}
    manifest = []   # per row: source frame + band + cells, for downstream per-row OMR
    saved = 0
    cursor_left = wm_left = 0
    covered_bars = set()
    for start in sorted(placed):
        cl = placed[start]
        counts = collections.Counter(len(r["cells"]) for _, r in cl)
        corrob = [n for n, c in counts.items() if c >= 2 and n > 0]
        mode_n = max(corrob) if corrob else counts.most_common(1)[0][0]
        if mode_n == 0:
            continue
        members = [(i, r) for i, r in cl if len(r["cells"]) == mode_n]
        scored = []
        for i, r in members:
            cur = row_cursor(i, r)
            scored.append((row_quality(i, r, cur), i, r, cur))
        scored.sort(key=lambda t: t[0], reverse=True)
        _, i, r, cur = scored[0]
        bars_in_row = row_bar_numbers(start, r)
        if bars_in_row and all(b in covered_bars for b in bars_in_row):
            continue
        if cur:
            cursor_left += 1
        if r["in_wm"]:
            wm_left += 1
        img = imread_unicode(frames[i]["path"])
        if img is None:
            continue
        ytop, ybot = r["ytop"], r["ybot"]; sp = r["sp"]; W = frames[i]["W"]
        manifest.append({"start": start, "path": frames[i]["path"],
                         "ytop": ytop, "ybot": ybot, "x0": r["x0"], "x1": r["x1"],
                         **({"staff": r["staff"]} if not paged else {}),
                         "sp": sp, "cells": [[xa, xb, m] for (xa, xb, m) in r["cells"]]})
        bar_no = start
        for (xa, xb, mult) in r["cells"]:
            pad = int(sp * 0.6)
            cxa, cxb = max(0, xa - pad), min(W, xb + pad)
            crop = img[ytop:ybot, cxa:cxb]
            if crop.size == 0:
                bar_no += mult; continue
            imwrite_unicode(out / "bars" / f"bar{bar_no:03d}.png", crop)
            index[bar_no] = (f"frame f{frames[i]['fn']} sys {r['si']+1}/{r['nsys']}"
                             f"{f' [x{mult} bars]' if mult > 1 else ''}"
                             f"{' [cursor]' if cur else ''}{' [wm-zone]' if r['in_wm'] else ''}")
            covered_bars.update(range(bar_no, bar_no + mult))
            bar_no += mult
            saved += 1

    # annotated frames (systems green, barlines red, row cut yellow)
    for fr in frames:
        if not fr["rows"]:
            continue
        img = imread_unicode(fr["path"])
        if img is None:
            continue
        x0 = fr["rows"][0]["x0"]; x1 = fr["rows"][0]["x1"]
        for r in fr["rows"]:
            cv2.line(img, (x0, r["ytop"]), (x1, r["ytop"]), (0, 200, 200), 2)
            cv2.line(img, (x0, r["ybot"]), (x1, r["ybot"]), (0, 200, 200), 2)
            for (xa, xb) in r["bars"]:
                cv2.line(img, (xa, r["ytop"]), (xa, r["ybot"]), (0, 0, 220), 2)
                cv2.line(img, (xb, r["ytop"]), (xb, r["ybot"]), (0, 0, 220), 2)
        imwrite_unicode(out / "_frames" / f"f{fr['fn']:04d}_annot.png", img)

    lines = [f"{song}: {saved} cells, last bar {max(index) if index else 0} "
             f"(numbering anchored to printed bar numbers)"]
    for b in sorted(index):
        lines.append(f"  bar{b:03d}: {index[b]}")
    (out / "index.txt").write_text("\n".join(lines), encoding="utf-8")
    import json as _json
    (out / "rows.json").write_text(_json.dumps(manifest), encoding="utf-8")
    header_meta = {}
    if manifest:
        row1 = min(manifest, key=lambda r: r["start"])
        row1_top = int(row1["ytop"] + 3.0 * float(row1["sp"]))
        for fr in frames:
            if fr["path"] == row1["path"]:
                for fr_r in fr["rows"]:
                    if fr_r["ytop"] == row1["ytop"]:
                        row1_top = fr_r["top"]
                        break
                break
        header_img = imread_unicode(row1["path"])
        if header_img is not None:
            header_meta = detect_score_header_meta(header_img, row1_top, float(row1["sp"]))
    if header_meta:
        (out / "omr_header.json").write_text(_json.dumps(header_meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{song}: {len(frames)} frames, {len(placed)} rows, {saved} cells, "
          f"last bar {max(index) if index else 0}")
    print(f"  {saved - cursor_left} cursor-free, {cursor_left} cursor, {wm_left} in watermark zone")


if __name__ == "__main__":
    main()
