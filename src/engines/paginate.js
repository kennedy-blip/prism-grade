/**
 * paginate.js — Deterministic pagination model (JS mirror of rust-folio/src/layout.rs).
 *
 * Metric table: 95-entry advance-width array ADV (units/1000 em, ASCII 32-126).
 * Non-ASCII: East-Asian wide = 1000, combining marks = 0, else 600.
 * Word-index-based pages so parity is font-independent.
 *
 * Golden vector: 600-word fixture, {W 320pt, H 480pt, fontSize 16, lineHeight 1.4, margins 24pt}
 * → exact page count and full pages[] = [firstWordIdx, lastWordIdx].
 */

// 95 entries for ASCII 32 (space) through 126 (~), units/1000 em.
export const ADV = Object.freeze([
  250, // 32 space
  278, // 33 !
  355, // 34 "
  556, // 35 #
  556, // 36 $
  889, // 37 %
  667, // 38 &
  191, // 39 '
  333, // 40 (
  333, // 41 )
  389, // 42 *
  584, // 43 +
  278, // 44 ,
  333, // 45 -
  278, // 46 .
  278, // 47 /
  556, // 48 0
  556, // 49 1
  556, // 50 2
  556, // 51 3
  556, // 52 4
  556, // 53 5
  556, // 54 6
  556, // 55 7
  556, // 56 8
  556, // 57 9
  278, // 58 :
  278, // 59 ;
  584, // 60 <
  584, // 61 =
  584, // 62 >
  556, // 63 ?
  1015, // 64 @
  667, // 65 A
  667, // 66 B
  722, // 67 C
  722, // 68 D
  667, // 69 E
  611, // 70 F
  778, // 71 G
  722, // 72 H
  278, // 73 I
  500, // 74 J
  667, // 75 K
  556, // 76 L
  833, // 77 M
  722, // 78 N
  778, // 79 O
  667, // 80 P
  778, // 81 Q
  722, // 82 R
  667, // 83 S
  611, // 84 T
  722, // 85 U
  667, // 86 V
  944, // 87 W
  667, // 88 X
  667, // 89 Y
  611, // 90 Z
  278, // 91 [
  278, // 92 \
  278, // 93 ]
  469, // 94 ^
  556, // 95 _
  333, // 96 `
  556, // 97 a
  556, // 98 b
  500, // 99 c
  556, // 100 d
  556, // 101 e
  278, // 102 f
  556, // 103 g
  556, // 104 h
  222, // 105 i
  222, // 106 j
  500, // 107 k
  222, // 108 l
  833, // 109 m
  556, // 110 n
  556, // 111 o
  556, // 112 p
  556, // 113 q
  333, // 114 r
  500, // 115 s
  278, // 116 t
  556, // 117 u
  500, // 118 v
  722, // 119 w
  500, // 120 x
  500, // 121 y
  500, // 122 z
  334, // 123 {
  260, // 124 |
  334, // 125 }
  584, // 126 ~
]);

/**
 * FNV-1a 32-bit checksum over ADV values encoded as uint16 little-endian.
 * Returned as lowercase 8-char hex string.
 */
export function advChecksum(table = ADV) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < table.length; i++) {
    const v = table[i] & 0xffff;
    // low byte
    hash ^= v & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    // high byte
    hash ^= (v >>> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export const ADV_CHECKSUM = advChecksum(ADV);

function isCombiningMark(cp) {
  // Combining Diacritical Marks + Extended + Supplement + Marks for Symbols + Half Marks
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe20 && cp <= 0xfe2f)
  );
}

function isEastAsianWide(cp) {
  return (
    (cp >= 0x1100 && cp <= 0x115f) || // Hangul Jamo init
    (cp >= 0x2e80 && cp <= 0x9fff) || // CJK radicals..CJK Unified
    (cp >= 0xac00 && cp <= 0xd7a3) || // Hangul Syllables
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK Compatibility Ideographs
    (cp >= 0xfe10 && cp <= 0xfe1f) || // Vertical forms
    (cp >= 0xfe30 && cp <= 0xfe6f) || // CJK Compatibility Forms
    (cp >= 0xff00 && cp <= 0xff60) || // Fullwidth forms
    (cp >= 0xffe0 && cp <= 0xffe6) || // Fullwidth signs
    (cp >= 0x20000 && cp <= 0x2fffd) || // CJK Extension B+
    (cp >= 0x30000 && cp <= 0x3fffd)
  );
}

export function charAdvance(cp) {
  if (cp >= 32 && cp <= 126) return ADV[cp - 32];
  if (isCombiningMark(cp)) return 0;
  if (isEastAsianWide(cp)) return 1000;
  return 600;
}

export function wordWidth(word, fontSize) {
  let sum = 0;
  for (const ch of word) {
    sum += charAdvance(ch.codePointAt(0));
  }
  return (sum * fontSize) / 1000;
}

const SPACE_ADV = ADV[0]; // 250

