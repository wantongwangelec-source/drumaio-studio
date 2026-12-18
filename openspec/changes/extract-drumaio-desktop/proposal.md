# Change: 独立 Drumaio 鼓谱工作台与 DMO 文档协议

## Why
鼓谱工作台依赖 Drummer 开发检出和手工准备的 Python/Bun 环境，不能独立分发；ZIP 备份没有可识别的文档身份。用户已于 2026-11-07 确认按重大功能推进。

## What Changes
- 把现有工作台的编辑、回放、原始版本、谱图与伴奏能力抽取到 `wantongwangelec-source/drumaio-studio`，以 Electron 独立运行。
- 提供首次启动依赖准备、可重试进度、用户目录存储及 Windows/macOS/Linux tag 构建发布。
- 中英双语，采用 Drumaio 深色/紫色产品视觉。
- 配置兼容 Chat Completions 的视觉 AI 端点，上传 JPG/PNG/PDF/视频，先生成可审核候选再导入，保留来源及疑点。
- 定义版本化 `.dmo` 文档；工作台与 Drumaio Web/原生手机平板读写，继续读取历史 ZIP。
- 格式能力按实际编码区分；转换需要保留或明确拒绝无法表示的信息，不能改后缀冒充格式。
- **BREAKING**：单谱默认保存后缀从 `.zip` 改为 `.dmo`。配置全量备份仍为 ZIP；历史单谱 ZIP 保持可读。

## Impact
- 工作台迁至独立仓库；原工作台和本地歌曲先保留，避免迁移时丢失历史资产。
- `src/utils/patternBackup*`、导入入口、`native-mobile` 文件选择/共享/文档注册。
- 新增 desktop-workbench 与 dmo-document 规范；依赖和第三方许可证随独立分发记录。

## Acceptance
独立 checkout 不依赖 Drummer 路径；首次启动自动准备环境并打开工作台；两种语言可用；AI 失败不新建半成品；DMO 两端往返含连音/力度/32分/音频；tag 产出可运行安装程序。未经实际验证的平台及格式不标记通过。
