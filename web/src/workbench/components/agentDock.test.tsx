import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import { ApprovalModal } from "./ApprovalModal";
import { AgentDock, type AgentBridgeAPI } from "./AgentDock";
import type {
  AgentApprovalRequest,
  AgentAuditEntry,
  AgentChatEvent,
  AgentPolicyState,
  AgentPublicSettings,
  CliUsageResult,
  DetectedLocalCli,
  McpStatus,
  SkillRecord,
  UIPatchOp,
  WorkspaceUIState,
} from "../ui-overlay/types";

function createDefaultUIState(): WorkspaceUIState {
  return {
    revision: 2,
    safeMode: false,
    spec: {
      schemaVersion: 1,
      density: "default",
      themeTokens: {
        "--color-primary": "#bd93f9",
        "--bg-color": "#282a36",
      },
      slots: {
        "topbar.extra": { nodeIds: [], hiddenControls: [] },
        "toolbar.extra": { nodeIds: [], hiddenControls: [] },
        "workspace.top": { nodeIds: [], hiddenControls: [] },
        "rightDock.widgets": { nodeIds: [], hiddenControls: [] },
      },
      nodes: {},
      state: {},
      computed: {},
      shortcuts: {},
      macros: {},
      widgets: {},
    },
    history: [
      {
        revision: 2,
        updatedAt: "2026-12-03T10:05:00.000Z",
        summary: "Set primary color",
        source: "ui-studio",
      },
      {
        revision: 1,
        updatedAt: "2026-12-03T10:00:00.000Z",
        summary: "Compact density",
        source: "chat-agent",
      },
    ],
  };
}

function createMockBridge(overrides?: {
  settings?: Partial<AgentPublicSettings>;
  detectedClis?: DetectedLocalCli[];
}) {
  let currentUI = createDefaultUIState();
  let currentSettings: AgentPublicSettings = {
    provider: "openai-compatible",
    endpoint: "https://api.example.com/v1/chat/completions",
    model: "gpt-4o-mini",
    hasKey: true,
    cliPreset: "claude",
    cliCommand: "",
    cliArgs: "",
    cliModel: "",
    cliEffort: "",
    mcpEnabled: true,
    activeSkills: ["drum-score-review"],
    ...overrides?.settings,
  };
  let currentPolicy: AgentPolicyState = {
    rules: {
      "read.library": "allow",
      "ui.theme": "allow",
      "editor.mutate": "ask",
      "library.destructive": "deny",
    },
    maxPatchOps: 25,
    hardDeny: ["secrets", "updater", "policy", "shell", "fs-outside-data"],
    sessionAllows: [],
  };
  let currentMcp: McpStatus = {
    running: true,
    url: "http://127.0.0.1:41234/mcp",
    token: "secret-token",
    bridgePath: "/tmp/mcp-bridge.json",
    clientConfig: {
      mcpServers: {
        drumaio: {
          command: "node",
          args: ["build/mcp-stdio.cjs"],
        },
      },
    },
  };
  const skillsStore = new Map<string, SkillRecord>([
    [
      "drum-score-review",
      {
        id: "drum-score-review",
        name: "Drum Score Review",
        description: "Inspect bar tuplets and groove density",
        tags: ["review", "dmo"],
        recommendedTools: ["get_workbench_state"],
        origin: "builtin",
        body: "Always inspect tuplets before editing.",
      },
    ],
    [
      "custom-jazz-comping",
      {
        id: "custom-jazz-comping",
        name: "Jazz Comping",
        description: "Check ride cymbal swing patterns",
        tags: ["jazz"],
        recommendedTools: ["edit_cells"],
        origin: "user",
        body: "Keep ride pattern on quarters and skip beats.",
      },
    ],
  ]);
  const auditEntries: AgentAuditEntry[] = [
    {
      ts: "2026-12-03T10:01:00.000Z",
      source: "chat-agent",
      tool: "get_workbench_state",
      category: "read.workbench",
      decision: "allow",
      ok: true,
      summary: "Inspected DemoBeat",
    },
  ];
  const clis: DetectedLocalCli[] = overrides?.detectedClis ?? [
    { id: "claude", available: true, command: "/usr/local/bin/claude" },
    { id: "codex", available: false, command: "" },
    { id: "gemini", available: true, command: "/usr/local/bin/gemini" },
    { id: "opencode", available: false, command: "" },
  ];

  const eventListeners = new Set<(event: AgentChatEvent) => void>();

  const bridge: AgentBridgeAPI = {
    readWorkspaceUI: vi.fn(async () => structuredClone(currentUI)),
    patchWorkspaceUI: vi.fn(async (ops: UIPatchOp[]) => {
      const next = structuredClone(currentUI);
      next.revision += 1;
      for (const op of ops) {
        if (op.op === "setDensity") {
          next.spec.density = op.density;
        } else if (op.op === "setThemeTokens") {
          for (const [k, v] of Object.entries(op.tokens)) {
            if (v === null) delete next.spec.themeTokens[k];
            else next.spec.themeTokens[k] = v;
          }
        }
      }
      next.history.unshift({
        revision: next.revision,
        updatedAt: "2026-12-03T10:10:00.000Z",
        summary: `Patch (${ops.length} ops)`,
        source: "ui-studio",
      });
      currentUI = next;
      return structuredClone(currentUI);
    }),
    rollbackWorkspaceUI: vi.fn(async (revision: number) => {
      const next = structuredClone(currentUI);
      next.revision += 1;
      next.spec.density = revision === 1 ? "compact" : "default";
      next.history.unshift({
        revision: next.revision,
        updatedAt: "2026-12-03T10:15:00.000Z",
        summary: `Rollback to rev ${revision}`,
        source: "rollback",
      });
      currentUI = next;
      return structuredClone(currentUI);
    }),
    resetWorkspaceUI: vi.fn(async () => {
      const next = createDefaultUIState();
      next.revision = currentUI.revision + 1;
      next.spec.themeTokens = {};
      next.spec.density = "default";
      currentUI = next;
      return structuredClone(currentUI);
    }),
    listSkills: vi.fn(async () =>
      Array.from(skillsStore.values()).map(({ body: _body, ...meta }) => meta),
    ),
    readSkill: vi.fn(async (id: string) => {
      const found = skillsStore.get(id);
      if (!found) throw new Error(`Skill ${id} not found`);
      return structuredClone(found);
    }),
    saveUserSkill: vi.fn(async (skill) => {
      const saved: SkillRecord = {
        id: skill.id,
        name: skill.name,
        description: skill.description,
        tags: skill.tags,
        recommendedTools: skill.recommendedTools || [],
        origin: "user",
        body: skill.body,
      };
      skillsStore.set(skill.id, saved);
      return structuredClone(saved);
    }),
    deleteUserSkill: vi.fn(async (id: string) => {
      skillsStore.delete(id);
      return { deleted: true, id };
    }),
    readAgentPolicy: vi.fn(async () => structuredClone(currentPolicy)),
    writeAgentPolicy: vi.fn(async (next) => {
      if (next.rules) {
        currentPolicy = {
          ...currentPolicy,
          rules: { ...currentPolicy.rules, ...next.rules },
        };
      }
      return structuredClone(currentPolicy);
    }),
    readAgentAudit: vi.fn(async () => structuredClone(auditEntries)),
    readMcpStatus: vi.fn(async () => structuredClone(currentMcp)),
    toggleMcp: vi.fn(async (enabled: boolean) => {
      currentMcp = { ...currentMcp, running: enabled };
      return structuredClone(currentMcp);
    }),
    readAgentSettings: vi.fn(async () => structuredClone(currentSettings)),
    writeAgentSettings: vi.fn(async (patch) => {
      currentSettings = {
        ...currentSettings,
        ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
        ...(patch.endpoint !== undefined ? { endpoint: patch.endpoint } : {}),
        ...(patch.model !== undefined ? { model: patch.model } : {}),
        ...(patch.clearKey ? { hasKey: false } : {}),
        ...(patch.key ? { hasKey: true } : {}),
        ...(patch.cliPreset !== undefined ? { cliPreset: patch.cliPreset } : {}),
        ...(patch.cliCommand !== undefined ? { cliCommand: patch.cliCommand } : {}),
        ...(patch.cliArgs !== undefined ? { cliArgs: patch.cliArgs } : {}),
        ...(patch.cliModel !== undefined ? { cliModel: patch.cliModel } : {}),
        ...(patch.cliEffort !== undefined ? { cliEffort: patch.cliEffort } : {}),
        ...(patch.mcpEnabled !== undefined ? { mcpEnabled: patch.mcpEnabled } : {}),
      ...(patch.activeSkills !== undefined ? { activeSkills: [...patch.activeSkills] } : {}),
      };
      return structuredClone(currentSettings);
    }),
    detectLocalClis: vi.fn(async () => structuredClone(clis)),
    discoverCliModels: vi.fn(async ({ preset }) => ({
      preset: String(preset),
      source: preset === "codex" ? ("cache" as const) : ("preset" as const),
      models:
        preset === "codex"
          ? [
              {
                id: "gpt-6.3-astra",
                label: "GPT-6.3-Astra",
                contextWindow: 272000,
                efforts: ["low", "medium", "high"],
                defaultEffort: "low",
              },
            ]
          : [
              { id: "sonnet", label: "Claude Sonnet (alias)" },
              { id: "opus", label: "Claude Opus (alias)" },
            ],
      defaultModel: preset === "codex" ? "gpt-6.3-astra" : "",
      efforts: preset === "codex" ? ["low", "medium", "high"] : ["low", "medium", "high", "xhigh", "max"],
      supportsEffort: true,
    })),
    sendAgentMessage: vi.fn(async ({ runId }) => ({
      runId: runId || "run-1",
    })),
    cancelAgentRun: vi.fn(async () => true),
    onAgentEvent: vi.fn((cb: (event: AgentChatEvent) => void) => {
      eventListeners.add(cb);
      return () => {
        eventListeners.delete(cb);
      };
    }),
  };

  const emitEvent = (event: AgentChatEvent) => {
    for (const cb of eventListeners) {
      cb(event);
    }
  };

  return { bridge, emitEvent };
}

