# Design: 桌面工作台架构重构与 Drummer 基础组件对齐

## 1. 架构总览

```
Electron Main (desktop/main.cjs)
  ├── Private Python runtime (desktop/runtime.cjs) + DRUMAIO_DATA_DIR
  ├── Session secret (X-Drumaio-Session) + OS safeStorage (AI key / GH token)
  ├── Portable & Release Updater (desktop/update-manager.cjs + updater.cjs)
  ├── Prod mode: BrowserWindow loads http://127.0.0.1:<port> (FastAPI serves build/web/)
  └── Dev mode (!app.isPackaged && DRUMAIO_DEV_URL):
        BrowserWindow loads Vite dev server (HMR)
        Electron injects X-Drumaio-Session on devOrigin/api/* -> Vite proxies to FastAPI
```

### 安全边界
- `DRUMAIO_DEV_URL` 仅在 `!app.isPackaged` 时生效，且必须解析为 `http://127.0.0.1:*` 或 `http://localhost:*`；打包后（`app.isPackaged === true`）彻底忽略。
- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true` 保持不变；渲染层仍只通过 `desktop/preload.cjs` 的 `window.drumaio` 访问受限 IPC。
- 正式版更新探针继续通过 `#desktopUpdates` 与 `window.drumaioPrepareRestart` 工作，烟雾测试探针继续通过 `#desktopLanguage` 工作。

## 2. 前端目录与模块划分 (`web/`)

```
web/
  index.html
  src/
    main.tsx
    App.tsx
    drummer-shared/                 # 与 drummer 客户端 1:1 同构的独立基础层（零跨仓库依赖）
      types/
        pattern.ts                  # DrumType(含可选 China), CellState 0-14, PatternTuplet, PatternDynamics
      styles/
        themes.ts                   # 10 套主题 (Dracula 默认) + applyTheme()
        variables.css               # 与 drummer 对齐的 CSS 变量与终端等宽字体 token
      utils/
        specialNotes.ts             # 长按循环、双击32分、滚奏跨度、音量倍率、连音覆盖、力度渐变
        vexflowDurations.ts         # 音符/休止符时值拆分
        vexflowNotation.ts          # Drum->VexFlow 音位、上下声部事件构建、timeline
        vexflowTuplets.ts           # 连音记谱比例与哨兵隔离
        vexflowRenderer.ts          # VexFlow 5 单小节/多小节渲染、重音墨心对齐与防裁切
      components/
        GridCell/
          GridCell.tsx              # 点击/长按/双击手势 + 0-14 状态图形
          GridCell.css              # 暗绿交替垫、行明度交替、荧光绿激活、鬼音/倚音/32分/滚奏
        DrumGrid/
          DrumGrid.tsx              # 整小节鼓件网格、连音槽覆盖层、力度渐变层、蚂蚁线框选、播放游标
          DrumGrid.css
        VexFlowStave/
          VexFlowStave.tsx          # 单小节 VexFlow 鼓谱画布组件（支持高对比暗/纸面主题与打印）
    workbench/                      # 桌面端专属工作台业务与布局
      api/
        client.ts                   # 类型安全的 FastAPI 客户端（全部 /api/* 端点）
        desktopBridge.ts            # window.drumaio 安全包装 + 浏览器降级
      i18n/
        index.ts                    # 显式双语字典（zh/en），取代 MutationObserver 正则替换
        translations.ts
      audio/
        engine.ts                   # WebAudio 鼓件采样缓存、BGM/Stem 混合、循环播放、小节试听、波形渲染
      editor/
        history.ts                  # 有界 Undo/Redo 历史栈
        shortcuts.ts                # 桌面键盘导航与快捷键映射（复用/对齐既有行为）
        timeline.ts                 # 变速每小节起点、游标定位、单小节循环
      components/
        TopBar.tsx                  # 品牌、状态、主题切换、语言(#desktopLanguage)、AI设置/导入、格式转换、更新(#desktopUpdates)、保存导出
        LibrarySidebar.tsx          # 可折叠曲库、B站/YouTube抓取、统一文件上传、OMR/ADT路由、曲目操作
        EditorToolbar.tsx           # 全局BPM/应用全部、混音音量(Stem/BGM/Drum)、倍速、音源、走带、撤销重做、视图开关
        OffsetRuler.tsx             # 音频波形 + 拖拽毫秒偏移标尺
        BarCard.tsx                 # 单小节卡片：小节头/BPM/操作 + 可选原图/视频帧 + VexFlowStave + DrumGrid
        NoticesBar.tsx              # 共识提示、OMR/AI 候选警告、自动测速/裁切提示
        modals/
          AISettingsModal.tsx       # OS 加密 AI 端点配置
          AIImportModal.tsx         # AI 图像/PDF/视频分析与候选导入
          UpdateModal.tsx           # 正式版主动更新（检查、自动设置、私有 Token、下载、保存重启）
          DrumSoundsModal.tsx       # 鼓件采样切换与自定义上传
          FullScoreModal.tsx        # OMR 完整原谱预览
          ScoreInfoModal.tsx        # 谱面标题/副标题/作者元数据
          PerformanceModal.tsx      # 演奏模式 / MP4 录制 / PDF 排版打印
      styles/
        workbench.css               # 桌面工作台专属布局、面板、滚动、弹窗、打印样式（基于主题 CSS 变量）
```

