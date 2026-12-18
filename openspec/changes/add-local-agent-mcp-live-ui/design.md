# Design: 本地 AI Agent、MCP、Skills、动态 UI 覆盖层与内置对话 Agent

## 1. 总体架构

```
External Local Agents (Claude Code / Cursor / Codex / Antigravity)
   │  stdio (build/mcp-stdio.cjs) or Loopback HTTP (POST /mcp + Bearer token)
   ▼
Electron Main (desktop/main.cjs)
   ├── mcp-server.cjs (127.0.0.1 loopback + timingSafeEqual Bearer + mcp-bridge.json 0600)
   ├── agent-runtime.cjs (OpenAI-compatible Tool Loop + Local CLI MCP-injected bridge)
   ├── agent-settings.cjs (OS safeStorage 加密 Key，readPublic() 仅返回 hasKey)
   ├── tool-registry.cjs ──► agent-policy.cjs (allow / ask / deny + HARD_DENY_CATEGORIES)
   │         ├──► Backend FastAPI (127.0.0.1 + X-Drumaio-Session)
   │         ├──► workspace-ui.cjs (DRUMAIO_DATA_DIR/workspace-ui/current.json + history/)
   │         ├──► skills-manager.cjs (assets/skills/ + DRUMAIO_DATA_DIR/skills/)
   │         └──► IPC workbench-command ──► Renderer Command Bus
   │                                            ├── App.tsx (BoundedHistory + findCoveringTuplet)
   │                                            ├── OverlayRenderer (L1/L2/L3 + ErrorBoundary)
   │                                            └── ApprovalModal (ask 语义 Diff 确认)
```

## 2. 安全边界与零外部依赖约束

1. **打包规则兼容**：`package.json` 的 `build.files` 排除了 `node_modules/**/*`，因此 `desktop/*.cjs` 只能依赖 Node.js 内置模块（`node:http`、`node:crypto`、`node:fs/promises`、`node:child_process`、`node:path`、`node:os`）和 `electron`。`desktop/mcp-stdio.cjs` 由 `tools/build.mjs` 使用 `esbuild` 打包到 `build/mcp-stdio.cjs`（`extraResources` 已包含 `build/**/*`）。
2. **主进程权威与隔离**：渲染进程保持 `nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`；所有新 `ipcMain.handle` 均校验 `trusted(event)`。
3. **凭据不外泄**：`agent-settings.cjs` 的 `readPublic()` 只暴露 `{ hasKey: boolean, ... }`，不向渲染层下发解密后的 API Key；所有带密钥的 Chat Completions 请求在主进程发出。
4. **不可覆盖硬拒绝 (`HARD_DENY_CATEGORIES`)**：`secrets`、`updater`、`policy`、`shell`、`fs-outside-data` 无论策略配置如何都强制返回 `deny`。
5. **DMO 与编曲不变量**：`commandBus.ts` 执行 `edit_cells` 时必须通过 `findCoveringTuplet` 校验，拒绝向连音覆盖格写入直拍音符；所有编辑经 `mutateSong` 进入 `BoundedHistory`。

## 3. AffrescoUI 启发式 `WorkspaceUISpec` v1

- **存储位置**：`DRUMAIO_DATA_DIR/workspace-ui/current.json`，历史快照位于 `DRUMAIO_DATA_DIR/workspace-ui/history/rev-<N>.json`。
- **三层能力**：
  - **L1 主题与密度**：`themeTokens`（合法 CSS 变量白名单覆盖，先调用 `applyTheme()` 再叠加，删除 token 自动恢复底色）、`density`（`default` | `compact` | `spacious`）。
  - **L2 声明式插槽、节点、状态与交互**：`slots`（支持 `topbar.extra`、`toolbar.extra`、`workspace.top`、`rightDock.widgets`，并可配置非保护控件显隐/顺序）、`nodes`（`panel` / `row` / `column` / `text` / `button` / `badge` / `metric` / `toggle` / `slider`）、`state`、`computed`（基于安全递归下降表达式求值器 `expression.ts`，禁止 `__proto__`/`constructor`/`prototype` 与任意函数调用）、`shortcuts`（映射键位到白名单动作或宏）。
  - **L3 宏与隔离微件**：`macros`（多步受控动作序列）与 `widgets`（在 `<iframe sandbox="allow-scripts">` 中渲染，严禁 `allow-same-origin`，仅通过 `postMessage` 发送受控 `widget:dispatch` 请求白名单动作）。
