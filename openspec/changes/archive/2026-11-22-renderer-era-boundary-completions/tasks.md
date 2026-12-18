# Tasks: boundary-completions

## 1. 签名/发布通道（repolens 方法）

- [x] 1.1 tools/dist.mjs：空签名环境变量过滤 + macOS ad-hoc 缺省 + 参数转交 electron-builder
- [x] 1.2 package.json dist 脚本改走 dist.mjs；删除 win.signExecutable
- [x] 1.3 release.yml 去掉 CSC_IDENTITY_AUTO_DISCOVERY=false，按平台注入签名 secrets
- [x] 1.4 docs/RELEASE.md：现状（未签名/ad-hoc）+ secrets 配齐启用步骤

## 2. 许可公钥配置

- [x] 2.1 生成正式密钥对：公钥 → assets/license-public.pem 入库；私钥 → license-keys/（gitignore）
- [x] 2.2 .gitignore 增加 license-keys/、license-test-keys/
- [x] 2.3 真公钥验签测试许可一把（签发→验证→清理）

## 3. 打包 E2E

- [x] 3.1 npm run dist 本机完整走查（未签名缺省路径）
- [x] 3.2 tools/smoke-package.mjs 渲染器模式走查 + assets/sounds/license-core 核对

## 4. 模型直出导出

- [x] 4.1 src/export/musicxml.ts：ScoreDocument → MusicXML（TDD）
- [x] 4.2 src/export/midi.ts：ScoreDocument → SMF（TDD）
- [x] 4.3 renderer 导出菜单接入

## 5. 旧 Python 库自动迁移

- [x] 5.1 src/persistence/legacyLibrary.ts：扫描→转换→写入 library/*.dmo + 迁移报告（TDD）

## 6. D.C./D.S. 展开

- [x] 6.1 expandWrittenOrder 实现导航记号（D.C./D.S./Fine/To Coda/Coda + 死循环防护）（TDD）

## 7. 排版打磨

- [x] 7.1 GraceNote 小符头独立绘制（TDD）
- [x] 7.2 折行密度按累计宽度预算（TDD）

## 8. onboarding + 示例曲库

- [x] 8.1 首启 onboarding 覆盖层（React）
- [x] 8.2 内置示例曲（2-3 首）+ 首次种子化

## 9. 验证

- [x] 9.1 全测试栈通过 + typecheck
- [x] 9.2 每项完成后自审代码与测试
- [x] 9.3 verification.md 记录
