# 发布与签名

打包入口是 `tools/dist.mjs`（`npm run dist` 等价于 `node tools/dist.mjs --publish never`）：
先跑 `tools/build.mjs`（渲染器 + 主进程包）与 `tools/prepare-runtime.mjs`，再调用
electron-builder，其余参数原样转交。

```bash
npm run dist                 # 当前平台安装包，输出到 dist/
node tools/dist.mjs --dir    # 只生成可运行的应用目录，不做安装包，快
```

| 平台 | 产物 |
| --- | --- |
| Windows | NSIS 安装程序 `.exe`、便携版 `.exe` |
| macOS | `.dmg`（安装）、`.zip` |
| Linux | `.AppImage`、`.deb` |

只能在对应系统上打对应平台的包；三平台一起打交给 GitHub Actions
（`.github/workflows/release.yml`，推送 `v*` 标签触发）。

## 签名

目前三个平台都**没有配置签名证书**：secret 留空时 `tools/dist.mjs` 会忽略空值，
macOS 自动退回 **ad-hoc 签名**（Apple 芯片的 Mac 会把完全没签名的应用报成
“已损坏”，ad-hoc 签名后只是提示“无法验证开发者”，在系统设置里放行即可）；
Windows/Linux 保持未签名。发布说明里如实标注未签名状态。

### macOS 启用 Developer ID 签名与公证

1. 在 Apple Developer 后台创建 **Developer ID Application** 证书，导入钥匙串后导出为 `.p12`。
2. 在 GitHub 仓库的 Settings → Secrets and variables → Actions 里添加：

   | Secret | 内容 |
   | --- | --- |
   | `MAC_CERTIFICATE_P12_BASE64` | `base64 -i cert.p12` 的输出 |
   | `MAC_CERTIFICATE_PASSWORD` | 导出 `.p12` 时设的密码 |
   | `APPLE_ID` | 开发者账号的 Apple ID |
   | `APPLE_APP_SPECIFIC_PASSWORD` | 在 appleid.apple.com 生成的 App 专用密码 |
   | `APPLE_TEAM_ID` | 开发者团队 ID |

   配齐后 workflow 不用改，electron-builder 自动签名并提交公证。
   （若共用 App Store Connect API Key 进行公证，也可改为设置 `APPLE_API_KEY_BASE64`、`APPLE_API_KEY_ID`、`APPLE_API_ISSUER`，workflow 会自动解码为 `.p8` 并传入打包环境。）

本机打签名包：`CSC_NAME="Developer ID Application: 名字 (团队ID)" npm run dist`。

### Windows 启用签名（开源免费：SignPath Foundation / 商业证书）

