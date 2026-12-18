# Verification

## 已验证（2026-11-08，自审通过后）

- `bun run typecheck`：0 错误（含 renderer TSX、DOM 类型）。
- `bun run test:core`：20 文件 / **243 测试全绿**（新增 renderer 17 例：App 壳 3 + EditorView 键盘流 2 + ImportView 门控 1 + 既有 11）。
- `npm run build` 全链成功：esbuild 解析器 + **Vite 渲染器构建**（`build/renderer/index.html` 就位）→ 渲染器优先模式激活。
- `npm test`：88 JS 通过；`pytest`：96 通过（零回归——旧 Python 工作台路径原样保留为非渲染器模式回退）。

## 自审记录（发现并已修复）

1. **node:fs/node:crypto 混入浏览器包**：dmo.ts 的文件 IO 拆到 `dmoNode.ts`（渲染进程只用纯容器函数，序列化全在渲染进程）；candidate 的 UUID 改用 Web Crypto。Vite 构建从报错到通过。
2. **`createEmptyScore` 产出 0 小节的无效文档**：新建即校验失败、编辑器无内容可渲染、键盘插入越界——改为默认 1 小节全休止（GP 新文件惯例）；三处"从空推送"使用者（legacyImport/alphaTabAdapter/midiImport）显式清空默认小节。
3. **vitest 4 项目化环境**：.tsx 的 docblock 环境注释不生效（esbuild 转换剥离）——改用 `test.projects`（node 项目 + jsdom 项目按路径分配）；engraving render 测试归入 jsdom 项目并移除 pragma。
4. **bun/node 注入残缺 localStorage**（`--localstorage-file` 无路径告警，getItem 非函数）：i18n/App 的持久化改经 `webStorage.ts` 安全包装（try/catch 回落内存 Map）。
5. **library 模块与注入实例脱节**：App prop 注入的 api 与 library.ts 的全局 getApi() 各自为政——统一为全局注入（测试设 `globalThis.drumaio`），App 改用 getApi()。
6. jsdom 无 canvas 文本度量 → `canvasStub.ts`（measureText 线性宽）注入后，VexFlow 渲染冒烟与 MMRest 在 jsdom 全部可用（此前"依赖真实浏览器"的限制缩小到纯视觉核对）。

## 规范场景对照（proposal What Changes）

- Vite + React + TS 渲染器、渲染器优先模式主界面 ✓（构建产物就位，main.cjs 检测后直载）
- 库视图（列表/新建/打开/删除/导入文件）✓ RTL
- 编辑器视图（P2 渲染 + P3 keymap/session + 光标叠加 + 时值/技法/小节/撤销工具栏 + 保存）✓ RTL（键盘流端到端、撤销/重做按钮态）
- 排练视图（P4 走带 + 游标同步 + Web Audio 采样调度 + BGM 混音参数接线）✓ 组件挂载
- 导入视图（文件导入 + AI 配置/分析/候选复核 + 能力门控降级提示）✓ RTL
- 框架化双语（zh/en 字典 + t() + 语言切换 RTL）✓
- 设计令牌样式（深/浅主题切换、品牌紫、打印样式表）✓
- Electron 渲染器优先模式（构建产物检测、库/对话框/AI 代理/识别懒启动 IPC、冒烟握手 `[data-ready]`）✓ 代码就位
- Python 懒启动：渲染器模式不再启动即拉起 Python，`recognition-start` IPC 按需触发（复用原 boot 内部）✓

## 如实记录

- Electron 集成（main.cjs 渲染器模式、IPC、懒启动）为代码级验证 + 既有单元测试护航；**打包后的真实 E2E**（smoke-package 走新握手）需跑一次 `npm run dist`——本机未执行打包（时间与体积），CI/发布前必须验证，冒烟断言已改为接受 `mode:"renderer"` 结果。
- 演奏视图的采样加载依赖 `assets/sounds/*.mp3` 打包位置（渲染器模式下相对路径 `../assets/sounds`），P6 收尾的打包冒烟需核对资源复制。
- AI 分析代理的视觉模型输出质量属既有 tracked limitation（候选 + 人工复核原则不变）。
- 库存储迁移：旧 Python 库（userData 下的旧格式）与新 `library/*.dmo` 并存，导入入口可读旧 ZIP/DMO（P1 兼容路径），未做自动迁移（记录为迁移说明）。