## 3. 后端模块化拆分 (`scripts/studio/`)

保留 `scripts/omr_studio.py` 作为主入口与测试兼容层（公开 `app`、`ROOT`、`CODE_ROOT`、`DRUMS`、`CPB` 及既有函数名，支持测试 `monkeypatch`），将内部高内聚逻辑拆分至：
- `scripts/studio/__init__.py`
- `scripts/studio/fetch.py`：视频平台判断、SnapAny/yt-dlp/Bilibili 直连下载与抓取
- `scripts/studio/notation_data.py`：连音 `tuplets`、力度 `dynamics`、换行断点 `system_breaks` 的规范化与序列化
- `scripts/studio/web_assets.py`：生产静态资源（`build/web/index.html` 与 `/assets/*`）托管与缓存头控制，若 `build/web` 缺失则返回清晰提示或兼容回退

`scripts/desktop_api.py` 继续负责 `/api/document`、`/api/convert`、`/api/ai/analyze`、`/api/ai/import`，且移除对旧版 `desktop-theme.css`/`desktop-ui.js` 的强依赖（保留兼容路由以免旧脚本 404）。

## 4. 本地开发 HMR 与生产构建

- **`npm run dev`** (`tools/dev.mjs`)：
  1. 确保 `build/score-parser.cjs`、`build/modern-gp.cjs`、`build/bravura.js` 已构建。
  2. 分配空闲 `DRUMAIO_DEV_BACKEND_PORT`。
  3. 启动 Vite dev server（配置 `/api` 代理到 `http://127.0.0.1:${backendPort}`，保留所有请求头包括 `X-Drumaio-Session`）。
  4. 启动 `electron .`，注入 `DRUMAIO_DEV_URL` 与 `DRUMAIO_DEV_BACKEND_PORT`。
  5. 任一子进程退出时干净关闭另一方。
- **`npm run build`** (`tools/build.mjs`)：
  1. `esbuild` 打包 `score-parser.cjs` 与 `modern-gp.cjs`，复制 `vexflow.js` 与 `bravura.js`。
  2. `tsc --noEmit` 类型校验 `web/`。
  3. `vite build` 输出至 `build/web/`。
- **`npm run dist`** (`tools/dist.mjs`)：自动调用 `tools/build.mjs` + `prepare-runtime.mjs` + `electron-builder`，`extraResources` 已包含 `build/**/*`，无需额外拷贝规则。
