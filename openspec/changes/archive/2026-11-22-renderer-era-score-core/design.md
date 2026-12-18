# Design

## 实现期补充决策（2026-11-08）

- **链式时值语义**：声部内事件的时值按"下一事件位置 − 自身位置"链式推导（末事件到小节末），空隙由前一事件自然覆盖；显式休止只在前导、连音区域内部与区域结束后的空隙处补齐。这意味着"四分音符 + 二分休止"与"附点二分音符"在模型中同为两段链式时值——记谱级的休止重构留给排版阶段（P2），时序信息无损。
- **v1 连音的记谱比例**：`PatternTuplet` 只存 start/len/count，不含比例数。v1→v2 转换按 GP 标准比例推 `normal`（count=2 → 3（复拍子二连音 2:3），其余 2^⌈log2(count/2)⌉：3→2、5→4、7→4、9→8…）。成员时值合计恒等于组时值（区域内部空槽补带连音引用的休止），保证 v2→网格可逆。
- **alphaTab 模型事实**（1.8.4，实测）：打击乐 GM 键在 `note.percussionArticulation`（>0 时权威；否则查 `staff.percussionArticulations` 的 element/variation → outputMidiValue）；力度是 `beat.dynamics`（DynamicValue 枚举索引 0-7 → 15/31/47/64/80/96/112/127，扩展档收敛到 10/127）；重音在 `note.accentuated`（1=accent、2=heavy）；ghost 在 `note.isGhost`；tempo 在 `masterBar.tempoAutomation`（ratioPosition 支持小节内速度）；`repeatCount` 为 GP 约定的**额外**遍数 → 模型存总遍数（+1）；`alternateEndings` 归一化 number|number[] → volta numbers。
- **MIDI 导入**：@tonejs/midi 解析；channel 9（或 instrument.percussion）为打击乐轨，多轨合并；拍号/速度元缺失按 4/4 @120 兜底；未知 GM 音高建 `gm-N` 独立乐器实例（不丢弃）；`ticks/ppq → 精确 quarter`。
- **v1 performance overlay 双轨保留**：isV1 overlay 事件并入模型的同时，原 overlay JSON 逐字存入 `attachments.performance`（证据层）；未来版本 overlay 不解释、仅附件保留并出警告。派生器对 `attachments.performance` 透传（`legacy.performance`），对并入模型的 overlay 击打按普通事件处理（无行映射即结构化报错，符合"不静默"原则）。
- **测试夹具**：`tests/fixtures/drum_fixture.gp5`（pyguitarpro 生成）与 `tests/fixtures/drum_fixture.mid`（mido 生成）为提交入库的真实格式样本，生成脚本随夹具提交。

## 时间模型

`Rational = { n: number, d: number }`，正整数、约简、`d > 0`；JSON 序列化沿用 performance overlay 的 `q` 约定（约简分数字符串，如 `"1/3"`、`"0/1"`）。事件路径禁止浮点：连音时值（如三连音八分 = `1/3`）天然精确。实现提供 `add/mul/cmp/gt0/toTicks(ppq)`；以 2^53 为上界的整数运算对现实谱面规模足够，校验层同时沿用 performance overlay 的有界限制（定义/事件数、JSON 深度、UTF-8 负载）。

## 结构

```
ScoreDocument
├── meta: title / artist / transcriber / provenance（OMR|ADT|AI|file）/ notes
├── tracks: Track[]                    // 模型支持多轨；MVP 校验层允许单打击乐轨
│   ├── kit: InstrumentKit
│   │   └── instruments: [{ id, name, midiNote, staffPosition, notehead,
│   │                       techniques: [{ id, name, ...attrs }] }]   // 同音高多实例合法
│   └── bars: Bar[]
│       ├── pickup?: boolean           // 弱起小节：时值短于拍号，绘制细节归渲染层
│       └── voices: Voice[]            // MVP 单声部；声部时值合计必须等于小节时值
│           └── events: Event[]
│               ├── NoteEvent: instrumentId, duration, tupletRef?, grace?,
│               │             articulations(ghost/accent 变体/flam/drag/rimshot/
│               │             rimclick/choke/roll/hhPedal), velocity(0-127),
│               │             sticking(L/R)?
│               └── RestEvent: duration
├── maps: meterMap[{ barIndex, beats, beatUnit }]（bar 0 必有初值）,
│        tempoMap[{ bar, q, bpm }], rehearsalMarks[]
├── structure: repeats[{ startBar, endBar, repeatCount }],
│             voltas[{ startBar, endBar, numbers }],
│             navigation[{ type: dc|dscal|coda|segno, bar }]   // 事实层，不展开
├── annotations: writtenDynamics[{ track, bar, q, value }],
│               hairpins[{ track, from:{bar,q}, to:{bar,q}, kind: cresc|dim }]
└── attachments: bgm（沿用 base64 内嵌）/ sourceEvidence（OMR 截图、ADT 工作目录引用）
```

