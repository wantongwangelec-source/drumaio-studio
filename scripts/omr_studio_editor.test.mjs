import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(
  new URL("./omr_studio_editor.js", import.meta.url),
  "utf8",
);
const context = vm.createContext({});
vm.runInContext(source, context);
const editor = context.OmrStudioEditor;

test("routes unified uploads by format, including uppercase score names", () => {
  for (const ext of [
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
    "zip",
  ]) {
    assert.equal(editor.uploadKindOf(`song.${ext.toUpperCase()}`), "score");
  }
  for (const ext of [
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
  ]) {
    assert.equal(editor.uploadKindOf(`song.${ext}`), "media");
  }
  for (const name of [
    "song",
    "mid",
    "song.pdf",
    "song.mscz",
    "song.mid.exe",
    "",
  ]) {
    assert.equal(editor.uploadKindOf(name), "unsupported");
  }
});

test("plays and edits the fifth beat of a 5/4 score", () => {
  const grid = [Array(20).fill(0)];
  grid[0][19] = 14;
  assert.equal(editor.rollSpanInBar(grid[0], 19), 1);
  const bar = { grid, tuplets: [] };
  assert.equal(editor.barHitOffsets(bar, ["Snare"], 0.125).length, 2);
  const migrated = editor.migrateRangeGridToTuplet(grid, ["Snare"], 16, 4, 3);
  assert.equal(migrated.hits[0].slot, 2);
  assert.equal(migrated.grid[0][19], 0);
  assert.deepEqual(
    { ...editor.tupletRangeOf({ start: 16, len: 4 }, 20) },
    { start: 16, len: 4 },
  );
});

test("a 3/4 roll stops at its actual bar boundary", () => {
  assert.equal(editor.rollSpanInBar(Array(12).fill(0), 11), 1);
});

test("moves a keyboard selection across bar boundaries", () => {
  const dimensions = { bars: 3, drums: 10, cells: 16 };
  assert.deepEqual(
    {
      ...editor.moveSelection({ bar: 2, drum: 4, cell: 0 }, "left", dimensions),
    },
    { bar: 1, drum: 4, cell: 15 },
  );
  assert.deepEqual(
    {
      ...editor.moveSelection(
        { bar: 2, drum: 4, cell: 15 },
        "right",
        dimensions,
      ),
    },
    { bar: 3, drum: 4, cell: 0 },
  );
  assert.deepEqual(
    { ...editor.moveSelection({ bar: 1, drum: 0, cell: 0 }, "up", dimensions) },
    { bar: 1, drum: 0, cell: 0 },
  );
});

test("maps editing shortcuts to Drummer cell states", () => {
  assert.equal(editor.stateForShortcut("1", 0), 1);
  assert.equal(editor.stateForShortcut("6", 1), 6);
  assert.equal(editor.stateForShortcut("g", 1), 2);
  assert.equal(editor.stateForShortcut("f", 1), 3);
  assert.equal(editor.stateForShortcut(" ", 0), 1);
  assert.equal(editor.stateForShortcut("Enter", 1), 0);
  assert.equal(editor.stateForShortcut("Delete", 4), 0);
  assert.equal(editor.stateForShortcut("q", 1), null);
});

test("maps ghost 32nd-note shortcuts and the G ghost toggle", () => {
  assert.equal(editor.stateForShortcut("7", 0), 7);
  assert.equal(editor.stateForShortcut("8", 0), 8);
  assert.equal(editor.stateForShortcut("9", 0), 9);
  // G flips the ghost attribute on 32nd-note states
  assert.equal(editor.stateForShortcut("g", 4), 7);
  assert.equal(editor.stateForShortcut("g", 5), 8);
  assert.equal(editor.stateForShortcut("g", 6), 9);
  assert.equal(editor.stateForShortcut("g", 7), 4);
  assert.equal(editor.stateForShortcut("g", 8), 5);
  assert.equal(editor.stateForShortcut("g", 9), 6);
  // plain states keep the legacy "set ghost" behavior
  assert.equal(editor.stateForShortcut("g", 2), 2);
});

test("maps accent shortcut while preserving 16th and 32nd timing", () => {
  assert.equal(editor.stateForShortcut("a", 0), 10);
  assert.equal(editor.stateForShortcut("A", 1), 10);
  assert.equal(editor.stateForShortcut("a", 2), 10);
  assert.equal(editor.stateForShortcut("a", 3), 10);
  assert.equal(editor.stateForShortcut("a", 4), 11);
  assert.equal(editor.stateForShortcut("a", 7), 11);
  assert.equal(editor.stateForShortcut("a", 5), 12);
  assert.equal(editor.stateForShortcut("a", 8), 12);
  assert.equal(editor.stateForShortcut("a", 6), 13);
  assert.equal(editor.stateForShortcut("a", 9), 13);
  assert.equal(editor.stateForShortcut("a", 10), 1);
  assert.equal(editor.stateForShortcut("a", 11), 4);
  assert.equal(editor.stateForShortcut("a", 12), 5);
  assert.equal(editor.stateForShortcut("a", 13), 6);
});

