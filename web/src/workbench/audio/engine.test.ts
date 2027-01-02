import { afterEach, expect, it, vi } from "vitest";
import {
  CELL_ACCENT_DOUBLE_32, CELL_FIRST_32, CELL_GHOST_SECOND_32, CELL_GRACE,
  CELL_NORMAL, CELL_OFF, CELL_ROLL, type CellState,
} from "../../drummer-shared/types/pattern";
import type { SongPayload } from "../api/client";
import { backingTrackTime, playbackPosition, WorkbenchAudioEngine } from "./engine";

function score(overrides: Partial<SongPayload> = {}): SongPayload {
  return {
    name: "Test", drums: ["Kick"], grid: [Array<CellState>(16).fill(CELL_OFF)], total: 1,
    meter: [4, 4], ts: 4, cellsPerBar: 16, bpm: 120, offsetMs: 0, barBpm: {},
    bars: [{ bar: 1, imgBar: 0, img: false, mr: 0, ins: false, tuplets: [] }],
    dynamics: [], systemBreaks: [], hasAudio: false, hasVideo: false, hasFullScore: false,
    warnings: [], scoreTitle: "Test", subtitle: "", author: "", ...overrides,
  };
}

function audioParam() {
  return { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() };
}

function source() {
  return {
    buffer: null as { duration: number } | null,
    playbackRate: audioParam(), frequency: audioParam(), type: "",
    start: vi.fn(), stop: vi.fn(), connect: vi.fn((destination) => destination), disconnect: vi.fn(),
  };
}

function audioHarness() {
  const buffers: ReturnType<typeof source>[] = [];
  const oscillators: ReturnType<typeof source>[] = [];
  const gains: { gain: ReturnType<typeof audioParam>; connect: ReturnType<typeof vi.fn> }[] = [];
  const filters: { type: string; frequency: ReturnType<typeof audioParam>; connect: ReturnType<typeof vi.fn> }[] = [];
  const frames: FrameRequestCallback[] = [];
  const intervals: Array<() => void> = [];
  class Audio {
    static current: Audio;
    currentTime = 0;
    state = "suspended";
    destination = {};
    resume = vi.fn(async () => { this.state = "running"; });
    decodeAudioData = vi.fn(async (_arr?: ArrayBuffer): Promise<{ duration: number; tag?: string }> => ({ duration: 3 }));
    constructor() { Audio.current = this; }
    createBufferSource() {
      const node = source();
      buffers.push(node);
      return node;
    }
    createOscillator() {
      const node = source();
      oscillators.push(node);
      return node;
    }
    createGain() {
      const gain = { gain: audioParam(), connect: vi.fn(), disconnect: vi.fn() };
      gains.push(gain);
      return gain;
    }
    createBiquadFilter() {
      const node = { type: "", frequency: audioParam(), Q: audioParam(), connect: vi.fn((n) => n), disconnect: vi.fn() };
      filters.push(node);
      return node;
    }
  }
  vi.stubGlobal("AudioContext", Audio);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(cb => frames.push(cb));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  vi.spyOn(window, "setInterval").mockImplementation(cb =>
    intervals.push(cb as () => void) as unknown as ReturnType<typeof window.setInterval>,
  );
  vi.spyOn(window, "clearInterval").mockImplementation(() => {});
  return {
    buffers, oscillators, gains, filters, frames, intervals,
    get clock() { return Audio.current; },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("matches Drummer's offset convention for signed milliseconds", () => {
  expect(backingTrackTime(0, -1758)).toBeCloseTo(1.758);
  expect(backingTrackTime(0, 1758)).toBeCloseTo(-1.758);
  expect(backingTrackTime(2, 1758)).toBeCloseTo(0.242);
});

it("schedules only the two attacks inside a roll on the final cell of a narrow bar", async () => {
  const row: CellState[] = Array(32).fill(CELL_OFF);
  row[13] = CELL_ROLL;
  const song: SongPayload = {
    name: "Mixed", drums: ["Kick"], grid: [row], total: 2, meter: [4, 4], ts: 4,
    cellsPerBar: 16, bpm: 120, offsetMs: 0, barBpm: {},
    bars: [
      { bar: 1, meter: [7, 8], imgBar: 0, img: false, mr: 0, ins: false, tuplets: [] },
      { bar: 2, imgBar: 0, img: false, mr: 0, ins: false, tuplets: [] },
    ],
    dynamics: [], systemBreaks: [], hasAudio: false, hasVideo: false, hasFullScore: false,
    warnings: [], scoreTitle: "Mixed", subtitle: "", author: "",
  };
  const engine = new WorkbenchAudioEngine();
  const audio = engine as unknown as {
    preloadSamples(drums: string[]): Promise<void>;
    triggerDrum(ctx: AudioContext, drum: string, when: number): void;
  };
  vi.stubGlobal("AudioContext", class { currentTime = 0; });
  vi.spyOn(audio, "preloadSamples").mockResolvedValue(undefined);
  const trigger = vi.spyOn(audio, "triggerDrum").mockImplementation(() => {});
  try {
    await engine.start(song, 0, 13, () => {});
    expect(trigger).toHaveBeenCalledTimes(2);
    const [first, second] = trigger.mock.calls.map(([, , when]) => when);
    expect(first).toBeCloseTo(0.04);
    expect(second - first).toBeCloseTo(0.0625);
  } finally {
    engine.stop();
    vi.unstubAllGlobals();
  }
});

it("falls back to a sample once, caches the decoded buffer, and invalidates the affected variant", async () => {
  const audio = audioHarness();
  const fetch = vi.fn(async (url: string) => url.includes("kit%3A")
    ? new Response(null, { status: 404 })
    : new Response(new Uint8Array([1])));
  vi.stubGlobal("fetch", fetch);
  const engine = new WorkbenchAudioEngine();
  const first = await engine.loadSample("Kick", "accent");
  expect(first).not.toBeNull();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    "/api/sound?drum=Kick&variant=kit%3Arock&layer=accent", "/api/sound?drum=Kick&variant=",
  ]);
  expect(await engine.loadSample("Kick", "accent")).toBe(first);
  expect(audio.clock.resume).toHaveBeenCalledTimes(1);
  expect(audio.clock.decodeAudioData).toHaveBeenCalledTimes(1);

  engine.setVariants({ Kick: "custom.wav", Snare: "kit:rock" });
  // Switching the full drum kit with clearOverrides=false preserves saved overrides (startup hydration)
  engine.setDrumKit("jazz", false);
  await engine.loadSample("Kick");
  expect(fetch).toHaveBeenCalledWith("/api/sound?drum=Kick&variant=custom.wav");
  // Switching the full drum kit with clearOverrides=true syncs EVERY drum (including custom overrides) to the new kit
  engine.setDrumKit("rock-studio", true);
  await engine.loadSample("Kick");
  await engine.loadSample("Snare");
  expect(fetch).toHaveBeenCalledWith("/api/sound?drum=Kick&variant=kit%3Arock-studio&layer=normal");
  expect(fetch).toHaveBeenCalledWith("/api/sound?drum=Snare&variant=kit%3Arock-studio&layer=normal");
  engine.setSoundVariant("Kick", "");
  expect(fetch).toHaveBeenLastCalledWith("/api/sound?drum=Kick&variant=kit%3Arock-studio&layer=normal");
});

