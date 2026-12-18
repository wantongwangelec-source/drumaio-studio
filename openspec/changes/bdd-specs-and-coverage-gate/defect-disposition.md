# 缺陷处置记录

本文件记录 `sdd-scenario-audit.md` 中每个候选缺陷的结论。审计快照本身是时点证据，**不回写**：其中的行号、`none found` 等观察保持审计当时的样子，因此下文给出的行号可能与快照不同。

"已核实"指本次工作里直接读了代码、跑了测试或查了 git 历史确认；否则明确标注为未复核。

## D1 — 旧版 MIDI/GP5 导出硬编码分母 4，并把叠加事件量化到 32 分网格

- **结论**：真实缺陷，**已修复**（提交 `037a7a7`）。
- **已核实**：`scripts/export_midi.py` 与 `scripts/export_gp5.py` 现在都委托 `score_formats.midi_bytes` / `score_formats.build_gp`，并在转换前调用 `refuse_lossy`；不可表示的数据由 `/api/export-midi`、`/api/export-gp5` 以 HTTP 409 拒绝。
- **规范**：`specs/bdd/legacy_export.feature`，15 个场景，链接 18 个 pytest（`scripts/test_legacy_export.py`）。
- **决策依据**：用户选择"拒绝"而非有损量化——AGENTS.md 要求不得对有理数连音取整、不得为冒充其他格式而改后缀。

## D2 — 准备页日志始终展开而非默认折叠

- **结论**：**不是缺陷，是规范滞后**。代码按用户明确要求实现，应更新规范而非改代码。
- **已核实**：该改动已随 `7fa6744` 提交。`desktop/setup.html` 的样式注释写明"日志始终展开，停靠在右侧状态条上方，随输出滚动"，`tests/setup-view.test.mjs` 断言日志**不得**再是 `<details>` 折叠块。
- **背景**：审计时这是一处未提交改动，快照据实标注为"提交前的合规问题"；其后提交，且这是用户在会话中直接提出的要求（"完整日志默认平铺展示在右侧底部状态，滚动更新"）。
- **待办**：归档规范里"折叠"的表述需要更新（归入任务 16）。

## D3 — 高级演奏守卫只比较总小节数与默认拍号

- **结论**：真实缺陷，**已修复**。
- **已核实（复现）**：修复前，给带 `document_source.json` 高级演奏覆盖层的乐谱发 `/api/save`，仅把第 1 小节改为 3/4（总小节数、默认拍号均不变），返回 `{"ok":true}`；落在该小节第 4 个四分音符上的高级事件（`q = "3/1"`）被静默裁掉。
- **修复**：`scripts/omr_studio.py` 的守卫改为按**每小节真实长度**判断：仅当某个小节变短、且其中确有高级事件落到新长度之外时才拒绝，并给出原有的中英双语提示；小节变长、或被收窄的小节里没有会越界的事件，都放行。`scripts/performance.py` 的 `validate_performance` 新增可选的 `bar_meters`，按事件所在小节的实际拍号校验 `q`。守卫移到校验器之前，使越界时用户看到的是友好提示而非通用校验错误。
- **范围说明**：`total` 变化即拒绝这一条既有行为**未改动**（增加小节其实不会裁掉事件，但那是独立的决定）。
- **规范**：`specs/bdd/advanced_performance.feature`，9 个场景（SDD R5.S5.6–S5.9），链接 9 个 pytest（`tests/test_advanced_performance_guards.py`）。
- **观察（未处理）**：把小节数改小、使事件 `bar` 越界时，拒绝来自校验器的 `Invalid performance identity, reference or range`，而非友好提示。拒绝本身正确，仅提示措辞欠佳。

## D4 — NSIS 与 macOS 就地更新超出归档规范

