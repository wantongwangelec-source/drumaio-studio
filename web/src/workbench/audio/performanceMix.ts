import type { DrumKitId } from "../../drummer-shared/types/pattern";
import type { DrumMixMap } from "../../drummer-shared/domain/drumMix";

export interface PerformanceMix {
  rate: number;
  drumVolume: number;
  backingVolume: number;
  kit: DrumKitId;
  variants: Record<string, string>;
  drumMix?: DrumMixMap;
}

export const DEFAULT_PERFORMANCE_MIX: PerformanceMix = {
  rate: 1, drumVolume: 0.85, backingVolume: 0.7, kit: "rock", variants: {}, drumMix: {},
};
