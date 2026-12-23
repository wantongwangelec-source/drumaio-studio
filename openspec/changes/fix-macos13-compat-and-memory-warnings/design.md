# Design Notes

## macOS Darwin Release Mapping
- Darwin `20.x` → macOS `11`
- Darwin `21.x` → macOS `12`
- Darwin `22.x` → macOS `13` (Ventura)
- Darwin `23.x` → macOS `14` (Sonoma)
- Formula for `darwinMajor >= 20`: `macOSMajor = darwinMajor - 9`.

## Dependency Floor Verification
- `torch==2.11.0`: `macosx_11_0_arm64` (+ `torch==2.11.0+cpu` for Win/Linux)
- `torchaudio==2.11.0`: `macosx_11_0_arm64` (+ `torchaudio==2.11.0+cpu` for Win/Linux)
- `torchvision==0.26.0`: `macosx_11_0_arm64`
- `onnxruntime==1.23.2`: `macosx_13_0_arm64`
- `audio-separator==0.45.0`: last release without `torch>=2.13` on `darwin arm64`; matches existing `Separator(output_dir=..., log_level=...).load_model(...).separate(...)` call site.

## Memory Measurement on macOS
`os.freemem()` on macOS excludes inactive and speculative pages that the kernel immediately reclaims under demand, so healthy 16 GiB+ Macs routinely report `< 1 GiB` free. `readSystemMemory()` therefore parses `vm_stat` (`Pages free + Pages inactive + Pages speculative`) multiplied by `sysctl -n hw.pagesize` on Darwin, reads `MemAvailable` from `/proc/meminfo` on Linux, and falls back to `os.freemem()` otherwise.

## Warning Thresholds
- `LOW_TOTAL_MEMORY_BYTES`: `8.5 * 1024 ** 3` (matches all 8 GB / 8 GiB machines, accounting for firmware/reserved memory).
- `LOW_AVAILABLE_MEMORY_BYTES`: `2.0 * 1024 ** 3`.
- Warnings are strictly informational (non-blocking, dismissible) and never prevent launching or starting an import.
- `safeModeRecovered` takes precedence over the generic low-memory banner at the top of `#bars` so the user immediately understands why the backend restarted.
