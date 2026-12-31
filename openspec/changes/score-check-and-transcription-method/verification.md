# Verification

- Playing rules ran on all 471 bundled rhythm patterns. They reported the closed hat under ride and another stroke (jazz pedal hat) and one pattern that is written for three hands. No other warning or error appeared. Every other pattern has a playable suggested sticking.
- The audio check ran on 6-loop renders of 40+ bundled patterns made with the real kit samples, 6 ms timing jitter and 0, 8 and 20% bleed between stems. No unchanged drum stroke was reported as missing. With 10% bleed and three strokes removed per song, it located 20/20 kicks and 28/29 snares, but only about a third of removed hats, because most fall under a louder drum and are counted as masked. With three strokes added per song, it flagged 26/26 kicks, 20/20 snares and 39/41 toms. These are synthetic mixes. Accuracy on Demucs and DrumSep output from commercial recordings was not measured.
- Without kit stems, the whole drum stem is compared as one voice and cannot tell which drum is wrong.
- Running UI checked in Chrome at 1440 × 900 (Chinese) and 1100 × 760 (English): findings, jump, fix, undo, sections, engraved marks, focused loop, comparison, sticking, save and reload.
- An ad hoc macOS arm64 package initialized a clean temporary profile. The live MCP server then opened a song, rejected a missing song, checked and fixed an unsaved edit, refused the stale fix ID, compared stems, selected a kit stem and extracted a stem excerpt.
- Not exercised: Windows and Linux builds, a paid language model following the new skill, and a full `run-adt` with model weights (the call contract is covered with a stub).

## Second pass
- Agent loop checked against a local mock endpoint: 60 tool rounds, repeated-call summary, job polling, audio delivery, one-time fallback when audio is refused, retry, no retry on 401, context compaction, and stop during a retry wait. No paid model was run.
- Tone comparison on real kit samples with 0 and 10% bleed, five kits: it listed 20/20 choked crashes and 20/20 chinas written as crash, 57/60 cross-sticks, 34/60 ride bells and 16/60 half-open hats. On unchanged grooves with 10% bleed it listed 1.8% of kicks, 0.6% of snares, 4% of closed hats and 7% of ride strokes, so its list needs listening.
- Running UI checked in Chrome: layer dimming, one-beat loop, spectrogram, tone list, groove matches and drummer settings.
- A freshly built macOS arm64 package initialized a clean profile. Paging, drummer override, layer progress and staleness, beat audition, spectrogram images, tone, groove matching, bar-range comparison and an audio excerpt worked through its MCP server.

## Third pass: five human-corrected songs (565 bars)
The songs, stems and results stay outside the repository. Audio came from the documents and was separated with Demucs and DrumSep. The charts are good but not perfect, so a disagreement can be an error in either.

- Playing rules: no error or warning on the corrected charts. The unedited ADT output for the same songs produced 10 errors and 7 warnings.
- The first audio comparison was wrong on real stems. It called every crash in four songs unheard because separated crashes are far quieter than drums. The rewrite calibrates each stem on the chart, tests whether the stem follows it, and otherwise claims nothing. The earlier synthetic figures above describe the replaced version.
- With 5% of strokes removed and up to 5% added, three seeds per song: kick found 222/286 removed and 57/71 added, snare 122/144 and 58/62, hats 189/327 and 37/93. Crash was unreliable in 3 of 5 songs, toms in 2, ride in the one song that uses it. No result is claimed there.
- On the unmodified charts it reported 48 possible missing and 65 unheard kicks out of 1772, and 44 and 62 snares. ADTOF agreed with 101 of 113 kick and 85 of 106 snare reports. ADTOF hears the same Demucs stem, so this is support, not proof. An earlier version also reported floor toms separated into the kick stem as missing kicks, and ADTOF made the same mistake. Positions with a written tom are now left unjudged.
- Tone comparison lists up to 12% of strokes on real stems, and otherwise only reports that a voice varies.
- Sections: long songs with one groove are now split at fills into crashes. Open hat traded with crash no longer splits. There is no annotated ground truth for sections.
- ADT baseline within 50 ms: kick F1 0.95, snare 0.90, all hats 0.84, open hat 0.68, crash 0.68, toms 0.69, ride 0. BPM was right in all five songs. ADT was not changed.

## Fourth pass: judging disputed strokes
- The user listened to Faint and confirmed the soft snare strokes the check had reported. The review queue now puts exactly those two groups first (9 and 7 bars), suggests ghosts, and adds a group in one undoable edit.
- Writing the stem evidence back into ADT output changed kick and snare F1 by less than 0.01 against the five charts. The charts themselves contain errors, so they cannot measure an improvement of this size. ADT's default output is unchanged on all five songs.
- Removing the crash sustain cleanup raised crash F1 from 0.68 to 0.74, but about half of the restored crashes were wrong. Only downbeats with a kick and no timeline are offered, as an ordinary optional suggestion: 8 on the five songs, 6 of them in the charts.
- The second listener agrees with 101 of 113 kick, 88 of 106 snare and 124 of 319 hat reports. Hat reports therefore rank low unless both agree.
- The packaged app repeated this on Faint from a clean profile, including the second listener.
- No claim is made that the result is more accurate than a careful human. That needs strokes judged by ear on both sides.
- In a new environment the detector took about 30 seconds or more to load and first timed out the whole comparison. The comparison now returns at once and adds the second opinion when ready.

## Fifth pass: three levels
- Machine rules on ADT output of the five songs: limb conflicts 6/6 and yielding cymbals 12/12 agreed with the charts, restored snares 26/31. Rejected as automatic: removing unheard snares 27/57 and kicks 9/13, adding kicks 2/11, unifying bars 28/55, downbeat crashes 6/8.
- Result on the five songs: snare F1 0.903 to 0.907, hats 0.842 to 0.845, kick unchanged. Playing errors fell from 10 to 4 and warnings from 7 to 0. The gain in this level is mainly a playable chart.
- Both Agent levels ran end to end in the packaged app from their buttons, with a scripted stand-in for the model and real tools: skill, comparison, evidence, group correction, judgement, save, versions and both restores. Quality with a real model was not measured.

## Code review before release
The first `v0.5.13` tag was withdrawn before anything was published. Its Windows build failed, and the review found four more defects besides that one, all introduced in this change:
- `get_bar_evidence` on the open song returned a playing check. The packaged run above missed it because the scripted model ignored tool results. Every score tool is now tested through the app against its own endpoint, and an unhandled tool no longer compiles.
- CLI Agents started through a Windows batch shim failed: the longer instructions passed the `cmd.exe` limit. They now get shorter instructions when the full text does not fit. Tested by command length on all systems, not with real CLIs on Windows.
- Versions from before a replaced transcription could overwrite the new one. They are now tied to the transcription they were made from.
- Restoring a version dropped later saved edits without asking, and was possible while the other Agent level ran.
- Closing the Agent dock before it accepted a level left that level shown as running.
