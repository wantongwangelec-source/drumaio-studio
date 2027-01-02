# Design: Agent History & System Notifications

## Naming & Starters
- Header toggle: `[ Agent | 校对清单 ]` with `ClipboardCheck` (`13px`) icon on `校对清单`.
- Starter prompts (no skill dependency, read-first):
  1. `检查当前鼓谱可演奏性` (`get_workbench_state`, `check_score`)
  2. `分析律动结构并建议段落` (groove, fills, crash landings, section marks)
  3. `检查拍号、BPM 与连音精度` (meter, tempo changes, tuplets)

## Session History (`localStorage`)
- Key: `drumaio.agentSessions.v1`, max 30 sessions sorted by `updatedAt` desc.
- Each session stores `{ id, title, updatedAt, turns }`.
- Empty sessions are not persisted until at least one turn exists; `New Chat` clears active state and starts a fresh session ID while retaining saved sessions in history.
- Switching sessions safely cancels any running stream and ignores late events via `steeredRunsRef` / `finalizedRunsRef`.
- Compact `.wb-agent-history-popover` anchored under the `History` icon button in the dock header (visible in Agent Chat mode), with outside-`pointerdown` and `Escape` close.

## System Notifications
- Electron `main.cjs`: `ipcMain.handle('show-notification', ...)` guarded by `trusted(event)`, `Notification.isSupported()`, truncated plain-text `title` (≤120 chars) and `body` (≤280 chars), focusing/restoring `window` on click.
- `preload.cjs`: exposes `showNotification`.
- Trigger rules:
  - Agent `done` / `error`: call when `!document.hasFocus() || document.hidden || isCheckMode || !isOpen` (only for non-steered runs).
  - Approval request (`App.tsx`): call when `!document.hasFocus() || document.hidden || !agentDockOpen`.
  - Falls back to Web `Notification` API only if permission is already `"granted"`; never throws.