- **兜底与自愈**：`OverlayErrorBoundary` 捕获任何渲染异常并提供一键回滚；启动支持 `DRUMAIO_SAFE_UI=1` 或 `--safe-ui` 跳过覆盖层。

## 4. Built-in Agent 双模架构

- **OpenAI-compatible 模式**：用户填写 Endpoint URL、Model、API Key（或本机 Ollama/LM Studio 无密钥地址），主进程运行有界 ReAct 循环（最多 8 轮工具调用），注入当前激活的 Skills 与全部已注册工具。
- **Local Agent CLI 桥接模式**：主进程检测本机 `claude`、`codex`、`gemini`、`opencode` 等已安装 CLI；发送消息时由主进程生成临时 `0600` MCP 配置文件，将本实例的 `DRUMAIO_MCP_URL` 与 `DRUMAIO_MCP_TOKEN` 注入给本地 CLI 子进程，在任务结束或取消时立即销毁临时配置文件。

## 5. Post-E2E Hardening & Shuffle (`grooveFeel`) Support

1. **`classify_video` 480p 缩放修复**：在 `scripts/omr_studio.py` 中抽取 `classify_chart_frame(img)`，若输入帧高度 `< 900` 则先双三次放大至高度 `960` 再检测 `OC.staff_lines` / `OC.systems`，避免无 Cookie 下载的 480p 动态鼓谱被误判为音乐视频并路由到缺少 `pretty_midi` 的 ADT。
2. **Windows CLI Shim 解析修复**：`desktop/agent-runtime.cjs` 的 `detectLocalClis()` 在 Windows 下通过 `pickPreferredCliPath()` 优先匹配 `.exe > .cmd > .bat > .com`，避免命中 npm 无后缀 bash shim（如 `npm/claude`）导致 `spawn` 失败。
3. **MCP 工具扩展**：`desktop/tool-registry.cjs` 补充 `fetch_video_url`、`process_video`、`set_groove_feel` 与 `edit_tuplet`（共 29 个工具）。
4. **Shuffle (`grooveFeel`) 无损支持**：
   - DMO v1 / JSON / ZIP 支持可选 `pattern.grooveFeel`（`"straight" | "shuffle-8"`，默认 `"straight"`），表示每拍 16 分格按精确有理数位置 `[0, 1/3, 2/3, 5/6]`（32 分半格相应偏移 `+1/12` 拍）进行三连音摇摆解释。
   - WebAudio 播放引擎 (`web/src/workbench/audio/engine.ts`) 通过 `cellOffsetInBeats(ci, grooveFeel)` 与直拍网格/BGM 时间轴精确对齐；编辑器工具栏提供 `#grooveFeel` 切换且纳入 `BoundedHistory` 撤销栈。
   - 格式转换 (`scripts/score_formats.py`)：DMO/JSON/ZIP 原样保留 `grooveFeel`；MIDI 按精确三连音分数时间导出；MusicXML/GP 等暂不支持全局 Swing 语义或会丢失节奏关系的格式显式拒绝转换，严守不静默降级原则。

## 6. Natural Drum Score Spacing Toggle (`naturalSpacing`)

