# Verification

## 已验证（2026-11-08，本机 Windows / Node 25 / bun 1.3 / Python 3.11）

- `bun run typecheck`（tsc --noEmit，strict + verbatimModuleSyntax）：0 错误。
- `bun run test:core`（Vitest）：12 个测试文件、153 个测试全部通过。
- 覆盖率（vitest --coverage， Statements/Lines）：
  - rational 92.5%/92.1%
  - model 82.6%/82.7%（validate 78.2% 为大量错误分支；核心路径全绿）
  - persistence 83.5%/87.3%
  - grid 83.7%/85.8%
  - 全包 83.0%/84.9% —— 达到 tasks.md 8.2 的 ≥80% 要求（按模块）。
- `npm test`（Vitest + node --test 全量）：88 个 JS 测试通过，无回归。
- `uv run --frozen --project backend --group dev python -m pytest tests scripts/test_omr_studio_*.py`：96 个 Python 测试通过，无回归。
  （注：`npm run test:python` 的 `scripts/test_omr_studio*` glob 依赖 shell 展开，Windows cmd 不展开导致本地报 not found——CI（Ubuntu bash）不受影响；属既有行为，未在本 change 修改。）

## 规范场景对照（specs/score-document/spec.md）

- 精确时间模型：`rational.test.ts` q 往返、连音嵌套（1/18）、浮点禁用路径；`deriveGrid` v1→v2→v1 恒等往返（`deriveGrid.test.ts`）覆盖"连音时值精确往返"。
- 乐谱结构：`validate.test.ts` 变拍号/6-8 时值/弱起/容量/和弦时值一致；`validate.branches.test.ts` 覆盖各拒绝分支。
- 鼓件套与乐器实例：`gmKit` 全量引用可解析；v1 overlay 同音高多实例（`legacyImport.test.ts` crash-xl）。
- 音符表现力：ghost/accent/roll/倚音零时值（`validate.test.ts`、`legacyImport.test.ts`、`alphaTabAdapter.test.ts`）；渐变线（dynamics→hairpin 往返）。
- 反复结构：`expand.test.ts`（两遍/三遍/volta 1.2./嵌套拒绝/导航事实层警告 + 确定性）；alphaTab repeatCount 语义（`alphaTabAdapter.test.ts`）。
- DMO v2 容器与兼容读取：`dmo.test.ts`（v2 往返含未知字段、未知版本拒绝、v1 DMO/历史 ZIP/纯 JSON 导入、有界条目、原子写入）；`legacyImport.test.ts`（v1 无损入模、未来版本 overlay 不透明保留）。
- 网格派生器：`deriveGrid.test.ts` 全状态 v1→v2→v1 恒等往返 + 连音/速度/力度/loopRange；`deriveGrid.branches.test.ts` 结构化错误（变拍号/分母/无行乐器/越界细分/混合动态/反复结构/孤立倚音/小节中速度）。
- 乐谱文件导入到模型：真实 GP5 夹具（pyguitarpro 生成）与真实 MIDI 夹具（mido 生成）导入；未知鼓位建实例、越界细分拒绝（`midiImport.test.ts`、`alphaTabAdapter.test.ts`）。

## 未在本机验证（如实记录）

- Linux/macOS 上的整套测试（CI 矩阵覆盖，未在本机跑）。
- GP 文件在 Guitar Pro 各版本应用内的实开验收（沿承 extract-drumaio-desktop 的 tracked limitation）。
- iOS/Android 实机 DMO v2 往返（移动端适配器尚只读 v1；v2 的 `pattern.json` 缓存策略保证移动端可读，实测留待移动侧 change）。

## 行为零变化核对（tasks 8.3）

- 本 change 未修改 `scripts/`、`desktop/`、`tools/build.mjs`、`tools/score-parser.mjs`、`sidecar/` 的任何行为代码；`tools/test.mjs` 未改动（Vitest 由 package.json 的 `test` 脚本串联）。现有 app 打包/启动/导入导出路径不受影响。
