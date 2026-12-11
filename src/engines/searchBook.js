/**
 * searchBook.js — In-book term scan (JS mirror of go_folio/search.go).
 *
 * Case-folded in-book term scan, 60-char context windows, ≤ 100 results
 * ordered by spine then offset.
 */

export const MAX_RESULTS = 100;
export const CONTEXT_CHARS = 60;

/**
 * Build a context snippet around [offset, offset+length) in text.
 * @param {string} text
 * @param {number} offset - char offset of match start
 * @param {number} length - match length
 * @param {number} contextChars - chars of context on each side
 * @returns {string}
 */
export function makeSnippet(text, offset, length, contextChars = CONTEXT_CHARS) {
  const start = Math.max(0, offset - contextChars);
  const end = Math.min(text.length, offset + length + contextChars);
  let prefix = text.slice(start, offset);
  let match = text.slice(offset, offset + length);
  let suffix = text.slice(offset + length, end);

  // Collapse whitespace for clean display.
  prefix = prefix.replace(/\s+/g, ' ');
  match = match.replace(/\s+/g, ' ');
  suffix = suffix.replace(/\s+/g, ' ');

  const leftEllipsis = start > 0 ? '…' : '';
  const rightEllipsis = end < text.length ? '…' : '';
  return `${leftEllipsis}${prefix}${match}${suffix}${rightEllipsis}`;
}

/**
 * Case-folded search. Returns all non-overlapping? (No - simple scan finds all occurrences.)
 * We find all occurrences, ordered by offset, capped at MAX_RESULTS total across spine.
 *
 * @param {Array<{ href?: string, title?: string, text: string }>} chapters - in spine order
 * @param {string} query
 * @param {{ maxResults?: number, contextChars?: number }} [opts]
 * @returns {Array<{ spineIndex: number, href: string, title: string, offset: number, length: number, snippet: string }>}
 */
export function searchBook(chapters, query, opts = {}) {
  const maxResults = opts.maxResults ?? MAX_RESULTS;
  const contextChars = opts.contextChars ?? CONTEXT_CHARS;
  const q = String(query || '').toLowerCase();
  if (!q) return [];

  const results = [];
  for (let spineIndex = 0; spineIndex < chapters.length; spineIndex++) {
    const ch = chapters[spineIndex] || {};
    const text = String(ch.text || '');
    const hay = text.toLowerCase();
    let from = 0;
    while (from <= hay.length - q.length) {
      const idx = hay.indexOf(q, from);
      if (idx === -1) break;
      results.push({
        spineIndex,
        href: ch.href || '',
        title: ch.title || '',
        offset: idx,
        length: q.length,
        snippet: makeSnippet(text, idx, q.length, contextChars),
      });
      if (results.length >= maxResults) return results;
      from = idx + 1; // advance by 1 to allow overlapping matches (deterministic, simple)
    }
  }
  return results;
}

/**
 * Golden vector for search.
 * Two chapters, query "the", 60-char context.
 */
export const GOLDEN_SEARCH_CHAPTERS = Object.freeze([
  Object.freeze({
    href: 'chapter1.xhtml',
    title: 'Chapter 1',
    text: 'The morning light came through the narrow window. She opened the book.',
  }),
  Object.freeze({
    href: 'chapter2.xhtml',
    title: 'Chapter 2',
    text: 'By noon the light had moved. The shelf was not a collection.',
  }),
]);

export const GOLDEN_SEARCH_QUERY = 'the';

export function searchGolden() {
  return searchBook(GOLDEN_SEARCH_CHAPTERS, GOLDEN_SEARCH_QUERY, {
    maxResults: MAX_RESULTS,
    contextChars: CONTEXT_CHARS,
  });
}
