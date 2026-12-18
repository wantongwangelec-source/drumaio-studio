# 桌面端自更新

本规范描述打包后的 Drumaio Studio 检查、下载与安装官方稳定版更新的行为。它取代并扩展已归档的
`2026-11-08-extend-dmo-and-portable-updates` 中"仅 Windows portable 自替换"的范围：自 `4600e32` 起，
Windows 安装版（NSIS）与 macOS `.app` 也支持一键就地更新。

## Requirements

### Requirement: 按安装形态决定能否就地安装
应用 SHALL 依据运行环境判定安装形态。开发态（未打包）一律为手动模式；Windows portable 由
`PORTABLE_EXECUTABLE_FILE` 识别，其余打包的 Windows 运行为 `win-nsis`；macOS 仅 `arm64`/`x64` 且可执行文件位于
`.app/Contents/MacOS/` 之内时为 `mac-zip`。可就地安装的形态 `canInstall` 为 true。

#### Scenario: Windows 安装版可就地更新
- **GIVEN** 已打包的 Windows 应用，环境变量中没有 `PORTABLE_EXECUTABLE_FILE`
- **WHEN** 判定安装目标
- **THEN** 形态为 `win-nsis`，`canInstall` 为 true，安装目录为可执行文件所在目录。

#### Scenario: Applications 目录内的 macOS 应用可就地更新
- **GIVEN** 已打包的 arm64 或 x64 macOS 应用，可执行文件位于 `/Applications/Drumaio Studio.app/Contents/MacOS/` 之内
- **WHEN** 判定安装目标
- **THEN** 形态为 `mac-zip`，`canInstall` 为 true，目标为该 `.app` 包。

### Requirement: 无法安全替换的运行环境回退为手动更新
从磁盘映像或 App Translocation 路径运行的 macOS 应用、架构不受支持的 macOS 应用、可执行文件不在 `.app` 包内的进程、
以及 Linux 与开发态，SHALL 返回 `canInstall` 为 false，不得冒充支持自替换。磁盘映像与 Translocation 两种情形 SHALL 给出
`move-to-applications` 原因，提示用户先移入"应用程序"文件夹。

#### Scenario: 从磁盘映像运行
- **GIVEN** 已打包的 macOS 应用，可执行文件位于 `/Volumes/…/Drumaio Studio.app/Contents/MacOS/` 之下
- **WHEN** 判定安装目标
- **THEN** 形态为 `manual`，`canInstall` 为 false，原因为 `move-to-applications`。

#### Scenario: App Translocation 路径
- **GIVEN** 已打包的 macOS 应用，可执行文件路径包含 `/AppTranslocation/`
- **WHEN** 判定安装目标
- **THEN** 形态为 `manual`，`canInstall` 为 false，原因为 `move-to-applications`。

#### Scenario: 开发态与不受支持的架构
- **GIVEN** 未打包的开发态进程，或架构既非 arm64 也非 x64 的 macOS 进程
- **WHEN** 判定安装目标
- **THEN** 形态为 `manual`，`canInstall` 为 false。

### Requirement: 按形态精确选择发布资产
更新器 SHALL 按 CPU 架构与安装形态选择官方 Release 中匹配的资产（`win-nsis`、`mac-zip` 等），核对文件大小、SHA-256 与可执行文件头。
公开仓库 SHALL 在无令牌时亦可检查与下载。

#### Scenario: 选择匹配架构与形态的资产
- **GIVEN** 官方 Release 同时提供 Windows 安装版与两种架构的 macOS 压缩包
- **WHEN** x64 的 `win-nsis` 安装与 arm64 的 `mac-zip` 安装分别选择资产
- **THEN** 各自选中匹配形态与架构的资产，并校验其魔数。

### Requirement: macOS 就地替换保留备份并可回滚
macOS 安装 SHALL 由独立 helper 在主程序退出后执行。helper SHALL 接收目标 `.app` 包、候选文件、备份路径、状态文件、一次性 nonce、
版本、大小、SHA-256 与父进程 PID，并在替换前校验候选文件。

#### Scenario: helper 参数完整
- **GIVEN** 一次就绪的 macOS 更新
- **WHEN** 启动安装 helper
- **THEN** helper 以 `--target`、`--candidate`、`--backup`、`--status`、`--nonce`、`--version`、`--size`、`--sha256` 与 `--parent-pid` 被调用，
  并在握手就绪后才允许主程序退出。

### Requirement: 就地安装退出前重新确认编辑和任务状态

应用 SHALL 在启动安装助手前保存编辑并查询后台任务。助手就绪后，应用 SHALL 再次执行该检查。若保存失败、后台任务仍在运行，或无法查询后台状态，应用 SHALL 停止等待中的助手并保留当前运行的工作台。
