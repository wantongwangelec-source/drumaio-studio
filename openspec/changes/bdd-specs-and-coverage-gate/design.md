# Design: BDD 规范与可追溯门禁

## 规范格式
- 一个能力域一个 `.feature`，文件名与 SDD 能力对应。Feature 上标 `@implemented` 或 `@planned`，二选一，缺省即错误。
- 每个 Scenario 上方是标签行：`@sdd:<需求或场景 id>` 指回 SDD（`sdd-scenario-audit.md` 的 `R<n>.S<m>`，或 active spec 的 `<spec>/R<n>.S<m>`），`@test:<node-id>` 指向证明它的测试。
- `@test:` 的值是一个真实的测试节点 ID，形式与各测试运行器一致：
  - pytest：`path/to/test_x.py::test_name` 可匹配通过的参数化用例。需要指定参数时带上后缀；
  - vitest：`web/src/x.test.ts::suite name`（JSON 报告里的 `fullName`）；
  - node:test：`tests/x.test.mjs::the full test name`。
- 标签必须写在 `Scenario:` 行**上方**。写在步骤之后的标签属于下一个场景（Gherkin 规则），门禁不做补救。

## 为什么 `@test:` 的值允许含空格
node:test 的测试名是句子（`detectInstallTarget identifies portable, NSIS, …`），要求改名迁就工具会降低可读性。因此 `@test:` 的值延伸到行尾，只在"空白 + `@` + 非空白"（另一个标签的开始）处停止；测试名里单独出现的 `@` 不会被当作边界。

## 测试 ID 的收集
- pytest：`-rA`，状态在前（`PASSED path::test[param]`）。
- vitest：`--reporter=json`，取 `testResults[].name` + `assertionResults[].fullName`，路径相对仓库根并统一为正斜杠。
- node:test：TAP 输出**只含测试名、从不含文件路径**，且无论传入多少文件都不按文件分组，不同文件里还可能有同名测试。因此 `tools/bdd.mjs` **逐文件**运行并把每段 TAP 与其文件一起交给收集器，ID 为 `<file>::<name>`。这比合并运行多约 4 秒，换来的是无歧义的 ID；一次性合并运行会让 node 测试永远无法被验证。

## 规则（`traceFeatures`）
对 `@implemented` 场景：必须有 `@test`、必须有 `@sdd`、每个 `@test` 必须匹配一个通过的测试 ID。跳过、待实现和预期失败的测试均不提供通过证据。对 `@planned` 场景：不得有任何 `@test`。任何一条不满足即非零退出。测试套件本身失败时直接失败，不信任其 ID。

## 纯函数与副作用分离
`tools/bdd-trace.mjs` 不启动任何进程，只做解析与规则判定，因此可以被单元测试完整覆盖；`tools/bdd.mjs` 负责运行测试、落盘 `coverage/bdd-test-ids.json`（可用 `--no-run` 复用）。

## 缺陷处理原则
审计快照（`sdd-scenario-audit.md`）是**时点证据**，不回写：其行号、`none found` 等观察保持原样。每个候选缺陷的结论与对应提交记录在 `defect-disposition.md`。修复缺陷前先写会失败的测试，并确认它因**正确的原因**失败。
