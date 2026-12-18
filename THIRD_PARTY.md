# Provenance and third-party software

Workbench HTML/JS, Python helpers and `sidecar/src/drummer_adt` were extracted from the Drumaio / Drummer project with the owner's authorization. `legacy_gtp.py` originates from the internal drum-score transcriber helper. Extraction date: 2026-11-07. No songs, uploaded media, local credentials, Python environments or model weights are included.

Runtime dependencies retain their own licenses, including:

- Electron: MIT; Chromium and Node notices are included in Electron distributions.
- alphaTab: MPL-2.0. Distributed parser bundles contain alphaTab. Corresponding source: https://github.com/CoderLine/alphaTab/tree/v1.8.4 . No alphaTab source files are modified; serialization corrections are application code.
- VexFlow: MIT, including bundled Bravura font resources and its upstream notices.
- JSZip: MIT/GPL-3.0 dual license (used under MIT).
- @tonejs/midi: MIT.
- PyGuitarPro: LGPL-3.0; provided as an independently installed Python package.
- pypdfium2: Apache-2.0/BSD-3-Clause, with bundled PDFium third-party notices.
- uv: MIT/Apache-2.0. Official release binaries and SHA-256 manifests: https://github.com/astral-sh/uv . Managed Python uses python-build-standalone distributions and their bundled notices.
- FFmpeg/FFprobe static binaries: licenses depend on the binary build and enabled codecs. Sources and license information are linked by ffmpeg-static and @ffprobe-installer/ffprobe; bundled license texts are copied by runtime preparation.
- ADT (Audio Drum Transcription) Python runtime dependencies: PyTorch / torchaudio (BSD-3-Clause), Demucs (MIT), audio-separator / MDX23C (MIT), beat-this (MIT), ADTOF-pytorch (MIT), PrettyMIDI (MIT), and SciPy (BSD-3-Clause); see `backend/uv.lock` and installed package metadata. Downloaded model weights live in user data cache and are never bundled into source control or `.dmo` files.
- Other Python dependencies and optional audio models: see `backend/uv.lock` and installed package license metadata; model weights are never embedded in a DMO file.
- Curated drum kit audio samples under `assets/drum-kits/` (8 kits × 41 mono MP3 samples): SM Drums (`rock`, Public Domain), DrumGizmo DRSKit (`rock-studio`, `jazz-club`, CC-BY-4.0), DrumGizmo MuldjordKit (`rock-metal`, CC-BY-4.0), Virtuosity Drums (`jazz`, CC0-1.0), Karoryfer Swirly Drums (`jazz-brush`, CC0-1.0), Karoryfer Big Rusty Drums (`vintage`, CC0-1.0), and Karoryfer Gogodze Phu Vol. II (`funk`, CC0-1.0); see `assets/drum-kits/README.md` and `assets/drum-kits/sources.json`.

This file records actual dependencies; it is not a replacement for upstream license texts. Release preparation copies Node dependency licenses and tool notices into the packaged resources.
