# Design: Score Check Right-Dock Integration

## Layout & State
- **Right Dock (`AgentDock` + `ScoreCheckPanel`)**:
  - `AgentDock` accepts optional `rightDockMode` (`"agent" | "check"`), `onRightDockModeChange`, `checkBadgeCount`, and `checkPanel`. Standalone `<AgentDock />` without `checkPanel` keeps its exact previous header/tabs for zero regression.
  - When `checkPanel` is provided, `.wb-agent-dock-head` renders a segmented toggle `[ Agent | 检查 ]` (with pending yellow dot/count on `检查`) plus the existing New Chat (Agent mode only) and Collapse buttons.
  - Switching modes preserves mounted Agent transcript/state (toggled with `hidden`) so users can flip back and forth freely.
- **App State (`App.tsx`)**:
  - `agentDockOpen` controls whether the right sidebar is visible; `rightDockMode` (`"agent" | "check"`) selects the active panel inside it.
  - Bottom-left `#scoreCheckBtn`: toggles dock open on `"check"` mode (closes dock if already open on `"check"`).
  - Top-bar `#agentToggle`: toggles dock open on `"agent"` mode (switches to `"agent"` if already open on `"check"`).
  - `startAgentLevel`: sets `agentDockOpen = true` and `rightDockMode = "agent"` so the user immediately watches the Agent run.
  - Removes the floating `position: fixed` `.wb-score-check` overlay and its outside-`pointerdown` close handler.
  - Removes the `Escape` handler branch for the old floating popover (dock stays calmly open unless collapsed or closed via button).

## Score Check Information Architecture
- **4 Top-Level Tabs** (`TabsList` in `ScoreCheckPanel`):
  1. **`概览` (`overview`)**: Transcription notices/suggestions (`props.children` `#notices`) + `ReviewLevels` (3 proofreading cards with step badges & version restore).
  2. **`谱面` (`score`)**: Sub-switcher `可演奏` (`play`) | `段落` (`structure`) | `分层` (`layers`).
     - `可演奏`: summary badge + `Fix N` + findings list with severity badges + `鼓手与鼓组` (`<Switch>` / `<Checkbox>` + clamped 60–300 BPM `<Input>` committing on Enter or blur).
     - `段落`: editable section marks + `写入段落标记并换行` + `标记 #N` + collapsible fills card.
     - `分层`: 5 layer focus toggles + `<Checkbox>` done status (supporting indeterminate `完成后有改动`) + `<Switch>` `仅响此层`.
  3. **`听辨` (`audio`)**: Persistent top `目标小节` bar picker (`‹ #N ›`, defaults to bar 1 when `selectedBar === undefined`, syncs on canvas selection, never shows disabled `"Select a bar"` buttons), plus 3 cards:
     - `监听` (band toggles, `50%/70%/100%`, loop bar / loop beat)
     - `核对鼓轨` (compare / separate stems on error, timing align, `ReviewQueue` with Lucide prev/next icons, collapsible family breakdown)
     - `频谱与音色` (collapsible `<details>` with stem `WheelSelect`, spectrogram preview/lightbox, and timbre comparison)
  4. **`编排` (`arrange`)**: Persistent top `目标范围` bar (`first`–`last` + `用当前小节` + quick fill `#bar` chips) shared by 3 cards (`手序推算`, `相近律动参考`, `简化版本` with `<Checkbox>` options), each displaying its own errors inline.

## Initial Tab & Memory
- Default tab on open: `"overview"` when `hasNotices` is true; otherwise last tab stored in `localStorage` (`"drumaio.scoreCheckTab"`), falling back to `"score"` (`可演奏`).
- `BarCard` header / `#N` pill clicks invoke `onFocusBar?.(barIndex)` alongside `onAuditionBar(barIndex)` so clicking any bar visibly selects it and updates `Listen`/`Arrange` immediately.
