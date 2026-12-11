/**
 * rsvp.js — SPRINT-READER ORP + adaptive timing (JS mirror of go_folio/rsvp.go).
 *
 * ORP pivot buckets (0-based char index):
 *   len 0-1 → 0 · 2-5 → 1 · 6-9 → 2 · 10-13 → 3 · >13 → 4 (clamp to len-1)
 *
 * Dwell time: base = 60000 / wpm ms.
 * Multiplicative factors: sentence-final (. ! ?) ×1.4 · clause-final (, ; : —) ×1.2
 *   · numeric token ×1.25 · paragraph-final ×1.6
 *   · length bonus +5% per char beyond 8 (cap +50%). Total clamp ≤ ×2.5.
 */

/**
 * Compute the ORP (Optimal Recognition Point) index for a word.
 * @param {string} word
 * @returns {number} 0-based character index
 */
export function orpIndex(word) {
  // Count visible characters (use Array.from for unicode safety, though spec examples are ASCII).
  const len = Array.from(word).length;
  if (len <= 0) return 0;
  let orp;
  if (len <= 1) orp = 0;
  else if (len <= 5) orp = 1;
  else if (len <= 9) orp = 2;
  else if (len <= 13) orp = 3;
  else orp = 4;
  return Math.min(orp, len - 1);
}

/**
 * Split a word into [left, pivot, right] around the ORP.
 * @param {string} word
 * @returns {{ left: string, pivot: string, right: string, orp: number }}
 */
export function splitOrp(word) {
  const chars = Array.from(word);
  if (chars.length === 0) return { left: '', pivot: '', right: '', orp: 0 };
  const orp = orpIndex(word);
  return {
    left: chars.slice(0, orp).join(''),
    pivot: chars[orp] ?? '',
    right: chars.slice(orp + 1).join(''),
    orp,
  };
}

function isSentenceFinal(word) {
  // Ends with . ! ? (possibly followed by closing quotes/parens in real text, but
  // for the golden vector and normal tokenization we check the trailing char).
  return /[.!?]['")\]]*$/.test(word);
}

function isClauseFinal(word) {
  // Ends with , ; : or em dash (— U+2014). Also en dash isn't listed but be safe.
  return /[,;:\u2014]['")\]]*$/.test(word);
}

function isNumericToken(word) {
  // Strip common surrounding punctuation, then check if numeric.
  const stripped = word.replace(/^[^0-9-]+|[^0-9%.,]+$/g, '');
  if (!stripped) return false;
  return /^-?\d[\d,.:/%]*$/.test(stripped);
}

function charLen(word) {
  return Array.from(word).length;
}

/**
 * Compute dwell time in milliseconds for a word.
 * @param {string} word
 * @param {number} wpm - words per minute (100-1000)
 * @param {{ paragraphFinal?: boolean }} [opts]
 * @returns {number} dwell time in ms
 */
export function dwellMs(word, wpm, opts = {}) {
  const base = 60000 / wpm;
  let factor = 1.0;

  if (isSentenceFinal(word)) factor *= 1.4;
  if (isClauseFinal(word)) factor *= 1.2;
  if (isNumericToken(word)) factor *= 1.25;
  if (opts.paragraphFinal) factor *= 1.6;

  // Length bonus: +5% per char beyond 8 (cap +50%)
  const len = charLen(word);
  if (len > 8) {
    const extra = Math.min(len - 8, 10); // cap at +50% => 10 chars beyond
    factor *= 1 + 0.05 * extra;
  }

  // Total clamp <= ×2.5
  if (factor > 2.5) factor = 2.5;

  // Round to a stable number of decimals for cross-language parity.
  // The golden vector stores integer/one-decimal-friendly values; keep precision stable.
  return roundMs(base * factor);
}

function roundMs(value) {
  // Use integer milliseconds when the result is effectively integer,
  // otherwise round to 4 decimal places to avoid float drift.
  const rounded = Math.round(value * 10000) / 10000;
  // Clean up tiny floating point artifacts.
  if (Math.abs(rounded - Math.round(rounded)) < 1e-9) return Math.round(rounded);
  return rounded;
}

/**
 * Tokenize text into RSVP tokens, preserving paragraph boundaries.
 * @param {string} text
 * @returns {Array<{ word: string, paragraphFinal: boolean }>}
 */
export function tokenizeRsvp(text) {
  const normalized = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // Split into paragraphs on blank lines / newlines.
  const paragraphs = normalized.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const tokens = [];
  for (let p = 0; p < paragraphs.length; p++) {
    const words = paragraphs[p].split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      tokens.push({
        word: words[i],
        paragraphFinal: i === words.length - 1,
      });
    }
  }
  return tokens;
}

/**
 * Build a full RSVP plan for a text.
 * @param {string} text
 * @param {number} wpm
 * @returns {Array<{ word: string, orp: number, dwellMs: number, paragraphFinal: boolean }>}
 */
export function rsvpPlan(text, wpm) {
  const tokens = tokenizeRsvp(text);
  return tokens.map((t) => ({
    word: t.word,
    orp: orpIndex(t.word),
    dwellMs: dwellMs(t.word, wpm, { paragraphFinal: t.paragraphFinal }),
    paragraphFinal: t.paragraphFinal,
  }));
}

/**
 * Golden vector from the spec.
 * Sentence: "The quick brown fox jumps over reading. deliberately 2025"
 * WPM: 300 → base 200 ms
 *
 * Note: the golden vector is computed per-word with no paragraph-final context
 * (the sentence is given as an inline example). The paragraph-final factor is
 * still supported by the engine and exercised in real use.
 */
export const GOLDEN_RSVP_SENTENCE = 'The quick brown fox jumps over reading. deliberately 2025';
export const GOLDEN_RSVP_WPM = 300;

export function rsvpGoldenRows() {
  const words = GOLDEN_RSVP_SENTENCE.split(/\s+/).filter(Boolean);
  return words.map((word) => ({
    word,
    orp: orpIndex(word),
    dwellMs: dwellMs(word, GOLDEN_RSVP_WPM, { paragraphFinal: false }),
  }));
}