- **开源免费方案（推荐，SignPath Foundation）**：仓库改为 Public（MIT 协议）后，向 [SignPath Foundation](https://signpath.org/) 申请开源签名，并在 GitHub Repository Secrets / Variables 配置即可自动签发 Windows `.exe` 安装包与便携版：
  - **Secret**：`SIGNPATH_API_TOKEN`
  - **Variables**：`SIGNPATH_ORGANIZATION_ID`、`SIGNPATH_PROJECT_SLUG`（默认 `drumaio-studio`）、`SIGNPATH_SIGNING_POLICY_SLUG`（默认 `release-signing`）、`SIGNPATH_ARTIFACT_CONFIGURATION_SLUG`（默认 `windows-installers`）
  - 未配置上述变量时，`release.yml` 会自动跳过签名步骤，不影响发布流程。
- **商业证书备用方案**：Accepting SmartScreen prompts works without a certificate; if using a standalone `.pfx`, set `WIN_CERTIFICATE_PFX_BASE64` and `WIN_CERTIFICATE_PASSWORD` in GitHub Secrets. Using Azure Trusted Signing requires additional `win.azureSignOptions` configuration in `electron-builder`.

### macOS 开源发布与 Homebrew Cask

- 每次发布会自动从构建产物生成 `drumaio-studio.rb`（双架构 `arm64`/`x64` DMG，内含 `postflight` 自动清除 `com.apple.quarantine`）并上传到 Release 附件。
- 如你建立了自己的 Homebrew Tap 仓库（例如 `wantongwangelec-source/homebrew-tap`），在 GitHub 配置：
  - **Secret**：`HOMEBREW_TAP_TOKEN`（对该 Tap 仓库有 `contents: write` 权限）
  - **Variable**：`HOMEBREW_TAP_REPO`（例如 `wantongwangelec-source/homebrew-tap`）
  发布流程会在 Release 完成后自动推送更新 `Casks/drumaio-studio.rb`，用户即可直接执行：
  ```sh
  brew install --cask wantongwangelec-source/tap/drumaio-studio
  ```

### 双轨分发：Cloudflare R2（0 流量费加速镜像）+ GitHub Releases 与清单签名

- 发布工作流会自动通过 `tools/generate-release-manifest.mjs` 生成 `latest.json`（含全平台 SHA-256、文件大小与 R2 / GitHub 双线路 URL），并上传至 GitHub Releases 与 Cloudflare R2（当仓库配置了以下 Secrets / Variables 时自动开启，通过零外部依赖的 `tools/sync-r2.mjs` 上传）：
  - **Secrets**：
    - `R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`（Cloudflare R2 API Token，仅授予目标 Bucket 的 Object Read & Write 权限）
    - `UPDATE_MANIFEST_SIGNING_KEY_PEM`（Ed25519 私钥 PEM，通过 `node tools/generate-release-manifest.mjs --keygen` 本地生成，私钥仅放 GitHub Secret、绝不入库；对应公钥已写入 `package.json -> drumaioUpdate.manifestPublicKeyPem`）
  - **Variables**：
    - `R2_BUCKET`（R2 存储桶名称，例如 `drumaio-releases`）
    - `R2_ACCOUNT_ID`（Cloudflare 32 位 Account ID，用于构造 `https://<account-id>.r2.cloudflarestorage.com`；也可直接填 `R2_ENDPOINT`）
    - `R2_PUBLIC_BASE_URL`（默认 `https://dl.wantongwang-elec.com`，在 R2 Bucket Settings → Custom Domains 一键绑定并启用 CORS `GET`/`HEAD`）
- **首次启动国内加速**：`desktop/runtime.cjs` 自动检测中国大陆时区/语言并注入免费公共加速镜像（阿里云 PyPI、npmmirror Python 与 `hf-mirror.com`）；若镜像异常自动回退官方源，也可通过 `DRUMAIO_RUNTIME_MIRROR=cn|official` 强制覆盖。

### 公开仓库上线前检查清单

1. Git 历史已审计：仅含代码、鼓点采样与非敏感测试夹具，无 API Key、`license-keys/` 私钥或个人曲库。
2. `LICENSE` 已切换为 MIT，开源更新说明与设置页 Token 文案已切换为公开仓库优先。
3. 在 GitHub 仓库 Settings → General 将可见性由 Private 改为 **Public** 后，即可前往 SignPath Foundation 递交审核并配置 Secret/Variables。

### 应用内一键更新（GitHub Releases）

- **支持形态**：
  - **Windows 免安装版**（`-portable.exe`）：自动下载并校验 `MZ` 与 SHA-256，重启后原子替换并在启动失败时自动回滚。
  - **Windows NSIS 安装版**（`-win-<arch>.exe`）：自动下载并校验 `MZ` 与 SHA-256，保存编辑退出后静默安装（若安装目录需要管理员权限则拉起 UAC）并重新启动新版。
  - **macOS 安装包**（`-mac-<arch>.zip`）：当 `Drumaio Studio.app` 位于 `应用程序 (Applications)` 目录运行时，自动下载、校验 `PK` 与 SHA-256、`ditto` 解压并原子替换 `.app` 包，失败自动回滚；若直接从 `.dmg` 镜像或隔离区运行，设置页会提示先拖入 `Applications`。
- **仓库公开迁移**：当前私有仓库需在设置中填写只读 GitHub Token；将仓库改为公开（或迁移到公开仓库并同步修改 `package.json` 的 `drumaioUpdate.repo`）后，客户端无需 Token 即可直接检查并下载更新。

### 用户首次打开（未签名时）

- **macOS**：提示无法验证开发者 → “系统设置 → 隐私与安全性”底部点“仍要打开”，
  或终端执行 `xattr -dr com.apple.quarantine /Applications/Drumaio\ Studio.app`。
- **Windows**：SmartScreen 提示 → “更多信息 → 仍要运行”。

## 发布流程

1. **日常提交 / PR（省额度轻量 CI）**：向 `main` 推送或提 PR 时，`.github/workflows/release.yml` 仅在 `ubuntu-22.04`（1× 计费）运行 `npm run build`、`npm test` 和 `pytest`（并自动取消同一分支上过期的旧运行），**不触发** macOS / Windows 打包，避免日常提交消耗大量 Actions 额度。
2. **正式发版方式一（推送 `v*` 标签）**：更新 `package.json` 中的 `version` 并推送同名标签（或通过 Actions 页面的 *Create release tag* 工作流）：

   ```bash
   git tag v0.4.0
   git push origin v0.4.0
   ```

3. **正式发版方式二（Actions 页面一键发版 / 试打包）**：在 GitHub Actions 页面手动运行 *Build and release*（`workflow_dispatch`）：
   - 勾选 `publish = true`：先过 Ubuntu CI 门禁，再自动计算下一个稳定版本号（若 `package.json` 的 `version` 高于已有 `v*` 标签则直接采用，否则递增最高稳定标签的 patch 号），四平台全部通过打包与安装后冒烟测试后自动创建标签并发布正式 Release。
   - 保持 `publish = false`（默认）：仅执行四平台打包、冒烟测试与 Artifact 上传（保留 3 天），不创建标签或 Release。
4. **多平台门禁与缓存**：四平台打包矩阵（Windows x64、macOS arm64、macOS Intel x64、Linux x64）始终由 `ci` 门禁前置，并启用 Electron 二进制缓存与 `uv` wheel 缓存复用（冒烟仍使用全新隔离临时 `DRUMAIO_DATA_DIR`）。中转 Artifact 仅保留 1 天，并在 `publish` 完成后自动清理本次运行的所有临时 Artifact，避免占用私有仓库的 500 MB Actions Storage 限额。任一平台失败则不打标、不出 Release；全部成功后由 `publish` 生成双架构 `drumaio-studio.rb` 与 `SHA256SUMS.txt` 并发布正式 Release。
5. **本机直传 GitHub Releases（绕过 Actions 额度限制）**：当 Actions 额度耗尽或只需本机出包时，可在各平台电脑直接运行 `tools/local-release.mjs`（先完成打包与安装后冒烟测试，自动规范文件名并增量合并 `SHA256SUMS.txt`，直接传到 GitHub Releases，不消耗任何 Actions Storage）：

   ```bash
   # 在 macOS (Apple Silicon) 上打包并上传到 v0.3.2 Draft Release：
   node tools/local-release.mjs --version 0.3.2

   # 在 Windows 机器上补充打包 Windows NSIS + 便携版，并合并上传到同一个 v0.3.2 Draft Release：
   node tools/local-release.mjs --version 0.3.2

   # 所有需要的平台包传齐后，加 --publish（或在 GitHub Release 页面点 Publish release）正式发布：
   node tools/local-release.mjs --version 0.3.2 --publish
   ```

## 许可密钥

许可系统用 Ed25519 签名（`src/license/license.ts`）。公钥随应用分发
（`assets/license-public.pem`），私钥保存在本地 `license-keys/` 目录（已 gitignore，
**绝不入库**）。生成与签发：

```bash
node tools/license-keygen.mjs keygen --out license-keys/   # 生成密钥对
node tools/license-keygen.mjs sign --keys license-keys/ --licensee <邮箱> --plan <plan> ...
```

公钥未随应用提供时许可系统为 `disabled`（全功能可用，如实返回原因）。

## 数据与日志位置

| | Windows | macOS | Linux |
| --- | --- | --- | --- |
| 应用数据（曲库/设置/许可） | `%APPDATA%/Drumaio Studio` | `~/Library/Application Support/Drumaio Studio` | `~/.config/Drumaio Studio` |
| 崩溃日志 | 同上 `logs/crash.log` | 同上 | 同上 |
