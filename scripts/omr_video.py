"""Generalized video->OMR frontend: sample natural frames from a scrolling drum
chart video and optionally run Audiveris (drum mode) on each frame, leaving
*.mxl in .cache/omr/<name>/ for omr_assemble.py to stitch (reference-free).

Usage: python scripts/omr_video.py music/Jump.mp4 [--step 8] [--scale 2] [--frames-only]
Produces .cache/omr/<name>/frames/f<sec>.png and, unless --frames-only is set,
.cache/omr/<name>/f<sec>.mxl (+ .omr/.log).
"""
import sys, subprocess
from pathlib import Path

AUD = r"C:\Program Files\Audiveris\Audiveris.exe"
DRUM_SW = "org.audiveris.omr.sheet.ProcessingSwitches.drumNotation=true"


def main():
    args = sys.argv[1:]
    video = Path([a for a in args if not a.startswith("--")][0])
    name = video.stem
    step = float(args[args.index("--step") + 1]) if "--step" in args else 8.0
    scale = float(args[args.index("--scale") + 1]) if "--scale" in args else 2.0
    frames_only = "--frames-only" in args
    out = Path(".cache/omr") / name
    fr = out / "frames"
    fr.mkdir(parents=True, exist_ok=True)

    dur = float(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "csv=p=0", str(video)]).strip())
    times = [round(t, 1) for t in _frange(step, dur - 1.0, step)]
    print(f"{name}: dur={dur:.0f}s step={step}s -> {len(times)} frames, scale={scale}x")

    from PIL import Image
    for t in times:
        png = fr / f"f{int(t):04d}.png"
        if png.exists():
            continue
        raw = fr / f"_raw_{int(t):04d}.png"
        subprocess.run(["ffmpeg", "-v", "error", "-ss", str(t), "-i", str(video),
                        "-frames:v", "1", str(raw), "-y"], check=True)
        im = Image.open(raw).convert("RGB")
        if scale != 1.0:
            im = im.resize((int(im.width * scale), int(im.height * scale)), Image.LANCZOS)
        im.save(png)
        raw.unlink()
    print(f"extracted {len(list(fr.glob('f*.png')))} frames")
    if frames_only:
        print("frames-only: skipped full-frame Audiveris OMR")
        return

    # Audiveris batch — one invocation per frame (robust; book reused if exists)
    pngs = sorted(fr.glob("f[0-9]*.png"))
    todo = [p for p in pngs if not (out / f"{p.stem}.mxl").exists()]
    print(f"OMR: {len(todo)} frames to process ({len(pngs)-len(todo)} cached)")
    for i, p in enumerate(todo):
        subprocess.run([AUD, "-batch", "-export", "-force", "-output", str(out),
                        "-constant", DRUM_SW, "--", str(p)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if (i + 1) % 5 == 0 or i + 1 == len(todo):
            print(f"  {i+1}/{len(todo)}")
    nmxl = len(list(out.glob("f[0-9]*.mxl")))
    print(f"done: {nmxl} mxl in {out}")


def _frange(a, b, s):
    x = a
    while x <= b:
        yield x
        x += s


if __name__ == "__main__":
    main()
