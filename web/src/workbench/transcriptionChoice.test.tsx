import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { App } from "../App";

function stubWorkbenchFetch(
  capturedUploads: Array<{ url: string; formData?: FormData }>,
  capturedFetches: Array<Record<string, unknown>> = [],
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/fetch-url") {
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        capturedFetches.push(body);
        return new Response(JSON.stringify({ ok: true, name: body.name || "Downloaded" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "/api/upload" || url === "/api/import-score") {
        capturedUploads.push({
          url,
          formData: init?.body instanceof FormData ? init.body : undefined,
        });
        const file = init?.body instanceof FormData ? (init.body.get("file") as File | null) : null;
        const name = (file?.name || "Song").replace(/\.[^.]+$/, "");
        return new Response(JSON.stringify({ ok: true, name }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/videos")) {
        return new Response(JSON.stringify({ videos: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/sounds")) {
        return new Response(JSON.stringify({ sounds: {}, kits: ["rock"] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/lan/receive/status") || url.startsWith("/api/lan/receive/start")) {
        return new Response(
          JSON.stringify({ listening: false, state: "idle", offer: null, imported: null, error: null }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}

describe("Unified ImportHub Analysis Flow & UX Contracts", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("drumaio.language", "en");
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    delete window.drumaio;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete window.drumaio;
  });

  it("places #fetchRoute directly before #aiImportBtn ('Start Analysis'), persists selection, and starts URL download & analysis in one click", async () => {
    const uploads: Array<{ url: string; formData?: FormData }> = [];
    const fetches: Array<Record<string, unknown>> = [];
    stubWorkbenchFetch(uploads, fetches);

    const { container } = render(<App />);
    const routeSelect = container.querySelector("#fetchRoute") as HTMLSelectElement;
    const analyzeBtn = container.querySelector("#aiImportBtn") as HTMLButtonElement;
    const urlInput = container.querySelector("#fetchUrl") as HTMLInputElement;

    expect(routeSelect).toBeInTheDocument();
    expect(analyzeBtn).toBeInTheDocument();
    expect(analyzeBtn).toHaveTextContent(/Start Analysis/i);
    expect(container.querySelector(".wb-input-with-icon .wb-input-icon svg")).toBeInTheDocument();
    expect(container.querySelector(".wb-import-actions")).not.toHaveTextContent(/Open "|打开「/);
    expect(container.querySelector("#fetchBtn")).toBeNull();
    expect(Array.from(routeSelect.options).map((o) => o.value)).toEqual(["auto", "omr", "adt", "ai"]);

    // Remembered route persists to localStorage and drives URL fetch
    fireEvent.change(routeSelect, { target: { value: "omr" } });
    expect(localStorage.getItem("drumaio.defaultRoute")).toBe("omr");

    fireEvent.change(urlInput, { target: { value: "https://www.bilibili.com/video/BV1xx411c7mD" } });
    fireEvent.click(analyzeBtn);

    await waitFor(() => expect(fetches).toHaveLength(1));
    expect(fetches[0]).toMatchObject({
      url: "https://www.bilibili.com/video/BV1xx411c7mD",
      route: "omr",
    });
    expect(document.querySelector("#transcriptionChoiceModal")).toBeNull();
  });

  it("dispatches PDF and video uploads directly using the remembered route without opening TranscriptionChoiceModal", async () => {
    const uploads: Array<{ url: string; formData?: FormData }> = [];
    stubWorkbenchFetch(uploads);
    localStorage.setItem("drumaio.defaultRoute", "omr");

    const { container } = render(<App />);
    const fileIn = container.querySelector("#fileIn") as HTMLInputElement;
    const pdf = new File(["%PDF-1.4"], "funk-chart.pdf", { type: "application/pdf" });
    fireEvent.change(fileIn, { target: { files: [pdf] } });

    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0].url).toBe("/api/upload");
    expect(uploads[0].formData?.get("route")).toBe("omr");
    expect(document.querySelector("#transcriptionChoiceModal")).toBeNull();

    // Audio route avoids OMR failure on pure audio files
    const audio = new File(["ID3fake"], "drum-track.mp3", { type: "audio/mpeg" });
    fireEvent.change(fileIn, { target: { files: [audio] } });
    await waitFor(() => expect(uploads).toHaveLength(2));
    expect(uploads[1].formData?.get("route")).toBe("adt");
    expect(document.querySelector("#transcriptionChoiceModal")).toBeNull();
  });

  it("routes AI mode to Settings when unconfigured and to #aiFileIn -> #aiImportModal when configured", async () => {
    const uploads: Array<{ url: string; formData?: FormData }> = [];
    stubWorkbenchFetch(uploads);
    localStorage.setItem("drumaio.defaultRoute", "ai");

    // 1. Unconfigured AI mode clicking Start Analysis opens Settings -> AI tab
    const first = render(<App />);
    fireEvent.click(first.container.querySelector("#aiImportBtn") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector("#desktopSettingsModal")).toBeInTheDocument());
    expect(document.querySelector("#aiImportModal")).toBeNull();
    first.unmount();
    cleanup();

    // 2. Configured local CLI mode triggers #aiFileIn and opens #aiImportModal ready
    window.drumaio = {
      readAgentSettings: vi.fn(async () => ({
        provider: "local-cli" as const,
        endpoint: "",
        model: "",
        hasKey: false,
        cliPreset: "claude" as const,
        cliCommand: "",
        cliArgs: "",
        cliModel: "",
        cliEffort: "",
        mcpEnabled: true,
        activeSkills: [],
      })),
      detectLocalClis: vi.fn(async () => [
        { id: "codex", available: true, command: "C:\\bin\\codex.exe" },
      ]),
    };

    const second = render(<App />);
    await waitFor(() => expect(window.drumaio?.detectLocalClis).toHaveBeenCalled());
    const aiFileIn = second.container.querySelector("#aiFileIn") as HTMLInputElement;
    const clickSpy = vi.spyOn(aiFileIn, "click");
    fireEvent.click(second.container.querySelector("#aiImportBtn") as HTMLButtonElement);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const pdf = new File(["%PDF-1.4"], "direct-cli.pdf", { type: "application/pdf" });
    fireEvent.change(aiFileIn, { target: { files: [pdf] } });
    await waitFor(() => expect(document.querySelector("#aiImportModal")).toBeInTheDocument());
    expect(document.querySelector("#aiImportModal")).toHaveTextContent(/direct-cli\.pdf/);
    expect(document.querySelector("#aiImportModal")).toHaveTextContent(/Codex CLI/i);
  });

  it("allows multi-format AI import with strategy=auto, handles adt_suggested and adopted_parsed, and forwards cliModel/cliEffort", async () => {
    const aiRequests: Array<{ url: string; formData?: FormData }> = [];
    const uploads: Array<{ url: string; formData?: FormData }> = [];
    let mockAnalyzeBody: Record<string, unknown> = {
      ok: true,
      strategy: "adt_suggested",
      name: "groove",
      reason: "Audio file needs local ADT",
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/ai/analyze") {
          aiRequests.push({ url, formData: init?.body instanceof FormData ? init.body : undefined });
          return new Response(JSON.stringify(mockAnalyzeBody), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url === "/api/upload") {
          uploads.push({ url, formData: init?.body instanceof FormData ? init.body : undefined });
          return new Response(JSON.stringify({ ok: true, name: "groove" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("/api/videos")) {
          return new Response(JSON.stringify({ videos: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("/api/sounds")) {
          return new Response(JSON.stringify({ sounds: {}, kits: ["rock"] }), {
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

    localStorage.setItem("drumaio.defaultRoute", "ai");
    window.drumaio = {
      readAgentSettings: vi.fn(async () => ({
        provider: "local-cli" as const,
        endpoint: "",
        model: "",
        hasKey: false,
        cliPreset: "codex" as const,
        cliCommand: "",
        cliArgs: "",
        cliModel: "gpt-6.3-astra",
        cliEffort: "high",
        mcpEnabled: true,
        activeSkills: [],
      })),
      detectLocalClis: vi.fn(async () => [
        { id: "codex", available: true, command: "C:\\bin\\codex.exe" },
      ]),
      discoverCliModels: vi.fn(async () => ({
        preset: "codex",
        source: "cache" as const,
        models: [{ id: "gpt-6.3-astra", label: "GPT-6.3-Astra", efforts: ["low", "high"] }],
        defaultModel: "gpt-6.3-astra",
        efforts: ["low", "high"],
        supportsEffort: true,
      })),
    };

    const { container } = render(<App />);
    await waitFor(() => expect(window.drumaio?.detectLocalClis).toHaveBeenCalled());
    const aiFileIn = container.querySelector("#aiFileIn") as HTMLInputElement;
    expect(aiFileIn.accept).toContain(".mp3");
    expect(aiFileIn.accept).toContain(".musicxml");
    expect(aiFileIn.accept).toContain(".mid");

    // 1. Audio file -> strategy=auto, cli_model/cli_effort forwarded, adt_suggested switches to local ADT
    const audio = new File(["ID3fake"], "groove.mp3", { type: "audio/mpeg" });
    fireEvent.change(aiFileIn, { target: { files: [audio] } });
    await waitFor(() => expect(document.querySelector("#aiImportModal")).toBeInTheDocument());
    const modal = document.querySelector("#aiImportModal") as HTMLElement;
    expect(modal).toHaveTextContent(/Codex CLI · gpt-6\.3-astra · high/);
    const buttons = Array.from(modal.querySelectorAll("button"));
    const analyzeBtn = buttons.find((b) => /Analyze|分析/i.test(b.textContent || ""))!;
    fireEvent.click(analyzeBtn);

    await waitFor(() => expect(aiRequests).toHaveLength(1));
    expect(aiRequests[0].formData?.get("strategy")).toBe("auto");
    expect(aiRequests[0].formData?.get("cli_model")).toBe("gpt-6.3-astra");
    expect(aiRequests[0].formData?.get("cli_effort")).toBe("high");
    expect(await waitFor(() => modal.querySelector(".wb-ai-suggestion-box"))).toHaveTextContent(/Local Audio ADT/i);

    fireEvent.click(
      Array.from(modal.querySelectorAll("button")).find((b) => /Switch to Local ADT/i.test(b.textContent || ""))!,
    );
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0].formData?.get("route")).toBe("adt");

    // 2. MusicXML file -> adopted_parsed enables Import Candidate
    mockAnalyzeBody = {
      ok: true,
      strategy: "adopted_parsed",
      token: "tok-score",
      bars: 2,
      bpm: 120,
      events: 0,
      warnings: [],
      complete: true,
    };
    const xml = new File(["<score-partwise/>"], "chart.musicxml", { type: "application/xml" });
    fireEvent.change(aiFileIn, { target: { files: [xml] } });
    await waitFor(() => expect(document.querySelector("#aiImportModal")).toBeInTheDocument());
    const modal2 = document.querySelector("#aiImportModal") as HTMLElement;
    const analyzeBtn2 = Array.from(modal2.querySelectorAll("button")).find((b) =>
      /Analyze|分析/i.test(b.textContent || ""),
    )!;
    fireEvent.click(analyzeBtn2);
    await waitFor(() => expect(modal2).toHaveTextContent(/Exact deterministic parse/i));
    const importBtn = Array.from(modal2.querySelectorAll("button")).find((b) =>
      /Import Candidate|导入候选/i.test(b.textContent || ""),
    ) as HTMLButtonElement;
    expect(importBtn).not.toBeDisabled();
  });

  it("matches full row height for print preview blue bar highlight and avoids descender clipping in WheelSelect", () => {
    const css = readFileSync(resolve("web/src/workbench/styles/workbench.css"), "utf8");
    expect(css).toMatch(/\.wb-print-measures button\s*\{[^}]*inset-block:\s*0;/);
    expect(css).toMatch(/\.wb-performance-cursor\s*\{[^}]*inset-block:\s*0;/);
    expect(css).toMatch(/\.wb-wheel-option\s*\{[^}]*line-height:\s*1\.4;/);
    expect(css).toMatch(/\.wb-wheel-trigger-label\s*\{[^}]*line-height:\s*1\.4;/);
  });
});
