# Proposal: Agent Checklist Label, Skill-free Starters, Chat History & System Notifications

## Why
1. "人工校对" undersells the structured multi-stage review workflow inside the right dock; "校对清单" (`Checklist`) with a `ClipboardCheck` icon communicates stepping through the full review flow clearly.
2. One of the Agent starter buttons asked for theme customization while the others lacked concrete tool grounding; all three starters should be immediately actionable with core built-in workbench tools and require no extra skills.
3. Users currently lose previous conversations on `New Chat` and have no OS alert when a long-running Agent turn finishes, fails, or blocks on a permission approval while working in another window or mode.

## Goals
1. Rename `人工校对` → `校对清单` (`Checklist`) with `ClipboardCheck` icon.
2. Replace the 3 Agent empty-state starter cards with 3 skill-free, read-first drum score prompts.
3. Persist and manage Agent chat sessions in `localStorage` (`History` popover to list, switch, and delete sessions; `New Chat` saves current session).
4. Add a trusted `show-notification` Electron IPC handler + preload method + safe Web fallback, firing system notifications when an Agent run finishes/errors or an approval request needs user attention while the user is away from the active chat.
