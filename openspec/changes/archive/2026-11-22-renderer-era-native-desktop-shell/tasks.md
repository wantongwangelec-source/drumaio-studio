# Tasks: native-desktop-shell

## A. 菜单基础设施（测试先行）

- [x] A1 desktop/menu.cjs：双语菜单模板构建 `buildApplicationMenu({ language, platform, theme })`，命令 id 常量导出
- [x] A2 tests/menu.test.mjs：模板结构断言（File/Edit/View/Window/Help 顶层、加速键、radio 勾选、mac app 菜单角色）
- [x] A3 main.cjs：`Menu.setApplicationMenu` 接线 + `menu-command` 发送 + `menu-state-sync` 重建 + close 抑制（close 事件 → app-close-requested）
- [x] A4 preload.cjs：`onMenuCommand(cb)` 订阅 + `menuStateSync` / `windowClose` / `showAbout`

## B. 渲染端命令路由

- [x] B1 renderer menuCommands.ts：`useMenuCommands(handlers)` 订阅 + 测试桩 `emitMenuCommand(id)`（CustomEvent）
- [x] B2 App.tsx：命令路由（new/open/import/save/export-*/close/undo/redo/view-*/theme/language/onboarding/about）；去 Rail/标题栏；窗口标题（document.title）同步文档名+dirty
- [x] B3 EditorView：`onAbilities` 注册 exportAs/save/undo/redo 到 App 层；工具条去掉 保存/导出/打印
- [x] B4 i18n.ts：关闭保护文案 key（closePromptTitle 等）

## C. 桌面视觉密度

- [x] C1 styles.css：删 ui-rail/app-titlebar/titlebar-btn/lang-select 样式；工具条 34px、状态栏 24px；打印样式同步清理
- [x] C2 panels.tsx：Rail 组件删除（components.test.tsx 删 Rail 用例）；body cursor: default

## D. 关闭保护

- [x] D1 dirty 时菜单 Close Tab / 窗口 close → 三按钮确认（保存并关 / 不保存 / 取消；Modal 增加 extraLabel）
- [x] D2 主进程 window close 事件同路径（app-close-requested → 渲染端确认 → window-close 放行）

## E. 终验

- [x] E1 views.test.tsx 迁移：rail-* → emitMenuCommand；新增 菜单命令路由 / 窗口标题 / 主题持久化 / 关闭保护×4 用例
- [x] E2 全栈绿：vitest 336 + node 101 + typecheck + npm run build
- [x] E3 verification.md + 临时目录 Electron 冒烟（smoke-passed.json）