describe("ApprovalModal", () => {
  it("renders request details and triggers allow-once, allow-session, and deny", () => {
    const onRespond = vi.fn();
    const request: AgentApprovalRequest = {
      requestId: "req-42",
      source: "mcp",
      tool: "edit_cells",
      category: "editor.mutate",
      summary: "Toggle kick drum on bar 1 beat 1",
      diff: {
        summaryLines: ["Bar 1: Kick cell 0 -> 1"],
        categories: ["editor.mutate"],
      },
    };

    render(<ApprovalModal lang="en" request={request} onRespond={onRespond} />);

    expect(screen.getByText("Agent Action Approval")).toBeInTheDocument();
    expect(screen.getByText("mcp")).toBeInTheDocument();
    expect(screen.getByText("edit_cells")).toBeInTheDocument();
    expect(screen.getByText("editor.mutate")).toBeInTheDocument();
    expect(screen.getByText("Toggle kick drum on bar 1 beat 1")).toBeInTheDocument();
    expect(screen.getByText("Bar 1: Kick cell 0 -> 1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Allow Once" }));
    expect(onRespond).toHaveBeenNthCalledWith(1, "allow-once");

    fireEvent.click(screen.getByRole("button", { name: "Allow for Session" }));
    expect(onRespond).toHaveBeenNthCalledWith(2, "allow-session");

    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onRespond).toHaveBeenNthCalledWith(3, "deny");
  });

  it("renders Chinese labels and args preview when diff summaryLines are absent", () => {
    const onRespond = vi.fn();
    const request: AgentApprovalRequest = {
      requestId: "req-43",
      source: "chat-agent",
      tool: "set_tempo",
      category: "editor.mutate",
      summary: "设置速度为 135 BPM",
      args: { bpm: 135 },
    };

    render(<ApprovalModal lang="zh" request={request} onRespond={onRespond} />);

    expect(screen.getByText("需要 Agent 操作确认")).toBeInTheDocument();
    expect(screen.getByText(/"bpm": 135/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "仅本次允许" }));
    expect(onRespond).toHaveBeenCalledWith("allow-once");
  });
});

