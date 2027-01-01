'use strict';

const EXPORT_FORMAT_METADATA = {
  dmo: {
    format: 'dmo',
    label: 'DMO v1 (.dmo)',
    read: true,
    write: 'default',
    lossless: true,
    notes: 'Full workbench metadata, exact rational timing, tuplets, dynamics envelopes, and performance overlays.',
  },
  zip: {
    format: 'zip',
    label: 'Legacy Drumaio ZIP (.zip)',
    read: true,
    write: true,
    lossless: true,
    notes: 'Existing pattern.json and embedded backing audio.',
  },
  json: {
    format: 'json',
    label: 'Drumaio JSON (.json)',
    read: true,
    write: true,
    lossless: true,
    notes: 'Pattern or single-score backup JSON.',
  },
  midi: {
    format: 'midi',
    label: 'Standard MIDI (.mid)',
    read: true,
    write: true,
    lossless: false,
    notes: 'Exact rational ticks and tempo; does not retain written voices, grace notation, dynamics envelopes, or source layout. Grace export and nonempty overlays are rejected.',
  },
  musicxml: {
    format: 'musicxml',
    label: 'MusicXML / MXL (.musicxml / .mxl)',
    read: true,
    write: true,
    lossless: false,
    notes: 'Drum notes, rational subdivisions, accents, and grace; editor requires constant quarter-denominator meter. Rejects dynamics envelopes and nonempty overlays.',
  },
  gtp: {
    format: 'gtp',
    label: 'Guitar Pro 2.21 (.gtp)',
    read: 'bounded',
    write: 'bounded',
    lossless: false,
    notes: 'Bounded GP2 subset: no tuplets, max 6 simultaneous notes, legacy text encoding, explicit flam approximation.',
  },
  gp3: {
    format: 'gp3',
    label: 'Guitar Pro 3 (.gp3)',
    read: true,
    write: true,
    lossless: false,
    notes: 'Real GP3 binary; unsupported grace conversion is rejected.',
  },
  gp4: {
    format: 'gp4',
    label: 'Guitar Pro 4 (.gp4)',
    read: true,
    write: true,
    lossless: false,
    notes: 'Real GP4 binary; legacy text encoding.',
  },
  gp5: {
    format: 'gp5',
    label: 'Guitar Pro 5 (.gp5)',
    read: true,
    write: true,
    lossless: false,
    notes: 'Real GP5 binary; legacy text encoding.',
  },
  gpx: {
    format: 'gpx',
    label: 'Guitar Pro 6 (.gpx)',
    read: true,
    write: true,
    lossless: false,
    notes: 'BCFS container with GPIF; validated with alphaTab.',
  },
  gp: {
    format: 'gp',
    label: 'Guitar Pro 7 / 8 (.gp)',
    read: true,
    write: true,
    lossless: false,
    notes: 'GPIF ZIP with corrected custom drum articulation indices and semantic readback.',
  },
  pdf: {
    format: 'pdf',
    label: 'PDF Score Print (.pdf)',
    read: 'ai-candidate',
    write: true,
    lossless: false,
    notes: 'Engraved visual score print output.',
  },
  mp4: {
    format: 'mp4',
    label: 'MP4 Video Recording (.mp4)',
    read: 'ai-candidate',
    write: true,
    lossless: false,
    notes: 'Recorded workbench playback video.',
  },
};

const FORMAT_ALIASES = {
  dmo: 'dmo',
  zip: 'zip',
  json: 'json',
  mid: 'midi',
  midi: 'midi',
  xml: 'musicxml',
  musicxml: 'musicxml',
  mxl: 'musicxml',
  gtp: 'gtp',
  gp2: 'gtp',
  gp3: 'gp3',
  gp4: 'gp4',
  gp5: 'gp5',
  gp6: 'gpx',
  gpx: 'gpx',
  gp: 'gp',
  gp7: 'gp',
  gp8: 'gp',
  pdf: 'pdf',
  mp4: 'mp4',
};

const UI_CATEGORY_RANK = {
  'ui.theme': 1,
  'ui.layout': 2,
  'ui.interaction': 3,
  'ui.widget': 4,
};

function classifyUiOp(op) {
  const tag = String(op?.type || op?.op || op?.kind || '').toLowerCase();
  if (tag.includes('widget') || tag.includes('macro')) return 'ui.widget';
  if (tag.includes('shortcut') || tag.includes('state') || tag.includes('computed')) return 'ui.interaction';
  if (tag.includes('slot') || tag.includes('node') || tag.includes('density')) return 'ui.layout';
  return 'ui.theme';
}

function resolveUiPatchCategory(ops, preview) {
  let best = 'ui.theme';
  const raise = (candidate) => {
    if (UI_CATEGORY_RANK[candidate] && UI_CATEGORY_RANK[candidate] > UI_CATEGORY_RANK[best]) {
      best = candidate;
    }
  };
  for (const op of ops) {
    raise(classifyUiOp(op));
  }
  if (preview && typeof preview === 'object') {
    raise(preview.category);
    raise(preview.highestCategory);
    raise(preview.riskCategory);
    if (preview.touchesWidgets || preview.touchesMacros) raise('ui.widget');
    if (preview.touchesShortcuts || preview.touchesState || preview.touchesComputed) raise('ui.interaction');
    if (preview.touchesSlots || preview.touchesNodes || preview.touchesDensity) raise('ui.layout');
  }
  return best;
}

function requireNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return value;
}

function requireService(svc, name) {
  if (!svc) {
    throw new Error(`${name} is not configured`);
  }
  return svc;
}

function normalizeFormat(rawFormat) {
  const cleaned = String(rawFormat || '').trim().toLowerCase().replace(/^\./, '');
  return FORMAT_ALIASES[cleaned] || null;
}

const LARGE_SONG_BAR_THRESHOLD = 24;
const MAX_DENSE_SLICE_BARS = 32;
const MAX_SPARSE_PAYLOAD_BYTES = 48 * 1024;

function buildSparseBarEntry(song, barIndex, cellsPerBar) {
  const drums = Array.isArray(song.drums) ? song.drums : [];
  const grid = Array.isArray(song.grid) ? song.grid : [];
  const bar = Array.isArray(song.bars) ? song.bars[barIndex] : undefined;
  const barBpm = song.barBpm && typeof song.barBpm === 'object' ? song.barBpm : {};
  const bpmOverride = barBpm[String(barIndex + 1)];
  const hits = {};
  const baseCol = barIndex * cellsPerBar;

  for (let di = 0; di < drums.length; di++) {
    const lane = grid[di];
    if (!Array.isArray(lane)) continue;
    const drumHits = [];
    for (let c = 0; c < cellsPerBar; c++) {
      const state = lane[baseCol + c] ?? 0;
      if (state !== 0) {
        drumHits.push([c, state]);
      }
    }
    if (drumHits.length > 0) {
      hits[drums[di]] = drumHits;
    }
  }

  const entry = { barIndex };
  if (bpmOverride !== undefined && bpmOverride !== null) entry.bpm = bpmOverride;
  if (bar && Array.isArray(bar.meter)) entry.meter = bar.meter;
  if (Object.keys(hits).length > 0) entry.hits = hits;
  if (bar && Array.isArray(bar.tuplets) && bar.tuplets.length > 0) entry.tuplets = bar.tuplets;
  if (bar && bar.cellTechniques && typeof bar.cellTechniques === 'object' && Object.keys(bar.cellTechniques).length > 0) {
    entry.cellTechniques = bar.cellTechniques;
  }
  if (bar && bar.sticking && typeof bar.sticking === 'object' && Object.keys(bar.sticking).length > 0) {
    entry.sticking = bar.sticking;
  }
  return entry;
}

function formatSongForAgent(song, args = {}) {
  if (!song || typeof song !== 'object' || !Array.isArray(song.grid) || !Array.isArray(song.drums)) {
    return song;
  }
  const total = Number.isInteger(song.total)
    ? song.total
    : Array.isArray(song.bars)
      ? song.bars.length
      : 0;
  if (total <= 0) {
    return song;
  }
  const cellsPerBar = Number.isInteger(song.cellsPerBar) && song.cellsPerBar > 0 ? song.cellsPerBar : 16;
  const hasStart = args.startBar !== undefined && args.startBar !== null;
  const hasEnd = args.endBar !== undefined && args.endBar !== null;
  if (hasStart && (!Number.isInteger(args.startBar) || args.startBar < 0)) {
    throw new Error('startBar must be a non-negative integer');
  }
  if (hasEnd && (!Number.isInteger(args.endBar) || args.endBar < 0)) {
    throw new Error('endBar must be a non-negative integer');
  }
  if (hasStart && hasEnd && args.endBar < args.startBar) {
    throw new Error('endBar must be >= startBar');
  }

  const hasRange = hasStart || hasEnd;
  const from = hasRange ? Math.max(0, Math.min(total - 1, hasStart ? args.startBar : 0)) : 0;
  const to = hasRange ? Math.max(from, Math.min(total - 1, hasEnd ? args.endBar : total - 1)) : total - 1;
  const span = to - from + 1;

  if (hasRange) {
    const wantsDense =
      args.includeGrid === true || (args.includeGrid !== false && span <= MAX_DENSE_SLICE_BARS);
    if (wantsDense) {
      const slicedBars = Array.isArray(song.bars) ? song.bars.slice(from, to + 1) : [];
      const slicedGrid = song.grid.map((lane) =>
        Array.isArray(lane) ? lane.slice(from * cellsPerBar, (to + 1) * cellsPerBar) : [],
      );
      return {
        ...song,
        range: { startBar: from, endBar: to, total },
        bars: slicedBars,
        grid: slicedGrid,
      };
    }
  } else if (
    args.includeGrid === true ||
    (args.includeGrid !== false && total <= LARGE_SONG_BAR_THRESHOLD)
  ) {
    return song;
  }

  const { grid: _omittedGrid, bars: _omittedBars, ...meta } = song;
  const sparseBars = [];
  let approxBytes = JSON.stringify(meta).length + 512;
  let truncated = false;
  let nextStartBar;

  for (let barIndex = from; barIndex <= to; barIndex++) {
    const entry = buildSparseBarEntry(song, barIndex, cellsPerBar);
    const entrySize = JSON.stringify(entry).length + 1;
    if (sparseBars.length > 0 && approxBytes + entrySize > MAX_SPARSE_PAYLOAD_BYTES) {
      truncated = true;
      nextStartBar = barIndex;
      break;
    }
    sparseBars.push(entry);
    approxBytes += entrySize;
  }

  return {
    ...meta,
    gridOmitted: true,
    format: 'sparse-bars',
    ...(hasRange ? { range: { startBar: from, endBar: to, total } } : {}),
    ...(truncated ? { truncated: true, nextStartBar } : {}),
    sparseBars,
    hint: truncated
      ? `Sparse output capped to stay within MCP limits; call get_song({ name, startBar: ${nextStartBar}, endBar: ${Math.min(to, nextStartBar + 31)} }) to read remaining bars.`
      : 'Dense 2D grid omitted to fit MCP context limits. Every non-zero hit ([cell, state]), tuplet, technique, sticking, meter, and BPM override is preserved losslessly in sparseBars. Pass startBar/endBar (0-based) to inspect dense grid slices.',
  };
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };
const PAGE = { offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 500 } };
const BAR_RANGE = {
  startBar: { type: 'integer', minimum: 1, description: '1-based inclusive first bar' },
  endBar: { type: 'integer', minimum: 1, description: '1-based inclusive last bar' },
};
const PLAYER_SCHEMA = {
  type: 'object',
  description: 'Override the drummer set in the app. missing lists pieces the kit lacks',
  properties: {
    leftHanded: { type: 'boolean' },
    doublePedal: { type: 'boolean' },
    oneHandBpm: { type: 'number', minimum: 60, maximum: 300 },
    oneFootBpm: { type: 'number', minimum: 60, maximum: 300 },
    missing: { type: 'array', items: { type: 'string' } },
  },
};

