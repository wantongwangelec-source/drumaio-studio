import type { DrumKitId } from "../../drummer-shared/types/pattern";

export interface PerformanceMix {
  rate: number;
  drumVolume: number;
  backingVolume: number;
  kit: DrumKitId;
  variants: Record<string, string>;
}

export const DEFAULT_PERFORMANCE_MIX: PerformanceMix = {
  rate: 1, drumVolume: 0.85, backingVolume: 0.7, kit: "rock", variants: {},
};
