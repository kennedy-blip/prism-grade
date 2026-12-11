/**
 * epubParse.js — OCF / OPF / NCX / NAV parser + FOLIO-CFI
 * JS mirror of rust-folio/src/epub.rs.
 *
 * ZIP/OCF: parse EOCD → central directory. Support method 0 (stored) and 8 (deflate).
 * Deflate: web uses platform DecompressionStream('deflate-raw').
 * Golden fixtures use stored entries only so cross-language parity is exact.
 *
 * FOLIO-CFI (documented subset): /6/{2·spineIndex}[{idref}]!/{elementSteps}:{charOffset}
 * Labeled "FOLIO-CFI subset — not full IDPF epubcfi".
 */

export const FOLIO_CFI_LABEL = 'FOLIO-CFI subset — not full IDPF epubcfi';

// ---------- tiny UTF-8 / XML helpers ----------

const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

function decodeUtf8(bytes) {
  return textDecoder.decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}

function encodeUtf8(str) {
  return textEncoder.encode(str);
}

function readU16LE(bytes, off) {
  return bytes[off] | (bytes[off + 1] << 8);
}
function readU32LE(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | ((bytes[off + 3] << 24) >>> 0)) >>> 0;
}

function concatBytes(arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

// ---------- ZIP / OCF ----------

/**
 * Parse a ZIP archive (stored + deflate).
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {Promise<{ entries: Map<string, Uint8Array>, warnings: string[] }>}
 */
export async function parseZip(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const warnings = [];
  const entries = new Map();

  // Find End of Central Directory (EOCD) by scanning backwards.
  // Signature 0x06054b50
  let eocd = -1;
  const minEocd = Math.max(0, bytes.length - 65557); // max comment 65535 + 22
  for (let i = bytes.length - 22; i >= minEocd; i--) {
    if (readU32LE(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) {
    throw new Error('ZIP: End of Central Directory not found');
  }

  const totalEntries = readU16LE(bytes, eocd + 10);
  const centralDirSize = readU32LE(bytes, eocd + 12);
  const centralDirOffset = readU32LE(bytes, eocd + 16);

  // Parse central directory.
  let ptr = centralDirOffset;
  const cdEntries = [];
  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.length) throw new Error('ZIP: central directory truncated');
    const sig = readU32LE(bytes, ptr);
    if (sig !== 0x02014b50) throw new Error(`ZIP: bad central directory signature at ${ptr}`);
    const compressionMethod = readU16LE(bytes, ptr + 10);
    const compressedSize = readU32LE(bytes, ptr + 20);
    const uncompressedSize = readU32LE(bytes, ptr + 24);
    const fileNameLength = readU16LE(bytes, ptr + 28);
    const extraLength = readU16LE(bytes, ptr + 30);
    const commentLength = readU16LE(bytes, ptr + 32);
    const localHeaderOffset = readU32LE(bytes, ptr + 42);
    const nameBytes = bytes.slice(ptr + 46, ptr + 46 + fileNameLength);
    const name = decodeUtf8(nameBytes);
    cdEntries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    ptr += 46 + fileNameLength + extraLength + commentLength;
  }

  // Read each entry via local header.
  for (const ent of cdEntries) {
    const lh = ent.localHeaderOffset;
    if (lh + 30 > bytes.length) throw new Error(`ZIP: local header truncated for ${ent.name}`);
    const sig = readU32LE(bytes, lh);
    if (sig !== 0x04034b50) throw new Error(`ZIP: bad local header signature for ${ent.name}`);
    const method = readU16LE(bytes, lh + 8);
    // Prefer central directory sizes (more reliable when data descriptor is used).
    let compressedSize = readU32LE(bytes, lh + 18);
    let uncompressedSize = readU32LE(bytes, lh + 22);
    if (compressedSize === 0 || uncompressedSize === 0) {
      compressedSize = ent.compressedSize;
      uncompressedSize = ent.uncompressedSize;
    }
    const nameLen = readU16LE(bytes, lh + 26);
    const extraLen = readU16LE(bytes, lh + 28);
    const dataStart = lh + 30 + nameLen + extraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) throw new Error(`ZIP: data truncated for ${ent.name}`);
    const compressed = bytes.slice(dataStart, dataEnd);

    let data;
    if (method === 0) {
      data = compressed.slice();
    } else if (method === 8) {
      data = await inflateRaw(compressed);
      // Sanity check.
      if (uncompressedSize && data.length !== uncompressedSize) {
        // Some writers mismatch; not fatal, but keep the decompressed data.
        warnings.push(`ZIP: size mismatch for ${ent.name} (expected ${uncompressedSize}, got ${data.length})`);
      }
    } else {
      throw new Error(`ZIP: unsupported compression method ${method} for ${ent.name}`);
    }
    entries.set(ent.name, data);
  }

  return { entries, warnings };
}