const inBars = (args) => (item) =>
  (args.startBar === undefined || (item.endBar || item.bar) >= args.startBar) && (args.endBar === undefined || item.bar <= args.endBar);

/** One page of a list, serious items first. Nothing is dropped silently: the total and next offset are returned. */
function page(items, args, fallback) {
  const offset = args.offset || 0;
  const limit = args.limit || fallback;
  return { items: items.slice(offset, offset + limit), next: offset + limit < items.length ? offset + limit : undefined };
}

function compactScoreCheck(result, args) {
  const all = (Array.isArray(result?.findings) ? result.findings : [])
    .filter((f) => !args.severity || f.severity === args.severity)
    .filter(inBars(args))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const { items, next } = page(all, args, 60);
  return { ...result, findings: items, totalFindings: all.length, ...(next !== undefined ? { nextOffset: next } : {}) };
}

function compactAudioCheck(result, args) {
  const chosen = Object.entries(result?.families || {}).filter(([name]) => !args.family || name === args.family);
  let nextOffset;
  const families = Object.fromEntries(chosen.map(([name, f]) => {
    const missing = (f.missing || []).filter(inBars(args));
    const extra = (f.extra || []).filter(inBars(args));
    const pages = [page(missing, args, 40), page(extra, args, 40)];
    nextOffset = pages.map((p) => p.next).find((n) => n !== undefined) ?? nextOffset;
    return [name, { ...f, missing: pages[0].items, extra: pages[1].items, missingCount: missing.length, extraCount: extra.length }];
  }));
  return { ...result, families, ...(nextOffset !== undefined ? { nextOffset } : {}) };
}

