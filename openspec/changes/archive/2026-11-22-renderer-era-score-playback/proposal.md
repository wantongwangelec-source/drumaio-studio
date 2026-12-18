# Change: 回放引擎 —— 模型调度的采样演奏与走带状态机

## Why

现有回放绑定旧网格模型与旧 UI。新乐谱模型需要自己的调度：按精确时值/力度/技法（鬼音、重音、滚奏、倚音、圈镲）把 ScoreDocument 展开为可演奏事件流，并配走带状态机（播放/暂停/seek/循环），供 P6 演奏视图与 BGM 混音使用。此为 [docs/PROGRAM.md](../../../docs/PROGRAM.md) 阶段 P4。

## What Changes

- 新增 `src/playback/`：
  - 纯调度器（完全可离线测试）：ScoreDocument → ScheduleHit[]（绝对秒、力度、技法语义展开：鬼音衰减档、重音增益、滚奏按拍窗密击填充、倚音前置双击、反复按书写顺序展开、拍内/跨拍速度图插值、loopRange 循环）；
  - 走带状态机（无头）：play/pause/stop/seek/loop，时钟注入（测试用假时钟），按时间窗取到期击打（dueHits）；
  - Web Audio 适配层（薄壳，仅构造与加载，不在 jsdom 中测音频输出）：乐器→AudioBuffer 映射、按 hit 调度、BGM 混音（offset/音量）。
- 明确不含：演奏视图 UI（P6）。

## Impact

- 影响的规范：新增 `score-playback` capability。
- 影响的代码：新增 `src/playback/` 与无头测试；不触碰 P1-P3 行为与现有 app。
