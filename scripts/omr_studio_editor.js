(function installOmrStudioEditor(root) {
  "use strict";

  function uploadKindOf(filename) {
    const ext =
      String(filename || "")
        .match(/\.([^.]+)$/)?.[1]
        .toLowerCase() || "";
    if (
      [
        "mid",
        "midi",
        "musicxml",
        "xml",
        "mxl",
        "gp3",
        "gp4",
        "gp5",
        "gpx",
        "gp",
        "gp6",
        "zip", "dmo", "json", "gtp", "gp7", "gp8",
      ].includes(ext)
    )
      return "score";
    if (
      [
        "mp3",
        "wav",
        "m4a",
        "aac",
        "flac",
        "ogg",
        "opus",
        "mp4",
        "mov",
        "mkv",
        "webm",
      ].includes(ext)
    )
      return "media";
    return "unsupported";
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function normalizeSelection(selection, dimensions) {
    const bars = Math.max(1, Number(dimensions?.bars) || 1);
    const drums = Math.max(1, Number(dimensions?.drums) || 1);
    const cells = Math.max(1, Number(dimensions?.cells) || 16);
    return {
      bar: clamp(Math.trunc(Number(selection?.bar) || 1), 1, bars),
      drum: clamp(Math.trunc(Number(selection?.drum) || 0), 0, drums - 1),
      cell: clamp(Math.trunc(Number(selection?.cell) || 0), 0, cells - 1),
    };
  }

  function moveSelection(selection, direction, dimensions) {
    const next = normalizeSelection(selection, dimensions);
    const bars = Math.max(1, Number(dimensions?.bars) || 1);
    const drums = Math.max(1, Number(dimensions?.drums) || 1);
    const cells = Math.max(1, Number(dimensions?.cells) || 16);
    if (direction === "up") next.drum = Math.max(0, next.drum - 1);
    if (direction === "down") next.drum = Math.min(drums - 1, next.drum + 1);
    if (direction === "left") {
      if (next.cell > 0) next.cell -= 1;
      else if (next.bar > 1) {
        next.bar -= 1;
        next.cell = cells - 1;
      }
    }
    if (direction === "right") {
      if (next.cell < cells - 1) next.cell += 1;
      else if (next.bar < bars) {
        next.bar += 1;
        next.cell = 0;
      }
    }
    return next;
  }

  function stateForShortcut(key, currentState) {
    const current = clamp(Math.trunc(Number(currentState) || 0), 0, 13);
    const normalized = String(key || "").toLowerCase();
    if (normalized === " " || normalized === "enter" || normalized === "x") {
      return current === 0 ? 1 : 0;
    }
    if (
      normalized === "delete" ||
      normalized === "backspace" ||
      normalized === "0"
    ) {
      return 0;
    }
    if (/^[1-9]$/.test(normalized)) return Number(normalized);
    if (normalized === "g") {
      // G flips the ghost attribute on 32nd-note states (4/5/6 <-> 7/8/9);
      // plain states keep the legacy "set ghost" behavior.
      if (current >= 4 && current <= 6) return current + 3;
      if (current >= 7 && current <= 9) return current - 3;
      return 2;
    }
    if (normalized === "f") return 3;
    if (normalized === "a") {
      if (current === 10) return 1;
      if (current >= 11 && current <= 13) return current - 7;
      if (current === 4 || current === 7) return 11;
      if (current === 5 || current === 8) return 12;
      if (current === 6 || current === 9) return 13;
      return 10;
    }
    return null;
  }

  // Double-click cycles through ghost-preserving 32nd-note rings:
  // plain 1→4→5→6→1 (grace enters plain) and ghost 2→7→8→9→2.
  function nextDoubleClickState(state) {
    const s = clamp(Math.trunc(Number(state) || 0), 0, 13);
    if (s === 0) return 1;
    if (s === 1 || s === 3) return 4;
    if (s === 4) return 5;
    if (s === 5) return 6;
    if (s === 6) return 1;
    if (s === 2) return 7;
    if (s === 7) return 8;
    if (s === 8) return 9;
    if (s === 9) return 2;
    if (s === 10) return 11;
    if (s === 11) return 12;
    if (s === 12) return 13;
    return 10;
  }

  // Long-press cycles the note kind inside each ring:
  // plain 1→2→3→10→14→1 (14=滚奏), ghost-32nd 7→8→9→7;
  // plain 32nds / empty are no-ops.
  function nextLongPressState(state) {
    const s = clamp(Math.trunc(Number(state) || 0), 0, 14);
    if (s === 1) return 2;
    if (s === 2) return 3;
    if (s === 3) return 10;
    if (s === 10) return 14;
    if (s === 14) return 1;
    if (s >= 4 && s <= 6) return s + 3;
    if (s >= 7 && s <= 9) return s + 4;
    if (s >= 11 && s <= 13) return s - 7;
    return null;
  }

  function volumeMultiplierForCellState(state) {
    const normalized = clamp(Math.trunc(Number(state) || 0), 0, 14);
    if (normalized === 2 || (normalized >= 7 && normalized <= 9)) return 0.3;
    if (normalized >= 10 && normalized <= 13) return 1.2;
    return 1;
  }

  // 滚奏跨度：从起点格到同行（本小节 16 格内）下一个击打（不含）或
  // 小节末，最少 1 格，最多 4 格（1 拍）——与记谱时值一致（timeline 的
  // 1/4 小节上限），密击只填满"音符时值"而不是整小节
  function rollSpanInBar(row, cell) {
    let end = cell + 1;
    while (end < (row?.length || 16) && !(row && row[end])) end += 1;
    return Math.min(4, Math.max(1, end - cell));
  }

  function volumeMultiplierForTupletKind(kind) {
    const normalized = Math.trunc(Number(kind) || 0);
    if (normalized === 2) return 0.3;
    if (normalized === 3) return 1.2;
    return 1;
  }

  // ---- dynamics ranges（圈选力度渐变：渐强 cresc / 渐弱 dim）----
  // 区间以全局 16 分格位扁平存储（可跨小节）。范围内击打按位置线性
  // 缩放力度：首格 0.1、末格 1.2（dim 反向），叠加在 normal/ghost/accent
  // 倍率之上。
  const DYNAMICS_RAMP = { min: 0.1, max: 1.2 };

  function validDynamicsEntry(entry) {
    if (!entry || typeof entry !== "object") return null;
    const start = Math.max(0, Math.trunc(Number(entry.start) || 0));
    const len = Math.max(1, Math.trunc(Number(entry.len) || 0));
    if (entry.mode !== "cresc" && entry.mode !== "dim") return null;
    const rows = Array.isArray(entry.rows)
      ? [...new Set(entry.rows.filter((d) => typeof d === "string"))]
      : null;
    if (rows && !rows.length) return null;
    return { start, len, mode: entry.mode, ...(rows ? { rows } : {}) };
  }

  function normalizeDynamicsList(list) {
    const out = [];
    for (const entry of Array.isArray(list) ? list : []) {
      const v = validDynamicsEntry(entry);
      if (v) out.push(v);
    }
    out.sort((a, b) => a.start - b.start);
    return out;
  }

  function dynamicsRowsKey(rows) {
    return Array.isArray(rows) && rows.length
      ? [...rows].sort().join("|")
      : "*";
  }

  // 循环全局 [start, start+len) 上的力度渐变：无 → 渐强 → 渐弱 → 无
  // （移除）。rows = 圈选的鼓行（缺省全部行）；范围重叠且行相交的旧
  // 条目被替换。totalSubs 用于钳制（bars × 16）。
  function cycleDynamicsList(existing, start, len, rows, totalSubs) {
    const list = normalizeDynamicsList(existing);
    const limit = Math.max(1, Math.trunc(Number(totalSubs) || 1));
    const from = clamp(Math.trunc(Number(start)), 0, limit - 1);
    const safeLen = clamp(Math.trunc(Number(len)), 1, limit - from);
    const key = dynamicsRowsKey(rows);
    const same = list.find(
      (e) =>
        e.start === from &&
        e.len === safeLen &&
        dynamicsRowsKey(e.rows) === key,
    );
    if (same) {
      if (same.mode === "cresc") {
        return {
          mode: "dim",
          list: list.map((e) => (e === same ? { ...same, mode: "dim" } : e)),
        };
      }
      return { mode: null, list: list.filter((e) => e !== same) };
    }
    const end = from + safeLen;
    const kept = list.filter((e) => {
      const overlaps = e.start < end && e.start + e.len > from;
      if (!overlaps) return true;
      const er = Array.isArray(e.rows) ? e.rows : null;
      const nr = Array.isArray(rows) && rows.length ? rows : null;
      const intersect = !er || !nr || er.some((d) => nr.includes(d));
      return !intersect;
    });
    const entry = { start: from, len: safeLen, mode: "cresc" };
    if (Array.isArray(rows) && rows.length) entry.rows = [...rows];
    return { mode: "cresc", list: [...kept, entry] };
  }

  // 全局位置 cellPos（可为连音 slot 的分数格位）在渐变范围内的力度因子
  function dynamicsFactorAt(existing, cellPos, drum) {
    for (const e of normalizeDynamicsList(existing)) {
      if (cellPos < e.start || cellPos >= e.start + e.len) continue;
      if (Array.isArray(e.rows) && !e.rows.includes(drum)) continue;
      const span = e.len - 1;
      const t = span > 0 ? (cellPos - e.start) / span : 1;
      return e.mode === "cresc"
        ? DYNAMICS_RAMP.min + (DYNAMICS_RAMP.max - DYNAMICS_RAMP.min) * t
        : DYNAMICS_RAMP.max - (DYNAMICS_RAMP.max - DYNAMICS_RAMP.min) * t;
    }
    return 1;
  }

  function createHistory(limit = 200) {
    const max = Math.max(1, Math.trunc(Number(limit) || 200));
    const undoStack = [];
    const redoStack = [];
    return {
      push(command) {
        if (!command || command.before === command.after) return false;
        undoStack.push(command);
        if (undoStack.length > max) undoStack.shift();
        redoStack.length = 0;
        return true;
      },
      undo() {
        const command = undoStack.pop() || null;
        if (command) redoStack.push(command);
        return command;
      },
      redo() {
        const command = redoStack.pop() || null;
        if (command) undoStack.push(command);
        return command;
      },
      clear() {
        undoStack.length = 0;
        redoStack.length = 0;
      },
      get canUndo() {
        return undoStack.length > 0;
      },
      get canRedo() {
        return redoStack.length > 0;
      },
    };
  }

  function offsetFromDrag(
    startOffsetMs,
    deltaX,
    pixelsPerSecond,
    fine = false,
  ) {
    const scale = Math.max(1, Number(pixelsPerSecond) || 100);
    const raw = Number(startOffsetMs || 0) + (Number(deltaX) / scale) * 1000;
    const step = fine ? 1 : 10;
    return Math.round(raw / step) * step;
  }

  function offsetToPixels(offsetMs, pixelsPerSecond) {
    const scale = Math.max(1, Number(pixelsPerSecond) || 100);
    return (Number(offsetMs || 0) / 1000) * scale;
  }

  function groupScorePages(
    bars,
    barsPerSystem = 4,
    systemsPerPage = 6,
    firstPageSystems = systemsPerPage,
    breaks,
  ) {
    const perSystem = Math.max(1, Math.trunc(Number(barsPerSystem) || 4));
    const perPage = Math.max(1, Math.trunc(Number(systemsPerPage) || 6));
    const firstPage = Math.max(
      1,
      Math.trunc(Number(firstPageSystems) || perPage),
    );
    const systems = packBarsByUnits(
      Array.isArray(bars) ? bars : [],
      perSystem,
      breaks,
    );
    const pages = [];
    for (let index = 0; index < systems.length; ) {
      // page 1 carries the score header (title/subtitle/tempo), so it fits
      // fewer systems than the headerless pages that follow
      const take = pages.length === 0 ? firstPage : perPage;
      pages.push(systems.slice(index, index + take));
      index += take;
    }
    return pages;
  }

  function pdfPageLayout(orientation = "landscape") {
    if (orientation === "portrait") {
      return {
        orientation: "portrait",
        barsPerSystem: 4,
        systemsPerPage: 11,
        firstPageSystems: 10,
        pageWidthMm: 210,
        pageHeightMm: 297,
      };
    }
    return {
      orientation: "landscape",
      barsPerSystem: 4,
      systemsPerPage: 6,
      firstPageSystems: 5,
      pageWidthMm: 297,
      pageHeightMm: 210,
    };
  }

  function scoreSystemWindow(totalBars, bar, barsPerSystem = 4) {
    const total = Math.max(1, Math.trunc(Number(totalBars) || 1));
    const perSystem = Math.max(1, Math.trunc(Number(barsPerSystem) || 4));
    const current = clamp(Math.trunc(Number(bar) || 1), 1, total);
    const startBar = Math.floor((current - 1) / perSystem) * perSystem + 1;
    const endBar = Math.min(total, startBar + perSystem - 1);
    const nextStartBar = endBar < total ? endBar + 1 : null;
    return { startBar, endBar, nextStartBar };
  }

  function scoreSystemRanges(
    totalBars,
    barsPerSystem = 4,
    openingSystemBars = barsPerSystem,
  ) {
    const total = Math.max(0, Math.trunc(Number(totalBars) || 0));
    const perSystem = Math.max(1, Math.trunc(Number(barsPerSystem) || 4));
    const openingBars = Math.max(
      1,
      Math.trunc(Number(openingSystemBars) || perSystem),
    );
    const ranges = [];
    if (total === 0) return ranges;
    const openingEnd = Math.min(total, openingBars);
    ranges.push({ startBar: 1, endBar: openingEnd });
    for (
      let startBar = openingEnd + 1;
      startBar <= total;
      startBar += perSystem
    ) {
      ranges.push({
        startBar,
        endBar: Math.min(total, startBar + perSystem - 1),
      });
    }
    return ranges;
  }

  function isPerformanceBarEmpty(bar) {
    const grid = Array.isArray(bar?.grid) ? bar.grid : [];
    return grid.every(
      (row) => !Array.isArray(row) || row.every((cell) => !Number(cell)),
    );
  }

  // Grid states 4/5/6 are the 32nd-note cells (double / first half / second
  // half). A bar carrying any of them needs double horizontal space so its
  // 32 events don't cram together — it renders 2 units wide.
  const THIRTY_SECOND_STATES = new Set([4, 5, 6]);

  function barWidthUnits(bar) {
    const grid = Array.isArray(bar?.grid) ? bar.grid : [];
    return grid.some(
      (row) =>
        Array.isArray(row) &&
        row.some((cell) => THIRTY_SECOND_STATES.has(Number(cell))),
    )
      ? 2
      : 1;
  }

  function performanceDisplayBars(bars) {
    const source = Array.isArray(bars) ? bars : [];
    let leadingEmptyBars = 0;
    while (
      leadingEmptyBars < source.length &&
      isPerformanceBarEmpty(source[leadingEmptyBars])
    ) {
      leadingEmptyBars += 1;
    }
    const decorate = (bar, index) => {
      const barNumber = Math.max(1, Math.trunc(Number(bar?.bar) || index + 1));
      return {
        ...bar,
        bar: barNumber,
        startBar: barNumber,
        endBar: barNumber,
        coveredBars: 1,
        widthUnits: barWidthUnits(bar),
      };
    };
    if (leadingEmptyBars <= 1) return source.map(decorate);
    const collapsedStart = Math.max(1, Math.trunc(Number(source[0]?.bar) || 1));
    const collapsedEnd = Math.max(
      collapsedStart,
      Math.trunc(Number(source[leadingEmptyBars - 1]?.bar) || leadingEmptyBars),
    );
    return [
      {
        ...source[0],
        bar: collapsedStart,
        startBar: collapsedStart,
        endBar: collapsedEnd,
        coveredBars: collapsedEnd - collapsedStart + 1,
        widthUnits: 1,
        collapsedEmpty: true,
      },
      ...source
        .slice(leadingEmptyBars)
        .map((bar, index) => decorate(bar, leadingEmptyBars + index)),
    ];
  }

  // Pack display bars into systems by WIDTH UNITS (a 32nd-note bar counts
  // double), not by bar count — uniform bars pack exactly as before.
  // `breaksBefore` = bar numbers that must START a system (manual score
  // segmentation): packing never continues across such a bar.
  function packBarsByUnits(source, unitsPerSystem, breaksBefore) {
    const breaks = new Set(
      (Array.isArray(breaksBefore) ? breaksBefore : []).map((b) =>
        Math.trunc(Number(b)),
      ),
    );
    const systems = [];
    let current = [];
    let units = 0;
    for (const bar of source) {
      const w = Math.max(1, Math.trunc(Number(bar?.widthUnits) || 1));
      const startBar = Math.trunc(Number(bar?.startBar || bar?.bar) || 0);
      const forcedBreak = current.length > 0 && breaks.has(startBar);
      if ((units + w > unitsPerSystem || forcedBreak) && current.length) {
        systems.push(current);
        current = [];
        units = 0;
      }
      current.push(bar);
      units += w;
    }
    if (current.length) systems.push(current);
    return systems;
  }

  function groupPerformanceSystems(displayBars, barsPerSystem = 4, breaks) {
    const source = Array.isArray(displayBars) ? displayBars : [];
    const perSystem = Math.max(1, Math.trunc(Number(barsPerSystem) || 4));
    return packBarsByUnits(source, perSystem, breaks);
  }

  function scoreSystemWidthPercent(naturalWidth, fullSystemWidth) {
    const full = Math.max(1, Number(fullSystemWidth) || 1);
    const natural = Math.max(1, Number(naturalWidth) || 1);
    return clamp((natural / full) * 100, 0, 100);
  }

  function scoreScrollTarget(rowTop, rowHeight, rowProgress, viewportHeight) {
    const progress = clamp(Number(rowProgress) || 0, 0, 1);
    const target =
      Number(rowTop || 0) +
      Math.max(0, Number(rowHeight) || 0) * progress -
      Math.max(0, Number(viewportHeight) || 0) * 0.5;
    return Math.max(0, target);
  }

  function scoreCursorFraction(
    bar,
    cell,
    cellProgress,
    systemStartBar,
    barsInSystem,
    cellsPerBar = 16,
  ) {
    const bars = Math.max(1, Math.trunc(Number(barsInSystem) || 1));
    const cells = Math.max(1, Math.trunc(Number(cellsPerBar) || 16));
    const barOffset = clamp(
      Math.trunc(Number(bar) || systemStartBar) - Number(systemStartBar || 1),
      0,
      bars - 1,
    );
    const cellOffset = clamp(Number(cell) || 0, 0, cells - 1);
    const progress = clamp(Number(cellProgress) || 0, 0, 1);
    return clamp(
      (barOffset * cells + cellOffset + progress) / (bars * cells),
      0,
      1,
    );
  }

  function scoreLayoutOptions(options) {
    return {
      cellsPerBar: Math.max(1, Math.trunc(Number(options?.cellsPerBar) || 16)),
      cellWidth: Math.max(1, Number(options?.cellWidth) || 17),
      barPadding: Math.max(0, Number(options?.barPadding) || 12),
      leftInset: Math.max(0, Number(options?.leftInset) || 38),
      rightInset: Math.max(0, Number(options?.rightInset) || 22),
    };
  }

  function scoreCursorVisualFraction(
    bar,
    cell,
    cellProgress,
    systemStartBar,
    barsInSystem,
    options,
  ) {
    const layout = scoreLayoutOptions(options);
    const bars = Math.max(1, Math.trunc(Number(barsInSystem) || 1));
    const barOffset = clamp(
      Math.trunc(Number(bar) || systemStartBar) - Number(systemStartBar || 1),
      0,
      bars - 1,
    );
    const contentWidth = layout.cellsPerBar * layout.cellWidth;
    const barWidth = contentWidth + layout.barPadding * 2;
    const totalWidth = layout.leftInset + bars * barWidth + layout.rightInset;
    const cellPosition = clamp(
      Number(cell || 0) + clamp(Number(cellProgress) || 0, 0, 1),
      0,
      layout.cellsPerBar,
    );
    const x =
      layout.leftInset +
      barOffset * barWidth +
      layout.barPadding +
      (cellPosition / layout.cellsPerBar) * contentWidth;
    return clamp(x / Math.max(1, totalWidth), 0, 1);
  }

  function scorePointerCell(
    visualFraction,
    systemStartBar,
    barsInSystem,
    options,
  ) {
    const layout = scoreLayoutOptions(options);
    const bars = Math.max(1, Math.trunc(Number(barsInSystem) || 1));
    const contentWidth = layout.cellsPerBar * layout.cellWidth;
    const barWidth = contentWidth + layout.barPadding * 2;
    const totalWidth = layout.leftInset + bars * barWidth + layout.rightInset;
    const x = clamp(Number(visualFraction) || 0, 0, 0.999999) * totalWidth;
    const systemX = x - layout.leftInset;
    const barOffset = clamp(Math.floor(systemX / barWidth), 0, bars - 1);
    const barX = systemX - barOffset * barWidth - layout.barPadding;
    const cellFraction = clamp(barX / Math.max(1, contentWidth), 0, 0.999999);
    return {
      bar: Number(systemStartBar || 1) + barOffset,
      cell: Math.floor(cellFraction * layout.cellsPerBar),
    };
  }

  // Per-slot widths: a 32nd-note bar spans widthUnits unit-bar widths.
  // Returns { starts, widths, contentWidths, totalWidth } in layout units.
  function slotWidths(slots, layout) {
    const unitContent = layout.cellsPerBar * layout.cellWidth;
    const widths = slots.map((slot) => {
      const units = Math.max(1, Math.trunc(Number(slot?.widthUnits) || 1));
      return units * unitContent + layout.barPadding * 2;
    });
    const starts = [];
    let x = layout.leftInset;
    slots.forEach((_, i) => {
      starts.push(x);
      x += widths[i];
    });
    return {
      starts,
      widths,
      contentWidths: slots.map(
        (slot) =>
          Math.max(1, Math.trunc(Number(slot?.widthUnits) || 1)) * unitContent,
      ),
      totalWidth: x + layout.rightInset,
    };
  }

  function scoreDisplayCursorFraction(
    bar,
    cell,
    cellProgress,
    displayBars,
    options,
  ) {
    const layout = scoreLayoutOptions(options);
    const slots = Array.isArray(displayBars) ? displayBars : [];
    if (!slots.length) return 0;
    const realBar = Math.max(1, Math.trunc(Number(bar) || 1));
    let slotIndex = slots.findIndex(
      (slot) =>
        realBar >= Number(slot.startBar || slot.bar || 1) &&
        realBar <= Number(slot.endBar || slot.bar || 1),
    );
    if (slotIndex < 0)
      slotIndex = realBar < Number(slots[0].startBar) ? 0 : slots.length - 1;
    const slot = slots[slotIndex];
    const startBar = Number(slot.startBar || slot.bar || realBar);
    const coveredBars = Math.max(
      1,
      Math.trunc(
        Number(slot.coveredBars) || Number(slot.endBar) - startBar + 1,
      ),
    );
    const cells = layout.cellsPerBar;
    const totalCells = coveredBars * cells;
    const localCell = clamp(
      (realBar - startBar) * cells + Math.trunc(Number(cell) || 0),
      0,
      totalCells - 1,
    );
    const geo = slotWidths(slots, layout);
    const slotContentWidth = geo.contentWidths[slotIndex];
    const currentX =
      geo.starts[slotIndex] +
      layout.barPadding +
      ((localCell + 0.5) / totalCells) * slotContentWidth;
    let nextX;
    if (localCell < totalCells - 1) {
      nextX = currentX + slotContentWidth / totalCells;
    } else if (slotIndex < slots.length - 1) {
      const nextSlot = slots[slotIndex + 1];
      const nextCoveredBars = Math.max(
        1,
        Math.trunc(Number(nextSlot.coveredBars) || 1),
      );
      nextX =
        geo.starts[slotIndex + 1] +
        layout.barPadding +
        geo.contentWidths[slotIndex + 1] / (nextCoveredBars * cells * 2);
    } else {
      nextX = currentX + slotContentWidth / (totalCells * 2);
    }
    const progress = clamp(Number(cellProgress) || 0, 0, 1);
    return clamp(
      (currentX + (nextX - currentX) * progress) / Math.max(1, geo.totalWidth),
      0,
      1,
    );
  }

  function scoreDisplayPointerCell(visualFraction, displayBars, options) {
    const layout = scoreLayoutOptions(options);
    const slots = Array.isArray(displayBars) ? displayBars : [];
    if (!slots.length) return { bar: 1, cell: 0 };
    const geo = slotWidths(slots, layout);
    const x = clamp(Number(visualFraction) || 0, 0, 0.999999) * geo.totalWidth;
    let slotIndex = 0;
    for (let i = slots.length - 1; i >= 0; i--) {
      if (x >= geo.starts[i]) {
        slotIndex = i;
        break;
      }
    }
    const slot = slots[slotIndex];
    const coveredBars = Math.max(1, Math.trunc(Number(slot.coveredBars) || 1));
    const slotX = x - geo.starts[slotIndex] - layout.barPadding;
    const cellFraction = clamp(
      slotX / Math.max(1, geo.contentWidths[slotIndex]),
      0,
      0.999999,
    );
    const virtualCell = Math.floor(
      cellFraction * coveredBars * layout.cellsPerBar,
    );
    return {
      bar:
        Number(slot.startBar || slot.bar || 1) +
        Math.floor(virtualCell / layout.cellsPerBar),
      cell: virtualCell % layout.cellsPerBar,
    };
  }

  function interpolateNaturalAnchorsX(anchors, u32) {
    if (!Array.isArray(anchors) || !anchors.length) return 0;
    const u = Number(u32) || 0;
    if (u <= anchors[0].u32) return anchors[0].x;
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (u <= b.u32) {
        const span = Math.max(1e-9, b.u32 - a.u32);
        const t = (u - a.u32) / span;
        return a.x + t * (b.x - a.x);
      }
    }
    return anchors[anchors.length - 1].x;
  }

  function invertNaturalAnchorsU32(anchors, x, maxU32) {
    if (!Array.isArray(anchors) || !anchors.length) return 0;
    const px = Number(x) || 0;
    if (px <= anchors[0].x) return anchors[0].u32;
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (px <= b.x) {
        const span = Math.max(1e-9, b.x - a.x);
        const t = (px - a.x) / span;
        return a.u32 + t * (b.u32 - a.u32);
      }
    }
    return maxU32;
  }

  function scoreNaturalCursorFraction(
    bar,
    cell,
    cellProgress,
    spacingMap,
    cellsPerBar = 16,
  ) {
    const slots = Array.isArray(spacingMap?.bars) ? spacingMap.bars : [];
    if (!slots.length) return 0;
    const cells = Math.max(1, Math.trunc(Number(cellsPerBar) || 16));
    const maxU32 = cells * 2;
    const realBar = Math.max(1, Math.trunc(Number(bar) || 1));
    let slotIndex = slots.findIndex(
      (s) =>
        realBar >= Number(s.startBar || 1) && realBar <= Number(s.endBar || 1),
    );
    if (slotIndex < 0) {
      slotIndex = realBar < Number(slots[0].startBar) ? 0 : slots.length - 1;
    }
    const slot = slots[slotIndex];
    const startBar = Number(slot.startBar || 1);
    const coveredBars = Math.max(
      1,
      Math.trunc(Number(slot.coveredBars) || Number(slot.endBar) - startBar + 1),
    );
    const progress = clamp(Number(cellProgress) || 0, 0, 1);
    const cellPos = clamp(Number(cell) || 0, 0, cells - 1) + progress;
    const u32 =
      coveredBars > 1
        ? (((realBar - startBar) * cells + cellPos) / (coveredBars * cells)) *
          maxU32
        : cellPos * 2;
    const x = slot.contentStartX + interpolateNaturalAnchorsX(slot.anchors, u32);
    return clamp(x / Math.max(1, Number(spacingMap.totalWidth) || 1), 0, 1);
  }

  function scoreNaturalPointerCell(
    visualFraction,
    spacingMap,
    cellsPerBar = 16,
  ) {
    const slots = Array.isArray(spacingMap?.bars) ? spacingMap.bars : [];
    if (!slots.length) return { bar: 1, cell: 0 };
    const cells = Math.max(1, Math.trunc(Number(cellsPerBar) || 16));
    const maxU32 = cells * 2;
    const px =
      clamp(Number(visualFraction) || 0, 0, 0.999999) *
      Math.max(1, Number(spacingMap.totalWidth) || 1);
    let slotIndex = 0;
    for (let i = slots.length - 1; i >= 0; i--) {
      if (px >= Number(slots[i].barStartX || 0)) {
        slotIndex = i;
        break;
      }
    }
    const slot = slots[slotIndex];
    const coveredBars = Math.max(1, Math.trunc(Number(slot.coveredBars) || 1));
    const localX = px - Number(slot.contentStartX || 0);
    const u32 = invertNaturalAnchorsU32(slot.anchors, localX, maxU32);
    const barFrac = clamp(u32 / maxU32, 0, 0.999999);
    const virtualCell = Math.floor(barFrac * coveredBars * cells);
    return {
      bar:
        Number(slot.startBar || 1) + Math.floor(virtualCell / cells),
      cell: virtualCell % cells,
    };
  }

  // Tuplet overlays span an arbitrary cell range of the bar: {start:
  // 0-based cell, len: covered cells}. Legacy whole-beat overlays ({beat:
  // n}) resolve to start=(beat-1)*4, len=4 so old saves keep working.
  function tupletRangeOf(tup, cellsPerBar = 16) {
    const startRaw = Number(tup?.start);
    if (Number.isFinite(startRaw) && startRaw >= 0) {
      const start = clamp(Math.trunc(startRaw), 0, cellsPerBar - 1);
      const len = clamp(
        Math.trunc(Number(tup?.len) || 4),
        1,
        cellsPerBar - start,
      );
      return { start, len };
    }
    const beat = clamp(Math.trunc(Number(tup?.beat) || 1), 1, cellsPerBar / 4);
    return { start: (beat - 1) * 4, len: 4 };
  }

  // Tuplet overlays span an arbitrary cell range of the bar: {start:
  // 0-based cell, len: covered cells}. Legacy whole-beat overlays ({beat:
  // n}) resolve to start=(beat-1)*4, len=4 so old saves keep working.
  // Row scope: `rows` = list of drum names the overlay owns; absent = all
  // rows (legacy). Non-scoped rows keep their plain 16th grid cells.
  function tupletRowsOf(tup, drums) {
    const raw = Array.isArray(tup?.rows) ? tup.rows : null;
    if (!raw) return null; // all rows
    const known = new Set(drums);
    return raw.filter((d) => known.has(d));
  }

  function tupletCoversDrum(tup, drum, drums) {
    const rows = tupletRowsOf(tup, drums);
    return !rows || rows.includes(drum);
  }

  // Every playable hit of a bar at its 16th-cell offset: grid cells except
  // tuplet ranges scoped to that drum, whose overlay places each hit at
  // start+slot*len/count cells. Playback/loop/preview iterate this one
  // enumeration.
  function barHitOffsets(bar, drums, cellDur) {
    const out = [];
    const tups = (Array.isArray(bar?.tuplets) ? bar.tuplets : []).filter(
      (t) => Number(t?.count) >= 2 && Number(t?.count) <= 12,
    );
    const spans = tups.map((t) => ({
      tup: t,
      ...tupletRangeOf(t, bar?.grid?.[0]?.length || 16),
      covers: (drum) => tupletCoversDrum(t, drum, drums),
    }));
    const inTuplet = (cell, drum) =>
      spans.some(
        (s) =>
          drum != null &&
          s.covers(drum) &&
          cell >= s.start &&
          cell < s.start + s.len,
      );
    for (let di = 0; di < drums.length; di++) {
      const row = bar?.grid?.[di] || [];
      for (let cell = 0; cell < (row.length || 16); cell++) {
        if (inTuplet(cell, drums[di])) continue;
        const state = row[cell] || 0;
        if (!state) continue;
        if (state === 14) {
          // 滚奏：以 32 分间隔密击填满"音符时值"（到下一击打/小节末）
          const span = rollSpanInBar(row, cell);
          for (let k = 0; k < span * 2; k++) {
            out.push({
              drum: drums[di],
              state: 1,
              offset: (cell + k * 0.5) * cellDur,
            });
          }
          continue;
        }
        out.push({ drum: drums[di], state, offset: cell * cellDur });
      }
      for (const { tup, start, len, covers } of spans) {
        if (!covers(drums[di])) continue;
        const count = Math.max(2, Math.trunc(Number(tup.count) || 2));
        for (const h of Array.isArray(tup.hits) ? tup.hits : []) {
          const state = Number(h?.drums?.[drums[di]]) || 0;
          if (!state) continue;
          out.push({
            drum: drums[di],
            state: state === 3 ? 10 : state,
            offset:
              (start + Math.trunc(Number(h.slot)) * (len / count)) * cellDur,
          });
        }
      }
    }
    return out;
  }

  // Creating a tuplet MOVES the scoped rows' grid hits into the overlay —
  // persistence validates that a scoped row's grid is empty under the
  // range. Non-scoped rows keep their plain cells untouched. Each hit lands
  // on its nearest slot ratio; grace/32nd states degrade to plain notes (a
  // tuplet can't express them). Open/closed hi-hat keep their mutex: when
  // both land on one slot, the DRUMS-order first (Open) wins.
  function migrateRangeGridToTuplet(grid, drums, start, len, count, rows) {
    const n = clamp(Math.trunc(Number(count) || 3), 2, 12);
    const span = tupletRangeOf({ start, len }, grid?.[0]?.length || 16);
    const base = span.start;
    const spanLen = span.len;
    const scope = Array.isArray(rows) && rows.length ? new Set(rows) : null;
    const g = grid.map((row) => (Array.isArray(row) ? row.slice() : []));
    const hits = [];
    for (let di = 0; di < drums.length; di++) {
      const drum = drums[di];
      if (scope && !scope.has(drum)) continue;
      const partner =
        drum === "Hi-Hat Open"
          ? "Hi-Hat Closed"
          : drum === "Hi-Hat Closed"
            ? "Hi-Hat Open"
            : null;
      for (let c = base; c < base + spanLen; c++) {
        const st = Number(g[di]?.[c]) || 0;
        if (!st) continue;
        const slot = Math.min(n - 1, Math.round(((c - base) * n) / spanLen));
        let hit = hits.find((h) => h.slot === slot);
        if (!hit) {
          hit = { slot, drums: {} };
          hits.push(hit);
        }
        if (partner && hit.drums[partner]) continue;
        if (!hit.drums[drum]) {
          hit.drums[drum] =
            st === 2 || (st >= 7 && st <= 9) ? 2 : st >= 10 ? 3 : 1;
        }
        g[di][c] = 0;
      }
    }
    hits.sort((a, b) => a.slot - b.slot);
    return { hits, grid: g };
  }

  function pickRecordingFormat(isSupported) {
    if (typeof isSupported !== "function") return null;
    const candidates = [
      {
        mimeType: 'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
        extension: "mp4",
      },
      { mimeType: "video/mp4", extension: "mp4" },
      { mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
      { mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
      { mimeType: "video/webm", extension: "webm" },
    ];
    return candidates.find(({ mimeType }) => isSupported(mimeType)) || null;
  }

  function recordingSourceGains(source) {
    if (source === "stems") return { bgm: 0, stems: 1, drums: 1 };
    return { bgm: 1, stems: 0, drums: 1 };
  }

  // Recording mirrors the on-screen performance dialog: a virtual sheet
  // (header + all systems stacked) that a camera window pans over smoothly.
  // The layout only fixes the geometry; the caller tracks the camera.
  function performanceRecordingLayout(
    width = 1920,
    height = 1080,
    scoreAspectWidth = 1244,
    scoreAspectHeight = 130,
  ) {
    const canvasWidth = Math.max(320, Math.trunc(Number(width) || 1920));
    const canvasHeight = Math.max(180, Math.trunc(Number(height) || 1080));
    const aspectWidth = Math.max(1, Number(scoreAspectWidth) || 1244);
    const aspectHeight = Math.max(1, Number(scoreAspectHeight) || 130);
    const scoreX = Math.round(canvasWidth * 0.03);
    const scoreWidth = canvasWidth - scoreX * 2;
    const scoreHeight = (scoreWidth * aspectHeight) / aspectWidth;
    return {
      width: canvasWidth,
      height: canvasHeight,
      scoreX,
      scoreWidth,
      scoreHeight,
      // one system row on the sheet (stave + the dialog's row padding)
      rowHeight: Math.round(scoreHeight * 1.04),
      // sheet header band: generous top padding (≈200px at 1080p) above the
      // title, then subtitle + tempo/author line, before the first system
      headerHeight: Math.round(scoreWidth * 0.225),
      cursorWidth: Math.max(12, Math.round(canvasWidth / 80)),
    };
  }

  root.OmrStudioEditor = Object.freeze({
    uploadKindOf,
    barHitOffsets,
    createHistory,
    migrateRangeGridToTuplet,
    tupletRangeOf,
    tupletRowsOf,
    tupletCoversDrum,
    nextDoubleClickState,
    nextLongPressState,
    groupScorePages,
    moveSelection,
    normalizeSelection,
    offsetFromDrag,
    offsetToPixels,
    pdfPageLayout,
    performanceRecordingLayout,
    performanceDisplayBars,
    pickRecordingFormat,
    recordingSourceGains,
    groupPerformanceSystems,
    scoreDisplayCursorFraction,
    scoreDisplayPointerCell,
    scoreNaturalCursorFraction,
    scoreNaturalPointerCell,
    scoreCursorVisualFraction,
    scoreScrollTarget,
    scoreSystemWidthPercent,
    scoreCursorFraction,
    scorePointerCell,
    scoreSystemRanges,
    scoreSystemWindow,
    stateForShortcut,
    volumeMultiplierForCellState,
    volumeMultiplierForTupletKind,
    rollSpanInBar,
    cycleDynamicsList,
    dynamicsFactorAt,
    normalizeDynamicsList,
  });
})(globalThis);
