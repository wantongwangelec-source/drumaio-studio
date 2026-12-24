import { renderScoreLegend, renderScoreSystem, type BarNotationMetrics, type ScoreLegendEntry, type ScoreMeasure } from "../../drummer-shared/utils/vexflowRenderer";
import { barCellCounts, cellOffsetInBeats, playbackPosition, WorkbenchAudioEngine } from "./engine";
import type { SongPayload } from "../api/client";
import type { PerformanceMix } from "./performanceMix";
import { computeBarStarts } from "../editor/history";
import { SCORE_LEGEND_HEIGHT, SCORE_LEGEND_WIDTH } from "../utils/scoreLegend";
import { scoreCursorX, SCORE_CURSOR_RGB, SCORE_SYSTEM_HEIGHT, SCORE_SYSTEM_WIDTH } from "../utils/scoreSystems";

const WIDTH = 1920;
const HEIGHT = 1080;
const LEFT = Math.round(WIDTH * 0.035);
const SCORE_WIDTH = WIDTH - LEFT * 2;
const SCALE = SCORE_WIDTH / SCORE_SYSTEM_WIDTH;
// Preserve true 1:1 notation aspect ratio so noteheads and open hi-hat circles are never squashed.
const VERTICAL_ASPECT = 1;
const STAVE_HEIGHT = Math.round(SCORE_SYSTEM_HEIGHT * SCALE * VERTICAL_ASPECT);
const ROW_HEIGHT = Math.round(STAVE_HEIGHT * 1.03);
const CURSOR_WIDTH = Math.round(WIDTH / 82);
const SERIF = 'Georgia, "Times New Roman", "Noto Serif SC", serif';

export function getPerformanceRecordingLayout() {
  return {
    width: WIDTH,
    height: HEIGHT,
    left: LEFT,
    scoreWidth: SCORE_WIDTH,
    scale: SCALE,
    verticalAspect: VERTICAL_ASPECT,
    staveHeight: STAVE_HEIGHT,
    rowHeight: ROW_HEIGHT,
    visibleRows: Math.floor(HEIGHT / ROW_HEIGHT),
  };
}

export function scoreVideoMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) return;
  return ["video/mp4;codecs=avc1.64002a,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type));
}

type ScoreImage = { image: HTMLImageElement; metrics: BarNotationMetrics[]; viewHeight: number };

async function rasterizeSvg(host: HTMLElement, font: string): Promise<HTMLImageElement> {
  const svg = host.querySelector("svg");
  if (!svg) throw new Error("Score renderer returned an empty stave");
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = `@font-face{font-family:Bravura;src:url('${font}') format('woff2')}`;
  svg.prepend(style);
  const src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
  const image = new Image();
  try {
    image.src = src;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(src);
  }
}

