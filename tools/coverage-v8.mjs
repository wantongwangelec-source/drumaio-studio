// Turns raw V8 script coverage (NODE_V8_COVERAGE) into per-file covered/total
// line counts.
//
// Why not `node --experimental-test-coverage`: its table prints rounded
// percentages, and line coverage alone cannot see an untested one-line function.
// For `const one = () => 42;` V8 marks only the `() => ` part as unexecuted; the
// `42` still belongs to the enclosing script range, whose count is 1 as soon as
// the module loads. "Any executed character on the line" would therefore call
// that line covered. This module fixes it the way Istanbul does: a function that
// never ran (count 0) forces every line its body occupies to be uncovered,
// regardless of what the enclosing ranges say.
//
// The raw ranges (`result[].functions[].ranges[]`) are exact character offsets
// with execution counts and have the same shape on every Node version we run.
import { readFileSync } from "node:fs";

/** Offsets (0-based, into `source`) at which each 1-based line starts. */
export function lineStarts(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) if (source.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

/** 1-based line numbers spanned by [startOffset, endOffset). */
export function linesSpanned(starts, startOffset, endOffset) {
  const first = lineOf(starts, startOffset);
  const last = lineOf(starts, Math.max(startOffset, endOffset - 1));
  return { first, last };
}

/** 1-based line number containing character offset `offset`. */
export function lineOf(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/**
 * Offsets of characters that are real code: outside line/block comments and
 * outside string/template literal contents. Regex literals are not parsed as
 * such; a `//` inside a regex would be misread, which only ever removes a
 * character from the denominator and so cannot inflate coverage.
 * @returns {Uint8Array} 1 where the character is code
 */
export function codeMask(source) {
  const mask = new Uint8Array(source.length);
  let i = 0;
  const n = source.length;
  let state = "code"; // code | line | block | single | double | template
  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : "";
    if (state === "code") {
      if (ch === "/" && next === "/") { state = "line"; i += 2; continue; }
      if (ch === "/" && next === "*") { state = "block"; i += 2; continue; }
      if (ch === "'") { state = "single"; i += 1; continue; }
      if (ch === '"') { state = "double"; i += 1; continue; }
      if (ch === "`") { state = "template"; i += 1; continue; }
      mask[i] = 1;
      i += 1;
      continue;
    }
    if (state === "line") {
      if (ch === "\n") { state = "code"; mask[i] = 1; }
      i += 1;
      continue;
    }
    if (state === "block") {
      if (ch === "*" && next === "/") { state = "code"; i += 2; continue; }
      if (ch === "\n") mask[i] = 1; // newline ends the line; the line itself stays non-code
      i += 1;
      continue;
    }
    // String contents are not code, but a backslash escapes the next character.
    if (ch === "\\") { i += 2; continue; }
    if (ch === "\n" && state !== "template") { state = "code"; i += 1; continue; }
    if ((state === "single" && ch === "'") || (state === "double" && ch === '"') || (state === "template" && ch === "`")) {
      state = "code";
    }
    i += 1;
  }
  // A string literal is still "code" for the purpose of deciding whether a line
  // is executable, so mark its delimiters.
  return mask;
}

/**
 * Per-character count of the innermost range containing the character, or -1.
 * @param {Array<{startOffset:number,endOffset:number,count:number}>} ranges
 * @param {number} length
 */
export function innermostCounts(ranges, length) {
  const counts = new Int32Array(length + 1).fill(-1);
  const width = new Int32Array(length + 1).fill(0x7fffffff);
  const ordered = [...ranges].sort((a, b) => b.endOffset - b.startOffset - (a.endOffset - a.startOffset));
  for (const range of ordered) {
    if (range.endOffset > length) {
      // V8 offsets are UTF-16 code units, same as JS strings; a mismatch means
      // the file on disk is not the file that ran. Refuse rather than guess.
      throw new Error(`coverage range ${range.startOffset}-${range.endOffset} exceeds source length ${length}`);
    }
    const w = range.endOffset - range.startOffset;
    for (let i = range.startOffset; i < range.endOffset; i += 1) {
      if (w < width[i]) {
        width[i] = w;
        counts[i] = range.count;
      }
    }
  }
  return counts;
}

/**
 * Aggregate one script's coverage.
 * @param {{functions: Array<{functionName?:string, ranges: Array<{startOffset:number,endOffset:number,count:number}>}>}} script
 * @param {string} source the file's text
 * @returns {{covered:number,total:number,uncovered:number[]}}
 */
export function summarizeScript(script, source) {
  const starts = lineStarts(source);
  const lineCount = starts.length;
  const code = codeMask(source);
  const counts = innermostCounts(
    script.functions.flatMap((fn) => fn.ranges),
    source.length,
  );
  const deadFunctionLines = new Set();
  for (const fn of script.functions) {
    const [self] = fn.ranges;
    // V8 lists a function's own range first; anonymous block ranges have no
    // function name and count 0 entries of their own, which is handled by the
    // per-character counts already.
    if (fn.functionName && self && self.count === 0) {
      const { first, last } = linesSpanned(starts, self.startOffset, self.endOffset);
      for (let line = first; line <= last; line += 1) deadFunctionLines.add(line);
    }
  }
  let covered = 0;
  let total = 0;
  const uncovered = [];
  for (let line = 1; line <= lineCount; line += 1) {
    const from = starts[line - 1];
    const to = line === lineCount ? source.length : starts[line] - 1;
    let executable = false;
    let executed = false;
    for (let i = from; i < to; i += 1) {
      if (!code[i] || counts[i] < 0) continue;
      executable = true;
      if (counts[i] > 0) executed = true;
    }
    if (!executable) continue;
    total += 1;
    // A line is covered only if it ran AND it is not part of a function that
    // never ran. Multi-line functions are handled by the range counts; the
    // explicit rule is what makes single-line functions visible.
    if (executed && !deadFunctionLines.has(line)) covered += 1;
    else uncovered.push(line);
  }
  return { covered, total, uncovered };
}

/**
 * Merge every V8 coverage file in `files`.
 * The same script can be reported by several processes (test workers); the
 * maximum count per range wins, so a line executed in any process is covered.
 * @param {string[]} files absolute paths of coverage-*.json
 * @param {(url:string)=>string|null} resolveSource maps a file URL to text, or null to skip
 */
export function mergeCoverageFiles(files, resolveSource) {
  /** @type {Map<string, Map<string, {count:number,name:string}>>} url -> "start:end" -> best */
  const scripts = new Map();
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  for (const path of files) {
    for (const script of read(path).result) {
      if (!script.url.startsWith("file:")) continue;
      const byRange = scripts.get(script.url) ?? new Map();
      for (const fn of script.functions) {
        const [self] = fn.ranges;
        for (const range of fn.ranges) {
          const key = `${range.startOffset}:${range.endOffset}`;
          const prev = byRange.get(key);
          const name = range === self ? fn.functionName : prev?.name ?? "";
          if (!prev || prev.count < range.count) byRange.set(key, { count: range.count, name });
          else if (!prev.name && name) prev.name = name;
        }
      }
      scripts.set(script.url, byRange);
    }
  }
  /** @type {Record<string, {covered:number,total:number,uncovered:number[]}>} */
  const out = {};
  for (const [url, byRange] of scripts) {
    const source = resolveSource(url);
    if (source === null) continue;
    const functions = [];
    for (const [key, { count, name }] of byRange) {
      const [startOffset, endOffset] = key.split(":").map(Number);
      functions.push({ functionName: name, ranges: [{ startOffset, endOffset, count }] });
    }
    out[url] = summarizeScript({ functions }, source);
  }
  return out;
}

/** file:///C:/a/b.cjs -> C:\a\b.cjs on Windows, /a/b.cjs elsewhere. */
export function fileUrlToPath(url) {
  let path = decodeURIComponent(url.slice("file://".length));
  if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1).split("/").join("\\");
  return path;
}
