import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { App } from "../App";

function stubWorkbenchFetch(capturedUploads: Array<{ url: string; formData?: FormData }>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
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

describe("Transparent Transcription Engine Choice & Informed Consent", () => {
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

  it("opens the transparent choice modal for PDF uploads with clear offline vs cloud disclosures and dispatches Local OMR", async () => {
    const uploads: Array<{ url: string; formData?: FormData }> = [];
    stubWorkbenchFetch(uploads);

    const { container } = render(<App />);
    const fileIn = container.querySelector("#fileIn") as HTMLInputElement;
    const pdf = new File(["%PDF-1.4"], "funk-chart.pdf", { type: "application/pdf" });
    fireEvent.change(fileIn, { target: { files: [pdf] } });

    await waitFor(() => expect(document.querySelector("#transcriptionChoiceModal")).toBeInTheDocument());
    const modal = document.querySelector("#transcriptionChoiceModal") as HTMLElement;
    expect(modal).toHaveTextContent(/funk-chart\.pdf/);
    expect(modal).toHaveTextContent(/AI Vision/i);
    expect(modal).toHaveTextContent(/Local Rule-Based OMR/i);
    expect(modal).toHaveTextContent(/Offline|Local/i);
    expect(modal).toHaveTextContent(/24 pages|token/i);
    expect(uploads).toHaveLength(0);

    fireEvent.click(modal.querySelector('[data-engine="local-omr"]')!);
    fireEvent.click(modal.querySelector("#transcriptionChoiceConfirm")!);

    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0].url).toBe("/api/upload");
    expect(uploads[0].formData?.get("route")).toBe("omr");
    expect(document.querySelector("#transcriptionChoiceModal")).toBeNull();
  });

  it("opens AIImportModal preloaded with the dropped PDF when AI Vision is chosen", async () => {
    const uploads: Array<{ url: string; formData?: FormData }> = [];
    stubWorkbenchFetch(uploads);
    window.drumaio = {
      readAISettings: vi.fn(async () => ({
        endpoint: "https://example.invalid/v1/chat/completions",
        model: "gpt-4o",
        key: "secret",
      })),
    };

    const { container } = render(<App />);
    const shell = container.querySelector("#drumaio-spa-ready")!;
    const pdf = new File(["%PDF-1.4"], "handwritten-sheet.pdf", { type: "application/pdf" });
    fireEvent.drop(shell, {
      dataTransfer: { types: ["Files"], files: [pdf] },
    });

    await waitFor(() => expect(document.querySelector("#transcriptionChoiceModal")).toBeInTheDocument());
    const modal = document.querySelector("#transcriptionChoiceModal") as HTMLElement;
    fireEvent.click(modal.querySelector('[data-engine="ai-vision"]')!);
    fireEvent.click(modal.querySelector("#transcriptionChoiceConfirm")!);

    await waitFor(() => expect(document.querySelector("#aiImportModal")).toBeInTheDocument());
    const aiModal = document.querySelector("#aiImportModal") as HTMLElement;
    expect(aiModal).toHaveTextContent(/handwritten-sheet\.pdf/);
    expect(aiModal.querySelector('input[type="text"]')).toHaveValue("handwritten-sheet");
    expect(uploads).toHaveLength(0);
  });

  it("remembers video transcription choice via bridge & localStorage and skips the prompt on subsequent videos", async () => {
    const uploads: Array<{ url: string; formData?: FormData }> = [];
    stubWorkbenchFetch(uploads);
    const writePreferences = vi.fn(async (prefs) => prefs);
    window.drumaio = {
      readPreferences: vi.fn(async () => ({ language: "en" as const, onboardingCompleted: true })),
      writePreferences,
    };

    const { container } = render(<App />);
    const fileIn = container.querySelector("#fileIn") as HTMLInputElement;
    const video1 = new File(["video1"], "scrolling-sheet.mp4", { type: "video/mp4" });
    fireEvent.change(fileIn, { target: { files: [video1] } });

    await waitFor(() => expect(document.querySelector("#transcriptionChoiceModal")).toBeInTheDocument());
    const modal = document.querySelector("#transcriptionChoiceModal") as HTMLElement;
    expect(modal).toHaveTextContent(/AI Vision/i);
    expect(modal).toHaveTextContent(/dedup|keyframe|audio/i);
    expect(modal.querySelector('[data-engine="local-omr"]')).toBeInTheDocument();
    expect(modal.querySelector('[data-engine="local-adt"]')).toBeInTheDocument();
    expect(modal.querySelector('[data-engine="local-auto"]')).toBeInTheDocument();

    fireEvent.click(modal.querySelector('[data-engine="local-omr"]')!);
    fireEvent.click(modal.querySelector("#transcriptionChoiceRemember")!);
    fireEvent.click(modal.querySelector("#transcriptionChoiceConfirm")!);

    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0].formData?.get("route")).toBe("omr");
    expect(localStorage.getItem("drumaio.videoImportMode")).toBe("local-omr");
    expect(writePreferences).toHaveBeenCalledWith(expect.objectContaining({ videoImportMode: "local-omr" }));

    // Second video upload skips the modal and immediately routes to local OMR
    const video2 = new File(["video2"], "next-song.mp4", { type: "video/mp4" });
    fireEvent.change(fileIn, { target: { files: [video2] } });
    await waitFor(() => expect(uploads).toHaveLength(2));
    expect(uploads[1].formData?.get("route")).toBe("omr");
    expect(document.querySelector("#transcriptionChoiceModal")).toBeNull();
  });

  it("bypasses the PDF/video choice modal for pure audio and score files", async () => {
    const uploads: Array<{ url: string; formData?: FormData }> = [];
    stubWorkbenchFetch(uploads);

    const { container } = render(<App />);
    const fileIn = container.querySelector("#fileIn") as HTMLInputElement;

    const audio = new File(["audio"], "beat.mp3", { type: "audio/mpeg" });
    fireEvent.change(fileIn, { target: { files: [audio] } });
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0].url).toBe("/api/upload");
    expect(document.querySelector("#transcriptionChoiceModal")).toBeNull();

    const midi = new File(["MThd"], "groove.mid", { type: "audio/midi" });
    fireEvent.change(fileIn, { target: { files: [midi] } });
    await waitFor(() => expect(uploads).toHaveLength(2));
    expect(uploads[1].url).toBe("/api/import-score");
    expect(document.querySelector("#transcriptionChoiceModal")).toBeNull();
  });

  it("exposes PDF and Video import mode WheelSelect controls in Settings -> General without native selects or checkboxes", async () => {
    const uploads: Array<{ url: string; formData?: FormData }> = [];
    stubWorkbenchFetch(uploads);
    localStorage.setItem("drumaio.pdfImportMode", "ai-vision");
    localStorage.setItem("drumaio.videoImportMode", "local-omr");
    const writePreferences = vi.fn(async (prefs) => prefs);
    window.drumaio = {
      readPreferences: vi.fn(async () => ({
        language: "en" as const,
        onboardingCompleted: true,
        pdfImportMode: "ai-vision" as const,
        videoImportMode: "local-omr" as const,
      })),
      writePreferences,
    };

    const { container } = render(<App />);
    fireEvent.click(container.querySelector("#desktopSettings")!);

    await waitFor(() => expect(document.querySelector("#desktopSettingsModal")).toBeInTheDocument());
    const settingsModal = document.querySelector("#desktopSettingsModal") as HTMLElement;
    const nonProxySelects = Array.from(settingsModal.querySelectorAll("select")).filter(
      (el) => !el.classList.contains("wb-wheel-native-proxy"),
    );
    expect(nonProxySelects).toHaveLength(0);
    expect(settingsModal.querySelectorAll('input[type="checkbox"]:not([aria-hidden="true"])')).toHaveLength(0);

    const pdfSelect = settingsModal.querySelector("#settingsPdfImportMode") as HTMLSelectElement;
    const videoSelect = settingsModal.querySelector("#settingsVideoImportMode") as HTMLSelectElement;
    expect(pdfSelect).toBeInTheDocument();
    expect(videoSelect).toBeInTheDocument();
    expect(pdfSelect.closest(".wb-wheel-select")).toBeInTheDocument();
    expect(videoSelect.closest(".wb-wheel-select")).toBeInTheDocument();
    expect(pdfSelect.value).toBe("ai-vision");
    expect(videoSelect.value).toBe("local-omr");

    // Reset Video mode back to "Ask every time" via the WheelSelect trigger button
    const videoTrigger = videoSelect.closest(".wb-wheel-select")!.querySelector("button") as HTMLButtonElement;
    fireEvent.click(videoTrigger);
    const askOption = await waitFor(() => {
      const opt = Array.from(document.querySelectorAll('[role="option"]')).find((el) =>
        /Ask every time/i.test(el.textContent || ""),
      );
      expect(opt).toBeTruthy();
      return opt as HTMLElement;
    });
    fireEvent.click(askOption);

    await waitFor(() => expect(localStorage.getItem("drumaio.videoImportMode")).toBe("ask"));
    expect(writePreferences).toHaveBeenCalledWith(expect.objectContaining({ videoImportMode: "ask" }));
  });
});
