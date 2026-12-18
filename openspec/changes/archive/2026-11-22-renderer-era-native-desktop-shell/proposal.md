# Proposal: native-desktop-shell

## 背景

ux-overhaul 之后的界面是"Photoshop 式 Web 应用壳"：左侧图标 Rail 导航 + 页面内标题栏（品牌、主题按钮、语言下拉）。桌面用户预期的是原生应用范式：**功能在系统菜单栏，视图切换用加速键，窗口标题显示文档**。本 change 去掉 Web 壳，改为原生桌面骨架。

## 设计

### 1. 系统菜单栏（desktop/menu.cjs，主进程构建，双语文案）

- **File**：New（Ctrl+N）/ Open…（Ctrl+O）/ Import…/ Save（Ctrl+S）/ Export 子菜单（DMO/MusicXML/MIDI）/ Close Tab（Ctrl+W）
- **Edit**：Undo（Ctrl+Z）/ Redo（Ctrl+Y）
- **View**：Library（Ctrl+1）/ Editor（Ctrl+2）/ Rehearse（Ctrl+3）/ Import（Ctrl+4）/ Settings（Ctrl+5）/ 分隔 / Theme（Dark/Light radio）/ Language（中文/English radio）
- **Go**：Score Palette/Structure 聚焦（保留位，空实现）
- **Window**：Minimize/Zoom/全平台分隔/Close
- **Help**：Onboarding、About（原生 dialog，含版本与许可态摘要）

- 菜单命令统一经 `menu-command` IPC 发到渲染进程（`webContents.send`），渲染端 `useMenuCommands` 订阅执行；**菜单不禁用**——不可用命令（无文档时 Save/Export/Undo）由渲染端 toast 提示，避免主进程维护 UI 状态镜像
- 语言切换时重建菜单（渲染端 `menu-rebuild` 通知，主进程带状态重建 radio 勾选）
- macOS 保留 app 菜单（about/preferences/quit 原生项）+ `hiddenInset` 标题栏；Windows/Linux 用系统菜单栏

### 2. 去 Web 壳（renderer）

- 删除左侧 Rail 导航与页面内标题栏（品牌/主题按钮/语言下拉）
- 视图切换：系统菜单 + Ctrl+1..5 + 应用内快捷（LibraryView 卡片点击即编辑）
- 文档名与保存态显示在**窗口标题**（`document.title` → Electron `window.setTitle` 自动同步）："name — Drumaio Studio" / dirty 加 "●"
- 编辑器工具条移除 保存/导出/打印（文件操作全部上移菜单），保留输入类工具；状态栏保留

### 3. 关闭保护

- 菜单 Close Tab / app 退出（before-quit）时若有未保存更改：渲染端拦截命令弹应用内确认（Save/Discard/Cancel）
- 主进程 `close-requested` 抑制默认关闭，转发渲染端

### 4. 桌面密度（styles.css）

- 工具条 34px、面板标题 11px 大写、状态栏 26px、去圆角卡片化标题栏风格（面板保留小圆角）
- 光标 default（Web 的 pointer 换成桌面惯例：按钮 pointer 仅用于主操作，列表行 default）

## 行为兼容约束

- views.test.tsx 现有断言（rail-import 等）改为菜单命令注入测试（`emitMenuCommand`）；键盘编辑流零变化
- `npm run build`、`npm test`、`typecheck` 全绿；打包 smoke（DRUMAIO_SMOKE_EXIT）路径不变

## 影响

- desktop/main.cjs（菜单构建 + IPC）、renderer App.tsx（壳简化 + 命令路由）、styles.css、i18n.ts（菜单文案）
- 无核心模型/持久化改动
