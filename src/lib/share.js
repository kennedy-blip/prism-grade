/**
 * FOLIO-TIDE://v1: share codes.
 *
 * Annotation packs (highlights + notes + CFI anchors) and shelf bundles
 * as base64url JSON + QR.
 */

import { qrToSvg, qrToDataUrl } from './qr.js';

export const FOLIO_TIDE_PREFIX = 'FOLIO-TIDE://v1:';

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const b64 = btoa(binary);
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64url) {
  let b64 = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeSharePayload(payload) {
  const json = JSON.stringify(payload);
  return FOLIO_TIDE_PREFIX + toBase64Url(json);
}

export function decodeShareCode(code) {
  const raw = String(code || '').trim();
  if (!raw.startsWith(FOLIO_TIDE_PREFIX)) {
    throw new Error('Invalid FOLIO-TIDE code (expected FOLIO-TIDE://v1:)');
  }
  const b64 = raw.slice(FOLIO_TIDE_PREFIX.length);
  const json = fromBase64Url(b64);
  const payload = JSON.parse(json);
  return { raw: json, payload };
}

/**
 * Build an annotation pack payload.
 */
export function buildAnnotationPack({ book, annotations }) {
  return {
    v: 1,
    type: 'annotation-pack',
    exportedAt: new Date().toISOString(),
    book: {
      title: book.title || '',
      author: book.author || '',
      licence: book.licence || '',
      id: book.id || '',
    },
    annotations: (annotations || []).map((a) => ({
      t: a.type,          // type
      c: a.cfi,           // cfi
      q: a.quoteText || '', // quote
      n: a.note || '',      // note
      k: a.color || 'gold', // color
      ch: a.chapterTitle || '',
      href: a.chapterHref || '',
      ca: a.createdAt || null,
    })),
  };
}

/**
 * Build a shelf bundle payload.
 */
export function buildShelfBundle({ shelfName, books }) {
  return {
    v: 1,
    type: 'shelf-bundle',
    exportedAt: new Date().toISOString(),
    shelf: shelfName || 'Shelf',
    books: (books || []).map((b) => ({
      title: b.title || '',
      author: b.author || '',
      licence: b.licence || '',
      id: b.id || '',
    })),
  };
}

export function makeShareCode(payload) {
  return encodeSharePayload(payload);
}

export function makeShareQrSvg(code, options = {}) {
  try {
    return { ok: true, svg: qrToSvg(code, { cellSize: 3, margin: 4, fg: '#1a1816', bg: '#ffffff', ...options }) };
  } catch (e) {
    return { ok: false, error: e?.message || String(e), svg: null };
  }
}

export function makeShareQrDataUrl(code, options = {}) {
  try {
    return { ok: true, url: qrToDataUrl(code, options) };
  } catch (e) {
    return { ok: false, error: e?.message || String(e), url: null };
  }
}
