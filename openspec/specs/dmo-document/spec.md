# DMO 单谱文档

## Requirements

### Requirement: 单谱默认导出 DMO
系统 SHALL 将单首鼓谱默认导出为 `.dmo`，MIME 为 `application/vnd.drumaio.document+zip`。全量配置备份仍为 `.zip`。

#### Scenario: 单谱保存
- **GIVEN** 用户在 Drumaio 中打开一个含连音、力度和伴奏的有效 Pattern
- **WHEN** 导出单首鼓谱
- **THEN** 生成 DMO v1 文件，包含 `manifest.json` 和兼容既有格式的 `pattern.json`。

### Requirement: 版本清单与历史兼容
DMO v1 清单 SHALL 包含 `format=drumaio`、`version=1`、`kind=score`、`score=pattern.json`。未知版本或缺失清单的 DMO SHALL 在修改曲库前被拒绝；无清单的历史 ZIP SHALL 继续可读。

#### Scenario: 无效文件
- **GIVEN** 未知版本、无效网格或缺失清单的 DMO
- **WHEN** 用户通过 Web 或原生手机/平板的文件导入入口读取
- **THEN** 导入失败且现有曲库及音频不变。

### Requirement: 跨端数据保留
读写 SHALL 保留已支持的 CellState、连音覆盖、力度渐变、速度变化、伴奏偏移及未知 Pattern 字段。桌面工作台支持额外 `studio.json`；跨移动端保留的证据元数据位于 Pattern 的 `documentData` 扩展字段。未支持的鼓件和记谱不得静默转成其他鼓件。

#### Scenario: 旧格式迁移
- **GIVEN** 用户导入历史单谱 ZIP
- **WHEN** 编辑后再次导出单谱
- **THEN** 保存为 DMO，既有谱面语义和伴奏保持可用。
