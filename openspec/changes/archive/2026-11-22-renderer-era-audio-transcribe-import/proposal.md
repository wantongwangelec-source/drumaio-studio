# Change: 音频扒谱导入 —— 渲染壳接回 ADT 动线

## Why

`recognition-service` change 交付了候选引擎与门控，但渲染壳（P6 应用壳）一直没有音频扒谱入口：`ImportView` 只收谱面格式，用户无法像旧工作台那样"上传 mp3 开扒"。后端能力其实齐全：`/api/upload` 已路由音频 → `run_adt_pipeline`（hybrid），`/api/status` 可轮询进度，`desktop_api./api/document` 可取回带 bgm/对齐信息的 DMO。缺的是三段接线：识别后端懒启动（`recognition-start` IPC 返回随机端口 origin）、后端 CORS（file:// 渲染页直连会被浏览器拦截）、UI 动线（上传 → 进度 → 候选 → 复核导入）。

## What Changes

- 新增 `src/recognition/adtClient.ts`：纯 fetch/JSZip 的扒谱客户端（`uploadAdtAudio` / `pollAdtStatus` / `fetchAdtCandidateDocument`），fetch 可注入便于无头测试；`fetchAdtCandidateDocument` 从后端 DMO 中解出 v1 pattern payload 与 studio 证据（有界解包复用 `unzipBounded`）。
- `ImportView`：
  - 挂载时调用 `api.recognitionStart()` 拿后端 origin（懒启动接线；探测改用真实 origin 而非硬编码 8731），`setup-status` 事件更新启动阶段提示；失败/未就绪时扒谱禁用并提示，不崩溃。
  - 拖放区按扩展名路由：谱面文件 → 原导入流；音频（mp3/wav/m4a/aac/flac/ogg/opus，与后端 `AUDIO_EXTS` 对齐）→ ADT 扒谱流。
  - 新增"音频扒谱（ADT）"区块：选文件/进度条（stage+pct）/取消；完成后经 `candidateFromPipeline("adt", payload, evidence)` 进入既有候选复核卡片——**候选 ≠ 正确**，接受后才入库（provenance=adt，bgm/偏移逐字保留）。
- `scripts/omr_studio.py`：新增 CORS 中间件——允许 `null`（打包渲染器 file://）与 `localhost/127.0.0.1` 开发源，方法限 GET/POST，不带凭证。安全性不依赖 CORS：既有 `_csrf_guard`（会话头 + 主机/Origin 白名单）已认证所有请求，会话头由主进程 `webRequest` 注入。
- i18n 双语新增扒谱文案；README 的"音频扒谱为可选研究链路"表述更新为"动线已接入，完整 ADT 运行时（torch/Demucs 等）仍为可选依赖"。

## 非目标（后续变更）

- ADT 运行时打包（backend 可选依赖组 + uv.lock 重锁）：后端环境未装 torch/demucs 时，`run_adt_pipeline` 会以明确的"ADT 失败：No module named …"状态呈现，UI 如实透传——不静默降级。
- 视频上传（auto 路由 OMR/ADT）与 `/api/fetch-url` 下载链路的渲染壳入口。
- `/api/upload` 服务端上传上限（现由客户端 100 MB 上限约束；后端行为不变）。

## Impact

- 影响的规范：`recognition-service` capability 的渲染壳接线（本为其 P6 遗留项）。
- 影响的代码：`src/recognition/`（新增 adtClient + 测试）、`renderer/src/views/ImportView.tsx`、`renderer/src/i18n.ts`、`renderer/src/styles.css`、`renderer/src/views/views.test.tsx`、`scripts/omr_studio.py`（仅 CORS 中间件）、`tests/test_cors.py`（新增）、README。
- 安全：新增 CORS 面保持在 localhost/null 且无凭证；认证仍由会话头守卫承担。
