import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSavePayload, studioApi } from "./client";

const piece = "节奏 & 练习";

afterEach(() => vi.unstubAllGlobals());

describe("library wire formats", () => {
  it("accepts the old flat grid and uses the original drum order on save", async () => {
    const kick = [1, ...Array(13).fill(0)];
    const china = [...Array(13).fill(0), 2];
    const fetch = vi.fn(async () => Response.json({
      drums: ["Kick", "China"], grid: [kick, china], timeSignature: [7, 8],
      bars: [{ meter: [7, 8], has_img: true, imgBar: 4, mr: 3, ins: true }],
      barBpm: { "1": 135 },
    }));
    vi.stubGlobal("fetch", fetch);
    const song = await studioApi.loadSong(piece, { name: piece, bars: 1, source: "omr", hasAudio: true });
    expect(fetch).toHaveBeenCalledWith(`/api/song?name=${encodeURIComponent(piece)}`);
    expect(song).toMatchObject({
      meter: [7, 8], ts: 7, cellsPerBar: 14, drums: ["China", "Kick"], grid: [china, kick],
      name: piece, hasAudio: true, hasFullScore: true, source: "omr",
    });
    expect(buildSavePayload(song)).toMatchObject({
      grid: [kick, china], bars: [{ imgBar: 4, meter: [7, 8], mr: 3, ins: true }], barBpm: { "1": 135 },
    });
  });

  it("coerces non-integer or out-of-range grid cell values cleanly to CELL_OFF", async () => {
    const dirtyRow = ["", null, 99, -1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      drums: ["Kick", "China"],
      grid: [[1, ...Array(15).fill(0)], dirtyRow],
      timeSignature: [4, 4],
      bars: [{}],
    })));
    const song = await studioApi.loadSong(piece);
    const chinaIdx = song.drums.indexOf("China");
    expect(song.grid[chinaIdx].slice(0, 6)).toEqual([0, 0, 0, 0, 1, 0]);
  });

  it("accepts legacy library flags and empty results", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json([{ name: piece, has_video: true, has_audio: true, has_annotated: true }]))
      .mockResolvedValueOnce(Response.json({})));
    await expect(studioApi.listVideos()).resolves.toMatchObject([
      { name: piece, hasVideo: true, hasAudio: true, annotated: true },
    ]);
    await expect(studioApi.listVideos()).resolves.toEqual([]);
  });
});