export async function recordScoreVideo(options: {
  canvas: HTMLCanvasElement;
  song: SongPayload;
  systems: ScoreMeasure[][];
  naturalSpacing: boolean;
  legend: ScoreLegendEntry[];
  position: { bar: number; cell: number };
  stem: string;
  mix: PerformanceMix;
  mimeType: string;
  signal: AbortSignal;
  audioContext?: AudioContext;
}): Promise<{ stop: () => void; result: Promise<Blob> }> {
  const { canvas, song, systems, naturalSpacing, legend, position, stem, mix, mimeType, signal } = options;
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const painter = canvas.getContext("2d", { alpha: false });
  if (!painter) throw new Error("Canvas unavailable");
  const context = options.audioContext ?? new AudioContext();
  let video: MediaStream | undefined;
  const audio = context.createMediaStreamDestination();
  const bus = context.createGain();
  bus.connect(audio);
  bus.connect(context.destination);
  const engine = new WorkbenchAudioEngine(context, bus);
  engine.setDrumKit(mix.kit, false);
  engine.setVariants(mix.variants);
  if (mix.drumMix) engine.setDrumMix(mix.drumMix);
  engine.setVolumes(mix.drumVolume, mix.backingVolume);
  engine.setRate(mix.rate);
  let frame = 0;
  const dispose = () => {
    cancelAnimationFrame(frame);
    video?.getTracks().forEach((track) => track.stop());
    engine.stop();
    audio.stream.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => {});
  };
  try {
    const [fontResponse] = await Promise.all([
      fetch("/api/vexflow-font", { signal }), context.resume(),
    ]);
    if (!fontResponse.ok) throw new Error(`Music font HTTP ${fontResponse.status}`);
    const font = await fontResponse.text();
    if (!/^data:font\/woff2(?:;charset=utf-8)?;base64,[A-Za-z0-9+/=]+$/.test(font)) {
      throw new Error("Invalid music font");
    }

    const cells = barCellCounts(song);
    const starts = computeBarStarts(song.total, song.bpm, song.barBpm, song.ts, cells);
    const feel = song.grooveFeel ?? "straight";
    const startGridSec = starts[position.bar] + (starts[position.bar + 1] - starts[position.bar]) *
      cellOffsetInBeats(position.cell, feel) / (cells[position.bar] / 4);

    const rows = new Map<number, ScoreImage>();
    const prepare = async (index: number) => {
      signal.throwIfAborted();
      const host = document.createElement("div");
      const metrics = renderScoreSystem(host, systems[index], song.drums, {
        width: SCORE_SYSTEM_WIDTH, height: SCORE_SYSTEM_HEIGHT, spacingMode: naturalSpacing ? "natural" : "grid",
      });
      const svg = host.querySelector("svg");
      const viewBoxHeight = Number(svg?.getAttribute("viewBox")?.trim().split(/\s+/)[3]);
      const viewHeight = Number.isFinite(viewBoxHeight) && viewBoxHeight > 0 ? viewBoxHeight : SCORE_SYSTEM_HEIGHT;
      rows.set(index, { image: await rasterizeSvg(host, font), metrics, viewHeight });
    };
    const legendImage = legend.length ? await (async () => {
      const host = document.createElement("div");
      renderScoreLegend(host, legend, SCORE_LEGEND_WIDTH, SCORE_LEGEND_HEIGHT);
      return rasterizeSvg(host, font);
    })() : undefined;
    const legendWidth = SCORE_WIDTH * (1160 - 2 * 132 - 2 * 20) / 1160;
    const legendHeight = legendWidth * SCORE_LEGEND_HEIGHT / SCORE_LEGEND_WIDTH;
    const legendLabelSize = Math.max(11, Math.round(11 * legendWidth / 900));
    const headerHeight = Math.round(SCORE_WIDTH * 0.175);
    const rowTop = headerHeight + (legendImage ? Math.round(legendHeight) + legendLabelSize + 6 : 0);
    const metaBaseline = Math.round(legendImage ? rowTop - SCORE_WIDTH * 0.022 : headerHeight * 0.88);
    const rowAt = (bar: number) => systems.findIndex((row) => row[0].startBar <= bar && row[row.length - 1].endBar >= bar);
    const initialRow = rowAt(position.bar);
    const initialStart = Math.max(0, initialRow - 5);
    const initialEnd = Math.min(systems.length, initialRow + 9);
    await Promise.all(Array.from({ length: initialEnd - initialStart }, (_, index) => prepare(index + initialStart)));
    signal.throwIfAborted();

    const maxScroll = Math.max(0, rowTop + systems.length * ROW_HEIGHT - HEIGHT);
    const paint = (gridSec: number) => {
      const { barIndex, cellIndex, cellFraction } = playbackPosition(gridSec, starts, cells, feel);
      const activeRow = rowAt(barIndex);
      const system = systems[activeRow];
      const firstTime = starts[system[0].startBar];
      const lastTime = starts[system[system.length - 1].endBar + 1];
      const progress = (gridSec - firstTime) / (lastTime - firstTime);
      const camera = Math.round(Math.min(maxScroll, Math.max(0, rowTop + (activeRow + progress) * ROW_HEIGHT - HEIGHT / 2)));
      painter.fillStyle = "#fff";
      painter.fillRect(0, 0, WIDTH, HEIGHT);
      painter.imageSmoothingQuality = "high";
      if (camera < rowTop) {
        painter.fillStyle = "#222";
        painter.textAlign = "center";
        painter.font = `${SCORE_WIDTH * 0.041}px ${SERIF}`;
        painter.fillText(song.scoreTitle || song.name, WIDTH / 2, SCORE_WIDTH * 0.105 - camera, SCORE_WIDTH);
        painter.fillStyle = "#6e6b62";
        painter.font = `400 ${SCORE_WIDTH * 0.015}px ${SERIF}`;
        const hasCustomAuthor = Boolean(song.author && song.author.trim() && song.author.trim() !== "Drumaio");
        const authorInSubtitle = !song.subtitle && hasCustomAuthor;
        const subtitleText = authorInSubtitle ? song.author : song.subtitle;
        const rightCornerAuthor = authorInSubtitle ? "Drumaio" : (song.author || "Drumaio");
        if (subtitleText) painter.fillText(subtitleText, WIDTH / 2, SCORE_WIDTH * 0.145 - camera, SCORE_WIDTH);
        if (legendImage) {
          const legendX = (WIDTH - legendWidth) / 2;
          painter.drawImage(legendImage, legendX, metaBaseline - legendHeight - legendLabelSize - 6 - camera, legendWidth, legendHeight);
          painter.font = `${legendLabelSize}px system-ui, "Noto Sans SC", sans-serif`;
          legend.forEach(({ label }, index) => {
            const slot = legendWidth / legend.length;
            painter.fillText(label, legendX + (index + 0.5) * slot, metaBaseline - camera);
          });
        }
        painter.fillStyle = "#302f2b";
        painter.textAlign = "left";
        const metaSize = Math.round(SCORE_WIDTH * 0.016);
        painter.font = `500 ${Math.round(metaSize * 1.4)}px ${SERIF}`;
        painter.fillText("♩", LEFT, metaBaseline - camera);
        const clefWidth = painter.measureText("♩").width;
        painter.font = `600 ${metaSize}px ${SERIF}`;
        painter.fillText(`= ${song.bpm}`, LEFT + clefWidth + metaSize * 0.18, metaBaseline - camera);
        painter.textAlign = "right";
        painter.fillStyle = "#6e6b62";
        painter.fillText(rightCornerAuthor, WIDTH - LEFT, metaBaseline - camera, (SCORE_WIDTH - legendWidth) / 2);
      }
      const first = Math.max(0, Math.floor((camera - rowTop) / ROW_HEIGHT));
      for (let ri = first; ri < systems.length; ri++) {
        const top = rowTop + ri * ROW_HEIGHT - camera;
        if (top >= HEIGHT) break;
        const row = rows.get(ri);
        if (!row) continue;
        const drawHeight = row.viewHeight * SCALE;
        painter.drawImage(row.image, LEFT, top, SCORE_WIDTH, drawHeight);
        if (ri !== activeRow) continue;
        const index = system.findIndex(({ startBar, endBar }) => barIndex >= startBar && barIndex <= endBar);
        const x = scoreCursorX(system[index], row.metrics[index], barIndex, cellIndex + cellFraction);
        painter.fillStyle = `rgba(${SCORE_CURSOR_RGB}, 0.5)`;
        painter.fillRect(LEFT + x * SCALE - CURSOR_WIDTH / 2, top, CURSOR_WIDTH, drawHeight);
      }
    };

    paint(startGridSec);
    video = canvas.captureStream(60);
    const stream = new MediaStream([...video.getVideoTracks(), ...audio.stream.getAudioTracks()]);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 192_000 });
    const chunks: Blob[] = [];
    const stop = () => {
      cancelAnimationFrame(frame);
      if (recorder.state !== "inactive") recorder.stop();
      engine.stop();
    };
    const result = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || mimeType }));
      recorder.onerror = () => reject(new Error("Video recorder failed"));
    }).finally(() => {
      signal.removeEventListener("abort", stop);
      dispose();
    });

    const tick = () => {
      const now = engine.getGridTime();
      if (now === undefined || now >= starts[song.total]) return;
      paint(now);
      frame = requestAnimationFrame(tick);
    };
    let next = initialEnd;
    const warmNext = () => {
      if (recorder.state !== "inactive" && !signal.aborted && next < systems.length) {
        void prepare(next++).then(() => requestAnimationFrame(warmNext), stop);
      }
    };
    await engine.start(song, position.bar, position.cell, () => {}, null, {
      backingStem: stem,
      requireBacking: true,
      beforeStart: () => {
        signal.throwIfAborted();
        if (context.state === "suspended") void context.resume().catch(() => {});
        recorder.start(1000);
        signal.addEventListener("abort", stop, { once: true });
      },
      onEnd: stop,
    });
    frame = requestAnimationFrame(tick);
    requestAnimationFrame(warmNext);
    return { stop, result };
  } catch (error) {
    dispose();
    throw error;
  }
}
