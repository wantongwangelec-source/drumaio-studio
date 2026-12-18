# Verification

## 已验证（2026-11-08，自审通过后）

- `bun run typecheck`：0 错误。
- `bun run test:core`：18 文件 / **226 测试全绿**（新增 playback 15 例）。
- `npm test`：88 JS 测试通过；`pytest`：96 通过（零回归）。

## 自审记录（发现并已修复）

1. **重复小节起始秒覆盖（关键 bug）**：`barStartSec` 以 writtenBar 为键的 Map——反复展开后同小节多遍互相覆盖，导致第一遍整段时间错位（实测 16 击全部从 4s 起）。修复：span 按播放位置携带 `startSec`。此类"以业务键做 Map 键"的模式在展开类代码中必须警惕。
2. **测试的时间轴数学错误**：120 BPM 每小节（4 四分音符）= 2s，初版多处按 4s 断言——自审时重算修正。
3. **倚音钳位**：q0 的 flam 倚音 `max(0, −0.03)` 落 0s，与主音差为 0——测试改用 q1 验证真实偏移。

## 规范场景对照

- 纯调度器：120 BPM 基础节奏（0.5s/拍）✓；ghost ≤25 / accent ≥115 / heavy 127 ✓
- 滚奏密击：填充到下一同乐器击（2 拍 × 4 击 = 8 击，间隔 0.125s）✓
- 模型倚音：主音前 20ms 轻击 ✓；flam 30ms 前置 ✓
- 反复展开：repeat 段演奏两遍（4s 处第二遍）✓；变速（bar1 90 BPM：2s + 2/3s）✓
- loopRange：段循环 count 遍（播放序 [0,1,0,1,2] = 10s）✓
- 走带：play/tick 派发、pause 冻结/续播、seek 重置指针、曲末自动暂停 ✓
- 适配层纯参数：hitGain 感知曲线+技法乘子、bgmStartParams 正/负偏移 ✓
- 确定性：同输入恒等输出 ✓

## 如实记录

- 音频输出（AudioBuffer 调度、BGM 混音的实际发声）无法在 jsdom 验证——audioAdapter 只保留纯参数函数（gain/decay/bgm 参数），薄壳部分在 P6 真实浏览器人工核对。
- 小节内速度变化（tempoMap q≠0）按段首速度近似（调度粒度为小节），精确插值记录为打磨项。
- choke 的 decayScale=0.3 需采样引擎支持包络截断（P6 接入时核对采样尾音）。
