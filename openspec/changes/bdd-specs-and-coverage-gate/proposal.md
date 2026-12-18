# Change: 由 SDD 推导 BDD 规范并以可追溯门禁提升覆盖率

## Why
仓库已有 OpenSpec SDD（需求与 `#### Scenario:`），但没有把它们与自动化测试连起来的机制：无法回答"这条规范场景有没有测试证明"。同时三个代码域的行/语句覆盖率都低于 85%（Web 79.30%、Python 38.77%、Desktop 74.42%），大量算法与主进程代码没有任何测试。用户要求：以现有 SDD 为准补充 BDD 规范，把测试补齐，并把三个域的覆盖率都提到 85% 以上。

## What Changes
- **Gherkin BDD 规范**（`specs/bdd/*.feature`）：按能力域从 SDD 推导，每个 Scenario 带 `@sdd:<需求.场景>` 指回 SDD，并带 `@test:<node-id>` 指向证明它的自动化测试。尚未实现的能力标 `@planned`，不得链接测试。
- **可追溯门禁**（`tools/bdd.mjs`、`tools/bdd-trace.mjs`）：解析 feature 文件、真实运行三套测试并收集测试 ID，拒绝孤儿场景、未链接测试、指向不存在的测试、缺 `@sdd` 标签、以及链接了测试的 `@planned` 场景。
- **三域覆盖率门禁**（`tools/coverage.mjs`）：Web 用 vitest 行覆盖、Python 用 pytest-cov 语句覆盖、Desktop 用 node v8 区间覆盖；OS 胶水（Electron 主进程）单独报告，不混入可达阈值。
- **审计中发现的缺陷**：按"先写失败测试、再修复、记录证据"处理（见 `defect-disposition.md`）。
- **规范补全**：为代码已实现但 SDD 未记录的行为补规范（如 `openspec/specs/desktop-updates/spec.md`）。

## Impact
`specs/bdd/`、`tools/bdd*.mjs`、`tools/coverage*.mjs`、`tests/bdd-trace.test.mjs`、三个域的测试文件；`scripts/omr_studio.py` 与 `scripts/performance.py` 的高级演奏守卫；`openspec/specs/`。不改 DMO 格式、不改导出语义、不放宽任何"拒绝有损转换"的规则。完整审计快照见 `sdd-scenario-audit.md`，处置记录见 `defect-disposition.md`。
