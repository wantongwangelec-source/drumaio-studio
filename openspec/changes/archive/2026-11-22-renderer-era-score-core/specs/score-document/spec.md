## ADDED Requirements

### Requirement: 精确时间模型

Score Document 的事件时间与时值 SHALL 使用精确有理数（约简分数，序列化为 `q` 字符串，沿袭 performance overlay 约定），SHALL NOT 在模型、持久化或派生路径上使用浮点近似或静默取整。

#### Scenario: 连音时值精确往返

- **GIVEN** 一个含三连音八分音符（时值 `1/3`）的小节
- **WHEN** 序列化为 DMO v2 再读回
- **THEN** 事件时值仍为 `1/3`，与原模型严格相等

### Requirement: 乐谱结构

模型 SHALL 以 Score → Track → Bar → Voice → Event 组织，支持拍号图（小节边界变更、bar 0 必有初值）、弱起小节、速度图（锚点 `{bar, q}`）与多轨结构；MVP 校验层 SHALL 限定单打击乐轨。每个声部的时值合计 SHALL 等于所在小节时值（弱起小节除外），空隙以显式休止补足。

#### Scenario: 中途变拍号成立

- **GIVEN** bar 0 为 4/4、bar 4 变为 7/8
- **WHEN** 校验模型
- **THEN** 校验通过，各小节按其生效拍号的时值核对声部容量

#### Scenario: 声部容量不合法被拒绝

- **GIVEN** 4/4 小节内声部时值合计为 3/1
- **WHEN** 运行校验
- **THEN** 返回结构化错误，指明小节号与声部

### Requirement: 鼓件套与乐器实例

乐器套 SHALL 由带稳定 ID 的乐器实例构成（MIDI 音高、谱表位置、符头类型、技法表）；同音高多实例 SHALL 合法；踩镲脚踏 SHALL 表示为乐器技法而非独立鼓件行。引用 SHALL 必须可解析。

#### Scenario: 同音高双镲片保留为两个实例

- **GIVEN** 两个 Crash 实例共享同一 MIDI 音高
- **WHEN** 序列化往返
- **THEN** 两个实例以各自 ID 保留，互不合并

### Requirement: 音符表现力

音符事件 SHALL 支持技法（ghost、accent 变体、flam、drag、rimshot、rimclick、choke、roll、hhPedal）、逐音符 velocity（0-127）、符杆手（L/R）与倚音（零时值、不占小节容量）；乐谱级 SHALL 支持书写力度记号与渐变线（cresc/dim，锚定 `{bar, q}` 区间）。

#### Scenario: 倚音不占容量

- **GIVEN** 4/4 声部内含一个倚音 + 若干合计恰为 4/1 的常规音符
- **WHEN** 校验
- **THEN** 通过；倚音按顺序随其主音符呈现

### Requirement: 反复结构

模型 SHALL 支持简单反复（起止小节 + 次数）与跳房子（volta 编号），并提供确定性 `expandWrittenOrder()` 输出书写顺序；D.C./D.S./segno/coda SHALL 作为事实层保留并在导入时给出警告，SHALL NOT 被静默丢弃或静默展开。

#### Scenario: 反复展开确定性

- **GIVEN** 含两遍反复 + 1./2. 跳房子的小节序列
- **WHEN** 调用 `expandWrittenOrder()`
- **THEN** 输出书写顺序小节序列，相同输入输出恒等

### Requirement: DMO v2 容器与兼容读取

DMO v2 以 `manifest.json`（`version: 2`）声明 `score.json` 为正本；`pattern.json` SHALL 视为派生缓存（过期即重算），正本永远是 `score.json`。未知 major version SHALL 拒绝导入；未知字段 SHALL 不透明保留。DMO v1、历史无 manifest ZIP、JSON SHALL 继续可读并转换为 v2 模型；无法表示的信息 SHALL 被明确拒绝或带警告保留事实层。写入 SHALL 校验后经临时文件原子替换。

#### Scenario: v1 文档无损进入模型

- **GIVEN** 一个含 barTuplets、dynamics、bgm 与 performance overlay 的 v1 文档
- **WHEN** 导入
- **THEN** 网格、连音、力度、bgm 与 overlay 事件全部并入 v2 模型，无静默丢弃

#### Scenario: 未知版本拒绝

- **GIVEN** manifest 声明 version 3
- **WHEN** 导入
- **THEN** 拒绝并报告不支持的版本，不产生任何库变更

### Requirement: 网格派生器

系统 SHALL 提供确定性 `deriveGrid(score)`：可表示谱面全量转换为 Pattern/CellState（含 barTuplets 约束与现行力度阈值语义）；不可表示（中途变拍号、越界连音、同格混合动态、无对应鼓件行的实例）SHALL 返回结构化错误，SHALL NOT 部分静默降级。

#### Scenario: 可表示谱面派生成功

- **GIVEN** 单打击乐轨、10 行内鼓件、16 分格可表示的事件序列
- **WHEN** 派生
- **THEN** 产出与 `patternBuilder` 语义一致的 Pattern

#### Scenario: 中途变拍号拒绝派生

- **GIVEN** bar 4 拍号从 4/4 变为 7/8
- **WHEN** 派生
- **THEN** 返回结构化错误指明 bar 4，不产出部分 Pattern

### Requirement: 乐谱文件导入到模型

GP3-8 / MusicXML / MIDI 导入 SHALL 产出精确时间事件（tick → Rational），拍号/反复/力度随模型映射；未知鼓位 SHALL 建独立乐器实例保留，SHALL NOT 丢弃；无法映射的技法/结构 SHALL 产生 warnings。

#### Scenario: GP5 导入保真

- **GIVEN** 含 ghost/accent 与反复的 GP5 鼓谱样本
- **WHEN** 导入到模型
- **THEN** 事件时间精确、技法映射、反复入 structure，warnings 仅含确实不可映射项
