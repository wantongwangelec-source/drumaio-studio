## 1. 调度器（纯函数，TDD）

- [x] 1.1 速度图时间轴（播放顺序累计、同小节多遍独立起始秒）
- [x] 1.2 力度与技法语义（ghost/accent/heavy/roll/flam/drag/choke/模型倚音）
- [x] 1.3 反复展开接入与 loopRange 循环
- [x] 1.4 确定性断言

## 2. 走带状态机（无头，时钟注入）

- [x] 2.1 play/pause/stop/seek 与位置推导
- [x] 2.2 tick 时间窗派发与曲末自动暂停

## 3. 音频适配层（纯参数）

- [x] 3.1 hitGain/hitDecaySeconds 纯函数
- [x] 3.2 bgmStartParams 正负偏移混音参数

## 4. 验证

- [x] 4.1 全测试栈通过（Vitest + node --test + pytest）
- [x] 4.2 自审：重复小节起始秒覆盖 bug、时间轴数学、倚音钳位
