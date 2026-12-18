## ADDED Requirements

### Requirement: DMO v2 乐谱正本

DMO v2 SHALL 以 `manifest.json`（`version: 2`、`score: "score.json"`）声明乐谱模型正本 `score.json`（`schema: "drumaio.score"`）。`score.json` 内未知字段 SHALL 不透明保留；未来正版本 SHALL 拒绝解释（不能当作 v2 读取）；未知 manifest major 版本 SHALL 拒绝导入。写入 SHALL 校验后经临时文件原子替换。

#### Scenario: v2 往返含未知字段

- **GIVEN** score.json 携带实现未声明的字段
- **WHEN** 序列化后再解析
- **THEN** 未知字段逐字保留，文档通过校验

#### Scenario: 未来版本拒绝

- **GIVEN** score.json 声明 `version: 3`
- **WHEN** 导入
- **THEN** 拒绝并报告不支持的乐谱文档版本，不产生任何库变更

### Requirement: pattern.json 降级为派生缓存

v2 容器中的 `pattern.json`（v1 网格载荷）SHALL 被读者视为派生缓存：正本永远是 `score.json`；缓存与正本冲突时 SHALL 以正本为准。写入方 MAY 附带由确定性派生器生成的网格缓存供移动端/旧读者使用。

#### Scenario: 缓存过期不影响正本

- **GIVEN** 一个 v2 文件同时含过期的 pattern.json 与最新的 score.json
- **WHEN** 读取
- **THEN** 文档内容仅来自 score.json，过期缓存被忽略

### Requirement: v1 文档转换为 v2 模型

DMO v1、历史无 manifest ZIP 与纯 JSON 备份 SHALL 继续可读，并在导入时转换为 v2 乐谱模型：网格、barTuplets、力度渐变、逐小节 BPM、bgm、studio.json 与 v1 performance overlay 事件 SHALL 并入模型且无静默丢弃；无法表示的信息 SHALL 明确报错或带警告保留事实层。

#### Scenario: v1 文档无损进入模型

- **GIVEN** 一个含 barTuplets、dynamics、bgm 与 v1 performance overlay 的 v1 文档
- **WHEN** 导入
- **THEN** 网格、连音、力度、bgm 与 overlay 事件全部并入 v2 模型，overlay 原文同时进入附件证据层