function spaceWidth(fontSize) {
  return (SPACE_ADV * fontSize) / 1000;
}

/**
 * Tokenize text into a flat word list plus paragraph boundary info.
 * Returns { words: string[], paraOf: number[] }
 *   - words[i] is the i-th word in reading order
 *   - paraOf[i] is the paragraph index (0-based) that owns word i
 * Paragraph breaks are detected by '\n' characters (one or more).
 */
export function tokenize(text) {
  const words = [];
  const paraOf = [];
  let para = 0;
  // Split on newlines first to detect paragraph breaks.
  const blocks = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b].trim();
    if (block.length === 0) {
      // Empty line: if we already have words in current para, advance para.
      if (words.length > 0 && paraOf[words.length - 1] === para) {
        para += 1;
      }
      continue;
    }
    const parts = block.split(/\s+/).filter(Boolean);
    for (const w of parts) {
      words.push(w);
      paraOf.push(para);
    }
    // Next non-empty block starts a new paragraph.
    para += 1;
  }
  // Normalize paraOf to be contiguous (no gaps from empty lines).
  if (words.length === 0) return { words, paraOf };
  const remap = new Map();
  let next = 0;
  for (let i = 0; i < paraOf.length; i++) {
    const p = paraOf[i];
    if (!remap.has(p)) remap.set(p, next++);
    paraOf[i] = remap.get(p);
  }
  return { words, paraOf };
}

/**
 * Build lines as arrays of word indices, respecting paragraph breaks.
 * Returns an array of { wordIndices: number[], para: number, isParaEnd: boolean }.
 */
function buildLines(words, paraOf, maxWidth, fontSize) {
  const lines = [];
  const sw = spaceWidth(fontSize);
  let i = 0;
  while (i < words.length) {
    const para = paraOf[i];
    // Collect words of this paragraph.
    let j = i;
    while (j < words.length && paraOf[j] === para) j++;
    // Lay out this paragraph [i, j).
    let k = i;
    while (k < j) {
      const lineWords = [];
      let lineW = 0;
      while (k < j) {
        const ww = wordWidth(words[k], fontSize);
        const added = lineWords.length === 0 ? ww : sw + ww;
        if (lineWords.length > 0 && lineW + added > maxWidth) break;
        // Even if a single word exceeds maxWidth, place it (never infinite loop).
        lineWords.push(k);
        lineW += added;
        k++;
      }
      const isParaEnd = k === j;
      lines.push({ wordIndices: lineWords, para, isParaEnd });
    }
    i = j;
  }
  return lines;
}

/**
 * Apply widow control:
 * "never leave a paragraph's final line alone atop a page — pull one line forward
 * (min 2 lines per fragment)."
 *
 * We work on the line list and a pageCapacity (lines per page). A page break happens
 * after pageCapacity lines. We adjust by moving one line forward when a paragraph's
 * final line would be alone at the top of a page.
 *
 * Implementation: iterate over page breaks. For a break at line index `b` (0-based,
 * meaning line b is the first line of the next page), if line b is the last line of
 * its paragraph AND the previous line on the same page is NOT the first line of that
 * same paragraph fragment (i.e. we can pull one line forward without creating an orphan
 * of 1 line at the bottom of the previous page), then move the break back by 1.
 *
 * We also handle the symmetric orphan case: don't leave a paragraph's first line alone
 * at the bottom of a page (min 2 lines per fragment). That means if line b-1 is the
 * first line of a paragraph and line b continues it, push the break back by 1 (move that
 * first line to the next page).
 *
 * Both rules together give "min 2 lines per fragment".
 */
