/**
 * OMR Studio — VexFlow drum-notation renderer (ported from the drummer app).
 *
 * Renders one bar's grid ([drumIndex][16], cell state 0-6) as a percussion
 * stave. Ported to plain JS from:
 *   src/utils/vexflowDurations.ts
 *   src/utils/vexflowNotation.ts   (DRUM_TO_VEXFLOW + patternToVexflowNoteEvents + buildBarTimeline)
 *   src/utils/vexflowRenderer.ts   (createStaveNote + buildBarTickables + getFixedX + beam grouping)
 *   src/components/PatternEditor/VexFlowDrumNotation.tsx (single-bar render loop)
 *
 * Exposed as window.OmrStudioNotation.renderBarNotation(container, grid, drums, opts).
 */
(function () {
  "use strict";

  // ---- cell state constants (match drummer src/types/index.ts) ----
  const CELL_OFF = 0;
  const CELL_GHOST = 2;
  const CELL_GRACE = 3;
  const CELL_DOUBLE_32 = 4;
  const CELL_FIRST_32 = 5;
  const CELL_SECOND_32 = 6;
  const CELL_GHOST_DOUBLE_32 = 7;
  const CELL_GHOST_FIRST_32 = 8;
  const CELL_GHOST_SECOND_32 = 9;
  const CELL_ACCENT = 10;
  const CELL_ACCENT_DOUBLE_32 = 11;
  const CELL_ACCENT_FIRST_32 = 12;
  const CELL_ACCENT_SECOND_32 = 13;
  const CELL_ROLL = 14;

  // ---- drum -> vexflow pitch map (vexflowNotation.ts:17-34) ----
  // China：× 符头同 crash，位置在上加一线（c/6，比 Crash 1 的 b/5 高一度）
  const DRUM_TO_VEXFLOW = {
    China: { keys: ["c/6/x"], isLowerVoice: false },
    "Crash 1": { keys: ["b/5/x"], isLowerVoice: false },
    "Crash 2": { keys: ["a/5/x"], isLowerVoice: false },
    "Hi-Hat Open": { keys: ["g/5/x"], isLowerVoice: false },
    "Hi-Hat Closed": { keys: ["g/5/x"], isLowerVoice: false },
    Ride: { keys: ["f/5/x"], isLowerVoice: false },
    "Tom 1": { keys: ["e/5"], isLowerVoice: false },
    "Tom 2": { keys: ["d/5"], isLowerVoice: false },
    Snare: { keys: ["c/5"], isLowerVoice: false },
    "Tom 3": { keys: ["a/4"], isLowerVoice: false },
    Kick: { keys: ["f/4"], isLowerVoice: true },
  };

  // ---- duration tokens (vexflowDurations.ts) ----
  const NOTE_TOKENS = [
    { base: 1, dots: 0, units32: 32 },
    { base: 2, dots: 1, units32: 24 },
    { base: 2, dots: 0, units32: 16 },
    { base: 4, dots: 1, units32: 12 },
    { base: 4, dots: 0, units32: 8 },
    { base: 8, dots: 1, units32: 6 },
    { base: 8, dots: 0, units32: 4 },
    { base: 16, dots: 1, units32: 3 },
    { base: 16, dots: 0, units32: 2 },
    { base: 32, dots: 0, units32: 1 },
  ];
  const REST_TOKENS = [
    { base: 4, dots: 0, units32: 8 },
    { base: 8, dots: 0, units32: 4 },
    { base: 16, dots: 0, units32: 2 },
    { base: 32, dots: 0, units32: 1 },
  ];
  function pickLargestDurationToken(gap) {
    const t = NOTE_TOKENS.find((x) => x.units32 <= gap);
    return t || { base: 32, dots: 0, units32: 1 };
  }
  function splitGapIntoDurationTokens(gap) {
    const out = [];
    let rem = gap;
    while (rem > 0) {
      const t = REST_TOKENS.find((x) => x.units32 <= rem);
      if (!t) break;
      out.push(t);
      rem -= t.units32;
    }
    return out;
  }

  // ---- grid -> events (vexflowNotation.ts patternToVexflowNoteEvents) ----
  // grid: [drumIndex][16]; drums: array of drum names.
  function gridToEvents(grid, drums) {
    const upper = [];
    const lower = [];
    const mkSlots = () => ({
      0: { normal: [], ghost: [], accent: [], grace: [], roll: [] },
      1: { normal: [], ghost: [], accent: [], grace: [], roll: [] },
    });
    for (let sub = 0; sub < (grid?.[0]?.length || 16); sub++) {
      const up = mkSlots();
      const lo = mkSlots();
      let has32U = false;
      let has32L = false;
      drums.forEach((drum, di) => {
        const cs = grid[di] ? grid[di][sub] || 0 : 0;
        if (cs === CELL_OFF) return;
        const map = DRUM_TO_VEXFLOW[drum];
        if (!map) return;
        const slots = map.isLowerVoice ? lo : up;
        const push = (mode, sp) =>
          slots[sp][mode].push({ drum, cellState: cs });
        if (
          cs === CELL_DOUBLE_32 ||
          cs === CELL_FIRST_32 ||
          cs === CELL_SECOND_32
        ) {
          const kind = "normal";
          if (cs !== CELL_SECOND_32) push(kind, 0);
          if (cs !== CELL_FIRST_32) push(kind, 1);
          if (map.isLowerVoice) has32L = true;
          else has32U = true;
        } else if (
          cs === CELL_GHOST_DOUBLE_32 ||
          cs === CELL_GHOST_FIRST_32 ||
          cs === CELL_GHOST_SECOND_32
        ) {
          // ghost 32nds: same sub-positions as 4/5/6, ghost kind (brackets)
          const kind = "ghost";
          if (cs !== CELL_GHOST_SECOND_32) push(kind, 0);
          if (cs !== CELL_GHOST_FIRST_32) push(kind, 1);
          if (map.isLowerVoice) has32L = true;
          else has32U = true;
        } else if (
          cs === CELL_ACCENT_DOUBLE_32 ||
          cs === CELL_ACCENT_FIRST_32 ||
          cs === CELL_ACCENT_SECOND_32
        ) {
          if (cs !== CELL_ACCENT_SECOND_32) push("accent", 0);
          if (cs !== CELL_ACCENT_FIRST_32) push("accent", 1);
          if (map.isLowerVoice) has32L = true;
          else has32U = true;
        } else if (cs === CELL_GRACE) {
          push("normal", 0);
          push("grace", 0);
        } else if (cs === CELL_GHOST) {
          push("ghost", 0);
        } else if (cs === CELL_ACCENT) {
          push("accent", 0);
        } else if (cs === CELL_ROLL) {
          // 滚奏：密击填满到同行下一击打/小节末；记谱为长音符 + 三斜杠
          push("roll", 0);
        } else {
          push("normal", 0);
        }
      });
      const emit = (coll, slots, sp, is32) => {
        const slot = slots[sp];
        const all = [
          ...slot.normal.map((d) => ({ ...d, kind: "normal" })),
          ...slot.ghost.map((d) => ({ ...d, kind: "ghost" })),
          ...slot.accent.map((d) => ({ ...d, kind: "accent" })),
          ...slot.roll.map((d) => ({ ...d, kind: "roll" })),
        ];
        if (all.length === 0) return;
        coll.push({
          subdivision: sub,
          subPosition: sp,
          drums: all,
          is32nd: is32,
          kind: all.every((d) => d.kind === "ghost") ? "ghost" : "normal",
          graceDrums: slot.grace.length ? slot.grace.slice() : undefined,
        });
      };
      emit(upper, up, 0, has32U);
      emit(upper, up, 1, true);
      emit(lower, lo, 0, has32L);
      emit(lower, lo, 1, true);
    }
    return { upperVoice: upper, lowerVoice: lower };
  }

  // ---- bar timeline (vexflowNotation.ts buildBarTimeline) ----
  function buildBarTimeline(events, totalSubs, opts) {
    const includeFullBarRest = opts.includeFullBarRestWhenEmpty ?? false;
    const omitTailRests = opts.omitTailRests ?? true;
    const totalUnits32 = totalSubs * 2;
    const maxSpan = 8; // one quarter-note beat, independent of meter
    const sorted = [...events].sort((a, b) =>
      a.subdivision !== b.subdivision
        ? a.subdivision - b.subdivision
        : a.subPosition - b.subPosition,
    );
    const startU32 = (e) => e.subdivision * 2 + e.subPosition;
    const remInSpan = (p) => {
      const mod = p % maxSpan;
      return mod === 0 ? maxSpan : maxSpan - mod;
    };
    const result = [];
    let cur = 0;
    if (sorted.length === 0) {
      if (!includeFullBarRest) return result;
      for (const t of splitGapIntoDurationTokens(totalUnits32)) {
        result.push({
          kind: "rest",
          startUnits32InBar: cur,
          durationToken: t,
          durationUnits32: t.units32,
        });
        cur += t.units32;
      }
      return result;
    }
    for (let i = 0; i < sorted.length; i++) {
      const ev = sorted[i];
      const s = startU32(ev);
      const ns = i + 1 < sorted.length ? startU32(sorted[i + 1]) : totalUnits32;
      if (s > cur) {
        for (const t of splitGapIntoDurationTokens(s - cur)) {
          result.push({
            kind: "rest",
            startUnits32InBar: cur,
            durationToken: t,
            durationUnits32: t.units32,
          });
          cur += t.units32;
        }
      }
      cur = Math.max(cur, s);
      const gapToNext = Math.max(1, ns - s);
      const maxNoteGap = Math.max(1, Math.min(gapToNext, remInSpan(s)));
      const tok = pickLargestDurationToken(maxNoteGap);
      result.push({
        kind: "note",
        event: ev,
        startUnits32InBar: s,
        durationToken: tok,
        durationUnits32: tok.units32,
      });
      cur = s + tok.units32;
      const isLast = i + 1 >= sorted.length;
      if (!isLast && cur < ns) {
        for (const t of splitGapIntoDurationTokens(ns - cur)) {
          result.push({
            kind: "rest",
            startUnits32InBar: cur,
            durationToken: t,
            durationUnits32: t.units32,
          });
          cur += t.units32;
        }
      }
      if (isLast && !omitTailRests && cur < totalUnits32) {
        for (const t of splitGapIntoDurationTokens(totalUnits32 - cur)) {
          result.push({
            kind: "rest",
            startUnits32InBar: cur,
            durationToken: t,
            durationUnits32: t.units32,
          });
          cur += t.units32;
        }
      }
    }
    return result;
  }

  // ---- StaveNote helpers (vexflowRenderer.ts) ----
  function addDot(VF, note) {
    if (VF.Dot && typeof VF.Dot.buildAndAttach === "function") {
      VF.Dot.buildAndAttach([note], { all: true });
    }
  }

  function createStaveNote(VF, event, isLower, tok) {
    const allKeys = [];
    let hasX = false;
    for (const { drum } of event.drums) {
      const m = DRUM_TO_VEXFLOW[drum];
      if (!m) continue;
      allKeys.push(...m.keys);
      if (m.keys.some((k) => k.includes("x"))) hasX = true;
    }
    const note = new VF.StaveNote({
      keys: allKeys,
      duration: String(tok.base),
      clef: "percussion",
      stemDirection: isLower ? -1 : 1,
    });
    if (tok.dots === 1) addDot(VF, note);
    const ghostDrums = event.drums
      .filter((drum) => drum.kind === "ghost")
      .map((drum) => drum.drum);
    if (ghostDrums.length) note._ghostDrums = ghostDrums;
    // 滚奏：符干三条斜杠（tremolo），时值由 timeline 按到下一击打的
    // 间隔推导（仍受 1/4 小节分段上限）
    if (event.drums.some((drum) => drum.kind === "roll") && VF.Tremolo) {
      try {
        note.addModifier(pinTremoloToStem(VF, note, new VF.Tremolo(3)), 0);
      } catch {
        /* Tremolo 不可用时退化为普通音符 */
      }
    }
    const accentIndex = event.drums.findIndex((drum) => drum.kind === "accent");
    if (accentIndex >= 0 && VF.Articulation) {
      const articulation = new VF.Articulation("a>");
      articulation.addClass?.("vf-accent-articulation");
      const position = isLower
        ? VF.Modifier?.Position?.BELOW
        : VF.Modifier?.Position?.ABOVE;
      if (position !== undefined && articulation.setPosition) {
        articulation.setPosition(position);
      }
      note.addModifier(articulation, accentIndex);
      // 渲染后对齐用（本构建 glyph 无 class，见 alignAccentArticulations）
      note._accentIndex = accentIndex;
      note._accentBelow = isLower;
      note._accentArticulation = articulation;
    }
    if (hasX && !isLower) {
      const stem = note.getStem();
      if (stem) stem.setOptions({ stemUpYOffset: 4 });
    }
    if (event.graceDrums?.length && VF.Annotation) {
      const drum = event.graceDrums[0].drum;
      const baseShift = -55;
      const lineHeight = 5;
      const shifts = {
        China: baseShift - lineHeight * 7,
        "Crash 1": baseShift - lineHeight * 6,
        "Crash 2": baseShift - lineHeight * 5,
        "Hi-Hat Open": baseShift - lineHeight * 4,
        "Hi-Hat Closed": baseShift - lineHeight * 4,
        Ride: baseShift - lineHeight * 3,
        "Tom 1": baseShift - lineHeight * 2,
        "Tom 2": baseShift - lineHeight,
        Snare: baseShift,
        "Tom 3": baseShift + lineHeight * 2,
        Kick: baseShift,
      };
      const annotation = new VF.Annotation("♪");
      annotation.setVerticalJustification(VF.Annotation.VerticalJustify.BOTTOM);
      annotation.setJustification(VF.Annotation.HorizontalJustify.CENTER_STEM);
      annotation.setFont("", 15, "normal");
      annotation.setXShift(drum === "Kick" ? 0 : 10);
      annotation.setYShift(shifts[drum] ?? baseShift);
      note.addModifier(annotation, 0);
    }
    return note;
  }

  function createRestNote(VF, tok, isLower) {
    // isLower === null → middle of the staff (unison rest shared by both voices)
    const keys = isLower == null ? ["a/4"] : isLower ? ["f/4"] : ["c/5"];
    const opts = {
      keys,
      duration: tok.base + "r",
      clef: "percussion",
    };
    if (isLower != null) opts.stemDirection = isLower ? -1 : 1;
    const note = new VF.StaveNote(opts);
    if (tok.dots === 1) addDot(VF, note);
    return note;
  }

  function buildBarTickables(VF, events, totalSubs, isLower) {
    const tl = buildBarTimeline(events, totalSubs, {
      includeFullBarRestWhenEmpty: true,
      omitTailRests: false,
      maxSpanBarFraction: 0.25,
    }).filter((it) => !(it.kind === "note" && it.event?.tupletSentinel));
    if (!tl.some((it) => it.kind === "note")) return [];
    return tl.map((it) => {
      if (it.kind === "note") {
        return {
          note: createStaveNote(VF, it.event, isLower, it.durationToken),
          event: it.event,
          isRest: false,
          startUnits32InBar: it.startUnits32InBar,
          durationUnits32: it.durationUnits32,
        };
      }
      const s = it.startUnits32InBar;
      return {
        note: createRestNote(VF, it.durationToken, isLower),
        event: {
          subdivision: Math.floor(s / 2),
          subPosition: s % 2,
          drums: [],
          is32nd: s % 2 === 1,
          kind: "normal",
        },
        isRest: true,
        durationToken: it.durationToken,
        startUnits32InBar: s,
        durationUnits32: it.durationUnits32,
      };
    });
  }

  // Cells holding a 32nd pair (a second-half event) — BOTH voices' plain
  // notes in such a cell align to the pair's first 32nd so an 8th under a
  // 32nd pair doesn't drift between the two snare hits.
  function cellsWith32ndPairs(voices) {
    const cells = new Set();
    for (const events of voices) {
      for (const e of events) {
        if (e && e.subPosition === 1) cells.add(e.subdivision);
      }
    }
    return cells;
  }

  // When both voices rest at the same time for the same duration, show ONE
  // rest on the middle line instead of a stacked pair.
  function dedupeUnisonRests(VF, upperItems, lowerItems) {
    if (!upperItems.length || !lowerItems.length) return lowerItems;
    const key = (it) => `${it.startUnits32InBar}:${it.durationUnits32}`;
    const upperRests = new Map(
      upperItems.filter((it) => it.isRest).map((it) => [key(it), it]),
    );
    if (!upperRests.size) return lowerItems;
    const kept = [];
    for (const it of lowerItems) {
      const twin = it.isRest ? upperRests.get(key(it)) : null;
      if (twin) {
        twin.note = createRestNote(VF, twin.durationToken, null);
      } else {
        kept.push(it);
      }
    }
    return kept;
  }

  // ---- X coordinate helpers (vexflowRenderer.ts) ----
  function getFixedX(subdivision, subPosition, cellWidth, barStartSub, is32nd) {
    const localSub = subdivision - barStartSub;
    const baseX = localSub * cellWidth + cellWidth / 2;
    if (!is32nd) return baseX;
    const off = cellWidth * 0.22;
    return subPosition === 0 ? baseX - off : baseX + off;
  }
  function getRestTargetX(startU32, durU32, cellWidth) {
    const centerSub = (startU32 + durU32 / 2) / 2;
    return centerSub * cellWidth - (cellWidth / 4) * 1.2;
  }
  function getXShift(note) {
    const xs = note.getXShift ? note.getXShift() : undefined;
    return typeof xs === "number" ? xs : 0;
  }

  // ---- Natural optical spacing (sub-linear power law across voices) ----
  function itemStartUnits32(item) {
    if (Number.isFinite(item?.startUnits32InBar)) {
      return Number(item.startUnits32InBar);
    }
    if (item?.tupletSlot != null) {
      const slotSpan =
        (Number(item.tupletSpan) || 4) / Math.max(1, Number(item.tupletCount) || 1);
      return (Number(item.tupletStart) + Number(item.tupletSlot) * slotSpan) * 2;
    }
    const ev = item?.event;
    if (ev) {
      return (Number(ev.subdivision) || 0) * 2 + (Number(ev.subPosition) || 0);
    }
    return 0;
  }

  function itemOpticalFlags(item) {
    const ev = item?.event;
    const isGrace = Boolean(ev?.graceDrums?.length);
    const isDot = Number(item?.durationToken?.dots) > 0;
    const is32nd =
      Boolean(ev?.is32nd) ||
      Number(item?.durationToken?.base) >= 32 ||
      (Number(item?.startUnits32InBar) % 2 !== 0);
    return { isGrace, isDot, is32nd };
  }

  function computeNaturalBarLayout(
    upperItems,
    lowerItems,
    barSubs = 16,
    contentWidth = 300,
  ) {
    const barUnits32 = Math.max(2, (Number(barSubs) || 16) * 2);
    const width = Math.max(40, Number(contentWidth) || 300);
    const leftPad = Math.min(10, width * 0.04);
    const rightPad = Math.min(12, width * 0.06);
    const usable = Math.max(16, width - leftPad - rightPad);

    const allItems = [...(upperItems || []), ...(lowerItems || [])];
    const nonWholeRestItems = allItems.filter(
      (it) =>
        it &&
        !(
          it.isRest &&
          Number(it.startUnits32InBar) === 0 &&
          Number(it.durationUnits32) >= barUnits32
        ),
    );

    if (nonWholeRestItems.length === 0) {
      const anchors = [
        { u32: 0, x: leftPad },
        { u32: barUnits32, x: width - rightPad },
      ];
      return {
        totalWeight: 5.5,
        isWholeRest: true,
        anchors,
        xForUnits32(u32) {
          const t = Math.max(0, Math.min(1, (Number(u32) || 0) / barUnits32));
          return leftPad + t * usable;
        },
        units32ForX(x) {
          const t = Math.max(0, Math.min(1, ((Number(x) || 0) - leftPad) / usable));
          return t * barUnits32;
        },
      };
    }

    const metaByU32 = new Map();
    const recordOnset = (u32, flags) => {
      const clamped = Math.max(0, Math.min(barUnits32, Number(u32) || 0));
      const key = Math.round(clamped * 1000) / 1000;
      const cur = metaByU32.get(key) || {
        u32: key,
        hasGrace: false,
        hasDot: false,
        has32nd: false,
      };
      if (flags?.isGrace) cur.hasGrace = true;
      if (flags?.isDot) cur.hasDot = true;
      if (flags?.is32nd) cur.has32nd = true;
      metaByU32.set(key, cur);
    };

    recordOnset(0, null);
    recordOnset(barUnits32, null);
    for (const it of allItems) {
      recordOnset(itemStartUnits32(it), it.isRest ? null : itemOpticalFlags(it));
    }

    const points = Array.from(metaByU32.values()).sort((a, b) => a.u32 - b.u32);
    const cumWeights = [0];
    let totalWeight = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const du = Math.max(0.25, p1.u32 - p0.u32);
      const rod =
        0.55 +
        (p0.hasGrace ? 0.35 : 0) +
        (p0.hasDot ? 0.18 : 0) +
        (p0.has32nd ? 0.15 : 0);
      totalWeight += rod + Math.pow(du, 0.6);
      cumWeights.push(totalWeight);
    }

    const safeTotal = Math.max(1e-6, totalWeight);
    const anchors = points.map((p, idx) => ({
      u32: p.u32,
      x: leftPad + (cumWeights[idx] / safeTotal) * usable,
    }));

    return {
      totalWeight,
      isWholeRest: false,
      anchors,
      xForUnits32(u32) {
        const u = Math.max(0, Math.min(barUnits32, Number(u32) || 0));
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
      },
      units32ForX(x) {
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
        return anchors[anchors.length - 1].u32;
      },
    };
  }

  function barOpticalWeight(bar, drums, barSubs = 16) {
    const barUnits32 = Math.max(2, (Number(barSubs) || 16) * 2);
    const tuplets = tupletBeatsOf(bar);
    const cleaned = prepareTupletGrid(bar?.grid || [], tuplets, drums);
    const { upperVoice, lowerVoice } = gridToEvents(cleaned, drums);

    const onsetMeta = new Map();
    const mark = (u32, isGrace, is32nd) => {
      const clamped = Math.max(0, Math.min(barUnits32, Number(u32) || 0));
      const key = Math.round(clamped * 1000) / 1000;
      const cur = onsetMeta.get(key) || {
        u32: key,
        hasGrace: false,
        has32nd: false,
      };
      if (isGrace) cur.hasGrace = true;
      if (is32nd) cur.has32nd = true;
      onsetMeta.set(key, cur);
    };

    let eventCount = 0;
    for (const voice of [upperVoice, lowerVoice]) {
      for (const ev of voice) {
        if (!ev || !ev.drums?.length) continue;
        eventCount += 1;
        mark(
          (Number(ev.subdivision) || 0) * 2 + (Number(ev.subPosition) || 0),
          Boolean(ev.graceDrums?.length),
          Boolean(ev.is32nd) || Number(ev.subPosition) === 1,
        );
      }
    }
    for (const t of tuplets) {
      const { start, len } = tupletRangeOf(t, barSubs);
      const count = Math.min(
        TUPLET_MAX_COUNT,
        Math.max(TUPLET_MIN_COUNT, Math.trunc(Number(t.count) || 3)),
      );
      const slotSpan = len / count;
      for (let slot = 0; slot < count; slot++) {
        eventCount += 1;
        mark((start + slot * slotSpan) * 2, false, slotSpan <= 0.5);
      }
    }

    if (eventCount === 0) return 5.5;
    mark(0, false, false);
    mark(barUnits32, false, false);

    const points = Array.from(onsetMeta.values()).sort((a, b) => a.u32 - b.u32);
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const du = Math.max(0.25, p1.u32 - p0.u32);
      const rod = 0.55 + (p0.hasGrace ? 0.35 : 0) + (p0.has32nd ? 0.15 : 0);
      total += rod + Math.pow(du, 0.6);
    }
    return total;
  }

  function computeNaturalBarWeights(
    bars,
    drums,
    beatsPerBar = 4,
    totalContentWidth = 900,
  ) {
    const list = Array.isArray(bars) ? bars : [];
    if (!list.length) return [];
    const barSubs = Math.max(4, Math.trunc((Number(beatsPerBar) || 4) * 4));
    const total = Math.max(60 * list.length, Number(totalContentWidth) || 900);
    const raw = list.map((b) => barOpticalWeight(b, drums, barSubs));
    const mean = Math.max(1e-6, raw.reduce((s, w) => s + w, 0) / list.length);
    const minW = mean * 0.55;
    const maxW = mean * 1.85;
    const clamped = raw.map((w) => Math.max(minW, Math.min(maxW, w)));
    const sum = Math.max(1e-6, clamped.reduce((s, w) => s + w, 0));
    return clamped.map((w) => (w / sum) * total);
  }

  // 滚奏 Tremolo 定位修正：VexFlow 5.0.0 的 Tremolo.draw 以裸
  // note.getAbsoluteX() 定位（不含 setXShift 的网格对齐位移，符头实际渲染
  // 在 getNoteHeadBeginX() = getAbsoluteX() + xShift），斜杠会落在 formatter
  // 原始位置、大幅偏离符干。draw 期间临时并入 xShift，复用官方公式。
  function pinTremoloToStem(VF, note, tremolo) {
    const stockDraw = tremolo.draw.bind(tremolo);
    const shiftNote = note;
    tremolo.draw = () => {
      const stockAbsX = shiftNote.getAbsoluteX.bind(shiftNote);
      shiftNote.getAbsoluteX = () => stockAbsX() + getXShift(note);
      try {
        stockDraw();
      } finally {
        shiftNote.getAbsoluteX = stockAbsX;
      }
    };
    return tremolo;
  }

  // ---- beam grouping (vexflowRenderer.ts) ----
  function isBeamable(note) {
    const n = parseInt(String(note.getDuration()).replace("r", ""), 10);
    return Number.isFinite(n) && n >= 8;
  }
  function hasSixteenthByHalfBar(items, barSubs) {
    const halfU = Math.floor((barSubs * 2) / 2);
    let f = false;
    let s2 = false;
    for (const it of items) {
      if (it.isRest) continue;
      const n = parseInt(
        String(it.note.getDuration()).replace(/[rd]/g, ""),
        10,
      );
      if (n >= 16) {
        const u =
          it.startUnits32InBar ??
          it.event.subdivision * 2 + it.event.subPosition;
        if (u < halfU) f = true;
        else s2 = true;
      }
    }
    return [f, s2];
  }
  function splitByHalf(items, barSubs) {
    const halfU = Math.floor((barSubs * 2) / 2);
    const f = [];
    const s = [];
    for (const it of items) {
      const u =
        it.startUnits32InBar ?? it.event.subdivision * 2 + it.event.subPosition;
      if (u < halfU) f.push(it);
      else s.push(it);
    }
    return [f, s];
  }
  function splitByBeat(items, barSubs, beats) {
    const beatU = Math.floor((barSubs * 2) / beats);
    const res = Array.from({ length: beats }, () => []);
    for (const it of items) {
      const u =
        it.startUnits32InBar ?? it.event.subdivision * 2 + it.event.subPosition;
      const bi = Math.floor(u / beatU);
      if (bi >= 0 && bi < beats) res[bi].push(it);
    }
    return res.filter((x) => x.length);
  }

  // ---- tuplet overlays (triplet/quintuplet/sextuplet/any N-in-range) ----
  // A tuplet lives BESIDE the 16th grid — its slot positions aren't
  // representable in integer units32 — so the overlay owns its cell range:
  // the grid is cleared there, sentinel events fence the range off from the
  // units32 timeline (no grid notes/rests emitted inside it), and the
  // range's tickables are built slot-by-slot at slot-ratio X positions.
  // Range: {start: 0-based cell, len: covered cells}; legacy whole-beat
  // entries ({beat: n}) resolve to start=(beat-1)*4, len=4.
  const TUPLET_MIN_COUNT = 2;
  const TUPLET_MAX_COUNT = 12;
  function tupletBeatsOf(bar) {
    // accepts either a bar object ({tuplets: [...]}) or a bare tuplet array
    // (renderBarNotation receives opts.tuplets)
    const raw = Array.isArray(bar) ? bar : bar?.tuplets;
    return (Array.isArray(raw) ? raw : []).filter(
      (t) =>
        Number(t?.count) >= TUPLET_MIN_COUNT &&
        Number(t?.count) <= TUPLET_MAX_COUNT,
    );
  }
  function tupletRangeOf(tup, cellsPerBar = 16) {
    const startRaw = Number(tup?.start);
    if (Number.isFinite(startRaw) && startRaw >= 0) {
      const start = Math.min(
        cellsPerBar - 1,
        Math.max(0, Math.trunc(startRaw)),
      );
      const len = Math.min(
        cellsPerBar - start,
        Math.max(1, Math.trunc(Number(tup?.len) || 4)),
      );
      return { start, len };
    }
    const beat = Math.min(
      cellsPerBar / 4,
      Math.max(1, Math.trunc(Number(tup?.beat) || 1)),
    );
    return { start: (beat - 1) * 4, len: 4 };
  }

  // Notated duration + tuplet ratio for `count` notes spanning `len` 16th
  // cells. exact = len/count cells per note: a power-of-two value renders
  // as plain notes (no tuplet); otherwise notes are notated at the largest
  // standard duration <= 2*exact with an integer cells-per-note fit, and
  // the ratio is count : len/duration (quintuplet over a beat -> five
  // 16ths, 5:4; triplet -> three 8ths, 3:2; sextuplet -> six 16ths, 6:4).
  const TUPLET_CELL_DURATIONS = [8, 4, 2, 1, 0.5, 0.25];
  function cellsToDuration(cells) {
    return { 8: 2, 4: 4, 2: 8, 1: 16, 0.5: 32, 0.25: 64 }[cells] || 16;
  }
  function tupletNotation(len, count) {
    const exact = len / count;
    if (TUPLET_CELL_DURATIONS.includes(exact)) {
      return { base: cellsToDuration(exact), occupied: count, plain: true };
    }
    const d =
      TUPLET_CELL_DURATIONS.find(
        (c) => c <= 2 * exact && Number.isInteger(len / c),
      ) || 0.25;
    return {
      base: cellsToDuration(d),
      occupied: Math.round(len / d),
      plain: false,
    };
  }

  function prepareTupletGrid(grid, tuplets, drums) {
    if (!tuplets.length) return grid;
    const g = grid.map((row) => (Array.isArray(row) ? row.slice() : []));
    for (const t of tuplets) {
      const { start, len } = tupletRangeOf(t, grid?.[0]?.length || 16);
      // 行级范围：仅 rows 内的鼓行清空；未圈选行保留普通 16 分音符
      g.forEach((row, di) => {
        const drum = drums?.[di];
        const scoped = !Array.isArray(t.rows) || !drum || t.rows.includes(drum);
        if (!scoped) return;
        for (let c = start; c < start + len; c++) row[c] = 0;
      });
    }
    return g;
  }

  function injectTupletSentinels(events, tuplets, cellsPerBar = 16) {
    for (const t of tuplets) {
      const { start, len } = tupletRangeOf(t, cellsPerBar);
      for (let c = start; c < start + len; c++) {
        // 行级范围下未圈选行可能仍有真实音符占据该格——重复事件会破坏
        // timeline，已有事件的格子不再注入哨兵
        if (events.some((e) => e.subdivision === c && e.drums.length)) continue;
        events.push({
          subdivision: c,
          subPosition: 0,
          drums: [],
          is32nd: false,
          kind: "normal",
          tupletSentinel: true,
        });
      }
    }
    return events.sort(
      (a, b) => a.subdivision - b.subdivision || a.subPosition - b.subPosition,
    );
  }

  function buildTupletBeat(VF, tup, isLower, cellsPerBar = 16) {
    const { start, len } = tupletRangeOf(tup, cellsPerBar);
    const count = Math.min(
      TUPLET_MAX_COUNT,
      Math.max(TUPLET_MIN_COUNT, Math.trunc(Number(tup.count) || 3)),
    );
    const { base, occupied, plain } = tupletNotation(len, count);
    const slotCells = len / count;
    const bySlot = new Map(
      (Array.isArray(tup.hits) ? tup.hits : []).map((h) => [
        Math.trunc(Number(h.slot)),
        h,
      ]),
    );
    // 连音内有效命中总数（跨声部）——判断“完全空骨架”用
    const totalHits = (Array.isArray(tup.hits) ? tup.hits : []).filter((h) =>
      Object.values(h.drums || {}).some(
        (st) => Number(st) === 1 || Number(st) === 2 || Number(st) === 3,
      ),
    ).length;
    const items = [];
    const notes = [];
    for (let slot = 0; slot < count; slot++) {
      const hit = bySlot.get(slot);
      const drumsList = [];
      if (hit?.drums) {
        for (const [name, st] of Object.entries(hit.drums)) {
          const stNum = Number(st);
          // 命中按声部分流（Kick→低声部，其余→高声部）：不过滤会把每个
          // 符头在上/下声部各画一遍（同位双符干）
          if (
            (stNum === 1 || stNum === 2 || stNum === 3) &&
            DRUM_TO_VEXFLOW[name]?.isLowerVoice === isLower
          ) {
            drumsList.push({
              drum: name,
              kind: stNum === 2 ? "ghost" : stNum === 3 ? "accent" : "normal",
            });
          }
        }
      }
      const placement = {
        startUnits32InBar: (start + slot * slotCells) * 2,
        durationUnits32: slotCells * 2,
        tupletSlot: slot,
        tupletStart: start,
        tupletSpan: len,
        tupletCount: count,
      };
      if (drumsList.length) {
        const event = {
          subdivision: Math.floor(start + slot * slotCells),
          subPosition: 0,
          drums: drumsList,
          is32nd: false,
          kind: drumsList.every((d) => d.kind === "ghost") ? "ghost" : "normal",
        };
        const note = createStaveNote(VF, event, isLower, { base, dots: 0 });
        notes.push(note);
        items.push({
          note,
          event,
          isRest: false,
          durationToken: { base, dots: 0 },
          ...placement,
        });
      } else if (totalHits === 0) {
        // 完全空的连音骨架：铺休止符占位（新建连音在谱面上可见）。
        // 有命中的连音不铺空槽休止符 —— 区域里只画实际音符，中/高音
        // 位置不再出现成串的填充休止符
        items.push({
          note: createRestNote(VF, { base, dots: 0 }, isLower),
          event: {
            subdivision: Math.floor(start + slot * slotCells),
            subPosition: 0,
            drums: [],
            is32nd: false,
            kind: "normal",
          },
          isRest: true,
          durationToken: { base, dots: 0 },
          ...placement,
        });
      }
    }
    // 编号只显示个数（3/5/6），不显示 N:M 比例（ratioed: false；
    // VexFlow 默认 |count-occupied|>1 时自动变 6:4 这类比例形式）
    const tuplet =
      plain || count === occupied || !notes.length
        ? null
        : new VF.Tuplet(notes, {
            numNotes: count,
            notesOccupied: occupied,
            ratioed: false,
          });
    return { items, tuplet, notes };
  }

  // One beam across the whole tuplet group (unbroken secondary beam), the
  // way drummer charts print triplets/sextuplets. Groups with fewer than
  // two beamable notes fall back to VexFlow's bracketed number.
  function tupletBeamsFor(VF, items, stemDir) {
    const groups = new Map();
    for (const it of items) {
      if (it.tupletSlot == null || it.isRest || !isBeamable(it.note)) continue;
      const k = `${it.tupletStart}:${it.tupletCount}`;
      if (!groups.has(k)) {
        groups.set(k, {
          notes: [],
          span: Math.max(1, Number(it.tupletSpan) || 4),
        });
      }
      groups.get(k).notes.push(it.note);
    }
    const beams = [];
    for (const { notes, span } of groups.values()) {
      if (notes.length < 2) continue;
      // the beam group spans the tuplet's whole cell range, however wide
      beams.push(
        ...VF.Beam.generateBeams(notes, {
          stemDirection: stemDir,
          flatBeams: true,
          groups: [new VF.Fraction(span, 16)],
        }),
      );
    }
    return beams;
  }

  // ---- single-bar render (VexFlowDrumNotation.tsx loop) ----
  // 画布不加高：重音超高靠 post-process 下压（距上边界 ≥5px，见
  // alignAccentArticulations），避免整行变高挤排版
  const SVG_HEIGHT = 130;
  const STAVE_HEIGHT = 40;
  const STAVE_INTERNAL_OFFSET = 35;
  const STAFF_Y = (SVG_HEIGHT - STAVE_HEIGHT) / 2 - STAVE_INTERNAL_OFFSET;
  const OPEN_HIHAT_MARKER_RADIUS = 3;
  const OPEN_HIHAT_MARKER_BASELINE_OFFSET = 8;

  function drawOpenHiHatMarkerAt(svg, noteHeadX, noteHeadY) {
    const marker = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "circle",
    );
    marker.setAttribute("class", "vf-open-hihat-marker");
    marker.setAttribute("cx", String(noteHeadX));
    marker.setAttribute(
      "cy",
      String(noteHeadY - OPEN_HIHAT_MARKER_BASELINE_OFFSET),
    );
    marker.setAttribute("r", String(OPEN_HIHAT_MARKER_RADIUS));
    marker.setAttribute("fill", "none");
    marker.setAttribute("stroke", "#111827");
    marker.setAttribute("stroke-width", "1.2");
    marker.setAttribute("vector-effect", "non-scaling-stroke");
    marker.setAttribute("pointer-events", "none");
    svg.appendChild(marker);
  }

  // ---- accent articulation post-alignment ----
  // 本构建把 Articulation 画成无 class 的 <text> 字形（addClass 无效），
  // 且默认锚点相对符头右偏 ~11px、相邻重音会被 VF 再水平挤开。配对用
  // Articulation 实例自身坐标（draw 后实例的 x+xShift/y+yShift 与 DOM
  // glyph 锚点逐一相等，实测 Δ<0.01）；符头中心沿用开镲圆圈的 VF 度量
  // （noteHeads/getYs）并以符头 glyph 精化，令两者墨迹中心水平对齐；
  // 越界时钳制回画布内（距边界 ≥5px），替代加高整行画布的做法
  const ACCENT_ABOVE_CODE = 58528;
  const ACCENT_BELOW_CODE = 58529;
  const HEAD_FILLED_CODE = 57508;
  const HEAD_X_CODE = 57513; // × 符头；58597 是四分休止符，勿混入
  // Bravura（40px）墨迹：楔形 ink 1..14（中心 +7.5，高 10）；实心符头
  // ink 1..13（中心 +7）；× 符头 ink 1..12（中心 +6.5）
  const ACCENT_INK_CENTER_OFFSET = 7.5;
  const ACCENT_INK_HEIGHT = 10;
  const ACCENT_CANVAS_MARGIN = 5;

  function headInkCenterOffset(code) {
    return code === HEAD_X_CODE ? 6.5 : 7;
  }

  function computeAccentAlignment(
    headInkCenterX,
    glyphX,
    glyphY,
    code,
    svgHeight,
  ) {
    const x = headInkCenterX - ACCENT_INK_CENTER_OFFSET;
    let y = glyphY;
    if (code === ACCENT_BELOW_CODE) {
      const maxY = svgHeight - ACCENT_CANVAS_MARGIN - ACCENT_INK_HEIGHT;
      if (y > maxY) y = maxY;
    } else {
      const minY = ACCENT_CANVAS_MARGIN + ACCENT_INK_HEIGHT;
      if (y < minY) y = minY;
    }
    return { x, y };
  }

  // 符头墨迹中心：VF 度量（开镲圆圈同款）为基准，就近匹配符头 glyph
  // 精化；匹配失败时退回 VF 度量中心（偏差 ~2px）
  function resolveAccentHeadCenter(item, note, accentIndex, headGlyphs) {
    const head = note.noteHeads?.[accentIndex] || null;
    const headX = head?.getAbsoluteX?.();
    const bbox = head?.getBoundingBox?.();
    const headW = bbox?.getW?.();
    const ys = note.getYs?.() || [];
    const visualX = Number.isFinite(item.visualX) ? item.visualX : headX;
    if (!Number.isFinite(visualX)) return null;
    const cx = headW !== undefined ? visualX + headW / 2 : visualX;
    const cy = ys[accentIndex];
    if (!Number.isFinite(cy)) return cx;
    let best = null;
    let bestDist = Infinity;
    for (const t of headGlyphs) {
      const tx = parseFloat(t.getAttribute("x"));
      const ty = parseFloat(t.getAttribute("y"));
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
      if (Math.abs(tx + 5 - cx) > 10 || Math.abs(ty - 4 - cy) > 9) continue;
      const d = Math.hypot(tx + 5 - cx, ty - 4 - cy);
      if (d < bestDist) {
        bestDist = d;
        best = t;
      }
    }
    if (!best) return cx;
    const code = (best.textContent || "").charCodeAt(0);
    return parseFloat(best.getAttribute("x")) + headInkCenterOffset(code);
  }

  function applyAccentAlignment(item, glyph, headCenter, consumed) {
    const note = item.note;
    const wantCode = note._accentBelow ? ACCENT_BELOW_CODE : ACCENT_ABOVE_CODE;
    const attrY = parseFloat(glyph.getAttribute("y"));
    const articulation = note._accentArticulation;
    const anchorY =
      articulation && Number.isFinite(articulation.y)
        ? articulation.y + (articulation.yShift || 0)
        : NaN;
    // 被碰撞布局挤开的 glyph 可能缺 y 属性（SVG 默认渲染在 y=0）：
    // 先取实例锚点，再退 0，交给钳制收进画布
    const glyphY = Number.isFinite(attrY)
      ? attrY
      : Number.isFinite(anchorY)
        ? anchorY
        : 0;
    const target = computeAccentAlignment(
      headCenter,
      parseFloat(glyph.getAttribute("x")),
      glyphY,
      wantCode,
      SVG_HEIGHT,
    );
    glyph.setAttribute("x", String(+target.x.toFixed(2)));
    glyph.setAttribute("y", String(+target.y.toFixed(2)));
    consumed.add(glyph);
  }

  function alignAccentArticulations(svg, items) {
    if (!svg) return;
    const headGlyphs = [];
    const accentGlyphs = [];
    for (const t of svg.querySelectorAll("text")) {
      const code = (t.textContent || "").charCodeAt(0);
      if (code === HEAD_FILLED_CODE || code === HEAD_X_CODE) headGlyphs.push(t);
      else if (code === ACCENT_ABOVE_CODE || code === ACCENT_BELOW_CODE) {
        accentGlyphs.push(t);
      }
    }
    if (!accentGlyphs.length) return;
    const consumed = new Set();
    const pending = [];
    for (const item of items) {
      if (item.isRest || !item.note) continue;
      const note = item.note;
      const articulation = note._accentArticulation;
      if (note._accentIndex == null || !articulation) continue;
      const wantCode = note._accentBelow
        ? ACCENT_BELOW_CODE
        : ACCENT_ABOVE_CODE;
      // 第一优先：精确配对——实例坐标 + shift 即 DOM glyph 锚点
      const anchorX = (articulation.x || 0) + (articulation.xShift || 0);
      const anchorY = (articulation.y || 0) + (articulation.yShift || 0);
      let glyph = null;
      if (Number.isFinite(anchorX) && Number.isFinite(anchorY)) {
        for (const t of accentGlyphs) {
          if (consumed.has(t)) continue;
          if ((t.textContent || "").charCodeAt(0) !== wantCode) continue;
          const tx = parseFloat(t.getAttribute("x"));
          const ty = parseFloat(t.getAttribute("y"));
          if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
          if (Math.abs(tx - anchorX) < 0.5 && Math.abs(ty - anchorY) < 0.5) {
            glyph = t;
            break;
          }
        }
      }
      if (glyph) {
        const headCenter = resolveAccentHeadCenter(
          item,
          note,
          note._accentIndex,
          headGlyphs,
        );
        if (headCenter != null) {
          applyAccentAlignment(item, glyph, headCenter, consumed);
        }
      } else {
        pending.push(item);
      }
    }
    // 兜底：相邻重音被 VF 碰撞布局挤开后，个别实例坐标与 DOM 脱节；
    // 剩余 item 与剩余 glyph 取全局最近一对一补配，避免交叉错配
    const leftovers = accentGlyphs.filter((t) => !consumed.has(t));
    if (!pending.length || !leftovers.length) return;
    const pairs = [];
    pending.forEach((item, ii) => {
      const wantCode = item.note._accentBelow
        ? ACCENT_BELOW_CODE
        : ACCENT_ABOVE_CODE;
      const headCenter = resolveAccentHeadCenter(
        item,
        item.note,
        item.note._accentIndex,
        headGlyphs,
      );
      if (headCenter == null) return;
      leftovers.forEach((t, gi) => {
        if ((t.textContent || "").charCodeAt(0) !== wantCode) return;
        const tx = parseFloat(t.getAttribute("x"));
        if (!Number.isFinite(tx)) return;
        pairs.push({
          d: Math.abs(tx + ACCENT_INK_CENTER_OFFSET - headCenter),
          ii,
          gi,
          headCenter,
        });
      });
    });
    pairs.sort((a, b) => a.d - b.d);
    const usedItems = new Set();
    const usedGlyphs = new Set();
    for (const pair of pairs) {
      if (usedItems.has(pair.ii) || usedGlyphs.has(pair.gi)) continue;
      usedItems.add(pair.ii);
      usedGlyphs.add(pair.gi);
      applyAccentAlignment(
        pending[pair.ii],
        leftovers[pair.gi],
        pair.headCenter,
        consumed,
      );
    }
  }

  function decorateRenderedNotes(svg, items) {
    if (!svg) return;
    for (const item of items.filter((candidate) => !candidate.isRest)) {
      const note = item.note;
      item.event.drums.forEach((drum, index) => {
        if (drum.drum !== "Hi-Hat Open") return;
        try {
          const head = note.noteHeads?.[index] || null;
          const bbox = head?.getBoundingBox?.();
          const headX = head?.getAbsoluteX?.();
          const headW = bbox?.getW?.();
          const ys = note.getYs?.() || [];
          const visualX = Number.isFinite(item.visualX) ? item.visualX : headX;
          const cx =
            visualX !== undefined && headW !== undefined
              ? visualX + headW / 2
              : visualX;
          const cy = ys[index];
          if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
          drawOpenHiHatMarkerAt(svg, cx, cy);
        } catch (error) {
          /* marker is cosmetic */
        }
      });

      if (!note._ghostDrums?.length || !note.noteHeads) continue;
      const ghosts = new Set(note._ghostDrums);
      const drumTypes = item.event.drums.map((drum) => drum.drum);
      const ys = note.getYs?.() || [];
      const headW = note.noteHeads[0]?.getBoundingBox?.()?.getW?.();
      note.noteHeads.forEach((head, index) => {
        const drumType = drumTypes[index];
        if (!drumType || !ghosts.has(drumType)) return;
        // 本 vexflow 构建的 notehead 不保留 SVG 元素引用
        // （getSVGElement/el 均空），按符头几何中心在已绘制路径中
        // 就近匹配，再套 0.75 缩放（与主 app 的视觉效果一致）
        const cx =
          (Number.isFinite(item.visualX) ? item.visualX : 0) +
          (Number.isFinite(headW) ? headW / 2 : 5);
        const cy = ys[index];
        if (!Number.isFinite(cy)) return;
        // 本构建的符头是字体 glyph（<text>），且 decorate 执行时 svg 可能
        // 尚未挂载（rect/bbox 全零）。glyph 的 x/y 属性即绘制锚点（符头
        // 左缘/基线），按它与 VF 度量的 (cx, cy) 就近匹配，不依赖布局
        let best = null;
        let bestDist = Infinity;
        for (const t of svg.querySelectorAll("text")) {
          const tx = parseFloat(t.getAttribute("x"));
          const ty = parseFloat(t.getAttribute("y"));
          if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue;
          if (Math.abs(tx - cx) > 10 || Math.abs(ty - cy) > 9) continue;
          const d = Math.hypot(tx + 5 - cx, ty - 4 - cy);
          if (d < bestDist) {
            bestDist = d;
            best = t;
          }
        }
        if (!best) {
          return;
        }
        // 0.75 缩小（与主 app 一致）。缩放锚点取符干接入侧的符头边缘：
        // 符干朝上 → 右缘，朝下 → 左缘 —— 符头向离开符干的一侧缩小，
        // 与符干的连接点保持贴合，不会出现"符干符头脱开"的缝隙
        const dir = note.getStemDirection?.() || 1;
        const hx = parseFloat(best.getAttribute("x"));
        const hy = parseFloat(best.getAttribute("y"));
        const ax = dir === -1 ? hx + 0.5 : hx + 10;
        const ay = hy - 4;
        best.setAttribute(
          "transform",
          `translate(${ax}, ${ay}) scale(0.75) translate(${-ax}, ${-ay})`,
        );
      });
    }
    alignAccentArticulations(svg, items);
  }

  function styleRenderedStaves(svg) {
    if (!svg) return;
    svg
      .querySelectorAll(".vf-stave")
      .forEach((stave) => stave.setAttribute("stroke", "#aaa"));
    svg.querySelectorAll(".vf-stavebarline rect").forEach((barline) => {
      barline.setAttribute("stroke", "transparent");
      barline.setAttribute("fill", "#333");
    });
  }

  /**
   * Render a SYSTEM (row) of bars into one wide SVG — adjacent staves share
   * barlines and the first stave may carry a percussion clef/time signature.
   * Used by the print/PDF export. `bars` = [{bar:number, grid:[10][16]}, ...]
   */
  function renderScoreSystem(container, bars, drums, opts) {
    const VF = window.VexFlow;
    if (!VF || !bars.length) return false;
    opts = opts || {};
    const beatsPerBar = opts.beatsPerBar || 4;
    const barSubs = beatsPerBar * 4;
    const cellWidth = opts.cellWidth || 10.5;
    const barPadding = opts.barPadding ?? 12;
    const leftInset = opts.leftInset ?? 38;
    const rightInset = opts.rightInset ?? 22;
    const showPercussionClef = opts.showPercussionClef === true;
    const showTimeSignature = opts.showTimeSignature === true;
    const showAllBarNumbers = opts.showAllBarNumbers !== false;
    const omitInitialBarNumber = opts.omitInitialBarNumber === true;
    const showEmptyBarRests = opts.showEmptyBarRests !== false;
    const naturalSpacing = opts.naturalSpacing === true;
    // A 32nd-note bar (b.widthUnits = 2) spans two unit-bar widths so its
    // 32 events breathe; plain bars are 1 unit. Unit cell width comes from
    // the caller's layout (already scaled so the row fills its full width).
    const unitContent = barSubs * cellWidth;
    const totalContentWidth = bars.reduce(
      (sum, b) =>
        sum + Math.max(1, Math.trunc(Number(b?.widthUnits) || 1)) * unitContent,
      0,
    );
    const contentWidths = naturalSpacing
      ? computeNaturalBarWeights(bars, drums, beatsPerBar, totalContentWidth)
      : bars.map(
          (b) =>
            Math.max(1, Math.trunc(Number(b?.widthUnits) || 1)) * unitContent,
        );
    const barWidths = contentWidths.map((cw) => cw + barPadding * 2);
    const barStarts = [];
    let cursorX = leftInset;
    bars.forEach((_, i) => {
      barStarts.push(cursorX);
      cursorX += barWidths[i];
    });
    // 末 stave 的结束小节线画在 x=cursorX 处（宽 1px）——不加 pad 会被
    // viewBox 右缘裁掉，成片每行最后一个小节的右边线消失
    const width = cursorX + rightInset + 2;

    container.innerHTML = "";
    container._naturalSpacingMap = null;
    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    renderer.resize(width, SVG_HEIGHT);
    const context = renderer.getContext();
    const svg = container.querySelector("svg");
    if (svg) {
      svg.setAttribute("viewBox", `0 0 ${width} ${SVG_HEIGHT}`);
      svg.setAttribute("preserveAspectRatio", "xMinYMid meet");
    }

    const spacingEntries = [];

    bars.forEach((b, i) => {
      const isSystemStart = i === 0;
      const staveWidth = barWidths[i];
      const staveX = isSystemStart && showPercussionClef ? 0 : barStarts[i];
      const renderedStaveWidth =
        isSystemStart && showPercussionClef
          ? leftInset + staveWidth
          : staveWidth;
      const stave = new VF.Stave(staveX, STAFF_Y, renderedStaveWidth);
      if (isSystemStart && showPercussionClef) {
        stave.addClef("percussion");
        if (showTimeSignature) {
          stave.addTimeSignature(`${beatsPerBar}/4`);
        }
      }
      stave.setContext(context);
      stave.draw();

      if (isSystemStart && !showPercussionClef && svg) {
        const voiceLabel = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "text",
        );
        voiceLabel.setAttribute("x", "10");
        voiceLabel.setAttribute("y", String(stave.getYForLine(2) + 5));
        voiceLabel.setAttribute("font-size", "16");
        voiceLabel.setAttribute("font-family", "Georgia, serif");
        voiceLabel.setAttribute("font-weight", "600");
        voiceLabel.setAttribute("fill", "#302f2b");
        voiceLabel.textContent = "H";
        svg.appendChild(voiceLabel);
      }

      // Reference-style numbering: dynamic score labels only the first bar of
      // each system, while print callers can keep numbering every bar.
      // A collapsed multi-rest slot replaces its plain number with a
      // "start–end" range in the SAME position and style.
      const hasCoverageLabel = Number(b.coveredBars) > 1 && svg;
      const shouldShowBarNumber =
        b.bar != null &&
        !hasCoverageLabel &&
        (showAllBarNumbers || isSystemStart) &&
        !(omitInitialBarNumber && b.bar === 1);
      if (shouldShowBarNumber) {
        try {
          const t = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "text",
          );
          t.setAttribute("x", String(isSystemStart ? 4 : staveX + 4));
          t.setAttribute("y", String(stave.getYForLine(0) - 7));
          t.setAttribute("font-size", "10.5");
          t.setAttribute(
            "font-family",
            'Arial, Helvetica, "Noto Sans SC", sans-serif',
          );
          t.setAttribute("font-weight", "700");
          t.setAttribute("fill", "#302f2b");
          t.setAttribute("fill-opacity", "1");
          t.setAttribute("stroke", "none");
          t.setAttribute("class", "vf-bar-number");
          t.textContent = String(b.bar);
          svg.appendChild(t);
        } catch (e) {
          /* number is cosmetic */
        }
      }

      if (hasCoverageLabel) {
        const coverage = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "text",
        );
        coverage.setAttribute("x", String(isSystemStart ? 4 : staveX + 4));
        coverage.setAttribute("y", String(stave.getYForLine(0) - 7));
        coverage.setAttribute("font-size", "10.5");
        coverage.setAttribute("font-weight", "700");
        coverage.setAttribute(
          "font-family",
          'Arial, Helvetica, "Noto Sans SC", sans-serif',
        );
        coverage.setAttribute("fill", "#302f2b");
        coverage.setAttribute("fill-opacity", "1");
        coverage.setAttribute("stroke", "none");
        coverage.setAttribute("class", "vf-covered-bars-label");
        coverage.textContent = `${b.startBar}–${b.endBar}`;
        svg.appendChild(coverage);
      }

      const tuplets = tupletBeatsOf(b);
      const { upperVoice, lowerVoice } = gridToEvents(
        prepareTupletGrid(b.grid, tuplets, drums),
        drums,
      );
      injectTupletSentinels(upperVoice, tuplets, barSubs);
      injectTupletSentinels(lowerVoice, tuplets, barSubs);
      let upperItems = buildBarTickables(VF, upperVoice, barSubs, false);
      let lowerItems = buildBarTickables(VF, lowerVoice, barSubs, true);
      const tupletBrackets = [];
      for (const t of tuplets) {
        const builtUp = buildTupletBeat(VF, t, false, barSubs);
        const builtLo = buildTupletBeat(VF, t, true, barSubs);
        upperItems = upperItems.concat(builtUp.items);
        lowerItems = lowerItems.concat(builtLo.items);
        // 每组连音只画一个编号（上方声部优先），避免上下各一个 "6:4"
        if (builtUp.tuplet) tupletBrackets.push(builtUp.tuplet);
        else if (builtLo.tuplet) tupletBrackets.push(builtLo.tuplet);
      }
      if (
        showEmptyBarRests &&
        upperItems.length === 0 &&
        lowerItems.length === 0
      ) {
        const restNote = new VF.StaveNote({
          keys: ["c/5"],
          duration: "1r",
          clef: "percussion",
        });
        upperItems = [
          {
            note: restNote,
            event: {
              subdivision: 0,
              subPosition: 0,
              is32nd: false,
              drums: [],
            },
            isRest: true,
            startUnits32InBar: 0,
            durationUnits32: barSubs * 2,
          },
        ];
        lowerItems = [];
      }
      const cells32 = cellsWith32ndPairs([upperVoice, lowerVoice]);
      lowerItems = dedupeUnisonRests(VF, upperItems, lowerItems);
      const naturalLayout = naturalSpacing
        ? computeNaturalBarLayout(upperItems, lowerItems, barSubs, contentWidths[i])
        : null;
      if (naturalLayout) {
        spacingEntries.push({
          startBar: Math.max(1, Math.trunc(Number(b.startBar ?? b.bar) || i + 1)),
          endBar: Math.max(
            1,
            Math.trunc(Number(b.endBar ?? b.startBar ?? b.bar) || i + 1),
          ),
          coveredBars: Math.max(1, Math.trunc(Number(b.coveredBars) || 1)),
          barStartX: barStarts[i],
          barWidth: barWidths[i],
          contentStartX: barStarts[i] + barPadding,
          contentWidth: contentWidths[i],
          anchors: naturalLayout.anchors,
        });
      }

      const allBeams = [];
      const allVoices = [];
      const layout = (items, isLower) => {
        if (!items.length) return;
        const v = new VF.Voice({
          numBeats: beatsPerBar,
          beatValue: 4,
        }).setStrict(false);
        v.addTickables(items.map((it) => it.note));
        const barUnits = Math.max(1, Math.trunc(Number(b?.widthUnits) || 1));
        const barCellWidth = cellWidth * barUnits;
        new VF.Formatter()
          .joinVoices([v])
          .format([v], Math.max(60, contentWidths[i] - 20));
        for (const it of items) {
          let targetX;
          if (naturalLayout) {
            if (naturalLayout.isWholeRest && it.isRest) {
              targetX = contentWidths[i] / 2 - 4;
            } else {
              targetX = naturalLayout.xForUnits32(itemStartUnits32(it));
            }
          } else if (it.isRest) {
            targetX = getRestTargetX(
              it.startUnits32InBar,
              it.durationUnits32,
              barCellWidth,
            );
          } else if (it.tupletSlot != null) {
            // tuplet notes sit at their slot's ratio inside the range
            const centerSub =
              it.tupletStart +
              (it.tupletSlot + 0.5) * (it.tupletSpan / it.tupletCount);
            targetX = centerSub * barCellWidth - barCellWidth / 4;
          } else {
            targetX =
              getFixedX(
                it.event.subdivision,
                it.event.subPosition,
                barCellWidth,
                0,
                cells32.has(it.event.subdivision),
              ) -
              barCellWidth / 4;
          }
          it.note.setStave(stave);
          const noteInset = isSystemStart && showPercussionClef ? leftInset : 0;
          const desired = stave.getX() + noteInset + barPadding + targetX;
          const delta = desired - it.note.getAbsoluteX();
          it.note.setXShift(getXShift(it.note) + delta);
          it.visualX = desired;
        }
        allVoices.push(v);

        // Create beams before drawing the Voice. VexFlow uses the attached
        // Beam to suppress each note's standalone flag during Voice.draw().
        const stemDir = isLower ? -1 : 1;
        const beamable = items.filter(
          (it) => it.tupletSlot == null && isBeamable(it.note),
        );
        if (beamable.length) {
          const [f16, s16] = hasSixteenthByHalfBar(beamable, barSubs);
          const halves = splitByHalf(beamable, barSubs);
          halves.forEach((half, hi) => {
            const has16 = hi === 0 ? f16 : s16;
            if (!half.length) return;
            if (has16) {
              splitByBeat(half, barSubs, beatsPerBar).forEach((bn) => {
                if (!bn.length) return;
                allBeams.push(
                  ...VF.Beam.generateBeams(
                    bn.map((it) => it.note),
                    {
                      stemDirection: stemDir,
                      flatBeams: true,
                      groups: [new VF.Fraction(1, 4)],
                    },
                  ),
                );
              });
            } else {
              allBeams.push(
                ...VF.Beam.generateBeams(
                  half.map((it) => it.note),
                  {
                    stemDirection: stemDir,
                    flatBeams: true,
                    groups: [new VF.Fraction(1, 2)],
                  },
                ),
              );
            }
          });
        }
      };
      layout(upperItems, false);
      layout(lowerItems, true);
      allBeams.push(
        ...tupletBeamsFor(VF, upperItems, 1),
        ...tupletBeamsFor(VF, lowerItems, -1),
      );
      allVoices.forEach((voice) => voice.draw(context, stave));
      allBeams.forEach((bm) => bm.setContext(context).draw());
      tupletBrackets.forEach((tp) => tp.setContext(context).draw());
      const drawnItems = upperItems.concat(lowerItems);
      decorateRenderedNotes(svg, drawnItems);
    });
    styleRenderedStaves(svg);
    if (naturalSpacing) {
      container._naturalSpacingMap = {
        totalWidth: width,
        bars: spacingEntries,
      };
    }
    return true;
  }

  /**
   * Render one bar's grid into `container` (a div) as an SVG percussion stave.
   * @param {HTMLElement} container
   * @param {number[][]} grid  [drumIndex][16]
   * @param {string[]} drums   drum names (len 10, DRUMS order)
   * @param {object} opts      { cellWidth, beatsPerBar, naturalSpacing }
   */
  function renderBarNotation(container, grid, drums, opts) {
    const VF = window.VexFlow;
    if (!VF) return false;
    opts = opts || {};
    const cellWidth = opts.cellWidth || 26;
    const beatsPerBar = opts.beatsPerBar || 4;
    const barSubs = beatsPerBar * 4; // 16
    const staveWidth = barSubs * cellWidth;
    const naturalSpacing = opts.naturalSpacing === true;

    container.innerHTML = "";

    // empty bar -> still render a placeholder stave (whole-bar rest) so the
    // card height lines up with populated bars.
    // tupletBeatsOf reads `.tuplets` off its argument, and opts carries the
    // array itself ({ tuplets: [...] }) — passing opts.tuplets always
    // yielded [] and silently dropped the overlay from single-bar renders.
    const tuplets = tupletBeatsOf(opts);
    const { upperVoice, lowerVoice } = gridToEvents(
      prepareTupletGrid(grid, tuplets, drums),
      drums,
    );
    injectTupletSentinels(upperVoice, tuplets, barSubs);
    injectTupletSentinels(lowerVoice, tuplets, barSubs);
    let upperItems = buildBarTickables(VF, upperVoice, barSubs, false);
    let lowerItems = buildBarTickables(VF, lowerVoice, barSubs, true);
    // tuplet items join before rest-dedup so twin slot rests collapse,
    // and before the empty-bar check so a tuplet-only bar keeps its notes
    const tupletBrackets = [];
    for (const t of tuplets) {
      const builtUp = buildTupletBeat(VF, t, false, barSubs);
      const builtLo = buildTupletBeat(VF, t, true, barSubs);
      upperItems = upperItems.concat(builtUp.items);
      lowerItems = lowerItems.concat(builtLo.items);
      // 每组连音只画一个编号（上方声部优先），避免上下各一个 "6:4"
      if (builtUp.tuplet) tupletBrackets.push(builtUp.tuplet);
      else if (builtLo.tuplet) tupletBrackets.push(builtLo.tuplet);
    }
    if (upperItems.length === 0 && lowerItems.length === 0) {
      const restNote = new VF.StaveNote({
        keys: ["c/5"],
        duration: "1r",
        clef: "percussion",
      });
      upperItems = [
        {
          note: restNote,
          event: {
            subdivision: 0,
            subPosition: 0,
            drums: [],
            is32nd: false,
            kind: "normal",
          },
          isRest: true,
          startUnits32InBar: 0,
          durationUnits32: barSubs * 2,
        },
      ];
      lowerItems = [];
    }
    const cells32 = cellsWith32ndPairs([upperVoice, lowerVoice]);
    lowerItems = dedupeUnisonRests(VF, upperItems, lowerItems);
    const naturalLayout = naturalSpacing
      ? computeNaturalBarLayout(upperItems, lowerItems, barSubs, staveWidth)
      : null;

    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    renderer.resize(staveWidth, SVG_HEIGHT);
    const context = renderer.getContext();
    // viewBox + CSS width:100%：容器宽变化时浏览器矢量缩放谱面，
    // 窗口缩放零重渲（与 renderScoreSystem / 演奏视图同一策略）
    const svgEl = container.querySelector("svg");
    if (svgEl) {
      svgEl.setAttribute("viewBox", `0 0 ${staveWidth} ${SVG_HEIGHT}`);
      svgEl.setAttribute("preserveAspectRatio", "xMinYMid meet");
    }

    const stave = new VF.Stave(0, STAFF_Y, staveWidth);
    stave.setContext(context);
    stave.draw();

    const allVoices = [];

    function layoutVoice(items) {
      if (items.length === 0) return;
      const v = new VF.Voice({
        numBeats: beatsPerBar,
        beatValue: 4,
      }).setStrict(false);
      v.addTickables(items.map((it) => it.note));
      new VF.Formatter().joinVoices([v]).format([v], staveWidth - 20);
      // fix X per cell (or follow natural optical anchors when toggled ON)
      for (const it of items) {
        const ev = it.event;
        let targetX;
        if (naturalLayout) {
          if (naturalLayout.isWholeRest && it.isRest) {
            targetX = staveWidth / 2 - 4;
          } else {
            targetX = naturalLayout.xForUnits32(itemStartUnits32(it));
          }
        } else if (it.isRest) {
          targetX = getRestTargetX(
            it.startUnits32InBar,
            it.durationUnits32,
            cellWidth,
          );
        } else if (it.tupletSlot != null) {
          // tuplet notes sit at their slot's ratio inside the range
          const centerSub =
            it.tupletStart +
            (it.tupletSlot + 0.5) * (it.tupletSpan / it.tupletCount);
          targetX = centerSub * cellWidth - cellWidth / 4;
        } else {
          targetX =
            getFixedX(
              ev.subdivision,
              ev.subPosition,
              cellWidth,
              0,
              cells32.has(ev.subdivision),
            ) -
            cellWidth / 4;
        }
        it.note.setStave(stave);
        const desired = stave.getX() + targetX;
        const delta = desired - it.note.getAbsoluteX();
        it.note.setXShift(getXShift(it.note) + delta);
        it.visualX = desired;
      }
      allVoices.push(v);
    }

    layoutVoice(upperItems);
    layoutVoice(lowerItems);

    // beams (mirror VexFlowDrumNotation beam logic)
    const allBeams = [];
    function beamGroup(notes, stemDir) {
      if (notes.length < 2) return;
      const beams = VF.Beam.generateBeams(notes, {
        stemDirection: stemDir,
        flatBeams: true,
        groups: [new VF.Fraction(1, 4)],
      });
      allBeams.push(...beams);
    }
    function processBeams(items, stemDir) {
      const beamable = items.filter(
        (it) => it.tupletSlot == null && isBeamable(it.note) && !it.isRest,
      );
      if (beamable.length < 2) return;
      const [f, s2] = hasSixteenthByHalfBar(items, barSubs);
      const halves = splitByHalf(items, barSubs);
      halves.forEach((half, hi) => {
        const has16 = hi === 0 ? f : s2;
        const halfBeamable = half.filter(
          (it) => isBeamable(it.note) && !it.isRest,
        );
        if (halfBeamable.length < 2) return;
        if (has16) {
          const beats = splitByBeat(half, barSubs, beatsPerBar);
          for (const bn of beats) {
            if (bn.length < 2) continue;
            beamGroup(
              bn.map((it) => it.note),
              stemDir,
            );
          }
        } else {
          beamGroup(
            halfBeamable.map((it) => it.note),
            stemDir,
          );
        }
      });
    }
    processBeams(upperItems, 1);
    processBeams(lowerItems, -1);
    allBeams.push(
      ...tupletBeamsFor(VF, upperItems, 1),
      ...tupletBeamsFor(VF, lowerItems, -1),
    );

    // draw — use the SAME voices that were formatted in layoutVoice (a
    // StaveNote can only belong to one Voice; re-adding to a fresh voice
    // broke dense bars — missing noteheads / missing stems on MoF 26-27).
    for (const v of allVoices) v.draw(context, stave);
    allBeams.forEach((b) => b.setContext(context).draw());
    tupletBrackets.forEach((tp) => tp.setContext(context).draw());

    const svg = container.querySelector("svg");
    const drawnItems = upperItems.concat(lowerItems);
    decorateRenderedNotes(svg, drawnItems);
    styleRenderedStaves(svg);

    return true;
  }

  // There's a subtlety: Voice.addTickables + Formatter.format in layoutVoice already
  // ---- 符号说明行（图例）：乐曲内用到的鼓件/变体，一行内平均分开 ----
  const LEGEND_DRUM_LABELS = {
    China: { zh: "中国镲", en: "China" },
    "Crash 1": { zh: "强音镲 1", en: "Crash 1" },
    "Crash 2": { zh: "强音镲 2", en: "Crash 2" },
    "Hi-Hat Open": { zh: "开镲", en: "HH Open" },
    "Hi-Hat Closed": { zh: "踩镲", en: "HH Closed" },
    Ride: { zh: "叮叮镲", en: "Ride" },
    "Tom 1": { zh: "一嗵", en: "Tom 1" },
    "Tom 2": { zh: "二嗵", en: "Tom 2" },
    Snare: { zh: "军鼓", en: "Snare" },
    "Tom 3": { zh: "落地嗵", en: "Floor Tom" },
    Kick: { zh: "底鼓", en: "Kick" },
  };
  const LEGEND_VARIANT_LABELS = {
    normal: { zh: "", en: "" },
    ghost: { zh: "鬼音", en: "Ghost", hideDrum: true },
    accent: { zh: "重音", en: "Accent", hideDrum: true },
    grace: { zh: "倚音", en: "Grace", hideDrum: true },
    roll: { zh: "滚奏", en: "Roll", hideDrum: true },
  };

  /**
   * 渲染一行符号说明：entries = [{ drum, variant }]，variant ∈
   * normal|ghost|accent|grace|roll。整行一条连通五线谱（无小节分割线、
   * 无谱号），条目按槽位均分；符号为无符干二分符头（× 符头/开镲圆圈/
   * 鬼音缩小/重音/倚音 ♪ 与正谱同一渲染管线）。标签单语言
   * （labelLang: "zh" | "en"），水平定位在实测符头中心。
   */
  function renderLegendLine(container, entries, opts) {
    const VF = window.VexFlow;
    if (!VF || !container || !Array.isArray(entries)) return false;
    opts = opts || {};
    entries = entries.filter((e) => e && DRUM_TO_VEXFLOW[e.drum]);
    if (!entries.length) return false;
    const lang = opts.labelLang === "en" ? "en" : "zh";

    // 标签文案（单语言）；变体可标记 hideDrum：只显示变体名，不带鼓件名
    const defs = entries.map(({ drum, variant = "normal" }) => {
      const L = LEGEND_DRUM_LABELS[drum] || { zh: drum, en: drum };
      const V = LEGEND_VARIANT_LABELS[variant] || { zh: "", en: "" };
      return {
        drum,
        variant,
        text:
          lang === "en"
            ? V.hideDrum
              ? V.en
              : V.en
                ? `${L.en} ${V.en}`
                : L.en
            : V.hideDrum
              ? V.zh
              : V.zh
                ? `${L.zh}·${V.zh}`
                : L.zh,
      };
    });

    const drawLegend = (extraShift) => {
      container.innerHTML = "";
      container.classList.add("score-legend");
      const width = Math.max(240, container.clientWidth || 600);

      // 槽位等分：符号符头间距固定，视觉均匀
      const slotW = width / entries.length;

      const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
      renderer.resize(width, SVG_HEIGHT);
      const context = renderer.getContext();
      const svg = container.querySelector("svg");
      if (svg) {
        svg.setAttribute("viewBox", `0 0 ${width} ${SVG_HEIGHT}`);
        svg.setAttribute("preserveAspectRatio", "xMinYMid meet");
      }
      // 无起始/结束小节线：整行谱线连通
      const NONE_BAR = VF.Barline?.type?.NONE ?? 0;
      const stave = new VF.Stave(0, STAFF_Y, width);
      stave.setBegBarType(NONE_BAR);
      stave.setEndBarType(NONE_BAR);
      stave.setContext(context).draw();

      const centers = entries.map((_, slot) => slotW * (slot + 0.5));

      const items = defs.map(({ drum, variant }, slot) => {
        const isLower = DRUM_TO_VEXFLOW[drum].isLowerVoice === true;
        const ev = {
          drums: [{ drum, kind: variant === "grace" ? "normal" : variant }],
        };
        if (variant === "grace") ev.graceDrums = [{ drum }];
        // 实心四分符头（与正谱一致）。滚奏三斜杠/重音 > 都锚在符干上，
        // 这两个变体保留符干；其余（含鼓件本体）隐去符干只留符头
        const note = createStaveNote(VF, ev, isLower, { base: 4, dots: 0 });
        if (variant !== "roll" && variant !== "accent") {
          const stem = note.getStem?.();
          if (stem) {
            stem.setStyle?.({
              strokeStyle: "transparent",
              fillStyle: "transparent",
            });
            if (typeof stem.hide === "function") stem.hide();
          }
        }
        return { note, event: ev, visualX: centers[slot] };
      });
      const voice = new VF.Voice({
        num_beats: entries.length,
        beat_value: 4,
      }).setMode(VF.Voice.Mode.SOFT);
      voice.addTickables(items.map((it) => it.note));
      new VF.Formatter().joinVoices([voice]).format([voice], width - 40);
      items.forEach(({ note, visualX }) => {
        note.setXShift(visualX - note.getAbsoluteX() + (extraShift || 0));
      });
      voice.draw(context, stave);
      if (svg) {
        styleRenderedStaves(svg);
        decorateRenderedNotes(svg, items);
        alignAccentArticulations(svg, items);
      }
      const legendRect = container.getBoundingClientRect();
      const headCenters = [...svg.querySelectorAll("text")]
        .map((t) => {
          const code = (t.textContent || "").charCodeAt(0);
          if (code !== 57508 && code !== 57513) return null;
          const r = t.getBoundingClientRect();
          if (!r.width) return null;
          return {
            cx: r.x - legendRect.x + r.width / 2,
            cy: r.y - legendRect.y + r.height / 2,
            h: r.height,
            el: t,
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.cx - b.cx);
      return { svg, headCenters, width, slotW };
    };

    // 第一遍：量出整组符头相对容器中心的水平漂移（格式化器从谱头
    // 起点排起，左侧谱号/小节线预留空间会让整组偏右）
    let res = drawLegend(0);
    let drift = 0;
    if (res.headCenters.length) {
      drift =
        (res.headCenters[0].cx +
          res.headCenters[res.headCenters.length - 1].cx) /
          2 -
        res.width / 2;
    }
    // 第二遍：带修正量重画（偏移在 draw 前应用，装饰元素随之同步）
    if (Math.abs(drift) > 0.5) res = drawLegend(-drift);

    const { svg, headCenters } = res;

    // 鬼音示例：符头缩小（同正式谱 0.75 缩放，Snare 微右移）
    const ghostIdx = entries.findIndex((e) => e.variant === "ghost");
    if (ghostIdx >= 0 && res.headCenters[ghostIdx]?.el) {
      const g = res.headCenters[ghostIdx].el;
      const bx = parseFloat(g.getAttribute("x")) + 5;
      const by = parseFloat(g.getAttribute("y")) - 4;
      g.setAttribute(
        "transform",
        `translate(${bx}, ${by + 1.6}) scale(0.75) translate(${-bx + 2 * 0.75}, ${-by})`,
      );
    }

    // 开镲圆圈：与正式谱同一定位（符头上方），水平对齐到符头中心
    const circles = [...svg.querySelectorAll("circle")].sort(
      (a, b) =>
        parseFloat(a.getAttribute("cx")) - parseFloat(b.getAttribute("cx")),
    );
    const hhCenters = headCenters.filter(
      (_, i) => entries[i]?.drum === "Hi-Hat Open",
    );
    circles.forEach((c, i) => {
      const t = hhCenters[i];
      if (t != null) c.setAttribute("cx", String(t.cx));
    });

    defs.forEach((d, slot) => {
      const head = headCenters[slot];
      const lab = document.createElement("div");
      lab.className = "score-legend-label";
      lab.style.left = `${head != null ? head.cx : slotW * (slot + 0.5)}px`;
      const txt = document.createElement("span");
      txt.className = "score-legend-text";
      txt.textContent = d.text;
      lab.appendChild(txt);
      container.appendChild(lab);
    });
    // Bravura 字体异步就绪会改变 glyph 度量 —— 就绪后重绘一次保证
    // 符头中心量测准确（fonts.loaded 后不再递归）
    if (document.fonts && document.fonts.status !== "loaded") {
      document.fonts.ready.then(() => {
        if (container.isConnected) renderLegendLine(container, entries, opts);
      });
    }
    return true;
  }

  window.OmrStudioNotation = {
    renderBarNotation,
    renderScoreSystem,
    renderLegendLine,
    gridToEvents,
    buildTupletBeat,
    tupletBeatsOf,
    tupletRangeOf,
    tupletNotation,
    prepareTupletGrid,
    injectTupletSentinels,
    computeNaturalBarLayout,
    computeNaturalBarWeights,
    notationLayout: {
      svgHeight: SVG_HEIGHT,
      staffY: STAFF_Y,
    },
    computeAccentAlignment,
    headInkCenterOffset,
  };
})();
