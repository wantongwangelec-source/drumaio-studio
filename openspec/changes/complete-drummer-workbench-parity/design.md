## Score data

Store techniques per occupied drum and local bar column. At the DMO boundary, convert to the shared flat cell key using the score stride. Techniques are independent of dynamics and attack timing. Verify format-specific mappings before allowing third-party export.

## LAN

Carry a display name alongside the version 1 ZIP filename to retain compatibility with native receivers.

## Audio

Use Drummer's top-level DMO `sourceTempo` model, with zero-based bar overrides. Compute the source time from linear progress within the score's current bar and the same progress in the original tempo. Apply the signed offset to source time. Both playback and capture use the same scheduled drum and backing engine. Apply the selected original or separated source, volume levels and playback rate to the captured mix.
