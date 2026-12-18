"""Serve built Vite SPA assets (build/web/) with safe path resolution."""
import os
from pathlib import Path
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse


def install_web_assets(app, studio):
    @app.get("/", response_class=HTMLResponse)
    def index():
        spa_index = Path(studio.CODE_ROOT) / "build" / "web" / "index.html"
        if spa_index.is_file():
            return HTMLResponse(
                spa_index.read_text(encoding="utf-8"),
                headers={"Cache-Control": "no-store"},
            )
        if os.environ.get("DRUMAIO_REQUIRE_SPA") == "1":
            return JSONResponse(
                {"error": "Built SPA bundle missing (build/web/index.html)"},
                status_code=503,
            )
        legacy = Path(studio.__file__).with_name("omr_studio.html")
        return HTMLResponse(
            legacy.read_text(encoding="utf-8"),
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/assets/{asset_path:path}")
    def web_asset(asset_path: str):
        assets_root = (Path(studio.CODE_ROOT) / "build" / "web" / "assets").resolve()
        if not assets_root.is_dir():
            return JSONResponse({"error": "Not found"}, status_code=404)
        candidate = (assets_root / asset_path).resolve()
        try:
            candidate.relative_to(assets_root)
        except ValueError:
            return JSONResponse({"error": "Forbidden"}, status_code=404)
        if not candidate.is_file():
            return JSONResponse({"error": "Not found"}, status_code=404)
        return FileResponse(str(candidate))
