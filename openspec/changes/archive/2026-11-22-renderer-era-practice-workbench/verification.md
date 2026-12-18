# Verification: practice-workbench

## 自验记录（2026-11-22）

| 验证项 | 结果 |
|---|---|
| `npm run typecheck` | ✅ 0 错误 |
| `npx vitest run` | ✅ 26 files / 340 tests（新增 4：网格编辑命令流、右键技法、走带条渲染、模式持久化） |
| `node --test` | ✅ 101 tests |
| `npm run build` | ✅ |
| dev HMR 推送 | 窗口开着，改动经 Vite 热更（待用户人工试奏确认） |

## drummer 主操作迁移对照

| drummer 行为 | 落地 |
|---|---|
| 网格打击垫：点击 cell 敲鼓 | GridView（行=鼓件×列=16 分格），点击 on/off，与五线谱同 doc 双向同步 |
| cell 技法循环 | 右键循环 空→ghost→accent→normal（drummer cycleThirtySecond 同位语义） |
| 编辑页常驻播放 | TransportBar（编辑器底部）：播放/暂停/停止/进度拖拽/时间码/当前小节 |
| 变速练习（x0.9…x0.25） | 走带条 ×rate 下拉（BPM 缩放视图克隆实现，原文档不动） |
| 播放位置反馈 | 网格当前列高亮（ScheduleHit 新增可选 q）；状态栏小节跟随 |

## 约束保持

- 键盘流零变化（现有 keymap 测试未动、全绿）
- 网格与谱面共享 EditorSession → 同一 undo 栈
- 编辑（doc 变化）自动停止走带，避免调度与新谱面不一致
- RehearseView 未动（BGM 混音是其独有逻辑；统一进 useTransport 留待后续 change）

## 已知取舍

- 变速切换会停止播放回到 0（重算调度后由用户重新播放；drummer 是连续变速，后续可增强）
- 网格按 16 分格展示；三连音/32 分等有理细分在网格中显示为最近 16 分格的 on 状态（编辑请在谱面/键盘流）——遵循 DMO 不舍入原则：网格只是视图，不改数据
