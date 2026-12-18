# Verification (2026-11-08)

## Implemented
- 独立仓库 `wantongwangelec-source/drumaio-studio`，Electron + 提取后的工作台，不依赖 Drummer checkout 路径。
- 随包 uv、FFmpeg/FFprobe、预打包 Node 谱文件解析器；专用用户目录中的 Python 安装、锁定依赖、重试与修复。
- DMO v1、历史 ZIP/JSON、跨端已支持的网格/连音/力度/伴奏与未知 Pattern 字段。配置全量备份保留 ZIP。
- Drumaio Web 和原生 iOS/Android 手机/平板的文件选择、单谱保存和分享后缀；桌面安装包注册 DMO 文档类型。
- 中英切换、Drumaio Dracula 风格、AI 端点和系统加密密钥保存；图片/PDF/视频的候选分析、审核提示、导入事务。
- MIDI、MusicXML/MXL、GP3/4/5、GP6 GPX、GP7/8 GPIF 与真实 GP2.21 GTP 的有界转换。能力与限制在独立仓库 `FORMAT-SUPPORT.md`。

## Checks completed
- 桌面 Python 回归 86 passed；Node 工作台/环境准备 77 passed。
- Drummer 969 项全量前端测试、typecheck、build 通过；新增 DMO 与备份测试通过。
- 原生共享核心 186 passed；覆盖率约 99.8% lines / 92.3% branches，backup 模块约 98.7% lines。
- WSL/GCC 原生备份流式读写测试通过，包含 40 MiB 音频、Unicode、无效 JSON、未知版本和错误 DMO 清单；C++ 文件 100% line coverage（紧凑代码的行覆盖不等于分支全覆盖）。
- Browser plugin not available；使用本机 Chrome/Playwright 实际验证：1480×960、1024×768，语言切换、导入 DMO、谱面显示、保存下载；AI 设置→本地合成端点分析→候选预览→导入。无页面运行错误。
- v0.1.1 的 Windows x64、macOS Intel/Apple Silicon、Linux x64 构建及全新用户目录首次启动全部通过；Release 已发布，8 个程序产物齐全。下载清单中的 8 个 SHA-256 均与 GitHub 存储附件的摘要一致。
  - Release: https://github.com/wantongwangelec-source/drumaio-studio/releases/tag/v0.1.1
  - Actions: https://github.com/wantongwangelec-source/drumaio-studio/actions/runs/42436988267
  - Tag/source: f65061121ed540aa5d578c11af8ff93e6e2a729a
  - App DMO source: upstream Drummer PR #7 （91eb1c57；尚未合并或发布手机版）
  - v0.1.0 被 Intel Mac 视频回归拦住，没有发布 Release；保留该 tag，不移动历史 tag。修复为跨平台 FFmpeg 抽帧后发布 v0.1.1。

## Evidence boundaries
- AI 集成验证使用合成端点；没有用户真实端点/密钥，没有宣称识谱准确率。
- 视频仅采样 24 个位置，PDF 最多 24 页；未覆盖区域必须人工复核。
- 格式回读是转换回归，未在各版本 Guitar Pro UI 独立验收。GP1、超出现有编辑器表示范围的记谱不支持；不能无损表达时拒绝转换。
- iOS/Android 平台适配源码已修改，但本机未运行原生设备构建和实机回归；未发布手机商店版本。
- 原工作台和本地曲库保留，迁移通过历史 ZIP/DMO 导入；未删除用户原始数据。