async function inflateRaw(compressed) {
  // Use platform DecompressionStream('deflate-raw') per spec.
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Deflate decompression is not available in this environment (DecompressionStream missing). Stored-entry fixtures still work.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  // Write compressed bytes and close the writable side before (or while) reading
  // the readable side. Piping and reading must proceed concurrently — awaiting
  // the writer close first can deadlock on large payloads because the readable
  // backpressure stalls the write.
  const writePromise = (async () => {
    try {
      await writer.write(compressed);
      await writer.close();
    } catch (e) {
      try { await writer.abort(e); } catch (_) { /* ignore */ }
      throw e;
    }
  })();
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch (_) { /* ignore */ }
  }
  await writePromise;
  return concatBytes(chunks);
}

/**
 * Validate mimetype per EPUB OCF spec.
 * @param {Map<string, Uint8Array>} entries
 * @returns {string[]} warnings
 */
export function validateMimetype(entries) {
  const warnings = [];
  const mt = entries.get('mimetype');
  if (!mt) {
    warnings.push('EPUB: missing mimetype entry');
    return warnings;
  }
  const value = decodeUtf8(mt).trim();
  if (value !== 'application/epub+zip') {
    warnings.push(`EPUB: mimetype is "${value}", expected "application/epub+zip"`);
  }
  // "must be the first entry, stored" - we can't verify order from the Map,
  // but we verify content. The zip parser reads central dir order; to be strict
  // we check during parse. We surface a warning if it's not right.
  return warnings;
}

// ---------- XML helpers (DOMParser-based, browser) ----------

function parseXml(xmlString, contentType = 'application/xml') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, contentType);
  const err = doc.querySelector('parsererror');
  if (err) {
    // Try to recover by throwing a clear error.
    const msg = (err.textContent || 'XML parse error').slice(0, 300);
    throw new Error(`XML parse error: ${msg}`);
  }
  return doc;
}

function getAttr(el, name) {
  if (!el) return null;
  return el.getAttribute(name);
}

function textContent(el) {
  if (!el) return '';
  return (el.textContent || '').trim();
}

function firstByLocalName(root, localName) {
  // Namespace-agnostic lookup.
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) return all[i];
  }
  return null;
}

function allByLocalName(root, localName) {
  const out = [];
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) out.push(all[i]);
  }
  return out;
}

function childrenByLocalName(el, localName) {
  const out = [];
  if (!el) return out;
  for (let i = 0; i < el.children.length; i++) {
    if (el.children[i].localName === localName) out.push(el.children[i]);
  }
  return out;
}

// ---------- Path helpers ----------

export function resolvePath(basePath, relative) {
  if (!relative) return basePath;
  // Strip fragment
  const rel = relative.split('#')[0];
  if (!rel) {
    // fragment-only ref points to the base document
    return basePath;
  }
  // Absolute-ish within zip (rare) or has scheme
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rel)) return rel;
  if (rel.startsWith('/')) return rel.slice(1);
  const baseDir = basePath.includes('/') ? basePath.slice(0, basePath.lastIndexOf('/') + 1) : '';
  const stack = baseDir.split('/').filter((s) => s.length > 0);
  const parts = rel.split('/');
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.join('/');
}

function dirname(path) {
  if (!path.includes('/')) return '';
  return path.slice(0, path.lastIndexOf('/') + 1);
}

// ---------- Container / OPF / TOC ----------

/**
 * Parse META-INF/container.xml to find the OPF rootfile path.
 * @param {string} xml
 * @returns {string}
 */
