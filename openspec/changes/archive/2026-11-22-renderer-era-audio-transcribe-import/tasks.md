## 1. 客户端引擎（TDD）

- [x] 1.1 `adtClient`：`isAdtAudioFile`（与后端 AUDIO_EXTS 对齐）、`uploadAdtAudio`（multipart、错误透传）、`pollAdtStatus`（名称 URL 编码、pct 夹取）、`fetchAdtCandidateDocument`（有界解包 → pattern payload + studio 证据）
- [x] 1.2 无头测试：mock fetch 全链（node 环境，真实 Response/FormData）

## 2. 后端 CORS（TDD）

- [x] 2.1 `omr_studio.py` CORS 中间件（null + localhost 源、GET/POST、无凭证）
- [x] 2.2 pytest：null/localhost 源放行并带 ACAO；外部 Origin 仍被 `_csrf_guard` 403

## 3. 渲染壳动线（TDD）

- [x] 3.1 ImportView 懒启动接线：`recognitionStart` → origin → 探测；`setup-status` 阶段提示；失败降级
- [x] 3.2 拖放区按扩展路由：音频 → ADT；谱面 → 原导入
- [x] 3.3 ADT 区块 UI（选择/进度/取消）+ 候选复核（接受 → 入库 provenance=adt）
- [x] 3.4 views 测试：音频拖入 → 上传/轮询/取档 → 候选卡 → 接受进入编辑器；后端不可用给未就绪提示

## 4. 验证

- [x] 4.1 `npm run build`、`npm test`（Vitest + node --test）、pytest 全绿
- [ ] 4.2 临时用户目录 + 打包应用的首启实测（含真实 ADT 运行时环境）——本机未打包，如实未验证

## 后续（另行立项）

- [ ] backend 可选依赖组（torch/demucs/beat-this…）+ uv.lock，使开箱即可扒谱
- [ ] 视频上传 auto 路由（滚动谱 OMR / MV ADT）与 fetch-url 下载入口
- [ ] `/api/upload` 服务端大小上限
