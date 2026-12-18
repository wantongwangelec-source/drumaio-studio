# Design: Dual-Channel Distribution, Signed Manifest Updater & CN Runtime Mirrors

## 1. Release Manifest Contract (`latest.json`)
`tools/generate-release-manifest.mjs` generates a compact JSON manifest:
```json
{
  "schema": "drumaio-release-manifest-v1",
  "version": "0.3.2",
  "tag": "v0.3.2",
  "repo": "wantongwangelec-source/drumaio-studio",
  "releasedAt": "2026-12-18T00:00:00.000Z",
  "releaseUrl": "https://github.com/wantongwangelec-source/drumaio-studio/releases/tag/v0.3.2",
  "downloadPageUrl": "https://wantongwang-elec.com/drummer/download/studio/",
  "assets": {
    "mac-arm64-zip": {
      "name": "Drumaio.Studio-0.3.2-mac-arm64.zip",
      "size": 170000000,
      "sha256": "<64-hex>",
      "urls": [
        { "region": "cn", "url": "https://dl-cn.wantongwang-elec.com/releases/v0.3.2/Drumaio.Studio-0.3.2-mac-arm64.zip" },
        { "region": "global", "url": "https://github.com/wantongwangelec-source/drumaio-studio/releases/download/v0.3.2/Drumaio.Studio-0.3.2-mac-arm64.zip" }
      ]
    }
  },
  "signature": "<optional-base64-ed25519-over-canonical-payload>"
}
```
- Canonical payload signing: deterministic sorted-key JSON serialization of all fields excluding `signature`.
- Verification:
  - If `drumaioUpdate.manifestPublicKeyPem` is non-empty, manifests from mirror hosts MUST carry a valid Ed25519 `signature`.
  - Every URL in `manifestUrls` and `asset.urls` MUST use `https:`, no embedded credentials, no custom port, and a hostname present in `allowedDownloadHosts` (default: `dl-cn.wantongwang-elec.com`, `wantongwang-elec.com`, `api.github.com`, `github.com`, `release-assets.githubusercontent.com`, `objects.githubusercontent.com`).

## 2. Updater Check & Download Fallback Strategy (`desktop/updater.cjs`)
- Config read from `package.json -> drumaioUpdate`:
  - `repo`: `"wantongwangelec-source/drumaio-studio"`
  - `manifestUrls`: `{ cn: [...], global: [...] }` or ordered array with region hints
  - `allowedDownloadHosts`: trusted host allowlist
  - `manifestPublicKeyPem`: optional Ed25519 public key PEM
- Mirror preference (`auto` | `cn` | `global`):
  - `auto` detects Mainland China via `Intl.DateTimeFormat().resolvedOptions()` (`Asia/Shanghai`, `Asia/Chongqing`, `Asia/Harbin`, `Asia/Urumqi`, or `zh-CN` locale).
  - If a GitHub `token` is provided or a custom non-default `repo` is injected (e.g. private fork or existing GitHub-only tests), the updater uses the GitHub API endpoint first to preserve exact private-repo and test semantics.
  - Otherwise:
    - **CN order**: `https://dl-cn.wantongwang-elec.com/releases/latest.json` → `https://wantongwang-elec.com/drummer/download/studio/latest.json` → `https://github.com/<repo>/releases/latest/download/latest.json` → `https://api.github.com/repos/<repo>/releases/latest`.
    - **Global order**: `https://github.com/<repo>/releases/latest/download/latest.json` → `https://api.github.com/repos/<repo>/releases/latest` → `https://wantongwang-elec.com/drummer/download/studio/latest.json` → `https://dl-cn.wantongwang-elec.com/releases/latest.json`.
- Binary download (`downloadUpdate`):
  - Supports `asset.urls` (ordered by resolved region preference) as well as single `asset.url`.
  - Iterates candidate URLs; on network/HTTP/verification failure, cleans up the `.pending` temp file and tries the next mirror before surfacing an error.
  - Preserves exact byte-size check, `PK`/`MZ` header check, SHA-256 digest check, and `Authorization` header isolation (token is ONLY ever sent to `api.github.com`).

## 3. Mainland China First-Launch Runtime Mirroring (`desktop/runtime.cjs`)
- `resolveRuntimeMirrorMode(env)` resolves `DRUMAIO_RUNTIME_MIRROR` (`auto` | `cn` | `official`), defaulting to `auto`.
- `buildRuntimeEnv(...)` prepares two candidate environments when CN acceleration applies:
  - **CN Mirror Env**: sets `UV_DEFAULT_INDEX=https://mirrors.aliyun.com/pypi/simple/`, `UV_PYTHON_INSTALL_MIRROR=https://registry.npmmirror.com/-/binary/python-build-standalone`, `HF_ENDPOINT=https://hf-mirror.com`, `UV_HTTP_TIMEOUT=120`, `UV_HTTP_RETRIES=5` — ONLY for keys not already provided by the caller's environment.
  - **Official Env**: leaves index/mirror env vars unset (user overrides still honored).
- During `uv sync`, if CN mirror sync fails, `prepareRuntime` automatically retries once using the official upstream environment before failing.

## 4. CI / Release & Website Integration
- `.github/workflows/release.yml`:
  - Generates `artifacts/latest.json` (signed if `secrets.UPDATE_MANIFEST_SIGNING_KEY_PEM` exists; includes CN mirror URLs when `vars.CN_MIRROR_BASE_URL` or `vars.ALIYUN_OSS_BUCKET` is configured, defaulting to `https://dl-cn.wantongwang-elec.com`).
  - Uploads `latest.json` alongside installers and `SHA256SUMS.txt` to GitHub Releases.
  - Optional Aliyun OSS upload step (enabled when `secrets.ALIYUN_OSS_ACCESS_KEY_ID`, `secrets.ALIYUN_OSS_ACCESS_KEY_SECRET`, `vars.ALIYUN_OSS_BUCKET`, and `vars.ALIYUN_OSS_ENDPOINT` are configured) using `ossutil` with immutable cache headers on `/releases/v<ver>/` and 5-minute cache headers on `/releases/latest.json`.
  - Dynamically formats macOS release notes depending on whether Apple Developer ID signing/notarization secrets were configured.
- `wantongwang/drummer/download/studio/`:
  - Built by `wantongwang/drummer/build.js` into `dist/download/studio/<lang>/index.html` + root language redirect + fallback `dist/download/studio/latest.json`.
  - Client-side script hydrates from `https://dl-cn.wantongwang-elec.com/releases/latest.json` (or same-origin/GitHub fallback), detects OS & Apple Silicon/Intel, and provides dual CN/Global download lines with SHA-256 display.
