export const TECHNIQUE_MARKS = {
  "snare-cross-stick": ["压鼓框", "Cross-stick", "×"],
  "snare-rimshot": ["强边击", "Rimshot", "╱"],
  "ride-bell": ["镲帽", "Ride bell", "◇"],
  "hihat-pedal": ["脚踩闭镲", "Pedal hi-hat", "×"],
  "hihat-half": ["半开镲", "Half-open hi-hat", "ø"],
  "cymbal-choke": ["抓镲", "Cymbal choke", "+"],
} as const;

export type DrumTechnique = keyof typeof TECHNIQUE_MARKS;
export type CellTechniques = Record<string, DrumTechnique>;

const byDrum: Record<string, readonly DrumTechnique[]> = {
  Snare: ["snare-cross-stick", "snare-rimshot"],
  Ride: ["ride-bell"],
  "Hi-Hat Closed": ["hihat-pedal"],
  "Hi-Hat Open": ["hihat-half"],
  "Crash 1": ["cymbal-choke"],
  "Crash 2": ["cymbal-choke"],
  China: ["cymbal-choke"],
};

export function drumTechniques(drum: string): readonly DrumTechnique[] {
  return byDrum[drum] ?? [];
}

export function techniqueKey(drum: string, cell: number): string {
  return `${drum}:${cell}`;
}

export function parseTechniqueKey(key: string): [drum: string, cell: number] {
  const separator = key.lastIndexOf(":");
  return [key.slice(0, separator), Number(key.slice(separator + 1))];
}
