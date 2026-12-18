"""Check the bar SEGMENTATION (omr_crops output) against the reference pattern in
music/<song>.zip. The reference omits the leading blank/multi-rest bars the video
shows, so we pad it by the leading multi-rest count read from the crops. Reports
whether every bar 1..total is covered (a file, or inside a multi-rest span).

Usage: python scripts/omr_crops_check.py <song> [song2 ...]
"""
import sys, json, zipfile, re, glob
from pathlib import Path


def ref_bars(song):
    z = zipfile.ZipFile(f"music/{song}.zip")
    d = json.loads(z.read("pattern.json")); p = d.get("pattern", d)
    return p["bars"]


def parse_index(song):
    """-> (covered set of bar numbers, list of (bar,mult) multirests, leading_blanks)."""
    idx = Path(f"music/{song}/index.txt").read_text(encoding="utf-8").splitlines()
    covered = set(); mr = []
    for ln in idx:
        m = re.search(r"bar(\d+):", ln)
        if not m:
            continue
        b = int(m.group(1)); covered.add(b)
        mm = re.search(r"\[x(\d+) bars\]", ln)
        if mm:
            n = int(mm.group(1)); mr.append((b, n))
            for k in range(b, b + n):
                covered.add(k)
    # leading blanks = multirest bars before the first non-multirest content bar
    files = sorted(int(re.search(r"(\d+)", Path(p).stem).group(1))
                   for p in glob.glob(f"music/{song}/bars/bar*.png"))
    first_content = next((b for b in files if not any(b == mb for mb, _ in mr)), files[0] if files else 1)
    leading = sum(n for mb, n in mr if mb < first_content)
    return covered, mr, leading, (max(files) if files else 0)


def main():
    for song in sys.argv[1:]:
        rb = ref_bars(song)
        covered, mr, leading, last = parse_index(song)
        total = rb + leading           # pad the reference with leading blank bars
        missing = [b for b in range(1, total + 1) if b not in covered]
        extra = [b for b in covered if b > total]
        print(f"=== {song} ===")
        print(f"  reference bars: {rb}  + leading blanks {leading}  = expected {total}")
        print(f"  crops: last bar {last}, multi-rests {mr}")
        print(f"  coverage: {total - len(missing)}/{total} ({100*(total-len(missing))/total:.1f}%)")
        print(f"  missing: {missing if missing else 'none'}")
        if extra:
            print(f"  extra (> expected): {sorted(extra)}")


if __name__ == "__main__":
    main()
