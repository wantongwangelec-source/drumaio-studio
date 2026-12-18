# Tasks: Quota-Saving CI & Gated Multi-Platform Release Workflow

- [x] 1. Write OpenSpec `proposal.md`, `design.md`, and `tasks.md`
- [x] 2. Update tests first (TDD RED):
  - `tests/release-version.test.mjs`: cover `shouldPackage`, non-packaging push/PR, `workflow_dispatch` dry-run vs `publish: true` auto-bump, tag matching, and `.github/workflows/release.yml` gating/concurrency/4-platform matrix contract
  - `tests/runtime.test.mjs`: cover optional `DRUMAIO_UV_CACHE_DIR` override while preserving `UV_PROJECT_ENVIRONMENT` isolation
- [x] 3. Implement `tools/resolve-release-version.mjs`, `desktop/runtime.cjs`, `.github/workflows/release.yml`, and `docs/RELEASE.md`
- [x] 4. Run full `npm run build`, `npm test`, and `pytest` verification
- [x] 5. Commit and push changes
- [x] 6. Set `retention-days: 1`, auto-delete temporary artifacts after `publish`, and add `tools/local-release.mjs` for direct local GitHub Releases upload without Actions Storage usage
