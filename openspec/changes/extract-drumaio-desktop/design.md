# Design

## Extraction
保留工作台成熟的 Python FastAPI + HTML/JS 编辑器，以 Electron 托管。代码与运行数据分离，代码放安装资源，曲库/缓存/环境放 userData；开发模式可以指定临时目录。首次启动由随包的 uv 创建专用 Python 环境并同步锁定依赖，不依赖系统 Python/Bun；Node 解析器预打包，由 Electron 的 Node 模式执行。FFmpeg 随发行包分发。重启复用已完成环境；失败呈现错误与重试，不宣称成功。

## Desktop boundary
使用 contextIsolation、sandbox、禁用 Node integration；仅加载带随机会话凭据的本地服务；限制导航、窗口与 IPC。AI 密钥仅在本机用户配置中保存，不进 DMO/日志/仓库。后续通过 Electron safeStorage 加密；不能加密的平台需明确表现实际状态。

## DMO v1
使用 ZIP 容器（类似现代 Office/GP），扩展名 `.dmo`、MIME `application/vnd.drumaio.document+zip`；根 `manifest.json` 含 format=drumaio、version=1、kind=score、score=pattern.json。`pattern.json` 延续 version=1.0.0 的单谱 payload（Pattern、bgmConfig、bgmFile），允许向前兼容未知字段。可选 `studio.json` 保存工作台原生信息/识别来源/疑点，源图按需附件。DMO manifest 必须识别版本，未知版本拒绝导入；历史无 manifest ZIP 继续读取。验证输入和解压预算后提交；所有写入采用临时文件原子替换。

## AI import
端点是用户配置的完整 Chat Completions URL、模型、密钥；PDF 渲染为逐页图，视频逐帧覆盖并记录时间戳。限量、超时、失败不覆盖。要求输出 JSON Pattern 和 warnings/provenance；后端校验结构后以待审核新谱导入，不把模型置信度当作正确性证明。不支持的拍号/细分必须报错或保留事实层，禁止静默量化。

## Format conversion
沿用 alphaTab 读取 GP3/4/5/GPX/GP(7/8)、MusicXML，MIDI 单独读取。扩展真实 GP2 GTP 支持。导出 DMO/历史 ZIP/JSON/MIDI/MusicXML/MXL/GP3/4/5/现代 GP；GPX 和 GP1/2 的写入能力需独立验证，不可把 GP5 改名。逐格式能力矩阵、明确损失报告和回读比较是交付依据。

## Release
GitHub Actions 在 v* tag 上执行测试、按 OS 构建、上传暂存 artifacts；所有构建成功后统一发布 GitHub Release，附校验和。workflow_dispatch 提供校验版本后创建新 tag 的入口，禁止移动已有 tag。签名秘密存在则签名，否则如实说明未签名，不捏造公证状态。
