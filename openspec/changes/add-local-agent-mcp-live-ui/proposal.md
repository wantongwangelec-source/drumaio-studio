# Change: 支持本地 AI Agent、MCP、Skills、热更新 UI 覆盖层与内置对话 Agent

## Why

1. **外部本地 AI Agent 无法安全联动工作台**：当前工作台仅支持单次视觉识谱导入，没有面向本地 AI Agent（Claude Code、Cursor、Codex、Antigravity 等）的协议入口，也没有统一的工作台指令总线与权限审计门禁。
2. **UI 与交互逻辑无法在不更新安装包的前提下自主定制**：借鉴 [AffrescoUI](https://github.com/RiccardoSottini/AffrescoUI) 的核心理念，用户与 Agent 应能在运行期对主题 token、插槽布局、快捷动作、声明式组件及受控沙箱微件进行原子化热修改，同时具备 `allow / ask / deny` 权限分级、版本快照回滚与 Safe Mode 兜底。
3. **工作台内部缺少统一对话 Agent 入口**：用户希望既能绑定自己的 API Key / 本地模型端点，也能免 API Key 借用本机已安装登录的 AI Agent（通过 CLI / ACP + MCP 注入），在同一套工具、Skill 与权限体系下完成读谱、改谱与界面定制。

## What Changes

- **本地 MCP Server 与 Stdio 桥接 (`desktop/mcp-server.cjs`, `desktop/mcp-stdio.cjs`, `desktop/tool-registry.cjs`)**：
  - 在 Electron 主进程运行受 Loopback 与每会话随机 Bearer Token 保护的 MCP JSON-RPC 2.0 HTTP 端点，并在 `DRUMAIO_DATA_DIR/mcp-bridge.json`（`0600`）写入运行期发现信息，退出时自动清理。
  - 提供独立 `mcp-stdio.cjs`（构建为 `build/mcp-stdio.cjs`），供外部 MCP 客户端直接接入正在运行的 Drumaio Studio。
  - 统一注册曲库、实时编辑器（经 Command Bus 写入 `BoundedHistory` 撤销栈并严格保留 `findCoveringTuplet` 连音与 DMO 精度约束）、UI Overlay 与 Skills 工具。
- **三态权限策略与审计 (`desktop/agent-policy.cjs`)**：
  - 支持 `allow / ask / deny` 分类策略与单次/会话级用户确认，并将 `secrets`、`updater`、`policy`、`shell`、`fs-outside-data` 设为不可覆盖的硬拒绝（`HARD_DENY_CATEGORIES`）。
- **AffrescoUI 启发式声明式 UI 覆盖层 (`desktop/workspace-ui.cjs`, `web/src/workbench/ui-overlay/`)**：
  - 在 `DRUMAIO_DATA_DIR/workspace-ui/` 维护 `WorkspaceUISpec`（`schemaVersion: 1`），支持 L1 CSS Token 覆盖与密度切换、L2 声明式插槽/节点/状态/计算表达式/自定义快捷键、L3 宏与 `<iframe sandbox="allow-scripts">`（无 `allow-same-origin`）沙箱微件。
  - 每次变更生成语义 Diff 与历史快照，支持按版本号一键回滚、重置默认与 `DRUMAIO_SAFE_UI=1` / `--safe-ui` 安全模式。
  - 保护核心探针控件（`#desktopLanguage`、`#desktopUpdates`、`#agentToggle`）不被覆盖层隐藏或移除。
- **Skills 体系 (`assets/skills/`, `desktop/skills-manager.cjs`)**：
  - 随安装包提供 4 个只读内置 Skill（`drum-score-review`、`drum-groove-arrange`、`workbench-customize`、`score-format-export`），并支持用户在 `DRUMAIO_DATA_DIR/skills/` 中创建、编辑与删除自定义 Skill。
- **工作台内置对话 Agent (`desktop/agent-settings.cjs`, `desktop/agent-runtime.cjs`, `web/src/workbench/components/AgentDock.tsx`, `ApprovalModal.tsx`)**：
  - 支持 **OpenAI-compatible（API Key / 本地 Ollama/LM Studio）** 与 **本地 Agent CLI 桥接（Claude / Codex / Gemini / OpenCode / 自定义模板，自动注入 Drumaio MCP）** 以及 **外部 MCP 接入指南**。
  - 所有 API Key 由主进程 `safeStorage` 加密存储并在主进程内发起 LLM 请求，**明文 Key 永不回传渲染层**。

## Impact

- 新增主进程模块：`desktop/agent-policy.cjs`、`desktop/workspace-ui.cjs`、`desktop/skills-manager.cjs`、`desktop/tool-registry.cjs`、`desktop/mcp-server.cjs`、`desktop/mcp-stdio.cjs`、`desktop/agent-settings.cjs`、`desktop/agent-runtime.cjs`。
- 新增内置技能：`assets/skills/*/SKILL.md`。
- 新增前端模块：`web/src/workbench/ui-overlay/*`、`web/src/workbench/agent/commandBus.ts`、`web/src/workbench/components/AgentDock.tsx`、`web/src/workbench/components/ApprovalModal.tsx`。
- 修改核心集成文件：`desktop/main.cjs`、`desktop/preload.cjs`、`tools/build.mjs`、`web/src/App.tsx`、`web/src/workbench/components/TopBar.tsx`、`web/src/workbench/api/desktopBridge.ts`、`web/src/workbench/i18n/index.ts`、`web/src/workbench/styles/workbench.css`。
- 不改动 `web/src/drummer-shared/`（保持与 Drummer 仓库的共享对齐边界），不弱化 DMO 分数时间与连音约束，不依赖外部 Drummer 检出。
