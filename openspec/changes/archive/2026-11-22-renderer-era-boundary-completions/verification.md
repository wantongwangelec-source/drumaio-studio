# Verification

## 已验证（2026-11-08）

- `bun run typecheck`：0 错误。
- `bunx vitest run`：**295 测试全绿**（新增：midi 导出 9、musicxml 导出 12、legacyLibrary 迁移 5、导航展开 +10、GraceNote/平衡折行 +3、首启行为 2）。
- `npm test`（node --test）：**91 通过**（新增 desktop/*.cjs 语法完整性测试）。
- `pytest`：96 通过（零回归）。
- **打包 E2E**：`npm run dist`（tools/dist.mjs 全链：渲染器 + license-core + legacy-library.mjs 打包 → electron-builder）产出 NSIS 安装包与便携版；产物内核对 `build/renderer/index.html`、`build/license-core.cjs`、`build/legacy-library.mjs`、`assets/license-public.pem`、`assets/sounds/`（33 采样与源一致）；`tools/smoke-package.mjs` 走查安装版 `mode:"renderer", packaged:true` 启动成功。
- **许可真公钥链路**：`license-keys/` 生成 Ed25519 密钥对 → 公钥入库 `assets/license-public.pem` → sign 签发测试许可 → 打包版 license-core 验签 true → licensed/trial/disabled 三态语义正确 → 坏签名拒绝。私钥目录已 gitignore，不入库。
- **签名通道**：`npm run dist` 未配置证书时 electron-builder 如实输出 "no code signing certificate configured, signing is skipped"；secrets 配齐后零改动启用（repolens 同款：空 secret 过滤 + macOS ad-hoc 缺省 + `-c.mac.identity=-`）。

## 自审记录（发现并已修复）

1. **main.cjs 重复声明 SyntaxError**：`readFileSyncSync` 声明两次——CJS 顶层重复 const 会让主进程完全无法加载（P7 打包 E2E 未跑而漏掉）。本次打包 E2E 抓出并修复；新增 `node --check` 测试覆盖全部 desktop/*.cjs。
2. **plan 层 grace 合并 bug**：同 q 的倚音与主音被 byQ 合并成和弦音符且主音继承 `grace:true`——主音从此消失于版面。修复：倚音事件独立 PlanNote，永不并入和弦。
3. **musicxml display pitch 假阳性**：初版从 NoteEvent 上读 staffLine（模型中在 Instrument 上），测试恰好通过但路径错误。修复：从 kit instruments 查表，测试改为真实路径。
4. **MIDI grace on/off 同 tick**：排序 off 先于 on 会产生"先关一个没开的音"，note 永远悬挂。修复：grace endTick = tick+1。
5. **导航展开两处语义修正**（测试先行暴露）：To Coda 记号所在小节应演奏后再跳；无跳转时主段落应在 To Coda 处截断而非全展开。
6. **测试夹具类错误**：v1 grid 是二维（行×全 cell）非三维；meterMap 覆盖后缺 bar 0 初值；@tonejs/midi 会把纯 meta 轨过滤出 tracks 数组且 velocity 是 0-1 归一化；latin1 编码损坏 DMO ZIP 字节（改 base64）。

## 交付内容对照（proposal 全部 8 项）

- **签名/发布通道**：tools/dist.mjs（repolens 方法）、release.yml secrets 接线（MAC_CERTIFICATE_P12_BASE64/APPLE_*/WIN_CERTIFICATE_PFX_BASE64）、docs/RELEASE.md。
- **许可公钥**：assets/license-public.pem 入库 + license-keys/ gitignore + 真公钥全链实测。
- **打包 E2E**：本机完整走查通过（含 smoke + 产物内容核对）。
- **模型直出导出**：src/export/musicxml.ts（divisions=LCM、非标准时值省 type+警告、chord/grace/repeat/volta/wedge）、src/export/midi.ts（SMF Type1 自写序列化、ppq 升档、展开顺序、力度语义对齐调度器）、导出菜单三格式。
- **旧库迁移**：src/core/persistence/legacyLibrary.ts + IPC（DRUMAIO_LEGACY_ROOT 或 userData/legacy-music，渲染端只触发）+ 设置界面入口 + 迁移报告（migrated/skipped/failed）。
- **D.C./D.S. 展开**：expandWrittenOrder 完整导航语义（dc/dscal/segno/fine/tocoda/coda、返回段单遍防死循环、MAX_EMITTED 防护、多次跳转警告），模型 NavigationType 增 "fine"。
- **排版打磨**：GraceNote 小符头（挂 GraceNoteGroup、斜线、无独立版位）+ 折行平衡（minLastFraction 0.6）。
- **onboarding + 示例库**：三步首启覆盖层 + 三首示例谱（builders 构造经 validate）+ 种子化标记（删除不复活）。

## 如实记录（保持开放的边界）

- 代码签名证书仍未配置（需要所有者购买/导出证书）；通道已就绪，配置 secrets 即自动签名。
- MIDI 导出中 1/7 类连音（ppq 候选档均不可整除）结构化拒绝而非取整——如需支持需引入专用 ppq（如 7×4680）。
- 旧库迁移需所有者指定 DRUMAIO_LEGACY_ROOT（或把旧 music/ 拷到 userData/legacy-music/）后手动触发——自动探测旧仓库路径涉及跨目录扫描，未默认开启。
- macOS ad-hoc 签名行为未在本机（Windows）实测，依赖 repolens 同款路径与 electron-builder 标准语义。
