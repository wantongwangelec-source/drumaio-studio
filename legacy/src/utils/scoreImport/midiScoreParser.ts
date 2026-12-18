import { Midi } from "@tonejs/midi";
import type { ScoreDraft } from "./patternBuilder";
import { normalizeTimeSignature } from "./patternBuilder";
import { gmNoteToDrum } from "./gmDrumMap";

/**
 * 解析标准 MIDI 文件（.mid/.midi）：
 * - 仅取打击乐轨（channel 9 / instrument.percussion），其余轨忽略
 * - GM 鼓音符映射到应用鼓件，未识别的音符忽略
 * - BPM / 拍号取自 tempo 与 time-signature 元数据
 */
export function parseMidiScore(data: ArrayBuffer): ScoreDraft {
  const midi = new Midi(new Uint8Array(data.slice(0)));

  const events = [];
  for (const track of midi.tracks) {
    const isPercussion = track.instrument.percussion || track.channel === 9;
    if (!isPercussion) continue;

    for (const note of track.notes) {
      const drum = gmNoteToDrum(note.midi);
      if (!drum) continue;
      events.push({
        timeSec: note.time,
        drum,
        velocity: Math.max(0, Math.min(1, note.velocity)),
      });
    }
  }

  const bpm = midi.header.tempos[0]?.bpm ?? 120;
  const rawTimeSignature = midi.header.timeSignatures[0]?.timeSignature ?? [
    4, 4,
  ];

  return {
    name: midi.header.name || "MIDI",
    bpm: Number.isFinite(bpm) && bpm > 0 ? bpm : 120,
    timeSignature: normalizeTimeSignature(
      rawTimeSignature[0],
      rawTimeSignature[1],
    ),
    events,
  };
}