describe("AgentDock", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("switches across all 3 tabs (Chat, Connect & Safety, Skills), collapses configured settings, and hides UI strip when rev #0", async () => {
    const { bridge } = createMockBridge();
    const zeroUi = createDefaultUIState();
    zeroUi.revision = 0;
    zeroUi.history = [];
    vi.mocked(bridge.readWorkspaceUI!).mockResolvedValueOnce(zeroUi);

    const { container } = render(<AgentDock lang="en" bridge={bridge} />);

    await waitFor(() => {
      expect(bridge.readAgentSettings).toHaveBeenCalled();
    });

    const toggleBtn = container.querySelector(".wb-agent-dock-head .wb-agent-dock-toggle") as HTMLButtonElement;
    expect(toggleBtn).toBeInTheDocument();
    expect(toggleBtn.querySelector("svg")).toBeInTheDocument();
    expect(toggleBtn.textContent?.trim()).toBe("");
    expect(toggleBtn).toHaveAttribute("aria-label", "Collapse");

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Chat", "Connect & Safety", "Skills"]);
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");

    // Configured AI settings start collapsed into a compact bar with a Configure button
    expect(screen.queryByLabelText("Provider")).not.toBeInTheDocument();
    expect(screen.getByText(/gpt-4o-mini/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Configure AI/ })).toBeInTheDocument();

    // When uiState.revision === 0 && !safeMode, AI UI Overlay strip is hidden
    expect(screen.queryByText(/AI UI Overlay/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Connect & Safety" }));
    expect(await screen.findByText(/Copy Config/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Skills" }));
    expect(await screen.findByText("Drum Score Review")).toBeInTheDocument();
    expect(screen.getByText("Built-in")).toBeInTheDocument();
    expect(screen.getAllByText("Custom").length).toBeGreaterThanOrEqual(2);
  });

  it("Chat tab: expands config to switch provider, streams messages, and hides starter chips once sent", async () => {
    const { bridge, emitEvent } = createMockBridge();
    render(<AgentDock lang="en" bridge={bridge} />);

    await waitFor(() => {
      expect(bridge.readAgentSettings).toHaveBeenCalled();
      expect(bridge.detectLocalClis).toHaveBeenCalled();
    });

    // Starter prompt chips are visible before first message
    expect(screen.getAllByRole("button").some((b) => /selected bar|whole song|playability/i.test(b.textContent || ""))).toBe(true);

    // Expand config -> takes over upper viewport cleanly without squishing transcript underneath
    fireEvent.click(screen.getByRole("button", { name: /Configure AI/ }));
    expect(document.querySelector(".wb-agent-config-drawer")).toBeInTheDocument();
    expect(document.querySelector(".wb-agent-transcript")).not.toBeInTheDocument();

    // Switch to local-cli and save settings
    fireEvent.click(screen.getByRole("button", { name: /Provider/ }));
    fireEvent.click(await screen.findByRole("option", { name: /Local AI Tool/i }));

    // Only installed CLIs (claude, gemini) appear; uninstalled CLIs (codex, opencode) are hidden
    expect(screen.getAllByText("claude").length).toBeGreaterThanOrEqual(1);
    expect(document.querySelectorAll(".wb-cli-chip .wb-agent-dot.ready").length).toBe(2);
    expect(screen.queryByText("Available")).not.toBeInTheDocument();
    expect(screen.queryByText("codex")).not.toBeInTheDocument();
    expect(screen.queryByText("opencode")).not.toBeInTheDocument();
    expect(screen.queryByText("Not Found")).not.toBeInTheDocument();
    // Advanced CLI options start expanded by default and can still be collapsed
    expect(screen.getByLabelText(/Custom Command/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Advanced/i }));
    expect(screen.queryByLabelText(/Custom Command/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Advanced/i }));
    expect(screen.getByLabelText(/Custom Command/i)).toBeInTheDocument();

    const presetSelect = document.getElementById("agentDockCliPreset") as HTMLSelectElement;
    expect(Array.from(presetSelect.options).map((o) => o.value)).toEqual(["claude", "gemini", "custom"]);
    fireEvent.change(presetSelect, { target: { value: "gemini" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Settings" }));
    await waitFor(() => {
      expect(bridge.writeAgentSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: "local-cli",
          cliPreset: "gemini",
        }),
      );
    });
    expect(document.querySelector(".wb-agent-transcript")).toBeInTheDocument();

    // Re-open config, switch back to openai-compatible
    fireEvent.click(screen.getByRole("button", { name: /Configure AI/ }));
    fireEvent.click(screen.getByRole("button", { name: /Provider/ }));
    fireEvent.click(await screen.findByRole("option", { name: /AI API/i }));
    expect(
      screen.getByText(/API keys stay encrypted in Electron Main/i),
    ).toBeInTheDocument();

    const input = screen.getByLabelText("Agent Prompt");
    fireEvent.change(input, { target: { value: "Check bar 1 groove" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    // Sending automatically closes config drawer and returns to conversation thread
    expect(document.querySelector(".wb-agent-config-drawer")).not.toBeInTheDocument();
    expect(document.querySelector(".wb-agent-transcript")).toBeInTheDocument();

    // Starter prompt chips hide once conversation starts
    expect(screen.queryByText(/Try asking/i)).not.toBeInTheDocument();

    await waitFor(() => {
      expect(bridge.sendAgentMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          text: "Check bar 1 groove",
        }),
      );
    });

    const sentCall = vi.mocked(bridge.sendAgentMessage!).mock.calls[0][0];
    const runId = sentCall.runId || "run-1";

    act(() => {
      emitEvent({
        runId,
        type: "tool-call",
        tool: "get_workbench_state",
        args: { includeBars: true },
      });
      emitEvent({
        runId,
        type: "tool-result",
        tool: "get_workbench_state",
        ok: true,
        result: { name: "DemoBeat" },
      });
      emitEvent({
        runId,
        type: "assistant-message",
        text: "Bar 1 has a standard rock beat at 120 BPM.",
      });
      emitEvent({
        runId,
        type: "done",
      });
    });

    expect(screen.getByText("Check bar 1 groove")).toBeInTheDocument();
    // Tool calls are grouped into a collapsible activity summary instead of raw flat blocks
    const stepsToggle = screen.getByRole("button", { name: /1 tool|get_workbench_state/i });
    expect(stepsToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(stepsToggle);
    expect(stepsToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/includeBars/)).toBeInTheDocument();
    expect(screen.getByText(/DemoBeat/)).toBeInTheDocument();
    expect(screen.getByText("Bar 1 has a standard rock beat at 120 BPM.")).toBeInTheDocument();
  });

  it("Chat tab aligns with desktop AI clients: Enter sends, Shift+Enter & IME stay composing, Stop cancels, Markdown renders, New Chat resets, and errors support Retry + Details", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { bridge, emitEvent } = createMockBridge();
    const pendingSend: { resolve?: (value: { runId: string; text?: string }) => void } = {};
    vi.mocked(bridge.sendAgentMessage!).mockImplementation(
      ({ runId }) =>
        new Promise((resolve) => {
          pendingSend.resolve = resolve;
          void runId;
        }),
    );

    const { container } = render(<AgentDock lang="en" bridge={bridge} />);
    await waitFor(() => {
      expect(bridge.readAgentSettings).toHaveBeenCalled();
    });

    const input = screen.getByLabelText("Agent Prompt") as HTMLTextAreaElement;

    // Shift+Enter does NOT send
    fireEvent.change(input, { target: { value: "Line 1" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(bridge.sendAgentMessage).not.toHaveBeenCalled();

    // IME composing Enter does NOT send
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229, isComposing: true });
    expect(bridge.sendAgentMessage).not.toHaveBeenCalled();

    // Plain Enter sends immediately
    fireEvent.change(input, { target: { value: "Review bar 1" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(bridge.sendAgentMessage).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Review bar 1" }),
      );
    });

    const runId1 = vi.mocked(bridge.sendAgentMessage!).mock.calls[0][0].runId!;

    // Stop button appears while running and cancels active run
    const stopBtn = screen.getByRole("button", { name: /Stop/i });
    fireEvent.click(stopBtn);
    await waitFor(() => {
      expect(bridge.cancelAgentRun).toHaveBeenCalledWith(runId1);
    });

    // Stream structured Markdown assistant reply
    act(() => {
      emitEvent({
        runId: runId1,
        type: "assistant-message",
        text: "## Bar 1 Summary\n\n- **Tempo**: `120 BPM`\n- Clean groove\n\n```json\n{\"bpm\": 120}\n```",
      });
      emitEvent({ runId: runId1, type: "done" });
    });
    pendingSend.resolve?.({ runId: runId1 });

    await waitFor(() => {
      expect(container.querySelector(".wb-agent-md h2, .wb-agent-md h3")).toBeInTheDocument();
    });
    expect(container.querySelector(".wb-agent-md strong")?.textContent).toBe("Tempo");
    expect(container.querySelector(".wb-agent-md code")?.textContent).toBe("120 BPM");
    expect(container.querySelector(".wb-agent-md pre code")?.textContent).toContain('"bpm": 120');

    // Copy assistant message button copies raw markdown text
    fireEvent.click(screen.getByRole("button", { name: /Copy message/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining("## Bar 1 Summary"),
      );
    });

    // Send a second message that fails with clean error + collapsible stderr details
    vi.mocked(bridge.sendAgentMessage!).mockImplementationOnce(async ({ runId }) => {
      emitEvent({
        runId: runId!,
        type: "error",
        error: "Usage limit reached",
        details: "[claude-code:unrecognized_model] raw diagnostic trace",
      });
      emitEvent({ runId: runId!, type: "done" });
      return { runId: runId! };
    });

    fireEvent.change(input, { target: { value: "Try editing bar 2" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(await screen.findByText("Usage limit reached")).toBeInTheDocument();
    // Raw diagnostic details stay collapsed until clicked
    expect(screen.queryByText(/unrecognized_model/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Details/i }));
    expect(screen.getByText(/unrecognized_model/)).toBeInTheDocument();

    // Retry resends the failed turn's prompt
    vi.mocked(bridge.sendAgentMessage!).mockImplementationOnce(async ({ runId }) => {
      emitEvent({ runId: runId!, type: "assistant-message", text: "Bar 2 updated." });
      emitEvent({ runId: runId!, type: "done" });
      return { runId: runId! };
    });
    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    await waitFor(() => {
      expect(bridge.sendAgentMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ text: "Try editing bar 2" }),
      );
    });
    expect(await screen.findByText("Bar 2 updated.")).toBeInTheDocument();

    // New Chat clears transcript back to empty welcome state
    fireEvent.click(screen.getByRole("button", { name: /New Chat/i }));
    expect(screen.queryByText("Bar 2 updated.")).not.toBeInTheDocument();
    expect(screen.getByText(/Try asking/i)).toBeInTheDocument();
  });

  it("Chat tab integrates AI UI customization prompts and inline revision rollback/reset when rev > 0", async () => {
    const { bridge } = createMockBridge();
    render(<AgentDock lang="en" bridge={bridge} />);

    await screen.findByText(/rev #2/i);

    // Quick AI prompt chip fills composer
    const quickChip = screen.getAllByRole("button").find((b) =>
      /playability|groove|meter|可演奏|律动|拍号/i.test(b.textContent || ""),
    );
    expect(quickChip).toBeInTheDocument();
    fireEvent.click(quickChip!);
    const promptInput = screen.getByLabelText("Agent Prompt") as HTMLTextAreaElement;
    expect(promptInput.value.trim().length).toBeGreaterThan(0);

    // Inline UI revision history: expand/inspect & rollback or reset
    fireEvent.click(screen.getByRole("button", { name: /^(History|版本历史)$/ }));
    const rev1Row = (screen.getByText("Compact density").closest("li") ||
      screen.getByText("Compact density").parentElement!) as HTMLElement;
    fireEvent.click(within(rev1Row).getByRole("button", { name: "Rollback" }));

    await waitFor(() => {
      expect(bridge.rollbackWorkspaceUI).toHaveBeenCalledWith(1);
    });
    expect(await screen.findByText(/rev #3/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reset to Default" }));
    await waitFor(() => {
      expect(bridge.resetWorkspaceUI).toHaveBeenCalled();
    });
    expect(await screen.findByText(/rev #4/i)).toBeInTheDocument();
  });

  it("Connect & Safety tab hides empty JSON and raw policy controls in browser-only preview", async () => {
    const { container } = render(<AgentDock lang="en" bridge={{}} />);
    fireEvent.click(screen.getByRole("tab", { name: "Connect & Safety" }));
    expect(await screen.findByText("Desktop App Only")).toBeInTheDocument();
    expect(container.querySelector("pre.wb-pre")).toBeNull();
    expect(container.querySelector(".wb-policy-table")).toBeNull();
    expect(screen.queryByText("secrets")).not.toBeInTheDocument();
  });

  it("Connect & Safety tab: tucks raw JSON and advanced permissions behind collapsibles", async () => {
    const { bridge } = createMockBridge();
    const { container } = render(<AgentDock lang="en" bridge={bridge} />);

    fireEvent.click(screen.getByRole("tab", { name: "Connect & Safety" }));
    expect(await screen.findByText(/Running/)).toBeInTheDocument();

    // Raw JSON & advanced permissions start collapsed
    expect(container.querySelector("pre.wb-pre")).toBeNull();
    expect(container.querySelector(".wb-policy-table")).toBeNull();

    const toggleBtn = screen.getByRole("button", { name: /Stop MCP|Disable MCP/i });
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(bridge.toggleMcp).toHaveBeenCalledWith(false);
    });

    // Expand JSON snippet
    fireEvent.click(screen.getByRole("button", { name: /Show JSON/i }));
    expect(container.querySelector("pre.wb-pre")).toHaveTextContent(/mcp-stdio\.cjs/);

    // Expand Advanced Permissions & Audit
    fireEvent.click(screen.getByRole("button", { name: /Advanced Permissions & Audit/i }));
    expect(container.querySelectorAll("select:not(.wb-wheel-native-proxy)")).toHaveLength(0);
    const editorPolicyBtn = screen.getByRole("button", { name: /editor\.mutate/ });
    fireEvent.click(editorPolicyBtn);
    fireEvent.click(await screen.findByRole("option", { name: /Allow/i }));

    await waitFor(() => {
      expect(bridge.writeAgentPolicy).toHaveBeenCalledWith({
        rules: { "editor.mutate": "allow" },
      });
    });

    expect(screen.getByText(/Secrets & keys \(secrets\)/)).toBeInTheDocument();
    expect(screen.getByText(/fs-outside-data/i)).toBeInTheDocument();

    // Open audit log inside advanced section
    fireEvent.click(screen.getByRole("button", { name: "Audit Log" }));
    await waitFor(() => {
      expect(bridge.readAgentAudit).toHaveBeenCalled();
    });
    expect(await screen.findByText("Inspected DemoBeat")).toBeInTheDocument();
  });

  it("Connect & Safety tab provides a one-click Copy Agent Prompt button and collapsible prompt preview for external AI agents", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { bridge } = createMockBridge();
    const { container, rerender } = render(<AgentDock lang="zh" bridge={bridge} />);

    fireEvent.click(screen.getByRole("tab", { name: "连接与权限" }));
    expect(await screen.findByText("运行中")).toBeInTheDocument();

    // Prompt preview stays collapsed by default
    expect(container.querySelector("pre.wb-pre")).toBeNull();

    // One-click Copy Prompt, Copy Config, and Stop MCP action buttons sit at the bottom of the MCP card (below status/preview)
    const statusBadge = screen.getByText("运行中");
    const previewPromptBtn = screen.getByRole("button", { name: /预览 Prompt/i });
    const copyPromptBtn = screen.getByRole("button", { name: /一键复制 Prompt/i });
    const copyConfigBtn = screen.getByRole("button", { name: /复制配置/i });
    const stopMcpBtn = screen.getByRole("button", { name: /停止服务/i });
    expect(statusBadge.compareDocumentPosition(copyPromptBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(previewPromptBtn.compareDocumentPosition(copyPromptBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(previewPromptBtn.compareDocumentPosition(copyConfigBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(previewPromptBtn.compareDocumentPosition(stopMcpBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Click one-click Copy Prompt button
    fireEvent.click(copyPromptBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledOnce();
    });
    const copiedPrompt = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(copiedPrompt).toContain("mcp-stdio.cjs");
    expect(copiedPrompt).toContain("http://127.0.0.1:41234/mcp");
    expect(copiedPrompt).toContain("get_workbench_state");
    expect(copiedPrompt).toContain("edit_score_notes");
    expect(copiedPrompt).toContain("edit_score_structure");
    expect(copiedPrompt).toContain("manage_score_history");
    expect(await screen.findByText(/已复制 Prompt/)).toBeInTheDocument();

    // Toggle prompt preview
    fireEvent.click(screen.getByRole("button", { name: /预览 Prompt/i }));
    expect(container.querySelector("pre.wb-pre")).toHaveTextContent(/get_workbench_state/);

    // Switch to English and verify EN button label & prompt language
    rerender(<AgentDock lang="en" bridge={bridge} />);
    const enBtn = screen.getByRole("button", { name: /Copy Agent Prompt|Prompt Copied/i });
    fireEvent.click(enBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(2);
    });
    const enPrompt = (writeText.mock.calls[1] as unknown as [string])[0];
    expect(enPrompt).toContain("Drumaio Studio");
    expect(enPrompt).toContain("get_workbench_state");
    expect(enPrompt).toContain("mcp-stdio.cjs");
  });

  it("Skills tab: hides form by default, opens simplified 2-field form, supports auto-ID and More options", async () => {
    const { bridge } = createMockBridge();
    render(<AgentDock lang="en" bridge={bridge} />);

    fireEvent.click(screen.getByRole("tab", { name: "Skills" }));
    await screen.findByText("Drum Score Review");

    // Form is hidden until + New Custom Skill is clicked
    expect(screen.queryByLabelText("Skill Name")).not.toBeInTheDocument();

    // Inspect built-in skill
    fireEvent.click(screen.getByRole("button", { name: "Drum Score Review" }));
    await waitFor(() => {
      expect(bridge.readSkill).toHaveBeenCalledWith("drum-score-review");
    });
    expect(await screen.findByText("Always inspect tuplets before editing.")).toBeInTheDocument();

    // Toggle active state on custom-jazz-comping
    const jazzRow = (screen.getByText("Jazz Comping").closest(".wb-skill-item") ||
      screen.getByText("Jazz Comping").parentElement!) as HTMLElement;
    fireEvent.click(within(jazzRow).getByRole("button", { name: /Activate/i }));

    await waitFor(() => {
      expect(bridge.writeAgentSettings).toHaveBeenCalledWith({
        activeSkills: ["drum-score-review", "custom-jazz-comping"],
      });
    });

    // Open simplified form: only Name & Body visible initially
    fireEvent.click(screen.getByRole("button", { name: /New Custom Skill/i }));
    expect(screen.getByLabelText("Skill Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Skill Body")).toBeInTheDocument();
    expect(screen.queryByLabelText("Skill ID")).not.toBeInTheDocument();

    // Create skill with More options expanded
    fireEvent.change(screen.getByLabelText("Skill Name"), { target: { value: "Blast Beat Check" } });
    fireEvent.change(screen.getByLabelText("Skill Body"), {
      target: { value: "Check kick/snare alternation across all bars." },
    });
    fireEvent.click(screen.getByRole("button", { name: /More options/i }));
    fireEvent.change(screen.getByLabelText("Skill ID"), { target: { value: "blast-beat-check" } });
    fireEvent.change(screen.getByLabelText("Skill Description"), {
      target: { value: "Verify 16th-note alternating kick and snare" },
    });
    fireEvent.change(screen.getByLabelText("Skill Tags"), { target: { value: "metal, speed" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Skill" }));

    await waitFor(() => {
      expect(bridge.saveUserSkill).toHaveBeenCalledWith({
        id: "blast-beat-check",
        name: "Blast Beat Check",
        description: "Verify 16th-note alternating kick and snare",
        tags: ["metal", "speed"],
        body: "Check kick/snare alternation across all bars.",
      });
    });

    const matches = await screen.findAllByText("Blast Beat Check");
    expect(matches.length).toBeGreaterThanOrEqual(1);

    // Delete created user skill
    const createdRow = screen
      .getByRole("button", { name: "Blast Beat Check" })
      .closest(".wb-skill-item") as HTMLElement;
    fireEvent.click(within(createdRow).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(createdRow).getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => {
      expect(bridge.deleteUserSkill).toHaveBeenCalledWith("blast-beat-check");
    });

    // Auto-generated ID when Skill ID is left empty
    fireEvent.click(screen.getByRole("button", { name: /New Custom Skill/i }));
    fireEvent.change(screen.getByLabelText("Skill Name"), { target: { value: "Auto Groove Check" } });
    fireEvent.change(screen.getByLabelText("Skill Body"), { target: { value: "Verify pocket feel." } });
    fireEvent.click(screen.getByRole("button", { name: "Save Skill" }));

    await waitFor(() => {
      expect(bridge.saveUserSkill).toHaveBeenLastCalledWith({
        id: "auto-groove-check",
        name: "Auto Groove Check",
        description: "",
        tags: [],
        body: "Verify pocket feel.",
      });
    });
  });

  it("Chat tab in External MCP mode shows bottom guidance and a button that jumps directly to Connect & Safety tab", async () => {
    const { bridge } = createMockBridge({
      settings: {
        provider: "external-mcp",
      },
    });
    render(<AgentDock lang="zh" bridge={bridge} />);

    await waitFor(() => {
      expect(bridge.readAgentSettings).toHaveBeenCalled();
    });

    // External MCP mode stays on Chat tab initially and shows bottom guidance + direct jump button
    expect(screen.getByRole("tab", { name: "对话 Agent" })).toHaveAttribute("aria-selected", "true");
    const composerWrap = document.querySelector(".wb-agent-composer-wrap") as HTMLElement;
    expect(composerWrap).toBeInTheDocument();
    expect(within(composerWrap).getByText(/复制配置或一键 Prompt/)).toBeInTheDocument();

    const jumpBtn = within(composerWrap).getByRole("button", { name: /前往连接与权限|MCP 连接/i });
    fireEvent.click(jumpBtn);

    expect(screen.getByRole("tab", { name: "连接与权限" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("button", { name: /一键复制 Prompt/i })).toBeInTheDocument();
  });

  it("Local CLI config displays detected Chinese CLIs, hides uninstalled CLIs, and handles zero detected CLIs gracefully", async () => {
    const { bridge } = createMockBridge({
      settings: {
        provider: "local-cli",
        cliPreset: "qwen",
      },
      detectedClis: [
        { id: "claude", available: false, command: "" },
        { id: "codex", available: false, command: "" },
        { id: "agy", available: true, command: "/Users/demo/.local/bin/agy" },
        { id: "gemini", available: false, command: "" },
        { id: "opencode", available: false, command: "" },
        { id: "qwen", available: true, command: "/opt/homebrew/bin/qwen" },
        { id: "kimi", available: true, command: "/Users/demo/.local/bin/kimi" },
        { id: "codebuddy", available: false, command: "" },
        { id: "iflow", available: false, command: "" },
        { id: "qodercli", available: false, command: "" },
      ],
    });
    render(<AgentDock lang="zh" bridge={bridge} />);

    await waitFor(() => {
      expect(bridge.detectLocalClis).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: /配置 AI 服务/ }));
    expect(screen.getAllByText("agy").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("qwen").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("kimi").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("claude")).not.toBeInTheDocument();
    expect(screen.queryByText("codebuddy")).not.toBeInTheDocument();
    expect(screen.queryByText("未检测到")).not.toBeInTheDocument();

    const presetSelect = document.getElementById("agentDockCliPreset") as HTMLSelectElement;
    expect(Array.from(presetSelect.options).map((o) => o.value)).toEqual(["agy", "qwen", "kimi", "custom"]);

    // When zero CLIs are installed, show clean hint and keep custom option
    vi.mocked(bridge.detectLocalClis!).mockResolvedValueOnce([
      { id: "claude", available: false, command: "" },
      { id: "qwen", available: false, command: "" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    expect(await screen.findByText(/暂未检测到已安装的本地 CLI/)).toBeInTheDocument();
    expect(document.querySelectorAll(".wb-cli-chip").length).toBe(0);
    expect(Array.from(presetSelect.options).map((o) => o.value)).toEqual(["custom"]);
  });

  it("auto-discovers CLI models and thinking efforts, saves them, and displays them in the provider pill", async () => {
    const { bridge } = createMockBridge({
      settings: { provider: "local-cli", cliPreset: "codex" },
      detectedClis: [
        { id: "codex", available: true, command: "/usr/local/bin/codex" },
      ],
    });
    render(<AgentDock lang="zh" bridge={bridge} />);

    fireEvent.click(await screen.findByRole("button", { name: /配置 AI 服务/ }));
    await waitFor(() => {
      expect(bridge.discoverCliModels).toHaveBeenCalledWith({
        preset: "codex",
        command: "",
        refresh: false,
      });
    });

    const modelSelect = await waitFor(() => {
      const el = document.querySelector<HTMLSelectElement>('select[id$="ModelSelect"]');
      expect(el).not.toBeNull();
      return el!;
    });
    await waitFor(() => {
      expect(Array.from(modelSelect.options).some((o) => o.value === "gpt-6.3-astra")).toBe(true);
    });
    fireEvent.change(modelSelect, { target: { value: "gpt-6.3-astra" } });

    const effortSelect = document.querySelector<HTMLSelectElement>('select[id$="EffortSelect"]')!;
    expect(Array.from(effortSelect.options).map((o) => o.value)).toEqual(["", "low", "medium", "high"]);
    fireEvent.change(effortSelect, { target: { value: "high" } });

    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
    await waitFor(() => {
      expect(bridge.writeAgentSettings).toHaveBeenCalledWith({
        provider: "local-cli",
        cliPreset: "codex",
        cliCommand: "",
        cliArgs: "",
        cliModel: "gpt-6.3-astra",
        cliEffort: "high",
      });
    });
    const pill = screen.getByRole("button", { name: /配置 AI 服务/ });
    await waitFor(() => expect(pill).toHaveTextContent("GPT-6.3-Astra"));
    expect(pill.getAttribute("title")).toContain("Codex CLI");
    expect(pill.getAttribute("title")).toContain("gpt-6.3-astra");
    expect(pill.getAttribute("title")).toContain("high");
  });

  it("renders cleanly without crashing when externalSettings omits activeSkills and mcpEnabled (web mode)", () => {
    const partialSettings = {
      provider: "local-cli",
      cliPreset: "codex",
      cliCommand: "",
      cliArgs: "",
      cliModel: "",
      cliEffort: "",
      endpoint: "",
      model: "",
      hasKey: false,
    } as unknown as AgentPublicSettings;

    const { container } = render(
      <AgentDock lang="zh" externalSettings={partialSettings} />,
    );
    expect(container.querySelector(".wb-agent-dock")).toBeInTheDocument();
  });

  it("syncs externalDetectedClis, refreshes via onRefreshClis, and saves via onSaveCliSettings in web mode", async () => {
    const onRefreshClis = vi.fn(async () => [
      { id: "claude", available: true, command: "/usr/local/bin/claude" },
      { id: "codex", available: true, command: "/usr/local/bin/codex" },
      { id: "qwen", available: false, command: "" },
    ]);
    const onSaveCliSettings = vi.fn(async (patch) => ({
      provider: patch.provider ?? "local-cli",
      cliPreset: patch.cliPreset ?? "codex",
      cliCommand: patch.cliCommand ?? "",
      cliArgs: patch.cliArgs ?? "",
      cliModel: patch.cliModel ?? "",
      cliEffort: patch.cliEffort ?? "",
      endpoint: "",
      model: "",
      hasKey: false,
      mcpEnabled: true,
      activeSkills: [],
    }));
    const externalDetectedClis = [
      { id: "claude", available: true, command: "/usr/local/bin/claude" },
      { id: "codex", available: true, command: "/usr/local/bin/codex" },
      { id: "qwen", available: false, command: "" },
    ];
    const externalSettings = {
      provider: "local-cli",
      cliPreset: "codex",
      cliCommand: "",
      cliArgs: "",
      cliModel: "",
      cliEffort: "",
      endpoint: "",
      model: "",
      hasKey: false,
    } as unknown as AgentPublicSettings;

    const { container } = render(
      <AgentDock
        lang="zh"
        externalSettings={externalSettings}
        externalDetectedClis={externalDetectedClis}
        onRefreshClis={onRefreshClis}
        onSaveCliSettings={onSaveCliSettings}
      />,
    );

    // Config drawer starts collapsed by default even in web mode
    expect(container.querySelector(".wb-agent-config-drawer")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /配置 AI 服务/ }));
    expect(container.querySelector(".wb-agent-config-drawer")).toBeInTheDocument();

    const chips = Array.from(container.querySelectorAll(".wb-cli-chip"));
    expect(chips.map((el) => el.textContent?.trim())).toEqual(["claude", "codex"]);
    for (const chip of chips) {
      expect(chip.querySelector(".wb-agent-dot.ready")).toBeInTheDocument();
      expect(chip.querySelector(".wb-cli-chip-status")).toBeNull();
    }
    expect(container.querySelectorAll("select:not(.wb-wheel-native-proxy)")).toHaveLength(0);

    const presetSelect = document.getElementById("agentDockCliPreset") as HTMLSelectElement;
    expect(Array.from(presetSelect.options).map((o) => o.value)).toEqual([
      "claude",
      "codex",
      "custom",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() => expect(onRefreshClis).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
    await waitFor(() =>
      expect(onSaveCliSettings).toHaveBeenCalledWith({
        provider: "local-cli",
        cliPreset: "codex",
        cliCommand: "",
        cliArgs: "",
        cliModel: "",
        cliEffort: "",
      }),
    );
    expect(container.querySelector(".wb-agent-config-drawer")).not.toBeInTheDocument();
  });

  it("shows a clear notice when clicking Send in browser-only preview (no Electron bridge)", () => {
    const externalSettings = {
      provider: "local-cli",
      cliPreset: "claude",
      cliCommand: "",
      cliArgs: "",
      cliModel: "",
      cliEffort: "",
      endpoint: "",
      model: "",
      hasKey: false,
      mcpEnabled: true,
      activeSkills: [],
    } as AgentPublicSettings;

    const { container } = render(
      <AgentDock lang="zh" externalSettings={externalSettings} />,
    );

    const promptInput = screen.getByLabelText("Agent 提示词");
    fireEvent.change(promptInput, { target: { value: "分析当前鼓谱" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));

    const errorEl = container.querySelector(".wb-error");
    expect(errorEl).toBeInTheDocument();
    expect(errorEl).toHaveTextContent(/Electron 桌面端/);
  });

  it("copies assistant replies via writeClipboardText, falls back to clipboard API and execCommand, and never fakes success", async () => {
    const { bridge, emitEvent } = createMockBridge();
    const writeClipboardText = vi.fn(async () => true);
    bridge.writeClipboardText = writeClipboardText;

    render(<AgentDock lang="zh" bridge={bridge} />);
    const input = screen.getByLabelText("Agent 提示词");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(bridge.sendAgentMessage).toHaveBeenCalled());
    const runId = vi.mocked(bridge.sendAgentMessage!).mock.calls[0][0].runId!;
    emitEvent({ runId, type: "assistant-message", text: "校对结论内容" });
    emitEvent({ runId, type: "done" });

    // 1. Uses native Electron IPC bridge when available
    const copyBtn = await screen.findByRole("button", { name: /复制/ });
    fireEvent.click(copyBtn);
    await waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith("校对结论内容"));
    expect(await screen.findByText("已复制")).toBeInTheDocument();

    // 2. Falls back to execCommand when IPC & navigator.clipboard fail
    writeClipboardText.mockRejectedValueOnce(new Error("ipc denied"));
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(async () => { throw new Error("perm denied"); }) },
    });
    const origExec = document.execCommand;
    const execMock = vi.fn(() => true);
    document.execCommand = execMock;
    try {
      fireEvent.click(screen.getByRole("button", { name: /复制|已复制/ }));
      await waitFor(() => expect(execMock).toHaveBeenCalledWith("copy"));
      expect(await screen.findByText("已复制")).toBeInTheDocument();

      // 3. Does not show "已复制" if all copy methods fail
      writeClipboardText.mockRejectedValueOnce(new Error("ipc denied"));
      execMock.mockReturnValueOnce(false);
      fireEvent.click(screen.getByRole("button", { name: /复制|已复制/ }));
      await waitFor(() => {
        expect(screen.queryByText("已复制")).not.toBeInTheDocument();
      });
    } finally {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: origClipboard });
      document.execCommand = origExec;
    }
  });

  it("shows the permission selector inside the CLI config drawer and updates mutable policy categories", async () => {
    const { bridge } = createMockBridge({
      settings: { provider: "local-cli", cliPreset: "codex" },
    });
    render(<AgentDock lang="zh" bridge={bridge} />);

    const composerWrap = document.querySelector(".wb-agent-composer-wrap") as HTMLElement;
    expect(within(composerWrap).queryByLabelText("Agent 权限")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /配置 AI 服务/ }));
    const configDrawer = document.querySelector(".wb-agent-config-drawer") as HTMLElement;
    // Advanced CLI options start expanded by default
    expect(await within(configDrawer).findByText("自定义命令（可选）")).toBeInTheDocument();
    const permSelect = configDrawer.querySelector(".wb-agent-perm-select select.wb-wheel-native-proxy") as HTMLSelectElement;
    // Default mock bridge has mixed rules (editor.mutate=ask, library.destructive=deny)
    await waitFor(() => expect((permSelect as HTMLSelectElement).value).toBe("custom"));

    fireEvent.change(permSelect, { target: { value: "allow" } });
    await waitFor(() => {
      expect(bridge.writeAgentPolicy).toHaveBeenCalledWith({
        rules: {
          "ui.interaction": "allow",
          "ui.widget": "allow",
          "editor.mutate": "allow",
          "library.write": "allow",
          "library.destructive": "allow",
        },
      });
    });
    await waitFor(() => expect((permSelect as HTMLSelectElement).value).toBe("allow"));

    fireEvent.change(permSelect, { target: { value: "ask" } });
    await waitFor(() => {
      expect(bridge.writeAgentPolicy).toHaveBeenLastCalledWith({
        rules: {
          "ui.interaction": "ask",
          "ui.widget": "ask",
          "editor.mutate": "ask",
          "library.write": "ask",
          "library.destructive": "ask",
        },
      });
    });
    await waitFor(() => expect((permSelect as HTMLSelectElement).value).toBe("ask"));

    // Save Settings button sits below the permission selector at the bottom of the config panel
    const saveBtn = within(configDrawer).getByRole("button", { name: "保存配置" });
    expect(
      Boolean(permSelect.compareDocumentPosition(saveBtn) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
  });

  it("shows a context window ring after skills pill and opens details with real CLI quota windows", async () => {
    const { bridge } = createMockBridge({
      settings: { provider: "local-cli", cliPreset: "codex", cliModel: "gpt-6.3-astra" },
      detectedClis: [{ id: "codex", available: true, command: "/usr/local/bin/codex" }],
    });
    bridge.readCliUsage = vi.fn(async () => ({
      preset: "codex",
      source: "session" as const,
      plan: "plus",
      windows: [
        { label: "5h", usedPercent: 4, remainingPercent: 96, windowMinutes: 300, resetsAt: "2026-12-30T20:00:00Z" },
        { label: "7d", usedPercent: 81, remainingPercent: 19, windowMinutes: 10080, resetsAt: "2027-01-03T12:00:00Z" },
      ],
      stats: [],
      updatedAt: "2026-12-30T15:00:00Z",
    }));
    render(<AgentDock lang="zh" bridge={bridge} />);

    const composerLeft = document.querySelector(".wb-agent-composer-left") as HTMLElement;
    const skillsPill = await within(composerLeft).findByRole("button", { name: /技能与工具档位/ });
    const ringBtn = within(composerLeft).getByRole("button", { name: "上下文窗口与余额" });
    expect(
      Boolean(skillsPill.compareDocumentPosition(ringBtn) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Clicking the skills pill opens categorized skills popover with 3 tier presets
    fireEvent.click(skillsPill);
    const skillsPopover = await screen.findByRole("dialog", { name: "技能与工具档位" });
    expect(within(skillsPopover).getByRole("button", { name: /极简/ })).toBeInTheDocument();
    expect(within(skillsPopover).getByRole("button", { name: /标准/ })).toBeInTheDocument();
    expect(within(skillsPopover).getByRole("button", { name: /完整/ })).toBeInTheDocument();
    fireEvent.click(within(skillsPopover).getByRole("button", { name: /极简/ }));
    await waitFor(() => {
      expect(bridge.writeAgentSettings).toHaveBeenCalledWith({ activeSkills: [] });
    });
    fireEvent.keyDown(window, { key: "Escape" });

    // Clicking the ring opens the details & balance popover and forces fresh local read
    fireEvent.click(ringBtn);
    const popover = await screen.findByRole("dialog", { name: "上下文窗口与订阅余额" });
    await waitFor(() =>
      expect(bridge.readCliUsage).toHaveBeenCalledWith({ preset: "codex", command: "", refresh: true }),
    );
    expect(popover).toHaveTextContent(/系统与工具/);
    expect(popover).toHaveTextContent(/272k tokens/);
    expect(popover).toHaveTextContent(/plus/i);
    expect(popover).toHaveTextContent(/96%/);
    expect(popover).toHaveTextContent(/19%/);
    expect(popover).toHaveTextContent(/来自本地会话快照/);

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "上下文窗口与订阅余额" })).not.toBeInTheDocument();
    });
  });

  it("refreshes codex usage on run done, matches default model context window, and explains missing desktop IPC", async () => {
    const { bridge, emitEvent } = createMockBridge({
      settings: { provider: "local-cli", cliPreset: "codex", cliModel: "" },
      detectedClis: [{ id: "codex", available: true, command: "/usr/local/bin/codex" }],
    });
    bridge.discoverCliModels = vi.fn(async () => ({
      preset: "codex",
      source: "cache" as const,
      defaultModel: "gpt-6.3-astra",
      models: [{ id: "gpt-6.3-astra", label: "GPT-6.3-Astra", contextWindow: 272000 }],
      efforts: [],
      supportsEffort: false,
    }));
    bridge.readCliUsage = vi.fn(async () => ({
      preset: "codex",
      source: "session" as const,
      plan: "plus",
      windows: [{ label: "5h", usedPercent: 10, remainingPercent: 90, windowMinutes: 300 }],
      stats: [],
      updatedAt: "2027-01-02T04:33:29Z",
    }));
    render(<AgentDock lang="zh" bridge={bridge} />);

    const ringBtn = await screen.findByRole("button", { name: "上下文窗口与余额" });
    await waitFor(() => expect(bridge.discoverCliModels).toHaveBeenCalled());
    // Ring arc renders a visible minimum dash when system+tools > 0
    const fillCircle = ringBtn.querySelector(".wb-agent-ctx-ring-fill");
    expect(Number(fillCircle?.getAttribute("stroke-dasharray"))).toBeGreaterThan(
      Number(fillCircle?.getAttribute("stroke-dashoffset")),
    );

    // Default model context window (272k) is resolved even when cliModel is blank
    fireEvent.click(ringBtn);
    const popover = await screen.findByRole("dialog", { name: "上下文窗口与订阅余额" });
    expect(popover).toHaveTextContent(/272k tokens/);

    // Finishing an agent run triggers a fresh quota lookup for codex
    const callsBeforeDone = (bridge.readCliUsage as ReturnType<typeof vi.fn>).mock.calls.length;
    emitEvent({ runId: "r-done", type: "done" });
    await waitFor(() =>
      expect((bridge.readCliUsage as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(callsBeforeDone),
    );

    // Missing readCliUsage bridge shows desktop IPC message instead of blaming the CLI
    const noUsageBridge = createMockBridge({
      settings: { provider: "local-cli", cliPreset: "codex", cliModel: "" },
      detectedClis: [{ id: "codex", available: true, command: "/usr/local/bin/codex" }],
    }).bridge;
    delete noUsageBridge.readCliUsage;
    const { container } = render(<AgentDock lang="zh" bridge={noUsageBridge} />);
    const secondRing = within(container).getByRole("button", { name: "上下文窗口与余额" });
    fireEvent.click(secondRing);
    expect(await within(container).findByText(/需在桌面应用中读取本地 CLI 配额/)).toBeInTheDocument();
  });

  it("manages skills popover presets, custom toggle, keyboard dismissal, and quota stale/credits/error states", async () => {
    const { bridge, emitEvent } = createMockBridge({
      settings: { provider: "local-cli", cliPreset: "codex", cliModel: "", activeSkills: [] },
      detectedClis: [
        { id: "codex", available: true, command: "/usr/local/bin/codex" },
        { id: "claude", available: true, command: "/usr/local/bin/claude" },
      ],
    });
    let resolveCodex!: (val: CliUsageResult) => void;
    let callCount = 0;
    bridge.readCliUsage = vi.fn(async (payload): Promise<CliUsageResult> => {
      callCount += 1;
      if (callCount === 1 && payload.preset === "codex") {
        return new Promise<CliUsageResult>((resolve) => {
          resolveCodex = resolve;
        });
      }
      if (payload.preset === "claude") {
        return {
          preset: "claude",
          source: "cache" as const,
          windows: [],
          stats: [{ label: "Sessions", value: "12" }],
          hint: "claude /usage",
        };
      }
      return {
        preset: payload.preset,
        source: "none" as const,
        windows: [],
        stats: [],
      };
    });

    const view = render(<AgentDock lang="zh" bridge={bridge} />);
    const composerLeft = document.querySelector(".wb-agent-composer-left") as HTMLElement;
    const skillsPill = await within(composerLeft).findByRole("button", { name: /技能与工具档位/ });
    const ringBtn = within(composerLeft).getByRole("button", { name: "上下文窗口与余额" });

    // 1. Skills popover switches presets, toggles custom skill, closes on Escape / outside, and opens Skills tab
    fireEvent.click(skillsPill);
    const sp = await screen.findByRole("dialog", { name: "技能与工具档位" });
    expect(within(sp).getByText("16 工具")).toBeInTheDocument();
    fireEvent.click(within(sp).getByRole("button", { name: /完整/ }));
    await waitFor(() => expect(within(sp).getByText("32 工具")).toBeInTheDocument());
    fireEvent.click(within(sp).getByRole("button", { name: /标准/ }));
    await waitFor(() => expect(within(sp).getByText("23 工具")).toBeInTheDocument());

    // System token estimate rises from minimal to full when opening ctxPopover
    fireEvent.click(ringBtn);
    expect(screen.queryByRole("dialog", { name: "技能与工具档位" })).not.toBeInTheDocument();
    const cp = await screen.findByRole("dialog", { name: "上下文窗口与订阅余额" });
    expect(cp).toHaveTextContent(/系统与工具/);
    // Opening ctxPopover triggered slow codex lookup
    await waitFor(() => expect(bridge.readCliUsage).toHaveBeenCalledTimes(1));

    // Closing ctxPopover by clicking outside
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "上下文窗口与订阅余额" })).not.toBeInTheDocument());

    // Toggle individual skill via SkillsTab -> preset label becomes "1 技能"
    fireEvent.click(skillsPill);
    const sp2 = await screen.findByRole("dialog", { name: "技能与工具档位" });
    fireEvent.click(within(sp2).getByRole("button", { name: /极简/ }));
    await waitFor(() => expect(within(sp2).getByText("16 工具")).toBeInTheDocument());
    fireEvent.click(within(sp2).getByRole("checkbox", { name: /Drum Score Review/ }));
    await waitFor(() => expect(skillsPill).toHaveTextContent("1 技能"));

    // Escape closes popover and focuses skills pill
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "技能与工具档位" })).not.toBeInTheDocument());
    expect(document.activeElement).toBe(skillsPill);

    // Manage button switches to Skills tab with presets and +N unlock badge
    fireEvent.click(skillsPill);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "技能与工具档位" })).getByRole("button", { name: "管理技能" }));
    expect(await screen.findByRole("group", { name: "快速档位预设" })).toBeInTheDocument();
    expect(screen.getByText("+2")).toBeInTheDocument();

    // 2. Switching preset clears stale state and discards late codex response; claude refreshes on done
    fireEvent.click(screen.getByRole("tab", { name: "对话 Agent" }));
    const claudeSettings = { ...(await bridge.readAgentSettings!()), cliPreset: "claude" as const };
    view.rerender(<AgentDock lang="zh" bridge={bridge} externalSettings={claudeSettings} />);
    fireEvent.click(await screen.findByRole("button", { name: "上下文窗口与余额" }));
    const cpClaude = await screen.findByRole("dialog", { name: "上下文窗口与订阅余额" });
    await waitFor(() => expect(cpClaude).toHaveTextContent("12"));
    expect(cpClaude).toHaveTextContent(/claude \/usage/);

    // Late codex response MUST be ignored
    await act(async () => {
      resolveCodex({
        preset: "codex",
        source: "session",
        plan: "plus",
        credits: "99.99",
        windows: [],
        stats: [],
        hint: "codex /status",
      });
    });
    expect(cpClaude).not.toHaveTextContent("99.99");

    // Finishing a run on claude refreshes local stats cache
    const beforeDone = (bridge.readCliUsage as ReturnType<typeof vi.fn>).mock.calls.length;
    emitEvent({ runId: "r-claude", type: "done" });
    await waitFor(() =>
      expect((bridge.readCliUsage as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(beforeDone),
    );

    // 3. Credits-only codex response shows credits + hint; unsupported custom preset shows fallback copy
    bridge.readCliUsage = vi.fn(async () => ({
      preset: "codex",
      source: "session" as const,
      plan: "plus",
      credits: "4.00",
      windows: [],
      stats: [],
      hint: "codex /status",
    }));
    const codexSettings = { ...(await bridge.readAgentSettings!()), cliPreset: "codex" as const };
    view.rerender(<AgentDock lang="zh" bridge={bridge} externalSettings={codexSettings} />);
    await waitFor(() => expect(cpClaude).toHaveTextContent("4.00"));
    expect(cpClaude).toHaveTextContent(/codex \/status/);
    expect(cpClaude).not.toHaveTextContent(/未提供订阅余额查询接口/);

    bridge.readCliUsage = vi.fn(async () => ({
      preset: "custom",
      source: "none" as const,
      windows: [],
      stats: [],
    }));
    const customSettings = { ...(await bridge.readAgentSettings!()), cliPreset: "custom" as const };
    view.rerender(<AgentDock lang="zh" bridge={bridge} externalSettings={customSettings} />);
    fireEvent.click(within(cpClaude).getByRole("button", { name: "刷新余额" }));
    expect(await within(cpClaude).findByText(/当前 CLI 未提供订阅余额查询接口/)).toBeInTheDocument();
  });

  it("keeps agy usage lookup manual until the user clicks Query", async () => {
    const { bridge } = createMockBridge({
      settings: { provider: "local-cli", cliPreset: "agy", cliModel: "" },
      detectedClis: [{ id: "agy", available: true, command: "/usr/local/bin/agy" }],
    });
    bridge.readCliUsage = vi.fn(async () => ({
      preset: "agy",
      source: "command" as const,
      windows: [
        { group: "Gemini Models", label: "5h", usedPercent: 20, remainingPercent: 80, windowMinutes: 300 },
      ],
      stats: [],
    }));
    render(<AgentDock lang="zh" bridge={bridge} />);

    const ringBtn = await screen.findByRole("button", { name: "上下文窗口与余额" });
    fireEvent.click(ringBtn);
    const popover = await screen.findByRole("dialog", { name: "上下文窗口与订阅余额" });
    expect(bridge.readCliUsage).not.toHaveBeenCalled();

    fireEvent.click(within(popover).getByRole("button", { name: "查询" }));
    await waitFor(() => expect(bridge.readCliUsage).toHaveBeenCalledWith({ preset: "agy", command: "", refresh: true }));
    expect(await within(popover).findByText(/80%/)).toBeInTheDocument();
  });

  it("uses steering by default when sending while a run is already active", async () => {
    const { bridge, emitEvent } = createMockBridge();
    let resolveFirst!: (val: { runId: string; text?: string }) => void;
    let callCount = 0;
    bridge.sendAgentMessage = vi.fn(async (payload) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise<{ runId: string; text?: string }>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return { runId: payload.runId || "run-2", text: "好的，看第 2 小节" };
    });
    render(<AgentDock lang="zh" bridge={bridge} />);

    const input = await screen.findByLabelText("Agent 提示词");
    fireEvent.change(input, { target: { value: "先看第 1 小节" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(bridge.sendAgentMessage).toHaveBeenCalledTimes(1));
    const runId1 = vi.mocked(bridge.sendAgentMessage!).mock.calls[0][0].runId!;
    emitEvent({ runId: runId1, type: "assistant-delta", text: "正在查看第 1 小节…" });

    // While run 1 is active, typing enables a Steer button alongside Stop
    fireEvent.change(input, { target: { value: "改看第 2 小节" } });
    expect(screen.getByRole("button", { name: "停止" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "引导发送" })).toBeInTheDocument();

    // Pressing Enter steers immediately: cancels run 1 and sends run 2 with prior partial context
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(bridge.cancelAgentRun).toHaveBeenCalledWith(runId1));
    await waitFor(() => expect(bridge.sendAgentMessage).toHaveBeenCalledTimes(2));

    const secondCall = vi.mocked(bridge.sendAgentMessage!).mock.calls[1][0];
    expect(secondCall.text).toBe("改看第 2 小节");
    expect(secondCall.history).toEqual([
      { role: "user", content: "先看第 1 小节" },
      { role: "assistant", content: "正在查看第 1 小节…" },
    ]);

    // Late cancellation error / resolution from run 1 is ignored
    emitEvent({ runId: runId1, type: "error", error: "Cancelled" });
    resolveFirst({ runId: runId1, text: "late stale response" });
    await waitFor(() => expect(screen.getByText("好的，看第 2 小节")).toBeInTheDocument());
    expect(screen.queryByText("Cancelled")).not.toBeInTheDocument();
    expect(screen.queryByText("late stale response")).not.toBeInTheDocument();
  });
});