test("maps normal, ghost and accent states to shared playback gain", () => {
  assert.equal(editor.volumeMultiplierForCellState(1), 1);
  assert.equal(editor.volumeMultiplierForCellState(3), 1);
  for (const state of [2, 7, 8, 9]) {
    assert.equal(editor.volumeMultiplierForCellState(state), 0.3);
  }
  for (const state of [10, 11, 12, 13]) {
    assert.equal(editor.volumeMultiplierForCellState(state), 1.2);
  }
  assert.equal(editor.volumeMultiplierForTupletKind(1), 1);
  assert.equal(editor.volumeMultiplierForTupletKind(2), 0.3);
  assert.equal(editor.volumeMultiplierForTupletKind(3), 1.2);
});

test("cycles double-click through ghost-preserving 32nd-note rings", () => {
  // plain ring: normal -> double -> first -> second -> normal
  assert.equal(editor.nextDoubleClickState(0), 1);
  assert.equal(editor.nextDoubleClickState(1), 4);
  assert.equal(editor.nextDoubleClickState(4), 5);
  assert.equal(editor.nextDoubleClickState(5), 6);
  assert.equal(editor.nextDoubleClickState(6), 1);
  // grace enters the plain ring (no ghost-grace 32nds)
  assert.equal(editor.nextDoubleClickState(3), 4);
  // ghost ring keeps the ghost attribute
  assert.equal(editor.nextDoubleClickState(2), 7);
  assert.equal(editor.nextDoubleClickState(7), 8);
  assert.equal(editor.nextDoubleClickState(8), 9);
  assert.equal(editor.nextDoubleClickState(9), 2);
  assert.equal(editor.nextDoubleClickState(10), 11);
  assert.equal(editor.nextDoubleClickState(11), 12);
  assert.equal(editor.nextDoubleClickState(12), 13);
  assert.equal(editor.nextDoubleClickState(13), 10);
});

test("cycles long-press note attributes while preserving timing", () => {
  assert.equal(editor.nextLongPressState(1), 2);
  assert.equal(editor.nextLongPressState(2), 3);
  assert.equal(editor.nextLongPressState(3), 10);
  // 十六分环多一站滚奏：10 → 14 → 1
  assert.equal(editor.nextLongPressState(10), 14);
  assert.equal(editor.nextLongPressState(14), 1);
  assert.equal(editor.nextLongPressState(4), 7);
  assert.equal(editor.nextLongPressState(7), 11);
  assert.equal(editor.nextLongPressState(11), 4);
  assert.equal(editor.nextLongPressState(5), 8);
  assert.equal(editor.nextLongPressState(8), 12);
  assert.equal(editor.nextLongPressState(12), 5);
  assert.equal(editor.nextLongPressState(6), 9);
  assert.equal(editor.nextLongPressState(9), 13);
  assert.equal(editor.nextLongPressState(13), 6);
  assert.equal(editor.nextLongPressState(0), null);
});

test("computes roll spans to the next hit or bar end", () => {
  const row = new Array(16).fill(0);
  row[0] = 14; // 滚奏
  row[3] = 1; // 下一击打
  row[8] = 14; // 滚到小节末（受 1 拍上限）
  assert.equal(editor.rollSpanInBar(row, 0), 3);
  // 与记谱时值一致：1/4 小节（1 拍）封顶，不铺满整小节
  assert.equal(editor.rollSpanInBar(row, 8), 4);
  row[9] = 1;
  assert.equal(editor.rollSpanInBar(row, 8), 1);
});

test("expands roll cells into 32nd hits in barHitOffsets", () => {
  const drums = ["Snare", "Kick"];
  const bar = {
    grid: [
      // 滚奏跨 2 格（下一击打在格 2）→ 4 个 32 分击打
      Object.assign(new Array(16).fill(0), { 0: 14, 2: 1 }),
      new Array(16).fill(0),
    ],
    tuplets: [],
  };
  const hits = editor.barHitOffsets(bar, drums, 0.125);
  const snare = hits.filter((h) => h.drum === "Snare");
  // 4 个滚奏 32 分击打（0/0.0625/0.125/0.1875）+ 格 2 的普通击打
  assert.equal(snare.length, 5);
  assert.ok(Math.abs(snare[0].offset - 0) < 1e-9);
  assert.ok(Math.abs(snare[1].offset - 0.0625) < 1e-9);
  assert.ok(Math.abs(snare[3].offset - 0.1875) < 1e-9);
  assert.ok(Math.abs(snare[4].offset - 0.25) < 1e-9);
});

