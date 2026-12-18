# Verification: native-desktop-shell

## 自验记录（2026-11-22）

| 验证项 | 结果 |
|---|---|
| `npm run typecheck` | ✅ 0 错误 |
| `npx vitest run` | ✅ 26 files / 336 tests（新增：菜单命令路由 4 + 关闭保护 4 + 导出命令迁移 1） |
| `node --test`（tools/test.mjs） | ✅ 101 tests（含 tests/menu.test.mjs 7 项菜单模板断言） |
| `npm run build` | ✅ |
| Electron 冒烟（DRUMAIO_SMOKE_EXIT + 临时 DRUMAIO_DATA_DIR） | ✅ `{version:0.3.0, title:"Drumaio Studio", mode:renderer, packaged:false}` |

## 原生化对照

| Web 风（旧） | 原生桌面（新） |
|---|---|
| 左侧 Rail 图标导航 | 系统菜单栏 View（Ctrl+1..5） |
| 页面内标题栏（品牌 + 主题按钮 + 语言下拉） | 删除；主题/语言在 View 菜单（radio + 持久化 + 菜单重建） |
| 文档名显示在页面标题栏 | 窗口标题（document.title 自动同步 Electron 窗口）：`name — Drumaio Studio`，dirty 加 `●` |
| 编辑器工具条 保存/导出/打印按钮 | File 菜单（Ctrl+S / Ctrl+Shift+E 子菜单）；打印随页面按钮一并移除（谱面打印后续可加回 File→Print） |
| 关闭无保护 | 菜单 Close Tab 与窗口 close 均经三按钮确认（保存并关/不保存/取消） |
| about:blank 级关于信息 | Help→About 原生 dialog |

## 安全约束保持

- 菜单命令经 `webContents.send` 单向进渲染端；渲染端 → 主进程仅 `menu-state-sync` / `window-close` / `about-show` 三个 invoke，均过 `trusted()` 校验
- 主进程不镜像 UI 状态（dirty/undo 栈），不可用命令由渲染端 toast（"没有打开的鼓谱"），菜单保持可点
- preload 新增 4 个桥方法，contextIsolation/sandbox 不变

## 已知取舍

- View→Go（Palette/Structure 聚焦）在 proposal 中标注"保留位"，本次未实现（面板本身常驻可见）
- 打印（window.print）从工具条移除后暂无菜单项；谱面导出 PDF 可经 MusicXML 外部工具，后续 change 补 File→Print
- macOS `hiddenInset` 标题栏仅样式接线，未在 mac 实机验证（按规则如实报告：Windows 本机验证，mac 未验）
