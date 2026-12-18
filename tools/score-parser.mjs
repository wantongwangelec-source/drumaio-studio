import fs from 'node:fs';
import * as at from '@coderline/alphatab';
import { Midi } from '@tonejs/midi';
const DRUMS = ['Crash 1','Crash 2','Hi-Hat Open','Hi-Hat Closed','Ride','Tom 1','Tom 2','Tom 3','Snare','Kick'];
const gm = new Map([[35,'Kick'],[36,'Kick'],[37,'Snare'],[38,'Snare'],[40,'Snare'],[42,'Hi-Hat Closed'],[44,'Hi-Hat Closed'],[46,'Hi-Hat Open'],[49,'Crash 1'],[57,'Crash 2'],[51,'Ride'],[53,'Ride'],[59,'Ride'],[50,'Tom 1'],[48,'Tom 1'],[47,'Tom 2'],[45,'Tom 2'],[43,'Tom 3'],[41,'Tom 3'],[52,'China']]);
const gmTechniques = new Map([[37, 'snare-cross-stick'], [44, 'hihat-pedal'], [53, 'ride-bell']]);
const [input, filename] = process.argv.slice(2);
// Drummer's meter model: 1..16 beats over a power-of-two note value, on a fixed sixteenth grid.
const DENOM = [2, 4, 8, 16];
const validMeter = m => Array.isArray(m) && m.length === 2 && Number.isInteger(m[0]) && m[0] >= 1 && m[0] <= 16 && DENOM.includes(m[1]);
const stepsOf = ([beats, denom]) => beats * 16 / denom;
const sameMeter = (a, b) => a[0] === b[0] && a[1] === b[1];
const EPS = 1e-6;
try {
  const bytes = fs.readFileSync(input), ext = filename.toLowerCase().split('.').pop();
  const warnings = [];
  let bars, bpm, title, events = [], overrides = {}, source, meters = [];
  if (['mid','midi'].includes(ext)) {
    const midi = new Midi(bytes); title = midi.name || filename;
    const marks = midi.header.timeSignatures.map(t => ({ ticks: t.ticks, meter: t.timeSignature })).sort((a, b) => a.ticks - b.ticks);
    for (const m of marks) if (!validMeter(m.meter)) throw Error('Time signature is outside the editable range (1–16 beats over 2, 4, 8 or 16); source retained.');
    const ppq = midi.header.ppq; bpm = midi.header.tempos[0]?.bpm || 120;
    const length = Math.max(...midi.tracks.map(t => t.endOfTrackTicks || Math.max(0,...t.notes.map(n=>n.ticks+n.durationTicks))));
    // Walk bars in written order: each bar lasts its own meter, so a 6/8 bar is twelve cells, not sixteen.
    const barStarts = [];
    let meter = marks[0] && marks[0].ticks <= EPS ? marks[0].meter : [4, 4], mi = marks.findIndex(m => m.ticks > EPS) === -1 ? marks.length : marks.findIndex(m => m.ticks > EPS), tick = 0;
    for (let guard = 0; tick < length - EPS && guard < 4096; guard++) {
      while (mi < marks.length && marks[mi].ticks <= tick + EPS) meter = marks[mi++].meter;
      const len = ppq * 4 * meter[0] / meter[1];
      if (mi < marks.length && marks[mi].ticks < tick + len - EPS) throw Error('Mid-bar time signature changes cannot be represented without loss');
      barStarts.push(tick); meters.push(meter);
      tick += len;
    }
    if (!barStarts.length) { barStarts.push(0); meters.push(meter); }
    bars = barStarts.length;
    // A tick's bar: the last bar line at or before it.
    const locate = t => { let lo = 0, hi = barStarts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (barStarts[mid] <= t + EPS) lo = mid; else hi = mid - 1; } return lo; };
    for (const t of midi.tracks) if (t.channel === 9 || t.instrument.percussion) for (const n of t.notes) { const bar = locate(n.ticks); events.push({ bar, q: (n.ticks - barStarts[bar]) / ppq, pitch: n.midi, kind: n.velocity < .35 ? 2 : n.velocity > .9 ? 3 : 1 }); }
    for (const t of midi.header.tempos) { const bar = locate(t.ticks); if (Math.abs(t.ticks - barStarts[bar]) > EPS) throw Error('Mid-bar tempo changes cannot be represented without loss'); overrides[bar] = t.bpm; }
    source = 'midi';
    warnings.push('MIDI preserves performance timing and velocity; written voices, grace notation and sticking cannot be recovered.');
  } else {
    const score = at.importer.ScoreLoader.loadScoreFromBytes(bytes);
    bars = score.masterBars.length; bpm = score.tempo; title = score.title || filename; meters = [];
    for (const [i, bar] of score.masterBars.entries()) {
      const meter = [bar.timeSignatureNumerator, bar.timeSignatureDenominator];
      if (!validMeter(meter)) throw Error('Time signature is outside the editable range (1–16 beats over 2, 4, 8 or 16); source retained.');
      if (bar.isAnacrusis) throw Error('Pickup bars cannot be represented without loss; use the original source.');
      for (const automation of bar.tempoAutomations) { if (automation.ratioPosition !== 0) throw Error('Mid-bar tempo changes cannot be represented without loss'); overrides[i] = automation.value; }
      if (bar.isRepeatStart || bar.repeatCount > 0 || bar.alternateEndings) warnings.push(`Bar ${i+1}: repeats/alternate endings remain in the source; editor shows written order.`);
      meters.push(meter);
    }
    for (const track of score.tracks) for (const staff of track.staves) if (staff.isPercussion) for (const [bi, bar] of staff.bars.entries()) for (const voice of bar.voices) {
      const grace = new Set();
      for (const beat of voice.beats) {
        for (const note of beat.notes) {
          const pitch = note.percussionArticulation < 0 ? note.fret : track.percussionArticulations[note.percussionArticulation]?.outputMidiNumber ?? note.percussionArticulation;
          if (beat.graceType) { grace.add(pitch); continue; }
          if (note.isTieDestination) continue;
          events.push({bar:bi,q:beat.displayStart/960,pitch,kind:note.isGhost?2:note.accentuated?3:1,grace:grace.has(pitch)});
        }
        if (!beat.graceType) grace.clear();
      }
    }
    source = 'guitarpro/musicxml';
    warnings.push('Written voices, rests, sticking and source layout are retained in the original file; the editor displays attack events.');
  }
  if (!Number.isInteger(bars) || bars < 1 || bars > 256 || meters.length !== bars || meters.some(m => !validMeter(m))) throw Error('Score exceeds editable dimensions (1–256 bars, 1–16 beats over 2, 4, 8 or 16)');
  if (!events.length) throw Error('NO_PERCUSSION_EVENTS');
  // Every bar is laid out with the widest bar's column count; a narrower bar's spare columns stay empty.
  const stride = Math.max(...meters.map(stepsOf));
  const drums = events.some(event => event.pitch === 52) ? ["China", ...DRUMS] : DRUMS;
  const pattern = { id: 'import-' + Date.now(), name: title, bars, bpm, timeSignature:[...meters[0]], gridNoteValue:16, drums, grid:drums.map(()=>Array(bars*stride).fill(0)),barBpmOverrides:overrides,createdAt:Date.now(),updatedAt:Date.now(),barTuplets:{} };
  for (const [i, m] of meters.entries()) if (i && !sameMeter(m, meters[0])) (pattern.barTimeSignatures ||= {})[i] = [...m];
  const groups = new Map();
  for (const e of events) {
    e.drum = gm.get(e.pitch);
    if (!e.drum) throw Error(`Unsupported drum MIDI ${e.pitch}; conversion would lose an instrument.`);
    if (!(e.bar >= 0 && e.bar < bars) || e.q < 0 || e.q >= meters[e.bar][0] * 4 / meters[e.bar][1]) throw Error('Note outside bar');
    const key = `${e.bar}:${e.drum}:${Math.floor(e.q)}`;
    if (!groups.has(key)) groups.set(key,[]); groups.get(key).push(e);
  }
  for (const list of groups.values()) {
    const first = list[0], row = drums.indexOf(first.drum), quarter = Math.floor(first.q), offset = first.bar*stride, barCells = stepsOf(meters[first.bar]);
    const irregular = list.some(e=>Math.abs(e.q*8-Math.round(e.q*8))>1e-5);
    if (irregular) {
      if (list.some(e => gmTechniques.has(e.pitch))) {
        throw Error('Cell techniques at tuplet positions require a compatible DMO score');
      }
      const count = Array.from({length:11},(_,i)=>i+2).find(n=>list.every(e=>Math.abs((e.q-quarter)*n-Math.round((e.q-quarter)*n))<1e-5));
      // Tuplets cover whole quarters; a bar ending in a partial quarter (7/8, 3/8) cannot hold one there.
      if (!count || quarter*4 + 4 > barCells || list.some(e=>e.grace)) throw Error('Subdivision cannot be represented by a lossless tuplet overlay');
      const hits = new Map();
      for (const e of list) { const slot = Math.round((e.q-quarter)*count); if(hits.has(slot)) throw Error('Duplicate drum attack'); hits.set(slot,{slot,drums:{[e.drum]:e.kind}}); }
      (pattern.barTuplets[first.bar] ||= []).push({start:quarter*4,len:4,count,rows:[first.drum],hits:[...hits.values()].sort((a,b)=>a.slot-b.slot)});
    } else for (const e of list) {
      const cell = Math.floor(e.q*4+1e-6), second = Math.abs(e.q*4-cell-.5)<1e-5;
      if (e.grace && (e.kind !== 1 || second)) throw Error('Accented/ghost or off-grid grace cannot be represented without loss');
      const normal = e.grace?3:e.kind===2?2:e.kind===3?10:1;
      const current = pattern.grid[row][offset+cell];
      const techniqueKey = `${e.drum}:${offset + cell}`;
      const technique = gmTechniques.get(e.pitch);
      if (current && pattern.cellTechniques?.[techniqueKey] !== technique) {
        throw Error('Two different drum techniques cannot share the same cell');
      }
      if (technique) (pattern.cellTechniques ||= {})[techniqueKey] = technique;
      if (!second) { if(current)throw Error('Duplicate or unrepresentable attack'); pattern.grid[row][offset+cell]=normal; }
      else {
        if (!current) pattern.grid[row][offset+cell] = e.kind===2?9:e.kind===3?13:6;
        else if (current === normal && !e.grace) pattern.grid[row][offset+cell] = e.kind===2?7:e.kind===3?11:4;
        else throw Error('Mixed 32nd dynamics cannot be represented without loss');
      }
    }
  }
  process.stdout.write(JSON.stringify({pattern,format:source,warnings:[...new Set(warnings)],studio:{events,reviewStatus:'imported',sourceFilename:filename}}));
} catch (error) { process.stderr.write(error.message); process.exitCode=1; }
