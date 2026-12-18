# Verification

## 已验证（2026-11-08，自审通过后）

- `bun run typecheck`：0 错误。
- `bun run test:core`：19 文件 / **237 测试全绿**（新增 recognition 11 例）。
- `npm test`：88 JS 通过；`pytest`：96 通过（零回归）。

## 自审记录

1. `candidateFromPipeline` 证据参数应为独立第 4 参（与 `candidateFromAiImport` 的 options 聚合不一致）——统一为显式 evidence 参数。
2. 转换失败的候选保持 `candidate` 状态并记录转换错误（允许上游修正载荷后重新提交复核），拒绝复核才是 `rejected`——状态机语义在测试中锁定。

## 规范场景对照

- AI 视觉导入 → 候选 → 接受 → 模型（provenance=ai、engine→transcriber、警告透传）✓
- OMR 证据（studio 附件）逐字保留 ✓
- ADT 10 行网格识别载荷转模型（kick/accent 落位）✓
- 拒绝复核记录原因；已复核不可重复复核 ✓
- 载荷非法：接受失败回落 candidate + 转换错误；AI 载荷缺 pattern 快速失败 ✓
- 可用性探测：就绪/HTTP 错误/连接拒绝/超时（AbortController）✓
- 能力门控：后端不可用时仅 AI 导入可用（用户自配端点，不依赖本地 Python）✓

## 如实记录

- 候选复核 UI（候选列表/逐小节对照界面）在 P6 应用壳实现；本 change 只含引擎与门控。
- Python 懒启动接线（main.cjs 按需 spawn + 失败降级提示）随 P6 落地——本 change 的 probe 即其健康检查原语。
