# Change: 编辑器引擎 —— GP 式命令层、撤销栈、光标与命中编辑

## Why

Score Core（P1）提供模型、记谱引擎（P2）提供排版与命中区域，但还没有编辑能力。专业编辑器的核心是命令化的文档变换（可撤销/重做）、光标状态机、键盘流与点谱面命中编辑。此为 [docs/PROGRAM.md](../../../docs/PROGRAM.md) 阶段 P3。

## What Changes

- 新增 `src/editor/`（TS，纯引擎无 UI）：
  - 命令层：InsertNote / RemoveEvent / SetVelocity / ToggleArticulation / SetSticking / SetTechnique / AddBar / RemoveBars / SetMeter / SetTempo / SetRepeat / SetVolta / SetMeta，每条命令产出逆命令；编辑后按"音符时刻重建声部"（复用 P1 buildVoice）保证声部容量恒合法，非法操作（越界/引用错误）原样拒绝并返回错误，不改文档；
  - 编辑会话：不可变快照（structuredClone）+ undo/redo 栈 + 命中上限；
  - 光标状态机：bar/q/instrument，按事件/小节移动、按时值推进（GP 数字键选时值 = 移动光标）；
  - 键盘映射：可配置鼓件字母键 + 时值数字键 + 技法键（鬼音/重音/滚奏/倚音）+ 导航键，产出命令流；
  - 命中编辑：P2 命中区域 → 最近符头定位 → 命令；
  - 小节级剪贴板：片段序列化/粘贴（含拍号与结构标注）。
- 明确不含：React UI（P6）、回放（P4）。

## Impact

- 影响的规范：新增 `score-editor` capability。
- 影响的代码：新增 `src/editor/` 与无头测试；不触碰 P1/P2 行为。
