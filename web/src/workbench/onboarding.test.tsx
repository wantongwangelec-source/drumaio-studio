import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { App } from "../App";
import { ONBOARDING_STEPS, createStarterGrooveSong, isTutorialDemoSong } from "./onboarding/steps";

function stubEmptyWorkbenchFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/videos")) {
        return new Response(JSON.stringify({ videos: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/lan/receive/")) {
        return new Response(
          JSON.stringify({
            listening: true,
            deviceName: "TourBox",
            port: 55555,
            token: "tok",
            state: "idle",
            offer: null,
            imported: null,
            error: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.startsWith("/api/song")) {
        return new Response(
          JSON.stringify({
            name: "UserSong",
            total: 2,
            drums: ["Hi-Hat Closed", "Snare", "Kick"],
            cellsPerBar: 16,
            hasAudio: false,
            source: "score",
            tempo: { bpm: 112, ts: 4, offsetMs: 0 },
            barBpm: {},
            dynamics: [],
            systemBreaks: [],
            scoreTitle: "UserSong",
            subtitle: "",
            author: "",
            bars: [
              { bar: 1, imgBar: 1, img: false, mr: 0, ins: false, tuplets: [], grid: [Array(16).fill(0), Array(16).fill(0), Array(16).fill(0)] },
              { bar: 2, imgBar: 2, img: false, mr: 0, ins: false, tuplets: [], grid: [Array(16).fill(0), Array(16).fill(0), Array(16).fill(0)] },
            ],
          }),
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

describe("Interactive Step-by-Step Onboarding Tutorial", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    delete window.drumaio;
  });

  it("defines a comprehensive 11-step bilingual walkthrough covering dynamic score video recording, practice mode, custom sampling, and playable starter groove", () => {
    expect(ONBOARDING_STEPS).toHaveLength(11);
    const ids = ONBOARDING_STEPS.map((s) => s.id);
    expect(ids).toEqual([
      "import-hub",
      "grid-notation",
      "tuplets-bar-edit",
      "playback-tempo",
      "views-media-stems",
      "practice-mode",
      "performance-video-pdf",
      "save-export-lan",
      "library-shortcuts",
      "sounds-settings-backup",
      "agent-settings",
    ]);
    for (const step of ONBOARDING_STEPS) {
      expect(step.id).toBeTruthy();
      expect(step.category?.zh).toMatch(/\S/);
      expect(step.category?.en).toMatch(/\S/);
      expect(step.title.zh).toMatch(/\S/);
      expect(step.title.en).toMatch(/\S/);
      expect(step.summary.zh).toMatch(/\S/);
      expect(step.summary.en).toMatch(/\S/);
      expect(step.highlights.length).toBeGreaterThanOrEqual(3);
    }

    // Explicitly verify key previously-missing capabilities have dedicated spotlight steps
    const videoStep = ONBOARDING_STEPS.find((s) => s.id === "performance-video-pdf")!;
    expect(videoStep.selector).toBe("#performanceBtn");
    const videoZh = [videoStep.title.zh, videoStep.summary.zh, ...videoStep.highlights.map((h) => h.text.zh)].join(" ");
    const videoEn = [videoStep.title.en, videoStep.summary.en, ...videoStep.highlights.map((h) => h.text.en)].join(" ");
    expect(videoZh).toMatch(/动态鼓谱/);
    expect(videoZh).toMatch(/1920×1080|1080p/);
    expect(videoZh).toMatch(/录制|录屏/);
    expect(videoZh).toMatch(/PDF/);
    expect(videoEn).toMatch(/1920×1080|1080p/);
    expect(videoEn).toMatch(/video|recording/i);

    const practiceStep = ONBOARDING_STEPS.find((s) => s.id === "practice-mode")!;
    expect(practiceStep.selector).toBe("#practiceBtn");
    expect(practiceStep.highlights.map((h) => h.text.zh).join(" ")).toMatch(/速度阶梯|断拍|跨曲/);

    const soundsStep = ONBOARDING_STEPS.find((s) => s.id === "sounds-settings-backup")!;
    expect(soundsStep.selector).toBe("#desktopSettings");
    expect(soundsStep.highlights.map((h) => h.text.zh).join(" ")).toMatch(/麦克风|备份/);

    const demo = createStarterGrooveSong("en");
    expect(isTutorialDemoSong(demo)).toBe(true);
    expect(demo.total).toBe(2);
    expect(demo.bpm).toBe(108);
    expect(demo.meter).toEqual([4, 4]);
    const totalHits = demo.grid.reduce((sum, row) => sum + row.filter((v) => v > 0).length, 0);
    expect(totalHits).toBeGreaterThanOrEqual(16);
  });

  it("auto-opens on first install only, supports skipping with persistence, and stays hidden on next launch", async () => {
    stubEmptyWorkbenchFetch();
    const writePreferences = vi.fn(async (p) => p);
    window.drumaio = {
      getSystemLanguage: async () => "zh-CN",
      readPreferences: async () => ({ language: "zh-CN" }),
      writePreferences,
      readAISettings: async () => ({ endpoint: "", model: "", key: "" }),
    };

    const first = render(<App />);
    const tour = await first.findByRole("region", { name: /新手引导|Guided Tour/ });
    expect(tour).toHaveAttribute("id", "onboardingTour");
    expect(tour).toHaveTextContent("1 / 11");

    // Skip closes the tour and persists onboardingCompleted: true
    fireEvent.click(first.container.querySelector("#onboardingSkipBtn")!);
    await waitFor(() => expect(first.container.querySelector("#onboardingTour")).toBeNull());
    expect(localStorage.getItem("drumaio.onboardingCompleted")).toBe("1");
    expect(writePreferences).toHaveBeenCalledWith({ onboardingCompleted: true });
    first.unmount();

    // Subsequent launch with onboardingCompleted persisted does NOT auto-open the tour
    window.drumaio = {
      getSystemLanguage: async () => "zh-CN",
      readPreferences: async () => ({ language: "zh-CN", onboardingCompleted: true }),
      writePreferences,
      readAISettings: async () => ({ endpoint: "", model: "", key: "" }),
    };
    const second = render(<App />);
    await waitFor(() => expect(second.container.querySelector("#drumaio-spa-ready")).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 40));
    expect(second.container.querySelector("#onboardingTour")).toBeNull();
    second.unmount();
  });

  it("does not auto-open when desktop preferences already mark onboardingCompleted even with clean localStorage", async () => {
    stubEmptyWorkbenchFetch();
    localStorage.clear();
    window.drumaio = {
      getSystemLanguage: async () => "en-US",
      readPreferences: async () => ({ language: "en", onboardingCompleted: true }),
      writePreferences: vi.fn(async (p) => p),
      readAISettings: async () => ({ endpoint: "", model: "", key: "" }),
    };
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector("#drumaio-spa-ready")).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 40));
    expect(container.querySelector("#onboardingTour")).toBeNull();
  });

  it("connects all 11 core features step-by-step from Help, supports instant directory jump, loads starter groove sandbox on empty library, and cleans up on finish", async () => {
    stubEmptyWorkbenchFetch();
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    localStorage.setItem("drumaio.language", "en");

    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector("#shortcutsBtn")).toBeInTheDocument());
    expect(container.querySelector("#onboardingTour")).toBeNull();

    // Manually click Help -> opens Shortcuts modal directly (no dropdown submenu) -> click Guided Tour
    fireEvent.click(container.querySelector("#shortcutsBtn")!);
    expect(document.querySelector("#helpMenu")).toBeNull();
    const tourStartBtn = await waitFor(() => {
      const el = document.querySelector("#shortcutsStartTourBtn");
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    fireEvent.click(tourStartBtn);

    // Step 1: Import & Create on Home screen (no bar cards yet)
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toBeInTheDocument());
    expect(container.querySelector("#onboardingTour")).toHaveTextContent("1 / 11");
    expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(0);

    // Directory switcher lets users jump directly to Step 7 (Dynamic Score & Video Recording) and auto-loads the starter groove sandbox
    fireEvent.click(container.querySelector("#onboardingTocToggle")!);
    const tocList = await waitFor(() => {
      const el = container.querySelector("#onboardingTocList");
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    const tocButtons = [...tocList.querySelectorAll<HTMLButtonElement>("button")];
    expect(tocButtons).toHaveLength(11);
    fireEvent.click(tocButtons[6]); // Step 7: performance-video-pdf
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toHaveTextContent("7 / 11"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));
    expect(container.querySelector("#onboardingTocList")).toBeNull();

    // Jump back to Step 1 via directory (demo returns to Home)
    fireEvent.click(container.querySelector("#onboardingTocToggle")!);
    const tocButtons2 = [...container.querySelectorAll<HTMLButtonElement>("#onboardingTocList button")];
    fireEvent.click(tocButtons2[0]);
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toHaveTextContent("1 / 11"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(0));

    // Step 2: Next auto-loads starter rock groove sandbox so Grid + VexFlow are live and clickable
    fireEvent.click(container.querySelector("#onboardingNextBtn")!);
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toHaveTextContent("2 / 11"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));

    // Back works cleanly
    fireEvent.click(container.querySelector("#onboardingPrevBtn")!);
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toHaveTextContent("1 / 11"));
    fireEvent.click(container.querySelector("#onboardingNextBtn")!);
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toHaveTextContent("2 / 11"));

    // Collapse sidebar to verify Step 9 automatically re-expands it for the Library walkthrough
    fireEvent.click(container.querySelector(".wb-sidebar #libraryToggle")!);
    expect(container.querySelector(".wb-sidebar")).toBeNull();

    // Step 3 -> 11
    for (const expected of ["3 / 11", "4 / 11", "5 / 11", "6 / 11", "7 / 11", "8 / 11", "9 / 11", "10 / 11", "11 / 11"]) {
      fireEvent.click(container.querySelector("#onboardingNextBtn")!);
      await waitFor(() => expect(container.querySelector("#onboardingTour")).toHaveTextContent(expected));
      if (expected === "9 / 11") {
        expect(container.querySelector(".wb-sidebar")).toBeInTheDocument();
      }
    }

    // Finish on Step 11 closes the tour AND cleans up the temporary starter demo score
    fireEvent.click(container.querySelector("#onboardingNextBtn")!);
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toBeNull());
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(0));
  }, 15_000);

  it("preserves an already-open user score when launching and skipping the tutorial from Help or ShortcutsModal", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/videos")) {
          return new Response(
            JSON.stringify({ videos: [{ name: "UserSong", bars: 2, annotated: true, hasAudio: false, hasVideo: false }] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.startsWith("/api/song")) {
          return new Response(
            JSON.stringify({
              name: "UserSong",
              total: 2,
              drums: ["Hi-Hat Closed", "Snare", "Kick"],
              cellsPerBar: 16,
              hasAudio: false,
              source: "score",
              tempo: { bpm: 112, ts: 4, offsetMs: 0 },
              barBpm: {},
              dynamics: [],
              systemBreaks: [],
              scoreTitle: "UserSong",
              subtitle: "",
              author: "",
              bars: [
                { bar: 1, imgBar: 1, img: false, mr: 0, ins: false, tuplets: [], grid: [Array(16).fill(0), Array(16).fill(0), Array(16).fill(0)] },
                { bar: 2, imgBar: 2, img: false, mr: 0, ins: false, tuplets: [], grid: [Array(16).fill(0), Array(16).fill(0), Array(16).fill(0)] },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    localStorage.setItem("drumaio.onboardingCompleted", "1");
    localStorage.setItem("drumaio.language", "zh-CN");

    const { container, findByText } = render(<App />);
    fireEvent.click(await findByText("UserSong"));
    await waitFor(() => expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2));

    // Open ShortcutsModal via "?" and trigger Guided Tour from inside it
    fireEvent.keyDown(window, { key: "?" });
    await waitFor(() => expect(container.querySelector("#shortcutsModal")).toBeInTheDocument());
    fireEvent.click(container.querySelector("#shortcutsStartTourBtn")!);
    await waitFor(() => expect(container.querySelector("#shortcutsModal")).toBeNull());
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toBeInTheDocument());

    // Advance to Step 2 — must stay on UserSong (112 BPM), NOT overwrite with starter demo
    fireEvent.click(container.querySelector("#onboardingNextBtn")!);
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toHaveTextContent("2 / 11"));
    expect(container.querySelector(".wb-hud-song")).toHaveTextContent("UserSong");

    // Skip via Escape — UserSong stays open!
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(container.querySelector("#onboardingTour")).toBeNull());
    expect(container.querySelectorAll(".wb-bar-card")).toHaveLength(2);
    expect(container.querySelector(".wb-hud-song")).toHaveTextContent("UserSong");
  });
});