it("starts backing audio with the chart offset and keeps it synchronized across a rate change", async () => {
  const audio = audioHarness();
  const fetch = vi.fn(async (_url: string) => new Response(new Uint8Array([1])));
  vi.stubGlobal("fetch", fetch);
  const engine = new WorkbenchAudioEngine();
  const playback = vi.fn();
  const song = score({ hasAudio: true, offsetMs: -250 });
  try {
    await engine.start(song, 0, 0, playback);
    const accompaniment = audio.buffers[0];
    expect(accompaniment.start).toHaveBeenCalledWith(0.04, 0.25);
    expect(audio.gains[0].gain.value).toBe(0.7);
    audio.clock.currentTime = 0.54;
    audio.frames[0](540);
    expect(playback).toHaveBeenLastCalledWith({ playing: true, barIndex: 0, cellIndex: 4, auditionBar: null });
    engine.setRate(10);
    engine.setVolumes(0.9, 0.2);
    expect(accompaniment.playbackRate.setValueAtTime).toHaveBeenCalledWith(2, 0.54);
    expect(audio.gains[0].gain.setTargetAtTime).toHaveBeenCalledWith(0.2, 0.54, 0.02);
    audio.frames[1](540);
    expect(playback).toHaveBeenCalledTimes(1);
    audio.clock.currentTime = 1.29;
    audio.frames[2](1290);
    expect(playback).toHaveBeenLastCalledWith({ playing: false, barIndex: 0, cellIndex: 0, auditionBar: null });
    expect(accompaniment.stop).toHaveBeenCalledTimes(1);
    expect(accompaniment.disconnect).toHaveBeenCalledTimes(1);
    expect(window.clearInterval).toHaveBeenCalled();

    const audioRequests = () => fetch.mock.calls.filter(([url]) => String(url).startsWith("/api/audio"));
    await engine.loadBgm(song.name);
    expect(audioRequests()).toHaveLength(1);
    engine.invalidateBgm();
    await engine.loadBgm(song.name);
    expect(audioRequests()).toHaveLength(2);
    engine.setSong(score({ name: "Another" }));
    await engine.loadBgm("Another");
    expect(audioRequests()).toHaveLength(3);
  } finally {
    engine.stop();
  }
});

