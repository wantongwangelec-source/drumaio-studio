# Defects found during this change

| # | Defect | Effect |
|---|---|---|
| 1 | AI helper `run-adt` imported a function that does not exist | Local ADT was always "unavailable" to CLI transcription |
| 2 | Bar time windows ignored `timeSignature`, tracked tempo, positive offsets and `sourceTempo` | Bar images and audio/video excerpts showed the wrong time |
| 3 | Song media listed stems from a directory nothing writes | Stem list was empty and a requested stem silently returned the full mix |
| 4 | Audio excerpts required a system ffmpeg, and their cache ignored source changes | No excerpts in the packaged app; stale clips after re-separation |
| 5 | Agent stem selection was overridden by toolbar state; agent audition ignored it; three offered stems do not exist | Selecting a stem did nothing |
| 6 | `edit_tuplet` accepted invalid hits, dropped tuplets on other rows and lost notes when replacing | Data loss or an unsavable score |
| 7 | Techniques and sticking on empty cells were pruned but reported as applied | False success |
| 8 | `open_song` reported success after cancel or load failure | Later edits went to the wrong song |
| 9 | `edit_bar_meter.reflow` was ignored and documented backwards | Misleading contract |
| 10 | `set_playback({auditionBar: null})` was documented but failed | Audition could not be ended |
| 11 | Tempo alignment treated x/8 as x/4, ignored mixed meters, and cleared manual tempo when it had no evidence | Wrong or lost bar tempo |
| 12 | Meter reflow moved system breaks to the end of their bar | Breaks landed one bar late |
| 13 | The editor could create time-overlapping tuplets on different rows, which the document format refuses | Score could not be saved |
| 14 | Editing tempo or meter during playback left the playhead and loop on the old clock | Cursor and loop drift |
| 15 | AI evidence with an out-of-range bar raised an unhandled error | HTTP 500 instead of a clear rejection |
| 16 | Agents could only read the saved score while editing the live one | Reviews and edits on stale notes |
| 17 | Cleared sticking came back from the original document on reload and re-export | Removed marks returned |
| 18 | The editor saves up to 360 BPM but import refused documents above 300 | The app could not reopen its own export |
| 19 | DMO download of an edited OMR score dropped manual bar tempo and added hidden tracker tempo | Exported playback differed from the editor |
| 20 | The built-in API Agent failed after eight tool rounds | A full transcription could not finish |
| 21 | Audio clips were dropped before reaching the model | The Agent was told to listen but never heard anything |
| 22 | One rate limit or full context ended a run | Long work was lost midway |
