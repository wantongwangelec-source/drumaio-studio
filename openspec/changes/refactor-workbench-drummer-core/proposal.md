# Change: 重构桌面工作台架构并对齐 Drummer 基础组件

## Why

1. **视觉与核心编辑组件割裂**：当前桌面工作台前端是单文件 10,088 行的 `scripts/omr_studio.html`（底层为浅色暖纸 + 衬线体样式，再靠 12 行 `desktop-theme.css` 用 `!important` 硬覆盖为深色），其鼓谱网格、单元格状态可视化和主题体系与配套客户端 `drummer` 不一致。
2. **代码耦合导致难以扩展和与客户端同步**：前端 6,600+ 行内联脚本与全局状态、后端 2,517 行 `scripts/omr_studio.py` 单体文件、以及运行期 DOM 注入和 `MutationObserver` 正则翻译（`desktop-ui.js`）使任何新功能开发或客户端逻辑同步都极其容易漂移和出错。
3. **开发调试效率不足**：本地修改前端无法在打开的 Electron 窗口内实时 HMR 热更新，需要反复重启或手工刷新。

## What Changes

- **独立 React + TypeScript + Vite 前端 (`web/`)**：替换单体 HTML 为模块化桌面工作台，构建产物输出至 `build/web/` 并由本地 FastAPI 静态托管（不依赖 `../drummer` 检出）。
- **工作台专属布局 + Drummer 对齐的基础组件**：
  - 保留并优化桌面工作台专属布局与全部业务能力（可折叠曲库、B站/YouTube抓取、文件上传、OMR/ADT 路由、逐小节原图/视频帧对照、每小节 BPM、BGM 波形偏移对齐、Stem 分离、AI 候选导入、12 种格式转换、完整谱面/视频录制/PDF 打印、自定义鼓件采样）。
  - 抽取独立的同构基础层 `web/src/drummer-shared/`，与 `drummer` 客户端保持一致的 **10 套主题与 Design Tokens（默认 Dracula）**、**CellState 0–14 与 `specialNotes` 规则**、**VexFlow 鼓谱渲染**、**Grid / GridCell 网格编辑与交互语言**（暗绿交替垫、荧光绿音符、鬼音/倚音/32分双点/重音/滚奏、连音槽、渐强渐弱渐变、蚂蚁线框选、长按循环与双击 32 分 + 桌面键盘快捷键）。
- **本地开发 HMR 热更新 (`npm run dev`)**：新增 `tools/dev.mjs` 与受限的 dev-only `DRUMAIO_DEV_URL` 支持，开发时 Vite 提供毫秒级 HMR 并将 `/api/*` 安全代理到本地 Python FastAPI（Electron 自动注入 `X-Drumaio-Session`）；正式打包版完全忽略 `DRUMAIO_DEV_URL`。
- **正式版主动更新一等公民化**：保留并完整对接 `desktop/update-manager.cjs` 的 GitHub Release 检查、自动/手动下载、SHA-256 校验、Windows 免安装版安全保存重启（`window.drumaioPrepareRestart`）与回滚机制，提供原生 React 更新对话框和状态提示。
- **后端模块化拆分 (`scripts/studio/`)**：将 `scripts/omr_studio.py` 按领域拆分为子模块（`fetch`、`pipeline`、`notation_data`、`web_assets` 等），保持 `scripts/omr_studio.py` 入口、全部现有路由和符号兼容。
- **同步文档与测试体系**：新增 `SYNC-DRUMMER.md` 记录共享边界与同步清单；为前端基础组件、工作台关键逻辑、dev HMR 代理与后端拆分补齐 Vitest 与 pytest 测试。

## Impact

- 新增目录：`web/`（React + TS + Vite 前端源码）、`scripts/studio/`（后端拆分模块）、`tools/dev.mjs`、`SYNC-DRUMMER.md`。
- 修改文件：`package.json`、`tools/build.mjs`、`tools/test.mjs`、`desktop/main.cjs`、`scripts/omr_studio.py`、`DMO-FORMAT.md`（清理已移除的 `src/core/` 残留说明）。
- 安全与打包边界不变：`desktop/main.cjs` 继续持有私有 Python 运行时、`DRUMAIO_DATA_DIR`、`X-Drumaio-Session` 和 `safeStorage` 凭证；`build/` 已在 `extraResources` 中，正式打包自动包含 `build/web/`。

## Acceptance

1. `npm run build` 成功构建解析器与 `build/web/` 前端包；`npm test`（Node 测试 + Vitest）全绿；`uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider` 全绿。
2. `npm run dev` 启动 Vite + Electron，修改 `web/src/` 代码触发实时 HMR，所有 `/api/*` 与 `window.drumaio` IPC 正常工作。
3. 临时 `DRUMAIO_DATA_DIR` 首次启动烟雾测试通过（`#desktopLanguage` 与 `#desktopUpdates` 就绪，正式更新与 `window.drumaioPrepareRestart` 钩子可用）。
4. 鼓谱 VexFlow 渲染、GridCell 视觉与编辑交互（0–14 状态、连音、力度、10 套主题）与 `drummer` 一致，同时保留桌面工作台完整业务能力。