- **结论**：**不是代码缺陷，是规范缺口**。功能是有意加入的，但 SDD 没有同步——违反 AGENTS.md"行为变更须更新 OpenSpec"。
- **已核实**：`win-nsis` / `mac-zip` 自安装由提交 `4600e32`（"add Win/macOS one-click updates"）引入；归档的 `2026-11-08-extend-dmo-and-portable-updates/design.md` 写的是"普通安装版和非 Windows 平台……不冒充支持 portable 自替换"；全仓库没有任何 OpenSpec 文档描述 NSIS/macOS 就地更新。
- **处置**：新增 active 规范 `openspec/specs/desktop-updates/spec.md`，如实描述现有行为；**不改代码**。归档规范保持原样，它记录的是当时的事实。
- **规范**：`specs/bdd/desktop_updates.feature`，10 个场景。`launchMacHelper` 的握手契约此前**没有任何测试**，补了 4 个（`tests/update-launcher-mac.test.mjs`）。

## D5 — 主题数量与默认值：文档与代码不一致

- **结论**：文档偏差，已更新 README 和 `SYNC-DRUMMER.md`。代码有 11 个主题，工作台默认使用 Light。

## D6 — 未知鼓件位置：归档 v2 规范说保留为实例，现行 v1 导入器拒绝

- **结论**：**未处置**。归档规范描述的是已被 revert `cdc987b` 撤销的渲染器时代代码；现行 v1 导入器按 `FORMAT-SUPPORT.md` 拒绝未知位置。两者分属不同版本，不构成现行缺陷。若据此为 `planned` 能力写 Gherkin，按设计会失败。

## D7 — 归档规范描述系统菜单栏，代码已移除

- **结论**：**未处置**，文档偏差。菜单栏由 `f9d27b4` 加入、`cdc987b` 随整批撤销。归档规范记录的是当时的设计。

## D8 — 拍号范围：`FORMAT-SUPPORT.md` 说 1–12/4，`DMO-FORMAT.md` 与代码允许 1–16 及 2/4/8/16

- **结论**：文档偏差，已按 `DMO-FORMAT.md` 与实现更新 `FORMAT-SUPPORT.md`。

## D9 — 发布说明承诺"零 Python"，而后端在窗口加载前启动

- **结论**：文档偏差，发布说明已按 `desktop/main.cjs` 的行为说明首次启动自动准备私有 Python 环境。

## 后续审查

- 编辑器重新选择当前乐谱时保留修改。导航和安装更新期间的保存以当前文档及其修订为准。安装助手就绪后再次检查是否能够安全退出。
- DMO 按实际小节拍号验证高级演奏和连音。重导出使用当前编辑值，替换及恢复同时更新来源文档与工作台元数据。Windows 导入在暂时无法重命名目录时短暂重试。
- 播放和导出中的滚奏止于实际小节线。GP 导出在速度覆盖结束时恢复默认速度，GP3/4 拒绝会丢弃鼓击的多声部写入。
- ADTOF 和 Hybrid 的候选鼓谱没有踩镲时，踩镲判别会返回完整的诊断字段，避免工作流因缺失字段退出。
- 工作台可读取完整的分离鼓轨及单鼓件试听。同一音源和分离设置下的重复请求复用已生成的文件。
- 视频鼓谱切分恢复了首格多小节休止符校正。输出的小节范围按校正后的休止符计数计算。

## 门禁自身的缺口（审计之外，补 D4 规范时发现）

- `@test:` 的值在第一个空格处被截断，导致 node:test 的句子式测试名无法引用。已修（值延伸到行尾，遇下一个标签停止）。
- node:test 的 TAP 输出不含文件路径，收集到的 ID 没有文件前缀，因此**此前任何 node 测试都无法被门禁验证**——此前 24 个场景恰好全是 pytest，掩盖了这一点。已修：逐文件运行，ID 为 `<file>::<name>`。
- 两处均先写失败测试再修，见 `tests/bdd-trace.test.mjs`。
- pytest、Vitest 和 node:test 的跳过、待实现及预期失败结果不再计作场景通过证据。

## 本机环境问题（与代码无关）

`%TEMP%\pytest-of-Tong\pytest-current` 是一个指向父目录的目录符号链接，pytest 在 `sessionfinish` 清理它时得到 `WinError 5`，使 AGENTS.md 里的 pytest 命令在**这台机器上**以非零码退出，尽管所有测试通过。`rmdir` 同样被拒绝。`tools/bdd.mjs` 与覆盖率工具已通过 `--basetemp` 规避；AGENTS.md 那条命令未改。
