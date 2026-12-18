# Drumaio Studio

Independent Electron desktop workbench. Before behavior changes, read the active OpenSpec proposal/design/tasks under `openspec/changes/`; update tests before implementation. Do not copy user songs, cached models, API keys, environments or release binaries into source control.

The Python editor runs from bundled read-only code, with writable `DRUMAIO_DATA_DIR`. Never make it depend on a sibling Drummer checkout. `desktop/main.cjs` owns the private runtime, authenticated local session and OS-encrypted credentials; renderer code has no Node access. DMO contract is documented in `DMO-FORMAT.md`; exact-time conversion and refusing unsupported data are required. Do not round rational tuplets, suppress notes, or change a suffix to pretend it is another format.

Checks: `npm run build`, `npm test`, `uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider`. Test first launch with a temporary user directory and the packaged app, not only an already-prepared dev environment. Tag releases must pass every platform build before publishing. Report unverified platforms/format semantics accurately.
