import { describe, expect, it } from "vitest";
import { computeStageSmoothPct, getStageProgressTarget } from "./stageProgress";

describe("stageProgress", () => {
  it("gives each stem separation and ADT stage a ceiling before the next milestone", () => {
    expect(getStageProgressTarget("分离鼓件：提取鼓轨（Demucs）", 5).ceiling).toBe(48);
    expect(getStageProgressTarget("分离鼓件：拆分各部件（Jarredou）", 50).ceiling).toBe(97);
    expect(getStageProgressTarget("分离鼓轨（Demucs）", 25).ceiling).toBe(43);
    expect(getStageProgressTarget("检测节拍/小节线", 45).ceiling).toBe(63);
    expect(getStageProgressTarget("识别鼓件（ADT hybrid）", 65).ceiling).toBe(83);
    expect(getStageProgressTarget("量化到 16 分网格", 85).ceiling).toBe(97);
  });

  it("returns realPct immediately at elapsedMs=0 and advances monotonically inside a stage", () => {
    const start = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 0);
    const t5 = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 5_000);
    const t15 = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 15_000);
    const t60 = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 60_000);
    const t600 = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 600_000);

    expect(start).toBe(5);
    expect(t5).toBeGreaterThan(start);
    expect(t5 - start).toBeLessThan(5); // calm pacing: doesn't race ahead in 5s
    expect(t15).toBeGreaterThan(t5);
    expect(t60).toBeGreaterThan(t15);
    expect(t600).toBeLessThanOrEqual(48);
  });

  it("never drops below realPct and caps running progress at 97%", () => {
    expect(computeStageSmoothPct(10, 42, "下载中", 0)).toBe(42);
    expect(computeStageSmoothPct(95, 95, "量化到 16 分网格", 300_000)).toBeLessThanOrEqual(97);
  });
});
