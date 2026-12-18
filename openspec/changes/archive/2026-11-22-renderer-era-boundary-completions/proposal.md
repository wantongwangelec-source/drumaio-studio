# Proposal: boundary-completions

## 背景

release-hardening verification.md 的"如实记录"一节列出了发布前需要完成的剩余边界：签名通道、许可公钥、打包 E2E、直出导出、旧库迁移、D.C./D.S. 展开、排版打磨、onboarding/示例库。本 change 一次性收口。

用户指定：**代码签名通道采用 repolens 仓库（reference signing pipeline）的既有方法**——签名 secret 未配置时过滤空环境变量、macOS 自动退回 ad-hoc 签名、secrets 配齐后 workflow 零改动启用签名与公证；发布走 draft → 三平台成功 → 公开两阶段。

## 变更内容

### 1. 签名/发布通道（对标 repolens）

- 新增 `tools/dist.mjs` 打包包装器：过滤空值签名环境变量（CI 空 secret 会被 electron-builder 当成无效配置）；macOS 无证书时补 `-c.mac.identity=-`（ad-hoc，避免 Apple Silicon 报"已损坏"）；其余参数原样转交 electron-builder。
- `package.json`：`dist` 脚本改走 dist.mjs；删除无效的 `win.signExecutable` 字段。
- `release.yml`：去掉 `CSC_IDENTITY_AUTO_DISCOVERY=false`，按平台条件注入签名 secrets（macOS: CSC_LINK/CSC_KEY_PASSWORD/APPLE_ID/APPLE_APP_SPECIFIC_PASSWORD/APPLE_TEAM_ID；Windows: WIN_CSC_LINK/WIN_CSC_KEY_PASSWORD），未配置时为空、由 dist.mjs 过滤。
- 文档：`docs/RELEASE.md` 如实记录当前未签名状态与 secrets 配齐后的启用步骤。

### 2. 许可公钥配置

- 用 `tools/license-keygen.mjs` 生成正式密钥对：公钥入库 `assets/license-public.pem`（随应用分发），私钥留在 gitignore 的 `license-keys/` 目录。
- `.gitignore` 增加 `license-keys/`、`license-test-keys/`。
- 验证：license-evaluate 在打包环境中变为 `licensed/trial` 语义链可用（用真公钥验签一把测试许可后删除）。

### 3. 打包 E2E

- 本机 `npm run dist`（未签名缺省路径）产出 Windows 安装包/便携版。
- `tools/smoke-package.mjs` 走查渲染器模式，核对 build/renderer/index.html、license-core.cjs、assets/sounds 就位。

### 4. 模型直出导出

- `src/export/musicxml.ts`：ScoreDocument → MusicXML（打击乐谱、不限分母时值以 division 缩放表达）。
- `src/export/midi.ts`：ScoreDocument → SMF Type-0/1（channel 10 打击乐、量化告警而非静默取整）。
- `renderer` 导出菜单接入；有损转换拒绝语义与导入对齐。

### 5. 旧 Python 库自动迁移

- `src/persistence/legacyLibrary.ts`：扫描旧 Python 库目录（v1 JSON/ZIP）→ 逐个转 v2 DMO 写入 `library/*.dmo`，重复文件跳过，输出迁移报告。

### 6. D.C./D.S. 展开

- `src/core/model/expand.ts` 的 `expandWrittenOrder` 实现导航记号语义：Da Capo / Dal Segno / Fine / To Coda / Coda，含跳越规则与防护（死循环检测）。

### 7. 排版打磨

- GraceNote 小符头：倚音独立绘制（VexFlow GraceNote），当前倚音与主音合并绘制的实现替换。
- 折行密度：系统小节分配按累计宽度预算（目标密度区间）而非固定每行小节数。

### 8. onboarding + 示例曲库

- 首次启动 onboarding 覆盖层（三步：认识工作台 → 导入或新建 → 排练）。
- 内置示例曲库（2-3 首小谱），首次进入曲库时种子化。

## 影响

- 渲染器/主进程新增导出与迁移模块；发布链改为 dist.mjs 包装（electron-builder 参数不变）。
- 无模型 breaking change；DMO 格式不变。
