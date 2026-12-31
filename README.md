# Drumaio Studio / 鼓谱工作台

## In-app updates

Open **Updates / 更新**. Packaged builds can check the latest stable GitHub Release at startup and every six hours. Automatic checks and downloads can be disabled. **Save and restart** saves edits and checks that analysis and imports have finished before restarting. Windows portable, Windows NSIS and supported macOS app bundles can install in place after verification of SHA-256 and file size. Windows portable and macOS bundle updates can roll back on failed startup. Songs and settings remain in user data.

For public open-source releases on `wantongwangelec-source/drumaio-studio`, **no GitHub token is needed**. The updater checks official multi-channel signed manifests (`dl.wantongwang-elec.com` via Cloudflare R2, `wantongwang-elec.com`, and GitHub Releases) with automatic regional selection and failover, verifying exact size, executable headers, SHA-256 digests, and Ed25519 manifest signatures. A fine-grained read-only token is optional and only required for private forks. It is encrypted by the OS locally, never bundled or stored in scores, and never forwarded to download CDNs. Errors are shown in Updates and permit retry.

**v0.1.1 and v0.2.0–v0.2.1 require one manual upgrade** to the corrected updater (v0.2.2+). Earlier portable handoff was affected by Windows PowerShell exiting in detached mode. Linux and macOS launched from a disk image or App Translocation use the official Release page for manual installation. Downloads never force a restart.

