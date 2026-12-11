#!/usr/bin/env node
/**
 * Run all Section-2 golden vectors against the JS mirrors.
 * Usage: node scripts/run-vectors.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseEpub, parseCfi, generateCfi, roundTripCfi, resolveCfi } from '../src/engines/epubParse.js';
import { paginate, advChecksum, ADV } from '../src/engines/paginate.js';
import { rsvpGoldenRows, GOLDEN_RSVP_SENTENCE, GOLDEN_RSVP_WPM, orpIndex, dwellMs } from '../src/engines/rsvp.js';
import { paceGolden, sessionStats, minutesLeft, formatMinutes, finishPrediction } from '../src/engines/paceStats.js';
import { searchBook } from '../src/engines/searchBook.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const golden = JSON.parse(fs.readFileSync(path.join(root, 'go_folio/testdata/golden_vectors.json'), 'utf8'));

let passed = 0;
let failed = 0;
const results = [];

function ok(name, cond, detail = '') {
  if (cond) {
    passed++;
    results.push({ name, ok: true, detail });
    console.log(`  ✔ ${name}`);
  } else {
    failed++;
    results.push({ name, ok: false, detail });
    console.log(`  ✖ ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function approx(name, actual, expected, tol) {
  const diff = Math.abs(actual - expected);
  ok(name, diff <= tol, `actual=${actual} expected=${expected} diff=${diff} tol=${tol}`);
}

async function main() {
  console.log('FolioTide golden vectors (JS mirrors)\n');

  // ---- EPUB ----
  console.log('[epub]');
  const ncxBytes = Buffer.from(golden.epub.ncxFixtureBase64, 'base64');
  const navBytes = Buffer.from(golden.epub.navFixtureBase64, 'base64');

  const ncxBook = await parseEpub(ncxBytes);
  ok('ncx: metadata.title', ncxBook.metadata.title === golden.epub.expectedMetadata.title, ncxBook.metadata.title);
  ok('ncx: metadata.creator', ncxBook.metadata.creator === golden.epub.expectedMetadata.creator, ncxBook.metadata.creator);
  ok('ncx: metadata.language', ncxBook.metadata.language === golden.epub.expectedMetadata.language, ncxBook.metadata.language);
  ok('ncx: metadata.identifier', ncxBook.metadata.identifier === golden.epub.expectedMetadata.identifier, ncxBook.metadata.identifier);
  const ncxSpine = ncxBook.spine.map((s) => s.idref);
  ok('ncx: spine', JSON.stringify(ncxSpine) === JSON.stringify(golden.epub.expectedSpine), JSON.stringify(ncxSpine));
  ok('ncx: toc shape', JSON.stringify(ncxBook.toc) === JSON.stringify(golden.epub.expectedToc), JSON.stringify(ncxBook.toc));
  ok('ncx: tocSource', ncxBook.tocSource === 'ncx', ncxBook.tocSource);

  const navBook = await parseEpub(navBytes);
  ok('nav: metadata.title', navBook.metadata.title === golden.epub.expectedMetadata.title, navBook.metadata.title);
  const navSpine = navBook.spine.map((s) => s.idref);
  ok('nav: spine', JSON.stringify(navSpine) === JSON.stringify(golden.epub.expectedSpine), JSON.stringify(navSpine));
  ok('nav: toc shape matches NCX', JSON.stringify(navBook.toc) === JSON.stringify(golden.epub.expectedToc), JSON.stringify(navBook.toc));
  ok('nav: tocSource', navBook.tocSource === 'nav', navBook.tocSource);

  // CFI round-trip
  const cfi = golden.epub.cfiRoundTrip.cfi;
  const parsed = parseCfi(cfi);
  ok('cfi: parse spineIndex', parsed.spineIndex === golden.epub.cfiRoundTrip.parsed.spineIndex, String(parsed.spineIndex));
  ok('cfi: parse idref', parsed.idref === golden.epub.cfiRoundTrip.parsed.idref, parsed.idref);
  ok('cfi: parse elementSteps', JSON.stringify(parsed.elementSteps) === JSON.stringify(golden.epub.cfiRoundTrip.parsed.elementSteps), JSON.stringify(parsed.elementSteps));
  ok('cfi: parse charOffset', parsed.charOffset === golden.epub.cfiRoundTrip.parsed.charOffset, String(parsed.charOffset));
  const rt = roundTripCfi(cfi);
  ok('cfi: round-trip identical', rt === golden.epub.cfiRoundTrip.roundTrip, rt);
  const gen = generateCfi(golden.epub.cfiRoundTrip.parsed);
  ok('cfi: generate identical', gen === golden.epub.cfiRoundTrip.roundTrip, gen);
  const resolved = resolveCfi(cfi, { spine: [{idref:'c1',href:'OEBPS/ch1.xhtml'},{idref:'c2',href:'OEBPS/ch2.xhtml'},{idref:'c3',href:'OEBPS/ch3.xhtml'}] });
  ok('cfi: resolve chapter c2', resolved.idref === 'c2' && resolved.spineIndex === 1, JSON.stringify({idref: resolved.idref, spineIndex: resolved.spineIndex}));
  ok('cfi: resolve offset 14', resolved.charOffset === 14, String(resolved.charOffset));

  // ---- Layout ----
  console.log('\n[layout]');
  const checksum = advChecksum(ADV);
  ok('layout: ADV checksum', checksum === golden.layout.advChecksum, checksum);
  ok('layout: ADV length 95', ADV.length === 95, String(ADV.length));
  const layoutResult = paginate(golden.layout.fixtureText, golden.layout.config);
  ok('layout: wordCount', layoutResult.wordCount === golden.layout.expected.wordCount, String(layoutResult.wordCount));
  ok('layout: pageCount', layoutResult.pageCount === golden.layout.expected.pageCount, String(layoutResult.pageCount));
  ok('layout: linesPerPage', layoutResult.linesPerPage === golden.layout.expected.linesPerPage, String(layoutResult.linesPerPage));
  ok('layout: pages array', JSON.stringify(layoutResult.pages) === JSON.stringify(golden.layout.expected.pages), JSON.stringify(layoutResult.pages));

  // ---- RSVP ----
  console.log('\n[rsvp]');
  const rsvpRows = rsvpGoldenRows();
  ok('rsvp: row count', rsvpRows.length === golden.rsvp.expectedRows.length, String(rsvpRows.length));
  for (let i = 0; i < golden.rsvp.expectedRows.length; i++) {
    const exp = golden.rsvp.expectedRows[i];
    const got = rsvpRows[i];
    const match = got && got.word === exp.word && got.orp === exp.orp && got.dwellMs === exp.dwellMs;
    ok(`rsvp: row ${i} "${exp.word}"`, match, got ? JSON.stringify(got) : 'missing');
  }

  // ---- Pace ----
  console.log('\n[pace]');
  const pace = paceGolden();
  const tol = golden.pace.tolerances;
  approx('pace: ema', pace.ema, golden.pace.expected.ema, tol.ema);
  approx('pace: slope', pace.slope, golden.pace.expected.slope, tol.slope);
  approx('pace: sessionWpm', pace.sessionWpm, golden.pace.expected.sessionWpm, tol.sessionWpm);
  approx('pace: minutesLeft', pace.minutesLeft, golden.pace.expected.minutesLeft, tol.minutesLeft);
  ok('pace: minutesLeftFormatted', pace.minutesLeftFormatted === golden.pace.expected.minutesLeftFormatted, pace.minutesLeftFormatted);
  ok('pace: daysLeft', pace.daysLeft === golden.pace.expected.daysLeft, String(pace.daysLeft));
  ok('pace: finishDate', pace.finishDate === golden.pace.expected.finishDate, pace.finishDate);

  // ---- Search ----
  console.log('\n[search]');
  const searchResults = searchBook(golden.search.chapters, golden.search.query, { maxResults: golden.search.maxResults, contextChars: golden.search.contextChars });
  ok('search: result count', searchResults.length === golden.search.expected.length, String(searchResults.length));
  ok('search: results match', JSON.stringify(searchResults) === JSON.stringify(golden.search.expected), JSON.stringify(searchResults));

  // ---- Summary ----
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
