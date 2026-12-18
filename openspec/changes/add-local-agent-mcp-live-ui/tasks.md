# Tasks: 支持本地 AI Agent、MCP、Skills、热更新 UI 覆盖层与内置对话 Agent

## 0. 规范与内置技能
- [x] 0.1 编写 OpenSpec `proposal.md`、`design.md`、`tasks.md`
- [x] 0.2 创建 4 个内置只读 Skill (`assets/skills/*/SKILL.md`)

## 1. 主进程核心引擎（先测试后实现）
- [x] 1.1 编写并实现权限策略与审计 (`tests/agent-policy.test.mjs`, `desktop/agent-policy.cjs`)
- [x] 1.2 编写并实现 UI 覆盖层存储与回滚 (`tests/workspace-ui.test.mjs`, `desktop/workspace-ui.cjs`)
- [x] 1.3 编写并实现 Skills 管理器 (`tests/skills-manager.test.mjs`, `desktop/skills-manager.cjs`)
- [x] 1.4 编写并实现统一工具注册表、MCP Server 与 stdio 桥 (`tests/mcp-server.test.mjs`, `desktop/tool-registry.cjs`, `desktop/mcp-server.cjs`, `desktop/mcp-stdio.cjs`)
- [x] 1.5 编写并实现 Agent 设置存储与双模对话运行时 (`tests/agent-runtime.test.mjs`, `desktop/agent-settings.cjs`, `desktop/agent-runtime.cjs`)

## 2. 前端覆盖层引擎与工作台 Agent UI（先测试后实现）
- [x] 2.1 编写并实现安全表达式求值器、声明式 OverlayRenderer 与 Command Bus (`web/src/workbench/ui-overlay/*`, `web/src/workbench/agent/commandBus.ts`, `uiOverlay.test.tsx`)
- [x] 2.2 编写并实现 `AgentDock` 与 `ApprovalModal` (`web/src/workbench/components/AgentDock.tsx`, `ApprovalModal.tsx`, `agentDock.test.tsx`)

## 3. 系统集成与样式
- [x] 3.1 更新 `tools/build.mjs` 打包 `build/mcp-stdio.cjs`
- [x] 3.2 集成 `desktop/main.cjs` 与 `desktop/preload.cjs`（IPC、MCP 启动清理、安全模式）
- [x] 3.3 集成 `web/src/App.tsx`、`TopBar.tsx`、`desktopBridge.ts`、`i18n/index.ts`、`workbench.css` 与 `workbench.test.tsx`
- [x] 3.4 更新 `README.md` 与 `tasks.md`

## 4. 全量验证
- [x] 4.1 运行 `npm run build`
- [x] 4.2 运行 `npm test`（Node + Vitest）
- [x] 4.3 运行 `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`
- [x] 4.4 使用临时 `DRUMAIO_DATA_DIR` 运行 Electron 首次启动烟雾测试并验证 `mcp-bridge.json` 清理

## 5. 端到端实测加固与 Shuffle 律动支持（先测试后实现）
- [x] 5.1 修复 `classify_video` 480p 动态鼓谱误分类并补充单测 (`tests/test_studio_modules.py`, `scripts/omr_studio.py`)
- [x] 5.2 实现 `grooveFeel` (`straight` / `shuffle-8`) 后端持久化、DMO/MIDI 精确转换与有损格式拒绝 (`tests/test_formats.py`, `scripts/omr_studio.py`, `scripts/omr_studio_import.py`, `scripts/score_formats.py`, `DMO-FORMAT.md`)
- [x] 5.3 修复 Windows CLI `.exe/.cmd` 解析并扩展 MCP 工具至 29 个 (`tests/agent-runtime.test.mjs`, `tests/mcp-server.test.mjs`, `desktop/agent-runtime.cjs`, `desktop/tool-registry.cjs`)
- [x] 5.4 实现前端 `cellOffsetInBeats` Shuffle 播放、工具栏 `#grooveFeel` 与 `set_groove_feel`/`edit_tuplet` Command Bus (`web/src/workbench/...`)
- [x] 5.5 全量构建、测试与 `BV1igWGzqERG` + 本机 CLI 实测回归