export function parseContainer(xml) {
  const doc = parseXmlAny(xml);
  const rootfile = firstByLocalName(doc, 'rootfile');
  if (!rootfile) throw new Error('container.xml: no rootfile element found');
  const fullPath = getAttr(rootfile, 'full-path');
  if (!fullPath) throw new Error('container.xml: rootfile missing full-path');
  return fullPath;
}

/**
 * Parse OPF package document.
 * @param {string} xml
 * @param {string} opfPath
 * @returns {object}
 */
export function parseOpf(xml, opfPath) {
  const doc = parseXmlAny(xml);
  const metadataEl = firstByLocalName(doc, 'metadata');
  const manifestEl = firstByLocalName(doc, 'manifest');
  const spineEl = firstByLocalName(doc, 'spine');

  const metadata = {
    title: '',
    creator: '',
    language: '',
    identifier: '',
  };

  if (metadataEl) {
    const titles = allByLocalName(metadataEl, 'title');
    const creators = allByLocalName(metadataEl, 'creator');
    const languages = allByLocalName(metadataEl, 'language');
    const identifiers = allByLocalName(metadataEl, 'identifier');
    if (titles.length > 0) metadata.title = textContent(titles[0]);
    if (creators.length > 0) metadata.creator = textContent(creators[0]);
    if (languages.length > 0) metadata.language = textContent(languages[0]);
    if (identifiers.length > 0) metadata.identifier = textContent(identifiers[0]);
  }

  const manifest = [];
  const manifestById = new Map();
  if (manifestEl) {
    const items = childrenByLocalName(manifestEl, 'item');
    for (const item of items) {
      const id = getAttr(item, 'id') || '';
      const href = getAttr(item, 'href') || '';
      const mediaType = getAttr(item, 'media-type') || '';
      const properties = getAttr(item, 'properties') || '';
      const entry = {
        id,
        href,
        mediaType,
        properties,
        resolvedHref: resolvePath(opfPath, href),
      };
      manifest.push(entry);
      if (id) manifestById.set(id, entry);
    }
  }

  const spine = [];
  let tocId = spineEl ? (getAttr(spineEl, 'toc') || '') : '';
  if (spineEl) {
    const itemrefs = childrenByLocalName(spineEl, 'itemref');
    for (const ref of itemrefs) {
      const idref = getAttr(ref, 'idref') || '';
      const linear = getAttr(ref, 'linear');
      const props = getAttr(ref, 'properties') || '';
      const manifestItem = manifestById.get(idref) || null;
      spine.push({
        idref,
        linear: linear === 'no' ? 'no' : 'yes',
        properties: props,
        href: manifestItem ? manifestItem.resolvedHref : '',
        mediaType: manifestItem ? manifestItem.mediaType : '',
      });
    }
  }

  // Find NAV item (EPUB3): properties contains "nav"
  const navItem = manifest.find((m) => m.properties.split(/\s+/).includes('nav')) || null;

  return {
    metadata,
    manifest,
    manifestById: Object.fromEntries(manifestById),
    spine,
    tocId,
    navHref: navItem ? navItem.resolvedHref : null,
    opfPath,
  };
}

// ---------- Minimal XML fallback for Node (no DOMParser) ----------

