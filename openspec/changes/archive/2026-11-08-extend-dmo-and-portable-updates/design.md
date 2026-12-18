# Design

## DMO 演奏扩展
容器 `manifest.version=1` 不变，增加可选 `pattern.performance`。其 `schema=drumaio.performance`、`version=1`、`mode=overlay`；`instruments` 以稳定实例 ID 描述任意数量的镲片/鼓，`techniques` 以独立 ID 描述 bell、bow、edge、rimshot、cross-stick、choke、pedal 等技法。`events` 含稳定 ID、零基小节、约分的 quarter-note 相对时间 q、instrumentId、可选 techniqueId/velocity/开放 attributes；定义和事件的未知字段都保留。

覆盖层只保存旧网格不能表达的额外事件，不能重复存储已在网格中的同一击打。旧编辑器仅操作旧网格；高级事件不因旧网格修改而消失。删除小节导致已知扩展事件越界时拒绝保存，而非裁掉高级事件。未知演奏扩展版本按不透明 JSON 保留，并禁止不理解该层的有损导出。范围、唯一 ID、引用、分数时间和有限 JSON 数据须验证。

## 更新
Electron 内置/Squirrel 或 NSIS 更新器不能直接替换 portable 外壳，因此使用专用更新模块。固定来源 `wantongwangelec-source/drumaio-studio`，读取最新非 draft/prerelease 稳定 semver，按 Windows CPU 架构精确选择 portable EXE；拒绝旧版本/版本不符/资产异常。私有仓库使用用户提供的只读 Token；主进程发起请求，凭据不发往重定向 CDN。

流式下载到 userData 的独立暂存区，严格核对长度、PE 标识和 GitHub 提供的 SHA-256，下载失败不碰当前 EXE。安装前再次校验，由固定 PowerShell helper 等待主程序和 portable launcher 退出，再复制到目标所在卷并原子替换/可回滚交换。目标取自 electron-builder 的 PORTABLE_EXECUTABLE_FILE，不是临时解压的 process.execPath。更新不会修改曲库。程序在用户明确选择重启时先保存编辑，保存失败或尚在分析时不重启。

自动检查和下载可关闭；发现就绪更新显示版本和重启入口，避免强制中断工作。普通安装版和非 Windows 平台可检查并打开官方 Release，但不冒充支持 portable 自替换。首次具有更新器的版本需手工下载一次。

## 验证
合成高级镲片/镲帽/边击及未来未知技法跨 Python/TS/原生共享备份往返；覆盖坏引用/未知版本/小节缩减/有损转换。更新用受控 Release 服务验证新旧版本、私有认证、下载/哈希失败、重定向凭据隔离及重试；Windows helper 在临时目录实测替换和回滚，打包后验证 UI 与真实 GitHub 检查。发布新版本并核对附件。

## 系统语言准备界面（用户追加修正）
准备页使用 Electron 原生系统首选语言，仅显示中文或英文一种；前端不并排输出翻译。阶段进度采用消息码由准备页本地化，依赖安装技术日志默认折叠。工作台未手动选择语言时同样以系统首选语言为默认。以补丁版本发布并实测 v0.2.0 到补丁版本的真实界面更新链。

## 真实 portable 交接修正
真实界面更新测试发现 Windows PowerShell 在 Node 的 detached 模式下静默以 0 退出、不执行脚本（已用独立进程用例复现），并非哈希或文件替换失败。新增独立启动适配器：helper 的工作目录必须位于持久 userData，不继承 NSIS 的临时解压目录；主程序等待 helper 完成校验并返回 waiting 握手后才能退出。启动 stderr 写入本机诊断日志，握手失败保持原应用运行。以含修复代码的 QA portable 验证完整界面升级后再完成发布。

启动修正使用非 detached 的固定 PowerShell 引导脚本，以 Start-Process -WindowStyle Hidden 创建独立 helper；helper 的 waiting 状态携带 PID/nonce，并在旧应用退出前握手。临时路径和持久工作目录分离。实际 Electron 界面 QA 入口已验证完整升级至已发布 v0.2.1，SHA 匹配且用户文件保留；仍需验证同代码的 portable 外壳测试包至新发行版。