## 6. 动态鼓谱自然间距开关与 BV1rZ421K7zZ 实测（先测试后实现）
- [x] 6.1 更新 OpenSpec `design.md` 与 `tasks.md`，先编写自然间距相关单测与组件测试 (`scripts/omr_studio_notation.test.mjs`, `scripts/omr_studio_editor.test.mjs`, `web/src/drummer-shared/drummerShared.test.tsx`, `web/src/workbench/workbench.test.tsx`)
- [x] 6.2 实现 `scripts/omr_studio_notation.js`、`scripts/omr_studio_editor.js` 与 `scripts/omr_studio.html` 自然间距渲染、游标映射与 `#naturalSpacingSwitch`
- [x] 6.3 实现桌面端持久化 (`desktop/main.cjs`, `desktopBridge.ts`) 与 React SPA 自然间距开关 (`vexflowRenderer.ts`, `VexFlowStave.tsx`, `naturalSpacing.ts`, `EditorToolbar.tsx`, `BarCard.tsx`, `WorkbenchModals.tsx`, `App.tsx`, `commandBus.ts`, `i18n/index.ts`)
- [x] 6.4 运行全量 `npm run build`、`npm test` 与 `pytest`
- [x] 6.5 隔离环境本地下载并扒谱 `BV1rZ421K7zZ`，抽帧与对比图视觉审计并输出报告

## 7. 默认 ADT 依赖安装与全入口路线自选（先测试后实现）
- [x] 7.1 更新 OpenSpec `design.md` 与 `tasks.md`，先编写 ADT 运行时校验、全入口 `route` 传参与 `capabilities` 测试 (`tests/test_studio_modules.py`, `tests/runtime.test.mjs`, `tests/mcp-server.test.mjs`, `web/src/workbench/workbench.test.tsx`)
- [x] 7.2 在 `backend/pyproject.toml`、`backend/uv.lock`、`desktop/runtime.cjs`、`THIRD_PARTY.md` 中默认引入 PyTorch CPU 版 ADT 依赖并完成本机 `uv sync` 验证
- [x] 7.3 打通 `auto | omr | adt` 全入口选择与模型缓存目录隔离 (`scripts/omr_studio.py`, `scripts/studio/fetch.py`, `desktop/main.cjs`, `desktop/tool-registry.cjs`, `web/src/workbench/...`)
- [x] 7.4 运行全量 `npm run build`、`npm test`、`pytest` 与临时目录 Electron 启动验证
- [x] 7.5 使用真实 ADT 管线在隔离目录实测 `BV1rZ421K7zZ` 音频扒谱效果并与 OMR 结果对比汇报

## 8. 扒谱质量优化与 Spec 收尾（先测试后实现）
- [x] 8.1 更新 OpenSpec `design.md` 与 `tasks.md`，在 `tests/test_studio_modules.py` 先编写 OMR 碎片归并、ADT 半小节相位校准与 CPU 默认转录器/11行补齐测试
- [x] 8.2 实现 `scripts/omr_crops.py` 中的 `merge_sliver_bars(bars, sp)` 修复密集加花竖线破碎
- [x] 8.3 实现 `sidecar/src/drummer_adt/pipeline.py` 中的 `_maybe_fix_half_bar_phase(...)` 与 `scripts/omr_studio.py` 中的 `_default_adt_transcriber` / 11 行补齐
- [x] 8.4 在隔离目录 `BV1rZ421K7zZ` 复测 OMR 碎片行与 ADT 半拍相位对齐和耗时，运行全量构建与测试
- [x] 8.5 生成 `openspec/changes/add-local-agent-mcp-live-ui/verification.md` 收尾 Spec 并完成干净的本地 Git 提交
