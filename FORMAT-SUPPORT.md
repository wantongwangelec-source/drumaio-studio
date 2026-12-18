# Score format support

| Format | Read | Write | Important limits |
|---|---|---|---|
| DMO v1 | Yes | Default | Full workbench metadata; ten common drums interoperate with mobile. China requires a capable reader. |
| Legacy Drumaio ZIP | Yes | Yes | Existing pattern.json and embedded backing audio. |
| Drumaio JSON | Yes | Yes | Pattern or single-score backup JSON. |
| MIDI | Yes | Yes | Exact rational ticks and tempo; MIDI does not retain written voices, grace notation or source layout. Grace export is rejected. |
| MusicXML / MXL | Yes | Yes | Drum notes, rational subdivisions, accents, grace and supported per-bar meters. |
| Guitar Pro 2.21 `.gtp` | Bounded subset | Bounded subset | Genuine GP2; no tuplets, six simultaneous notes, legacy text encoding and explicit flam approximation. GP1 is not supported. |
| GP3 | Yes | Yes | Real GP3; rejects grace notes and more than seven simultaneous drums. |
| GP4 / GP5 | Yes | Yes | Real binary versions and legacy text encoding. GP4 rejects more than seven simultaneous drums. Use modern GP for Unicode metadata. |
| GP6 / GPX | Yes | Yes | Real BCFS container with GPIF; validated with alphaTab, not yet manually opened in Guitar Pro 6. |
| GP7 / GP8 `.gp` | Yes | Yes | GPIF ZIP; corrected custom drum articulation indices; semantic readback. |
| JPG / PNG / PDF / video | AI candidate | PDF print / MP4 recording | Model endpoint required for image analysis; candidates need manual review. |
| MuseScore/Sibelius proprietary files | No | No | Export MusicXML in the originating application first. |

Conversion is through attack events and exact rational time. The grid editor supports up to 256 imported bars, per-bar meters with 1–16 beats and denominators 2, 4, 8 or 16, 32nd states and tuplet counts 2–12. Pickups, mid-bar tempo changes, unmapped percussion, mixed dynamics within one 32nd cell and unsupported subdivisions are rejected. The original uploaded file is kept locally. Repeats show written order and report a warning.

MIDI, MusicXML/MXL and GP3–8 preserve verified pitches for cross-stick (GM 37), pedal hi-hat (GM 44) and ride bell (GM 53). These mappings were checked by reading exported files. The other techniques and GP2 technique exports require a verified mapping before conversion is enabled.

DMO preserves dynamics envelopes; current third-party-format exports reject envelopes to prevent silently discarding them. Guitar Pro exports reconstruct readable durations between attacks; authored voice assignment, rests, sticking and exact engraving remain in the original source. Retain the source and DMO as archival versions.

Successful library parsing/readback is not proof of compatibility with every Guitar Pro release. The regression fixtures validate common drum attacks, 32nds and tuplets. Actual Guitar Pro UI verification and GP1 support remain outstanding.

Advanced performance overlays are retained in DMO/ZIP/JSON. GP/MIDI/MusicXML conversion refuses nonempty or unknown-version overlays. See DMO-FORMAT.md.
