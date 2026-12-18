# Verification

## 已验证（2026-11-08，自审通过后）

- `bun run typecheck`（tsc strict + jsdom 类型）：0 错误。
- `bun run test:core`：15 文件 / **186 测试全绿**（新增 engraving 33 例：spacing 11 + plan 12 + render jsdom 6 等）。
- `npm test`（Vitest + node --test）：88 个 JS 测试通过。
- `pytest`（显式路径，含 test_document/test_formats/test_performance/import/tuplets/tempo/fetch）：96 通过。
- 覆盖率：engraving 规划层为主（render 依赖 VexFlow jsdom 冒烟）。

## 自审记录（发现并已修复）

1. **circle 符头缺陷**：初版 `circle`（○）映射到默认实心符头——修正为专业惯例「X 符头 + o 记号」（GP 同款），key 用 x 音名 + Annotation('o')。
2. **VexFlow 5 数字时值制**：初版用字母档（e/s）+ '.' 附点 → `sanitizeDuration` 全拒。实测 VF5 规则：数字时值（8/16/32）、附点后缀 `d`、休止后缀 `r`（`8d`、`4r`）。已全表切换并修正测试。
3. **MultiMeasureRest**：非 StaveModifier（独立 Element），且构造器 options 缺省值缺失（VF5 dist 严格）、空谱表无音符区宽度为 0——用 `paddingLeft/paddingRight` 覆盖宽度计算；jsdom 无 canvas 文本度量（getWidth=0）时其绘制必然失败——属环境限制，测试如实断言该行为，真实浏览器验证留待 P6 集成。
4. **Parenthesis 构造**：VF5 类型要求显式 position（传 LEFT=1）。
5. 残留清理：hit-region 循环死变量、空 if 块、无用导出。

## 规范场景对照（proposal What Changes）

- 纯规划层可离线测试：spacing.test/plan.test（无 DOM）✓
- 系统折行/估宽：breakSystems 单测 ✓
- 符杠按拍窗：beamGroups 断言（8 个八分 → 4 组）✓
- 多小节休止归组：组/断组规则（拍号/结构/标注）单测 ✓
- 反复/volta/速度/力度计划：plan.test ✓
- 渲染冒烟（谱表/符头/页眉/页码/多页/命中区域）：render.test（jsdom）✓
- 端到端：GP5 夹具 → 导入 → 规划 → 渲染 ✓；v1 真实网格 → 渲染 ✓
- 确定性：plan 同输入恒等输出 ✓
- 非标准时值吸附出 warnings 且模型不动 ✓

## 如实记录

- jsdom 无法验证视觉质量（符头/括号的真实字形），P6 集成时用真实浏览器人工核对打印效果。
- 符杠/折行为启发式估宽，密度极端的谱面折行可再优化（记录为打磨项，不阻塞 P3）。
- 倚音当前与主音合并为同一和弦音符绘制（P1 链式时值 + 同 q 合并的自然结果），未用 GraceNoteGroup 小符头——记录为 P3/P6 打磨项。
