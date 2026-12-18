# Proposal: Public Open-Source Release & Dual-Channel Global/CN Distribution

## Goal
Prepare Drumaio Studio for public open-source distribution under `wantongwangelec-source/drumaio-studio` with fast, reliable downloads, first-launch runtime setup, and SHA-256/Ed25519-verified in-app auto-updates for both Mainland China and international users.

## Problem Statement
1. **Single-point GitHub dependency in updater**: `desktop/updater.cjs` currently only queries `api.github.com/repos/<repo>/releases/latest` and downloads from `objects.githubusercontent.com`. Users in Mainland China frequently experience severe throttling, resets, or IP-level 60 req/hr unauthenticated API rate limits.
2. **First-launch Python/uv runtime & AI model stalls in China**: `desktop/runtime.cjs` invokes `uv sync --managed-python` without regional mirror acceleration, causing downloads from GitHub (`python-build-standalone`), `pypi.org`, and HuggingFace to stall or time out for domestic users.
3. **Repository migration**: Metadata, updater defaults, Homebrew cask generator, local release script, and docs still reference the private `wantongwangelec-source/drumaio-studio` repository instead of the public `wantongwangelec-source/drumaio-studio` repository.
4. **No official website download page**: `wantongwang-elec.com/drummer/` only distributes mobile/TV builds and lacks a dedicated Drumaio Studio desktop download page with OS/arch detection and dual CN/Global mirrors.

## Proposed Solution
1. **Signed Release Manifest (`latest.json`) & Dual-Channel Updater**:
   - Introduce `tools/generate-release-manifest.mjs` to produce a deterministic `latest.json` (plus optional Ed25519 signature) referencing both Aliyun OSS/CDN (`https://dl-cn.wantongwang-elec.com/releases/v<ver>/...`) and GitHub Releases (`https://github.com/wantongwangelec-source/drumaio-studio/releases/download/v<ver>/...`).
   - Upgrade `desktop/updater.cjs` and `desktop/update-manager.cjs` to support manifest-based discovery and multi-mirror fallback downloads (`auto` / `cn` / `global`), preserving strict HTTPS host allowlists, exact byte-length validation, `PK`/`MZ` magic byte checks, SHA-256 digest verification, optional Ed25519 manifest signature verification, and full backwards compatibility with GitHub Release API + optional private token.
   - Surface a download mirror preference (`auto` / `cn` / `global`) in the Updates settings tab without breaking existing callers.
2. **Mainland China First-Launch Runtime Mirror Acceleration**:
   - Upgrade `desktop/runtime.cjs` to automatically detect Mainland China environments (or respect `DRUMAIO_RUNTIME_MIRROR=auto|cn|official`) and inject `UV_DEFAULT_INDEX`, `UV_PYTHON_INSTALL_MIRROR`, `HF_ENDPOINT`, `UV_HTTP_TIMEOUT`, and `UV_HTTP_RETRIES` when not explicitly overridden by the user, with automatic fallback to official upstream endpoints if mirror sync fails.
3. **Public Repo Migration & Automated CI Mirroring**:
   - Migrate all default repository metadata to `wantongwangelec-source/drumaio-studio`.
   - Extend `.github/workflows/release.yml` and `tools/local-release.mjs` to generate `latest.json`, upload it to GitHub Releases, and automatically sync release binaries + `latest.json` + `SHA256SUMS.txt` to Aliyun OSS when configured via repository secrets/variables.
4. **Official Website Download Page (`wantongwang/drummer/download/studio/`)**:
   - Add a localized static download page integrated into `wantongwang/drummer/build.js` that reads `latest.json`, detects OS/architecture, defaults Mainland China visitors to the Aliyun CDN line and international visitors to GitHub Releases with one-click switching, and displays SHA-256 digests and install guidance.
