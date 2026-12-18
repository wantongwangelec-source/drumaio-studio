(function installOmrStudioTimeline(root) {
  "use strict";

  const DEFAULT_CELLS_PER_BAR = 16;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function computeBarStarts(barBpms, beatsPerBar = 4) {
    const beats = Math.max(1, finiteNumber(beatsPerBar, 4));
    const starts = [0];
    for (const rawBpm of barBpms || []) {
      const bpm = Math.max(1, finiteNumber(rawBpm, 120));
      starts.push(starts[starts.length - 1] + (beats * 60) / bpm);
    }
    return starts;
  }

  function locateCell(starts, time, cellsPerBar = DEFAULT_CELLS_PER_BAR) {
    const cells = Math.max(1, Math.trunc(finiteNumber(cellsPerBar, 16)));
    if (!Array.isArray(starts) || starts.length < 2) {
      return { bar: 1, cell: 0, barFraction: 0, cellFraction: 0, time: 0 };
    }
    const lastBarIndex = starts.length - 2;
    const total = Math.max(0, finiteNumber(starts.at(-1), 0));
    const clampedTime = clamp(finiteNumber(time, 0), 0, total);
    let barIndex = 0;
    while (
      barIndex < lastBarIndex &&
      finiteNumber(starts[barIndex + 1], total) <= clampedTime
    ) {
      barIndex += 1;
    }
    const barStart = finiteNumber(starts[barIndex], 0);
    const barEnd = finiteNumber(starts[barIndex + 1], barStart);
    const duration = Math.max(Number.EPSILON, barEnd - barStart);
    const barFraction = clamp((clampedTime - barStart) / duration, 0, 1);
    const rawCell = barFraction * cells;
    const cell = Math.min(cells - 1, Math.floor(rawCell));
    const cellFraction = barFraction >= 1 ? 1 : rawCell - cell;
    return {
      bar: barIndex + 1,
      cell,
      barFraction,
      cellFraction,
      time: clampedTime,
    };
  }

  function timeForCell(starts, bar, cell, cellsPerBar = DEFAULT_CELLS_PER_BAR) {
    if (!Array.isArray(starts) || starts.length < 2) return 0;
    const cells = Math.max(1, Math.trunc(finiteNumber(cellsPerBar, 16)));
    const totalBars = starts.length - 1;
    const requestedBar = Math.trunc(finiteNumber(bar, 1));
    if (requestedBar > totalBars) return finiteNumber(starts.at(-1), 0);
    const barNumber = clamp(requestedBar, 1, totalBars);
    const cellIndex = clamp(Math.trunc(finiteNumber(cell, 0)), 0, cells - 1);
    const start = finiteNumber(starts[barNumber - 1], 0);
    const end = finiteNumber(starts[barNumber], start);
    return start + ((end - start) * cellIndex) / cells;
  }

  function barLoopRange(starts, bar) {
    if (!Array.isArray(starts) || starts.length < 2) {
      return { bar: 1, start: 0, end: 0, duration: 0 };
    }
    const totalBars = starts.length - 1;
    const barNumber = clamp(Math.trunc(finiteNumber(bar, 1)), 1, totalBars);
    const start = finiteNumber(starts[barNumber - 1], 0);
    const end = Math.max(start, finiteNumber(starts[barNumber], start));
    return { bar: barNumber, start, end, duration: end - start };
  }

  function loopTime(range, elapsed) {
    const start = finiteNumber(range?.start, 0);
    const duration = Math.max(0, finiteNumber(range?.duration, 0));
    if (!duration) return start;
    const passed = Math.max(0, finiteNumber(elapsed, 0));
    return start + (passed % duration);
  }

  function cellFromPointerX(
    clientX,
    gridLeft,
    gridWidth,
    cellsPerBar = DEFAULT_CELLS_PER_BAR,
  ) {
    const cells = Math.max(1, Math.trunc(finiteNumber(cellsPerBar, 16)));
    const width = Math.max(Number.EPSILON, finiteNumber(gridWidth, 0));
    const ratio = clamp(
      (finiteNumber(clientX, gridLeft) - finiteNumber(gridLeft, 0)) / width,
      0,
      1,
    );
    return Math.min(cells - 1, Math.floor(ratio * cells));
  }

  function stepCellToward(current, target, maxStep = 1) {
    const from = Math.trunc(finiteNumber(current, 0));
    const to = Math.trunc(finiteNumber(target, from));
    const step = Math.max(1, Math.trunc(finiteNumber(maxStep, 1)));
    if (from === to) return from;
    return from + Math.sign(to - from) * Math.min(step, Math.abs(to - from));
  }

  function audioScheduleForGridTime(gridTime, offsetSec) {
    const audioPosition =
      finiteNumber(gridTime, 0) + finiteNumber(offsetSec, 0);
    return audioPosition >= 0
      ? { delay: 0, seek: audioPosition }
      : { delay: -audioPosition, seek: 0 };
  }

  const VOLUME_PRESETS = [30, 50, 80, 100];

  function nextVolumePreset(value) {
    const current = clamp(finiteNumber(value, 0), 0, 100);
    for (const preset of VOLUME_PRESETS) {
      if (current < preset) return preset;
    }
    return 0;
  }

  function gainForDecibels(decibels) {
    return 10 ** (finiteNumber(decibels, 0) / 20);
  }

  function playableStemLabels(order, activeLabels, availableLabels) {
    const active = new Set(activeLabels || []);
    const available = new Set(availableLabels || []);
    return (order || []).filter(
      (label) => active.has(label) && available.has(label),
    );
  }

  function playbackLayers(mode) {
    if (mode === "performance-original") {
      return { bgm: true, drums: true, stems: false };
    }
    if (mode === "performance-stems") {
      return { bgm: false, drums: true, stems: true };
    }
    if (mode === "sep") return { bgm: false, drums: false, stems: true };
    if (mode === "stems") return { bgm: false, drums: false, stems: true };
    if (mode === "bgm") return { bgm: true, drums: false, stems: false };
    if (mode === "drums") return { bgm: false, drums: true, stems: false };
    return { bgm: true, drums: true, stems: true };
  }

  root.OmrStudioTimeline = Object.freeze({
    DEFAULT_CELLS_PER_BAR,
    audioScheduleForGridTime,
    barLoopRange,
    cellFromPointerX,
    computeBarStarts,
    gainForDecibels,
    locateCell,
    loopTime,
    nextVolumePreset,
    playbackLayers,
    playableStemLabels,
    stepCellToward,
    timeForCell,
  });
})(globalThis);
