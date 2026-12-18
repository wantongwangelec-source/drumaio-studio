# Proposal: practice-workbench

## 背景

drumaio-desktop 的编辑器是「文档式五线谱 + 键盘流」，而同源的 drummer 项目主操作是「网格打击垫 + 常驻走带练习」。用户反馈后者的主操作体验更好。本 change 把 drummer 的两个核心工作流带进桌面版编辑器：**网格打击垫编辑**与**编辑页常驻走带**，曲库仍为启动页（用户选择）。

## 设计

### 1. 网格打击垫编辑模式（EditorView）

- 编辑器视图顶部加「谱面 / 网格」模式切换（Segmented，记忆到 localStorage `drumaio.editorMode`）
- 网格沿用 drummer 的数据模型：每小节 beats×4 细分（16 分格），行 = 鼓件（沿用 kit 顺序），点击 cell 切换 on/off
- cell 写入走现有 `EditorSession.apply` 命令层（`toggleNote` 等价命令），可撤销、与五线谱视图双向同步（同一 doc）
- 播放中网格列高亮（游标列 = 当前 q），对齐 drummer 的 currentBeat 反馈
- 长按/右键 cell：ghost / accent 循环（沿用 drummer cycleThirtySecond 的位置语义，映射到现有 articulation）

### 2. 编辑页常驻走带（Transport）

- 编辑器底部（状态栏上方）常驻走带条：播放/暂停/停止 + BPM 显示与调节 + 拍号 + 变速（x1 x0.9 x0.8 x0.75 x0.5 x0.25）+ 循环开关
- 复用 RehearseView 的播放引擎（buildSchedule + Transport + AudioContext 采样），抽成 `useTransport` hook 双视图共用
- 编辑页播放时谱面游标与网格列高亮跟随；五线谱视图滚动跟随（可后续增强）
- 原 RehearseView 保留（大谱面排练场景），编辑页走带是快速试听

### 3. 行为约束

- 键盘流零变化（现有测试锁死）
- 网格模式与谱面模式共享 undo 栈（同一 EditorSession）
- 走带状态不持久化（切谱/切视图即停）

## 影响

- EditorView 拆分：GridView（新）、ScoreView（现有渲染）、TransportBar（新，共用 hook）
- RehearseView 改用共用 useTransport
- 测试：网格 cell 编辑走命令层、模式切换持久化、走带条渲染与播放态
