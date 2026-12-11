/**
 * vault.js — IndexedDB vault for FolioTide.
 *
 * Exactly 5 stores:
 *   books       (key: id)
 *   annotations (key: id)
 *   sessions    (key: id)
 *   outbox      (key: seq, autoIncrement)
 *   settings    (key: key)
 */

import { createHlc, createNodeId, tick, lwwSet, lwwValue, compareHlc } from './crdt.js';

export const DB_NAME = 'foliotide-vault';
export const DB_VERSION = 1;

export const STORES = Object.freeze({
  BOOKS: 'books',
  ANNOTATIONS: 'annotations',
  SESSIONS: 'sessions',
  OUTBOX: 'outbox',
  SETTINGS: 'settings',
});

let dbPromise = null;
let localHlc = null;
let nodeId = null;

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction error'));
  });
}

function deproxy(value, seen = new WeakMap()) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof value === 'function') return undefined;
  if (seen.has(value)) return seen.get(value);
  // Preserve built-in types that IndexedDB can clone.
  if (value instanceof Blob || value instanceof File || value instanceof ArrayBuffer || value instanceof Date || value instanceof RegExp) return value;
  if (ArrayBuffer.isView(value)) return value;
  if (value instanceof Map) {
    const out = new Map();
    seen.set(value, out);
    for (const [k, v] of value) out.set(deproxy(k, seen), deproxy(v, seen));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(value, out);
    for (const v of value) out.add(deproxy(v, seen));
    return out;
  }
  if (Array.isArray(value)) {
    const out = [];
    seen.set(value, out);
    for (let i = 0; i < value.length; i++) out.push(deproxy(value[i], seen));
    return out;
  }
  // Plain object or Vue Proxy: copy own enumerable string keys to a plain object.
  const out = {};
  seen.set(value, out);
  for (const key of Object.keys(value)) {
    const v = deproxy(value[key], seen);
    if (v !== undefined || Object.prototype.hasOwnProperty.call(value, key)) out[key] = v;
  }
  return out;
}

function toStorable(value) {
  // Vue reactive() wraps objects in Proxies; IndexedDB structured clone can reject them.
  // structuredClone deep-copies and preserves Blobs/ArrayBuffers/Dates/etc.
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch (_) {
      // Fall back to manual deproxy/clone (handles Vue Proxy wrappers).
    }
  }
  return deproxy(value);
}