it("routes the selected stem and timed technique hits to the same recording bus", async () => {
  const audio = audioHarness();
  const fetch = vi.fn(async (_url: string) => new Response(new Uint8Array([1])));
  vi.stubGlobal("fetch", fetch);
  // Instantiate the context through the normal engine first so the instrumented constructor runs.
  const loader = new WorkbenchAudioEngine();
  await loader.loadBgm("Guide");
  const context = audio.clock as unknown as AudioContext;
  const bus = {} as AudioNode;
  const engine = new WorkbenchAudioEngine(context, bus);
  const song = score({
    drums: ["Snare"], grid: [[CELL_NORMAL, ...Array(15).fill(CELL_OFF)]],
    bars: [{ bar: 1, imgBar: 0, cellTechniques: { "Snare:0": "snare-cross-stick" } }],
    hasAudio: true, offsetMs: -250, sourceTempo: { bpm: 80 },
  });
  engine.setRate(0.8);
  engine.setVolumes(0.35, 0.5);
  const beforeStart = vi.fn();
  try {
    await engine.start(song, 0, 0, vi.fn(), null, { backingStem: "drums", requireBacking: true, beforeStart });
    expect(beforeStart).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/stem?name=Test&stem=drums");
    expect(fetch.mock.calls.some(([url]) => url.includes("technique=snare-cross-stick"))).toBe(true);
    expect(audio.buffers[0].start).toHaveBeenCalledWith(0.04, 0.25);
    expect(audio.buffers[0].playbackRate.value).toBeCloseTo(1.2);
    expect(audio.gains[0].gain.value).toBe(0.5);
    expect(audio.gains[1].gain.setValueAtTime).toHaveBeenCalledWith(0.35, 0.04);
    expect(audio.gains.map((node) => node.connect.mock.calls[0][0])).toEqual([bus, bus]);
  } finally {
    engine.stop();
  }
});

it("delays the backing track for a positive stored offset and advances the cursor on swung cells", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  const onTick = vi.fn();
  try {
    await engine.start(score({ hasAudio: true, offsetMs: 250, grooveFeel: "shuffle-8" }), 0, 0, onTick);
    expect(audio.buffers[0].start.mock.calls[0][0]).toBeCloseTo(0.29);
    expect(audio.buffers[0].start.mock.calls[0][1]).toBe(0);
    audio.clock.currentTime = 0.04 + 0.3;
    audio.frames[0](340);
    expect(onTick).toHaveBeenLastCalledWith({ playing: true, barIndex: 0, cellIndex: 1, auditionBar: null });
    audio.clock.currentTime = 0.04 + 0.34;
    audio.frames[1](380);
    expect(onTick).toHaveBeenLastCalledWith({ playing: true, barIndex: 0, cellIndex: 2, auditionBar: null });
  } finally {
    engine.stop();
  }
});

it("ignores backing audio that finishes decoding after the user has stopped", async () => {
  const audio = audioHarness();
  let finishFetch!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn((url: string) => url.startsWith("/api/audio")
    ? new Promise<Response>(resolve => { finishFetch = resolve; })
    : Promise.resolve(new Response(null, { status: 404 }))));
  const engine = new WorkbenchAudioEngine();
  const start = engine.start(score({ hasAudio: true }), 0, 0, vi.fn());
  engine.stop();
  finishFetch(new Response(new Uint8Array([1])));
  await start;
  expect(audio.buffers).toEqual([]);
  expect(window.requestAnimationFrame).not.toHaveBeenCalled();
});

it("loops an audition within its bar and reschedules the backing audio", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  const onTick = vi.fn();
  try {
    await engine.start(score({ hasAudio: true }), 0, 0, onTick, 0);
    expect(audio.buffers[0].start).toHaveBeenCalledWith(0.04, 0);
    audio.clock.currentTime = 2.05;
    audio.frames[0](2050);
    expect(audio.buffers[0].stop).toHaveBeenCalledTimes(1);
    expect(audio.buffers[1].start.mock.calls[0][0]).toBeCloseTo(2.07);
    expect(onTick).toHaveBeenLastCalledWith({ playing: true, barIndex: 0, cellIndex: 0, auditionBar: 0 });
  } finally {
    engine.stop();
  }
});

it("plays an audition bar once and stops at the end when playOnce is set", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  const onTick = vi.fn();
  const onEnd = vi.fn();
  try {
    await engine.start(score({ hasAudio: true }), 0, 0, onTick, 0, { playOnce: true, onEnd });
    expect(audio.buffers[0].start).toHaveBeenCalledWith(0.04, 0);
    audio.clock.currentTime = 2.05;
    audio.frames[0](2050);
    expect(audio.buffers).toHaveLength(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onTick).toHaveBeenLastCalledWith({ playing: false, barIndex: 0, cellIndex: 0, auditionBar: null });
  } finally {
    engine.stop();
  }
});

it("loops an inclusive bar range and resets stop to its first bar", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
  const engine = new WorkbenchAudioEngine();
  const onTick = vi.fn();
  const song = score({ total: 4, grid: [Array(64).fill(0)],
    bars: Array.from({ length: 4 }, (_, i) => ({ bar: i + 1, imgBar: 0 })),
  });
  try {
    await engine.start(song, 0, 4, onTick, null, { loopRange: [1, 2] });
    audio.clock.currentTime = 0.1;
    audio.frames.shift()!(100);
    expect(onTick).toHaveBeenLastCalledWith(expect.objectContaining({ playing: true, barIndex: 1 }));
    audio.clock.currentTime = 4.05;
    audio.frames.shift()!(4050);
    expect(engine.getGridTime()).toBeCloseTo(2);
    engine.stop();
    expect(onTick).toHaveBeenLastCalledWith(expect.objectContaining({ playing: false, barIndex: 1, cellIndex: 0 }));
  } finally {
    engine.stop();
  }
});

