# Proposal: recognition results that show, and one place to check a score

## Problem
- Running OMR/ADT again on a song with a saved score finished without any visible change, because the saved score always won. Saving afterwards hid the new result for good.
- Transcription notices and the score check had separate buttons and separate panels.
- Transcribing again with AI opened a dialog whose choices are easier to settle in a conversation.

## Change
- A finished recognition replaces the shown score. A saved or imported score is kept whole (notes, tempo, source document) and can be swapped with the current one from Check. An unedited machine result never overwrites that kept score.
- The saved tempo no longer steers a new recognition.
- The open song reloads when its recognition finishes. With unsaved edits the user is asked first.
- Check is one status bar button and one popover, with notices and suggested edits on top. The button is amber while something waits.
- "Re-run Recognition (AI)" puts a prompt with the song's sources and options in the Agent composer. Nothing is sent until the user sends it. The dialog remains for new files.

## Limits
- One previous score is kept.
- The Agent cannot view PDF pages directly, only the bar images cut out by OMR.
