# Tasks: ux-overhaul

## A. 设计系统基座

- [x] A1 ui/theme.css：完整设计令牌（色彩/间距/圆角/阴影/字号/动效/焦点）深浅双主题
- [x] A2 ui/icons.tsx：24 网格线形图标集 + DrumIcon 鼓件几何图标（Apple 风格）
- [x] A3 ui/primitives.tsx：Button/IconButton/Segmented/Badge/Field/EmptyState/Kbd/Spinner
- [x] A4 ui/overlays.tsx：Menu/Modal/ToastProvider + useToast
- [x] A5 ui/panels.tsx：Rail/Panel/StatusBar
- [x] A6 组件行为测试（RTL：Menu 外点关闭、Toast 自动消失、IconButton tooltip）

## B. 应用壳

- [x] B1 左侧导航 Rail 替代顶部 tab；标题栏（文档名/保存态）
- [x] B2 Toast 系统接入（替换 saved-toast / window.alert）
- [x] B3 onboarding 精修（图标示意 + 末步动作按钮）

## C. 曲库

- [x] C1 LibraryView 独立组件：卡片/列表双视图 + 搜索过滤
- [x] C2 行操作 hover 显现；删除走确认 Modal；主操作区（新建/导入）

## D. 编辑器

- [x] D1 三栏工作区（Palette / 谱面 / 结构面板）
- [x] D2 图标化分组工具条（时值 Segmented、技法开关、结构、历史、导出菜单）+ 快捷键 tooltip
- [x] D3 鼓件 Palette（点选=切换当前输入乐器，等同字母键）
- [x] D4 状态栏强化（光标位置/当前鼓件/快捷键提示）
- [x] D5 键盘流行为零变化（现有测试锁死）

## E. 排练

- [x] E1 走带中心条（播放/暂停/停止 + 进度条 + 时间码 + 小节指示）

## F. 导入 + 设置

- [x] F1 导入拖放区（合法类型引导）+ AI 卡片化 + 候选卡片强化
- [x] F2 设置分组卡片（外观/许可/迁移）

## G. 终验

- [x] G1 全测试栈绿 + typecheck
- [x] G2 npm run dist + smoke 打包 E2E
- [x] G3 verification.md（原则落地对照 + 自审记录）
