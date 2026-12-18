import type { DrumType } from "../../types";

/**
 * GM（General MIDI）打击乐音符编号 → 应用鼓件。
 * 未列出的编号（康加鼓、牛铃等）返回 null，导入时忽略。
 */
export function gmNoteToDrum(note: number): DrumType | null {
  switch (note) {
    // 底鼓
    case 35: // Acoustic Bass Drum
    case 36: // Bass Drum 1
      return "Kick";
    // 军鼓（37 Side Stick 归入军鼓）
    case 37:
    case 38:
    case 40:
      return "Snare";
    // 踩镲
    case 42: // Closed Hi-Hat
    case 44: // Pedal Hi-Hat
      return "Hi-Hat Closed";
    case 46: // Open Hi-Hat
      return "Hi-Hat Open";
    // 叮叮镲
    case 51: // Ride Cymbal 1
    case 53: // Ride Bell
      return "Ride";
    // 镲片
    case 49: // Crash Cymbal 1
    case 55: // Splash Cymbal
      return "Crash 1";
    case 52: // Chinese Cymbal
    case 57: // Crash Cymbal 2
      return "Crash 2";
    // 嗵鼓（高 → 低）
    case 48: // Hi-Mid Tom
    case 50: // High Tom
      return "Tom 1";
    case 47: // Low-Mid Tom
      return "Tom 2";
    case 41: // Low Floor Tom
    case 43: // High Floor Tom
    case 45: // Low Tom
      return "Tom 3";
    // 手拍归入军鼓
    case 39: // Hand Clap
      return "Snare";
    default:
      return null;
  }
}
