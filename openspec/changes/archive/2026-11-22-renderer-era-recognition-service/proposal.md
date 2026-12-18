# Change: 识别服务 —— 候选管线接回新模型与后端可选化探测

## Why

AI/OMR/ADT 识别产出的候选目前直达旧网格库。新乐谱模型（P1）需要候选以模型身份进入"候选 → 人工复核 → 导入"流，且编辑器核心必须零 Python（识别是可选服务，未就绪时功能降级而非崩溃）。此为 [docs/PROGRAM.md](../../../docs/PROGRAM.md) 阶段 P5（TS 侧；Electron 懒启动接线随 P6 应用壳落地）。

## What Changes

- 新增 `src/recognition/`：
  - 候选模型与状态机：candidate（source=ai/omr/adt、payload、warnings、provenance）→ accepted（转换为 ScoreDocument 并校验）/ rejected（原因）；不把模型置信度当正确性证明（沿用现行原则）；
  - AI 视觉导入转换：Chat Completions 产出的 v1 形 payload（网格）→ ScoreDocument（复用 P1 legacy 导入，provenance=ai、警告透传）；
  - 后端可用性探测：`probeRecognitionBackend(baseUrl, fetch, timeoutMs)` → available/errors，功能门控辅助（识别功能未就绪时 UI 禁用而非崩溃）。
- Python 可选化（懒启动、启动失败降级提示）在 P6 应用壳接线。

## Impact

- 影响的规范：新增 `recognition-service` capability。
- 影响的代码：新增 `src/recognition/` 与无头测试（fetch mock）；不触碰现有 Python 行为。