function createToolRegistry({
  policy,
  requestApproval,
  workspaceUI,
  skillsManager,
  dispatchWorkbench,
  callBackend,
  notifyLibraryChanged,
} = {}) {
  const emitLibraryChanged = (info) => {
    if (typeof notifyLibraryChanged !== 'function') return;
    try {
      notifyLibraryChanged(info);
    } catch {
      // Non-fatal UI notification failure
    }
  };
  /** The open song is read live, unsaved edits included. Any other song is read from the library. */
  async function runScoreTool(action, args, { body = {}, writes = false } = {}) {
    const name = typeof args.name === 'string' ? args.name.trim() : '';
    if (name) {
      const state = typeof dispatchWorkbench === 'function'
        ? await dispatchWorkbench({ type: 'get_workbench_state' }).catch(() => null)
        : null;
      if (state?.song?.name !== name) {
        if (writes) throw new Error(`'${name}' is not open; call open_song first, then apply the change`);
        return requireService(callBackend, 'callBackend')('/api/score-tools/' + action, {
          method: 'POST',
          body: { name, ...body },
          timeoutMs: 60000,
        });
      }
    }
    return requireService(dispatchWorkbench, 'dispatchWorkbench')({ type: 'score_tool', action, ...body, ...(writes ? { apply: true } : {}) });
  }

  const tools = [
    {
      name: 'check_score',
      description: 'Deterministic check of the open score, unsaved edits included (or a saved song by name). Reports limb conflicts, foot conflicts, stroke rates, one-off variations, tom use, plus suggested sections, fills with landings, kit pieces and per-layer counts. Findings use 1-based bars and exact in-bar quarter-note positions, most serious first; narrow them by bar range or severity, or page with nextOffset. Pass applyFixes with returned finding IDs, or applySections, to change the open score in one undoable edit.',
      category: 'read.library',
      resolveCategory: (args) => (args?.applySections === true || args?.applyFixes?.length ? 'editor.mutate' : 'read.library'),
      opCount: (args) => (Array.isArray(args?.applyFixes) ? Math.max(1, args.applyFixes.length) : 1),
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional song name; defaults to the open song' },
          severity: { type: 'string', enum: ['error', 'warning', 'info'], description: 'Return only this severity' },
          ...BAR_RANGE,
          ...PAGE,
          player: PLAYER_SCHEMA,
          applyFixes: { type: 'array', items: { type: 'string' }, maxItems: 100, description: 'Finding IDs whose fix should be applied. IDs are checked again against the current score' },
          applySections: { type: 'boolean', description: 'Write suggested section letters and system breaks, keeping marks that already exist' },
        },
      },
      async handler(args) {
        const writes = args.applySections === true || Boolean(args.applyFixes?.length);
        const result = await runScoreTool('check', args, {
          writes,
          body: {
            ...(writes ? { applyFixes: args.applyFixes || [], applySections: args.applySections === true } : {}),
            ...(args.player ? { player: args.player } : {}),
          },
        });
        return compactScoreCheck(result, args);
      },
    },
    {
      name: 'compare_score_audio',
      description: 'Compare written strokes with the separated drum stems on the backing clock. Returns coverage (written, confirmed, disputed, unjudged, and the bars with most disputes), possible missing strokes, strokes not heard, attacks too faint or covered to judge, timing bias, drift, and an offset suggestion when the lag is constant. Missing strokes carry a suggested state (2 is a ghost), how many bars miss the same place, and second: whether a separate detector agrees (with secondPending, call again shortly for it). Strokes the user already rejected are left out. A family marked unreliable does not follow the chart, so nothing is claimed about it. Evidence only: stems bleed, so listen with get_song_media_excerpt or set_playback before editing. Needs manage_stems separate first.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional song name; defaults to the open song' },
          family: { type: 'string', enum: ['kick', 'snare', 'toms', 'hh', 'ride', 'crash', 'drums'] },
          ...BAR_RANGE,
          ...PAGE,
        },
      },
      async handler(args) {
        return compactAudioCheck(await runScoreTool('audio', args), args);
      },
    },
    {
      name: 'get_bar_evidence',
      description: 'Everything heard and written in 1 to 8 bars, stem by stem, as numbers: exact beat, strength relative to the usual stroke of that drum in this song, the written stroke if any, and whether a second detector heard it. The main tool for settling disputes without ears: shows strokes assigned to the wrong drum, ghosts, accents and triplets.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Optional song name; defaults to the open song' }, ...BAR_RANGE },
        required: ['startBar'],
      },
      async handler(args) {
        return runScoreTool('evidence', args, { body: { startBar: args.startBar, endBar: args.endBar ?? args.startBar } });
      },
    },
    {
      name: 'judge_strokes',
      description: 'Record that the chart is right about disputed strokes from compare_score_audio, so they are not raised again. kind missing: nothing should be added there. kind extra: the written stroke stays. For wrong strokes use edit_cells instead. Undoable, and shown to the user as an Agent decision.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          items: {
            type: 'array', minItems: 1, maxItems: 200,
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['missing', 'extra'] },
                drum: { type: 'string' },
                bar: { type: 'integer', minimum: 1, description: '1-based bar, as reported' },
                cell: { type: 'integer', minimum: 0 },
              },
              required: ['kind', 'drum', 'bar', 'cell'],
            },
          },
          reason: { type: 'string', description: 'Short reason, kept in the conversation' },
        },
        required: ['items', 'reason'],
      },
      async handler(args) {
        requireNonEmptyString(args.reason, 'reason');
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({ type: 'judge_strokes', items: args.items });
      },
    },
    {
      name: 'analyze_timbre',
      description: 'Find written strokes that sound unlike the others with the same name in this song: darker, brighter, shorter, longer, noisier or more pitched, with measurements. Useful for ride bell or bow, choked or different cymbals, cross-stick, and bass or reverb tails read as kick. It cannot name the instrument: compare the listed strokes yourself. Needs separated drums.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Optional song name; defaults to the open song' }, ...BAR_RANGE },
      },
      async handler(args) {
        return runScoreTool('timbre', args, { body: { startBar: args.startBar, endBar: args.endBar } });
      },
    },
    {
      name: 'get_bar_spectrogram',
      description: 'Image of 1 to 4 bars of audio with a log frequency axis, beat lines labelled bar.beat, and the written strokes of each drum below on the same clock. Lets you check timing, missing hits, decay and bass bleed by eye, also when you cannot process audio.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional song name; defaults to the open song' },
          ...BAR_RANGE,
          stem: { type: 'string', enum: ['mix', 'drums', 'no_drums', 'kick', 'snare', 'toms', 'hh', 'ride', 'crash'], description: 'Audio source (default mix)' },
        },
        required: ['startBar'],
      },
      async handler(args) {
        const { dataBase64, mimeType, ...meta } = await runScoreTool('spectrogram', args, {
          body: { startBar: args.startBar, endBar: args.endBar ?? args.startBar, stem: args.stem || 'mix' },
        });
        return { __mcpContent: [
          { type: 'text', text: JSON.stringify({ ...meta, startBar: args.startBar, endBar: args.endBar ?? args.startBar }) },
          { type: 'image', data: dataBase64, mimeType },
        ] };
      },
    },
    {
      name: 'match_groove',
      description: 'Find the closest of 471 built-in patterns to the most common bar in a range, with the exact strokes each one adds or lacks. A style reference for inaudible spots, not evidence of what was played.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', description: 'Optional song name; defaults to the open song' }, ...BAR_RANGE, lang: { type: 'string', description: 'Pattern name language, e.g. "en" or "zh-CN"' } },
        required: ['startBar', 'endBar'],
      },
      async handler(args) {
        return runScoreTool('groove', args, { body: { startBar: args.startBar, endBar: args.endBar, ...(args.lang ? { lang: args.lang } : {}) } });
      },
    },
    {
      name: 'review_layers',
      description: 'Work layer by layer on the open song: skeleton (kick, snare), timeline (hats, ride), fills (toms, crashes), ornaments and dynamics. Returns stroke counts and whether each finished layer changed afterwards. show dims the other notes for the user ("" ends it), solo plays only that layer, done and reopen record progress. Optional: use it when progress tracking helps.',
      category: 'read.workbench',
      resolveCategory: (args) => (args?.done?.length || args?.reopen?.length ? 'editor.mutate' : args?.show !== undefined ? 'ui.layout' : 'read.workbench'),
      inputSchema: {
        type: 'object',
        properties: {
          show: { type: 'string', enum: ['', 'skeleton', 'timeline', 'fills', 'ornaments', 'dynamics'] },
          solo: { type: 'boolean' },
          done: { type: 'array', items: { type: 'string', enum: ['skeleton', 'timeline', 'fills', 'ornaments', 'dynamics'] } },
          reopen: { type: 'array', items: { type: 'string', enum: ['skeleton', 'timeline', 'fills', 'ornaments', 'dynamics'] } },
        },
      },
      async handler(args) {
        const { show, solo, done, reopen } = args;
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({ type: 'review_layers', show, solo, done, reopen });
      },
    },
    {
      name: 'suggest_sticking',
      description: 'Work out playable right/left sticking for a bar range, including crash landings, tuplets and ghost notes. Returns edit_sticking entries; set apply to write them to the open score in one undoable edit. playable:false means the bars have no workable hand assignment.',
      category: 'read.library',
      resolveCategory: (args) => (args?.apply === true ? 'editor.mutate' : 'read.library'),
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional song name; defaults to the open song' },
          startBar: { type: 'integer', minimum: 1, description: '1-based inclusive first bar' },
          endBar: { type: 'integer', minimum: 1, description: '1-based inclusive last bar. Include the bar after a fill to finger its landing' },
          apply: { type: 'boolean' },
          player: PLAYER_SCHEMA,
        },
        required: ['startBar', 'endBar'],
      },
      async handler(args) {
        return runScoreTool('sticking', args, { writes: args.apply === true, body: { startBar: args.startBar, endBar: args.endBar, ...(args.player ? { player: args.player } : {}) } });
      },
    },
    {
      name: 'simplify_score',
      description: 'Compute an easier version that only removes or simplifies written strokes: ghosts, ornaments (flams, 32nds, rolls), double-kick (to single pedal) and timeline (sixteenth cymbals to eighths). Preview counts by default; set apply to change the open score in one undoable edit. Export the original first if both versions are needed.',
      category: 'read.library',
      resolveCategory: (args) => (args?.apply === true ? 'editor.mutate' : 'read.library'),
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional song name; defaults to the open song' },
          options: { type: 'array', minItems: 1, items: { type: 'string', enum: ['ghosts', 'ornaments', 'double-kick', 'timeline'] } },
          apply: { type: 'boolean' },
        },
        required: ['options'],
      },
      async handler(args) {
        const result = await runScoreTool('simplify', args, { writes: args.apply === true, body: { options: args.options } });
        const { cells = [], tupletHits = [], ...rest } = result || {};
        return { ...rest, changedCells: cells.length, changedTupletHits: tupletHits.length };
      },
    },
    {
      name: 'list_songs',
      description: 'List all songs in the Drumaio Studio library with metadata and live job progress.',
      category: 'read.library',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(callBackend, 'callBackend')('/api/videos');
      },
    },
    {
      name: 'get_capabilities',
      description: 'Inspect local backend transcription capabilities (OMR/ADT availability) and optionally OMR multi-frame consensus diagnostics for a song.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          songName: { type: 'string', description: 'Optional song name to also fetch OMR consensus diagnostics' },
        },
        additionalProperties: false,
      },
      async handler(args) {
        const backend = requireService(callBackend, 'callBackend');
        const caps = await backend('/api/capabilities');
        if (typeof args.songName === 'string' && args.songName.trim()) {
          const consensus = await backend('/api/consensus?name=' + encodeURIComponent(args.songName.trim())).catch((e) => ({ error: e.message }));
          return { ...caps, consensus };
        }
        return caps;
      },
    },
    {
      name: 'list_rhythm_packs',
      description: 'Browse built-in drum rhythm/rudiment/exam packs and optionally preview a specific pattern by ID.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          lang: { type: 'string', description: 'Optional language code (e.g. "zh" or "en")' },
          previewId: { type: 'string', description: 'Optional rhythm ID (e.g. "exam-rudiments-etudes:ex03-01") to fetch pattern preview' },
        },
        additionalProperties: false,
      },
      async handler(args) {
        const backend = requireService(callBackend, 'callBackend');
        const lang = typeof args.lang === 'string' && args.lang.trim() ? args.lang.trim() : 'en';
        if (typeof args.previewId === 'string' && args.previewId.trim()) {
          return backend(
            '/api/rhythm-preview?id=' + encodeURIComponent(args.previewId.trim()) + '&lang=' + encodeURIComponent(lang),
          );
        }
        return backend('/api/rhythm-packs?lang=' + encodeURIComponent(lang));
      },
    },
    {
      name: 'create_draft_song',
      description: 'Create a new blank drum score (custom bars/meter/BPM/groove/metadata) or import a built-in rhythm pack pattern (via rhythmId), and optionally open it in the editor.',
      category: 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'New song name in the library' },
          rhythmId: { type: 'string', description: 'Optional built-in rhythm pattern ID from list_rhythm_packs' },
          lang: { type: 'string', description: 'Optional language for built-in rhythm title ("zh" or "en")' },
          bars: { type: 'integer', minimum: 1, maximum: 256, description: 'Number of bars for a blank score (default 4)' },
          meter: {
            type: 'array',
            items: { type: 'integer' },
            minItems: 2,
            maxItems: 2,
            description: 'Time signature [numerator, denominator], e.g. [4, 4], [6, 8], [7, 8]',
          },
          bpm: { type: 'number', minimum: 20, maximum: 360, description: 'Initial BPM (default 120)' },
          grooveFeel: { type: 'string', enum: ['straight', 'shuffle-8'] },
          scoreTitle: { type: 'string' },
          subtitle: { type: 'string' },
          author: { type: 'string' },
          open: { type: 'boolean', description: 'Set true (default) to open the newly created song in the workbench' },
        },
        required: ['name'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name').trim();
        const body = { name };
        if (typeof args.rhythmId === 'string' && args.rhythmId.trim()) {
          body.rhythmId = args.rhythmId.trim();
          if (typeof args.lang === 'string' && args.lang.trim()) body.lang = args.lang.trim();
        } else {
          if (Number.isInteger(args.bars)) body.bars = args.bars;
          if (Array.isArray(args.meter) && args.meter.length === 2) body.meter = args.meter;
          if (typeof args.bpm === 'number' && Number.isFinite(args.bpm)) body.bpm = args.bpm;
          if (args.grooveFeel === 'straight' || args.grooveFeel === 'shuffle-8') body.grooveFeel = args.grooveFeel;
          if (typeof args.scoreTitle === 'string') body.scoreTitle = args.scoreTitle;
          if (typeof args.subtitle === 'string') body.subtitle = args.subtitle;
          if (typeof args.author === 'string') body.author = args.author;
        }
        const res = await requireService(callBackend, 'callBackend')('/api/draft', {
          method: 'POST',
          body,
        });
        const createdName = (res && res.name) || name;
        emitLibraryChanged({ action: 'create', importedName: createdName });
        if (args.open !== false && typeof dispatchWorkbench === 'function') {
          try {
            await dispatchWorkbench({ type: 'open_song', name: createdName });
          } catch {
            // Headless / no window available — creation still succeeded
          }
        }
        return res;
      },
    },
    {
      name: 'get_song',
      description: 'Read a song score (grid, bars, tuplets, tempo, review metadata) from the library. Reads the saved file by default; pass source:"live" for the open song with its unsaved edits. For songs > 24 bars, returns lossless compact sparseBars by default so large scores fit MCP context; pass 0-based startBar/endBar to read a dense grid slice.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name in the library' },
          startBar: { type: 'integer', minimum: 0, description: 'Optional 0-based inclusive start bar index for slicing large scores' },
          endBar: { type: 'integer', minimum: 0, description: 'Optional 0-based inclusive end bar index for slicing large scores' },
          source: { type: 'string', enum: ['saved', 'live'], description: 'saved (default) reads the library; live reads the open editor, including unsaved edits' },
          includeGrid: { type: 'boolean', description: 'Set true to force dense 2D grid output; defaults to false for >24-bar full reads' },
        },
        required: ['name'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name').trim();
        if (args.source === 'live') {
          const live = await requireService(dispatchWorkbench, 'dispatchWorkbench')({ type: 'get_live_song' });
          if (live?.name !== name) throw new Error(`'${name}' is not open; the editor shows '${live?.name}'`);
          return formatSongForAgent(live, args);
        }
        const song = await requireService(callBackend, 'callBackend')('/api/song?name=' + encodeURIComponent(name));
        return formatSongForAgent(song, args);
      },
    },
    {
      name: 'get_song_media',
      description: 'Inspect available source media for a song (cropped bar images inventory, full score image, original video path/duration/resolution, backing audio path, PDF path, and isolated stems). Defaults to the active workbench song if name is omitted.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional song name (defaults to currently open workbench song)' },
        },
      },
      async handler(args) {
        let name = typeof args.name === 'string' ? args.name.trim() : '';
        if (!name && typeof dispatchWorkbench === 'function') {
          const state = await dispatchWorkbench({ type: 'get_workbench_state' }).catch(() => null);
          name = String(state?.song?.name || state?.activeSong || state?.name || '').trim();
        }
        name = requireNonEmptyString(name, 'name');
        return requireService(callBackend, 'callBackend')('/api/song-media?name=' + encodeURIComponent(name));
      },
    },
    {
      name: 'get_bar_images',
      description: 'Fetch cropped original bar sheet images (up to 8 bars per call) as multimodal MCP image blocks alongside each bar\'s timestamp window, sparse hits, and tuplets so you can visually proofread disputed bars.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional song name (defaults to currently open workbench song)' },
          bars: {
            type: 'array',
            items: { type: 'integer', minimum: 1 },
            description: '1-based bar numbers to inspect (max 8 per call)',
          },
          startBar: { type: 'integer', minimum: 1, description: '1-based inclusive start bar (alternative to bars)' },
          endBar: { type: 'integer', minimum: 1, description: '1-based inclusive end bar (alternative to bars, max 8)' },
          includeFullScore: { type: 'boolean', description: 'Set true to also include the full-score overview image' },
        },
      },
      async handler(args) {
        let name = typeof args.name === 'string' ? args.name.trim() : '';
        if (!name && typeof dispatchWorkbench === 'function') {
          const state = await dispatchWorkbench({ type: 'get_workbench_state' }).catch(() => null);
          name = String(state?.song?.name || state?.activeSong || state?.name || '').trim();
        }
        name = requireNonEmptyString(name, 'name');
        const params = new URLSearchParams({ name });
        if (Array.isArray(args.bars) && args.bars.length > 0) {
          params.set('bars', args.bars.slice(0, 8).map((b) => Math.max(1, Math.round(Number(b)))).join(','));
        } else if (args.startBar !== undefined || args.endBar !== undefined) {
          if (args.startBar !== undefined) params.set('start_bar', String(Math.max(1, Math.round(Number(args.startBar)))));
          if (args.endBar !== undefined) params.set('end_bar', String(Math.max(1, Math.round(Number(args.endBar)))));
        }
        if (args.includeFullScore) params.set('include_full_score', 'true');

        const data = await requireService(callBackend, 'callBackend')('/api/song-media/bar-images?' + params.toString());
        const bars = Array.isArray(data?.bars) ? data.bars : [];
        const content = [];
        const summaryBars = bars.map((b) => {
          const { dataBase64: _drop, ...meta } = b || {};
          return meta;
        });
        const summary = {
          ok: true,
          name: data?.name || name,
          totalBars: data?.totalBars ?? 0,
          truncated: Boolean(data?.truncated),
          bars: summaryBars,
          ...(data?.fullScore ? { fullScore: { exists: Boolean(data.fullScore.exists), path: data.fullScore.path, width: data.fullScore.width, height: data.fullScore.height } } : {}),
        };
        content.push({ type: 'text', text: JSON.stringify(summary) });
        for (const b of bars) {
          if (b && b.hasImage && typeof b.dataBase64 === 'string' && b.dataBase64) {
            content.push({ type: 'text', text: `Bar #${b.bar} (imgBar=${b.imgBar}, ${b.startSec ?? '?'}s–${b.endSec ?? '?'}s)` });
            content.push({ type: 'image', data: b.dataBase64, mimeType: b.mimeType || 'image/png' });
          }
        }
        if (data?.fullScore?.exists && typeof data.fullScore.dataBase64 === 'string' && data.fullScore.dataBase64) {
          content.push({ type: 'text', text: `Full score overview for "${data?.name || name}"` });
          content.push({ type: 'image', data: data.fullScore.dataBase64, mimeType: data.fullScore.mimeType || 'image/jpeg' });
        }
        return { __mcpContent: content };
      },
    },
    {
      name: 'get_pdf_pages',
      description: 'Render original PDF drum score pages (up to 4 pages per call) as multimodal MCP image blocks so you can inspect legends, repeat signs, codas, odd meters, and full-system layout.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional song name (defaults to currently open workbench song)' },
          pages: { type: 'string', description: '1-based page list or ranges, e.g. "1,3-4" (max 4 per call)' },
          startPage: { type: 'integer', minimum: 1, description: '1-based inclusive start page (alternative to pages)' },
          endPage: { type: 'integer', minimum: 1, description: '1-based inclusive end page (alternative to pages, max 4)' },
          maxDim: { type: 'integer', minimum: 600, maximum: 2400, description: 'Max width/height in pixels (default 1600)' },
        },
      },
      async handler(args) {
        let name = typeof args.name === 'string' ? args.name.trim() : '';
        if (!name && typeof dispatchWorkbench === 'function') {
          const state = await dispatchWorkbench({ type: 'get_workbench_state' }).catch(() => null);
          name = String(state?.song?.name || state?.activeSong || state?.name || '').trim();
        }
        name = requireNonEmptyString(name, 'name');
        const params = new URLSearchParams({ name });
        if (typeof args.pages === 'string' && args.pages.trim()) {
          params.set('pages', args.pages.trim());
        } else if (args.startPage !== undefined || args.endPage !== undefined) {
          if (args.startPage !== undefined) params.set('start_page', String(Math.max(1, Math.round(Number(args.startPage)))));
          if (args.endPage !== undefined) params.set('end_page', String(Math.max(1, Math.round(Number(args.endPage)))));
        }
        if (args.maxDim !== undefined) params.set('max_dim', String(Math.max(600, Math.min(2400, Math.round(Number(args.maxDim))))));

        const data = await requireService(callBackend, 'callBackend')('/api/song-media/pdf-pages?' + params.toString(), { timeoutMs: 30000 });
        const pages = Array.isArray(data?.pages) ? data.pages : [];
        const summaryPages = pages.map((p) => {
          const { dataBase64: _drop, ...meta } = p || {};
          return meta;
        });
        const summary = {
          ok: true,
          name: data?.name || name,
          totalPages: data?.totalPages ?? 0,
          truncated: Boolean(data?.truncated),
          path: data?.path || '',
          pages: summaryPages,
        };
        const content = [{ type: 'text', text: JSON.stringify(summary) }];
        for (const p of pages) {
          if (p && typeof p.dataBase64 === 'string' && p.dataBase64) {
            content.push({ type: 'text', text: `PDF Page #${p.page} (${p.width ?? '?'}x${p.height ?? '?'})` });
            content.push({ type: 'image', data: p.dataBase64, mimeType: p.mimeType || 'image/jpeg' });
          }
        }
        return { __mcpContent: content };
      },
    },
    {
      name: 'get_song_media_excerpt',
      description: 'Extract a short video frame sequence and/or audio clip excerpt for a bar/time range, and always return the original video, audio, and stem file paths inside DRUMAIO_DATA_DIR so you can inspect or process them directly.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional song name (defaults to currently open workbench song)' },
          mode: { type: 'string', enum: ['video-frames', 'audio', 'both'], description: 'What to extract (default: both)' },
          startBar: { type: 'integer', minimum: 1, description: '1-based start bar' },
          endBar: { type: 'integer', minimum: 1, description: '1-based end bar' },
          startSec: { type: 'number', minimum: 0, description: 'Explicit start time in seconds' },
          endSec: { type: 'number', minimum: 0, description: 'Explicit end time in seconds (max 30s span)' },
          frameCount: { type: 'integer', minimum: 1, maximum: 12, description: 'Number of video frames to extract (1-12, default 4)' },
          stem: { type: 'string', description: 'Audio source: mix (default), drums, no_drums, kick, snare, toms, hh, ride or crash. Fails if that stem is not separated' },
          audioQuality: { type: 'string', enum: ['high', 'compact'], description: 'Audio quality: high (default, stereo 44.1kHz 128kbps MP3) or compact (mono 22.05kHz 64kbps MP3)' },
          includeAudioBase64: { type: 'boolean', description: 'Set true to also receive the clip as audio (up to 2 MB) when you can process sound' },
        },
      },
      async handler(args) {
        let name = typeof args.name === 'string' ? args.name.trim() : '';
        if (!name && typeof dispatchWorkbench === 'function') {
          const state = await dispatchWorkbench({ type: 'get_workbench_state' }).catch(() => null);
          name = String(state?.song?.name || state?.activeSong || state?.name || '').trim();
        }
        name = requireNonEmptyString(name, 'name');
        const params = new URLSearchParams({ name });
        if (args.mode) params.set('mode', String(args.mode));
        if (args.startBar !== undefined) params.set('start_bar', String(Math.max(1, Math.round(Number(args.startBar)))));
        if (args.endBar !== undefined) params.set('end_bar', String(Math.max(1, Math.round(Number(args.endBar)))));
        if (args.startSec !== undefined) params.set('start_sec', String(Math.max(0, Number(args.startSec))));
        if (args.endSec !== undefined) params.set('end_sec', String(Math.max(0, Number(args.endSec))));
        if (args.frameCount !== undefined) params.set('frame_count', String(Math.max(1, Math.min(12, Math.round(Number(args.frameCount))))));
        if (args.stem) params.set('stem', String(args.stem));
        if (args.audioQuality) params.set('audio_quality', String(args.audioQuality));
        if (args.includeAudioBase64) params.set('include_audio_base64', 'true');

        const data = await requireService(callBackend, 'callBackend')('/api/song-media/excerpt?' + params.toString(), { timeoutMs: 30000 });
        const frames = Array.isArray(data?.frames) ? data.frames : [];
        const rawAudio = data?.audioClip && typeof data.audioClip === 'object' ? data.audioClip : {};
        const { dataBase64: audioB64, ...audioMeta } = rawAudio;
        const summary = {
          ok: true,
          name: data?.name || name,
          mode: data?.mode || 'both',
          startSec: data?.startSec,
          endSec: data?.endSec,
          videoPath: data?.videoPath || '',
          audioPath: data?.audioPath || '',
          stems: Array.isArray(data?.stems) ? data.stems : [],
          frameCount: frames.length,
          audioClip: audioMeta,
        };
        const content = [{ type: 'text', text: JSON.stringify(summary) }];
        for (const f of frames) {
          if (f && typeof f.dataBase64 === 'string' && f.dataBase64) {
            content.push({ type: 'text', text: `Video frame at ${f.timeSec ?? '?'}s (${f.width ?? '?'}x${f.height ?? '?'})` });
            content.push({ type: 'image', data: f.dataBase64, mimeType: f.mimeType || 'image/jpeg' });
          }
        }
        if (typeof audioB64 === 'string' && audioB64) {
          content.push({ type: 'audio', data: audioB64, mimeType: rawAudio.mimeType || 'audio/mpeg' });
        }
        return { __mcpContent: content };
      },
    },
    {
      name: 'rename_song',
      description: 'Rename an existing song and its associated library assets.',
      category: 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          oldName: { type: 'string', description: 'Current song name' },
          newName: { type: 'string', description: 'New song name' },
        },
        required: ['oldName', 'newName'],
      },
      async handler(args) {
        const oldName = requireNonEmptyString(args.oldName, 'oldName');
        const newName = requireNonEmptyString(args.newName, 'newName');
        const res = await requireService(callBackend, 'callBackend')('/api/rename', {
          method: 'POST',
          body: { old: oldName, new: newName },
        });
        emitLibraryChanged({ action: 'rename', oldName, newName });
        return res;
      },
    },
    {
      name: 'delete_song',
      description: 'Permanently delete a song and all its library files and caches.',
      category: 'library.destructive',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name to delete' },
        },
        required: ['name'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name');
        const res = await requireService(callBackend, 'callBackend')('/api/delete-song', {
          method: 'POST',
          body: { name },
        });
        emitLibraryChanged({ action: 'delete', deletedName: name });
        return res;
      },
    },
    {
      name: 'restore_song_original',
      description: 'Discard saved manual annotations for a song and restore its original OMR/ADT recognition grid.',
      category: 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name in library' },
        },
        required: ['name'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name');
        const res = await requireService(callBackend, 'callBackend')('/api/delete-annotated', {
          method: 'POST',
          body: { name },
        });
        emitLibraryChanged({ action: 'restore', reloadedSongName: name });
        return res;
      },
    },
    {
      name: 'fetch_video_url',
      description: 'Download a Bilibili or YouTube video into the library and queue auto, OMR, or ADT transcription. Omit `name` to auto-resolve the video title (do not pass raw BV/video IDs unless requested). Returns immediately while transcription runs in the background (typically 1-3 minutes); monitor progress with get_job_status(name, waitSeconds=15) until done=true.',
      category: 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Bilibili or YouTube URL' },
          name: { type: 'string', description: 'Optional clean target song name; omit to auto-resolve the video title' },
          route: { type: 'string', enum: ['auto', 'omr', 'adt'] },
          step: { type: 'number', minimum: 0.5, maximum: 60 },
        },
        required: ['url'],
      },
      async handler(args) {
        const url = requireNonEmptyString(args.url, 'url');
        const body = { url };
        if (typeof args.name === 'string' && args.name.trim()) {
          body.name = args.name.trim();
        }
        if (typeof args.route === 'string' && ['auto', 'omr', 'adt'].includes(args.route)) {
          body.route = args.route;
        }
        if (typeof args.step === 'number' && Number.isFinite(args.step)) {
          body.step = args.step;
        }
        const res = await requireService(callBackend, 'callBackend')('/api/fetch-url', {
          method: 'POST',
          body,
        });
        emitLibraryChanged({ jobName: (res && res.name) || body.name, action: 'fetch' });
        return res;
      },
    },
    {
      name: 'get_job_status',
      description: 'Check live background download/OMR/ADT job progress (stage, pct, running, done, error). Pass waitSeconds (e.g. 15) along with previous sinceStage/sincePct to wait cleanly for the next progress update or completion without tight polling.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name returned by fetch_video_url or process_video' },
          waitSeconds: { type: 'number', minimum: 0, maximum: 30, description: 'Optional seconds to wait for a progress update or job completion (0-30)' },
          sinceStage: { type: 'string', description: 'Optional last observed stage string; returns early as soon as stage changes' },
          sincePct: { type: 'integer', minimum: 0, maximum: 100, description: 'Optional last observed percentage; returns early as soon as pct changes' },
        },
        required: ['name'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name');
        const params = new URLSearchParams({ name });
        const waitSeconds =
          typeof args.waitSeconds === 'number' && Number.isFinite(args.waitSeconds)
            ? Math.max(0, Math.min(30, args.waitSeconds))
            : 0;
        if (waitSeconds > 0) params.set('wait', String(waitSeconds));
        if (typeof args.sinceStage === 'string' && args.sinceStage.trim()) {
          params.set('since_stage', args.sinceStage.trim());
        }
        if (typeof args.sincePct === 'number' && Number.isInteger(args.sincePct)) {
          params.set('since_pct', String(args.sincePct));
        }
        return requireService(callBackend, 'callBackend')('/api/status?' + params.toString(), {
          timeoutMs: Math.round((waitSeconds + 15) * 1000),
        });
      },
    },
    {
      name: 'process_video',
      description: 'Trigger or re-run OMR / ADT / auto recognition for an existing song. The result replaces the shown score; a saved score is kept as a backup the user can swap back. Monitor progress via get_job_status.',
      category: 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name in library' },
          route: { type: 'string', enum: ['auto', 'omr', 'adt'] },
          step: { type: 'number', minimum: 1, maximum: 60 },
        },
        required: ['name'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name');
        const body = { name };
        if (args.route && args.route !== 'auto') body.route = args.route;
        if (typeof args.step === 'number' && Number.isFinite(args.step)) body.step = args.step;
        const res = await requireService(callBackend, 'callBackend')('/api/process', {
          method: 'POST',
          body,
        });
        emitLibraryChanged({ jobName: (res && res.name) || name, action: 'process' });
        return res;
      },
    },
    {
      name: 'align_song_tempo',
      description: 'Analyze backing-track audio downbeats and compute/apply piecewise section tempo (`barBpm`) to eliminate cumulative drift on live/no-click tracks or variable-tempo sections.',
      category: 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name in library' },
          apply: { type: 'boolean', description: 'Set true (default) to persist detected section barBpm, or false to preview only' },
        },
        required: ['name'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name');
        const apply = args.apply !== false;
        const res = await requireService(callBackend, 'callBackend')('/api/auto-tempo-map', {
          method: 'POST',
          body: { name, apply },
        });
        if (apply) {
          emitLibraryChanged({ reloadedSongName: name, action: 'align-tempo' });
        }
        return res;
      },
    },
    {
      name: 'convert_song_info',
      description: 'Inspect supported export format metadata and check song compatibility/existence without overwriting files.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name in the library' },
          format: { type: 'string', description: 'Target export format (dmo, midi, musicxml, gtp, gp3, gp4, gp5, gpx, gp, zip, json, pdf, mp4)' },
        },
        required: ['name', 'format'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name');
        const requestedFormat = requireNonEmptyString(args.format, 'format');
        const normalized = normalizeFormat(requestedFormat);
        const formatInfo = normalized ? EXPORT_FORMAT_METADATA[normalized] : null;
        const song = await requireService(callBackend, 'callBackend')(
          '/api/song?name=' + encodeURIComponent(name)
        );
        const exists = Boolean(song && !song.err);
        const bars = Array.isArray(song?.bars) ? song.bars : [];
        const hasTuplets = bars.some((b) => Array.isArray(b?.tuplets) && b.tuplets.length > 0);
        const warnings = [];
        if (normalized === 'gtp' && hasTuplets) {
          warnings.push('Guitar Pro 2.21 (.gtp) does not support rational tuplets.');
        }
        return {
          name,
          exists,
          format: normalized || requestedFormat.trim().toLowerCase(),
          supported: Boolean(formatInfo),
          formatInfo,
          supportedFormats: Object.keys(EXPORT_FORMAT_METADATA),
          songSummary: exists
            ? {
                barCount: song.total ?? bars.length,
                tempo: song.tempo || null,
                hasTuplets,
              }
            : null,
          warnings,
        };
      },
    },
    {
      name: 'export_song',
      description: 'Export a saved song to DRUMAIO_DATA_DIR/exports/ in a lossless or exact-time interchange format (dmo, zip, json, midi, musicxml, gp3, gp4, gp5, gpx, gp). Refuses lossy conversions per DMO contract. For PDF or MP4 recording, open the Performance modal via control_workbench_view.',
      category: 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name in library' },
          format: { type: 'string', description: 'Target export format (dmo, zip, json, midi, musicxml, gp3, gp4, gp5, gpx, gp)' },
          outputName: { type: 'string', description: 'Optional output filename stem (sanitized, stored inside DRUMAIO_DATA_DIR/exports/)' },
        },
        required: ['name', 'format'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name');
        const format = normalizeFormat(requireNonEmptyString(args.format, 'format')) || args.format.trim().toLowerCase();
        const body = { name, format };
        if (typeof args.outputName === 'string' && args.outputName.trim()) {
          body.outputName = args.outputName.trim();
        }
        return requireService(callBackend, 'callBackend')('/api/export-file', {
          method: 'POST',
          body,
          timeoutMs: 45000,
        });
      },
    },
    {
      name: 'manage_stems',
      description: 'Inspect Demucs stem-separation status, trigger background separation (drums, no_drums and six kit parts), or switch the active playback backing stem.',
      category: 'read.library',
      resolveCategory: (args) => {
        if (args?.action === 'separate') return 'library.write';
        if (args?.action === 'select') return 'ui.layout';
        return 'read.library';
      },
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['status', 'separate', 'select'], description: 'status=check stems, separate=run Demucs stem separation, select=switch active backing stem in player' },
          name: { type: 'string', description: 'Song name in library (required for status and separate)' },
          stem: { type: 'string', description: 'Backing stem for action="select": "" for the full mix, "no_drums", "drums", or one kit part: "kick", "snare", "toms", "hh", "ride", "crash"' },
        },
        required: ['action'],
      },
      async handler(args) {
        const action = args.action;
        if (action === 'select') {
          return requireService(dispatchWorkbench, 'dispatchWorkbench')({
            type: 'configure_practice',
            backingStem: typeof args.stem === 'string' ? args.stem : '',
          });
        }
        const name = requireNonEmptyString(args.name, 'name');
        if (action === 'status') {
          return requireService(callBackend, 'callBackend')('/api/stem-status?name=' + encodeURIComponent(name));
        }
        if (action === 'separate') {
          const res = await requireService(callBackend, 'callBackend')('/api/separate-stems', {
            method: 'POST',
            body: { name },
          });
          emitLibraryChanged({ action: 'separate-stems', jobName: name });
          return res;
        }
        throw new Error(`Invalid manage_stems action: ${String(action)}`);
      },
    },
    {
      name: 'manage_lan_share',
      description: 'Control LAN peer-to-peer score sharing with Drummer mobile/desktop devices (start/stop/respond receive, start/status/cancel broadcast).',
      category: 'read.library',
      resolveCategory: (args) =>
        args?.action === 'receive_status' || args?.action === 'broadcast_status'
          ? 'read.library'
          : 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'receive_status',
              'receive_start',
              'receive_stop',
              'receive_respond',
              'broadcast_status',
              'broadcast_start',
              'broadcast_cancel',
            ],
          },
          offerId: { type: 'string', description: 'Offer ID for receive_respond' },
          accept: { type: 'boolean', description: 'Accept or decline for receive_respond' },
          songName: { type: 'string', description: 'Song name for broadcast_start' },
          jobId: { type: 'string', description: 'Broadcast job ID for broadcast_status / broadcast_cancel' },
        },
        required: ['action'],
      },
      async handler(args) {
        const backend = requireService(callBackend, 'callBackend');
        switch (args.action) {
          case 'receive_status':
            return backend('/api/lan/receive/status');
          case 'receive_start':
            return backend('/api/lan/receive/start', { method: 'POST', body: {} });
          case 'receive_stop':
            return backend('/api/lan/receive/stop', { method: 'POST', body: {} });
          case 'receive_respond': {
            const offerId = requireNonEmptyString(args.offerId, 'offerId');
            const res = await backend('/api/lan/receive/respond', {
              method: 'POST',
              body: { offerId, accept: Boolean(args.accept) },
            });
            if (args.accept) emitLibraryChanged({ action: 'lan-receive' });
            return res;
          }
          case 'broadcast_start': {
            const name = requireNonEmptyString(args.songName, 'songName');
            return backend('/api/lan/broadcast/start', { method: 'POST', body: { name } });
          }
          case 'broadcast_status': {
            const qs = args.jobId ? '?jobId=' + encodeURIComponent(String(args.jobId)) : '';
            return backend('/api/lan/broadcast/status' + qs);
          }
          case 'broadcast_cancel':
            return backend('/api/lan/broadcast/cancel', {
              method: 'POST',
              body: args.jobId ? { jobId: String(args.jobId) } : {},
            });
          default:
            throw new Error(`Invalid manage_lan_share action: ${String(args.action)}`);
        }
      },
    },
    {
      name: 'get_workbench_state',
      description: 'Get the full live state of the active workbench editor (active song, tempo, meter, dynamics, layout, playback rate/volumes, practice settings, drum kit/mix, view toggles, cursor, and active modal).',
      category: 'read.workbench',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({ type: 'get_workbench_state' });
      },
    },
    {
      name: 'open_song',
      description: 'Open a song from the library in the live workbench editor.',
      category: 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name to open' },
        },
        required: ['name'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name');
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({ type: 'open_song', name });
      },
    },
    {
      name: 'edit_cells',
      description: 'Directly edit drum grid cells in one bar (barIndex + edits) or multiple bars (barEdits) of the active score in one undoable transaction (respecting per-bar meter steps and tuplet coverage; up to 128 cell edits per call).',
      category: 'editor.mutate',
      opCount: (args) => {
        if (Array.isArray(args?.barEdits) && args.barEdits.length > 0) {
          return Math.max(1, args.barEdits.length);
        }
        return 1;
      },
      inputSchema: {
        type: 'object',
        properties: {
          barIndex: { type: 'integer', minimum: 0, description: '0-based bar index (single-bar mode)' },
          edits: {
            type: 'array',
            minItems: 1,
            maxItems: 128,
            items: {
              type: 'object',
              properties: {
                drum: { type: 'string' },
                cell: { type: 'integer', minimum: 0 },
                state: {
                  type: 'integer',
                  minimum: 0,
                  maximum: 14,
                  description: '0=off, 1=normal, 2=ghost, 3=flam/grace, 4=double-32nd, 5=first-32nd, 6=second-32nd, 7-9=ghost-32nd, 10=accent, 11-13=accent-32nd, 14=roll',
                },
              },
              required: ['drum', 'cell', 'state'],
            },
          },
          barEdits: {
            type: 'array',
            minItems: 1,
            maxItems: 16,
            description: 'Optional multi-bar batch: [{ barIndex, edits: [{ drum, cell, state }] }]',
            items: {
              type: 'object',
              properties: {
                barIndex: { type: 'integer', minimum: 0 },
                edits: {
                  type: 'array',
                  minItems: 1,
                  items: {
                    type: 'object',
                    properties: {
                      drum: { type: 'string' },
                      cell: { type: 'integer', minimum: 0 },
                      state: { type: 'integer', minimum: 0, maximum: 14 },
                    },
                    required: ['drum', 'cell', 'state'],
                  },
                },
              },
              required: ['barIndex', 'edits'],
            },
          },
        },
      },
      async handler(args) {
        if (Array.isArray(args.barEdits) && args.barEdits.length > 0) {
          let totalEdits = 0;
          for (const batch of args.barEdits) {
            if (!batch || !Number.isInteger(batch.barIndex) || batch.barIndex < 0) {
              throw new Error('Each barEdits entry must have a non-negative integer barIndex');
            }
            if (!Array.isArray(batch.edits) || batch.edits.length === 0) {
              throw new Error('Each barEdits entry must have a non-empty edits array');
            }
            totalEdits += batch.edits.length;
          }
          if (totalEdits > 128) {
            throw new Error(`Too many cell edits in one call (${totalEdits} > 128); split across calls`);
          }
          return requireService(dispatchWorkbench, 'dispatchWorkbench')({
            type: 'edit_cells',
            barEdits: args.barEdits,
          });
        }
        if (!Number.isInteger(args.barIndex) || args.barIndex < 0) {
          throw new Error('barIndex must be a non-negative integer');
        }
        if (!Array.isArray(args.edits) || args.edits.length === 0) {
          throw new Error('edits must be a non-empty array');
        }
        if (args.edits.length > 128) {
          throw new Error(`Too many cell edits in one call (${args.edits.length} > 128); split across calls`);
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'edit_cells',
          barIndex: args.barIndex,
          edits: args.edits,
        });
      },
    },
    {
      name: 'copy_bars',
      description: 'Duplicate or copy a contiguous range of bars (preserving notes, tuplets, techniques, sticking, meter, and bar BPM) either by inserting copies after targetBarIndex or overwriting starting at targetBarIndex.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          sourceStartBar: { type: 'integer', minimum: 0, description: '0-based inclusive source start bar' },
          sourceEndBar: { type: 'integer', minimum: 0, description: '0-based inclusive source end bar (defaults to sourceStartBar)' },
          mode: { type: 'string', enum: ['insert', 'overwrite'], description: 'insert (default) inserts cloned bars after targetBarIndex; overwrite replaces existing bars starting at targetBarIndex' },
          targetBarIndex: { type: 'integer', minimum: -1, description: '0-based target bar index (for insert, defaults to sourceEndBar; -1 inserts at start)' },
          repeatCount: { type: 'integer', minimum: 1, maximum: 16, description: 'Number of copies to insert/paste (default 1)' },
        },
        required: ['sourceStartBar'],
      },
      async handler(args) {
        if (!Number.isInteger(args.sourceStartBar) || args.sourceStartBar < 0) {
          throw new Error('sourceStartBar must be a non-negative integer');
        }
        const sourceEndBar = args.sourceEndBar !== undefined ? args.sourceEndBar : args.sourceStartBar;
        if (!Number.isInteger(sourceEndBar) || sourceEndBar < args.sourceStartBar) {
          throw new Error('sourceEndBar must be an integer >= sourceStartBar');
        }
        const mode = args.mode === 'overwrite' ? 'overwrite' : 'insert';
        const targetBarIndex =
          args.targetBarIndex !== undefined ? args.targetBarIndex : sourceEndBar;
        if (!Number.isInteger(targetBarIndex) || targetBarIndex < (mode === 'insert' ? -1 : 0)) {
          throw new Error('Invalid targetBarIndex');
        }
        const repeatCount = args.repeatCount !== undefined ? args.repeatCount : 1;
        if (!Number.isInteger(repeatCount) || repeatCount < 1 || repeatCount > 16) {
          throw new Error('repeatCount must be an integer 1..16');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'copy_bars',
          sourceStartBar: args.sourceStartBar,
          sourceEndBar,
          mode,
          targetBarIndex,
          repeatCount,
        });
      },
    },
    {
      name: 'edit_bar_bpm',
      description: 'Set or clear a per-bar BPM override in the active score.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          barIndex: { type: 'integer', minimum: 0 },
          bpm: { type: ['number', 'null'], description: 'Bar BPM override or null to clear' },
        },
        required: ['barIndex', 'bpm'],
      },
      async handler(args) {
        if (!Number.isInteger(args.barIndex) || args.barIndex < 0) {
          throw new Error('barIndex must be a non-negative integer');
        }
        if (args.bpm !== null && (typeof args.bpm !== 'number' || !Number.isFinite(args.bpm) || args.bpm <= 0)) {
          throw new Error('bpm must be a positive number or null');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'edit_bar_bpm',
          barIndex: args.barIndex,
          bpm: args.bpm,
        });
      },
    },
    {
      name: 'edit_bar_meter',
      description: 'Change the default song time signature (omit barIndex) or set a per-bar meter override (pass barIndex), supporting compound and odd meters like 6/8, 7/8, 5/4, 12/8. Music keeps its position and bar lines move, so the bar count can change.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          meter: {
            type: 'array',
            items: { type: 'integer' },
            minItems: 2,
            maxItems: 2,
            description: 'Time signature [numerator, denominator], e.g. [4, 4], [6, 8], [7, 8], [5, 4]',
          },
          barIndex: { type: 'integer', minimum: 0, description: 'Optional 0-based bar index; omit to change the song default meter' },
        },
        required: ['meter'],
      },
      async handler(args) {
        if (!Array.isArray(args.meter) || args.meter.length !== 2 || !args.meter.every((n) => Number.isInteger(n) && n > 0)) {
          throw new Error('meter must be [numerator, denominator] of positive integers');
        }
        if (args.barIndex !== undefined && (!Number.isInteger(args.barIndex) || args.barIndex < 0)) {
          throw new Error('barIndex must be a non-negative integer');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'edit_bar_meter',
          meter: args.meter,
          ...(args.barIndex !== undefined ? { barIndex: args.barIndex } : {}),
          ...(args.reflow !== undefined ? { reflow: Boolean(args.reflow) } : {}),
        });
      },
    },
    {
      name: 'insert_bar',
      description: 'Insert a new empty bar after the specified bar index.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          afterBarIndex: { type: 'integer', minimum: -1 },
        },
        required: ['afterBarIndex'],
      },
      async handler(args) {
        if (!Number.isInteger(args.afterBarIndex) || args.afterBarIndex < -1) {
          throw new Error('afterBarIndex must be an integer >= -1');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'insert_bar',
          afterBarIndex: args.afterBarIndex,
        });
      },
    },
    {
      name: 'delete_bar',
      description: 'Delete a bar at the specified index from the active score.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          barIndex: { type: 'integer', minimum: 0 },
        },
        required: ['barIndex'],
      },
      async handler(args) {
        if (!Number.isInteger(args.barIndex) || args.barIndex < 0) {
          throw new Error('barIndex must be a non-negative integer');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'delete_bar',
          barIndex: args.barIndex,
        });
      },
    },
    {
      name: 'set_tempo',
      description: 'Update global score BPM and/or audio offset in milliseconds.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          bpm: { type: 'number', minimum: 20, maximum: 360 },
          offsetMs: { type: 'number' },
        },
      },
      async handler(args) {
        const payload = { type: 'set_tempo' };
        if (args.bpm !== undefined) payload.bpm = args.bpm;
        if (args.offsetMs !== undefined) payload.offsetMs = args.offsetMs;
        return requireService(dispatchWorkbench, 'dispatchWorkbench')(payload);
      },
    },
    {
      name: 'set_groove_feel',
      description: 'Set the active score groove feel ("straight" or "shuffle-8" triplet swing).',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          grooveFeel: { type: 'string', enum: ['straight', 'shuffle-8'] },
        },
        required: ['grooveFeel'],
      },
      async handler(args) {
        if (!['straight', 'shuffle-8'].includes(args.grooveFeel)) {
          throw new Error('grooveFeel must be "straight" or "shuffle-8"');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'set_groove_feel',
          grooveFeel: args.grooveFeel,
        });
      },
    },
    {
      name: 'edit_tuplet',
      description: 'Create, update, or remove (count=0) a rational tuplet overlay in a bar, with tuplet flams (graceDrums) and sticking. One tuplet fits a time range: hits must be passed to replace one that has notes. Removal drops its notes unless restoreNotes is true, which reports strokes moved to the nearest sixteenth.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          barIndex: { type: 'integer', minimum: 0 },
          start: { type: 'integer', minimum: 0 },
          len: { type: 'integer', minimum: 1 },
          count: { type: 'integer', minimum: 0, maximum: 12 },
          rows: { type: 'array', items: { type: 'string' } },
          hits: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                slot: { type: 'integer', minimum: 0 },
                drums: { type: 'object', description: 'Map of drum name -> 1 (normal) | 2 (ghost) | 3 (accent)' },
                graceDrums: { type: 'array', items: { type: 'string' }, description: 'Optional drums played as flam/grace notes on this slot' },
                sticking: { type: 'string', enum: ['R', 'L', 'r', 'l'] },
              },
              required: ['slot', 'drums'],
            },
          },
          restoreNotes: { type: 'boolean', description: 'When count=0, restore tuplet hits back onto straight grid cells (default false)' },
        },
        required: ['barIndex', 'start', 'len', 'count'],
      },
      async handler(args) {
        if (!Number.isInteger(args.barIndex) || args.barIndex < 0) {
          throw new Error('barIndex must be a non-negative integer');
        }
        if (!Number.isInteger(args.start) || args.start < 0 || !Number.isInteger(args.len) || args.len < 1) {
          throw new Error('start and len must be valid integers');
        }
        if (!Number.isInteger(args.count) || args.count < 0 || args.count > 12) {
          throw new Error('count must be an integer 0..12');
        }
        const payload = {
          type: 'edit_tuplet',
          barIndex: args.barIndex,
          start: args.start,
          len: args.len,
          count: args.count,
        };
        if (Array.isArray(args.rows)) payload.rows = args.rows;
        if (Array.isArray(args.hits)) payload.hits = args.hits;
        if (args.restoreNotes === true) payload.restoreNotes = true;
        return requireService(dispatchWorkbench, 'dispatchWorkbench')(payload);
      },
    },
    {
      name: 'edit_techniques',
      description: 'Set or clear drum articulation techniques on active cells (Snare: snare-cross-stick / snare-rimshot; Ride: ride-bell; Hi-Hat Closed: hihat-pedal; Hi-Hat Open: hihat-half; Crash 1/Crash 2/China: cymbal-choke).',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          edits: {
            type: 'array',
            minItems: 1,
            maxItems: 128,
            items: {
              type: 'object',
              properties: {
                barIndex: { type: 'integer', minimum: 0 },
                drum: { type: 'string' },
                cell: { type: 'integer', minimum: 0 },
                technique: {
                  type: ['string', 'null'],
                  enum: ['snare-cross-stick', 'snare-rimshot', 'ride-bell', 'hihat-pedal', 'hihat-half', 'cymbal-choke', null],
                },
              },
              required: ['barIndex', 'drum', 'cell', 'technique'],
            },
          },
        },
        required: ['edits'],
      },
      async handler(args) {
        if (!Array.isArray(args.edits) || args.edits.length === 0) {
          throw new Error('edits must be a non-empty array');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'edit_techniques',
          edits: args.edits,
        });
      },
    },
    {
      name: 'edit_sticking',
      description: 'Set or clear hand sticking marks (R, L, r, l, or two-char mask like "RL" for double-32nd cells; null clears) on grid cells or tuplet slots.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          edits: {
            type: 'array',
            minItems: 1,
            maxItems: 128,
            items: {
              type: 'object',
              properties: {
                barIndex: { type: 'integer', minimum: 0 },
                drum: { type: 'string', description: 'Drum name for grid cell sticking' },
                cell: { type: 'integer', minimum: 0, description: 'Cell index for grid cell sticking' },
                part: { type: 'integer', enum: [0, 1], description: 'Attack part for double-32nd cells (0=first, 1=second)' },
                tupletIndex: { type: 'integer', minimum: 0, description: 'Alternative: 0-based tuplet index in bar' },
                slot: { type: 'integer', minimum: 0, description: 'Alternative: 0-based slot inside tuplet' },
                hand: { type: ['string', 'null'], description: '"R", "L", "r", "l", two-char mask (e.g. "RL"), or null to clear' },
              },
              required: ['barIndex', 'hand'],
            },
          },
        },
        required: ['edits'],
      },
      async handler(args) {
        if (!Array.isArray(args.edits) || args.edits.length === 0) {
          throw new Error('edits must be a non-empty array');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'edit_sticking',
          edits: args.edits,
        });
      },
    },
    {
      name: 'edit_dynamics',
      description: 'Add, replace, remove, or clear crescendo/diminuendo dynamic hairpins across global cell ranges (optionally scoped to specific drum rows).',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'set', 'remove', 'clear'], description: 'add=append/replace overlapping hairpin, set=replace entire dynamics list, remove=remove overlapping hairpin, clear=remove all' },
          startBar: { type: 'integer', minimum: 0, description: '0-based start bar (converted with startCell into global flat cell index)' },
          startCell: { type: 'integer', minimum: 0, description: '0-based cell within startBar (or global cell if startBar omitted)' },
          len: { type: 'integer', minimum: 1, description: 'Span length in 16th-note cells' },
          mode: { type: 'string', enum: ['crescendo', 'diminuendo'] },
          rows: { type: 'array', items: { type: 'string' }, description: 'Optional drum row scope; omit for full-kit dynamics' },
          dynamics: {
            type: 'array',
            description: 'Full replacement dynamics array when action="set"',
            items: {
              type: 'object',
              properties: {
                start: { type: 'integer', minimum: 0 },
                len: { type: 'integer', minimum: 1 },
                mode: { type: 'string', enum: ['crescendo', 'diminuendo'] },
                rows: { type: 'array', items: { type: 'string' } },
              },
              required: ['start', 'len', 'mode'],
            },
          },
        },
        required: ['action'],
      },
      async handler(args) {
        if (!['add', 'set', 'remove', 'clear'].includes(args.action)) {
          throw new Error('action must be add, set, remove, or clear');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'edit_dynamics',
          action: args.action,
          ...(args.startBar !== undefined ? { startBar: args.startBar } : {}),
          ...(args.startCell !== undefined ? { startCell: args.startCell } : {}),
          ...(args.len !== undefined ? { len: args.len } : {}),
          ...(args.mode !== undefined ? { mode: args.mode } : {}),
          ...(Array.isArray(args.rows) ? { rows: args.rows } : {}),
          ...(Array.isArray(args.dynamics) ? { dynamics: args.dynamics } : {}),
        });
      },
    },
    {
      name: 'edit_score_layout',
      description: 'Update score metadata (scoreTitle, subtitle, author), notation system line breaks (1-based bar numbers), rehearsal marks (sectionMarks), independent backing sourceTempo, or trimToDrums start mode. Text fields are not part of Undo.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          scoreTitle: { type: 'string', maxLength: 120 },
          subtitle: { type: 'string', maxLength: 120 },
          author: { type: 'string', maxLength: 120 },
          systemBreaks: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'Full list of 1-based bar numbers that start a new stave system' },
          sectionMarks: { type: 'object', additionalProperties: { type: 'string' }, description: 'Full map of rehearsal marks by 1-based bar, e.g. { "1": "Intro", "9": "A" }. Omitted bars lose their mark' },
          toggleSystemBreakBar: { type: 'integer', minimum: 1, description: 'Toggle a single 1-based bar number system break' },
          sourceTempo: {
            type: ['object', 'null'],
            description: 'Independent backing-track source tempo { bpm, barBpmOverrides?: { "0": 116 } }, or null to follow score tempo',
          },
          trimToDrums: { type: 'boolean', description: 'Toggle skipping leading non-drum intro bars for ADT processing' },
        },
      },
      async handler(args) {
        const res = await requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'edit_score_layout',
          ...(args.scoreTitle !== undefined ? { scoreTitle: args.scoreTitle } : {}),
          ...(args.subtitle !== undefined ? { subtitle: args.subtitle } : {}),
          ...(args.author !== undefined ? { author: args.author } : {}),
          ...(Array.isArray(args.systemBreaks) ? { systemBreaks: args.systemBreaks } : {}),
          ...(args.sectionMarks !== undefined ? { sectionMarks: args.sectionMarks } : {}),
          ...(args.toggleSystemBreakBar !== undefined ? { toggleSystemBreakBar: args.toggleSystemBreakBar } : {}),
          ...(args.sourceTempo !== undefined ? { sourceTempo: args.sourceTempo } : {}),
          ...(typeof args.trimToDrums === 'boolean' ? { trimToDrums: args.trimToDrums } : {}),
        });
        if (typeof args.trimToDrums === 'boolean' && res?.name) {
          await requireService(callBackend, 'callBackend')('/api/start-mode', {
            method: 'POST',
            body: { name: res.name, trimToDrums: args.trimToDrums },
          }).catch(() => {});
        }
        return res;
      },
    },
    {
      name: 'set_playback',
      description: 'Control workbench playback (play, pause, stop, toggle), position, single-bar audition, playback speed rate (0.25–2.0x), drum/backing volumes, and band-limited listening of the backing.',
      category: 'read.workbench',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['play', 'pause', 'stop', 'toggle'] },
          barIndex: { type: 'integer', minimum: 0 },
          cellIndex: { type: 'integer', minimum: 0 },
          auditionBar: { type: ['integer', 'null'], minimum: 0, description: '0-based bar index to loop-audition a single bar; null ends the audition' },
          auditionBeat: { type: 'integer', minimum: 1, description: 'With auditionBar, loop only this 1-based quarter-note beat' },
          listenFocus: { type: 'string', enum: ['', 'kick', 'snare', 'toms', 'cymbals'], description: 'Filter the backing to one band by ear; "" restores full range' },
          playRate: { type: 'number', minimum: 0.25, maximum: 2.0, description: 'Playback speed multiplier (e.g. 0.5, 0.75, 1.0, 1.25)' },
          drumVolume: { type: 'number', minimum: 0, maximum: 1.5, description: 'Synthesized/sampled drum kit volume (0..1.5)' },
          backingVolume: { type: 'number', minimum: 0, maximum: 1.5, description: 'Backing audio volume (0..1.5)' },
        },
      },
      async handler(args) {
        if (args.action !== undefined && !['play', 'pause', 'stop', 'toggle'].includes(args.action)) {
          throw new Error('action must be play, pause, stop, or toggle');
        }
        const payload = { type: 'set_playback' };
        if (args.action !== undefined) payload.action = args.action;
        if (args.barIndex !== undefined) payload.barIndex = args.barIndex;
        if (args.cellIndex !== undefined) payload.cellIndex = args.cellIndex;
        if (args.auditionBar !== undefined) payload.auditionBar = args.auditionBar;
        if (args.auditionBeat !== undefined) payload.auditionBeat = args.auditionBeat;
        if (args.listenFocus !== undefined) payload.listenFocus = args.listenFocus;
        if (args.playRate !== undefined) payload.playRate = args.playRate;
        if (args.drumVolume !== undefined) payload.drumVolume = args.drumVolume;
        if (args.backingVolume !== undefined) payload.backingVolume = args.backingVolume;
        return requireService(dispatchWorkbench, 'dispatchWorkbench')(payload);
      },
    },
    {
      name: 'configure_practice',
      description: 'Configure live practice session options: A-B bar loopRange, metronome, clickLevel, subdivisions, beat accents, countIn bars, gap training [playBars, muteBars], speedLadder, practice queue, and backingStem.',
      category: 'ui.layout',
      inputSchema: {
        type: 'object',
        properties: {
          loopRange: {
            type: ['array', 'null'],
            items: { type: 'integer', minimum: 0 },
            minItems: 2,
            maxItems: 2,
            description: '0-based inclusive [startBar, endBar] loop range, or null to clear loop',
          },
          metronome: { type: 'boolean' },
          clickLevel: { type: 'number', minimum: 0, maximum: 1.5 },
          subdivisions: { type: 'integer', enum: [1, 2, 3, 4] },
          accents: { type: 'array', items: { type: 'integer', enum: [0, 1, 2] } },
          countIn: { type: 'integer', minimum: 0, maximum: 4 },
          gap: {
            type: ['array', 'null'],
            items: { type: 'integer', minimum: 1 },
            minItems: 2,
            maxItems: 2,
            description: '[playBars, muteBars] gap-click training, or null to disable',
          },
          speedLadder: {
            type: ['object', 'null'],
            properties: {
              step: { type: 'number', minimum: 0.01, maximum: 0.5 },
              every: { type: 'integer', minimum: 1, maximum: 16 },
              target: { type: 'number', minimum: 0.25, maximum: 2.0 },
            },
            description: 'Progressive tempo ramp config or null to disable',
          },
          queue: { type: 'array', items: { type: 'string' }, description: 'Song names in practice queue' },
          repeatQueue: { type: 'boolean' },
          backingStem: { type: 'string', description: 'Backing stem: "" for the full mix, "no_drums", "drums", or one kit part: "kick", "snare", "toms", "hh", "ride", "crash"' },
          reset: { type: 'boolean', description: 'Reset practice options back to defaults' },
        },
      },
      async handler(args) {
        const safeArgs = { ...(args || {}) };
        delete safeArgs.type;
        delete safeArgs.requestId;
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          ...safeArgs,
          type: 'configure_practice',
        });
      },
    },
    {
      name: 'configure_drum_kit',
      description: 'Inspect available drum kits/variants, switch the active drum kit preset (rock, rock-studio, rock-metal, jazz, jazz-brush, jazz-club, vintage, funk), override individual drum variants, adjust per-drum mix (volume 0–200% & color), or audition a drum/kit groove.',
      category: 'ui.theme',
      resolveCategory: (args) => {
        const keys = Object.keys(args || {}).filter((k) => args[k] !== undefined);
        return keys.length === 1 && keys[0] === 'listCatalog' ? 'read.library' : 'ui.theme';
      },
      inputSchema: {
        type: 'object',
        properties: {
          listCatalog: { type: 'boolean', description: 'Set true to return available built-in kits and custom uploaded sounds' },
          drumKit: {
            type: 'string',
            enum: ['rock', 'rock-studio', 'rock-metal', 'jazz', 'jazz-brush', 'jazz-club', 'vintage', 'funk'],
          },
          resetVariants: { type: 'boolean', description: 'Clear all per-drum variant overrides back to the active kit' },
          drumVariants: { type: 'object', description: 'Map of drum name -> variant ID (e.g. { "Snare": "kit:jazz" } or "" to follow kit)' },
          drumMix: {
            type: 'object',
            description: 'Map of drum name -> { volume?: 0..200, color?: -1..7 } (0=mute, 100=default, 200=+6dB)',
          },
          previewDrum: {
            type: 'object',
            properties: {
              drum: { type: 'string' },
              layer: { type: 'string', enum: ['normal', 'ghost', 'accent'] },
              technique: { type: 'string' },
            },
            required: ['drum'],
          },
          previewKitGroove: { type: 'boolean', description: 'Play a short 1-bar groove auditioning the active drum kit' },
        },
      },
      async handler(args) {
        const out = {};
        if (args.listCatalog) {
          out.catalog = await requireService(callBackend, 'callBackend')('/api/sounds');
        }
        const hasLiveControl =
          args.drumKit !== undefined ||
          args.resetVariants === true ||
          args.drumVariants !== undefined ||
          args.drumMix !== undefined ||
          args.previewDrum !== undefined ||
          args.previewKitGroove === true;
        if (hasLiveControl) {
          out.applied = await requireService(dispatchWorkbench, 'dispatchWorkbench')({
            type: 'configure_drum_kit',
            ...(args.drumKit !== undefined ? { drumKit: args.drumKit } : {}),
            ...(args.resetVariants === true ? { resetVariants: true } : {}),
            ...(args.drumVariants !== undefined ? { drumVariants: args.drumVariants } : {}),
            ...(args.drumMix !== undefined ? { drumMix: args.drumMix } : {}),
            ...(args.previewDrum !== undefined ? { previewDrum: args.previewDrum } : {}),
            ...(args.previewKitGroove === true ? { previewKitGroove: true } : {}),
          });
        }
        return out;
      },
    },
    {
      name: 'control_workbench_view',
      description: 'Control workbench UI view toggles, layout preferences, theme, language, cursor navigation, home view, and opening/closing modals (performance print/MP4 recording, backing offset, practice, score info, full score, draft, sounds, AI import, library backup, LAN share, shortcuts).',
      category: 'ui.layout',
      inputSchema: {
        type: 'object',
        properties: {
          showNotation: { type: 'boolean' },
          naturalSpacing: { type: 'boolean' },
          showSource: { type: 'boolean' },
          showDrumLabels: { type: 'boolean' },
          barsPerRow: { type: 'string', enum: ['auto', '1', '2', '3', '4'] },
          cursorStep: { type: 'string', enum: ['1', '2', '4'] },
          sidebarOpen: { type: 'boolean' },
          agentDockOpen: { type: 'boolean' },
          themeName: { type: 'string' },
          lang: { type: 'string' },
          selectCell: {
            type: 'object',
            properties: {
              bar: { type: 'integer', minimum: 0 },
              drum: { type: 'integer', minimum: 0 },
              cell: { type: 'integer', minimum: 0 },
            },
            required: ['bar', 'drum', 'cell'],
          },
          goHome: { type: 'boolean' },
          openModal: {
            type: ['string', 'null'],
            enum: [
              'performance',
              'offset',
              'practice',
              'scoreInfo',
              'fullScore',
              'aiImport',
              'draft',
              'sounds',
              'aiSettings',
              'updates',
              'libraryBackup',
              'lanReceive',
              'lanSend',
              'shortcuts',
              'scoreCheck',
              null,
            ],
          },
        },
      },
      async handler(args) {
        const safeArgs = { ...(args || {}) };
        delete safeArgs.type;
        delete safeArgs.requestId;
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          ...safeArgs,
          type: 'control_workbench_view',
        });
      },
    },
    {
      name: 'save_current_song',
      description: 'Persist the active workbench score edits to disk.',
      category: 'library.write',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({ type: 'save_current_song' });
      },
    },
    {
      name: 'undo_editor',
      description: 'Undo the last edit in the workbench editor history.',
      category: 'editor.mutate',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({ type: 'undo_editor' });
      },
    },
    {
      name: 'redo_editor',
      description: 'Redo a previously undone edit in the workbench editor history.',
      category: 'editor.mutate',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({ type: 'redo_editor' });
      },
    },
    {
      name: 'get_ui_spec',
      description: 'Read the active AffrescoUI WorkspaceUISpec state.',
      category: 'read.ui',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(workspaceUI, 'workspaceUI').getState();
      },
    },
    {
      name: 'patch_ui_spec',
      description: 'Atomically patch the live WorkspaceUISpec (theme tokens, density, slots, nodes, state, computed, shortcuts, macros, or sandboxed widgets).',
      category: 'ui.theme',
      inputSchema: {
        type: 'object',
        properties: {
          ops: { type: 'array', items: { type: 'object' }, minItems: 1 },
          summary: { type: 'string' },
        },
        required: ['ops', 'summary'],
      },
      async handler(args, context) {
        const summary = requireNonEmptyString(args.summary, 'summary');
        return requireService(workspaceUI, 'workspaceUI').applyPatch({
          ops: args.ops,
          summary,
          source: context.source,
        });
      },
    },
    {
      name: 'list_ui_history',
      description: 'List saved WorkspaceUISpec revision snapshots.',
      category: 'read.ui',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(workspaceUI, 'workspaceUI').listHistory();
      },
    },
    {
      name: 'rollback_ui_spec',
      description: 'Roll back WorkspaceUISpec to a previous revision number.',
      category: 'ui.layout',
      inputSchema: {
        type: 'object',
        properties: {
          revision: { type: 'integer', minimum: 1 },
        },
        required: ['revision'],
      },
      async handler(args) {
        if (!Number.isInteger(args.revision) || args.revision < 1) {
          throw new Error('revision must be a positive integer');
        }
        return requireService(workspaceUI, 'workspaceUI').rollback(args.revision);
      },
    },
    {
      name: 'reset_ui_spec',
      description: 'Reset WorkspaceUISpec back to factory defaults.',
      category: 'ui.layout',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(workspaceUI, 'workspaceUI').reset();
      },
    },
    {
      name: 'list_skills',
      description: 'List built-in and user-defined Drumaio Studio skills.',
      category: 'read.skills',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(skillsManager, 'skillsManager').listSkills();
      },
    },
    {
      name: 'read_skill',
      description: 'Read a skill definition and instructions by ID.',
      category: 'read.skills',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Skill identifier' },
        },
        required: ['id'],
      },
      async handler(args) {
        const id = requireNonEmptyString(args.id, 'id');
        return requireService(skillsManager, 'skillsManager').readSkill(id);
      },
    },
    {
      name: 'save_user_skill',
      description: 'Create or update a user-defined skill in DRUMAIO_DATA_DIR/skills.',
      category: 'ui.interaction',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          recommendedTools: { type: 'array', items: { type: 'string' } },
          body: { type: 'string' },
        },
        required: ['id', 'name', 'description', 'body'],
      },
      async handler(args) {
        const id = requireNonEmptyString(args.id, 'id');
        const name = requireNonEmptyString(args.name, 'name');
        const description = requireNonEmptyString(args.description, 'description');
        const body = requireNonEmptyString(args.body, 'body');
        return requireService(skillsManager, 'skillsManager').saveUserSkill({
          id,
          name,
          description,
          ...(Array.isArray(args.tags) ? { tags: args.tags } : {}),
          ...(Array.isArray(args.recommendedTools) ? { recommendedTools: args.recommendedTools } : {}),
          body,
        });
      },
    },
    {
      name: 'delete_user_skill',
      description: 'Delete a user-defined skill by ID.',
      category: 'ui.interaction',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'User skill identifier' },
        },
        required: ['id'],
      },
      async handler(args) {
        const id = requireNonEmptyString(args.id, 'id');
        return requireService(skillsManager, 'skillsManager').deleteUserSkill(id);
      },
    },
  ];

  const toolMap = new Map(tools.map((t) => [t.name, t]));

  async function recordAudit(entry) {
    if (typeof policy?.recordAudit === 'function') {
      try {
        await policy.recordAudit({ timestamp: new Date().toISOString(), ...entry });
      } catch {
        // Audit recording failure should not mask primary error handling.
      }
    }
  }

  function listTools() {
    return tools.map(({ name, description, category, inputSchema }) => ({
      name,
      description,
      category,
      inputSchema,
    }));
  }

  async function callTool(name, rawArgs = {}, context = { source: 'mcp' }) {
    const tool = toolMap.get(name);
    if (!tool) {
      throw new Error(`Unknown tool: ${name}`);
    }
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
    const ctx = { source: 'mcp', ...(context && typeof context === 'object' ? context : {}) };
    const target = args.name || args.id || args.oldName || undefined;

    let category = typeof tool.resolveCategory === 'function' ? tool.resolveCategory(args) : tool.category;
    let opCount = typeof tool.opCount === 'function' ? tool.opCount(args) : 1;
    let summary = tool.description;
    let diff;

    if (name === 'patch_ui_spec') {
      if (!Array.isArray(args.ops) || args.ops.length === 0) {
        throw new Error('ops must be a non-empty array');
      }
      const preview = await requireService(workspaceUI, 'workspaceUI').previewDiff(args.ops);
      category = resolveUiPatchCategory(args.ops, preview);
      opCount = args.ops.length;
      diff = preview?.diff ?? preview;
      summary = typeof args.summary === 'string' && args.summary.trim()
        ? args.summary
        : (preview?.summary || tool.description);
    }

    const evalResult = policy && typeof policy.evaluate === 'function'
      ? await policy.evaluate({ category, action: name, source: ctx.source, opCount, target })
      : { decision: 'allow' };

    const evalDecision = evalResult?.decision || 'deny';
    if (evalDecision === 'deny') {
      await recordAudit({
        source: ctx.source,
        tool: name,
        action: name,
        category,
        decision: 'deny',
        opCount,
        target,
        ok: false,
        reason: evalResult?.reason,
      });
      throw new Error(`Denied: ${evalResult?.reason || 'Policy denied action'}`);
    }

    let finalDecision = evalDecision;
    if (evalDecision === 'ask') {
      if (typeof requestApproval !== 'function') {
        await recordAudit({
          source: ctx.source,
          tool: name,
          action: name,
          category,
          decision: 'deny',
          opCount,
          target,
          ok: false,
          reason: 'No approval handler configured',
        });
        throw new Error('User denied action');
      }
      const approval = await requestApproval({
        source: ctx.source,
        tool: name,
        category,
        summary,
        diff,
        args,
      });
      const decision = typeof approval === 'string' ? approval : approval?.decision;
      if (decision === 'allow-session') {
        finalDecision = 'allow-session';
        if (typeof policy?.grantSessionAllow === 'function') {
          await policy.grantSessionAllow(category);
        }
      } else if (decision === 'allow-once') {
        finalDecision = 'allow-once';
      } else {
        await recordAudit({
          source: ctx.source,
          tool: name,
          action: name,
          category,
          decision: 'deny',
          opCount,
          target,
          ok: false,
        });
        throw new Error('User denied action');
      }
    }

    try {
      const result = await tool.handler(args, ctx);
      await recordAudit({
        source: ctx.source,
        tool: name,
        action: name,
        category,
        decision: finalDecision,
        opCount,
        target,
        ok: true,
      });
      return result;
    } catch (error) {
      await recordAudit({
        source: ctx.source,
        tool: name,
        action: name,
        category,
        decision: finalDecision,
        opCount,
        target,
        ok: false,
        error: error?.message || String(error),
      });
      throw error;
    }
  }

  return {
    listTools,
    callTool,
  };
}

module.exports = {
  createToolRegistry,
  EXPORT_FORMAT_METADATA,
};