Independent Electron workbench for drum notation and practice by [Drumaio](https://wantongwang-elec.com/drummer/). Chinese/English UI, Light and dark themes, editable drum grids and notation, playback/backing tracks, tuplets, dynamics, source review, printing/PDF, dynamic score video recording, and score conversion.

## Download / 下载

- **Official Download Page (China High-Speed CDN & Global)**: [wantongwang-elec.com/drummer/download/studio/](https://wantongwang-elec.com/drummer/download/studio/)
- **GitHub Releases**: [wantongwangelec-source/drumaio-studio/releases](https://github.com/wantongwangelec-source/drumaio-studio/releases) (Windows x64, macOS Apple Silicon/Intel, Linux x64).

- **macOS (Ad-hoc signed, not notarized)**: Drag `Drumaio Studio.app` to `Applications`. If macOS Gatekeeper blocks first launch, allow it in **System Settings → Privacy & Security → Open Anyway**, or run one command in Terminal:
  ```sh
  xattr -dr com.apple.quarantine "/Applications/Drumaio Studio.app"
  ```
  Each release also attaches `drumaio-studio.rb` (Homebrew Cask with automatic quarantine cleanup).
- **Windows**: Includes SignPath Foundation open-source code signing support once configured in repository secrets/variables; unsigned builds can be launched via SmartScreen → **More info** → **Run anyway**.

打开后自动准备独立 Python 环境和依赖，首次启动需要网络。无需手工安装 Python、Node 或 Bun。环境安装失败会显示具体错误，可重试；后续启动复用环境。曲库与缓存保存在系统应用用户目录中，不写安装目录。AI 服务费用、密钥及可访问端点由用户配置。

On first launch the app automatically prepares Python and dependencies in its private user-data directory. An internet connection is required once. No system Python/Node/Bun is required. Failed setup can be retried. Scores stay on the local device.

## AI import / AI 识谱

1. Open **AI settings / AI 设置**. Enter the complete Chat Completions endpoint URL, vision model and API key. The key is encrypted with OS key storage; if OS encryption is unavailable, uncheck persistence to use it for the current session.
2. Open **AI import / AI 导入** and select JPG/PNG, PDF, or video showing drum notation. Maximum 100 MB; up to 24 PDF pages. Videos sample 24 positions and may miss bars.
3. Analyze, read warnings and coverage limitations, then import a **candidate for manual review**. AI results are not verified transcriptions. Invalid responses do not modify the library. Content is sent to the configured service only when analysis is requested.

图像识别保留事件的分数时间、来源、疑点与候选状态。请逐小节人工复核；模型一致或置信度不能证明音符正确。音频自动扒谱、Demucs/DrumSep 和本地 Audiveris 为原工作台的可选研究链路，需要额外运行时和模型，不属于首次启动的基础依赖；未配置时请使用 AI 图片/PDF/鼓谱视频导入及现有谱文件导入。

## Score Check / 扒谱检查

Open **Check** at the bottom left. Transcription notices and suggested edits are in the same panel. Everything runs locally without a model, and every edit can be undone. / 点左下角「检查」，识谱提示和校对建议也在同一面板。全部在本地运行，不需要模型，修改都可撤销。

- **Three levels / 三层校对**: machine rules run at every audio transcription. An Agent can then proofread the arrangement, or settle every disputed stroke against the recording. The score before each Agent pass is kept. / 听音识别后自动做机器校对；可再让 Agent 做编曲校对，或逐处对照录音还原。每次 Agent 校对前的谱都会保留。
- **Playing / 演奏**: finds strokes two hands and two feet cannot play, and offers a fix where only one answer makes sense. / 找出两手两脚打不了的音，答案唯一时给出修复。
- **Structure / 结构**: suggests sections and fills, and writes rehearsal marks that print with the score. / 推断段落和过门，段落标记会随谱打印。
- **Layers / 分层**: shows or plays one layer at a time and tracks which are finished. / 逐层显示、试听并记录进度。
- **Listen / 听辨**: one-band listening, one-beat loops, spectrograms, tone comparison, and comparison with separated drum stems. / 单频段听音、单拍循环、频谱、音色比较，并与分离出的鼓轨核对。
- **Arrange / 编排**: suggests sticking and simplifies a part. / 推算手序，生成简化版本。

## Local AI Agent, MCP, Skills & Live UI Studio / 本地 Agent、MCP 与动态界面

Open **Agent / Agent 工坊** (`#agentToggle`) in the top bar:

- **Built-in Chat Agent**: Supports OpenAI-compatible endpoints (API key encrypted by the OS in the Electron main process, or keyless loopback Ollama/LM Studio) as well as **Local Agent CLI** bridging (`claude`, `codex`, `gemini`, `opencode`, or custom CLI) with automatic MCP injection.
- **Local MCP Server & Stdio Bridge**: Exposes Drumaio's score library, live undoable workbench Command Bus, UI Studio, and Skills over loopback HTTP (`127.0.0.1` + per-session Bearer token) and `build/mcp-stdio.cjs`. Ready-to-copy client config JSON is shown in the **MCP & Policy** tab.
- **AffrescoUI-Inspired Live UI Studio**: Customize theme tokens, layout density, declarative slot panels/buttons/metrics/shortcuts, macros, and `<iframe sandbox="allow-scripts">` widgets without updating the app—stored in `DRUMAIO_DATA_DIR/workspace-ui/` with per-revision rollback and `--safe-ui` / `DRUMAIO_SAFE_UI=1` recovery.
- **Permission Policy & Skills**: Configure `allow` / `ask` / `deny` rules (hard-denying secrets, updater, policy self-modification, and shell access), inspect audit logs, and manage built-in (`assets/skills/`) or custom (`DRUMAIO_DATA_DIR/skills/`) `SKILL.md` workflows.

## Documents / 文件

Single scores save as `.dmo`. Old `.zip` scores remain readable. DMO is a versioned ZIP-based document with a declared schema, score data and optional workbench evidence; see [DMO-FORMAT.md](DMO-FORMAT.md). Drumaio Web and native mobile adapters are maintained in the Drummer repository. Full settings backups remain `.zip`.

Use **Convert / Export** to export DMO, ZIP, JSON, MIDI, MusicXML/MXL, GP3/4/5, GP6/GPX and modern GP7/8. Real encodings and current limits are in [FORMAT-SUPPORT.md](FORMAT-SUPPORT.md). Unrepresentable subdivisions or instruments are rejected instead of silently rounded. Keep DMO for lossless workbench data.

## Development

```sh
npm ci
npm run dev          # Vite HMR hot-reload inside Electron + local FastAPI backend
npm run build        # Build Node parsers + typecheck + Vite production bundle (build/web)
npm run runtime:prepare
npm start            # Run Electron against built production frontend
```

`npm run dev` starts Vite with live HMR in the Electron window while safely proxying `/api/*` to the local Python backend with session auth. `npm start` builds the parsers and `build/web/` frontend, starts Electron and prepares Python automatically. `npm run dist` builds platform artifacts (packaged builds always ignore dev URLs and support active GitHub Release / portable updates). `DRUMAIO_DATA_DIR` can point at a temporary data directory for isolated QA. No path in the app depends on a Drummer checkout. See [SYNC-DRUMMER.md](SYNC-DRUMMER.md) for the shared foundation alignment with Drummer.

```sh
npm test
uv run --frozen --project backend --group dev python -m pytest tests scripts -q -p no:cacheprovider
```

## Release

Pushing to `main` automatically resolves the next `vX.Y.Z` version, runs builds, tests, and startup smoke checks on all 4 platforms, and publishes the tag + GitHub Release (`SHA256SUMS.txt` + `drumaio-studio.rb` included) once every platform passes. You can also run **Create release tag** or push a matching tag manually. See [docs/RELEASE.md](docs/RELEASE.md).

## License & Code Signing Policy

- **License**: Released under the [MIT License](LICENSE). Third-party components retain their respective licenses (see [THIRD_PARTY.md](THIRD_PARTY.md)).
- **Code Signing Policy**: Free code signing on Windows is provided by [SignPath.io](https://signpath.io) when enabled via SignPath Foundation, using a certificate provided by the SignPath Foundation. Builds are produced exclusively from this repository's GitHub Actions workflow (`release.yml`) after all platform tests pass.

## Extraction and migration

The previous Drummer workbench and its library are retained during migration. Import its ZIP/DMO exports through the file picker. Do not point the independent app at the original repository as its data directory. The extracted Python editor and source helpers retain provenance; see [THIRD_PARTY.md](THIRD_PARTY.md).

The preparation screen follows the native OS preferred language and shows Chinese or English once. Progress, errors and retry controls use that language; raw dependency logs are collapsed. The workbench defaults to the OS language and still allows an explicit language choice.
