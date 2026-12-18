# Proposal: Quota-Saving CI & Gated Multi-Platform Release Workflow

## Problem / Motivation
- `.github/workflows/release.yml` previously ran a full 4-platform packaging, smoke-test, and auto-release matrix (`ubuntu-22.04`, `windows-latest`, `macos-latest`, `macos-15-intel`) on every single `push` to `main` and every `pull_request`, with `cancel-in-progress: false`.
- Because GitHub Actions bills macOS runners at 10× and Windows at 2×, each routine push consumed ~300+ billable minutes—exhausting the free private-repo quota in ~6 pushes.
- Additionally, during packaged smoke runs (`tools/smoke-package.mjs`), `desktop/runtime.cjs` downloaded all Python wheels into a fresh temporary `uv-cache` even though `setup-uv` had already populated the local runner's `uv` cache moments earlier, adding 6–8 extra minutes (60–80 billable minutes per macOS runner) per release.

## Goals
1. **Cheap Fast CI on Routine Pushes & PRs (~99% quota savings)**:
   - Run only a lightweight `ubuntu-22.04` `ci` job (`npm run build`, `npm test`, `pytest`) on `push` to `main` and `pull_request`, with `cancel-in-progress: true` for non-release runs.
2. **Gated 4-Platform Packaging & Release Only on Tags or Manual Dispatch**:
   - Run the 4-platform `build` matrix (`windows-latest`, `macos-latest`, `macos-15-intel`, `ubuntu-22.04`) and `publish` job only when triggered by a `v*` tag push or manual `workflow_dispatch`.
   - Support a `publish` boolean input on `workflow_dispatch`: `false` (default) performs a 4-platform packaging dry-run with uploaded artifacts; `true` auto-computes the next semver version, tags, and publishes a full GitHub Release after all 4 platforms pass.
   - Gate `build` behind `ci` (`needs: ci`) so failing builds/tests never launch expensive macOS/Windows runners.
3. **Faster Release Runs via Safe CI Caches**:
   - Cache Electron and `electron-builder` binaries via `actions/cache@v4`.
   - Allow `desktop/runtime.cjs` to honor an optional `DRUMAIO_UV_CACHE_DIR` env override (unused in production) so CI packaged smoke tests still create a fresh isolated `DRUMAIO_DATA_DIR` and `environment` venv from scratch via bundled `uv` while avoiding re-downloading ~1.5 GB of PyTorch/demucs wheels a second time on the same runner.
4. **Preserve Full Release Quality & Dual-Arch Homebrew Cask**:
   - Keep all 4 platforms intact for every tag/manual release; never publish unless every platform passes build, tests, packaging, and packaged first-launch smoke.
