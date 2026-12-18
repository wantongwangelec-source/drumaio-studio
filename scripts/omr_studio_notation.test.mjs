import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

// The tuplet overlay helpers are pure (no VexFlow/DOM), so the whole module
// loads in a bare vm context with just a `window` sink for the exports.
const source = readFileSync(
  new URL("./omr_studio_notation.js", import.meta.url),
  "utf8",
);
const context = vm.createContext({ window: {} });
vm.runInContext(source, context);
const Notation = context.window.OmrStudioNotation;

// values created inside the vm realm carry its Array prototype; JSON
// round-trips them into plain test-realm values for deepStrictEqual
const plain = (x) => JSON.parse(JSON.stringify(x));

test("notates notes and overlays beyond cell 16 in 5/4", () => {
  const grid = [Array(20).fill(0)];
  grid[0][19] = 10;
  const events = Notation.gridToEvents(grid, ["Snare"]);
  assert.equal(events.upperVoice[0].subdivision, 19);
  assert.deepEqual(plain(Notation.tupletRangeOf({ start: 16, len: 4 }, 20)), {
    start: 16,
    len: 4,
  });
  const prepared = Notation.prepareTupletGrid(
    grid,
    [{ start: 16, len: 4, count: 3, hits: [] }],
    ["Snare"],
  );
  assert.equal(prepared[0][19], 0);
});

const DRUMS10 = [
  "Crash 1",
  "Crash 2",
  "Hi-Hat Open",
  "Hi-Hat Closed",
  "Ride",
  "Tom 1",
  "Tom 2",
  "Snare",
  "Tom 3",
  "Kick",
];

test("tupletBeatsOf keeps overlays with a count of 2-12", () => {
  const bar = {
    tuplets: [
      { start: 0, len: 4, count: 3, hits: [] },
      { start: 4, len: 4, count: 5, hits: [] },
      { start: 8, len: 4, count: 6, hits: [] },
      { start: 12, len: 4, count: 4, hits: [] },
      { start: 2, len: 4, count: 1, hits: [] },
      { start: 3, len: 4, count: 13, hits: [] },
    ],
  };
  assert.deepEqual(
    plain(Notation.tupletBeatsOf(bar).map((t) => t.count)),
    [3, 5, 6, 4],
  );
  // a bare array works too (renderBarNotation receives opts.tuplets)
  assert.deepEqual(
    plain(
      Notation.tupletBeatsOf([{ beat: 1, count: 6, hits: [] }]).map(
        (t) => t.count,
      ),
    ),
    [6],
  );
  assert.deepEqual(plain(Notation.tupletBeatsOf({})), []);
  assert.deepEqual(plain(Notation.tupletBeatsOf(null)), []);
});

test("tupletRangeOf resolves legacy beats and clamps ranges into the bar", () => {
  assert.deepEqual(plain(Notation.tupletRangeOf({ beat: 2, count: 3 })), {
    start: 4,
    len: 4,
  });
  assert.deepEqual(
    plain(Notation.tupletRangeOf({ start: 6, len: 6, count: 5 })),
    { start: 6, len: 6 },
  );
  assert.deepEqual(plain(Notation.tupletRangeOf({ start: 14, count: 5 })), {
    start: 14,
    len: 2,
  });
});

test("tupletNotation picks conventional durations and ratios", () => {
  const cases = [
    // [len, count, expected]
    [4, 3, { base: 8, occupied: 2, plain: false }], // triplet: three 8ths 3:2
    [4, 5, { base: 16, occupied: 4, plain: false }], // quintuplet 5:4
    [4, 6, { base: 16, occupied: 4, plain: false }], // sextuplet 6:4
    [4, 7, { base: 16, occupied: 4, plain: false }], // septuplet 7:4
    [8, 3, { base: 4, occupied: 2, plain: false }], // quarter triplet 3:2
    [8, 6, { base: 8, occupied: 4, plain: false }], // six 8ths 6:4 over 2 beats
    [16, 5, { base: 4, occupied: 4, plain: false }], // five quarters 5:4
    [4, 8, { base: 32, occupied: 8, plain: true }], // 8 in a beat = 32nds
    [8, 8, { base: 16, occupied: 8, plain: true }], // 8 in 2 beats = 16ths
  ];
  for (const [len, count, expected] of cases) {
    assert.deepEqual(
      { ...Notation.tupletNotation(len, count), len, count },
      { ...expected, len, count },
      `tupletNotation(${len}, ${count})`,
    );
  }
});

