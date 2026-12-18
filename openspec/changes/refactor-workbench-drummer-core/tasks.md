# Tasks: 重构桌面工作台架构并对齐 Drummer 基础组件

## 1. 基线与规范
- [x] 1.1 运行 `npm run build`、`npm test`、Python `pytest` 确认基线全绿
- [x] 1.2 盘点现有 43 个后端 API 与工作台全量交互功能
- [x] 1.3 编写 OpenSpec `proposal.md`、`design.md`、`tasks.md`

## 2. 后端模块化拆分（先测试后实现）
- [x] 2.1 新增后端拆分与 `build/web/` 静态托管测试 (`tests/test_studio_modules.py`)
- [x] 2.2 抽取 `scripts/studio/fetch.py`、`scripts/studio/notation_data.py`、`scripts/studio/web_assets.py` 并让 `scripts/omr_studio.py` 委托调用且保持全部导出与 monkeypatch 兼容
- [x] 2.3 运行完整 `pytest` 确认所有既有 96 个与新增测试通过（100 passed）

## 3. Vite + React + TS 工程化与本地 HMR 开发流
- [x] 3.1 安装前端依赖（`react`、`react-dom`、`vite`、`@vitejs/plugin-react`、`typescript`、`@types/react`、`@types/react-dom`、`vitest`、`@testing-library/react`、`@testing-library/jest-dom`、`jsdom`）
- [x] 3.2 配置 `tsconfig.json`、`vite.config.ts`、`vitest.config.ts` 与 `package.json` 脚本（`dev`、`typecheck`、`build`、`test`、`test:web`）
- [x] 3.3 更新 `desktop/main.cjs` 安全支持 dev-only `DRUMAIO_DEV_URL` 与 `DRUMAIO_DEV_BACKEND_PORT`（打包版强制忽略），编写 `tools/dev.mjs` 与 `tests/dev-origin.test.mjs`
- [x] 3.4 更新 `tools/build.mjs` 与 `tools/test.mjs` 串联 Vite 构建与 Vitest 单测

## 4. Drummer 对齐的基础共享层 (`web/src/drummer-shared/`)
- [x] 4.1 先编写基础层 Vitest 单测（主题应用、CellState 0-14 / specialNotes、VexFlow 记谱与连音、GridCell 手势与状态可视化、DrumGrid 连音槽与力度覆盖层）
- [x] 4.2 实现 `types/pattern.ts`、`styles/themes.ts`（10 套主题，默认 Dracula）与 `styles/variables.css`
- [x] 4.3 实现 `utils/specialNotes.ts`、`vexflowNotation.ts`、`vexflowRenderer.ts`
- [x] 4.4 实现 `components/GridCell/`、`components/DrumGrid/`、`components/VexFlowStave/`
- [x] 4.5 编写 `SYNC-DRUMMER.md` 记录共享边界与同步对照清单

## 5. 桌面端专属工作台前端 (`web/src/workbench/`)
- [x] 5.1 实现 `api/client.ts`、`api/desktopBridge.ts`、`i18n/`（显式双语字典）、`audio/engine.ts`、`editor/history.ts`
- [x] 5.2 实现工作台核心布局与组件：`TopBar`（含 `#desktopLanguage`、主题切换、`#desktopUpdates`、AI 按钮、格式转换）、`LibrarySidebar`、`EditorToolbar`、`BarCard`
- [x] 5.3 实现工作台全量弹窗与视图：`AISettingsModal`、`AIImportModal`、`UpdateModal`（完整对接主动更新与 `window.drumaioPrepareRestart`）、`DrumSoundsModal`、`FullScoreModal`、`ScoreInfoModal`、`PerformanceModal`
- [x] 5.4 编写工作台前端组件与 `drumaioPrepareRestart` 集成测试

## 6. 清理文档与端到端验证
- [x] 6.1 清理 `DMO-FORMAT.md` 中残留的 `src/core/` 引用，更新 `README.md` 开发与热更新说明
- [x] 6.2 运行 `npm run build`、`npm test`（91 Node + 10 Vitest）、Python `pytest`（100 passed）全量验证
- [x] 6.3 使用临时 `DRUMAIO_DATA_DIR` 运行 Electron 首次启动烟雾测试（`DRUMAIO_SMOKE_EXIT=1`）并验证构建产物