决策要点：

- **连音**存精确时值 + `tupletRef`（`{ groupId, actual, normal, level }`）供排版画括号；模型天然支持嵌套，渲染层可先限制深度。
- **倚音**为 `grace` 标记的零时值事件，计入声部顺序但不占小节容量。
- **反复**仅收录简单反复与跳房子；`expandWrittenOrder()` 输出书写顺序小节序列。D.C./D.S. 按 v1 原则作为事实层保留 + 导入警告，展开留给后续阶段。
- **踩镲脚踏**建模为 HH 乐器实例上的 `hhPedal` 技法（与 GP 的 Pedal Hi-Hat 对齐），不是独立鼓件行。

## DMO v2 容器

```json
// manifest.json
{"format":"drumaio","version":2,"kind":"score","score":"score.json"}
```

- `score.json`：模型序列化。沿袭 performance overlay 的全部约定：稳定 ID、引用必须可解析、未知字段不透明保留、校验先于提交、有界限制。
- 可选 `pattern.json`：由派生器生成的网格缓存，附生成器版本号；读者必须视其为缓存（过期即弃用重算），正本永远是 `score.json`。
- 可选 `studio.json` / 附件：沿用 v1 语义。
- 读取：v2 → 模型；v1 / 无 manifest ZIP / JSON → 转换为 v2 模型（unrepresentable 信息明确拒绝或带警告保留，与现行转换原则一致）。写入：一律 v2，临时文件原子替换。未知 major version 拒绝导入。
- `dmo-document` 规范补 v2 清单条目；DMO-FORMAT.md 增加 "version 2" 章节。

## 格式导入到模型

复用 `tools/score-parser.cjs`（alphaTab）的事件/tick 输出，新增 TS 适配层 tick → Rational（`q / ppq`），节拍变化、反复、力度（velocity 阈值语义与现 patternBuilder 一致：≥0.9 → accent，≤0.2 → ghost）、GM 鼓位 → 套内乐器实例映射（未知鼓位建独立实例，不丢弃）。自研 GP2 路径同样喂给适配层。无法映射的技法/结构 → warnings，不静默丢弃。模型直出的导出（GP/MusicXML/MIDI）不在本 change。

## score → grid 派生器

确定性函数 `deriveGrid(score): { pattern } | { errors }`：

- 单打击乐轨、乐器实例按 GM 音高映射回固定 10 行（无对应行的实例 → error）；
- 事件落在 16 分格语义可表示范围内（≤2 击/格 × accent/ghost 轴）→ CellState；连音需满足 `barTuplets` 可表示性（16 分边界、覆盖区底层为空）；
- 连续力度/同格混合动态 → error（与现行"拒绝而非近似"一致）；
- 结果是全量转换或结构化错误列表，绝无部分静默降级。派生器同时是 v1 兼容回写的验证器（v2 → v1 语义的有界通道）。

## 工程接入

- `src/core/{rational,model,kit,persistence,import,grid}/index.ts`，TS strict，禁 `any`；Vitest 与源文件同目录（`*.test.ts`），覆盖率 ≥ 80%（rational/model/persistence/grid）。
- `tools/test.mjs` 串接 Vitest；CI（release.yml 的 npm test 步骤）自动生效。
- 包管理沿用 npm（CI），本地可用 bun 驱动。

## 风险与迁移

- **双格式期**：v2 写入、v1 只读。移动端仍读 `pattern.json` 缓存——派生器是两端一致性的唯一裁判。
- **旧 app 行为零变化**：本 change 不触碰 Python 与旧 UI；`score.json` 出现后，旧读者必须继续按 v1 manifest 读取（旧库文档不受影响，只有新保存才产生 v2）。
- **非目标**：UI、渲染、回放、编辑命令、模型直出导出、Python 改动。每一项都归后续 change，避免 change 失焦。
