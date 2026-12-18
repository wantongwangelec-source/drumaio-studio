# Tasks: practice-workbench

## A. 走带引擎抽取（共用）

- [x] A1 hooks/useTransport.ts：buildSchedule + Transport + 采样加载 + 位置 state + 变速（BPM 缩放视图克隆）+ 编辑即停
- [x] A2 RehearseView 保留自有实现（含 BGM 混音逻辑，抽 hook 会丢 BGM；后续 change 再统一）
- [x] A3 测试：经 EditorView 集成覆盖（走带条渲染/变速选项）

## B. TransportBar 组件（编辑页常驻）

- [x] B1 ui/TransportBar.tsx：播放/暂停/停止 + 时间码 + 可点进度条 + 变速下拉 + 当前小节
- [x] B2 EditorView 底部接入（状态栏上方）；播放中网格列高亮（ScheduleHit 新增 q 字段）
- [x] B3 测试：走带条渲染断言

## C. 网格打击垫模式

- [x] C1 views/GridView.tsx：行 = kit 鼓件 × 列 = 每小节 16 分格；cell 点击 insertNote/removeEvent（走命令层）
- [x] C2 EditorView 顶部模式切换（谱面/网格 Segmented，localStorage `drumaio.editorMode` 记忆）
- [x] C3 播放中列高亮（grid-cell--now）
- [x] C4 cell 右键循环技法（空→ghost→accent→normal）
- [x] C5 测试：cell 编辑/undo/移除、右键技法、模式持久化

## D. 终验

- [x] D1 全栈绿：vitest 340 + node 101 + typecheck + build
- [ ] D2 dev 模式人工验证（窗口开着，HMR 已推送，待用户试）
- [x] D3 verification.md
