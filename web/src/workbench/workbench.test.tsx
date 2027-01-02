import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, waitFor, act } from "@testing-library/react";
import { App } from "../App";
import { deleteBarAt, insertBarAfter } from "./editor/history";
import { buildSavePayload, type SongPayload } from "./api/client";
import { computeBarOpticalWeight, computeSystemBarWidths } from "./utils/naturalSpacing";
import { CELL_DOUBLE_32, CELL_NORMAL, type CellState } from "../drummer-shared/types/pattern";

describe("Desktop Workbench App & Contracts", () => {
  let activeJobOnServer = false;
  let lastSavePayload: Record<string, unknown> | null = null;

  beforeEach(() => {
    localStorage.clear();
    activeJobOnServer = false;
    lastSavePayload = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({
              videos: [
                {
                  name: "DemoBeat",
                  bars: 2,
                  annotated: true,
                  hasAudio: true,
                  hasVideo: false,
                  source: "score",
                  canRestore: true,
                  job: activeJobOnServer ? { stage: "OMR", pct: 40 } : null,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/song")) {
          // Exact FastAPI /api/song nested bars[].grid + tempo + 1-based barBpm contract
          return new Response(
            JSON.stringify({
              name: "DemoBeat",
              total: 2,
              drums: ["Snare", "Kick"],
              cellsPerBar: 16,
              hasAudio: true,
              source: "score",
              tempo: { bpm: 120, ts: 4, offsetMs: -150 },
              barBpm: { "2": 132 },
              dynamics: [{ start: 16, len: 8, mode: "cresc" }],
              systemBreaks: [2],
              scoreTitle: "Demo Beat",
              subtitle: "Test Sub",
              author: "Drumaio",
              bars: [
                {
                  bar: 1,
                  imgBar: 10,
                  img: true,
                  mr: 0,
                  ins: false,
                  tuplets: [],
                  grid: [
                    [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                    [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
                  ],
                },
                {
                  bar: 2,
                  imgBar: 11,
                  img: true,
                  mr: 0,
                  ins: false,
                  tuplets: [],
                  grid: [Array(16).fill(0), Array(16).fill(0)],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/save")) {
          lastSavePayload = JSON.parse(String(init?.body || "{}"));
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.drumaio;
  });

  it("mounts SPA readiness hooks, syncs updater prefs, and persists preferences via bridge", async () => {
    const checkUpdates = vi.fn(async () => ({
      status: "current" as const,
      currentVersion: "0.3.0",
      canInstall: true,
      autoCheck: false,
      autoDownload: false,
      hasToken: false,
    }));
    const writePreferences = vi.fn(async (p) => p);
    window.drumaio = {
      getSystemLanguage: async () => "zh",
      readPreferences: async () => ({ language: "zh", theme: "Dracula" }),
      writePreferences,
      readUpdateState: async () => ({
        status: "available",
        currentVersion: "0.3.0",
        availableVersion: "0.3.1",
        canInstall: true,
        autoCheck: false,
        autoDownload: false,
        hasToken: false,
      }),
      writeUpdateSettings: async (v) => ({
        status: "available",
        currentVersion: "0.3.0",
        availableVersion: "0.3.1",
        canInstall: true,
        autoCheck: v.autoCheck,
        autoDownload: v.autoDownload,
        hasToken: false,
      }),
      checkUpdates,
      readAISettings: async () => ({ endpoint: "", model: "", key: "" }),
    };

    const { container } = render(<App />);
    expect(container.querySelector("#drumaio-spa-ready")).toBeInTheDocument();
    expect(container.querySelector("#desktopLanguage")).toBeInTheDocument();
    expect(container.querySelector("#desktopUpdates")).toBeInTheDocument();
    expect(container.querySelector("#desktopSettings")).toBeInTheDocument();
    expect(container.querySelector("#agentToggle")).toBeInTheDocument();
    expect(typeof window.drumaioPrepareRestart).toBe("function");

    fireEvent.click(container.querySelector("#desktopSettings")!);
    const themeSel = await waitFor(() => {
      const el = container.querySelector("#desktopTheme") as HTMLSelectElement | null;
      expect(el).toBeInTheDocument();
      return el!;
    });
    fireEvent.change(themeSel, { target: { value: "Nord" } });
    expect(document.documentElement.style.getPropertyValue("--bg-color")).toBe("#2e3440");
    expect(writePreferences).toHaveBeenCalledWith({ theme: "Nord" });

    // Open update modal and confirm stored false autoCheck/autoDownload were NOT overwritten to true
    fireEvent.click(container.querySelector("#desktopUpdates")!);
    await waitFor(() => expect(container.querySelector("#updateAutoCheck")).toBeInTheDocument());
    await waitFor(() => {
      expect((container.querySelector("#updateAutoCheck") as HTMLInputElement).checked).toBe(false);
      expect((container.querySelector("#updateAutoDownload") as HTMLInputElement).checked).toBe(false);
    });
    fireEvent.click(container.querySelector("#updateCheck")!);
    await waitFor(() => expect(checkUpdates).toHaveBeenCalled());
  });

  it("opens Settings directly on the Updates tab with restart banner when #desktopSettings is green (ready)", async () => {
    window.drumaio = {
      getSystemLanguage: async () => "en",
      readPreferences: async () => ({ language: "en", theme: "Light", onboardingCompleted: true }),
      writePreferences: async (p) => p,
      readUpdateState: async () => ({
        status: "ready",
        currentVersion: "0.4.2",
        availableVersion: "0.4.3",
        canInstall: true,
        autoCheck: true,
        autoDownload: true,
        hasToken: false,
      }),
      installUpdate: vi.fn(async () => true),
      readAISettings: async () => ({ endpoint: "", model: "", key: "" }),
    };

    const { container } = render(<App />);
    const settingsBtn = container.querySelector("#desktopSettings") as HTMLButtonElement;
    await waitFor(() => expect(settingsBtn.dataset.variant).toBe("accent"));
    fireEvent.click(settingsBtn);
    await waitFor(() => expect(document.querySelector("#updateReadyBanner")).toBeInTheDocument());
    expect(document.querySelector("#updateRestart")).toBeInTheDocument();
  });

  it("parses nested /api/song bars[].grid, saves full payload, and blocks restart while job is active", async () => {
    const { container, findByText } = render(<App />);
    const item = await findByText("DemoBeat");
    fireEvent.click(item);

    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));
    // Verify nested bars[0].grid was unpacked properly (Snare at cell 4 = 1, Kick at cell 0 = 1)
    expect(
      container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="4"]')?.getAttribute("data-state"),
    ).toBe("1");
    expect(
      container.querySelector('[data-bar-idx="0"][data-drum-idx="1"][data-cell-idx="0"]')?.getAttribute("data-state"),
    ).toBe("1");

    // Edit via keyboard shortcut on selected cell and flush via drumaioPrepareRestart
    const targetCell = container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="2"]')!;
    fireEvent.pointerDown(targetCell);
    fireEvent.pointerUp(targetCell);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(targetCell.getAttribute("data-state")).toBe("1");

    // Switch grooveFeel selector to shuffle-8 and verify payload preserves it
    const feelSel = container.querySelector("#grooveFeel") as HTMLSelectElement;
    expect(feelSel).toBeInTheDocument();
    fireEvent.change(feelSel, { target: { value: "shuffle-8" } });

    // While server reports active OMR job, restart must be refused
    activeJobOnServer = true;
    let approved = true;
    await act(async () => {
      approved = await window.drumaioPrepareRestart!();
    });
    expect(approved).toBe(false);
    expect(lastSavePayload).not.toBeNull();
    expect(lastSavePayload!.grooveFeel).toBe("shuffle-8");
    // Verify imgBar and 1-based barBpm were preserved in saved payload
    expect((lastSavePayload!.bars as Array<{ imgBar: number }>)[0].imgBar).toBe(10);
    expect((lastSavePayload!.barBpm as Record<string, number>)["2"]).toBe(132);

    // Once job finishes, restart approves cleanly
    activeJobOnServer = false;
    await act(async () => {
      approved = await window.drumaioPrepareRestart!();
    });
    expect(approved).toBe(true);

    fireEvent.change(feelSel, { target: { value: "straight" } });
    await act(async () => {
      approved = await window.drumaioPrepareRestart!();
    });
    expect(approved).toBe(true);
    expect(lastSavePayload!.grooveFeel).toBe("straight");
  });

  it("keeps unsaved edits when the open score is selected again", async () => {
    const { container, findByText } = render(<App />);
    const item = await findByText("DemoBeat");
    fireEvent.click(item);
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));
    const selector = '[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="2"]';
    const selCell = container.querySelector(selector)!;
    fireEvent.pointerDown(selCell);
    fireEvent.pointerUp(selCell);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(container.querySelector(selector)).toHaveAttribute("data-state", "1");

    await act(async () => fireEvent.click(item));

    expect(container.querySelector(selector)).toHaveAttribute("data-state", "1");
    expect(container.querySelector(".wb-hud-dirty")).toBeInTheDocument();
  });

  it("keeps edits made while saving before returning home", async () => {
    let finishSave!: (response: Response) => void;
    const baseFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith("/api/save")) return new Promise<Response>((resolve) => { finishSave = resolve; });
      return baseFetch(input, init);
    }));
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));

    const firstEdit = '[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="1"]';
    const firstCell = container.querySelector(firstEdit)!;
    fireEvent.pointerDown(firstCell);
    fireEvent.pointerUp(firstCell);
    fireEvent.keyDown(window, { key: "Enter" });

    fireEvent.click(container.querySelector("#brandHome")!);
    await waitFor(() => expect(finishSave).toBeTypeOf("function"));
    const selector = '[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="2"]';
    const secondCell = container.querySelector(selector)!;
    fireEvent.pointerDown(secondCell);
    fireEvent.pointerUp(secondCell);
    fireEvent.keyDown(window, { key: "Enter" });
    await act(async () => finishSave(Response.json({ ok: true })));

    expect(container.querySelector(selector)).toHaveAttribute("data-state", "1");
    expect(container.querySelector(".wb-hud-dirty")).toBeInTheDocument();
  });

  it("blocks an update restart when active backend jobs cannot be checked", async () => {
    let unavailable = false;
    const baseFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (unavailable && String(input).startsWith("/api/videos")) return Promise.reject(new Error("offline"));
      return baseFetch(input, init);
    }));
    const { findByText } = render(<App />);
    await findByText("DemoBeat");
    unavailable = true;

    await expect(window.drumaioPrepareRestart!()).resolves.toBe(false);
  });

  it("remaps 1-based barBpm, dynamics, systemBreaks and preserves imgBar on bar insert/delete", () => {
    const song: SongPayload = {
      name: "Test",
      drums: ["Snare", "Kick"],
      grid: [Array(32).fill(0), Array(32).fill(0)],
      total: 2,
      ts: 4,
      meter: [4, 4],
      cellsPerBar: 16,
      bpm: 120,
      offsetMs: 0,
      barBpm: { "2": 140 },
      bars: [
        { bar: 1, imgBar: 5, img: true, mr: 0, ins: false, tuplets: [] },
        { bar: 2, imgBar: 6, img: true, mr: 0, ins: false, tuplets: [] },
      ],
      dynamics: [{ start: 16, len: 8, mode: "cresc" }],
      systemBreaks: [2],
      sectionMarks: { "1": "A", "2": "B" },
      hasAudio: false,
      hasVideo: false,
      hasFullScore: false,
      warnings: [],
      scoreTitle: "Test",
      subtitle: "",
      author: "",
    };

    const inserted = insertBarAfter(song, 0);
    expect(inserted.total).toBe(3);
    expect(inserted.bars.map((b) => b.imgBar)).toEqual([5, 0, 6]);
    expect(inserted.bars[1].ins).toBe(true);
    expect(inserted.barBpm).toEqual({ "3": 140 });
    expect(inserted.dynamics).toEqual([{ start: 32, len: 8, mode: "cresc" }]);
    expect(inserted.systemBreaks).toEqual([3]);
    expect(inserted.sectionMarks).toEqual({ "1": "A", "3": "B" });
    // Deleting the opening bar leaves the section, so its mark moves to the next bar.
    expect(deleteBarAt(inserted, 0).sectionMarks).toEqual({ "1": "A", "2": "B" });
    expect(deleteBarAt(inserted, 2).sectionMarks).toEqual({ "1": "A" });

    const deleted = deleteBarAt(inserted, 1);
    expect(deleted.total).toBe(2);
    expect(deleted.bars.map((b) => b.imgBar)).toEqual([5, 6]);
    expect(deleted.barBpm).toEqual({ "2": 140 });
    expect(deleted.dynamics).toEqual([{ start: 16, len: 8, mode: "cresc" }]);
    expect(deleted.systemBreaks).toEqual([2]);

    const payload = buildSavePayload(deleted);
    expect(payload.bars[0].imgBar).toBe(5);
    expect(payload.barBpm["2"]).toBe(140);
  });

  it("integrates #agentToggle dock, live workbench command bus, and approval modal", async () => {
    let commandHandler: ((cmd: Record<string, unknown>) => void) | undefined;
    let approvalHandler: ((req: Record<string, unknown>) => void) | undefined;
    const sendWorkbenchCommandResult = vi.fn();
    const sendAgentApprovalResponse = vi.fn();

    window.drumaio = {
      readPreferences: async () => ({ language: "en", theme: "Dracula" }),
      readAISettings: async () => ({ endpoint: "", model: "", key: "" }),
      readWorkspaceUI: async () => ({
        revision: 1,
        safeMode: false,
        history: [],
        spec: {
          schemaVersion: 1,
          density: "compact",
          themeTokens: {},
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
      }),
      readAgentSettings: async () => ({
        provider: "openai-compatible",
        endpoint: "",
        model: "",
        hasKey: false,
        cliPreset: "claude",
        cliCommand: "",
        cliArgs: "",
        cliModel: "",
        cliEffort: "",
        mcpEnabled: true,
        activeSkills: [],
      }),
      detectLocalClis: async () => [],
      readMcpStatus: async () => ({
        running: true,
        url: "http://127.0.0.1:19999/mcp",
        token: "tok",
        bridgePath: "mcp-bridge.json",
        clientConfig: {},
      }),
      readAgentPolicy: async () => ({
        rules: { "read.workbench": "allow" },
        maxPatchOps: 25,
        hardDeny: ["secrets"],
        sessionAllows: [],
      }),
      listSkills: async () => [],
      onWorkbenchCommand: (cb) => {
        commandHandler = cb as unknown as (cmd: Record<string, unknown>) => void;
        return () => {
          commandHandler = undefined;
        };
      },
      sendWorkbenchCommandResult,
      onAgentApprovalRequest: (cb) => {
        approvalHandler = cb as unknown as (req: Record<string, unknown>) => void;
        return () => {
          approvalHandler = undefined;
        };
      },
      sendAgentApprovalResponse,
    };

    const { container, findByText, queryByRole } = render(<App />);
    const songItem = await findByText("DemoBeat");
    fireEvent.click(songItem);
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    // Toggle AgentDock via protected #agentToggle button
    fireEvent.click(container.querySelector("#agentToggle")!);
    await waitFor(() => expect(container.querySelector(".wb-agent-dock")).toBeInTheDocument());
    expect(container.querySelector("#drumaio-spa-ready")?.getAttribute("data-density")).toBe("compact");

    // Incoming command bus call edits cell & returns result via IPC
    await act(async () => {
      commandHandler?.({
        requestId: "cmd-1",
        type: "edit_cells",
        barIndex: 0,
        edits: [{ drum: "Snare", cell: 2, state: 2 }],
      });
    });
    await waitFor(() =>
      expect(sendWorkbenchCommandResult).toHaveBeenCalledWith({
        requestId: "cmd-1",
        ok: true,
        result: { ok: true, applied: 1 },
      }),
    );
    expect(
      container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="2"]')?.getAttribute("data-state"),
    ).toBe("2");

    // Incoming approval request displays ApprovalModal and replies cleanly
    await act(async () => {
      approvalHandler?.({
        requestId: "req-42",
        source: "mcp",
        tool: "patch_ui_spec",
        category: "ui.interaction",
        summary: "Add shortcut",
      });
    });
    await waitFor(() => expect(queryByRole("dialog")).toBeInTheDocument());
    fireEvent.click(await findByText("Allow Once"));
    expect(sendAgentApprovalResponse).toHaveBeenCalledWith({
      requestId: "req-42",
      decision: "allow-once",
    });
  });

  it("computes optical bar weights and toggles natural spacing across toolbar, persistence, and performance modal", async () => {
    const emptyBar: CellState[][] = [Array(16).fill(0), Array(16).fill(0)];
    const grooveBar: CellState[][] = [
      Array.from({ length: 16 }, (_, c) => (c === 4 || c === 12 ? CELL_NORMAL : 0)),
      Array.from({ length: 16 }, (_, c) => (c % 4 === 0 ? CELL_NORMAL : 0)),
    ];
    const denseBar: CellState[][] = [
      Array.from({ length: 16 }, (_, c) => (c >= 8 ? CELL_DOUBLE_32 : CELL_NORMAL)),
      Array.from({ length: 16 }, () => CELL_NORMAL),
    ];

    const wEmpty = computeBarOpticalWeight(emptyBar, ["Snare", "Kick"], [], 16);
    const wGroove = computeBarOpticalWeight(grooveBar, ["Snare", "Kick"], [], 16);
    const wDense = computeBarOpticalWeight(denseBar, ["Snare", "Kick"], [], 16);
    expect(wDense).toBeGreaterThan(wGroove);
    expect(wGroove).toBeGreaterThan(wEmpty);

    const sysWidths = computeSystemBarWidths(
      [
        { grid: emptyBar },
        { grid: grooveBar },
        { grid: denseBar },
      ],
      ["Snare", "Kick"],
      16,
      1020,
    );
    expect(sysWidths).toHaveLength(3);
    expect(sysWidths[2]).toBeGreaterThan(sysWidths[1]);
    expect(sysWidths[1]).toBeGreaterThan(sysWidths[0]);
    expect(sysWidths.reduce((a, b) => a + b, 0)).toBeCloseTo(1020, 5);

    const writePreferences = vi.fn(async (p) => p);
    window.drumaio = {
      readPreferences: async () => ({ language: "zh", theme: "Dracula", naturalSpacing: false }),
      writePreferences,
      readAISettings: async () => ({ endpoint: "", model: "", key: "" }),
    };

    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card").length).toBe(2));

    const natBtn = container.querySelector("#naturalSpacingBtn") as HTMLButtonElement;
    expect(natBtn).toBeInTheDocument();
    expect(natBtn).not.toHaveClass("active-toggle");

    // Both spacing modes use the continuous score system.
    fireEvent.click(container.querySelector("#performanceBtn")!);
    await waitFor(() => expect(container.querySelector('.wb-print-system[data-spacing="grid"] svg')).toBeInTheDocument());

    expect(document.querySelector("#perfNaturalSpacingBtn")).not.toBeInTheDocument();
    fireEvent.click(document.querySelector(".wb-performance-modal .wb-performance-back")!);
    fireEvent.click(natBtn);
    fireEvent.click(container.querySelector("#performanceBtn")!);

    await waitFor(() => {
      expect(writePreferences).toHaveBeenCalledWith({ naturalSpacing: true });
      expect(localStorage.getItem("drumaio.naturalSpacing")).toBe("1");
      expect(natBtn).toHaveClass("active-toggle");
      expect(container.querySelector('.wb-print-system[data-spacing="natural"] svg')).toBeInTheDocument();
    });
  });

  it("saves line breaks edited in the performance score through the regular song document", async () => {
    const { container, findByText, findByRole } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));
    fireEvent.click(container.querySelector("#performanceBtn")!);
    const secondBar = await findByRole("button", { name: /Bar 2|第 2 小节/ });
    fireEvent.click(secondBar);
    fireEvent.keyDown(secondBar, { key: "Backspace" });
    expect(container.querySelectorAll(".wb-print-system svg")).toHaveLength(1);
    fireEvent.click(container.querySelector(".wb-performance-modal .wb-performance-back")!);
    fireEvent.click(container.querySelector("#save")!);
    await waitFor(() => expect(lastSavePayload?.systemBreaks).toEqual([]));
  });

  it("routes normal URL fetch & file upload automatically without rendering a route selector", async () => {
    const capturedFetches: Array<{ url: string; body?: string; formData?: FormData }> = [];
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = String(input);
        if (u.startsWith("/api/fetch-url")) {
          capturedFetches.push({ url: u, body: String(init?.body || "") });
          return new Response(JSON.stringify({ ok: true, name: "auto_song", route: "auto" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (u.startsWith("/api/upload")) {
          capturedFetches.push({ url: u, formData: init?.body as FormData });
          return new Response(JSON.stringify({ ok: true, name: "demo", route: "auto" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return baseFetch(input, init);
      }),
    );

    window.drumaio = {
      readPreferences: async () => ({ language: "zh", theme: "Dracula" }),
      writePreferences: vi.fn(async (p) => p),
      readAISettings: async () => ({ endpoint: "", model: "", key: "" }),
    };

    const { container, findByText } = render(<App />);
    await findByText("DemoBeat");

    // No engine route toggle in ImportHub
    expect(container.querySelector(".wb-route-group")).toBeNull();
    expect(container.querySelector("#aiImportBtn")).toBeInTheDocument();

    // Submitting a URL forwards route="auto" and step via unified Start Analysis button
    const urlInput = container.querySelector("#fetchUrl") as HTMLInputElement;
    const nameInput = container.querySelector("#fetchName") as HTMLInputElement;
    fireEvent.change(urlInput, { target: { value: "https://www.bilibili.com/video/BV1rZ421K7zZ" } });
    fireEvent.change(nameInput, { target: { value: "auto_song" } });
    fireEvent.click(container.querySelector("#aiImportBtn")!);

    await waitFor(() => expect(capturedFetches.some((f) => f.url === "/api/fetch-url")).toBe(true));
    const urlCall = capturedFetches.find((f) => f.url === "/api/fetch-url")!;
    expect(JSON.parse(urlCall.body!)).toEqual({
      url: "https://www.bilibili.com/video/BV1rZ421K7zZ",
      name: "auto_song",
      route: "auto",
      step: 8,
    });

    // Uploading a video file dispatches directly with the remembered route (no TranscriptionChoiceModal popup)
    const fileIn = container.querySelector("#fileIn") as HTMLInputElement;
    const file = new File(["video"], "cover.mp4", { type: "video/mp4" });
    fireEvent.change(fileIn, { target: { files: [file] } });

    await waitFor(() => expect(capturedFetches.some((f) => f.url === "/api/upload")).toBe(true));
    expect(document.querySelector("#transcriptionChoiceModal")).toBeNull();
    const uploadCall = capturedFetches.find((f) => f.url === "/api/upload")!;
    expect(uploadCall.formData?.get("route")).toBe("auto");
    expect(uploadCall.formData?.get("step")).toBe("8");
  });

  it("highlights #save green only when dirty and switches immediately to disabled without loading label on click", async () => {
    let finishSave!: (response: Response) => void;
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).startsWith("/api/save")) {
          return new Promise<Response>((resolve) => {
            finishSave = resolve;
          });
        }
        return baseFetch(input, init);
      }),
    );
    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("DemoBeat"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));

    const getSaveBtn = () => container.querySelector("#save") as HTMLButtonElement;
    expect(getSaveBtn()).toBeDisabled();
    expect(getSaveBtn()).toHaveAttribute("data-variant", "default");

    const cell = container.querySelector('[data-bar-idx="0"][data-drum-idx="0"][data-cell-idx="2"]')!;
    fireEvent.pointerDown(cell);
    fireEvent.pointerUp(cell);
    fireEvent.keyDown(window, { key: "Enter" });

    expect(getSaveBtn()).toBeEnabled();
    expect(getSaveBtn()).toHaveAttribute("data-variant", "save");

    fireEvent.click(getSaveBtn());
    await waitFor(() => expect(finishSave).toBeTypeOf("function"));
    expect(getSaveBtn()).toBeDisabled();
    expect(getSaveBtn()).toHaveAttribute("data-variant", "default");
    expect(getSaveBtn().textContent).not.toMatch(/Saving|保存中/);

    await act(async () => finishSave(Response.json({ ok: true })));
    await waitFor(() => {
      expect(getSaveBtn()).toBeDisabled();
      expect(getSaveBtn()).toHaveAttribute("data-variant", "default");
    });
  });
});