it("schedules a count-in based on beat value and unmutes the already scheduled backing source", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  engine.setVolumes(1, 0);
  try {
    await engine.start(score({ hasAudio: true, meter: [6, 8], ts: 6, cellsPerBar: 12 }),
      0, 0, vi.fn(), null, { countIn: 1 });
    expect(audio.oscillators).toHaveLength(6);
    expect(audio.buffers[0].start).toHaveBeenCalledWith(1.54, 0);
    engine.setVolumes(1, 0.8);
    expect(audio.gains.some((node) => node.gain.setTargetAtTime.mock.calls.some(([value]) => value === 0.8))).toBe(true);
  } finally {
    engine.stop();
  }
});

it("signals natural completion but does not advance a queue on stop", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
  const engine = new WorkbenchAudioEngine();
  const end = vi.fn();
  await engine.start(score(), 0, 0, vi.fn(), null, { onEnd: end });
  engine.stop();
  expect(end).not.toHaveBeenCalled();
  await engine.start(score(), 0, 0, vi.fn(), null, { onEnd: end });
  audio.clock.currentTime = 2.1;
  audio.frames.at(-1)!(2100);
  expect(end).toHaveBeenCalledTimes(1);
});

it("schedules a half-beat kick triplet without swinging the hi-hat or the beat-three kick", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
  const engine = new WorkbenchAudioEngine();
  const hit = vi.spyOn(engine as unknown as {
    triggerDrum(ctx: AudioContext, drum: string, when: number): void;
  }, "triggerDrum").mockImplementation(() => {});
  const row = (cell: number) => Array.from({ length: 16 }, (_, i) => i === cell ? CELL_NORMAL : CELL_OFF);
  const song = score({
    drums: ["Kick", "Hi-Hat Closed"],
    grid: [row(8), row(6)],
    grooveFeel: "straight",
    bars: [{ ...score().bars[0], tuplets: [{ start: 6, len: 2, count: 3, rows: ["Kick"],
      hits: [{ slot: 2, drums: { Kick: 1 } }],
    }] }],
  });
  try {
    await engine.start(song, 0, 6, vi.fn());
    audio.clock.currentTime = 0.15;
    audio.intervals[0]();
    const times = (drum: string) => hit.mock.calls
      .filter(([, lane]) => lane === drum)
      .map(([, , when]) => when)
      .sort((a, b) => a - b);
    expect(times("Hi-Hat Closed")).toEqual([0.04]);
    expect(times("Kick")).toHaveLength(2);
    expect(times("Kick")[0]).toBeCloseTo(0.04 + 1 / 6);
    expect(times("Kick")[1]).toBeCloseTo(0.04 + 1 / 4);
  } finally {
    engine.stop();
  }
});

it("plays a triplet from the decoded kick sample on a cold start near its onset", async () => {
  const audio = audioHarness();
  let finishSample!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn((url: string) => url.includes("layer=normal")
    ? new Promise<Response>(resolve => { finishSample = resolve; })
    : Promise.resolve(new Response(null, { status: 404 }))));
  const engine = new WorkbenchAudioEngine();
  const start = engine.start(score({
    bars: [{ ...score().bars[0], tuplets: [{ start: 6, len: 2, count: 3, rows: ["Kick"],
      hits: [{ slot: 2, drums: { Kick: 1 } }],
    }] }],
  }), 0, 7, vi.fn());
  try {
    finishSample(new Response(new Uint8Array([1])));
    await start;
    expect(audio.oscillators).toHaveLength(0);
    expect(audio.buffers).toHaveLength(1);
    expect(audio.buffers[0].start.mock.calls[0][0]).toBeCloseTo(0.04 + 1 / 24);
  } finally {
    engine.stop();
  }
});