class MiniNode {
  constructor(localName, attrs = {}, parent = null) {
    this.localName = localName;
    this.attributes = attrs;
    this.children = [];
    this.parent = parent;
    this._text = '';
  }
  getAttribute(name) {
    if (Object.prototype.hasOwnProperty.call(this.attributes, name)) return this.attributes[name];
    // case-insensitive fallback
    const lower = name.toLowerCase();
    for (const k of Object.keys(this.attributes)) {
      if (k.toLowerCase() === lower) return this.attributes[k];
    }
    return null;
  }
  get textContent() {
    let s = this._text;
    for (const c of this.children) s += c.textContent;
    return s;
  }
  set textContent(v) {
    this._text = v;
  }
  getElementsByTagName(tag) {
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (tag === '*' || c.localName === tag) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector() {
    return null; // parsererror check only; not used in fallback
  }
}

function decodeXmlEntities(str) {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function parseXmlFallback(xmlString) {
  // Very small XML parser for well-formed EPUB XML (container/opf/ncx/nav).
  // Not a general-purpose XML parser.
  const root = new MiniNode('#document');
  const stack = [root];
  let i = 0;
  const s = String(xmlString).replace(/^\uFEFF/, '');
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt === -1) {
      const text = s.slice(i);
      if (text && stack.length > 0) stack[stack.length - 1]._text += decodeXmlEntities(text);
      break;
    }
    if (lt > i) {
      const text = s.slice(i, lt);
      if (text && stack.length > 0) stack[stack.length - 1]._text += decodeXmlEntities(text);
    }
    // Comment
    if (s.startsWith('<!--', lt)) {
      const end = s.indexOf('-->', lt + 4);
      i = end === -1 ? s.length : end + 3;
      continue;
    }
    // CDATA
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt + 9);
      const content = end === -1 ? s.slice(lt + 9) : s.slice(lt + 9, end);
      if (stack.length > 0) stack[stack.length - 1]._text += content;
      i = end === -1 ? s.length : end + 3;
      continue;
    }
    // Processing instruction / doctype
    if (s.startsWith('<?', lt) || s.startsWith('<!', lt)) {
      const end = s.indexOf('>', lt + 2);
      i = end === -1 ? s.length : end + 1;
      continue;
    }
    // End tag
    if (s.startsWith('</', lt)) {
      const end = s.indexOf('>', lt + 2);
      const tagName = s.slice(lt + 2, end === -1 ? s.length : end).trim();
      const local = tagName.includes(':') ? tagName.split(':').pop() : tagName;
      // Pop until matching.
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].localName === local) {
          stack.length = k;
          break;
        }
      }
      i = end === -1 ? s.length : end + 1;
      continue;
    }
    // Start/self-closing tag
    let end = lt + 1;
    let quote = null;
    while (end < s.length) {
      const ch = s[end];
      if (quote) {
        if (ch === quote) quote = null;
        end++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        end++;
        continue;
      }
      if (ch === '>') break;
      end++;
    }
    if (end >= s.length) {
      i = s.length;
      break;
    }
    const raw = s.slice(lt + 1, end);
    const selfClosing = raw.endsWith('/');
    const rawTrimmed = selfClosing ? raw.slice(0, -1).trim() : raw.trim();
    if (!rawTrimmed) {
      i = end + 1;
      continue;
    }
    // Parse tag name and attributes.
    const spaceIdx = rawTrimmed.search(/\s/);
    const tagName = spaceIdx === -1 ? rawTrimmed : rawTrimmed.slice(0, spaceIdx);
    const local = tagName.includes(':') ? tagName.split(':').pop() : tagName;
    const attrStr = spaceIdx === -1 ? '' : rawTrimmed.slice(spaceIdx + 1);
    const attrs = {};
    const attrRe = /([A-Za-z_][A-Za-z0-9:_.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = attrRe.exec(attrStr)) !== null) {
      const name = m[1];
      const value = decodeXmlEntities(m[2] ?? m[3] ?? '');
      attrs[name] = value;
      // Also store local name for namespace-prefixed attrs like epub:type
      if (name.includes(':')) {
        attrs[name.split(':').pop()] = value;
      }
    }
    const node = new MiniNode(local, attrs, stack[stack.length - 1]);
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
    i = end + 1;
  }
  return root;
}

function parseXmlAny(xmlString, contentType = 'application/xml') {
  if (typeof DOMParser !== 'undefined') {
    return parseXml(xmlString, contentType);
  }
  return parseXmlFallback(xmlString);
}

// ---------- NCX parsing ----------

export function parseNcx(xml) {
  const doc = parseXmlAny(xml);
  const navMap = firstByLocalName(doc, 'navMap');
  if (!navMap) return [];
  return parseNavPoints(navMap);
}