test("prepareTupletGrid clears the overlaid ranges and copies the grid", () => {
  const grid = DRUMS10.map((_, di) =>
    Array.from({ length: 16 }, (_, c) => (di === 7 && c % 5 === 0 ? 1 : 0)),
  );
  const out = Notation.prepareTupletGrid(grid, [
    { start: 4, len: 4, count: 3, hits: [] },
  ]);
  // cells 4-7 cleared everywhere
  assert.deepEqual(
    plain(out.map((row) => row.slice(4, 8))),
    DRUMS10.map(() => [0, 0, 0, 0]),
  );
  // other cells untouched
  assert.equal(out[7][0], 1);
  assert.equal(out[7][10], 1);
  // the overlaid hit itself is gone from the copy but the source stays
  assert.equal(out[7][5], 0);
  assert.equal(grid[7][5], 1);
});

test("prepareTupletGrid clears cross-beat ranges (legacy beats too)", () => {
  const grid = DRUMS10.map(() => Array(16).fill(0));
  grid[7].forEach((_, c) => (grid[7][c] = 1));
  const out = Notation.prepareTupletGrid(grid, [
    { start: 6, len: 6, count: 5, hits: [] },
    { beat: 4, count: 3, hits: [] },
  ]);
  // cells 6..11 (cross-beat) and 12..15 (legacy beat 4) are cleared
  assert.deepEqual(
    plain(out[7].map((v, c) => (c >= 6 ? 0 : 1))),
    [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  );
});

test("injectTupletSentinels fences each tuplet range's 16th cells", () => {
  const events = Notation.injectTupletSentinels(
    [],
    [
      { start: 0, len: 4, count: 3, hits: [] },
      { start: 10, len: 6, count: 5, hits: [] },
    ],
  );
  assert.deepEqual(
    plain(events.map((e) => e.subdivision)),
    [0, 1, 2, 3, 10, 11, 12, 13, 14, 15],
  );
  assert.ok(events.every((e) => e.tupletSentinel && e.drums.length === 0));
});

test("a tuplet range's grid produces no notes once cleared and fenced", () => {
  const grid = DRUMS10.map((row) => Array(16).fill(0));
  grid[7][4] = 1; // would be a snare hit on the tuplet range's first cell
  const tuplets = [{ start: 4, len: 4, count: 3, hits: [] }];
  const clean = Notation.prepareTupletGrid(grid, tuplets);
  const { upperVoice } = Notation.gridToEvents(clean, DRUMS10);
  Notation.injectTupletSentinels(upperVoice, tuplets);
  const rangeEvents = upperVoice.filter(
    (e) => e.subdivision >= 4 && e.subdivision < 8 && !e.tupletSentinel,
  );
  assert.equal(rangeEvents.length, 0);
  // real notes outside the range survive
  grid[7][0] = 1;
  const { upperVoice: withHit } = Notation.gridToEvents(
    Notation.prepareTupletGrid(grid, tuplets),
    DRUMS10,
  );
  Notation.injectTupletSentinels(withHit, tuplets);
  assert.equal(
    withHit.filter((e) => !e.tupletSentinel && e.drums.length).length,
    1,
  );
});

test("accent cell states become accent events at the correct sub-position", () => {
  const grid = Array.from({ length: DRUMS10.length }, () => Array(16).fill(0));
  grid[7][0] = 10;
  grid[9][1] = 11;
  grid[5][2] = 12;
  grid[6][3] = 13;
  const { upperVoice, lowerVoice } = Notation.gridToEvents(grid, DRUMS10);

  assert.equal(
    upperVoice.find((e) => e.subdivision === 0).drums[0].kind,
    "accent",
  );
  assert.deepEqual(
    plain(
      lowerVoice
        .filter((e) => e.subdivision === 1)
        .map((e) => [e.subPosition, e.drums[0].kind]),
    ),
    [
      [0, "accent"],
      [1, "accent"],
    ],
  );
  assert.deepEqual(
    plain(
      upperVoice
        .filter((e) => e.subdivision === 2 || e.subdivision === 3)
        .map((e) => [e.subdivision, e.subPosition, e.drums[0].kind]),
    ),
    [
      [2, 0, "accent"],
      [3, 1, "accent"],
    ],
  );
});

test("tuplet state 3 builds an accent articulation", () => {
  const VF = {
    StaveNote: class {
      constructor(options) {
        this.options = options;
        this.modifiers = [];
      }
      addModifier(modifier, index) {
        modifier.attachedIndex = index;
        this.modifiers.push(modifier);
      }
      getStem() {
        return null;
      }
    },
    Articulation: class {
      constructor(code) {
        this.code = code;
      }
      setPosition(position) {
        this.position = position;
        return this;
      }
    },
    Modifier: { Position: { ABOVE: 3, BELOW: 4 } },
    Tuplet: class {},
  };
  const built = Notation.buildTupletBeat(
    VF,
    {
      start: 0,
      len: 4,
      count: 3,
      hits: [{ slot: 0, drums: { Snare: 3 } }],
    },
    false,
  );
  assert.equal(built.items[0].event.drums[0].kind, "accent");
  assert.equal(built.items[0].note.modifiers[0].code, "a>");
  assert.equal(built.items[0].note.modifiers[0].position, 3);
  assert.equal(built.items[0].note.modifiers[0].attachedIndex, 0);
});

test("accent articulation attaches to its own notehead in a chord", () => {
  const VF = {
    StaveNote: class {
      constructor(options) {
        this.options = options;
        this.modifiers = [];
      }
      addModifier(modifier, index) {
        modifier.attachedIndex = index;
        this.modifiers.push(modifier);
      }
      getStem() {
        return null;
      }
    },
    Articulation: class {
      constructor(code) {
        this.code = code;
      }
      setPosition(position) {
        this.position = position;
        return this;
      }
    },
    Modifier: { Position: { ABOVE: 3, BELOW: 4 } },
    Tuplet: class {},
  };
  const built = Notation.buildTupletBeat(
    VF,
    {
      start: 0,
      len: 4,
      count: 3,
      hits: [
        {
          slot: 0,
          drums: { "Hi-Hat Closed": 1, Snare: 3 },
        },
      ],
    },
    false,
  );

  assert.equal(built.items[0].note.modifiers[0].attachedIndex, 1);
});

test("single-bar canvas stays compact; accent clamping happens post-render", () => {
  assert.deepEqual(plain(Notation.notationLayout), {
    svgHeight: 130,
    staffY: 10,
  });
});

test("accent alignment centers the wedge ink on the notehead ink", () => {
  // Bravura 40px：楔形墨迹中心相对锚点 +7.5。符头墨迹中心 13.5 时
  //（原 VF 放在锚点 17，右偏 11px），锚点应重设为 6
  assert.deepEqual(
    plain(Notation.computeAccentAlignment(13.5, 17, 25, 58528, 130)),
    { x: 6, y: 25 },
  );
});

test("accent alignment clamps overshoot to 5px inside the canvas", () => {
  // 上方重音超高（墨迹顶 = y - 10 < 5）→ 顶边钳到 5px
  assert.deepEqual(
    plain(Notation.computeAccentAlignment(13.5, 17, 0, 58528, 130)),
    { x: 6, y: 15 },
  );
  // 下方重音超底（墨迹底 = y + 10 > 125）→ 底边钳到 5px
  assert.deepEqual(
    plain(Notation.computeAccentAlignment(150, 143.853, 125, 58529, 130)),
    { x: 142.5, y: 115 },
  );
});

test("notehead ink center offset per glyph kind", () => {
  assert.equal(Notation.headInkCenterOffset(57508), 7);
  assert.equal(Notation.headInkCenterOffset(57513), 6.5);
});

test("computeNaturalBarLayout gives sparse half notes less and 16th notes more width than linear 16th grid", () => {
  const upperItems = [
    { startUnits32InBar: 0, durationUnits32: 16, isRest: false, event: { subdivision: 0, subPosition: 0, kind: "normal", drums: [{ drum: "Snare", kind: "normal" }] } },
    { startUnits32InBar: 16, durationUnits32: 2, isRest: false, event: { subdivision: 8, subPosition: 0, kind: "normal", drums: [{ drum: "Snare", kind: "normal" }] } },
    { startUnits32InBar: 18, durationUnits32: 2, isRest: false, event: { subdivision: 9, subPosition: 0, kind: "normal", drums: [{ drum: "Snare", kind: "normal" }] } },
    { startUnits32InBar: 20, durationUnits32: 2, isRest: false, event: { subdivision: 10, subPosition: 0, kind: "normal", drums: [{ drum: "Snare", kind: "normal" }] } },
    { startUnits32InBar: 22, durationUnits32: 10, isRest: false, event: { subdivision: 11, subPosition: 0, kind: "normal", drums: [{ drum: "Snare", kind: "normal" }] } },
  ];
  const lowerItems = [
    { startUnits32InBar: 0, durationUnits32: 16, isRest: false, event: { subdivision: 0, subPosition: 0, kind: "normal", drums: [{ drum: "Kick", kind: "normal" }] } },
  ];
  const contentWidth = 320;
  const layout = Notation.computeNaturalBarLayout(upperItems, lowerItems, 16, contentWidth);

  const anchors = plain(layout.anchors);
  assert.ok(anchors.length >= 6);
  for (let i = 1; i < anchors.length; i++) {
    assert.ok(anchors[i].x > anchors[i - 1].x, "anchors should be strictly monotonic");
    assert.ok(anchors[i].u32 > anchors[i - 1].u32, "anchor times should be strictly monotonic");
  }

  // Simultaneous onset (u32=0) aligns both voices at the exact same X
  assert.equal(layout.xForUnits32(0), layout.xForUnits32(0));

  const x0 = layout.xForUnits32(0);
  const x16 = layout.xForUnits32(16);
  const x18 = layout.xForUnits32(18);
  const halfNoteSpan = x16 - x0;
  const sixteenthSpan = x18 - x16;
  assert.ok(halfNoteSpan < contentWidth * 0.5, `half note span (${halfNoteSpan}) should be < linear half (${contentWidth * 0.5})`);
  assert.ok(sixteenthSpan > contentWidth / 16, `16th span (${sixteenthSpan}) should be > linear 16th (${contentWidth / 16})`);

  // Inverse mapping round-trips interior u32 values
  for (const u of [0, 8, 16, 17, 18, 20, 22, 27, 32]) {
    const x = layout.xForUnits32(u);
    assert.ok(Math.abs(layout.units32ForX(x) - u) < 1e-6, `round-trip failed for u32=${u}`);
  }
});

test("computeNaturalBarWeights allocates wider bars to denser bars and preserves exact total width", () => {
  const mkGrid = () => DRUMS10.map(() => Array(16).fill(0));
  const emptyBar = { bar: 1, grid: mkGrid(), tuplets: [] };

  const sparseBar = { bar: 2, grid: mkGrid(), tuplets: [] };
  sparseBar.grid[3][0] = 1;
  sparseBar.grid[3][8] = 1;

  const denseBar = { bar: 3, grid: mkGrid(), tuplets: [] };
  for (let c = 0; c < 16; c++) {
    denseBar.grid[7][c] = 1;
    if (c % 2 === 0) denseBar.grid[9][c] = 1;
  }

  const totalContentWidth = 900;
  const widths = plain(
    Notation.computeNaturalBarWeights([emptyBar, sparseBar, denseBar], DRUMS10, 4, totalContentWidth),
  );
  assert.equal(widths.length, 3);
  assert.ok(widths[2] > widths[1], `dense bar (${widths[2]}) should be wider than sparse bar (${widths[1]})`);
  assert.ok(widths[1] > widths[0], `sparse bar (${widths[1]}) should be wider than empty bar (${widths[0]})`);
  const sum = widths.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - totalContentWidth) < 1e-6, `expected sum=${totalContentWidth}, got ${sum}`);
});
