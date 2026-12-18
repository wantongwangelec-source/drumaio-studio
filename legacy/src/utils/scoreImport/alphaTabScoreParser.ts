import type { model } from "@coderline/alphatab";
import { isAndroidTV } from "../tvEnvironment";
import type { ScoreDraft } from "./patternBuilder";
import { normalizeTimeSignature } from "./patternBuilder";

/** Some GP5 files mark percussion beats empty despite containing notes. */
export function normalizeTVPercussionBeats(
  score: Pick<model.Score, "tracks">,
): void {
  if (!isAndroidTV()) return;
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      if (!staff.isPercussion) continue;
      for (const bar of staff.bars) {
        for (const voice of bar.voices) {
          for (const beat of voice.beats) {
            if (beat.isEmpty && beat.notes.length > 0) beat.isEmpty = false;
          }
        }
      }
    }
  }
}

/**
 * Guitar Pro / MusicXML 解析（alphatab 按需动态加载，不进首屏 chunk）：
 * 1. alphatab 内置导入器自动识别 .gp3/.gp4/.gp5/.gpx/.gp 与 MusicXML
 * 2. 用 MidiFileGenerator 把乐谱转成 MidiFile 事件流
 * 3. 直接从事件流提取打击乐 note-on 与 tempo（不能走 MidiFile.toBinary()：
 *    打击乐 note 自带的 Midi2.0 note-bend 事件无法写入 SMF，toBinary 必抛错）
 * 4. 复用 GM 鼓映射与量化
 */
export async function parseScoreWithAlphaTab(
  data: ArrayBuffer,
): Promise<ScoreDraft> {
  // 运行时动态 import：打包为独立 chunk
  const alphaTab = await import("@coderline/alphatab");

  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
    new Uint8Array(data.slice(0)),
  );
  normalizeTVPercussionBeats(score);

  const midiFile = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midiFile, false);
  const generator = new alphaTab.midi.MidiFileGenerator(score, null, handler);
  generator.generate();

  const tempoChanges: Array<{ tick: number; bpm: number }> = [];
  const noteOns: Array<{ tick: number; key: number; velocity: number }> = [];
  for (const event of midiFile.events) {
    if (event instanceof alphaTab.midi.TempoChangeEvent) {
      tempoChanges.push({ tick: event.tick, bpm: event.beatsPerMinute });
    } else if (event instanceof alphaTab.midi.NoteOnEvent) {
      // 打击乐轨在 channel 9（index 从 0 计）
      if (event.channel === 9 && event.noteVelocity > 0) {
        noteOns.push({
          tick: event.tick,
          key: event.noteKey,
          velocity: event.noteVelocity,
        });
      }
    }
  }
  tempoChanges.sort((a, b) => a.tick - b.tick);

  const division = midiFile.division || 960;
  let bpm = tempoChanges[0]?.bpm ?? 120;
  if (!(bpm > 0)) bpm = 120;
  const tickToSec = (tick: number): number => {
    let sec = 0;
    let prevTick = 0;
    let currentBpm = bpm;
    for (const change of tempoChanges) {
      if (change.tick >= tick) break;
      sec += ((change.tick - prevTick) / division) * (60 / currentBpm);
      currentBpm = change.bpm > 0 ? change.bpm : currentBpm;
      prevTick = change.tick;
    }
    sec += ((tick - prevTick) / division) * (60 / currentBpm);
    return sec;
  };

  const { gmNoteToDrum } = await import("./gmDrumMap");
  const events = [];
  for (const noteOn of noteOns) {
    const drum = gmNoteToDrum(noteOn.key);
    if (!drum) continue;
    events.push({
      timeSec: tickToSec(noteOn.tick),
      drum,
      velocity: Math.max(0, Math.min(1, noteOn.velocity / 127)),
    });
  }

  return {
    name: score.title || "Score",
    bpm,
    timeSignature: normalizeTimeSignature(
      score.masterBars[0]?.timeSignatureNumerator ?? 4,
      score.masterBars[0]?.timeSignatureDenominator ?? 4,
    ),
    events,
  };
}
