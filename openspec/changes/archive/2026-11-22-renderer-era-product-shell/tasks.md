## 1. 渲染器脚手架

- [x] 1.1 Vite + React + TS（renderer/，构建到 build/renderer）
- [x] 1.2 框架化双语（zh/en 字典 + t() + 安全 localStorage 包装）
- [x] 1.3 设计令牌样式（深/浅主题、品牌紫、打印样式表）

## 2. 视图（RTL 测试）

- [x] 2.1 曲库视图：列表/新建/打开/删除/导入文件
- [x] 2.2 编辑器视图：P2 渲染 + P3 键盘流 + 光标叠加 + 工具栏 + 保存
- [x] 2.3 排练视图：P4 走带 + 游标同步 + 采样/BGM 接线
- [x] 2.4 导入视图：文件导入 + AI 配置/分析/候选复核 + 能力门控
- [x] 2.5 设置视图：语言切换

## 3. Electron 接线

- [x] 3.1 渲染器优先模式（构建产物检测、直载、冒烟握手）
- [x] 3.2 曲库/对话框 IPC（userData/library/*.dmo，原子写、名称校验）
- [x] 3.3 AI 代理（密钥主进程持有，渲染进程不接触）
- [x] 3.4 识别懒启动（recognition-start IPC，复用 boot 内部）
- [x] 3.5 构建接线（build.mjs → vite；electron-builder files）

## 4. 验证

- [x] 4.1 全测试栈通过（Vitest + node --test + pytest）
- [x] 4.2 自审：浏览器安全拆分、空文档合法性、项目化测试环境、localStorage 包装、库实例脱节
