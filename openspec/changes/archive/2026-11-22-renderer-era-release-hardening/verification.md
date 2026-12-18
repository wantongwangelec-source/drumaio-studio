# Verification

## 已验证（2026-11-08，自审通过后）

- `bun run typecheck`：0 错误。
- `bun run test:core`：21 文件 / **254 测试全绿**（新增 license 11 例）。
- `npm test`：**90 JS 测试通过**（新增 crash 2 例）。
- `pytest`：96 通过（零回归）。
- `npm run build` 全链成功（含 license-core.cjs 主进程包与渲染器）。
- **签发工具往返实测**：keygen 生成 Ed25519 密钥对 → sign 签发 → 独立公钥验证 true（本机执行后已删除测试密钥，私钥不入库）。

## 自审记录（发现并已修复）

1. **Ed25519 不走 digest 签名**：`createSign("sha512")` 对 Ed25519 抛 "Unsupported crypto operation"——签名/验证改用 `sign(null, data, key)` / `verify(null, data, key, sig)` 纯签名 API；RSA/EC 保留 createVerify(digest) 路径（测试锁定两种算法的区分行为）。签发工具同步修复并实测往返。
2. **验签顺序**：先验签后查持有者——测试初版期望顺序颠倒（合法签名的空载荷才应报"缺持有者"），已修正并补充非法签名的先验签断言。
3. **RSA 签名测试的哈希对象不一致**：签署 base64url 原串而验证器哈希解码字节——统一为解码字节。
4. **formatCrash 断言过严**：`[.*]` 正则双括号匹配与单括号实现不符——改为锚定的实形断言。
5. **许可证测试私钥改内存持有**：初版把 PEM 路径当密钥材料传入 `.sign()`（DECODER unsupported）。

## 交付内容对照（PROGRAM P7）

- **崩溃日志**：`desktop/crash.cjs`——uncaughtException/unhandledRejection/render-process-gone/child-process-gone → `logs/crash.log` 追加 + 单次错误对话框；已接入 main.cjs（dataRoot 就绪后安装）。
- **许可框架**：`src/license/license.ts`（Ed25519 验签 + payload 解析 + 试用/许可/过期综合评估）经 esbuild 打包为主进程 CJS（`build/license-core.cjs`）；IPC `license-evaluate`/`license-activate`（license.json 原子写、首启时间戳记录试用起点）；`tools/license-keygen.mjs` 密钥生成/签发工具（往返实测）。
- **诚实原则落地**：未配置公钥 = `disabled`（全功能可用，原因如实返回），不伪造许可状态；密钥对由产品所有者自行生成，私钥不入库（.gitignore 无密钥路径——生成目录默认 license-keys/ 需自行确保忽略，README/工具输出有提示）。
- **CI/更新兼容**：release.yml 的 build/test/dist 流程无需改动（构建链已含渲染器与许可包）；smoke-package.mjs 接受 `mode:"renderer"`；便携更新器沿用既有实现（渲染器模式不改变 EXE 自替换机制）。

## 如实记录（需要产品所有者/后续执行的事项）

- **代码签名/公证**：需要 Windows EV 证书与 Apple Developer 账号——配置钩子已就位（CSC_IDENTITY_AUTO_DISCOVERY=false 环境变量注入位），证书就位后按 electron-builder 标准流程签名；当前构建保持"未签名"并如实标注。
- **许可公钥配置**：所有者生成密钥对后，公钥放 `assets/license-public.pem`（随应用）或经 `DRUMAIO_LICENSE_PUBLIC_KEY` 环境变量注入；在此之前许可系统为 disabled（全功能）。
- **打包 E2E**：`npm run dist` + smoke-package 在渲染器模式下的完整走查（含 assets/sounds 复制核对）留待下次发布执行。
- **旧库自动迁移**：未实现（新库 `library/*.dmo` 与旧 Python 库并存，导入入口可读旧格式；迁移说明归文档任务）。