it("schedules each articulation and uses decoded kit samples for previews", async () => {
  const audio = audioHarness();
  const fetch = vi.fn(async () => new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  const engine = new WorkbenchAudioEngine();
  const grid = [Array<CellState>(16).fill(CELL_OFF), Array<CellState>(16).fill(CELL_OFF)];
  grid[0][0] = CELL_GRACE;
  grid[0][1] = CELL_ACCENT_DOUBLE_32;
  grid[0][2] = CELL_FIRST_32;
  grid[0][3] = CELL_GHOST_SECOND_32;
  grid[1][0] = CELL_NORMAL;
  const song = score({
    drums: ["Kick", "Hi-Hat Closed"], grid, grooveFeel: "shuffle-8",
    bars: [{ ...score().bars[0], tuplets: [{
      start: 4, len: 4, count: 3, hits: [{ slot: 0, drums: { Snare: 3 } }],
    }] }],
  });
  try {
    await engine.start(song, 0, 0, vi.fn());
    expect(audio.oscillators.map(node => node.type)).toEqual(["sine", "sine", "triangle"]);
    const offsets = () => audio.oscillators.map(node => node.start.mock.calls[0][0] as number);
    expect(offsets()[1] - offsets()[0]).toBeCloseTo(0.028);
    audio.clock.currentTime = 0.5;
    audio.intervals[0]();
    expect(audio.oscillators).toHaveLength(8);
    expect(offsets()[4] - offsets()[3]).toBeCloseTo(1 / 12);
    expect(offsets()[7]).toBeCloseTo(0.54);
    fetch.mockImplementation(async () => new Response(new Uint8Array([1])));
    await engine.previewKitGroove();
    expect(audio.buffers).toHaveLength(14);
    expect(audio.buffers.map(node => node.start.mock.calls[0][0]).at(-1)).toBeCloseTo(2.29);
    engine.previewDrum("Kick", 0.5);
    await Promise.resolve();
    expect(audio.buffers).toHaveLength(15);
  } finally {
    engine.stop();
  }
});

it("applies per-drum volume mix (0–200% boost and 0% mute) linearly without affecting other drums", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  engine.setVolumes(0.8, 0.7);
  engine.setDrumMix({
    Kick: { volume: 150, color: -1 },
    Snare: { volume: 0, color: -1 },
  });
  try {
    engine.previewDrum("Kick", 1);
    await new Promise((r) => setTimeout(r, 0));
    expect(audio.buffers).toHaveLength(1);
    const kickGain = audio.gains[0].gain.setValueAtTime.mock.calls[0][0] as number;
    expect(kickGain).toBeCloseTo(0.8 * 1.5);

    // Muted drum produces zero buffer triggers
    engine.previewDrum("Snare", 1);
    await new Promise((r) => setTimeout(r, 0));
    expect(audio.buffers).toHaveLength(1);
  } finally {
    engine.stop();
  }
});

it("plays a preceding ghost grace hit for tuplet graceDrums flams", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
  const engine = new WorkbenchAudioEngine();
  const grid = [Array<CellState>(16).fill(CELL_OFF)];
  const song = score({
    drums: ["Snare"],
    grid,
    bars: [{
      ...score().bars[0],
      tuplets: [{
        start: 0,
        len: 4,
        count: 3,
        hits: [{ slot: 0, drums: { Snare: 1 }, graceDrums: ["Snare"] }],
      }],
    }],
  });
  try {
    await engine.start(song, 0, 0, vi.fn());
    expect(audio.oscillators).toHaveLength(2);
    const times = audio.oscillators.map((n) => n.start.mock.calls[0][0] as number);
    expect(times[1] - times[0]).toBeCloseTo(0.028);
  } finally {
    engine.stop();
  }
});

it("never falls back to digital oscillator tones when switching drum kit or variants during playback", async () => {
  const audio = audioHarness();
  let decodeCount = 0;
  const pendingResolvers: Array<() => void> = [];
  let holdRequests = false;
  const fetch = vi.fn((url: string) => {
    const makeResponse = () => new Response(new TextEncoder().encode(url));
    if (holdRequests) {
      return new Promise<Response>((resolve) => {
        pendingResolvers.push(() => resolve(makeResponse()));
      });
    }
    return Promise.resolve(makeResponse());
  });
  vi.stubGlobal("fetch", fetch);
  const engine = new WorkbenchAudioEngine();
  const kickRow = Array<CellState>(16).fill(CELL_OFF);
  const snareRow = Array<CellState>(16).fill(CELL_OFF);
  kickRow[0] = CELL_NORMAL;
  kickRow[4] = CELL_NORMAL;
  kickRow[8] = CELL_NORMAL;
  kickRow[12] = CELL_NORMAL;
  snareRow[4] = CELL_NORMAL;
  snareRow[8] = CELL_NORMAL;
  snareRow[12] = CELL_NORMAL;
  const song = score({
    drums: ["Kick", "Snare"],
    grid: [kickRow, snareRow],
  });
  try {
    await engine.start(song, 0, 0, vi.fn());
    audio.clock.decodeAudioData.mockImplementation(async (arr?: ArrayBuffer) => {
      const tag = arr ? new TextDecoder().decode(arr) : "";
      return { duration: 1 + ++decodeCount * 0.01, tag };
    });
    expect(audio.oscillators).toHaveLength(0);

    // Mid-playback: switch entire drum kit while new fetches are still pending
    holdRequests = true;
    engine.setVariants({});
    engine.setDrumKit("jazz", true);

    // Scheduler advances immediately while jazz samples are still loading -> must NOT beep via oscillator
    audio.clock.currentTime = 0.5;
    audio.intervals[0]();
    expect(audio.oscillators).toHaveLength(0);
    expect(audio.buffers.length).toBeGreaterThan(1);

    // Finish loading jazz kit samples
    holdRequests = false;
    while (pendingResolvers.length) pendingResolvers.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    // Advance playback -> jazz buffers should now be active, still zero oscillators
    const buffersBeforeJazzTick = audio.buffers.length;
    audio.clock.currentTime = 1.0;
    audio.intervals[0]();
    expect(audio.oscillators).toHaveLength(0);
    expect(audio.buffers.length).toBeGreaterThan(buffersBeforeJazzTick);
    const jazzUsed = audio.buffers.slice(buffersBeforeJazzTick).some(
      (node) => String((node.buffer as { tag?: string } | null)?.tag || "").includes("kit%3Ajazz"),
    );
    expect(jazzUsed).toBe(true);

    // Mid-playback: change a single drum's variant followed by React's setVariants effect
    engine.setSoundVariant("Snare", "custom-snare.wav");
    engine.setVariants({ Snare: "custom-snare.wav" });
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    const buffersBeforeCustomTick = audio.buffers.length;
    audio.clock.currentTime = 1.5;
    audio.intervals[0]();
    expect(audio.oscillators).toHaveLength(0);
    const usedTags = audio.buffers
      .slice(buffersBeforeCustomTick)
      .map((node) => String((node.buffer as { tag?: string } | null)?.tag || ""));
    expect(usedTags.some((t) => t.includes("custom-snare.wav"))).toBe(true);
    // Unchanged Kick keeps its jazz sample without falling back to oscillators
    expect(usedTags.some((t) => t.includes("drum=Kick&variant=kit%3Ajazz"))).toBe(true);
  } finally {
    engine.stop();
  }
});