test("enumerates bar hits from the grid, skipping tuplet beats", () => {
  const drums = ["Snare", "Kick"];
  const grid = [
    [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
  ];
  // enumeration is row-major: every snare hit first, then every kick hit
  const hits = [...editor.barHitOffsets({ grid }, drums, 0.25)];
  assert.deepEqual(
    hits.map((h) => [h.drum, h.state, h.offset]),
    [
      ["Snare", 1, 0],
      ["Snare", 1, 1],
      ["Snare", 1, 2],
      ["Snare", 1, 3],
      ["Kick", 1, 2],
    ],
  );
});

// vm-realm values need a JSON round-trip before deepStrictEqual (see the
// plain() note in omr_studio_notation.test.mjs)
const plain = (x) => JSON.parse(JSON.stringify(x));

test("tupletRangeOf resolves legacy whole-beat overlays and clamps ranges", () => {
  assert.deepEqual(plain(editor.tupletRangeOf({ beat: 1, count: 3 })), {
    start: 0,
    len: 4,
  });
  assert.deepEqual(plain(editor.tupletRangeOf({ beat: 3, count: 6 })), {
    start: 8,
    len: 4,
  });
  assert.deepEqual(
    plain(editor.tupletRangeOf({ start: 6, len: 6, count: 5 })),
    { start: 6, len: 6 },
  );
  // len defaults to one beat; ranges never run past the bar
  assert.deepEqual(plain(editor.tupletRangeOf({ start: 14, count: 5 })), {
    start: 14,
    len: 2,
  });
});

test("creating a tuplet migrates the range's grid hits to nearest slots", () => {
  const drums = ["Hi-Hat Closed", "Snare", "Kick"];
  const grid = [
    // beat 2 (cells 4-7) carries an 8th hi-hat + ghost snare on cell 5,
    // plus a plain snare on beat 4 to prove untouched beats survive
    [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    Array(16).fill(0),
  ];
  const { hits, grid: out } = editor.migrateRangeGridToTuplet(
    grid,
    drums,
    4,
    4,
    3,
  );
  // triplet slots for cells 4/5/6/7 quantize to 0/1/2/2
  assert.deepEqual(
    plain(hits).map((h) => [h.slot, h.drums]),
    [
      [0, { "Hi-Hat Closed": 1 }],
      [1, { Snare: 2 }],
    ],
  );
  // the range's grid cells are cleared in the copy, source stays intact
  assert.deepEqual([...out[0].slice(4, 8)], [0, 0, 0, 0]);
  assert.deepEqual([...out[1].slice(4, 8)], [0, 0, 0, 0]);
  assert.equal(grid[0][4], 1);
  // beats outside the overlay keep their notes
  assert.equal(out[1][12], 1);
});

test("migrating a cross-beat range spreads hits by len over count", () => {
  const drums = ["Snare"];
  // six notes over cells 8..13 (len 6): cell 9 -> round(1*6/6)=1
  const { hits, grid: out } = editor.migrateRangeGridToTuplet(
    [[0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0]],
    drums,
    8,
    6,
    6,
  );
  assert.deepEqual(plain(hits), [{ slot: 1, drums: { Snare: 2 } }]);
  assert.deepEqual([...out[0].slice(8, 14)], [0, 0, 0, 0, 0, 0]);
});

test("migrating to a sextuplet spreads hits across six slots", () => {
  const drums = ["Snare", "Kick"];
  const grid = [
    [0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ];
  // cells 4/6 -> sextuplet slots round(0*1.5)=0 and round(2*1.5)=3
  const { hits } = editor.migrateRangeGridToTuplet(grid, drums, 4, 4, 6);
  assert.deepEqual(
    plain(hits).map((h) => [h.slot, h.drums]),
    [
      [0, { Snare: 1, Kick: 1 }],
      [3, { Snare: 1 }],
    ],
  );
  // grace/32nd states degrade to plain notes (state 5 -> 1)
  const degraded = editor.migrateRangeGridToTuplet(
    [[0, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ["Snare"],
    4,
    4,
    6,
  );
  assert.deepEqual(plain(degraded.hits), [{ slot: 0, drums: { Snare: 1 } }]);
});

test("migrating an accented grid hit preserves accent in the tuplet", () => {
  const { hits, grid } = editor.migrateRangeGridToTuplet(
    [[10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ["Snare"],
    0,
    4,
    3,
  );
  assert.deepEqual(plain(hits), [{ slot: 0, drums: { Snare: 3 } }]);
  assert.equal(grid[0][0], 0);
});

test("tuplet overlay hits play at slot ratios; the range's grid is ignored", () => {
  const drums = ["Snare", "Kick"];
  const grid = [
    // beat 1 grid cells would be ghost notes if not overlaid; beat 4 keeps
    // a plain 16th hit so we can assert non-tuplet beats still fire
    [2, 2, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    Array(16).fill(0),
  ];
  const bar = {
    grid,
    tuplets: [
      {
        beat: 1,
        count: 3,
        hits: [
          { slot: 0, drums: { Snare: 1 } },
          { slot: 1, drums: { Snare: 2, Kick: 1 } },
          { slot: 2, drums: { Snare: 1 } },
        ],
      },
    ],
  };
  const hits = [...editor.barHitOffsets(bar, drums, 0.25)];
  assert.deepEqual(
    hits.map((h) => [h.drum, h.state, Math.round(h.offset * 1e6) / 1e6]),
    [
      // enumeration is per drum row: grid hits (skipping tuplet ranges)
      // first, then that row's overlay hits. Triplet slots sit at 0, 1/3,
      // 2/3 of the beat (cellDur = 0.25)
      ["Snare", 1, 3],
      ["Snare", 1, 0],
      ["Snare", 2, 0.333333],
      ["Snare", 1, 0.666667],
      ["Kick", 1, 0.333333],
    ],
  );
});

test("tuplet accent hits map to the shared accent state in playback", () => {
  const hits = editor.barHitOffsets(
    {
      grid: [Array(16).fill(0)],
      tuplets: [
        {
          start: 0,
          len: 4,
          count: 3,
          hits: [{ slot: 1, drums: { Snare: 3 } }],
        },
      ],
    },
    ["Snare"],
    0.25,
  );
  assert.deepEqual(plain(hits), [{ drum: "Snare", state: 10, offset: 1 / 3 }]);
});

test("row-scoped tuplets freeze only their rows' grid", () => {
  const drums = ["Snare", "Kick"];
  // snare-scoped quintuplet over cells 4-7: snare grid skipped + overlay
  // ratios; kick row keeps playing its plain 16ths inside the range
  const bar = {
    grid: [
      [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ],
    tuplets: [
      {
        start: 4,
        len: 4,
        count: 5,
        rows: ["Snare"],
        hits: [{ slot: 2, drums: { Snare: 1 } }],
      },
    ],
  };
  const hits = [...editor.barHitOffsets(bar, drums, 0.25)];
  const round = (x) => Math.round(x * 1e6) / 1e6;
  assert.deepEqual(
    hits.map((h) => [h.drum, h.state, round(h.offset)]),
    [
      ["Snare", 1, 1.4], // slot 2 -> cell 4+1.6 = 5.6
      ["Kick", 1, 1], // unscoped row keeps its plain 16th
    ],
  );
  assert.deepEqual(plain(editor.tupletRowsOf(bar.tuplets[0], drums)), [
    "Snare",
  ]);
  assert.equal(editor.tupletRowsOf({ start: 0 }, drums), null); // no rows = all
  assert.equal(
    editor.tupletRowsOf({ rows: ["Kick", "Nope"] }, drums) instanceof Array,
    true,
  );
  assert.equal(editor.tupletCoversDrum(bar.tuplets[0], "Kick", drums), false);
  assert.equal(editor.tupletCoversDrum(bar.tuplets[0], "Snare", drums), true);
  assert.equal(editor.tupletCoversDrum({ start: 0 }, "Kick", drums), true); // no rows = all
});

test("migrateRangeGridToTuplet only migrates scoped rows", () => {
  const drums = ["Snare", "Kick"];
  const grid = [
    [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ];
  const { hits, grid: out } = editor.migrateRangeGridToTuplet(
    grid,
    drums,
    4,
    4,
    3,
    ["Snare"],
  );
  assert.deepEqual(plain(hits), [{ slot: 0, drums: { Snare: 1 } }]);
  // snare row cleared inside the copy, kick row untouched
  assert.equal(out[0][4], 0);
  assert.equal(out[1][4], 1);
});

test("wide-range tuplets place hits by start + slot*len/count", () => {
  const drums = ["Snare"];
  // quintuplet over the last two beats (cells 8..15): slot k at 8 + k*8/5
  const bar = {
    grid: [Array(16).fill(0)],
    tuplets: [
      {
        start: 8,
        len: 8,
        count: 5,
        hits: [
          { slot: 0, drums: { Snare: 1 } },
          { slot: 2, drums: { Snare: 1 } },
          { slot: 4, drums: { Snare: 2 } },
        ],
      },
    ],
  };
  const hits = [...editor.barHitOffsets(bar, drums, 0.25)];
  const round = (x) => Math.round(x * 1e6) / 1e6;
  assert.deepEqual(
    hits.map((h) => [h.drum, h.state, round(h.offset)]),
    [
      ["Snare", 1, 2], // slot 0 -> cell 8
      ["Snare", 1, 2.8], // slot 2 -> cell 8+3.2 = 11.2 -> 2.8s
      ["Snare", 2, 3.6], // slot 4 -> cell 8+6.4 = 14.4 -> 3.6s
    ],
  );
});

test("maintains bounded undo and redo history", () => {
  const history = editor.createHistory(2);
  history.push({ before: 0, after: 1 });
  history.push({ before: 1, after: 2 });
  history.push({ before: 2, after: 3 });
  assert.equal(history.undo().before, 2);
  assert.equal(history.undo().before, 1);
  assert.equal(history.undo(), null);
  assert.equal(history.redo().after, 2);
  history.push({ before: 2, after: 4 });
  assert.equal(history.canRedo, false);
});

test("converts offset ruler drag distance to millisecond precision", () => {
  assert.equal(editor.offsetFromDrag(360, 50, 100), 860);
  assert.equal(editor.offsetFromDrag(360, -25, 100), 110);
  assert.equal(editor.offsetFromDrag(360, 0.44, 100, true), 364);
  assert.equal(editor.offsetToPixels(750, 120), 90);
});

test("groups score bars into printable systems and pages", () => {
  const bars = Array.from({ length: 27 }, (_, index) => index + 1);
  const pages = editor.groupScorePages(bars, 4, 3);
  assert.equal(pages.length, 3);
  assert.deepEqual([...pages[0][0]], [1, 2, 3, 4]);
  assert.deepEqual([...pages[2][0]], [25, 26, 27]);
});

test("keeps an incomplete final score system at its natural width", () => {
  assert.equal(editor.scoreSystemWidthPercent(1244, 1244), 100);
  assert.ok(
    Math.abs(editor.scoreSystemWidthPercent(341, 1244) - 341 / 12.44) < 1e-9,
  );
  assert.equal(editor.scoreSystemWidthPercent(1600, 1244), 100);
});

test("selects readable score-page layouts for landscape and portrait PDF", () => {
  assert.deepEqual(
    { ...editor.pdfPageLayout("landscape") },
    {
      orientation: "landscape",
      barsPerSystem: 4,
      systemsPerPage: 6,
      firstPageSystems: 5,
      pageWidthMm: 297,
      pageHeightMm: 210,
    },
  );
  assert.deepEqual(
    { ...editor.pdfPageLayout("portrait") },
    {
      orientation: "portrait",
      barsPerSystem: 4,
      systemsPerPage: 11,
      firstPageSystems: 10,
      pageWidthMm: 210,
      pageHeightMm: 297,
    },
  );
  assert.equal(editor.pdfPageLayout("unknown").orientation, "landscape");
});

test("fits fewer systems on the header page than on later pages", () => {
  const bars = Array.from({ length: 21 }, (_, index) => index + 1);
  const pages = editor.groupScorePages(bars, 4, 3, 2);
  assert.equal(pages[0].length, 2);
  assert.equal(pages[1].length, 3);
});

test("builds a stable landscape score window around the playing bar", () => {
  assert.deepEqual(
    { ...editor.scoreSystemWindow(17, 1, 4) },
    { startBar: 1, endBar: 4, nextStartBar: 5 },
  );
  assert.deepEqual(
    { ...editor.scoreSystemWindow(17, 8, 4) },
    { startBar: 5, endBar: 8, nextStartBar: 9 },
  );
  assert.deepEqual(
    { ...editor.scoreSystemWindow(17, 17, 4) },
    { startBar: 17, endBar: 17, nextStartBar: null },
  );
});

test("builds contiguous score systems without dropping or repeating bars", () => {
  assert.deepEqual(
    Array.from(editor.scoreSystemRanges(10, 4), (range) => ({ ...range })),
    [
      { startBar: 1, endBar: 4 },
      { startBar: 5, endBar: 8 },
      { startBar: 9, endBar: 10 },
    ],
  );
  assert.deepEqual(
    Array.from(editor.scoreSystemRanges(1, 4), (range) => ({ ...range })),
    [{ startBar: 1, endBar: 1 }],
  );
});

test("uses a two-bar opening system before four-bar systems", () => {
  assert.deepEqual(
    Array.from(editor.scoreSystemRanges(11, 4, 2), (range) => ({ ...range })),
    [
      { startBar: 1, endBar: 2 },
      { startBar: 3, endBar: 6 },
      { startBar: 7, endBar: 10 },
      { startBar: 11, endBar: 11 },
    ],
  );
  assert.deepEqual(
    Array.from(editor.scoreSystemRanges(1, 4, 2), (range) => ({ ...range })),
    [{ startBar: 1, endBar: 1 }],
  );
});

test("collapses only leading empty bars into one display bar", () => {
  const emptyGrid = () => [Array(16).fill(0), Array(16).fill(0)];
  const hitGrid = () => [[1, ...Array(15).fill(0)], Array(16).fill(0)];
  const bars = [
    { bar: 1, grid: emptyGrid() },
    { bar: 2, grid: emptyGrid() },
    { bar: 3, grid: emptyGrid() },
    { bar: 4, grid: hitGrid() },
    { bar: 5, grid: emptyGrid() },
  ];
  const display = editor.performanceDisplayBars(bars);
  assert.deepEqual(
    Array.from(display, ({ bar, startBar, endBar, coveredBars }) => ({
      bar,
      startBar,
      endBar,
      coveredBars,
    })),
    [
      { bar: 1, startBar: 1, endBar: 3, coveredBars: 3 },
      { bar: 4, startBar: 4, endBar: 4, coveredBars: 1 },
      { bar: 5, startBar: 5, endBar: 5, coveredBars: 1 },
    ],
  );
  assert.deepEqual(
    Array.from(editor.groupPerformanceSystems(display, 2), (system) =>
      Array.from(system, (bar) => bar.startBar),
    ),
    [[1, 4], [5]],
  );
});

test("keeps the display cursor continuous across real bar boundaries", () => {
  const grid = [Array(16).fill(0)];
  const display = editor.performanceDisplayBars([
    { bar: 1, grid },
    { bar: 2, grid: [[1, ...Array(15).fill(0)]] },
  ]);
  const options = {
    cellsPerBar: 16,
    cellWidth: 17,
    barPadding: 12,
    leftInset: 58,
    rightInset: 22,
  };
  const before = editor.scoreDisplayCursorFraction(1, 15, 1, display, options);
  const after = editor.scoreDisplayCursorFraction(2, 0, 0, display, options);
  assert.equal(before, after);
});

test("marks 32nd-note bars as double width and packs systems by width", () => {
  const plain = () => [[1, ...Array(15).fill(0)]];
  const with32nd = () => [[1, ...Array(6).fill(0), 5, 6, ...Array(7).fill(0)]];
  const bars = [
    { bar: 1, grid: plain() },
    { bar: 2, grid: plain() },
    { bar: 3, grid: with32nd() },
    { bar: 4, grid: plain() },
    { bar: 5, grid: plain() },
  ];
  const display = editor.performanceDisplayBars(bars);
  assert.deepEqual(
    Array.from(display, (b) => b.widthUnits),
    [1, 1, 2, 1, 1],
  );
  // 4-unit systems: [1,2,3(×2)] fills a row, [4,5] starts the next
  assert.deepEqual(
    Array.from(editor.groupPerformanceSystems(display, 4), (system) =>
      Array.from(system, (b) => b.bar),
    ),
    [
      [1, 2, 3],
      [4, 5],
    ],
  );
  // the same weighted packing drives PDF pagination
  const pages = editor.groupScorePages(display, 4, 1);
  assert.deepEqual(
    Array.from(pages[0][0], (b) => b.bar),
    [1, 2, 3],
  );
});

test("forces a system break at manual segmentation bars", () => {
  const grid = () => [[1, ...Array(15).fill(0)]];
  const bars = [1, 2, 3, 4, 5, 6, 7, 8].map((bar) => ({ bar, grid: grid() }));
  const display = editor.performanceDisplayBars(bars);
  const barLists = (systems) =>
    Array.from(systems, (s) => Array.from(s, (b) => b.bar));
  // break before bar 3: systems become [1,2] [3,4,5,6] [7,8]
  assert.deepEqual(barLists(editor.groupPerformanceSystems(display, 4, [3])), [
    [1, 2],
    [3, 4, 5, 6],
    [7, 8],
  ]);
  // no break before bar 1 (already a system start) — harmless
  assert.deepEqual(
    barLists(editor.groupPerformanceSystems(display, 4, [1, 3])),
    [
      [1, 2],
      [3, 4, 5, 6],
      [7, 8],
    ],
  );
});

test("spaces the cursor twice as wide inside a 32nd-note bar", () => {
  const plain = () => [[1, ...Array(15).fill(0)]];
  const with32nd = () => [[1, ...Array(6).fill(0), 5, 6, ...Array(7).fill(0)]];
  const display = editor.performanceDisplayBars([
    { bar: 1, grid: plain() },
    { bar: 2, grid: with32nd() },
    { bar: 3, grid: plain() },
  ]);
  const options = {
    cellsPerBar: 16,
    cellWidth: 17,
    barPadding: 12,
    leftInset: 58,
    rightInset: 22,
  };
  // with units [1,2,1] the system is 4 units wide; bar 2 spans half the
  // row (double width) and the pointer maps its interior back to bar 2
  const atBar2Cell0 = editor.scoreDisplayCursorFraction(
    2,
    0,
    0,
    display,
    options,
  );
  const atBar3Cell0 = editor.scoreDisplayCursorFraction(
    3,
    0,
    0,
    display,
    options,
  );
  assert.ok(atBar2Cell0 > 0.25, `bar2 starts past 25% (${atBar2Cell0})`);
  assert.ok(
    atBar3Cell0 - atBar2Cell0 > 0.4,
    `bar2 spans most of the row (${atBar2Cell0} -> ${atBar3Cell0})`,
  );
  const mapped = editor.scoreDisplayPointerCell(
    atBar2Cell0 + 0.05,
    display,
    options,
  );
  assert.equal(mapped.bar, 2);
});

test("maps a collapsed display bar back to its covered real bar and cell", () => {
  const empty = (bar) => ({ bar, grid: [Array(16).fill(0)] });
  const display = editor.performanceDisplayBars([
    empty(1),
    empty(2),
    empty(3),
    { bar: 4, grid: [[1, ...Array(15).fill(0)]] },
  ]);
  const options = {
    cellsPerBar: 16,
    cellWidth: 17,
    barPadding: 12,
    leftInset: 58,
    rightInset: 22,
  };
  const middleOfCollapsed = editor.scoreDisplayCursorFraction(
    2,
    8,
    0,
    display,
    options,
  );
  assert.deepEqual(
    { ...editor.scoreDisplayPointerCell(middleOfCollapsed, display, options) },
    { bar: 2, cell: 8 },
  );
});

test("computes a continuous score scroll target around the playhead", () => {
  assert.equal(editor.scoreScrollTarget(400, 130, 0, 500), 150);
  assert.equal(editor.scoreScrollTarget(400, 130, 1, 500), 280);
  assert.equal(editor.scoreScrollTarget(80, 130, 0, 500), 0);
});

test("maps the playing cell to a normalized landscape cursor position", () => {
  assert.equal(editor.scoreCursorFraction(5, 0, 0, 5, 4), 0);
  assert.equal(editor.scoreCursorFraction(6, 8, 0.5, 5, 4), 0.375 + 0.5 / 64);
  assert.equal(editor.scoreCursorFraction(8, 15, 1, 5, 4), 1);
});

test("keeps cursor and pointer mapping inside per-bar score padding", () => {
  const options = {
    cellsPerBar: 16,
    cellWidth: 17,
    barPadding: 12,
    leftInset: 38,
    rightInset: 22,
  };
  const start = editor.scoreCursorVisualFraction(1, 0, 0, 1, 4, options);
  const secondBar = editor.scoreCursorVisualFraction(2, 0, 0, 1, 4, options);
  const end = editor.scoreCursorVisualFraction(4, 15, 1, 1, 4, options);
  assert.ok(start > 0);
  assert.ok(secondBar > start);
  assert.ok(end < 1);

  assert.deepEqual(
    { ...editor.scorePointerCell(start, 1, 4, options) },
    { bar: 1, cell: 0 },
  );
  assert.deepEqual(
    { ...editor.scorePointerCell(secondBar, 1, 4, options) },
    { bar: 2, cell: 0 },
  );
  assert.deepEqual(
    { ...editor.scorePointerCell(end, 1, 4, options) },
    { bar: 4, cell: 15 },
  );
});

test("prefers MP4 recording and falls back to WebM without lying about format", () => {
  const mp4 = editor.pickRecordingFormat((type) =>
    type.startsWith("video/mp4"),
  );
  assert.equal(mp4.extension, "mp4");
  assert.match(mp4.mimeType, /^video\/mp4/);

  const webm = editor.pickRecordingFormat((type) =>
    type.startsWith("video/webm"),
  );
  assert.equal(webm.extension, "webm");
  assert.match(webm.mimeType, /^video\/webm/);

  assert.equal(
    editor.pickRecordingFormat(() => false),
    null,
  );
});

test("isolates the requested dynamic-score recording source", () => {
  assert.deepEqual(
    { ...editor.recordingSourceGains("original") },
    { bgm: 1, stems: 0, drums: 1 },
  );
  assert.deepEqual(
    { ...editor.recordingSourceGains("stems") },
    { bgm: 0, stems: 1, drums: 1 },
  );
  assert.deepEqual(
    { ...editor.recordingSourceGains("unknown") },
    { bgm: 1, stems: 0, drums: 1 },
  );
});

test("lays out a virtual scrolling sheet for the 1080p recording", () => {
  const layout = editor.performanceRecordingLayout();
  assert.equal(layout.width, 1920);
  assert.equal(layout.height, 1080);
  assert.equal(layout.scoreX, 58);
  assert.equal(layout.scoreWidth, 1804);
  assert.ok(Math.abs(layout.scoreHeight - (1804 * 130) / 1244) < 0.001);
  // several system rows fit the camera window, like the on-screen dialog
  const visibleRows = Math.floor(layout.height / layout.rowHeight);
  assert.ok(visibleRows >= 4, `expected 4+ visible rows, got ${visibleRows}`);
  // the sheet header keeps dialog proportions and scrolls with the sheet
  assert.ok(layout.headerHeight > layout.rowHeight);
  assert.ok(layout.headerHeight < layout.rowHeight * 2.2);
  assert.equal(layout.cursorWidth, 24);
});

// ---- 圈选力度渐变（渐强/渐弱，全局扁平、可跨小节） ----
// vm 上下文里的对象 prototype 与宿主不同，deepStrictEqual 会拒收——
// 统一 JSON 拷回宿主 realm 再比较
const plainDyn = (x) => JSON.parse(JSON.stringify(x));

test("cycleDynamicsList cycles crescendo, diminuendo and off", () => {
  const first = editor.cycleDynamicsList([], 4, 4, null, 32);
  assert.equal(first.mode, "cresc");
  assert.equal(first.list.length, 1);
  assert.deepEqual(plainDyn(first.list[0]), {
    start: 4,
    len: 4,
    mode: "cresc",
  });

  const second = editor.cycleDynamicsList(first.list, 4, 4, null, 32);
  assert.equal(second.mode, "dim");
  assert.equal(second.list[0].mode, "dim");

  const third = editor.cycleDynamicsList(second.list, 4, 4, null, 32);
  assert.equal(third.mode, null);
  assert.equal(third.list.length, 0);
});

test("cycleDynamicsList spans bars with one flat entry", () => {
  // 全局 14–21（bar0 尾 + bar1 头，2 小节共 32 格）
  const first = editor.cycleDynamicsList([], 14, 8, null, 32);
  assert.deepEqual(plainDyn(first.list[0]), {
    start: 14,
    len: 8,
    mode: "cresc",
  });
  // 同范围再击 → dim；越界长度被钳到结尾
  const second = editor.cycleDynamicsList(first.list, 14, 8, null, 32);
  assert.equal(second.list[0].mode, "dim");
  assert.equal(second.list[0].len, 8);
});

test("cycleDynamicsList keeps disjoint-row entries and replaces overlaps", () => {
  const snare = editor.cycleDynamicsList([], 0, 4, ["Snare"], 32).list;
  const both = editor.cycleDynamicsList(snare, 2, 4, ["Kick"], 32).list;
  // 行不相交 → 共存
  assert.equal(both.length, 2);
  // 行相交且范围重叠 → 替换为一条（rows 保持传入顺序）
  const replaced = editor.cycleDynamicsList(both, 2, 4, ["Snare", "Kick"], 32);
  assert.equal(replaced.list.length, 1);
  assert.deepEqual(plainDyn(replaced.list[0].rows), ["Snare", "Kick"]);
});

test("dynamicsFactorAt ramps 0.1 to 1.2 and honors row scope", () => {
  const cresc = [{ start: 0, len: 4, mode: "cresc", rows: ["Snare"] }];
  assert.ok(editor.dynamicsFactorAt(cresc, 0, "Snare") === 0.1);
  assert.ok(Math.abs(editor.dynamicsFactorAt(cresc, 3, "Snare") - 1.2) < 1e-9);
  assert.ok(
    Math.abs(editor.dynamicsFactorAt(cresc, 1.5, "Snare") - 0.65) < 1e-9,
  );
  // 范围外 / 非圈选行 → 1
  assert.equal(editor.dynamicsFactorAt(cresc, 5, "Snare"), 1);
  assert.equal(editor.dynamicsFactorAt(cresc, 0, "Kick"), 1);

  const dim = [{ start: 0, len: 4, mode: "dim" }];
  assert.ok(Math.abs(editor.dynamicsFactorAt(dim, 0, "Snare") - 1.2) < 1e-9);
  assert.ok(Math.abs(editor.dynamicsFactorAt(dim, 3, "Snare") - 0.1) < 1e-9);

  // 跨小节区间按全局格位取相位
  const cross = [{ start: 14, len: 8, mode: "cresc" }];
  assert.ok(editor.dynamicsFactorAt(cross, 14, "Snare") === 0.1);
  assert.ok(Math.abs(editor.dynamicsFactorAt(cross, 21, "Snare") - 1.2) < 1e-9);
});

test("scoreNaturalCursorFraction and scoreNaturalPointerCell interpolate and invert non-uniform anchors", () => {
  const spacingMap = {
    totalWidth: 600,
    bars: [
      {
        startBar: 1,
        endBar: 1,
        coveredBars: 1,
        barStartX: 40,
        barWidth: 200,
        contentStartX: 52,
        contentWidth: 176,
        anchors: [
          { u32: 0, x: 8 },
          { u32: 16, x: 56 },
          { u32: 32, x: 168 },
        ],
      },
      {
        startBar: 2,
        endBar: 2,
        coveredBars: 1,
        barStartX: 240,
        barWidth: 340,
        contentStartX: 252,
        contentWidth: 316,
        anchors: [
          { u32: 0, x: 8 },
          { u32: 16, x: 188 },
          { u32: 32, x: 308 },
        ],
      },
    ],
  };

  // Bar 1 cell 0 start sits at (52 + 8) / 600 = 0.1
  const f1c0 = editor.scoreNaturalCursorFraction(1, 0, 0, spacingMap, 16);
  assert.ok(Math.abs(f1c0 - 60 / 600) < 1e-6);

  // Bar 1 cell 8 (u32=16) sits at (52 + 56) / 600 = 0.18
  const f1c8 = editor.scoreNaturalCursorFraction(1, 8, 0, spacingMap, 16);
  assert.ok(Math.abs(f1c8 - 108 / 600) < 1e-6);

  // Bar 2 cell 8 midpoint advances monotonically
  const f2c8a = editor.scoreNaturalCursorFraction(2, 8, 0, spacingMap, 16);
  const f2c8b = editor.scoreNaturalCursorFraction(2, 8, 0.5, spacingMap, 16);
  assert.ok(f2c8b > f2c8a);

  // Round-trip pointer seek hits exact { bar, cell }
  for (const [bar, cell] of [
    [1, 0],
    [1, 4],
    [1, 8],
    [1, 12],
    [2, 0],
    [2, 8],
    [2, 15],
  ]) {
    const frac = editor.scoreNaturalCursorFraction(bar, cell, 0.5, spacingMap, 16);
    const picked = plainDyn(editor.scoreNaturalPointerCell(frac, spacingMap, 16));
    assert.deepEqual(picked, { bar, cell }, `round-trip failed for bar=${bar}, cell=${cell}`);
  }
});
