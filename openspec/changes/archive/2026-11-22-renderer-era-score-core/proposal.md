# Change: Score Core —— 乐谱文档模型与 DMO v2

## Why

当前编辑器以 16 分鼓机网格（CellState 0-14）为唯一事实来源，谱面只是只读投影，导致变拍号、弱起、反复结构、踩镲脚踏、鼓件多实例、逐音符力度等专业鼓谱能力存在硬天花板。定位已确认（扒谱排练为主线 + 编辑器达到专业售卖标准），需要以真正的乐谱模型为底座重建排版、编辑与回放。此为 [docs/PROGRAM.md](../../../docs/PROGRAM.md) 阶段 P1。

## What Changes

- 新增 TypeScript Score Document Model（`src/core/`，strict 模式 + Vitest）：精确有理数时间、Score → Track → Bar → Voice → Event 结构、拍号图/速度图、简单反复与跳房子、鼓件套配置（同音高多实例）、逐音符技法/力度/符杆手/倚音、乐谱级注释（书写力度记号/渐变线/排练记号）。
- DMO v2 容器：`score.json`（模型正本）+ 可选 `pattern.json`（派生网格缓存，供移动端与过渡期回放）+ 附件。manifest version 2，未知版本继续拒绝。
- 读取兼容：DMO v1、历史 ZIP、JSON 继续可读，导入时转换为 v2 模型；无法表示的信息保留或明确拒绝，不改后缀冒充格式。
- GP3-8 / MusicXML / MIDI 导入直达模型（复用 alphaTab 桥的事件输出，映射为精确时间事件；D.C./D.S. 等导航记号先按事实层保留并警告，不展开）。
- 确定性 score → grid（Pattern/CellState）派生器：服务现有排练工作流与移动端互操作；不可表示即结构化报错，不静默取整。
- **BREAKING**（仅限新保存）：新文档默认保存为 DMO v2；v1 继续可读，不做静默降级写回。
- 本阶段明确不含：UI、排版渲染、回放、编辑交互、模型直出的 GP/MusicXML/MIDI 导出（后续 change）。

## Impact

- 影响的规范：新增 `score-document` capability；`dmo-document` 规范需补充 v2 清单版本条目。
- 影响的代码：新增 `src/core/`（TS）与 Vitest 测试；`tools/test.mjs` 串接 Vitest；现有 Python 导入导出与旧 UI 本阶段不动。
- 风险控制：纯函数库无 UI 面，现有 app（v0.2.x 线）行为零变化。
