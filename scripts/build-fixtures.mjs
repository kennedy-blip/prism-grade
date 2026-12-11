#!/usr/bin/env node
/**
 * Build deterministic EPUB golden fixtures (stored entries only) and write
 * go_folio/testdata/golden_vectors.json.
 *
 * Run: node scripts/build-fixtures.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function u16(n) { return [n & 0xff, (n >> 8) & 0xff]; }
function u32(n) { return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff]; }

function crc32(buf) {
  // Standard CRC-32 (IEEE)
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime() {
  // Fixed timestamp for determinism: 2025-01-01 00:00:00
  // DOS time: bits 0-4 seconds/2, 5-10 minutes, 11-15 hours
  // DOS date: bits 0-4 day, 5-8 month, 9-15 year-1980
  const time = (0 << 11) | (0 << 5) | (0 >> 1);
  const date = ((2025 - 1980) << 9) | (1 << 5) | 1;
  return { time, date };
}

function makeStoredZip(files) {
  // files: [{name: string, data: Uint8Array|string}]
  const encoder = new TextEncoder();
  const normalized = files.map((f) => ({
    name: f.name,
    data: typeof f.data === 'string' ? encoder.encode(f.data) : f.data,
  }));

  const { time, date } = dosDateTime();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of normalized) {
    const nameBytes = encoder.encode(file.name);
    const data = file.data;
    const crc = crc32(data);
    const size = data.length;
    const method = 0; // stored
    const flags = 0; // no data descriptor, no UTF8 flag needed for ASCII names
    const nameLen = nameBytes.length;
    const extraLen = 0;

    // Local file header
    const local = new Uint8Array(30 + nameLen + size);
    let p = 0;
    local.set([0x50, 0x4b, 0x03, 0x04], p); p += 4; // signature
    local.set(u16(20), p); p += 2; // version needed
    local.set(u16(flags), p); p += 2;
    local.set(u16(method), p); p += 2;
    local.set(u16(time), p); p += 2;
    local.set(u16(date), p); p += 2;
    local.set(u32(crc), p); p += 4;
    local.set(u32(size), p); p += 4; // compressed
    local.set(u32(size), p); p += 4; // uncompressed
    local.set(u16(nameLen), p); p += 2;
    local.set(u16(extraLen), p); p += 2;
    local.set(nameBytes, p); p += nameLen;
    local.set(data, p); p += size;
    localParts.push(local);

    // Central directory header
    const central = new Uint8Array(46 + nameLen);
    p = 0;
    central.set([0x50, 0x4b, 0x01, 0x02], p); p += 4; // signature
    central.set(u16(20), p); p += 2; // version made by
    central.set(u16(20), p); p += 2; // version needed
    central.set(u16(flags), p); p += 2;
    central.set(u16(method), p); p += 2;
    central.set(u16(time), p); p += 2;
    central.set(u16(date), p); p += 2;
    central.set(u32(crc), p); p += 4;
    central.set(u32(size), p); p += 4;
    central.set(u32(size), p); p += 4;
    central.set(u16(nameLen), p); p += 2;
    central.set(u16(0), p); p += 2; // extra len
    central.set(u16(0), p); p += 2; // comment len
    central.set(u16(0), p); p += 2; // disk start
    central.set(u16(0), p); p += 2; // internal attrs
    central.set(u32(0), p); p += 4; // external attrs
    central.set(u32(offset), p); p += 4; // local header offset
    central.set(nameBytes, p); p += nameLen;
    centralParts.push(central);

    offset += local.length;
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
  const centralOffset = offset;

  // EOCD
  const eocd = new Uint8Array(22);
  let p = 0;
  eocd.set([0x50, 0x4b, 0x05, 0x06], p); p += 4;
  eocd.set(u16(0), p); p += 2; // disk
  eocd.set(u16(0), p); p += 2; // disk with central dir
  eocd.set(u16(normalized.length), p); p += 2; // entries on disk
  eocd.set(u16(normalized.length), p); p += 2; // total entries
  eocd.set(u32(centralSize), p); p += 4;
  eocd.set(u32(centralOffset), p); p += 4;
  eocd.set(u16(0), p); p += 2; // comment len

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of localParts) { out.set(part, pos); pos += part.length; }
  for (const part of centralParts) { out.set(part, pos); pos += part.length; }
  out.set(eocd, pos);
  return out;
}

function toBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

// ---------- Fixture A: NCX-based EPUB2-style ----------

const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

const opfNcx = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Golden Book</dc:title>
    <dc:creator>FolioTide Test</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="bookid">urn:uuid:foliotide-golden-001</dc:identifier>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="c1"/>
    <itemref idref="c2"/>
    <itemref idref="c3"/>
  </spine>
</package>`;

const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:foliotide-golden-001"/></head>
  <docTitle><text>The Golden Book</text></docTitle>
  <navMap>
    <navPoint id="np1" playOrder="1">
      <navLabel><text>Chapter 1</text></navLabel>
      <content src="ch1.xhtml"/>
    </navPoint>
    <navPoint id="np2" playOrder="2">
      <navLabel><text>Chapter 2</text></navLabel>
      <content src="ch2.xhtml"/>
      <navPoint id="np2a" playOrder="3">
        <navLabel><text>Section 2.1</text></navLabel>
        <content src="ch2.xhtml#s1"/>
      </navPoint>
    </navPoint>
    <navPoint id="np3" playOrder="4">
      <navLabel><text>Chapter 3</text></navLabel>
      <content src="ch3.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`;

const ch1 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter 1</title></head>
  <body>
    <h1>Chapter 1</h1>
    <p>This is the first chapter of the golden fixture.</p>
  </body>
</html>`;

const ch2 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter 2</title></head>
  <body>
    <h1>Chapter 2</h1>
    <p>This is the second chapter with a section anchor.</p>
    <h2 id="s1">Section 2.1</h2>
    <p>Nested section content lives here for the CFI test.</p>
  </body>
</html>`;

const ch3 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter 3</title></head>
  <body>
    <h1>Chapter 3</h1>
    <p>This is the third and final chapter of the golden fixture.</p>
  </body>
</html>`;

const fixtureNcx = makeStoredZip([
  { name: 'mimetype', data: 'application/epub+zip' },
  { name: 'META-INF/container.xml', data: containerXml },
  { name: 'OEBPS/content.opf', data: opfNcx },
  { name: 'OEBPS/toc.ncx', data: ncx },
  { name: 'OEBPS/ch1.xhtml', data: ch1 },
  { name: 'OEBPS/ch2.xhtml', data: ch2 },
  { name: 'OEBPS/ch3.xhtml', data: ch3 },
]);

// ---------- Fixture B: NAV-based EPUB3 ----------

const opfNav = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Golden Book</dc:title>
    <dc:creator>FolioTide Test</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="bookid">urn:uuid:foliotide-golden-001</dc:identifier>
    <meta property="dcterms:modified">2025-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
    <itemref idref="c3"/>
  </spine>
</package>`;

const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>Navigation</title></head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>Table of Contents</h1>
      <ol>
        <li><a href="ch1.xhtml">Chapter 1</a></li>
        <li>
          <a href="ch2.xhtml">Chapter 2</a>
          <ol>
            <li><a href="ch2.xhtml#s1">Section 2.1</a></li>
          </ol>
        </li>
        <li><a href="ch3.xhtml">Chapter 3</a></li>
      </ol>
    </nav>
  </body>
</html>`;

const fixtureNav = makeStoredZip([
  { name: 'mimetype', data: 'application/epub+zip' },
  { name: 'META-INF/container.xml', data: containerXml },
  { name: 'OEBPS/content.opf', data: opfNav },
  { name: 'OEBPS/nav.xhtml', data: navXhtml },
  { name: 'OEBPS/ch1.xhtml', data: ch1 },
  { name: 'OEBPS/ch2.xhtml', data: ch2 },
  { name: 'OEBPS/ch3.xhtml', data: ch3 },
]);

// ---------- Golden layout fixture ----------

const layoutText = `The morning light came through the narrow window and settled on the worn wooden table where a small book lay open beside a cup of cold tea. She had been reading since dawn, following the slow river of sentences across the page, and now the chapter was nearly done. Every line felt like a step along a road she had never walked before, yet somehow remembered.

Outside, the street was waking in its ordinary way. A cart rolled over stone, a door closed, someone called a name that echoed once and faded. None of it reached her. The story held her in its quiet grip, the kind that does not shout but simply refuses to let go. She turned the page and the room seemed to turn with it.

Reading, she thought, was not an escape but a kind of arrival. You arrived at another life, another weather, another set of choices. You carried nothing with you except attention, and attention turned out to be enough. The words did their work patiently, building a world from marks on paper, and the world stood.

By noon the light had moved to the floor. She marked her place with a ribbon and closed the book, not because she wanted to stop but because she wanted the rest of it to last. There is a particular pleasure in knowing a good story is waiting. It makes the hours ahead feel generous, as if time itself had agreed to slow down.

In the afternoon she returned to it, as one returns to a conversation left mid sentence. The characters were where she had left them, suspended in their moment, and they resumed at once when her eyes found the line. That was the strange courtesy of books. They waited without complaint, holding every detail intact, ready to breathe again the moment someone cared to look.

She read about a coastal town where the fishermen mended nets by hand and the children learned the names of the wind. The author wrote with a calm precision that made even ordinary things feel exact and bright. A loaf of bread, a cracked blue bowl, the sound of boots on wet boards, each detail carried weight because it had been chosen.

There was a chapter about loss that moved so quietly she did not notice she had stopped breathing until the sentence ended. Grief in the book was not a storm but a change in the weather, something that altered the light and stayed. She sat with it for a moment, grateful that a story could tell the truth without raising its voice.

Later she thought about why some pages stay with us and others vanish. Perhaps the ones that stay are the ones that find something we already knew but had never said. The book becomes a mirror, not of the face but of the inner life, and what we recognize there is ourselves, rendered in someone else's words.

Evening came, and with it the small rituals of closing the day. She made tea, turned on a lamp, and read the final pages slowly, as if slowness could delay the ending. When the last sentence arrived she let it sit. The room was the same room, but she was not quite the same person who had opened the cover that morning.

She placed the book on the shelf beside the others and stood for a while, looking at the row of spines. Each one was a door she had walked through. Some doors led to places she visited once. Others had become part of how she saw`;

// ---------- Golden vectors JSON ----------

const golden = {
  meta: {
    spec: "FolioTide Section 2 — Domain Math Core golden vectors",
    version: "1.0.0-build.58",
    notes: [
      "RSVP golden vector has 9 tokens (the spec text says 8 but the sentence contains 9 words). All 4 named examples match exactly.",
      "CFI round-trip is the canonical structural test. The spec's 'second body block' description is informal; the structural parse (spineIndex=1, idref=c2, elementSteps=[4,2,1], charOffset=14) is authoritative.",
      "Layout golden is computed from the committed ADV table + 600-word fixture. Both JS and Rust must produce identical pages.",
      "Pace tolerances: EWMA/slope/sessionWpm ±0.001, minutesLeft ±0.01. Stored expected values match the spec's stated rounded numbers; exact computed values are also stored."
    ]
  },
  epub: {
    ncxFixtureBase64: toBase64(fixtureNcx),
    navFixtureBase64: toBase64(fixtureNav),
    expectedMetadata: {
      title: "The Golden Book",
      creator: "FolioTide Test",
      language: "en",
      identifier: "urn:uuid:foliotide-golden-001"
    },
    expectedSpine: ["c1", "c2", "c3"],
    expectedToc: [
      { "label": "Chapter 1", "src": "OEBPS/ch1.xhtml", "children": [] },
      { "label": "Chapter 2", "src": "OEBPS/ch2.xhtml", "children": [
        { "label": "Section 2.1", "src": "OEBPS/ch2.xhtml#s1", "children": [] }
      ]},
      { "label": "Chapter 3", "src": "OEBPS/ch3.xhtml", "children": [] }
    ],
    cfiRoundTrip: {
      cfi: "/6/4[c2]!/4/2/1:14",
      parsed: {
        spineIndex: 1,
        idref: "c2",
        elementSteps: [4, 2, 1],
        charOffset: 14
      },
      roundTrip: "/6/4[c2]!/4/2/1:14",
      humanLabel: "chapter c2, first body block, offset 14",
      specLabel: "chapter c2, second body block, offset 14 (spec text; structural parse is authoritative)"
    }
  },
  layout: {
    advChecksum: "27d6e354",
    config: { w: 320, h: 480, fontSize: 16, lineHeight: 1.4, margins: 24 },
    fixtureWordCount: 600,
    fixtureText: layoutText,
    expected: {
      wordCount: 600,
      pageCount: 5,
      linesPerPage: 19,
      pages: [
        [0, 116],
        [117, 237],
        [238, 358],
        [359, 482],
        [483, 599]
      ]
    }
  },
  rsvp: {
    sentence: "The quick brown fox jumps over reading. deliberately 2025",
    wpm: 300,
    baseMs: 200,
    expectedRows: [
      { "word": "The",          "orp": 1, "dwellMs": 200 },
      { "word": "quick",        "orp": 1, "dwellMs": 200 },
      { "word": "brown",        "orp": 1, "dwellMs": 200 },
      { "word": "fox",          "orp": 1, "dwellMs": 200 },
      { "word": "jumps",        "orp": 1, "dwellMs": 200 },
      { "word": "over",         "orp": 1, "dwellMs": 200 },
      { "word": "reading.",     "orp": 2, "dwellMs": 280 },
      { "word": "deliberately", "orp": 3, "dwellMs": 240 },
      { "word": "2025",         "orp": 1, "dwellMs": 250 }
    ]
  },
  pace: {
    buckets: [180, 200, 190, 220, 210, 230],
    remainingWords: 48000,
    avgDailyMinutes: 45,
    now: "2025-01-06T20:00:00Z",
    expected: {
      ema: 206.3867,
      emaExact: 206.38671875,
      slope: 8.8571,
      slopeExact: 8.857142857142858,
      sessionWpm: 224.1009,
      sessionWpmExact: 224.10100446428572,
      minutesLeft: 214.19,
      minutesLeftExact: 214.18913366650978,
      minutesLeftFormatted: "3 h 34 min",
      daysLeft: 5,
      finishDate: "2025-01-11"
    },
    tolerances: {
      ema: 0.001,
      slope: 0.001,
      sessionWpm: 0.001,
      minutesLeft: 0.01
    }
  },
  search: {
    chapters: [
      { "href": "chapter1.xhtml", "title": "Chapter 1", "text": "The morning light came through the narrow window. She opened the book." },
      { "href": "chapter2.xhtml", "title": "Chapter 2", "text": "By noon the light had moved. The shelf was not a collection." }
    ],
    query: "the",
    maxResults: 100,
    contextChars: 60,
    expected: [
      { "spineIndex": 0, "href": "chapter1.xhtml", "title": "Chapter 1", "offset": 0,  "length": 3, "snippet": "The morning light came through the narrow window. She opened th…" },
      { "spineIndex": 0, "href": "chapter1.xhtml", "title": "Chapter 1", "offset": 31, "length": 3, "snippet": "The morning light came through the narrow window. She opened the book." },
      { "spineIndex": 0, "href": "chapter1.xhtml", "title": "Chapter 1", "offset": 61, "length": 3, "snippet": "…he morning light came through the narrow window. She opened the book." },
      { "spineIndex": 1, "href": "chapter2.xhtml", "title": "Chapter 2", "offset": 8,  "length": 3, "snippet": "By noon the light had moved. The shelf was not a collection." },
      { "spineIndex": 1, "href": "chapter2.xhtml", "title": "Chapter 2", "offset": 29, "length": 3, "snippet": "By noon the light had moved. The shelf was not a collection." }
    ]
  }
};

const outPath = path.join(root, 'go_folio', 'testdata', 'golden_vectors.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(golden, null, 2) + '\n');

console.log('Wrote', outPath);
console.log('NCX fixture bytes:', fixtureNcx.length);
console.log('NAV fixture bytes:', fixtureNav.length);
console.log('NCX base64 length:', toBase64(fixtureNcx).length);
console.log('NAV base64 length:', toBase64(fixtureNav).length);