function parseNavPoints(container) {
  const out = [];
  const points = childrenByLocalName(container, 'navPoint');
  for (const pt of points) {
    const labelEl = firstByLocalName(pt, 'navLabel') || firstByLocalName(pt, 'label');
    const textEl = labelEl ? firstByLocalName(labelEl, 'text') : null;
    const contentEl = childrenByLocalName(pt, 'content')[0] || firstByLocalName(pt, 'content');
    const label = textEl ? textContent(textEl) : (labelEl ? textContent(labelEl) : '');
    const src = contentEl ? (getAttr(contentEl, 'src') || '') : '';
    const children = parseNavPoints(pt);
    out.push({ label: label.trim(), src, children });
  }
  return out;
}

// ---------- NAV (EPUB3) parsing ----------

export function parseNav(xml, navPath = '') {
  const doc = parseXmlAny(xml);
  // Prefer <nav epub:type="toc">, then any <nav> with toc in type.
  const navs = allByLocalName(doc, 'nav');
  let tocNav = null;
  for (const nav of navs) {
    const type = getAttr(nav, 'type') || getAttr(nav, 'epub:type') || '';
    const tokens = type.split(/\s+/);
    if (tokens.includes('toc')) {
      tocNav = nav;
      break;
    }
  }
  if (!tocNav) {
    // Fallback: first nav
    tocNav = navs[0] || null;
  }
  if (!tocNav) return [];
  const ol = childrenByLocalName(tocNav, 'ol')[0] || firstByLocalName(tocNav, 'ol');
  if (!ol) return [];
  return parseNavOl(ol);
}

function parseNavOl(ol) {
  const out = [];
  const items = childrenByLocalName(ol, 'li');
  for (const li of items) {
    // The anchor/link is usually a direct child <a> or <span>.
    let a = childrenByLocalName(li, 'a')[0] || null;
    let span = childrenByLocalName(li, 'span')[0] || null;
    const labelSource = a || span || li;
    let label = '';
    if (a) {
      label = textContent(a);
    } else if (span) {
      label = textContent(span);
    } else {
      // Get direct text, excluding nested ol.
      label = directText(li);
    }
    const href = a ? (getAttr(a, 'href') || '') : '';
    // Nested ol
    const nestedOl = childrenByLocalName(li, 'ol')[0] || null;
    const children = nestedOl ? parseNavOl(nestedOl) : [];
    out.push({ label: label.trim(), src: href, children });
  }
  return out;
}

function directText(el) {
  let s = el._text || '';
  // For DOM nodes, collect direct text nodes.
  if (typeof Node !== 'undefined' && el.childNodes) {
    s = '';
    for (let i = 0; i < el.childNodes.length; i++) {
      const n = el.childNodes[i];
      if (n.nodeType === 3) s += n.textContent || '';
    }
  }
  return s.trim();
}

// ---------- CFI (FOLIO-CFI subset) ----------

/**
 * Generate a FOLIO-CFI string.
 * @param {{ spineIndex: number, idref: string, elementSteps: number[], charOffset: number }} ref
 * @returns {string}
 */
export function generateCfi(ref) {
  const spineIndex = Number(ref.spineIndex);
  const idref = String(ref.idref || '');
  const elementSteps = Array.isArray(ref.elementSteps) ? ref.elementSteps : [];
  const charOffset = Number(ref.charOffset || 0);
  const spineStep = 2 * spineIndex + 2;
  const stepStr = elementSteps.map((n) => `/${Number(n)}`).join('');
  return `/6/${spineStep}[${idref}]!${stepStr}:${charOffset}`;
}

/**
 * Parse a FOLIO-CFI string.
 * @param {string} cfi
 * @returns {{ spineIndex: number, idref: string, elementSteps: number[], charOffset: number, raw: string }}
 */
export function parseCfi(cfi) {
  const raw = String(cfi || '').trim();
  // /6/{spineStep}[{idref}]!/{elementSteps}:{charOffset}
  const m = raw.match(/^\/6\/(\d+)\[([^\]]*)\]!(\/[0-9\/]+)?:(\d+)$/);
  if (!m) {
    throw new Error(`Invalid FOLIO-CFI: ${raw}`);
  }
  const spineStep = Number(m[1]);
  const idref = m[2];
  const pathStr = m[3] || '';
  const charOffset = Number(m[4]);
  const elementSteps = pathStr
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => Number(s));
  const spineIndex = (spineStep - 2) / 2;
  if (!Number.isInteger(spineIndex) || spineIndex < 0) {
    throw new Error(`Invalid FOLIO-CFI spine step: ${spineStep}`);
  }
  return { spineIndex, idref, elementSteps, charOffset, raw };
}