- **开关与默认行为**：新增 `naturalSpacing` 布尔偏好（默认 `false`），默认保持严格的 16 分均分小节与音符网格对齐，方便与下方 16 分鼓点网格逐格对照；打开开关后切换为音乐印刷级的“自然间距”排版，不再将每个音符机械均分到等宽的 16 分格，也不再强制整行各小节严格等宽。
- **持久化**：
  - 桌面主进程 (`desktop/main.cjs`) 的 `preferences-read` / `preferences-write` 持久化 `naturalSpacing?: boolean` 至 `DRUMAIO_DATA_DIR/preferences.json`。
  - React SPA (`desktopBridge.ts`) 同步保存 `drumaio.naturalSpacing` 到 `localStorage` 并通过桌面桥接读写；传统/录音视图 (`omr_studio.html`) 保存 `studio.naturalSpacing` 到 `localStorage`。
- **光学间距模型**：
  - 小节内事件跨度采用亚线性幂律加权：`w(du) = rod + du^0.6`，其中 `rod = 0.55 + (hasGrace ? 0.35 : 0) + (hasDot ? 0.18 : 0) + (has32nd ? 0.15 : 0)`，同步对齐上声部、下声部与连音在相同 `u32` 起始时刻的 X 坐标；全小节休止紧凑排版。
  - React 系统行以各小节原有的宽度单位为基准，以音符密度微调，最大偏移为原宽度的 22%。整行总宽与均分模式一致，保留 32 分加宽与手动换行留下的行尾空白。
- **动态鼓谱游标与点击定位同步**：
  - `renderScoreSystem` 在开启自然间距时在宿主容器挂载 `_naturalSpacingMap`（记录各小节 `contentStartX`、`contentWidth` 与单调 `anchors: [{ u32, x }]`）。
  - `scripts/omr_studio_editor.js` 提供 `scoreNaturalCursorFraction` 与 `scoreNaturalPointerCell`，通过分段线性插值与反演让播放黄线游标、点击跳转及 1080p MP4 录制与非均匀音符严格对齐。
- **React SPA 集成**：
  - `web/src/drummer-shared/utils/vexflowRenderer.ts` 与 `VexFlowStave.tsx` 新增可选 `spacingMode?: "grid" | "natural"`：`"grid"` 模式将非休止符/休止符/连音对齐到线性 16 分网格坐标（并固定滚奏 `Tremolo` 位置）；`"natural"` 模式启用 `Formatter({ softmaxFactor: 5, globalSoftmax: true })` 光学排版。
  - `EditorToolbar.tsx` (`#naturalSpacingBtn`) 管理默认设置；`PerformanceModal` 在顶部栏提供独立的 `#perfNaturalSpacingBtn` 开关（从主界面设置初始化，可单独切换演奏预览、PDF 和录制的绘制风格），并以单行分组顶栏（最左返回、中间模式/谱面/说明/换行分组、最右播放控制）与右下角带图标的录制控件提供统一桌面操作体验。保留 `get_workbench_state` 与 `"toggleNaturalSpacing"` UI/Agent 动作。
  - 演奏预览和录制使用独立于界面语言的中英文鼓件说明、Drummer 谱头及浅黄游标；PDF 同样沿用谱头和说明，并支持 A4 横竖分版及纸面页码。

## 7. Default ADT Dependency Bundling & User-Selectable Transcription Route

- **默认 ADT 依赖安装（PyTorch CPU 版）**：
  - `backend/pyproject.toml` 与 `backend/uv.lock` 默认包含 `pretty-midi`、`scipy` 及 ADT 深度学习栈（`torch`、`torchaudio`、`demucs`、`audio-separator[cpu]`、`beat-this` 与固定 commit归档 URL 的 `adtof-pytorch`——终端用户机器无需预装 `git`）。
  - Windows 与 Linux 通过 `[[tool.uv.index]]` 显式路由 `torch` / `torchaudio` 至官方 CPU 源 (`https://download.pytorch.org/whl/cpu`)，避免首次安装拉取数 GB CUDA 依赖；`darwin/x86_64`（Intel Mac，PyTorch >=2.3 已停止发布预编译 wheel）使用环境标记保持锁文件跨四平台可解并降级保留核心 OMR 与音频编辑能力。
  - `desktop/runtime.cjs` 首次启动就绪检查与自动修复校验将验证 ADT 模块可导入性。