function paginateLines(lines, pageCapacity) {
  if (lines.length === 0) return [];
  // Build initial breaks at every pageCapacity.
  // We'll represent pages as [startLine, endLineExclusive).
  const breaks = []; // indices of first line of each page after page 0
  for (let i = pageCapacity; i < lines.length; i += pageCapacity) {
    breaks.push(i);
  }

  // Adjust breaks for widow/orphan control.
  // We may need multiple passes because moving one break can affect neighbors.
  let changed = true;
  let guard = 0;
  while (changed && guard < 20) {
    changed = false;
    guard++;
    // Recompute break positions as an array including 0 and lines.length.
    const starts = [0, ...breaks];
    for (let bi = 0; bi < breaks.length; bi++) {
      const b = breaks[bi]; // first line index of next page
      const prevStart = bi === 0 ? 0 : breaks[bi - 1];
      const nextEnd = bi + 1 < breaks.length ? breaks[bi + 1] : lines.length;

      // Widow: last line of a paragraph is alone at top of next page.
      // i.e. line b is isParaEnd and line b's paragraph is different from b-1's paragraph
      // OR line b is the only line of that paragraph on this page.
      if (b < lines.length) {
        const lineB = lines[b];
        const linePrev = lines[b - 1];
        // Case 1 (widow): lineB is the last line of its paragraph AND it's the first line on this page.
        // That means lineB.isParaEnd is true AND (b+1 == nextEnd OR lines[b+1].para !== lineB.para)
        // and lineB is at page start.
        const bIsLastOfPara = lineB.isParaEnd;
        const bIsAloneOnNextPage =
          bIsLastOfPara && (b + 1 >= nextEnd || lines[b + 1].para !== lineB.para);
        if (bIsAloneOnNextPage) {
          // Pull one line forward: move break to b+1? No, wait.
          // "pull one line forward" means move a line from the previous page to this page,
          // so the widow is no longer alone. That means the break moves back by 1 (b becomes b-1),
          // so the previous page loses its last line and the next page gains it.
          // But we must ensure the previous page doesn't become a 1-line fragment.
          const prevPageLineCount = b - prevStart;
          // prev page would lose 1 line => prevPageLineCount - 1 must be >= 2 (min 2 lines per fragment)
          // UNLESS prev page only had that 1 line total (can't help).
          if (prevPageLineCount - 1 >= 2) {
            breaks[bi] = b - 1;
            changed = true;
            continue;
          }
        }

        // Case 2 (orphan): first line of a paragraph is alone at bottom of previous page.
        // line b-1 is the first line of its paragraph on the previous page AND line b continues same para.
        const prevLine = lines[b - 1];
        const prevIsFirstOfParaOnPrevPage =
          (b - 1 === prevStart || lines[b - 2].para !== prevLine.para);
        const nextContinuesSamePara = lineB.para === prevLine.para;
        if (prevIsFirstOfParaOnPrevPage && nextContinuesSamePara) {
          // Orphan: only 1 line of this paragraph at bottom of previous page.
          // Move break back by 1 so the orphan moves to next page.
          const prevPageLineCount = b - prevStart;
          if (prevPageLineCount - 1 >= 2) {
            breaks[bi] = b - 1;
            changed = true;
            continue;
          }
          // If we can't pull back (would create widow on prev page), try pushing forward:
          // move break to b+1 so previous page gets 2 lines of the paragraph.
          const nextPageLineCount = nextEnd - b;
          if (b + 1 < nextEnd && nextPageLineCount - 1 >= 2) {
            breaks[bi] = b + 1;
            changed = true;
            continue;
          }
        }
      }
    }
  }

  // Build pages from breaks.
  const pages = [];
  const starts = [0, ...breaks];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const end = i + 1 < starts.length ? starts[i + 1] : lines.length;
    if (start >= end) continue;
    // Collect word indices.
    let firstWordIdx = Infinity;
    let lastWordIdx = -1;
    for (let li = start; li < end; li++) {
      const wl = lines[li].wordIndices;
      if (wl.length === 0) continue;
      if (wl[0] < firstWordIdx) firstWordIdx = wl[0];
      if (wl[wl.length - 1] > lastWordIdx) lastWordIdx = wl[wl.length - 1];
    }
    if (lastWordIdx >= 0) {
      pages.push([firstWordIdx, lastWordIdx]);
    }
  }
  return pages;
}

/**
 * Paginate a text into pages.
 *
 * @param {string} text - The chapter text.
 * @param {object} config - { w, h, fontSize, lineHeight, margins } (all in same unit, e.g. pt).
 *   margins can be a number (all sides) or { top, right, bottom, left }.
 * @returns {{ pages: Array<[number,number]>, pageCount: number, wordCount: number, linesPerPage: number, checksum: string }}
 */
export function paginate(text, config) {
  const { w, h, fontSize, lineHeight } = config;
  const m = normalizeMargins(config.margins ?? 24);
  const maxWidth = w - m.left - m.right;
  const lineBox = fontSize * lineHeight;
  const contentHeight = h - m.top - m.bottom;
  const linesPerPage = Math.max(1, Math.floor(contentHeight / lineBox));

  const { words, paraOf } = tokenize(text);
  if (words.length === 0) {
    return {
      pages: [],
      pageCount: 0,
      wordCount: 0,
      linesPerPage,
      checksum: ADV_CHECKSUM,
      config: { w, h, fontSize, lineHeight, margins: m },
    };
  }

  const lines = buildLines(words, paraOf, maxWidth, fontSize);
  const pages = paginateLines(lines, linesPerPage);

  return {
    pages,
    pageCount: pages.length,
    wordCount: words.length,
    linesPerPage,
    checksum: ADV_CHECKSUM,
    config: { w, h, fontSize, lineHeight, margins: m },
  };
}

function normalizeMargins(margins) {
  if (typeof margins === 'number') {
    return { top: margins, right: margins, bottom: margins, left: margins };
  }
  return {
    top: margins.top ?? 24,
    right: margins.right ?? 24,
    bottom: margins.bottom ?? 24,
    left: margins.left ?? 24,
  };
}

/**
 * Default golden-vector config from the spec.
 */
export const GOLDEN_LAYOUT_CONFIG = Object.freeze({
  w: 320,
  h: 480,
  fontSize: 16,
  lineHeight: 1.4,
  margins: 24,
});