/**
 * Round-trip a CFI string (parse then generate).
 * @param {string} cfi
 * @returns {string}
 */
export function roundTripCfi(cfi) {
  const parsed = parseCfi(cfi);
  return generateCfi(parsed);
}

/**
 * Resolve a CFI against a parsed EPUB's spine.
 * Returns a structural resolution (spine index, idref, element steps, char offset).
 * The "second body block" style label is derived best-effort for display.
 *
 * @param {string} cfi
 * @param {{ spine: Array<{idref:string, href:string}> }} book
 */
export function resolveCfi(cfi, book) {
  const parsed = parseCfi(cfi);
  const spineItem = (book.spine || [])[parsed.spineIndex] || null;
  if (!spineItem) {
    return { ...parsed, href: '', chapterId: parsed.idref, resolved: false, label: 'unresolved spine item' };
  }
  // Best-effort human label derived from element steps.
  const label = describeElementSteps(parsed.elementSteps);
  return {
    ...parsed,
    href: spineItem.href || '',
    chapterId: parsed.idref,
    resolved: true,
    label,
  };
}

function describeElementSteps(steps) {
  if (!steps || steps.length === 0) return 'document root';
  // Heuristic: [bodyStep, blockStep, textStep] is common.
  // /4 = 2nd element (body in html), /2 = 1st element (block 1), /4 = 2nd element (block 2)
  const parts = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s % 2 === 0) {
      const ordinal = s / 2; // 1-based element index
      if (i === 0) {
        parts.push(ordinal === 2 ? 'body' : `element ${ordinal}`);
      } else if (i === steps.length - 1 || (i === steps.length - 2 && steps[steps.length - 1] % 2 === 1)) {
        parts.push(`block ${ordinal}`);
      } else {
        parts.push(`element ${ordinal}`);
      }
    } else {
      parts.push(`text node ${((s + 1) / 2)}`);
    }
  }
  // Produce a friendly label like "second body block".
  if (steps.length >= 2) {
    const blockStep = steps[1];
    if (blockStep % 2 === 0) {
      const n = blockStep / 2;
      const ord = ordinalWord(n);
      return `${ord} body block`;
    }
  }
  return parts.join(' > ');
}

function ordinalWord(n) {
  const words = ['zeroth','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth'];
  if (n >= 0 && n < words.length) return words[n];
  return `#${n}`;
}

// ---------- Content sanitization & extraction ----------

const BLOCKED_TAGS = new Set(['script', 'iframe', 'form', 'object', 'embed', 'meta', 'link', 'base']);

export function sanitizeHtml(html, options = {}) {
  // Sanitize an XHTML/HTML chapter for safe display in the reader.
  // - strip script/iframe/form/object/embed
  // - strip on* event handlers and javascript: URLs
  // - rewrite image src and CSS url() to blob URLs via the provided resolver
  // Returns { html, text }.
  const rewriteUrl = options.rewriteUrl || ((u) => u);
  const allowRemote = options.allowRemote || false;
  let out = String(html || '');

  // Remove blocked tags with content.
  for (const tag of BLOCKED_TAGS) {
    const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    out = out.replace(re, '');
    // self-closing / void
    const re2 = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    out = out.replace(re2, '');
  }

  // Remove inline event handlers (on...) and javascript: href/src.
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  out = out.replace(/\s+(href|src|xlink:href)\s*=\s*("|\')\s*javascript:[^"']*\2/gi, ' $1=$2#$2');

  // Rewrite src= and poster= and xlink:href= for images/media.
  out = out.replace(/\s(src|poster|xlink:href)\s*=\s*("([^"]*)"|'([^']*)')/gi, (m, attr, quoted, v1, v2) => {
    const val = v1 ?? v2 ?? '';
    if (!val || val.startsWith('data:') || val.startsWith('blob:')) return m;
    if (/^https?:/i.test(val) && !allowRemote) return ` ${attr}=${quoted[0]}${quoted[0]}`;
    const resolved = rewriteUrl(val);
    return ` ${attr}=${quoted[0]}${resolved}${quoted[0]}`;
  });

  // Rewrite CSS url(...) in style attributes and <style> blocks.
  out = out.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)'"]+))\s*\)/gi, (m, v1, v2, v3) => {
    const val = v1 ?? v2 ?? v3 ?? '';
    if (!val || val.startsWith('data:') || val.startsWith('blob:')) return m;
    if (/^https?:/i.test(val) && !allowRemote) return 'url("")';
    return `url("${rewriteUrl(val)}")`;
  });

  // Strip remote http(s) image sources if not allowed (already handled above, but be safe).
  return { html: out };
}