- **模型权重目录隔离与 CPU 推理优化**：
  - `scripts/omr_studio.py` 启动即设定 `TORCH_HOME`、`AUDIO_SEPARATOR_MODELS_DIR`、`ADTOF_MODELS_DIR` 与 `HF_HOME` 指向可写的 `DRUMAIO_DATA_DIR/.cache/models/*`，确保只读安装包内零模型写入，模型权重也不入源码库。
  - `sidecar/src/drummer_adt/separate_drums.py` 的 `select_demucs_config()` 在无 GPU/MPS 的 CPU 桌面环境下默认采用单模型 `htdemucs` + `shifts=0`（提速约 8 倍，GPU/MPS 仍使用 `htdemucs_ft` + `shifts=1`，并可用 `DRUMMER_DEMUCS_MODEL` 覆盖）。
- **全入口由用户自主选择扒谱方式（`auto` | `omr` | `adt`）**：
  - `/api/fetch-url`、`/api/upload`、`/api/process`、`scripts/studio/fetch.py` 全部支持并校验 `route`（`auto | omr | adt`）与 `step`；纯音频上传显式指定 `omr` 时返回清晰 400 错误，不静默降级。
  - 新增 `GET /api/capabilities` 返回当前运行时 OMR / ADT 就绪状态（`{ omr, adt, missingAdt }`）。
  - `LibrarySidebar.tsx` 侧栏 `[自动 | OMR | ADT]` 开关同时控制链接下载、本地上传与重新识别，并通过 `preferences.json` (`defaultRoute`) + `localStorage` (`drumaio.defaultRoute`) 持久化；MCP 工具 `fetch_video_url` 同步支持可选 `route` 与 `step`。

## 8. 扒谱质量优化：OMR 密集 Fill 抗破碎、ADT 半小节相位校准与 CPU 速度优化
- **OMR 密集加花竖线破碎修复 (`scripts/omr_crops.py`)**:
  - 抽取纯函数 `merge_sliver_bars(bars, sp)`：当行内出现密集 16 分/三连音加花导致连续多个狭长竖线切片时，先以宽阈值 `max(8.0 * sp, 1.0)` 过滤出正常小节宽度计算参考中位宽 `ref_w`（避免碎片拉低整行中位数）；
  - 当首片为狭长谱号/拍号切片（`< 0.4 * ref_w`）时与下一片合并；其余窄于 `0.45 * ref_w` 的碎片（含连续破碎切片）向右归并入前一正常小节，直到宽度达到或超过常规小节水平，尾端窄切片则并入前一正常小节，防止把密集加花拍碎成多张残片破坏 Audiveris 识别。
- **ADT 半拍律动半小节（2 拍）相位纠偏 (`sidecar/src/drummer_adt/pipeline.py`)**:
  - 抽取纯函数 `_maybe_fix_half_bar_phase(kick_onsets, snare_onsets, first_downbeat_sec, downbeats, bar_dur_sec, *, numerator=4)`：在 `4/4` 拍下统计底鼓与军鼓分别落入小节前半 `[0.0, 0.5)` 与后半 `[0.5, 1.0)` 的数量；
  - 仅当出现强半小节倒置证据时（总有效小节/击打样本充足，且前半部分军鼓显著多于底鼓、后半部分底鼓显著多于军鼓，且反转后底鼓落 Beat 1 / 军鼓落 Beat 3 的得分严格显著高于原相位），将 `first_downbeat_sec` 与 `downbeats` 前移 `+0.5 * bar_dur_sec` 并记录 `_meta.half_bar_phase_fixed = True`，避免正常 backbeat 摇滚或非 `4/4` 节拍被误判。