function pitchMediaHarness() {
  const buffers: ReturnType<typeof source>[] = [];
  const oscillators: ReturnType<typeof source>[] = [];
  const gains: { gain: ReturnType<typeof audioParam>; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
  const mediaNodes: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; el: FakeAudioElement }[] = [];
  const frames: FrameRequestCallback[] = [];
  const intervals: Array<() => void> = [];
  const timeouts: Array<{ cb: () => void; ms: number }> = [];
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  const decodedSizes: number[] = [];

  class FakeAudioElement {
    src = "";
    preload = "";
    preservesPitch = false;
    webkitPreservesPitch = false;
    playbackRate = 1;
    currentTime = 0;
    readyState = 4;
    paused = true;
    seeking = false;
    play = vi.fn(async () => { this.paused = false; });
    pause = vi.fn(() => { this.paused = true; });
    addEventListener = vi.fn();
    removeEventListener = vi.fn();
  }

  class MediaAudioContext {
    static current: MediaAudioContext;
    currentTime = 0;
    state = "suspended";
    destination = {};
    resume = vi.fn(async () => { this.state = "running"; });
    decodeAudioData = vi.fn(async (buf: ArrayBuffer) => {
      decodedSizes.push(buf.byteLength);
      return { duration: 10 };
    });
    constructor() { MediaAudioContext.current = this; }
    createBufferSource() {
      const node = source();
      buffers.push(node);
      return node;
    }
    createMediaElementSource(el: FakeAudioElement) {
      const node = { el, connect: vi.fn((dest) => dest), disconnect: vi.fn() };
      mediaNodes.push(node);
      return node;
    }
    createOscillator() {
      const node = source();
      oscillators.push(node);
      return node;
    }
    createGain() {
      const gain = { gain: audioParam(), connect: vi.fn((dest) => dest), disconnect: vi.fn() };
      gains.push(gain);
      return gain;
    }
  }

  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:test-${createdUrls.length}-${blob.size}`;
    createdUrls.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    revokedUrls.push(url);
  });

  vi.stubGlobal("AudioContext", MediaAudioContext);
  vi.stubGlobal("Audio", FakeAudioElement);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => frames.push(cb));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  vi.spyOn(window, "setInterval").mockImplementation((cb) =>
    intervals.push(cb as () => void) as unknown as ReturnType<typeof window.setInterval>,
  );
  vi.spyOn(window, "clearInterval").mockImplementation(() => {});
  vi.spyOn(window, "setTimeout").mockImplementation((cb, ms) => {
    timeouts.push({ cb: cb as () => void, ms: Number(ms) || 0 });
    return timeouts.length as unknown as ReturnType<typeof window.setTimeout>;
  });
  vi.spyOn(window, "clearTimeout").mockImplementation(() => {});

  return {
    buffers, oscillators, gains, mediaNodes, frames, intervals, timeouts, createdUrls, revokedUrls, decodedSizes,
    get clock() { return MediaAudioContext.current; },
    restoreUrls() {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    },
  };
}

it("preserves backing track pitch with HTMLAudioElement when rate != 1 or sourceTempo diverges", async () => {
  const h = pitchMediaHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]), {
    headers: { "Content-Type": "audio/mpeg" },
  })));
  const engine = new WorkbenchAudioEngine();
  try {
    engine.setRate(0.5);
    await engine.start(score({ hasAudio: true, offsetMs: -250 }), 0, 0, vi.fn());
    expect(h.buffers).toHaveLength(0);
    expect(h.mediaNodes).toHaveLength(1);
    const el = h.mediaNodes[0].el;
    expect(el.preservesPitch).toBe(true);
    expect(el.playbackRate).toBeCloseTo(0.5);
    expect(el.currentTime).toBeCloseTo(0.25);
    expect(h.decodedSizes[0]).toBe(4);
    expect(h.createdUrls).toHaveLength(1);
    h.clock.currentTime = 0.04;
    h.timeouts.at(-1)!.cb();
    expect(el.play).toHaveBeenCalledTimes(1);

    engine.setRate(0.75);
    expect(el.playbackRate).toBeCloseTo(0.75);
    expect(el.pause).not.toHaveBeenCalled();

    engine.stop();
    expect(el.pause).toHaveBeenCalledTimes(1);
    expect(h.mediaNodes[0].disconnect).toHaveBeenCalled();

    engine.setRate(1);
    await engine.start(score({ hasAudio: true, sourceTempo: { bpm: 80 } }), 0, 0, vi.fn());
    expect(h.buffers).toHaveLength(0);
    expect(el.preservesPitch).toBe(true);
    expect(el.playbackRate).toBeCloseTo(120 / 80);
    engine.stop();

    engine.invalidateBgm();
    expect(h.revokedUrls).toEqual([h.createdUrls[0]]);
  } finally {
    engine.stop();
    h.restoreUrls();
  }
});

it("switches seamlessly from AudioBufferSourceNode at 1.0x to pitch-preserving media on slowdown and delays positive offset", async () => {
  const h = pitchMediaHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]))));
  const engine = new WorkbenchAudioEngine();
  try {
    await engine.start(score({ hasAudio: true, offsetMs: 0 }), 0, 0, vi.fn());
    expect(h.buffers).toHaveLength(1);
    expect(h.mediaNodes).toHaveLength(0);

    h.clock.currentTime = 0.54;
    engine.setRate(0.75);
    expect(h.buffers[0].stop).toHaveBeenCalledTimes(1);
    expect(h.mediaNodes).toHaveLength(1);
    expect(h.mediaNodes[0].el.preservesPitch).toBe(true);
    expect(h.mediaNodes[0].el.playbackRate).toBeCloseTo(0.75);
    expect(h.mediaNodes[0].el.currentTime).toBeCloseTo(0.5);
    expect(h.mediaNodes[0].el.play).toHaveBeenCalledTimes(1);
    engine.stop();

    h.timeouts.length = 0;
    h.clock.currentTime = 0;
    h.mediaNodes[0].el.play.mockClear();
    await engine.start(score({ hasAudio: true, offsetMs: 500 }), 0, 0, vi.fn());
    expect(h.mediaNodes[0].el.play).not.toHaveBeenCalled();
    expect(h.timeouts.length).toBeGreaterThan(0);
    h.clock.currentTime = 0.54;
    h.timeouts.at(-1)!.cb();
    expect(h.mediaNodes[0].el.play).toHaveBeenCalledTimes(1);
  } finally {
    engine.stop();
    h.restoreUrls();
  }
});

it("falls back to AudioBufferSourceNode when pitch-preserved media element play() rejects", async () => {
  const h = pitchMediaHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]))));
  const engine = new WorkbenchAudioEngine();
  try {
    engine.setRate(0.75);
    await engine.start(score({ hasAudio: true }), 0, 0, vi.fn());
    const el = h.mediaNodes[0].el;
    el.play.mockImplementationOnce(() => Promise.reject(new Error("blocked")));
    h.clock.currentTime = 0.04;
    if (h.timeouts.length) h.timeouts.at(-1)!.cb();
    else h.intervals[0]?.();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.buffers.length).toBeGreaterThanOrEqual(1);
    expect(h.buffers[0].start).toHaveBeenCalled();
  } finally {
    engine.stop();
    h.restoreUrls();
  }
});

it("aligns odd-eighth (7/8) shuffle-8 playback timing and cursor to true 3.5 quarter-note bar length", async () => {
  // 7/8 = 14 sixteenth cells = 3.5 quarter notes. At 120 BPM (0.5s per quarter), bar lasts 1.75s.
  // Cell 12 (beat 3 sub 0) starts at 3.0q = 1.5s; cell 13 (beat 3 sub 1) starts at 3 + 1/3q = 5/3s.
  const pos12 = playbackPosition(1.5, [0, 1.75], [14], "shuffle-8");
  expect(pos12.barIndex).toBe(0);
  expect(pos12.cellIndex).toBe(12);
  expect(pos12.cellFraction).toBeCloseTo(0, 6);

  const pos13 = playbackPosition(5 / 3, [0, 1.75], [14], "shuffle-8");
  expect(pos13.barIndex).toBe(0);
  expect(pos13.cellIndex).toBe(13);
  expect(pos13.cellFraction).toBeCloseTo(0, 6);

  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
  const engine = new WorkbenchAudioEngine();
  const row = Array<CellState>(14).fill(CELL_OFF);
  row[12] = CELL_NORMAL;
  row[13] = CELL_NORMAL;
  try {
    await engine.start(score({ meter: [7, 8], ts: 7, cellsPerBar: 14, bpm: 120, grooveFeel: "shuffle-8", grid: [row] }), 0, 12, vi.fn());
    audio.clock.currentTime = 0.05;
    audio.intervals[0]?.();
    const times = audio.oscillators.map((n) => n.start.mock.calls[0][0] as number);
    expect(times).toHaveLength(2);
    // 1/3 of a quarter note at 120 BPM = 1/6 second (~0.1667s), not skewed by 3+2/3 denominator
    expect(times[1] - times[0]).toBeCloseTo(1 / 6, 4);
  } finally {
    engine.stop();
  }
});


it("filters only the backing track for focused listening and can return to full range while playing", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  engine.setListenFocus("kick");
  try {
    await engine.start(score({ hasAudio: true }), 0, 0, vi.fn());
    expect(audio.filters.map((f) => [f.type, f.frequency.value])).toEqual([["highpass", 40], ["lowpass", 120]]);
    expect(audio.gains[0].connect).toHaveBeenLastCalledWith(audio.filters[0]);
    expect(audio.filters[1].connect).toHaveBeenLastCalledWith(audio.clock.destination);
    engine.setListenFocus("cymbals");
    expect(audio.filters.slice(2).map((f) => [f.type, f.frequency.value])).toEqual([["highpass", 6000]]);
    engine.setListenFocus("");
    expect(audio.gains[0].connect).toHaveBeenLastCalledWith(audio.clock.destination);
  } finally {
    engine.stop();
  }
});

it("keeps the musical position when the tempo is edited during playback", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  const onTick = vi.fn();
  const bars = [1, 2, 3].map((bar) => ({ bar, imgBar: 0 }));
  const song = score({ total: 3, bars, grid: [Array<CellState>(48).fill(CELL_OFF)], hasAudio: true });
  try {
    await engine.start(song, 0, 0, onTick);
    audio.clock.currentTime = 0.04 + 2.5; // Bar 2, beat 2
    audio.frames.at(-1)!(0);
    expect(onTick).toHaveBeenLastCalledWith({ playing: true, barIndex: 1, cellIndex: 4, auditionBar: null });
    engine.setSong({ ...song, bpm: 60 });
    audio.clock.currentTime += 1.01; // One slower beat
    audio.frames.at(-1)!(0);
    expect(onTick).toHaveBeenLastCalledWith({ playing: true, barIndex: 1, cellIndex: 8, auditionBar: null });
    // The backing restarts where the new timeline places this beat: 4 s + 1 beat.
    expect(audio.buffers.length).toBeGreaterThanOrEqual(1);
  } finally {
    engine.stop();
  }
});

it("stops instead of looping bars that no longer exist", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  const onTick = vi.fn();
  const bars = [1, 2].map((bar) => ({ bar, imgBar: 0 }));
  await engine.start(score({ total: 2, bars, grid: [Array<CellState>(32).fill(CELL_OFF)] }), 1, 0, onTick, 1);
  engine.setSong(score());
  expect(onTick).toHaveBeenLastCalledWith({ playing: false, barIndex: 0, cellIndex: 0, auditionBar: null });
  expect(audio.frames.length).toBeGreaterThan(0);
});

it("loops one beat, keeps the other beats silent and restarts the backing at that beat", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  const trigger = vi.spyOn(engine as unknown as { triggerDrum(...a: unknown[]): void }, "triggerDrum").mockImplementation(() => {});
  const row = Array<CellState>(16).fill(CELL_NORMAL);
  const onTick = vi.fn();
  try {
    await engine.start(score({ grid: [row], hasAudio: true }), 0, 0, onTick, 0, { loopCells: [4, 4] });
    expect(audio.buffers[0].start.mock.calls[0][1]).toBeCloseTo(0.5);
    for (const t of [0.1, 0.2, 0.3, 0.4, 0.5]) { audio.clock.currentTime = t; audio.intervals.at(-1)!(); }
    expect(trigger).toHaveBeenCalledTimes(4);
    audio.clock.currentTime = 0.55;
    audio.frames.at(-1)!(0);
    expect(onTick).toHaveBeenLastCalledWith({ playing: true, barIndex: 0, cellIndex: 4, auditionBar: 0 });
    expect(audio.buffers.at(-1)!.start.mock.calls[0][1]).toBeCloseTo(0.5);
  } finally {
    engine.stop();
  }
});

it("plays only the strokes a layer filter accepts", async () => {
  audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  const trigger = vi.spyOn(engine as unknown as { triggerDrum(...a: unknown[]): void }, "triggerDrum").mockImplementation(() => {});
  engine.setStrokeFilter((drum) => drum === "Kick");
  const row = [CELL_NORMAL, ...Array<CellState>(15).fill(CELL_OFF)] as CellState[];
  try {
    await engine.start(score({ drums: ["Kick", "Snare"], grid: [row, row] }), 0, 0, vi.fn());
    expect(trigger.mock.calls.map((c) => c[1])).toEqual(["Kick"]);
  } finally {
    engine.stop();
  }
});

it("plays only the recording or only the chart when comparing by ear", async () => {
  const audio = audioHarness();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  const engine = new WorkbenchAudioEngine();
  const trigger = vi.spyOn(engine as unknown as { triggerDrum(...a: unknown[]): void }, "triggerDrum").mockImplementation(() => {});
  const song = score({ grid: [[CELL_NORMAL, ...Array<CellState>(15).fill(CELL_OFF)]], hasAudio: true });
  try {
    await engine.start(song, 0, 0, vi.fn(), 0, { loopCells: [0, 4], only: "recording" });
    expect([audio.buffers.length, trigger.mock.calls.length]).toEqual([1, 0]);
    await engine.start(song, 0, 0, vi.fn(), 0, { loopCells: [0, 4], only: "score" });
    expect([audio.buffers.length, trigger.mock.calls.length]).toEqual([1, 1]);
  } finally {
    engine.stop();
  }
});