describe("import and export requests", () => {
  it("sends the replacement preview as multipart and commits the issued token in JSON", async () => {
    const file = new File(["drums"], "test.musicxml");
    const fetch = vi.fn<(url: string, request?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ ok: true, name: piece }))
      .mockResolvedValueOnce(Response.json({ token: "tempo-1", bars: 1 }))
      .mockResolvedValueOnce(Response.json({ ok: true, name: piece }));
    vi.stubGlobal("fetch", fetch);
    await studioApi.importScore(file);
    const preview = await studioApi.previewReplaceScore(piece, file);
    await studioApi.confirmReplaceScore(piece, preview.token);
    const [create, prepare, commit] = fetch.mock.calls;
    expect(create[0]).toBe("/api/import-score");
    expect(create[1]?.method).toBe("POST");
    expect(Object.fromEntries(create[1]?.body as FormData)).toEqual({ file });
    expect(Object.fromEntries(prepare[1]?.body as FormData)).toEqual({ file, name: piece, preview: "true" });
    expect(commit[0]).toBe("/api/replace-score");
    expect(JSON.parse(String(commit[1]?.body))).toEqual({ name: piece, token: "tempo-1" });
  });

  it("uploads audio and custom samples with the correct identity and replacement flag", async () => {
    const file = new File(["audio"], "hit.wav");
    const fetch = vi.fn(async (url: string, request?: RequestInit) => {
      const form = request?.body as FormData;
      if (url === "/api/upload-audio") {
        expect(Object.fromEntries(form)).toEqual({ file, name: piece, replace: "false" });
        return Response.json({ ok: true });
      }
      expect(url).toBe("/api/sound-upload");
      expect(Object.fromEntries(form)).toEqual({ file, drum: "Kick" });
      return Response.json({ ok: true, drum: "Kick", variant: "hit.wav" });
    });
    vi.stubGlobal("fetch", fetch);
    await expect(studioApi.uploadAudio(piece, file, false)).resolves.toEqual({ ok: true });
    await expect(studioApi.uploadSound("Kick", file)).resolves.toMatchObject({ variant: "hit.wav" });
  });

  it("uses encoded server filenames, legacy attachment filenames, and a format-specific fallback", async () => {
    const payload = new Uint8Array([80, 75, 3, 4]);
    const fetch = vi.fn<(url: string) => Promise<Response>>()
      .mockResolvedValueOnce(new Response(payload, {
        headers: { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(piece)}.dmo` },
      }))
      .mockResolvedValueOnce(new Response(payload, { headers: { "Content-Disposition": 'attachment; filename="take.gp"' } }))
      .mockResolvedValueOnce(new Response(payload));
    vi.stubGlobal("fetch", fetch);
    const converted = await studioApi.convertDownload(piece, "dmo");
    expect(converted.filename).toBe(`${piece}.dmo`);
    const bytes =
      typeof converted.blob.arrayBuffer === "function"
        ? await converted.blob.arrayBuffer()
        : await new Promise<ArrayBuffer>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as ArrayBuffer);
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(converted.blob);
          });
    expect(new Uint8Array(bytes)).toEqual(payload);
    await expect(studioApi.convertDownload(piece, "gp")).resolves.toMatchObject({ filename: "take.gp" });
    await expect(studioApi.convertDownload(piece, "mxl")).resolves.toMatchObject({ filename: `${piece}.mxl` });
    expect(fetch).toHaveBeenCalledWith(`/api/convert?name=${encodeURIComponent(piece)}&format=dmo`);
  });

  it("appends expandShuffle=1 only when compatibility expansion is requested", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2])));
    vi.stubGlobal("fetch", fetch);
    await studioApi.convertDownload(piece, "zip", { expandShuffle: true });
    expect(fetch).toHaveBeenCalledWith(
      `/api/convert?name=${encodeURIComponent(piece)}&format=zip&expandShuffle=1`,
    );
  });

  it("preserves the JSON refusal from lossless conversion and falls back for a non-JSON error", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "Guitar Pro cannot retain this overlay" }, { status: 400 }))
      .mockResolvedValueOnce(new Response("Unavailable", { status: 503 })));
    await expect(studioApi.convertDownload(piece, "gp5")).rejects.toThrow("cannot retain this overlay");
    await expect(studioApi.convertDownload(piece, "gp5")).rejects.toThrow("HTTP 503");
  });

  it.each([
    ["application rejection", () => Response.json({ ok: false, err: "Name in use" }), "Name in use"],
    ["FastAPI validation", () => Response.json({ detail: [{ msg: "Missing value" }, "invalid file"] }, { status: 422 }),
      "Missing value; invalid file"],
    ["invalid successful JSON", () => new Response("{"), "Invalid JSON response from server"],
    ["string detail", () => Response.json({ detail: "No preview" }, { status: 404 }), "No preview"],
  ])("reports %s to the caller", async (_name, response, expected) => {
    vi.stubGlobal("fetch", vi.fn(async () => response()));
    await expect(studioApi.confirmReplaceScore(piece, "stale")).rejects.toThrow(expected);
  });
});

describe("workbench supplementary requests", () => {
  it("builds resource URLs with encoded names and only sends drum layers to kit samples", () => {
    const escaped = encodeURIComponent(piece);
    expect(studioApi.barImgUrl(piece, 7)).toBe(`/api/img?name=${escaped}&bar=7`);
    expect(studioApi.fullScoreUrl(piece)).toBe(`/api/fullscore?name=${escaped}`);
    expect(studioApi.videoUrl(piece)).toBe(`/api/video?name=${escaped}`);
    expect(studioApi.audioUrl(piece)).toBe(`/api/audio?name=${escaped}`);
    expect(studioApi.stemUrl(piece, "no drums")).toBe(`/api/stem?name=${escaped}&stem=no%20drums`);
    expect(studioApi.soundUrl("Hi-Hat Open", "kit:rock", "ghost")).toContain("variant=kit%3Arock&layer=ghost");
    expect(studioApi.soundUrl("Kick", "custom", "accent")).toBe("/api/sound?drum=Kick&variant=custom");
  });

  it("treats unavailable auxiliary data as empty", async () => {
    const invalid = () => new Response("{", { status: 200 });
    const unavailable = () => new Response("", { status: 404 });
    const fetch = vi.fn()
      .mockImplementationOnce(invalid).mockImplementationOnce(unavailable)
      .mockImplementationOnce(unavailable).mockImplementationOnce(invalid)
      .mockImplementationOnce(unavailable).mockImplementationOnce(invalid);
    vi.stubGlobal("fetch", fetch);
    for (const result of [await studioApi.fetchConsensus(piece), await studioApi.fetchConsensus(piece)]) {
      expect(result).toEqual({});
    }
    for (const result of [await studioApi.stemStatus(piece), await studioApi.stemStatus(piece)]) {
      expect(result).toEqual({ stems: [] });
    }
    for (const result of [await studioApi.listSoundCatalog(), await studioApi.listSoundCatalog()]) {
      expect(result).toEqual({ sounds: {}, kits: [] });
    }
  });

  it("requests recognition only on the chosen route and distinguishes a single stem from all stems", async () => {
    const fetch = vi.fn(async (_input: string, _init?: RequestInit) => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    await studioApi.processVideo(piece, 8, "auto");
    await studioApi.processVideo(piece, 4, "adt", false);
    await studioApi.separateStems(piece, "drums");
    await studioApi.separateStems(piece, "no_drums");
    await studioApi.separateStems(piece);
    expect(fetch.mock.calls.map(([url, init]) => [url, JSON.parse(String(init?.body))])).toEqual([
      ["/api/process", { name: piece, step: 8 }],
      ["/api/process", { name: piece, step: 4, route: "adt", trimToDrums: false }],
      ["/api/separate-stems", { name: piece, stem: "drums" }],
      ["/api/separate-stems", { name: piece, stem: "no_drums" }],
      ["/api/separate-stems", { name: piece }],
    ]);
  });

  it("uses the selected source and candidate token for AI import", async () => {
    const file = new File(["image"], "bar.png");
    const fetch = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ token: "candidate", warnings: ["review"] }))
      .mockResolvedValueOnce(Response.json({ ok: true, name: piece }))
      .mockResolvedValueOnce(Response.json({ ok: true, strategy: "omr_suggested", name: "clip", reason: "Clean chart" }));
    vi.stubGlobal("fetch", fetch);
    const endpoint = "https://example.invalid/v1/chat";
    const output = await studioApi.analyzeAI(file, endpoint, "vision", "ephemeral");
    expect(output.warnings).toEqual(["review"]);
    expect(Object.fromEntries(fetch.mock.calls[0][1]?.body as FormData)).toEqual({
      file, endpoint, model: "vision", key: "ephemeral",
    });
    await studioApi.importAICandidate(piece, output.token!);
    expect(fetch.mock.calls[1][0]).toBe("/api/ai/import");
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({ name: piece, token: "candidate" });

    const video = new File(["video"], "clip.mp4");
    const suggestion = await studioApi.analyzeAI(video, endpoint, "vision", "ephemeral", "clip", "suggest");
    expect(suggestion.strategy).toBe("omr_suggested");
    expect(Object.fromEntries(fetch.mock.calls[2][1]?.body as FormData)).toEqual({
      file: video, endpoint, model: "vision", key: "ephemeral", name: "clip", strategy: "suggest",
    });
  });

  it("sends library changes to their respective endpoints", async () => {
    const fetch = vi.fn(async (_input: string, _init?: RequestInit) => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    await studioApi.renameSong(piece, "New name");
    await studioApi.restoreOriginal(piece);
    await studioApi.deleteSong(piece);
    await studioApi.detectTempo(piece);
    expect(fetch.mock.calls.slice(0, 3).map(([url, init]) => [url, JSON.parse(String(init?.body))])).toEqual([
      ["/api/rename", { old: piece, new: "New name" }],
      ["/api/delete-annotated", { name: piece }],
      ["/api/delete-song", { name: piece }],
    ]);
    expect(fetch).toHaveBeenLastCalledWith(`/api/detect-tempo?name=${encodeURIComponent(piece)}`);
  });

  it("throws server errors array message when deleteSong returns ok: false", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ ok: false, errors: ["faint: [WinError 5] Access denied"] }, { status: 200 }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { ok: false, error: "faint: locked", errors: ["faint: locked"] },
          { status: 500 },
        ),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(studioApi.deleteSong("faint")).rejects.toThrow("faint: [WinError 5] Access denied");
    await expect(studioApi.deleteSong("faint")).rejects.toThrow("faint: locked");
  });

  it("supports cancelling jobs, abortable AI analyze, existing PDF analyze, and replace import", async () => {
    const fetch = vi.fn(async (_input: string, _init?: RequestInit) => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    const pdf = new File(["%PDF-1.4"], "faint.pdf", { type: "application/pdf" });

    await studioApi.cancelJob("faint");
    await studioApi.analyzeAI(pdf, "https://example.invalid/v1/chat", "vision", "k", "faint", undefined, {
      signal: controller.signal,
    });
    await studioApi.analyzeExistingPdfAI("faint", "https://example.invalid/v1/chat", "vision", "k", "faint", {
      signal: controller.signal,
    });
    await studioApi.importAICandidate("faint", "tok", true);

    expect(fetch.mock.calls[0][0]).toBe("/api/cancel-job");
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ name: "faint" });

    expect(fetch.mock.calls[1][0]).toBe("/api/ai/analyze");
    expect(fetch.mock.calls[1][1]?.signal).toBe(controller.signal);

    expect(fetch.mock.calls[2][0]).toBe("/api/ai/analyze");
    expect(fetch.mock.calls[2][1]?.signal).toBe(controller.signal);
    expect((fetch.mock.calls[2][1]?.body as FormData).get("source_song")).toBe("faint");

    expect(fetch.mock.calls[3][0]).toBe("/api/ai/import");
    expect(JSON.parse(String(fetch.mock.calls[3][1]?.body))).toEqual({
      name: "faint",
      token: "tok",
      replace: true,
    });
  });

  it("forwards custom name/replace on uploadMedia and forceVision strategy on AI analyze", async () => {
    const fetch = vi.fn(async (_input: string, _init?: RequestInit) => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    const mp4 = new File(["mp4"], "clip.mp4", { type: "video/mp4" });

    await studioApi.uploadMedia(mp4, 8, "omr", {
      name: "CustomClip",
      replace: true,
      signal: controller.signal,
    });
    await studioApi.analyzeAI(mp4, "https://example.invalid/v1/chat", "vision", "k", "CustomClip", "suggest", {
      signal: controller.signal,
      forceVision: true,
    });
    await studioApi.analyzeExistingSourceAI(
      "ClipSong",
      "https://example.invalid/v1/chat",
      "vision",
      "k",
      "ClipSong",
      { signal: controller.signal, forceVision: true },
    );

    const uploadBody = fetch.mock.calls[0][1]?.body as FormData;
    expect(fetch.mock.calls[0][0]).toBe("/api/upload");
    expect(uploadBody.get("name")).toBe("CustomClip");
    expect(uploadBody.get("replace")).toBe("true");
    expect(uploadBody.get("route")).toBe("omr");
    expect(fetch.mock.calls[0][1]?.signal).toBe(controller.signal);

    const aiBody = fetch.mock.calls[1][1]?.body as FormData;
    expect(aiBody.get("strategy")).toBe("vision");

    const srcBody = fetch.mock.calls[2][1]?.body as FormData;
    expect(srcBody.get("source_song")).toBe("ClipSong");
    expect(srcBody.get("strategy")).toBe("vision");
  });

  it("supports AI CLI status/config endpoints and local-cli FormData fields", async () => {
    const fetch = vi.fn(async (_input: string, _init?: RequestInit) =>
      Response.json({
        ok: true,
        detected: [{ id: "codex", available: true, command: "codex.exe" }],
        agentConfig: {
          provider: "local-cli",
          endpoint: "",
          model: "",
          hasKey: false,
          cliPreset: "codex",
          cliCommand: "",
          cliArgs: "",
          mcpEnabled: true,
          activeSkills: [],
        },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const pdf = new File(["%PDF-1.4"], "cli.pdf", { type: "application/pdf" });

    const status = await studioApi.getAICliStatus();
    expect(status.agentConfig.cliPreset).toBe("codex");
    await studioApi.saveAICliConfig({ cliPreset: "claude", cliCommand: "claude", cliArgs: "" });
    await studioApi.analyzeAI(pdf, "", "", "", "cli", "vision", {
      provider: "local-cli",
      cliPreset: "codex",
      cliCommand: "codex.exe",
      cliArgs: "",
    });
    await studioApi.analyzeExistingSourceAI("cli", "", "", "", "cli", {
      provider: "local-cli",
      cliPreset: "codex",
    });

    expect(fetch.mock.calls[0][0]).toBe("/api/ai/cli-status");
    expect(fetch.mock.calls[1][0]).toBe("/api/ai/cli-config");
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({
      cliPreset: "claude",
      cliCommand: "claude",
      cliArgs: "",
    });
    const cliBody = fetch.mock.calls[2][1]?.body as FormData;
    expect(cliBody.get("provider")).toBe("local-cli");
    expect(cliBody.get("cli_preset")).toBe("codex");
    expect(cliBody.get("cli_command")).toBe("codex.exe");
    expect(cliBody.get("cli_args")).toBe("");
    const srcCliBody = fetch.mock.calls[3][1]?.body as FormData;
    expect(srcCliBody.get("provider")).toBe("local-cli");
    expect(srcCliBody.get("cli_preset")).toBe("codex");
  });
});
