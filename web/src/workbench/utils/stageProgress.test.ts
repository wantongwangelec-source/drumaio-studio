import { describe, expect, it } from "vitest";
import {
  computeStageSmoothPct,
  createStageProgressTracker,
  getStageProgressTarget,
} from "./stageProgress";

describe("stageProgress", () => {
  it("gives each stem separation and ADT stage a ceiling before the next milestone", () => {
    expect(getStageProgressTarget("排队中（分轨分离）", 0).ceiling).toBe(4);
    expect(getStageProgressTarget("分离鼓件：提取鼓轨（Demucs）", 5).ceiling).toBe(48);
    expect(getStageProgressTarget("分离鼓件：拆分各部件（Jarredou）", 50).ceiling).toBe(97);
    expect(getStageProgressTarget("分离鼓轨（Demucs）", 25).ceiling).toBe(43);
    expect(getStageProgressTarget("检测节拍/小节线", 45).ceiling).toBe(63);
    expect(getStageProgressTarget("识别鼓件（ADT hybrid）", 65).ceiling).toBe(83);
    expect(getStageProgressTarget("量化到 16 分网格", 85).ceiling).toBe(97);
  });

  it("maps generic milestone bands accurately", () => {
    expect(getStageProgressTarget("下载中", 2).ceiling).toBe(14);
    expect(getStageProgressTarget("准备中", 15).ceiling).toBe(24);
    expect(getStageProgressTarget("处理中", 30).ceiling).toBe(44);
    expect(getStageProgressTarget("识谱中", 50).ceiling).toBe(64);
    expect(getStageProgressTarget("后处理", 70).ceiling).toBe(84);
    expect(getStageProgressTarget("导出中", 90).ceiling).toBe(97);
  });

  it("returns realPct immediately at elapsedMs=0, paces calmly, and caps running progress at 97%", () => {
    const start = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 0);
    const t5 = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 5_000);
    const t15 = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 15_000);
    const t60 = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 60_000);
    const t600 = computeStageSmoothPct(5, 5, "分离鼓件：提取鼓轨（Demucs）", 600_000);

    expect(start).toBe(5);
    expect(t5).toBeGreaterThan(start);
    expect(t5 - start).toBeLessThan(5);
    expect(t15).toBeGreaterThan(t5);
    expect(t60).toBeGreaterThan(t15);
    expect(t600).toBeLessThanOrEqual(48);

    expect(computeStageSmoothPct(10, 42, "下载中", 0)).toBe(42);
    expect(computeStageSmoothPct(10, 10, "分离鼓轨", -100)).toBe(10);
    expect(computeStageSmoothPct(50, 40, "分离鼓轨", 5000)).toBe(50);
    expect(computeStageSmoothPct(95, 95, "量化到 16 分网格", 300_000)).toBeLessThanOrEqual(97);
    expect(computeStageSmoothPct(99, 100, "导出中", 5000)).toBe(97);
  });

  it("tracks progress monotonically across stage changes and invalid numbers", () => {
    const tracker = createStageProgressTracker();
    const p0 = tracker.update("分离鼓轨", 10, 1000);
    expect(p0).toBe(10);
    const p1 = tracker.update("分离鼓轨", 10, 20_000);
    expect(p1).toBeGreaterThan(p0);
    const p2 = tracker.update("检测节拍", 12, 21_000);
    expect(p2).toBeGreaterThanOrEqual(p1);
    const p3 = tracker.update("下载中", Number.NaN, 22_000);
    expect(p3).toBeGreaterThanOrEqual(p2);
  });
});
