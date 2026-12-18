## 1. 崩溃日志

- [x] 1.1 desktop/crash.cjs：进程级兜底 + 渲染/GPU 子进程崩溃 → logs/crash.log + 单次对话框
- [x] 1.2 main.cjs 接入（dataRoot 就绪后安装）

## 2. 许可框架（诚实许可：未配置 = 全功能）

- [x] 2.1 Ed25519 验签 + 载荷解析（node:crypto，主进程）
- [x] 2.2 试用/许可/过期综合评估（纯函数）
- [x] 2.3 IPC license-evaluate/license-activate（license.json 原子写、首启时间戳）
- [x] 2.4 esbuild 打包 build/license-core.cjs + preload 暴露
- [x] 2.5 tools/license-keygen.mjs 密钥生成/签发（往返实测）

## 3. CI/更新兼容核对

- [x] 3.1 release.yml 构建链核对（build 含 vite + license 包；smoke 接受 renderer 模式）
- [x] 3.2 便携更新器沿用核对（渲染器模式不改变 EXE 自替换机制）

## 4. 验证

- [x] 4.1 全测试栈通过（Vitest 254 + node --test 90 + pytest 96）
- [x] 4.2 签发工具往返实测（生成 → 签发 → 独立验证 true）
- [x] 4.3 自审：Ed25519 纯签名 API、验签顺序、RSA 哈希对象、私钥内存持有