export function extractTextFromHtml(html) {
  let s = String(html || '');
  // Remove head/style/script blocks.
  s = s.replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, ' ');
  s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ');
  s = s.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ');
  // Block elements -> newlines.
  s = s.replace(/<\/(p|div|h[1-6]|li|blockquote|section|article|header|footer|tr|br)\s*>/gi, '\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  // Strip tags.
  s = s.replace(/<[^>]+>/g, ' ');
  // Decode common entities.
  s = s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)));
  // Collapse whitespace but preserve paragraph breaks.
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  s = s.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
  return s.trim();
}

export function extractBodyInnerHtml(html) {
  const s = String(html || '');
  const m = s.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
  return m ? m[1] : s;
}

export function extractTitleFromHtml(html) {
  const s = String(html || '');
  const m = s.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  if (m) return decodeXmlEntities(m[1].replace(/<[^>]+>/g, '').trim());
  const h = s.match(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]\s*>/i);
  if (h) return decodeXmlEntities(h[1].replace(/<[^>]+>/g, '').trim());
  return '';
}

// ---------- Main EPUB parser ----------

/**
 * Parse an EPUB file.
 * @param {ArrayBuffer|Uint8Array} input
 * @param {{ loadChapterText?: boolean }} options
 * @returns {Promise<object>}
 */
export async function parseEpub(input, options = {}) {
  const { entries, warnings } = await parseZip(input);
  const allWarnings = [...warnings];

  // Validate mimetype (warn, don't fail).
  const mimeWarnings = validateMimetype(entries);
  allWarnings.push(...mimeWarnings);

  // container.xml
  const containerBytes = entries.get('META-INF/container.xml');
  if (!containerBytes) throw new Error('EPUB: META-INF/container.xml not found');
  const containerXml = decodeUtf8(containerBytes);
  const opfPath = parseContainer(containerXml);

  // OPF
  const opfBytes = entries.get(opfPath);
  if (!opfBytes) throw new Error(`EPUB: OPF not found at ${opfPath}`);
  const opfXml = decodeUtf8(opfBytes);
  const opf = parseOpf(opfXml, opfPath);

  // TOC: prefer NAV (EPUB3), fall back to NCX.
  let toc = [];
  let tocSource = 'none';
  if (opf.navHref && entries.get(opf.navHref)) {
    try {
      const navXml = decodeUtf8(entries.get(opf.navHref));
      toc = parseNav(navXml, opf.navHref);
      tocSource = 'nav';
      // Normalize hrefs relative to nav file location.
      toc = normalizeTocHrefs(toc, opf.navHref);
    } catch (e) {
      allWarnings.push(`EPUB: NAV parse failed (${e.message}), falling back to NCX`);
      toc = [];
    }
  }
  if (toc.length === 0) {
    // Try NCX
    let ncxHref = null;
    if (opf.tocId && opf.manifestById[opf.tocId]) {
      ncxHref = opf.manifestById[opf.tocId].resolvedHref;
    } else {
      // Fallback: find any .ncx in manifest
      const ncxItem = opf.manifest.find((m) => m.mediaType === 'application/x-dtbncx+xml' || m.href.endsWith('.ncx'));
      if (ncxItem) ncxHref = ncxItem.resolvedHref;
    }
    if (ncxHref && entries.get(ncxHref)) {
      try {
        const ncxXml = decodeUtf8(entries.get(ncxHref));
        toc = parseNcx(ncxXml);
        tocSource = 'ncx';
        toc = normalizeTocHrefs(toc, ncxHref);
      } catch (e) {
        allWarnings.push(`EPUB: NCX parse failed (${e.message})`);
      }
    }
  }

  // Spine with resolved content.
  const spine = opf.spine.map((item, index) => {
    const entry = {
      index,
      idref: item.idref,
      href: item.href,
      mediaType: item.mediaType,
      linear: item.linear,
    };
    if (options.loadChapterText !== false) {
      const bytes = entries.get(item.href);
      if (bytes) {
        const raw = decodeUtf8(bytes);
        entry.rawHtml = raw;
        entry.bodyHtml = extractBodyInnerHtml(raw);
        entry.text = extractTextFromHtml(raw);
        entry.title = extractTitleFromHtml(raw) || tocTitleForHref(toc, item.href) || `Chapter ${index + 1}`;
      } else {
        entry.rawHtml = '';
        entry.bodyHtml = '';
        entry.text = '';
        entry.title = tocTitleForHref(toc, item.href) || `Chapter ${index + 1}`;
        allWarnings.push(`EPUB: spine item not found in archive: ${item.href}`);
      }
    }
    return entry;
  });

  // Extract cover image path (heuristic).
  const cover = findCover(opf, entries);

  return {
    metadata: opf.metadata,
    manifest: opf.manifest,
    spine,
    toc,
    tocSource,
    cover,
    opfPath,
    warnings: allWarnings,
    entriesCount: entries.size,
  };
}

