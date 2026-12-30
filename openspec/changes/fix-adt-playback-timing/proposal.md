# Keep ADT scores on the detected pulse

## Why
A reasonable detector can sound wrong throughout a song when the transcription grid, editor and exported score follow different clocks. A single song-wide hat choice can also hide a faster part, and repetition alone can erase variations or fill intended rests.

## What changes
Resolve the playable tempo, anchor and feel before quantization. Carry these decisions and exact local subdivisions through Studio and DMO. Require local support for inferred notes, and keep the workbench independent of any reference score.
