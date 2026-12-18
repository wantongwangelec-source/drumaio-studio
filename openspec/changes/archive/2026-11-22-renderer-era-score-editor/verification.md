# Verification

## 已验证（2026-11-08，自审通过后）

- `bun run typecheck`：0 错误。
- `bun run test:core`：17 文件 / **211 测试全绿**（新增 editor 25 例）。
- `npm test`：88 个 JS 测试通过；`pytest`：96 通过（零回归）。

## 自审记录（发现并已修复）

1. **keymap 运算符优先级 bug**：`drumKey && !cursor.instrumentId || drumKey` 恒等于 `!!drumKey`（&& 优先于 ||）——简化为 `if (drumKey)`。
2. **结构性命令后的容量失效**：setMeter/removeBars 改变拍号语义后，受影响小节的旧休止层与新容量不符——新增 `rebuildAll()`（全部小节按"音符时刻重建"），在结构命令后统一调用。
3. **setMeter 冗余变更点**：逆命令恢复同拍号后残留无意义变更点——统一清理"与前段相同拍号的变更点"（修改与新增共用同一逻辑）。
4. **removeBars 逆命令不可表达**：快照撤销（EditorSession）对结构操作恒正确；applyCommand 对 removeBars 返回无 inverse，文档如实标注。
5. 测试期望按链式时值语义修正（插入音符占满到下一事件/小节末，而非固定 1/2）。

## 规范场景对照

- 命令层：insertNote/removeEvent/setVelocity/toggleArticulation/setSticking/setTechnique/addBar/removeBars/setMeter/setTempo/setRepeat/setVolta/setMeta 全部有正向+拒绝+逆命令测试 ✓
- 容量恒合法：插入/删除/变拍号/删小节后 validateScoreDocument 全通过 ✓
- 非法操作拒绝且文档不变：越界插入/未知乐器/未知技法/删全部小节 ✓
- 撤销栈：apply/undo/redo 全程可逆（含删小节）、失败不改状态、新命令清空 redo ✓
- 光标状态机：时值推进跨小节、事件跳转、量化吸附 ✓
- 键盘流：时值键/鼓件键/技法键/端到端会话应用 ✓
- 命中编辑：nearestRegion 最近命中/半径外 null ✓（渲染侧 hit regions 已在 P2 输出）
- 剪贴板：复制→粘贴音符恒等、带拍号片段写入 meterMap ✓

## 如实记录

- keymap 中 `g`/`a` 键同时切换"插入状态"与"对光标处音符发 toggle 命令"——MVP 行为，UI 集成（P6）时按交互反馈调整。
- 剪贴板仅支持小节级整段替换粘贴，未做部分小节/多选粘贴（打磨项）。
- 光标推进到小节末（q == barDuration）时为 UI 边界态，插入前需归位（P6 处理）。
