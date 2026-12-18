# Design: Quota-Saving CI & Gated Multi-Platform Release Workflow

## 1. Release Plan Resolver (`tools/resolve-release-version.mjs`)
- Extend `resolveReleasePlan({ eventName, ref, refName, packageVersion, existingTags, publish = false })` to return:
  - `{ version, tag, shouldPackage, shouldPublish, createTag }`
- Rules:
  1. `ref` starts with `refs/tags/`: validates `refName === "v" + normalizedPkg`, returns `shouldPackage: true, shouldPublish: true, createTag: false`.
  2. `eventName === "workflow_dispatch"`:
     - If `publish === true`: computes next stable version (same semver bump rule: honors `package.json` if strictly higher than highest stable `v*` tag, otherwise increments patch above highest stable tag), returns `shouldPackage: true, shouldPublish: true, createTag: true`.
     - Otherwise: returns `version: normalizedPkg, tag: "", shouldPackage: true, shouldPublish: false, createTag: false`.
  3. All other events (`push` to `main`, `pull_request`, etc.):
     - Returns `version: normalizedPkg, tag: "", shouldPackage: false, shouldPublish: false, createTag: false`.
- In CLI `main()`, read `publish = process.env.RELEASE_PUBLISH === "true"` and write `should_package=${plan.shouldPackage}` to `GITHUB_OUTPUT`.

## 2. Optional CI Wheel Cache Override (`desktop/runtime.cjs`)
- In `prepareRuntime(...)`:
  ```js
  const uvCacheDir = String(process.env.DRUMAIO_UV_CACHE_DIR || '').trim() || join(runtimeRoot, 'uv-cache');
  ```
- Production runs never set `DRUMAIO_UV_CACHE_DIR`, preserving identical per-user `runtimeRoot/uv-cache` isolation.
- CI packaged smoke runs still use a brand-new temporary `DRUMAIO_DATA_DIR`, fresh `environment` venv, fresh `python` install dir, and bundled `assets/tools/uv`, while reading wheel archives from the runner's `uv cache dir`.

## 3. Workflow Structure (`.github/workflows/release.yml`)
- `concurrency`:
  - `group: build-${{ github.workflow }}-${{ github.ref }}`
  - `cancel-in-progress: ${{ !startsWith(github.ref, 'refs/tags/') && github.event_name != 'workflow_dispatch' }}`
- Job `ci` (`ubuntu-22.04`, 1×):
  - Checkout (`fetch-depth: 0`), Node 22 + npm cache, `uv` + lockfile cache, resolve release plan (`RELEASE_PUBLISH: ${{ inputs.publish || false }}`), `npm ci`, `npm run build`, `npm test`, `pytest`.
- Job `build` (`needs: ci`, `if: needs.ci.outputs.should_package == 'true'`):
  - Matrix: `windows-latest (x64)`, `macos-15-intel (x64)`, `macos-latest (arm64)`, `ubuntu-22.04 (x64)`.
  - Restores npm cache, uv cache, and Electron/electron-builder cache.
  - Stamps release version when `should_publish == 'true'`.
  - Runs `npm run build`; runs `npm test` + `pytest` on non-Linux runners (Linux was just verified in `ci` on the exact same `ubuntu-22.04` image and commit!).
  - Packages via `node tools/dist.mjs --publish never --${{ matrix.arch }}`.
  - Exports `DRUMAIO_UV_CACHE_DIR` from `uv cache dir` and runs `tools/smoke-package.mjs` (under `xvfb-run` on Linux).
  - Uploads platform artifacts (3-day retention).
- Job `publish` (`needs: [ci, build]`, `if: needs.ci.outputs.should_publish == 'true'`):
  - Normalizes artifact names, runs optional SignPath Windows signing, generates dual-arch Homebrew Cask `drumaio-studio.rb`, writes `SHA256SUMS.txt`, creates GitHub Release (with `--target` when `create_tag == 'true'`, `--verify-tag` otherwise), and updates optional Homebrew Tap.