export function openVault() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains(STORES.BOOKS)) {
        const books = db.createObjectStore(STORES.BOOKS, { keyPath: 'id' });
        books.createIndex('by_lastOpened', 'lastOpenedWall', { unique: false });
        books.createIndex('by_title', 'title', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.ANNOTATIONS)) {
        const ann = db.createObjectStore(STORES.ANNOTATIONS, { keyPath: 'id' });
        ann.createIndex('by_book', 'bookId', { unique: false });
        ann.createIndex('by_book_type', ['bookId', 'type'], { unique: false });
        ann.createIndex('by_createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.SESSIONS)) {
        const sessions = db.createObjectStore(STORES.SESSIONS, { keyPath: 'id' });
        sessions.createIndex('by_book', 'bookId', { unique: false });
        sessions.createIndex('by_startedAt', 'startedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.OUTBOX)) {
        const outbox = db.createObjectStore(STORES.OUTBOX, { keyPath: 'seq', autoIncrement: true });
        outbox.createIndex('by_nextAttemptAt', 'nextAttemptAt', { unique: false });
        outbox.createIndex('by_kind', 'kind', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
        db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
  return dbPromise;
}

async function getDb() {
  return openVault();
}

export async function getStore(storeName, mode = 'readonly') {
  const db = await getDb();
  const tx = db.transaction(storeName, mode);
  const store = tx.objectStore(storeName);
  return { tx, store, done: txDone(tx) };
}

export async function getAll(storeName) {
  const db = await getDb();
  const tx = db.transaction(storeName, 'readonly');
  const store = tx.objectStore(storeName);
  const result = await reqToPromise(store.getAll());
  await txDone(tx);
  return result;
}

export async function getOne(storeName, key) {
  const db = await getDb();
  const tx = db.transaction(storeName, 'readonly');
  const store = tx.objectStore(storeName);
  const result = await reqToPromise(store.get(key));
  await txDone(tx);
  return result ?? null;
}

export async function putOne(storeName, value) {
  const db = await getDb();
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  const safe = toStorable(value);
  await reqToPromise(store.put(safe));
  await txDone(tx);
  return value;
}

export async function deleteOne(storeName, key) {
  const db = await getDb();
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  await reqToPromise(store.delete(key));
  await txDone(tx);
}

export async function clearStore(storeName) {
  const db = await getDb();
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  await reqToPromise(store.clear());
  await txDone(tx);
}

// ---------- Settings ----------

export async function getSetting(key, fallback = null) {
  const row = await getOne(STORES.SETTINGS, key);
  if (!row) return fallback;
  return row.value;
}

export async function setSetting(key, value) {
  return putOne(STORES.SETTINGS, { key, value });
}

export async function getAllSettings() {
  const rows = await getAll(STORES.SETTINGS);
  const out = {};
  for (const row of rows) out[row.key] = row.value;
  return out;
}

// ---------- HLC node persistence ----------

export async function ensureNodeId() {
  if (nodeId) return nodeId;
  const existing = await getSetting('nodeId', null);
  if (existing) {
    nodeId = existing;
  } else {
    nodeId = createNodeId();
    await setSetting('nodeId', nodeId);
  }
  return nodeId;
}

export async function ensureHlc() {
  if (localHlc) return localHlc;
  const nid = await ensureNodeId();
  const stored = await getSetting('hlc', null);
  if (stored && stored.node === nid) {
    localHlc = stored;
  } else {
    localHlc = createHlc(nid);
    await setSetting('hlc', localHlc);
  }
  return localHlc;
}

export async function nextHlc() {
  const hlc = await ensureHlc();
  localHlc = tick(hlc);
  await setSetting('hlc', localHlc);
  return { ...localHlc };
}

export function getLocalHlcState() {
  return localHlc ? { ...localHlc } : null;
}

// ---------- Books ----------

export async function getAllBooks() {
  const books = await getAll(STORES.BOOKS);
  // Sort by lastOpened desc (by wall), then title.
  return books.sort((a, b) => {
    const aw = a.progress?.lastOpened?.hlc?.wall || 0;
    const bw = b.progress?.lastOpened?.hlc?.wall || 0;
    if (bw !== aw) return bw - aw;
    return String(a.title || '').localeCompare(String(b.title || ''));
  });
}

export async function getBook(id) {
  return getOne(STORES.BOOKS, id);
}

export async function putBook(book) {
  return putOne(STORES.BOOKS, book);
}

export async function deleteBook(id) {
  await deleteOne(STORES.BOOKS, id);
  // Also delete annotations and sessions for this book.
  const anns = await getAnnotationsForBook(id);
  for (const a of anns) await deleteOne(STORES.ANNOTATIONS, a.id);
  const sessions = await getSessionsForBook(id);
  for (const s of sessions) await deleteOne(STORES.SESSIONS, s.id);
}

/**
 * Update book progress fields as LWW registers.
 * @param {string} bookId
 * @param {{ cfi?: string|null, percent?: number|null, lastOpened?: number|null }} fields
 */
export async function updateBookProgress(bookId, fields) {
  const book = await getBook(bookId);
  if (!book) throw new Error(`Book not found: ${bookId}`);
  const hlc = await nextHlc();
  book.progress = book.progress || {};
  if ('cfi' in fields) book.progress.cfi = { value: fields.cfi, hlc: { ...hlc } };
  if ('percent' in fields) book.progress.percent = { value: fields.percent, hlc: { ...hlc } };
  if ('lastOpened' in fields) book.progress.lastOpened = { value: fields.lastOpened, hlc: { ...hlc } };
  if ('chapterIndex' in fields) book.progress.chapterIndex = { value: fields.chapterIndex, hlc: { ...hlc } };
  if ('scrollRatio' in fields) book.progress.scrollRatio = { value: fields.scrollRatio, hlc: { ...hlc } };
  if ('pageIndex' in fields) book.progress.pageIndex = { value: fields.pageIndex, hlc: { ...hlc } };
  book.lastOpenedWall = hlc.wall;
  book.updatedAt = Date.now();
  await putBook(book);
  return book;
}

// ---------- Annotations ----------

export async function getAnnotationsForBook(bookId) {
  const db = await getDb();
  const tx = db.transaction(STORES.ANNOTATIONS, 'readonly');
  const store = tx.objectStore(STORES.ANNOTATIONS);
  const idx = store.index('by_book');
  const rows = await reqToPromise(idx.getAll(bookId));
  await txDone(tx);
  return rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function getAnnotation(id) {
  return getOne(STORES.ANNOTATIONS, id);
}

export async function putAnnotation(annotation) {
  return putOne(STORES.ANNOTATIONS, annotation);
}

export async function deleteAnnotation(id) {
  return deleteOne(STORES.ANNOTATIONS, id);
}

/**
 * Create a new annotation record.
 */
export async function createAnnotation({ bookId, type, cfi, quoteText, note, color, chapterHref, chapterTitle }) {
  const hlc = await nextHlc();
  const id = `ann_${hlc.wall.toString(36)}_${hlc.logical.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  const ann = {
    id,
    bookId,
    type, // 'highlight' | 'note' | 'bookmark'
    cfi: cfi || '',
    quoteText: quoteText || '',
    note: note || '',
    color: color || 'gold',
    chapterHref: chapterHref || '',
    chapterTitle: chapterTitle || '',
    createdAt: now,
    updatedAt: now,
    // LWW fields
    fields: {
      quoteText: { value: quoteText || '', hlc: { ...hlc } },
      note: { value: note || '', hlc: { ...hlc } },
      color: { value: color || 'gold', hlc: { ...hlc } },
      cfi: { value: cfi || '', hlc: { ...hlc } },
    },
  };
  await putAnnotation(ann);
  return ann;
}

export async function updateAnnotationFields(id, patch) {
  const ann = await getAnnotation(id);
  if (!ann) throw new Error(`Annotation not found: ${id}`);
  const hlc = await nextHlc();
  ann.fields = ann.fields || {};
  for (const [k, v] of Object.entries(patch)) {
    ann.fields[k] = { value: v, hlc: { ...hlc } };
    if (k in ann) ann[k] = v;
  }
  ann.updatedAt = Date.now();
  await putAnnotation(ann);
  return ann;
}

// ---------- Sessions ----------

export async function getSessionsForBook(bookId) {
  const db = await getDb();
  const tx = db.transaction(STORES.SESSIONS, 'readonly');
  const store = tx.objectStore(STORES.SESSIONS);
  const idx = store.index('by_book');
  const rows = await reqToPromise(idx.getAll(bookId));
  await txDone(tx);
  return rows.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
}

export async function getAllSessions() {
  const rows = await getAll(STORES.SESSIONS);
  return rows.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
}

export async function putSession(session) {
  return putOne(STORES.SESSIONS, session);
}

export async function createSession({ bookId }) {
  const hlc = await nextHlc();
  const id = `ses_${hlc.wall.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const session = {
    id,
    bookId,
    startedAt: Date.now(),
    endedAt: null,
    wordsRead: 0,
    buckets: [], // 5-min bucket WPM values
    currentBucketWords: 0,
    currentBucketStart: Date.now(),
  };
  await putSession(session);
  return session;
}

// ---------- Outbox ----------

export async function enqueueOutbox(item) {
  const db = await getDb();
  const tx = db.transaction(STORES.OUTBOX, 'readwrite');
  const store = tx.objectStore(STORES.OUTBOX);
  const row = {
    kind: item.kind || 'sync',
    payload: item.payload || null,
    retryCount: 0,
    nextAttemptAt: Date.now(),
    createdAt: Date.now(),
    status: 'pending',
  };
  const safeRow = toStorable(row);
  const seq = await reqToPromise(store.add(safeRow));
  await txDone(tx);
  return { ...safeRow, seq };
}

export async function getOutboxItems() {
  return getAll(STORES.OUTBOX);
}

export async function updateOutboxItem(item) {
  return putOne(STORES.OUTBOX, item);
}

export async function deleteOutboxItem(seq) {
  return deleteOne(STORES.OUTBOX, seq);
}

export async function getOutboxDepth() {
  const items = await getOutboxItems();
  return items.filter((i) => i.status !== 'done').length;
}

// ---------- Export helpers ----------

export function annotationsToJson(book, annotations) {
  return {
    format: 'foliotide-annotations-v1',
    exportedAt: new Date().toISOString(),
    book: {
      id: book.id,
      title: book.title,
      author: book.author,
      licence: book.licence,
    },
    annotations: annotations.map((a) => ({
      id: a.id,
      type: a.type,
      cfi: a.cfi,
      quoteText: a.quoteText,
      note: a.note,
      color: a.color,
      chapterHref: a.chapterHref,
      chapterTitle: a.chapterTitle,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    })),
  };
}

export function annotationsToMarkdown(book, annotations) {
  const lines = [];
  lines.push(`# Annotations — ${book.title || 'Untitled'}`);
  if (book.author) lines.push(`*by ${book.author}*`);
  lines.push('');
  lines.push(`Exported: ${new Date().toISOString()}`);
  lines.push(`Licence: ${book.licence || 'Unknown'}`);
  lines.push('');
  const highlights = annotations.filter((a) => a.type === 'highlight' || a.type === 'note');
  const bookmarks = annotations.filter((a) => a.type === 'bookmark');

  if (highlights.length > 0) {
    lines.push('## Highlights & Notes');
    lines.push('');
    for (const a of highlights) {
      lines.push(`> ${a.quoteText || '(no quote)'}`);
      lines.push('');
      lines.push(`- **Type:** ${a.type}`);
      if (a.color) lines.push(`- **Color:** ${a.color}`);
      if (a.chapterTitle) lines.push(`- **Chapter:** ${a.chapterTitle}`);
      if (a.cfi) lines.push(`- **CFI:** \`${a.cfi}\``);
      if (a.note) lines.push(`- **Note:** ${a.note}`);
      lines.push('');
    }
  }

  if (bookmarks.length > 0) {
    lines.push('## Bookmarks');
    lines.push('');
    for (const a of bookmarks) {
      lines.push(`- ${a.chapterTitle || a.chapterHref || 'Bookmark'} — \`${a.cfi}\`${a.note ? ` — ${a.note}` : ''}`);
    }
    lines.push('');
  }

  if (highlights.length === 0 && bookmarks.length === 0) {
    lines.push('_No annotations yet._');
    lines.push('');
  }

  return lines.join('\n');
}