describe("Work started from the workbench", () => {
  const task = { id: "arrange-1", level: "arrange" as const, song: "S", text: "Do level 2" };

  it("sends a task once in a fresh context and reports how it ended", async () => {
    const { bridge } = createMockBridge();
    const onTaskStart = vi.fn(), onTaskEnd = vi.fn();
    const settings = await bridge.readAgentSettings!();
    const view = render(<AgentDock lang="en" bridge={bridge} externalSettings={null} task={task} onTaskStart={onTaskStart} onTaskEnd={onTaskEnd} />);
    await act(async () => {});
    expect(bridge.sendAgentMessage).not.toHaveBeenCalled(); // The stored provider is not known yet.
    view.rerender(<AgentDock lang="en" bridge={bridge} externalSettings={settings} task={task} onTaskStart={onTaskStart} onTaskEnd={onTaskEnd} />);
    await waitFor(() => expect(onTaskEnd).toHaveBeenCalledWith(task, true));
    expect(bridge.sendAgentMessage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(bridge.sendAgentMessage!).mock.calls[0][0]).toMatchObject({ text: "Do level 2", history: [] });
  });

  it("puts a prepared prompt in the composer without sending it or losing typed text", async () => {
    const { bridge } = createMockBridge();
    const settings = await bridge.readAgentSettings!();
    const onDraftTaken = vi.fn();
    const dock = (draft: { id: string; text: string } | null) =>
      <AgentDock lang="en" bridge={bridge} externalSettings={settings} draft={draft} onDraftTaken={onDraftTaken} />;
    const view = render(dock({ id: "1", text: "First song" }));
    const box = screen.getByLabelText("Agent Prompt") as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("First song"));
    expect(onDraftTaken).toHaveBeenCalledTimes(1);
    view.rerender(dock({ id: "2", text: "Second song" }));
    await waitFor(() => expect(box.value).toBe("Second song"));
    fireEvent.change(box, { target: { value: "My own words" } });
    view.rerender(dock({ id: "3", text: "Third song" }));
    await waitFor(() => expect(box.value).toBe("My own words\n\nThird song"));
    expect(bridge.sendAgentMessage).not.toHaveBeenCalled();
  });

  it("explains why external MCP mode cannot run a level", async () => {
    const { bridge } = createMockBridge({ settings: { provider: "external-mcp" } });
    const onTaskEnd = vi.fn();
    render(<AgentDock lang="en" bridge={bridge} externalSettings={await bridge.readAgentSettings!()} task={task} onTaskEnd={onTaskEnd} />);
    await waitFor(() => expect(onTaskEnd).toHaveBeenCalledWith(task, false));
    expect(screen.getByText(/External MCP mode cannot start work here/)).toBeTruthy();
    expect(bridge.sendAgentMessage).not.toHaveBeenCalled();
  });

  it("offers skill-free starters, persists chat history sessions, and notifies on background completion/error", async () => {
    localStorage.clear();
    const showNotification = vi.fn(async (_payload: { title: string; body: string }) => true);
    const { bridge, emitEvent } = createMockBridge();
    bridge.showNotification = showNotification;
    render(<AgentDock lang="zh" bridge={bridge} open rightDockMode="agent" onRightDockModeChange={vi.fn()} />);

    // Checklist tab replaces Manual Review
    expect(screen.getByRole("tab", { name: /校对清单/ })).toBeInTheDocument();

    // Skill-free starter prompts
    expect(screen.getByRole("button", { name: /校对当前小节有没有问题/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /校对整首曲子有没有问题/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /检查当前鼓谱可演奏性/ })).toBeInTheDocument();

    // Send a message and let it finish while document is unfocused
    const hasFocusSpy = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const box = screen.getByLabelText("Agent 提示词");
    fireEvent.change(box, { target: { value: "第一轮会话标题" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(bridge.sendAgentMessage).toHaveBeenCalledTimes(1));
    const runId = vi.mocked(bridge.sendAgentMessage!).mock.calls[0][0].runId!;
    act(() => {
      emitEvent({ runId, type: "assistant-message", text: "已完成检查" });
      emitEvent({ runId, type: "done" });
    });
    await waitFor(() => expect(showNotification).toHaveBeenCalled());
    expect(showNotification.mock.calls[0][0]).toMatchObject({ title: expect.stringContaining("完成") });
    hasFocusSpy.mockRestore();

    // Start new chat -> previous chat stays in history popover and can be restored or deleted
    fireEvent.click(screen.getByRole("button", { name: "新对话" }));
    expect(screen.queryByText("已完成检查")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "历史对话" }));
    expect(await screen.findByText("第一轮会话标题")).toBeInTheDocument();
    fireEvent.click(screen.getByText("第一轮会话标题"));
    expect(await screen.findByText("已完成检查")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "历史对话" }));
    fireEvent.click(screen.getByRole("button", { name: /删除会话 第一轮会话标题/ }));
    expect(screen.queryByText("第一轮会话标题")).not.toBeInTheDocument();
  });
});
