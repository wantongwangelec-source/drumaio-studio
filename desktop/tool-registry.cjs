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

function createToolRegistry({
  policy,
  requestApproval,
  workspaceUI,
  skillsManager,
  dispatchWorkbench,
  callBackend,
} = {}) {
  const tools = [
    {
      name: 'list_songs',
      description: 'List all songs in the Drumaio Studio library with metadata.',
      category: 'read.library',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        return requireService(callBackend, 'callBackend')('/api/videos');
      },
    },
    {
      name: 'get_song',
      description: 'Read a song score (grid, bars, tuplets, tempo, review metadata) from the library. For songs > 24 bars, returns lossless compact sparseBars by default so large scores fit MCP context; pass 0-based startBar/endBar to read a dense grid slice.',
      category: 'read.library',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Song name in the library' },
          startBar: { type: 'integer', minimum: 0, description: 'Optional 0-based inclusive start bar index for slicing large scores' },
          endBar: { type: 'integer', minimum: 0, description: 'Optional 0-based inclusive end bar index for slicing large scores' },
          includeGrid: { type: 'boolean', description: 'Set true to force dense 2D grid output; defaults to false for >24-bar full reads' },
        },
        required: ['name'],
      },
      async handler(args) {
        const name = requireNonEmptyString(args.name, 'name');
        const song = await requireService(callBackend, 'callBackend')('/api/song?name=' + encodeURIComponent(name));
        return formatSongForAgent(song, args);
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
        return requireService(callBackend, 'callBackend')('/api/rename', {
          method: 'POST',
          body: { old: oldName, new: newName },
        });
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
        return requireService(callBackend, 'callBackend')('/api/delete-song', {
          method: 'POST',
          body: { name },
        });
      },
    },
    {
      name: 'fetch_video_url',
      description: 'Download a Bilibili or YouTube video into the library and queue auto, OMR, or ADT transcription.',
      category: 'library.write',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Bilibili or YouTube URL' },
          name: { type: 'string', description: 'Target song name' },
          route: { type: 'string', enum: ['auto', 'omr', 'adt'] },
          step: { type: 'number', minimum: 0.5, maximum: 60 },
        },
        required: ['url', 'name'],
      },
      async handler(args) {
        const url = requireNonEmptyString(args.url, 'url');
        const name = requireNonEmptyString(args.name, 'name');
        const body = { url, name };
        if (typeof args.route === 'string' && ['auto', 'omr', 'adt'].includes(args.route)) {
          body.route = args.route;
        }
        if (typeof args.step === 'number' && Number.isFinite(args.step)) {
          body.step = args.step;
        }
        return requireService(callBackend, 'callBackend')('/api/fetch-url', {
          method: 'POST',
          body,
        });
      },
    },
    {
      name: 'process_video',
      description: 'Trigger or re-run OMR / ADT / auto recognition for an existing song.',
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
        return requireService(callBackend, 'callBackend')('/api/process', {
          method: 'POST',
          body,
        });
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
      name: 'get_workbench_state',
      description: 'Get the live state of the active workbench editor (active song, tempo, playback, cursor).',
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
      description: 'Directly edit drum grid cells in a bar of the active score through the undoable workbench command bus (respecting tuplet coverage; batch <= 25 edits per call).',
      category: 'editor.mutate',
      opCount: (args) => (Array.isArray(args?.edits) ? Math.max(1, args.edits.length) : 1),
      inputSchema: {
        type: 'object',
        properties: {
          barIndex: { type: 'integer', minimum: 0, description: '0-based bar index' },
          edits: {
            type: 'array',
            minItems: 1,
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
        },
        required: ['barIndex', 'edits'],
      },
      async handler(args) {
        if (!Number.isInteger(args.barIndex) || args.barIndex < 0) {
          throw new Error('barIndex must be a non-negative integer');
        }
        if (!Array.isArray(args.edits) || args.edits.length === 0) {
          throw new Error('edits must be a non-empty array');
        }
        return requireService(dispatchWorkbench, 'dispatchWorkbench')({
          type: 'edit_cells',
          barIndex: args.barIndex,
          edits: args.edits,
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
          bpm: { type: 'number', minimum: 1 },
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
      description: 'Create, update, or remove (count=0) a rational tuplet overlay in a bar, preserving lossless timing.',
      category: 'editor.mutate',
      inputSchema: {
        type: 'object',
        properties: {
          barIndex: { type: 'integer', minimum: 0 },
          start: { type: 'integer', minimum: 0 },
          len: { type: 'integer', minimum: 1 },
          count: { type: 'integer', minimum: 0, maximum: 12 },
          rows: { type: 'array', items: { type: 'string' } },
          hits: { type: 'array', items: { type: 'object' } },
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
        return requireService(dispatchWorkbench, 'dispatchWorkbench')(payload);
      },
    },
    {
      name: 'set_playback',
      description: 'Control workbench playback (play, pause, stop) and optional start position.',
      category: 'read.workbench',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['play', 'pause', 'stop'] },
          barIndex: { type: 'integer', minimum: 0 },
          cellIndex: { type: 'integer', minimum: 0 },
        },
        required: ['action'],
      },
      async handler(args) {
        if (!['play', 'pause', 'stop'].includes(args.action)) {
          throw new Error('action must be play, pause, or stop');
        }
        const payload = { type: 'set_playback', action: args.action };
        if (args.barIndex !== undefined) payload.barIndex = args.barIndex;
        if (args.cellIndex !== undefined) payload.cellIndex = args.cellIndex;
        return requireService(dispatchWorkbench, 'dispatchWorkbench')(payload);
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
          revision: { type: 'integer', minimum: 0 },
        },
        required: ['revision'],
      },
      async handler(args) {
        if (!Number.isInteger(args.revision) || args.revision < 0) {
          throw new Error('revision must be a non-negative integer');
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

    let category = tool.category;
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