- **CPU 默认 ADT 速度与 11 行网格对齐 (`scripts/omr_studio.py`)**:
  - 新增 `_default_adt_transcriber(device=None)`：CPU 环境下默认返回 `"adtof"`（从 Demucs 分离后的 ~20 分钟 Jarredou 推理降至 ~15 秒内，同时保留 `DRUMMER_ADT_TRANSCRIBER` 环境变量覆盖为 `hybrid`），CUDA/MPS 维持 `"hybrid"`；
  - `run_adt_pipeline` 写入 `omr_grid.json` 前按 `len(DRUMS)`（11 行，含 `China`）补齐空行，保证 ADT 输出与工作室编辑器行定义完全一致。

## 9. 网格游标同步、主界面渲染性能优化与局域网鼓谱互传（`_drumaio._tcp` v1）

- **非自然间距（网格模式）游标同步**：
  - `BarCard.tsx` 与 `VexFlowStave.tsx` 在 `spacingMode="grid"` 下与下方 `DrumGrid` 保持同频步进：`VexFlowStave` 将有效格点（经 `snapCursorCell` 按 `16分音符` 或 `1拍` 步进对齐）直接映射为 `left = (effectiveCell / cellsPerBar) * 100%`、`width = (100 / cellsPerBar)%`，与 `DrumGrid` 在同一次 React 提交中原子更新，避免鼓谱平滑插值滑行而网格逐格跳动造成的错位；`natural` 模式和 `PerformanceModal` 仍保持 60fps 音频时钟连续驱动。
- **主界面 Hover 流畅度与长谱面性能优化**：
  - `workbench.css` 为 `.wb-bar-card` 启用 `contain: layout style paint` 与 `content-visibility: auto; contain-intrinsic-size: auto 280px;`（单列模式 `420px`），并为 `.wb-topbar`、`.wb-editor-toolbar`、`.wb-sidebar`、`.wb-bars-scroll` 添加 `contain: layout style;`；移除 `.wb-bar-card:hover` 的重绘 `box-shadow` 扩散与长 `transition`。
  - `GridCell.css` 显式覆盖 `ui.css` 通用 `button` 规则（`transition: none;`、`transform: none;`、透明 `:hover` 背景），`DrumGrid.tsx` 仅在拖拽框选期间挂载 `onPointerMove`，`GridCell.tsx` 仅在按下后按需挂接瞬态原生 `pointermove`，消除上万格节点空闲滑过时的全局样式重算与 React 事件开销。
- **局域网鼓谱互传（兼容 Drummer `_drumaio._tcp` v1 协议）**：
  - `scripts/studio/lan_share.py` 使用纯 Python 标准库实现：RFC 6762/6763 mDNS 服务广播/发现（`_drumaio._tcp.local.`，TXT 记录 `v=1`、`name`、`token`）、4 字节大端长度前缀 + UTF-8 JSON TCP 帧、发送前同意握手、SHA-256 流式校验及非覆盖式事务导入（`.zip` 单谱及内嵌 BGM）。
  - `scripts/omr_studio.py` 提供 `/api/lan/receive/{start,stop,status,respond}` 与 `/api/lan/broadcast/{start,status,cancel}`。
  - 在导入首页点「接收局域网鼓谱」打开接收弹窗后才启动监听。关闭弹窗、打开曲目或页面退出时停止监听。普通首页和编辑页不开启局域网接收。收到鼓谱时在同一个弹窗确认。
  - 发送弹窗显示后才启动设备发现，关闭时取消未完成的任务。弹窗在搜索、等待确认及传输期间持续更新，导入完成后显示成功。
  - 发现同时支持标准 mDNS 组播和临时端口发出的单播应答查询，在可用 IPv4 网卡加入组播并分别发送。接收方也回应设备实例和主机地址的后续解析请求。发送端可合并同一设备分批发出的 SRV、TXT 与地址记录。TCP 数据和确认保持 Drummer v1 协议，受本机入站网络策略约束。