function normalizeTocHrefs(items, basePath) {
  return items.map((item) => {
    const src = item.src || '';
    const fragmentIndex = src.indexOf('#');
    const pathPart = fragmentIndex === -1 ? src : src.slice(0, fragmentIndex);
    const frag = fragmentIndex === -1 ? '' : src.slice(fragmentIndex);
    const resolved = pathPart ? resolvePath(basePath, pathPart) + frag : src;
    return {
      label: item.label || '',
      src: resolved,
      children: normalizeTocHrefs(item.children || [], basePath),
    };
  });
}

function tocTitleForHref(toc, href) {
  const target = (href || '').split('#')[0];
  for (const item of toc) {
    const itemHref = (item.src || '').split('#')[0];
    if (itemHref === target) return item.label;
    const child = tocTitleForHref(item.children || [], href);
    if (child) return child;
  }
  return '';
}

function findCover(opf, entries) {
  // 1. manifest item with properties containing "cover-image"
  let coverItem = opf.manifest.find((m) => (m.properties || '').split(/\s+/).includes('cover-image'));
  // 2. meta name="cover" content="<id>"
  // (we didn't parse meta tags in detail; do a light scan)
  if (!coverItem) {
    coverItem = opf.manifest.find((m) => /cover/i.test(m.id) && /^image\//.test(m.mediaType));
  }
  if (!coverItem) return null;
  const bytes = entries.get(coverItem.resolvedHref);
  if (!bytes) return null;
  return {
    href: coverItem.resolvedHref,
    mediaType: coverItem.mediaType,
    bytes,
  };
}

/**
 * Build a blob-URL map for all image/media assets in the EPUB.
 * @param {Map<string, Uint8Array>} entries
 * @param {Array} manifest
 * @returns {Map<string, string>} path -> blob URL
 */
export function buildBlobUrlMap(entries, manifest) {
  const map = new Map();
  for (const item of manifest) {
    if (!/^image\//.test(item.mediaType) && !/^font\//.test(item.mediaType) && !/css/.test(item.mediaType)) continue;
    const bytes = entries.get(item.resolvedHref);
    if (!bytes) continue;
    const blob = new Blob([bytes], { type: item.mediaType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    map.set(item.resolvedHref, url);
  }
  return map;
}

/**
 * Convenience: parse + build blob URLs.
 */
export async function loadEpub(input, options = {}) {
  const { entries } = await parseZip(input);
  // Re-parse with the entries we already have? Easier to just parseEpub once.
  // But parseEpub calls parseZip again. For simplicity, call parseEpub and rebuild blobs.
  // (Small files; not a perf issue.)
  const book = await parseEpub(input, options);
  const blobMap = buildBlobUrlMap(entries, book.manifest);
  return { ...book, blobMap, entries };
}
