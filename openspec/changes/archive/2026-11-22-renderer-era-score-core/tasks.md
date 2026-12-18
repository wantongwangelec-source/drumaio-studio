## 1. 工程接入

- [x] 1.1 `src/core/` 脚手架：tsconfig strict、Vitest 接入 `tools/test.mjs`（先写一个失败测试，再接通）
- [x] 1.2 CI 验证：本地跑通 `npm test` 覆盖 Vitest + node --test + pytest 三栈

## 2. Rational 时间库（TDD）

- [x] 2.1 Rational 类型与 `add/mul/cmp/sub/gt0/norm` 纯函数测试（含约简、溢出边界、非法分母）
- [x] 2.2 `q` 序列化/反序列化（约简分数字符串，沿袭 performance overlay 约定）
- [x] 2.3 `toTicks(ppq)` 与 tick → Rational 转换测试

## 3. 模型与校验（TDD）

- [x] 3.1 Score/Track/Bar/Voice/Event 类型与构造器测试
- [x] 3.2 校验：声部时值合计 = 小节时值（弱起除外）、倚音零时值、ID 唯一且引用可解析、有界限制（沿袭 performance overlay 上限）
- [x] 3.3 拍号图/速度图语义（bar 0 初拍号必填、变更落在小节边界、tempo 锚点 `{bar, q}`）
- [x] 3.4 反复/跳房子 `expandWrittenOrder()` 测试（嵌套反复、 volta 取尾规则、D.C./D.S. 仅保留事实层并出警告）

## 4. 鼓件套（TDD）

- [x] 4.1 默认 GM 鼓套 + 谱表线位/notehead 映射测试（印刷阶梯沿用 OMR print ladder 实测值）
- [x] 4.2 同音高多实例、`hhPedal` 技法建模测试

## 5. DMO v2 持久化（TDD）

- [x] 5.1 v2 manifest + score.json 读写、临时文件原子替换、有界校验测试
- [x] 5.2 未知 major version 拒绝、未知字段不透明保留测试
- [x] 5.3 v1 DMO / 历史 ZIP / JSON → v2 模型转换测试（含 barTuplets、dynamics、bgm、studio.json、performance overlay 事件并入模型）
- [x] 5.4 `pattern.json` 缓存语义：过期缓存忽略重算、正本始终 score.json

## 6. 格式导入到模型（TDD）

- [x] 6.1 alphaTab 桥事件 → 模型适配层（tick→Rational、拍号/反复/力度映射）测试
- [x] 6.2 GP3-8 / MusicXML / MIDI 真实样本导入 → 模型往返断言（沿用现有格式 fixtures）
- [x] 6.3 未知鼓位建实例不丢弃、无法映射技法出 warnings 测试

## 7. 网格派生器（TDD）

- [x] 7.1 可表示谱面 → Pattern 全量转换测试（CellState 轴、barTuplets 约束、力度阈值）
- [x] 7.2 不可表示谱面 → 结构化错误（中途变拍号、越界连音、同格混合动态、无对应行实例）测试
- [x] 7.3 与现有 `src/utils/scoreImport/patternBuilder` 语义对齐的回归 fixtures

## 8. 文档与验证

- [x] 8.1 DMO-FORMAT.md 增加 version 2 章节；`dmo-document` 规范补 v2 条目
- [x] 8.2 coverage ≥ 80%（rational/model/persistence/grid）+ 全栈测试通过
- [x] 8.3 与规范对齐检查：本 change 未触碰 Python 与旧 UI 行为
