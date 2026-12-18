# Built-in Drum Kit Samples

Drumaio bundles **8 commercially-safe open-license drum kits**, each containing **41 curated 44.1 kHz mono MP3 recordings** (11 drums × 3 velocity layers `normal`/`ghost`/`accent` + 8 playing-zone articulations: `ride-bell`, `snare-cross-stick`, `snare-rimshot`, `hihat-pedal`, `hihat-half`, `crash-choke`, `crash2-choke`, `china-choke`).

- **Classic Rock (`rock`)** — SM Drums by Scott McLean, Tod Stillwell and Suleiman Ali (**Public Domain**). [Source](https://sfzinstruments.github.io/drums/sm_drums/)
- **Studio Rock (`rock-studio`)** — DrumGizmo DRSKit by Lars Muldjord, Bent Bisballe Nyeng & Jes Eiler / DRSDrums (**CC-BY-4.0**, notice in `licenses/DrumGizmo-CC-BY-4.0.txt`). [Source](https://github.com/sfzinstruments/DrumGizmo.DRSKit)
- **Heavy Rock (`rock-metal`)** — DrumGizmo MuldjordKit by Lars Muldjord (**CC-BY-4.0**, notice in `licenses/DrumGizmo-CC-BY-4.0.txt`). [Source](https://github.com/sfzinstruments/DrumGizmo.MuldjordKit)
- **Classic Jazz (`jazz`)** — Virtuosity Drums by Versilian Studios and Karoryfer Samples, performed by Austin McMahon (**CC0-1.0**). [Source](https://versilian-studios.com/virtuosity-drums/)
- **Brush Jazz (`jazz-brush`)** — Swirly Drums by Karoryfer Samples (**CC0-1.0**). [Source](https://github.com/sfzinstruments/karoryfer.swirly-drums)
- **Club Jazz (`jazz-club`)** — DrumGizmo DRSKit Whisker & Sizzle Chain set (**CC-BY-4.0**, notice in `licenses/DrumGizmo-CC-BY-4.0.txt`). [Source](https://github.com/sfzinstruments/DrumGizmo.DRSKit)
- **Vintage (`vintage`)** — Big Rusty Drums by Karoryfer Samples (**CC0-1.0**). [Source](https://shop.karoryfer.com/pages/free-big-rusty-drums)
- **Funk (`funk`)** — Gogodze Phu Vol. II by Karoryfer Samples (**CC0-1.0**), paired with matching PD/CC0 cymbals. [Source](https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii)

`sources.json` pins every upstream Git revision and recording path. `assets.json` records SHA-256 hashes, lengths, and onset offsets. Regenerate with `python3 native-mobile/scripts/prepare-drum-kits.py` and FFmpeg.
