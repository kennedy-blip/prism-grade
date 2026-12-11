<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch, nextTick, provide } from 'vue';

import LibraryGrid from './components/LibraryGrid.vue';
import BookSheet from './components/BookSheet.vue';
import ReaderView from './components/ReaderView.vue';
import TOCDrawer from './components/TOCDrawer.vue';
import SearchDrawer from './components/SearchDrawer.vue';
import SprintReader from './components/SprintReader.vue';
import FocusReader from './components/FocusReader.vue';
import PaceLineDrawer from './components/PaceLineDrawer.vue';
import QuoteCardStudio from './components/QuoteCardStudio.vue';
import Gatekeeper from './components/Gatekeeper.vue';
import AdminInspector from './components/AdminInspector.vue';
import DownloadHub from './components/DownloadHub.vue';
import GooeyDock from './components/GooeyDock.vue';
import IntroOverlay from './components/IntroOverlay.vue';
import PhoneFrame from './components/PhoneFrame.vue';
import ToastStack from './components/ToastStack.vue';
import SettingsDrawer from './components/SettingsDrawer.vue';
import AnnotationPanel from './components/AnnotationPanel.vue';

import tideFrag from './shaders/tide-underlay.frag?raw';
import focusFrag from './shaders/focus-vignette.frag?raw';

import { parseEpub, parseZip, generateCfi, parseCfi, roundTripCfi, resolveCfi, sanitizeHtml, extractTextFromHtml, resolvePath } from './engines/epubParse.js';
import { paginate, advChecksum, ADV, GOLDEN_LAYOUT_CONFIG } from './engines/paginate.js';
import { rsvpGoldenRows, GOLDEN_RSVP_SENTENCE, GOLDEN_RSVP_WPM } from './engines/rsvp.js';
import { paceGolden, paceReport, formatMinutes } from './engines/paceStats.js';
import { searchBook, searchGolden } from './engines/searchBook.js';

import {
  openVault, getAllBooks, getBook, putBook, deleteBook, updateBookProgress,
  getAnnotationsForBook, createAnnotation, deleteAnnotation, updateAnnotationFields,
  getAllSessions, putSession, createSession,
  getSetting, setSetting, getAllSettings,
  ensureNodeId, ensureHlc, nextHlc, getOutboxDepth,
  annotationsToJson, annotationsToMarkdown,
} from './db/vault.js';
import { processOutbox, outboxDepth } from './db/syncQueue.js';
import { decodeShareCode, buildAnnotationPack, buildShelfBundle, makeShareCode, makeShareQrSvg } from './lib/share.js';
import { uid, clamp, debounce, formatPercent, readFileAsArrayBuffer, downloadBlob, downloadText, coverGradient, isTypingTarget, truncate, sleep } from './lib/utils.js';

const APP_VERSION = '1.0.0-build.58';
const PACKAGE_ID = 'com.foliotide.app';

/* ---------- State ---------- */
const state = reactive({
  ready: false,
  booting: true,
  introVisible: true,
  introDone: false,

  appTheme: 'obsidian',      // obsidian | daylight | nightlamp | eco
  pageTheme: 'paper',        // paper | sepia | midnight | slate
  rbac: 'Professional',      // Standard | Professional | Admin
  assist: 'Professional',    // Guided | Professional | Deep-Read
  viewMode: 'desktop',       // desktop | phone

  route: 'library',          // library | reader | sprint | focus
  drawer: null,              // toc | search | pace | quote | book | settings | annotations
  modal: null,               // admin | download | gatekeeper | share
  sharePreviewTitle: '',
  sharePreviewCode: '',
  sharePreviewQr: '',

  books: [],
  catalogSources: [],        // free/legal source links from books/manifest.json
  catalogImportingKey: '',
  activeBookId: null,        // book currently open in reader
  activeBook: null,          // parsed runtime book { ...meta, chapters, toc, spine, blobUrlMap }
  activeChapterIndex: 0,
  activeCfi: null,
  activePercent: 0,
  restoreWithinChapter: 0,

  // reader prefs
  readerMode: 'paged',       // paged | scroll
  fontSize: 18,
  lineHeight: 1.75,
  fontFamily: 'serif',       // serif | sans | mono
  pageMargin: 56,
  publisherStyles: false,

  // library
  libraryQuery: '',
  libraryShelf: 'all',
  librarySort: 'recent',

  // search
  searchQuery: '',
  searchResults: [],
  searchBusy: false,

  // annotations
  annotations: [],
  selectedAnnotationId: null,

  // sprint
  sprint: {
    playing: false,
    wpm: 300,
    words: [],
    index: 0,
    chapterIndex: 0,
    contextBefore: '',
    contextAfter: '',
  },

  highlightColor: 'gold',

  // focus
  focus: {
    sentences: [],
    index: 0,
    chapterIndex: 0,
  },

  // pace
  sessions: [],
  dailyGoalMinutes: 30,
  currentSession: null,

  // permissions
  permissions: {
    notifications: { status: 'unknown', note: 'Not requested yet' },
    gyroscope: { status: 'unknown', note: 'Not requested yet' },
    gamepad: { status: 'unknown', note: 'No gamepad detected' },
    haptics: { status: navigator.vibrate ? 'unknown' : 'restricted', note: navigator.vibrate ? 'Not requested yet' : 'Vibration API not available' },
    microphone: { status: 'unknown', note: 'Optional — not requested' },
    camera: { status: 'unknown', note: 'Optional — not requested' },
    persistentStorage: { status: 'unknown', note: 'Not requested yet' },
  },

  // telemetry / misc
  toasts: [],
  lastWpm: 0,
  currentWpm: 0,
  gamepadConnected: false,
  importBusy: false,
  outboxDepth: 0,
});

provide('appState', state);

/* ---------- Derived ---------- */
const activeBookMeta = computed(() => state.books.find((b) => b.id === state.activeBookId) || null);
const continueBook = computed(() => {
  if (state.books.length === 0) return null;
  const sorted = [...state.books].sort((a, b) => {
    const aw = a.progress?.lastOpened?.hlc?.wall || 0;
    const bw = b.progress?.lastOpened?.hlc?.wall || 0;
    return bw - aw;
  });
  return sorted[0];
});
const filteredBooks = computed(() => {
  let list = [...state.books];
  const q = state.libraryQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((b) => {
      return String(b.title || '').toLowerCase().includes(q)
        || String(b.author || '').toLowerCase().includes(q)
        || String(b.licence || '').toLowerCase().includes(q)
        || (Array.isArray(b.shelves) && b.shelves.some((s) => s.toLowerCase().includes(q)));
    });
  }
  if (state.libraryShelf !== 'all') {
    if (state.libraryShelf === 'public-domain') {
      list = list.filter((b) => /public domain/i.test(b.licence || '') || (Array.isArray(b.shelves) && b.shelves.includes('public-domain')));
    } else {
      list = list.filter((b) => Array.isArray(b.shelves) && b.shelves.includes(state.libraryShelf));
    }
  }
  switch (state.librarySort) {
    case 'title':
      list.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
      break;
    case 'author':
      list.sort((a, b) => String(a.author || '').localeCompare(String(b.author || '')));
      break;
    case 'progress':
      list.sort((a, b) => (b.progress?.percent?.value || 0) - (a.progress?.percent?.value || 0));
      break;
    case 'recent':
    default:
      list.sort((a, b) => (b.progress?.lastOpened?.hlc?.wall || 0) - (a.progress?.lastOpened?.hlc?.wall || 0));
      break;
  }
  return list;
});
const shelves = computed(() => {
  const set = new Set();
  for (const b of state.books) {
    for (const s of (b.shelves || [])) set.add(s);
  }
  return Array.from(set).sort();
});
const isAdmin = computed(() => state.rbac === 'Admin');
const isPro = computed(() => state.rbac === 'Pro' || state.rbac === 'Admin');
const canSprint = computed(() => isPro.value);
const canFocus = computed(() => isPro.value);
const canPace = computed(() => isPro.value);

const depthPushed = computed(() => !!state.drawer || !!state.modal);

/* ---------- Toasts ---------- */
function toast(message, kind = 'info', ms = 2600) {
  const id = uid('toast');
  state.toasts.push({ id, message, kind });
  setTimeout(() => {
    state.toasts = state.toasts.filter((t) => t.id !== id);
  }, ms);
}

/* ---------- Theme ---------- */
function applyTheme() {
  document.documentElement.setAttribute('data-app-theme', state.appTheme);
  document.documentElement.setAttribute('data-page-theme', state.pageTheme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const colors = { obsidian: '#141210', daylight: '#f5f2ec', nightlamp: '#140c08', eco: '#1a1918' };
    meta.setAttribute('content', colors[state.appTheme] || '#141210');
  }
}
watch(() => state.appTheme, () => { applyTheme(); persistSettings(); });
watch(() => state.pageTheme, () => { applyTheme(); persistSettings(); });

function cycleAppTheme() {
  const order = ['obsidian', 'daylight', 'nightlamp', 'eco'];
  const idx = order.indexOf(state.appTheme);
  state.appTheme = order[(idx + 1) % order.length];
  toast(`Theme: ${themeLabel(state.appTheme)}`);
}
function themeLabel(t) {
  return ({ obsidian: 'Dark Obsidian', daylight: 'Daylight Frost', nightlamp: 'Night Lamp', eco: 'Eco-Glass / Low-GPU' })[t] || t;
}

/* ---------- Settings ---------- */
async function persistSettings() {
  try {
    await setSetting('appTheme', state.appTheme);
    await setSetting('pageTheme', state.pageTheme);
    await setSetting('rbac', state.rbac);
    await setSetting('assist', state.assist);
    await setSetting('readerMode', state.readerMode);
    await setSetting('fontSize', state.fontSize);
    await setSetting('lineHeight', state.lineHeight);
    await setSetting('fontFamily', state.fontFamily);
    await setSetting('pageMargin', state.pageMargin);
    await setSetting('publisherStyles', state.publisherStyles);
    await setSetting('dailyGoalMinutes', state.dailyGoalMinutes);
    await setSetting('sprintWpm', state.sprint.wpm);
    await setSetting('highlightColor', state.highlightColor);
  } catch (e) {
    // non-fatal
  }
}

async function loadSettings() {
  try {
    const s = await getAllSettings();
    if (s.appTheme) state.appTheme = s.appTheme;
    if (s.pageTheme) state.pageTheme = s.pageTheme;
    if (s.rbac) state.rbac = s.rbac;
    if (s.assist) state.assist = s.assist;
    if (s.readerMode) state.readerMode = s.readerMode;
    if (typeof s.fontSize === 'number') state.fontSize = s.fontSize;
    if (typeof s.lineHeight === 'number') state.lineHeight = s.lineHeight;
    if (s.fontFamily) state.fontFamily = s.fontFamily;
    if (typeof s.pageMargin === 'number') state.pageMargin = s.pageMargin;
    if (typeof s.publisherStyles === 'boolean') state.publisherStyles = s.publisherStyles;
    if (typeof s.dailyGoalMinutes === 'number') state.dailyGoalMinutes = s.dailyGoalMinutes;
    if (typeof s.sprintWpm === 'number') state.sprint.wpm = s.sprintWpm;
    if (typeof s.highlightColor === 'string') state.highlightColor = s.highlightColor;
  } catch (e) {
    // ignore
  }
}

/* ---------- Boot & bundled books ---------- */
async function loadCatalogSources() {
  try {
    const res = await fetch('/books/manifest.json');
    if (!res.ok) return;
    const manifest = await res.json();
    state.catalogSources = Array.isArray(manifest.sources) ? manifest.sources : [];
  } catch (e) {
    // Non-fatal: the shelf still works without source cards.
    console.warn('Could not load catalog sources', e);
  }
}

async function boot() {
  try {
    await openVault();
    await ensureNodeId();
    await ensureHlc();
    await loadSettings();
    applyTheme();
    await loadBooks();
    // Import any bundled books that are missing (safe for upgrades).
    await importBundledBooks();
    await loadBooks();
    await loadCatalogSources();
    state.sessions = await getAllSessions();
    state.outboxDepth = await outboxDepth().catch(() => 0);
    state.ready = true;
  } catch (e) {
    console.error('Boot error', e);
    toast('Boot error: ' + (e?.message || String(e)), 'error', 5000);
  } finally {
    state.booting = false;
  }
}

async function loadBooks() {
  state.books = await getAllBooks();
}

async function importBundledBooks() {
  try {
    const res = await fetch('/books/manifest.json');
    if (!res.ok) throw new Error('manifest fetch failed');
    const manifest = await res.json();
    const items = manifest.books || [];
    state.catalogSources = Array.isArray(manifest.sources) ? manifest.sources : [];
    const existing = new Set((state.books || []).map((b) => b.id));
    let importedCount = 0;
    for (const item of items) {
      try {
        if (existing.has(item.id)) {
          // Backfill shelf tag for previously-imported bundled books (non-destructive).
          const existingBook = (state.books || []).find((b) => b.id === item.id);
          if (existingBook && item.bundled !== false) {
            const shelves = Array.isArray(existingBook.shelves) ? existingBook.shelves : [];
            if (!shelves.includes('Free classics')) {
              existingBook.shelves = [...shelves, 'Free classics'];
              await putBook(existingBook);
            }
          }
          continue;
        }
        const r = await fetch(item.file);
        if (!r.ok) throw new Error(`fetch failed: ${item.file}`);
        const buf = await r.arrayBuffer();
        const parsed = await parseEpub(buf);
        const book = makeBookRecordFromParsed(parsed, buf, {
          id: item.id,
          licence: item.licence,
          sampler: !!item.sampler,
          bundled: true,
          description: item.description || '',
          shelves: ['Free classics'],
        });
        // Seed Alice as the "continue reading" book so the 10-second rule lands on first open.
        if (item.id === 'bundled-alice') {
          book.progress.percent = { value: 0.12, hlc: { wall: Date.now(), logical: 0, node: 'seed' } };
          book.progress.lastOpened = { value: Date.now(), hlc: { wall: Date.now(), logical: 1, node: 'seed' } };
          book.lastOpenedWall = Date.now();
        } else {
          // Keep bundled books discoverable but below recently-read user books.
          book.lastOpenedWall = 0;
        }
        await putBook(book);
        existing.add(item.id);
        importedCount++;
      } catch (e) {
        console.warn('Bundled import failed', item.file, e);
      }
    }
    if (importedCount > 0) {
      console.info(`[FolioTide] Imported ${importedCount} bundled book(s).`);
    }
  } catch (e) {
    console.warn('Could not import bundled books', e);
  }
}

function makeBookRecordFromParsed(parsed, arrayBuffer, overrides = {}) {
  const id = overrides.id || uid('book');
  const title = parsed.metadata.title || overrides.title || 'Untitled';
  const author = parsed.metadata.creator || overrides.author || 'Unknown author';
  const now = Date.now();
  const cover = extractCoverDataUrl(parsed);
  return {
    id,
    title,
    author,
    language: parsed.metadata.language || 'en',
    identifier: parsed.metadata.identifier || '',
    licence: overrides.licence || 'Imported EPUB',
    sampler: !!overrides.sampler,
    bundled: !!overrides.bundled,
    description: overrides.description || '',
    epubBlob: new Blob([arrayBuffer], { type: 'application/epub+zip' }),
    coverDataUrl: cover,
    shelves: Array.isArray(overrides.shelves) ? overrides.shelves : [],
    spine: parsed.spine.map((s) => ({ index: s.index, idref: s.idref, href: s.href, linear: s.linear, title: s.title })),
    toc: parsed.toc,
    tocSource: parsed.tocSource,
    progress: {
      cfi: { value: null, hlc: { wall: 0, logical: 0, node: '' } },
      percent: { value: 0, hlc: { wall: 0, logical: 0, node: '' } },
      lastOpened: { value: null, hlc: { wall: 0, logical: 0, node: '' } },
    },
    createdAt: now,
    updatedAt: now,
    lastOpenedWall: 0,
  };
}

function extractCoverDataUrl(parsed) {
  try {
    const cover = parsed.cover;
    if (!cover || !cover.bytes) return null;
    const bytes = cover.bytes;
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.slice(i, i + chunk));
    }
    const b64 = btoa(binary);
    return `data:${cover.mediaType || 'image/jpeg'};base64,${b64}`;
  } catch {
    return null;
  }
}

/* ---------- Import ---------- */
async function importEpubFile(file) {
  state.importBusy = true;
  try {
    const buf = await readFileAsArrayBuffer(file);
    const parsed = await parseEpub(buf);
    const book = makeBookRecordFromParsed(parsed, buf, {
      id: uid('book'),
      licence: 'Imported EPUB (user file)',
      bundled: false,
    });
    await putBook(book);
    await loadBooks();
    toast(`Imported “${book.title}”`);
    return book;
  } catch (e) {
    console.error(e);
    toast('Import failed: ' + (e?.message || String(e)), 'error', 4000);
    return null;
  } finally {
    state.importBusy = false;
  }
}

async function handleFileInputChange(event) {
  const files = Array.from(event.target?.files || []);
  for (const f of files) {
    await importEpubFile(f);
  }
  if (event.target) event.target.value = '';
}

async function handleDrop(event) {
  event.preventDefault();
  event.currentTarget?.classList.remove('dragover');
  const files = Array.from(event.dataTransfer?.files || []).filter((f) => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip');
  if (files.length === 0) {
    toast('Drop an .epub file to import it.', 'error');
    return;
  }
  for (const f of files) {
    await importEpubFile(f);
  }
}
function handleDragOver(event) {
  event.preventDefault();
  event.currentTarget?.classList.add('dragover');
}
function handleDragLeave(event) {
  event.currentTarget?.classList.remove('dragover');
}

function catalogImportKey(payload) {
  if (!payload) return '';
  if (payload.source === 'archive' && payload.ia) return `ia:${payload.ia}`;
  if (payload.source === 'gutenberg' && payload.id) return `gutenberg:${payload.id}`;
  if (payload.url) return `url:${payload.url}`;
  return payload.key || payload.title || 'catalog';
}

function makeCatalogBookId(payload) {
  if (payload?.source === 'archive' && payload.ia) return `catalog-ia-${String(payload.ia).replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80)}`;
  if (payload?.source === 'gutenberg' && payload.id) return `catalog-gutenberg-${String(payload.id).replace(/[^0-9]+/g, '').slice(0, 12)}`;
  if (payload?.url) {
    // stable-ish id from URL
    let hash = 0;
    const s = String(payload.url);
    for (let i = 0; i < s.length; i++) hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
    return `catalog-url-${Math.abs(hash)}`;
  }
  return uid('book');
}

async function fetchCatalogEpub(payload) {
  const params = new URLSearchParams();
  if (payload?.source === 'archive' && payload.ia) {
    params.set('source', 'archive');
    params.set('ia', payload.ia);
  } else if (payload?.source === 'gutenberg' && payload.id) {
    params.set('source', 'gutenberg');
    params.set('id', String(payload.id));
  } else if (payload?.url) {
    params.set('url', payload.url);
  } else {
    throw new Error('No book source was provided.');
  }
  const res = await fetch(`/api/fetch-book?${params.toString()}`, { method: 'GET' });
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok) {
    let msg = `Fetch failed (${res.status})`;
    try {
      if (ct.includes('application/json')) {
        const j = await res.json();
        if (j && j.error) msg = j.error;
      } else {
        const t = await res.text();
        if (t && t.length < 300) msg = t;
      }
    } catch {}
    throw new Error(msg);
  }
  // Guard: if we accidentally got HTML (SPA fallback) treat as error.
  if (ct.includes('text/html')) {
    throw new Error('The book fetch service is not available here. Try deploying the latest version, or import an EPUB file directly.');
  }
  const buf = await res.arrayBuffer();
  if (!buf || buf.byteLength < 100) throw new Error('Downloaded file was empty.');
  return buf;
}

async function importCatalogBook(payload) {
  const key = catalogImportKey(payload);
  if (state.catalogImportingKey) return;
  state.catalogImportingKey = key;
  try {
    const bookId = makeCatalogBookId(payload);
    // If already in library, just open it.
    const existing = (state.books || []).find((b) => b.id === bookId);
    if (existing) {
      toast(`“${existing.title}” is already in your library — opening it.`);
      await openBook(existing.id);
      return;
    }

    toast(`Fetching “${payload.title || 'book'}”…`, 'info', 2600);
    const buf = await fetchCatalogEpub(payload);

    let parsed;
    try {
      parsed = await parseEpub(buf);
    } catch (e) {
      throw new Error('Downloaded file is not a readable EPUB. Try a different source/format.');
    }

    const book = makeBookRecordFromParsed(parsed, buf, {
      id: bookId,
      title: payload.title || parsed.metadata.title || 'Untitled',
      author: payload.author || parsed.metadata.creator || 'Unknown author',
      licence: payload.source === 'gutenberg'
        ? 'Public Domain (Project Gutenberg)'
        : (payload.source === 'archive' ? 'Public Domain / Internet Archive (verify item licence)' : 'Imported from free source (verify licence)'),
      sampler: false,
      bundled: false,
      description: 'Imported from a free online source. Saved in your local FolioTide library for offline reading, notes, and highlights.',
      shelves: ['Free classics', 'Imported'],
    });

    // Prefer Open Library cover when the EPUB has none.
    if (!book.coverDataUrl && payload.coverUrl) {
      book.coverDataUrl = payload.coverUrl;
    }

    await putBook(book);
    await loadBooks();
    toast(`Saved “${book.title}” to your library.`);
    await openBook(book.id);
  } catch (e) {
    console.error('Catalog import failed', e);
    const msg = e?.message || String(e);
    toast(`Could not import book: ${msg}`, 'error', 5200);
  } finally {
    state.catalogImportingKey = '';
  }
}

async function importFromUrl(payload) {
  const url = String(payload?.url || '').trim();
  if (!url) return;
  await importCatalogBook({
    source: 'url',
    url,
    title: '',
    author: '',
    key: `url:${url}`,
  });
}

/* ---------- Open / read book ---------- */
async function openBook(bookId, opts = {}) {
  const book = await getBook(bookId);
  if (!book) {
    toast('Book not found.', 'error');
    return;
  }
  try {
    const blob = book.epubBlob instanceof Blob ? book.epubBlob : new Blob([book.epubBlob], { type: 'application/epub+zip' });
    const buf = await blob.arrayBuffer();
    const parsed = await parseEpub(buf);

    // Build chapter runtime objects (sanitize + rewrite asset URLs).
    const blobMap = new Map();
    try {
      const z = await parseZip(buf);
      for (const item of (parsed.manifest || [])) {
        if (!/^image\//.test(item.mediaType) && !/^font\//.test(item.mediaType) && !/css/i.test(item.mediaType || '')) continue;
        const bytes = z.entries.get(item.resolvedHref);
        if (!bytes) continue;
        const b = new Blob([bytes], { type: item.mediaType || 'application/octet-stream' });
        blobMap.set(item.resolvedHref, URL.createObjectURL(b));
      }
    } catch (e) {
      // Non-fatal: images just won't resolve.
      console.warn('Asset blob map failed:', e);
    }

    const chapters = parsed.spine.map((s, idx) => {
      const rawHtml = s.bodyHtml || '';
      const text = s.text || '';
      const title = s.title || `Chapter ${idx + 1}`;
      const sanitized = sanitizeHtml(rawHtml, {
        rewriteUrl: (u) => {
          const raw = String(u || '');
          if (!raw || raw.startsWith('data:') || raw.startsWith('blob:') || /^https?:/i.test(raw) || raw.startsWith('#')) return raw;
          const noFrag = raw.split('#')[0].split('?')[0];
          // Resolve relative to the chapter's href directory.
          const base = s.href || '';
          const baseDir = base.includes('/') ? base.slice(0, base.lastIndexOf('/')) : '';
          const joined = baseDir ? resolveRelativePath(baseDir, noFrag) : noFrag;
          const candidates = [joined, noFrag, joined.replace(/^\.\//, ''), noFrag.replace(/^\.\//, '')];
          for (const c of candidates) {
            if (blobMap.has(c)) return blobMap.get(c);
          }
          for (const [k, v] of blobMap.entries()) {
            if (k.endsWith('/' + noFrag) || k === noFrag || k.endsWith('/' + joined)) return v;
          }
          return raw;
        },
      });
      return {
        index: idx,
        idref: s.idref,
        href: s.href,
        title,
        html: sanitized.html,
        text,
        wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0,
      };
    });

    state.activeBook = {
      ...book,
      parsedSpine: parsed.spine,
      chapters,
      toc: parsed.toc,
      manifest: parsed.manifest,
      warnings: parsed.warnings,
    };
    state.activeBookId = book.id;
    state.activeChapterIndex = clamp(Number(opts.chapterIndex ?? 0), 0, Math.max(0, chapters.length - 1));
    state.activeCfi = book.progress?.cfi?.value || null;
    state.activePercent = book.progress?.percent?.value || 0;
    state.restoreWithinChapter = 0;
    state.annotations = await getAnnotationsForBook(book.id);

    // Restore from saved position (CFI or chapterIndex field).
    if (!opts.chapterIndex) {
      const savedChapter = book.progress?.chapterIndex?.value;
      if (Number.isFinite(savedChapter)) {
        state.activeChapterIndex = clamp(savedChapter, 0, Math.max(0, chapters.length - 1));
      }
      if (state.activeCfi) {
        try {
          const parsedCfi = parseCfi(state.activeCfi);
          if (Number.isFinite(parsedCfi.spineIndex)) {
            state.activeChapterIndex = clamp(parsedCfi.spineIndex, 0, Math.max(0, chapters.length - 1));
          }
        } catch { /* ignore */ }
      }
      const totalCh = chapters.length || 1;
      const chBase = state.activeChapterIndex / totalCh;
      const chShare = 1 / totalCh;
      const within = chShare > 0 ? (state.activePercent - chBase) / chShare : 0;
      state.restoreWithinChapter = clamp(within, 0, 1);
    }

    await updateBookProgress(book.id, { lastOpened: Date.now() });
    await loadBooks();

    state.route = 'reader';
    state.drawer = null;
    state.modal = null;

    // Start a reading session.
    await startReadingSession(book.id);

    if (state.assist === 'Guided' && !await getSetting('seenReaderGuide', false)) {
      toast('Tip: tap the center to show controls. Use ← → to turn pages.', 'info', 4200);
      await setSetting('seenReaderGuide', true);
    }
  } catch (e) {
    console.error(e);
    toast('Could not open book: ' + (e?.message || String(e)), 'error', 4500);
  }
}

async function closeReader() {
  try { await persistReadingPosition(); } catch {}
  await endReadingSession();
  state.route = 'library';
  state.activeBook = null;
  state.activeBookId = null;
  state.annotations = [];
  state.drawer = null;
}

function openContinueReading() {
  const b = continueBook.value;
  if (!b) {
    toast('No book to continue yet.');
    return;
  }
  openBook(b.id);
}

/* ---------- Reader navigation ---------- */
function currentChapter() {
  return state.activeBook?.chapters?.[state.activeChapterIndex] || null;
}

function goToChapter(index) {
  if (!state.activeBook) return;
  const max = state.activeBook.chapters.length - 1;
  state.activeChapterIndex = clamp(index, 0, max);
  persistReadingPosition();
  // Scroll the reader content to top.
  nextTick(() => {
    const scroller = document.querySelector('.scroll-viewport');
    if (scroller) scroller.scrollTop = 0;
  });
}

function nextChapter() { goToChapter(state.activeChapterIndex + 1); }
function prevChapter() { goToChapter(state.activeChapterIndex - 1); }

function chapterProgressPercent() {
  if (!state.activeBook || state.activeBook.chapters.length === 0) return 0;
  return (state.activeChapterIndex) / Math.max(1, state.activeBook.chapters.length - 1);
}

function overallPercent() {
  if (!state.activeBook || state.activeBook.chapters.length === 0) return 0;
  // Simple chapter-based percent; refined by scroll position in scroll mode.
  return clamp((state.activeChapterIndex) / Math.max(1, state.activeBook.chapters.length), 0, 1);
}

async function persistReadingPosition() {
  if (!state.activeBookId) return;
  const ch = currentChapter();
  const cfi = ch ? generateCfi({ spineIndex: state.activeChapterIndex, idref: ch.idref || '', elementSteps: [4, 2, 1], charOffset: 0 }) : null;
  state.activeCfi = cfi;
  state.activePercent = overallPercent();
  try {
    await updateBookProgress(state.activeBookId, {
      cfi,
      percent: state.activePercent,
      chapterIndex: state.activeChapterIndex,
      lastOpened: Date.now(),
    });
    // Update local book list copy.
    const b = state.books.find((x) => x.id === state.activeBookId);
    if (b) {
      b.progress = b.progress || {};
      b.progress.cfi = { value: cfi, hlc: { wall: Date.now(), logical: 0, node: 'local' } };
      b.progress.percent = { value: state.activePercent, hlc: { wall: Date.now(), logical: 0, node: 'local' } };
      b.progress.chapterIndex = { value: state.activeChapterIndex, hlc: { wall: Date.now(), logical: 0, node: 'local' } };
      b.lastOpenedWall = Date.now();
    }
  } catch (e) {
    console.warn('persist position failed', e);
  }
}

const persistReadingPositionDebounced = debounce(persistReadingPosition, 800);

/* ---------- Annotations ---------- */
async function refreshAnnotations() {
  if (!state.activeBookId) { state.annotations = []; return; }
  state.annotations = await getAnnotationsForBook(state.activeBookId);
}

async function addBookmark() {
  if (!state.activeBookId) return;
  const ch = currentChapter();
  const cfi = ch ? generateCfi({ spineIndex: state.activeChapterIndex, idref: ch.idref || '', elementSteps: [4, 2, 1], charOffset: 0 }) : '';
  await createAnnotation({
    bookId: state.activeBookId,
    type: 'bookmark',
    cfi,
    quoteText: '',
    note: '',
    color: 'gold',
    chapterHref: ch?.href || '',
    chapterTitle: ch?.title || '',
  });
  await refreshAnnotations();
  toast('Bookmark added');
}

async function addHighlight({ quoteText, note = '', color = 'gold' }) {
  if (!state.activeBookId) return;
  const ch = currentChapter();
  const cfi = ch ? generateCfi({ spineIndex: state.activeChapterIndex, idref: ch.idref || '', elementSteps: [4, 2, 1], charOffset: 0 }) : '';
  await createAnnotation({
    bookId: state.activeBookId,
    type: note ? 'note' : 'highlight',
    cfi,
    quoteText: quoteText || '',
    note,
    color,
    chapterHref: ch?.href || '',
    chapterTitle: ch?.title || '',
  });
  await refreshAnnotations();
  toast(note ? 'Note saved' : 'Highlight saved');
}

async function removeAnnotation(id) {
  await deleteAnnotation(id);
  await refreshAnnotations();
  toast('Annotation removed');
}

async function saveAnnotationNote(id, note) {
  await updateAnnotationFields(id, { note, type: note ? 'note' : 'highlight' });
  await refreshAnnotations();
}

/* ---------- Search ---------- */
function openSearch() {
  state.drawer = 'search';
  nextTick(() => {
    const el = document.querySelector('[data-search-input]');
    if (el) el.focus();
  });
}

function runSearch() {
  if (!state.activeBook) { state.searchResults = []; return; }
  const q = state.searchQuery.trim();
  if (!q) { state.searchResults = []; return; }
  state.searchBusy = true;
  try {
    const chapters = state.activeBook.chapters.map((c) => ({ href: c.href, title: c.title, text: c.text }));
    state.searchResults = searchBook(chapters, q, { maxResults: 100, contextChars: 60 });
  } finally {
    state.searchBusy = false;
  }
}
watch(() => state.searchQuery, debounce(runSearch, 200));

function goToSearchResult(result) {
  goToChapter(result.spineIndex);
  state.drawer = null;
  toast(`Jumped to ${result.title || 'chapter'}`);
}

/* ---------- Sprint (RSVP) ---------- */
function buildSprintWords(chapterIndex) {
  if (!state.activeBook) return [];
  const ch = state.activeBook.chapters[chapterIndex];
  if (!ch) return [];
  const text = ch.text || '';
  // Tokenize into words, keeping paragraph breaks as markers.
  const paragraphs = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const words = [];
  for (let p = 0; p < paragraphs.length; p++) {
    const parts = paragraphs[p].split(/\s+/).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      words.push({ word: parts[i], paragraphFinal: i === parts.length - 1 });
    }
  }
  return words;
}

function startSprint(fromChapterIndex = null) {
  if (!canSprint.value) {
    toast('SPRINT-READER is available on Pro and Admin.', 'error');
    return;
  }
  if (!state.activeBook) {
    toast('Open a book first.');
    return;
  }
  const idx = fromChapterIndex ?? state.activeChapterIndex;
  state.sprint.chapterIndex = clamp(idx, 0, state.activeBook.chapters.length - 1);
  state.sprint.words = buildSprintWords(state.sprint.chapterIndex);
  state.sprint.index = 0;
  state.sprint.playing = false;
  state.route = 'sprint';
  state.drawer = null;
  state.modal = null;
}

function stopSprintAndResume() {
  // Resume-to-page sync: stop sprinting and open the book at the exact word/chapter.
  if (state.activeBook) {
    state.activeChapterIndex = state.sprint.chapterIndex;
    persistReadingPosition();
  }
  state.sprint.playing = false;
  state.route = 'reader';
  toast('Resumed at your sprint position.');
}

function toggleSprint() {
  state.sprint.playing = !state.sprint.playing;
}

function sprintStep(delta) {
  const max = Math.max(0, state.sprint.words.length - 1);
  state.sprint.index = clamp(state.sprint.index + delta, 0, max);
}

function setSprintWpm(wpm) {
  state.sprint.wpm = clamp(Math.round(wpm), 100, 1000);
  persistSettings();
}

/* ---------- Focus Reader ---------- */
function splitSentences(text) {
  // Simple sentence split. Keeps punctuation attached.
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const parts = cleaned.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [cleaned];
  // Chunk very long sentences at clause boundaries for "clause-level chunking for dense prose"
  const out = [];
  for (const part of parts) {
    const s = part.trim();
    if (!s) continue;
    if (s.length > 220) {
      // split by clause punctuation
      const clauses = s.match(/[^,;:—]+[,;:—]+|[^,;:—]+$/g) || [s];
      let buf = '';
      for (const c of clauses) {
        const piece = c.trim();
        if (!piece) continue;
        if ((buf + ' ' + piece).trim().length > 220 && buf) {
          out.push(buf.trim());
          buf = piece;
        } else {
          buf = (buf ? buf + ' ' : '') + piece;
        }
      }
      if (buf.trim()) out.push(buf.trim());
    } else {
      out.push(s);
    }
  }
  return out;
}

function startFocus(fromChapterIndex = null) {
  if (!canFocus.value) {
    toast('FOCUS-READER is available on Pro and Admin.', 'error');
    return;
  }
  if (!state.activeBook) {
    toast('Open a book first.');
    return;
  }
  const idx = fromChapterIndex ?? state.activeChapterIndex;
  state.focus.chapterIndex = clamp(idx, 0, state.activeBook.chapters.length - 1);
  const ch = state.activeBook.chapters[state.focus.chapterIndex];
  state.focus.sentences = splitSentences(ch?.text || '');
  state.focus.index = 0;
  state.route = 'focus';
  state.drawer = null;
  state.modal = null;
}

function focusAdvance(delta = 1) {
  const max = Math.max(0, state.focus.sentences.length - 1);
  state.focus.index = clamp(state.focus.index + delta, 0, max);
}

function exitFocus() {
  if (state.activeBook) {
    state.activeChapterIndex = state.focus.chapterIndex;
    persistReadingPosition();
  }
  state.route = 'reader';
}

/* ---------- Pace / sessions ---------- */
async function startReadingSession(bookId) {
  try {
    // End any existing session.
    await endReadingSession();
    const session = await createSession({ bookId });
    session.buckets = [];
    session.currentBucketWords = 0;
    session.currentBucketStart = Date.now();
    session.lastBucketAt = Date.now();
    state.currentSession = session;
  } catch (e) {
    console.warn('session start failed', e);
  }
}

async function endReadingSession() {
  if (!state.currentSession) return;
  try {
    state.currentSession.endedAt = Date.now();
    // Flush current bucket if it has words.
    flushSessionBucket();
    await putSession(state.currentSession);
    state.sessions = await getAllSessions();
  } catch (e) {
    console.warn('session end failed', e);
  } finally {
    state.currentSession = null;
  }
}

function flushSessionBucket() {
  const s = state.currentSession;
  if (!s) return;
  const elapsedMin = (Date.now() - (s.currentBucketStart || Date.now())) / 60000;
  if (elapsedMin >= 5 || (s.currentBucketWords > 0 && s.endedAt)) {
    const minutes = Math.max(1, elapsedMin);
    const wpm = s.currentBucketWords / Math.min(5, minutes);
    // bucketWPM = wordsRead / 5 (per spec: 5-minute buckets)
    // If the bucket is shorter (session ended early), scale to 5-min rate.
    const bucketWpm = s.currentBucketWords / 5;
    if (s.currentBucketWords > 0) {
      s.buckets.push(Number(bucketWpm.toFixed(4)));
    }
    s.currentBucketWords = 0;
    s.currentBucketStart = Date.now();
  }
}

function recordWordsRead(count) {
  if (!state.currentSession) return;
  state.currentSession.wordsRead = (state.currentSession.wordsRead || 0) + count;
  state.currentSession.currentBucketWords = (state.currentSession.currentBucketWords || 0) + count;
  const elapsedMin = (Date.now() - (state.currentSession.currentBucketStart || Date.now())) / 60000;
  if (elapsedMin >= 5) {
    flushSessionBucket();
  }
}

function currentSessionWpm() {
  const s = state.currentSession;
  if (!s) return 0;
  const mins = Math.max(0.25, (Date.now() - (s.startedAt || Date.now())) / 60000);
  return (s.wordsRead || 0) / mins;
}

function totalWordsForBook(bookId) {
  if (state.activeBook && state.activeBook.id === bookId) {
    return state.activeBook.chapters.reduce((sum, c) => sum + (c.wordCount || 0), 0);
  }
  return 0;
}

function remainingWordsForActiveBook() {
  if (!state.activeBook) return 0;
  const total = state.activeBook.chapters.reduce((sum, c) => sum + (c.wordCount || 0), 0);
  const pct = state.activePercent || 0;
  return Math.max(0, Math.round(total * (1 - pct)));
}

function paceStatsForActiveBook() {
  // Collect 5-min bucket WPM values from sessions for the active book.
  const bookId = state.activeBookId;
  const sessions = state.sessions.filter((s) => !bookId || s.bookId === bookId);
  let buckets = [];
  for (const s of sessions) {
    if (Array.isArray(s.buckets) && s.buckets.length > 0) buckets.push(...s.buckets);
  }
  // Also include current session buckets.
  if (state.currentSession && Array.isArray(state.currentSession.buckets)) {
    buckets = [...buckets, ...state.currentSession.buckets];
  }
  // If no real buckets, provide a small seeded demo series so the dashboard is alive.
  if (buckets.length === 0) {
    buckets = [180, 200, 190, 220, 210, 230]; // golden-vector seed (labelled in UI)
  }
  const remaining = remainingWordsForActiveBook();
  const avgDailyMinutes = state.dailyGoalMinutes || 30;
  return paceReport(buckets, remaining, { avgDailyMinutes, now: new Date() });
}

function seedDemoSessionsIfNeeded() {
  // Create a couple of demo sessions so Pace Line isn't empty on first run.
  // Only if there are no sessions at all.
  // (Done after boot.)
}

/* ---------- Share / export ---------- */
async function exportAnnotationsJson() {
  if (!state.activeBook) return;
  const bookMeta = activeBookMeta.value || state.activeBook;
  const json = annotationsToJson(bookMeta, state.annotations);
  downloadText(JSON.stringify(json, null, 2), `${slugify(bookMeta.title)}-annotations.json`, 'application/json');
  toast('Annotations exported as JSON');
}

async function exportAnnotationsMarkdown() {
  if (!state.activeBook) return;
  const bookMeta = activeBookMeta.value || state.activeBook;
  const md = annotationsToMarkdown(bookMeta, state.annotations);
  downloadText(md, `${slugify(bookMeta.title)}-annotations.md`, 'text/markdown;charset=utf-8');
  toast('Annotations exported as Markdown');
}

function slugify(str) {
  return String(str || 'book').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'book';
}

function resolveRelativePath(basePath, relative) {
  try { return resolvePath(basePath, relative); } catch { return relative; }
}

async function copySharePack() {
  if (!state.activeBook) { toast('Open a book first.'); return; }
  const bookMeta = activeBookMeta.value || state.activeBook;
  const pack = buildAnnotationPack({ book: bookMeta, annotations: state.annotations });
  const code = makeShareCode(pack);
  try {
    await navigator.clipboard.writeText(code);
    toast('FOLIO-TIDE share code copied');
  } catch {
    // fallback
    downloadText(code, `${slugify(bookMeta.title)}-share-code.txt`, 'text/plain;charset=utf-8');
    toast('Share code downloaded (clipboard unavailable)');
  }
  return code;
}

async function copyShareShelfBundle() {
  try {
    const pack = buildShelfBundle({ books: state.books });
    const code = makeShareCode(pack);
    state.sharePreviewTitle = 'Shelf bundle (FOLIO-TIDE://v1)';
    state.sharePreviewCode = code;
    try { state.sharePreviewQr = makeShareQrSvg(code); } catch { state.sharePreviewQr = ''; }
    state.modal = 'share';
    try {
      await navigator.clipboard.writeText(code);
      toast('Shelf bundle code copied to clipboard');
    } catch {
      // still show the modal so the user can copy manually
    }
  } catch (e) {
    console.error(e);
    toast('Could not build shelf bundle.', 'error');
  }
}

async function receiveShareCode() {
  const codeStr = window.prompt('Paste a FOLIO-TIDE://v1: share code (annotation pack or shelf bundle):');
  if (!codeStr) return;
  await importShareCode(codeStr);
}

async function importShareCode(codeStr) {
  try {
    const { payload } = decodeShareCode(codeStr);
    if (!payload || (payload.type !== 'annotation-pack' && payload.type !== 'shelf-bundle')) {
      throw new Error('Unsupported share payload type');
    }
    if (payload.type === 'annotation-pack') {
      // Import into the currently open book if titles match, else into a matching local book.
      let target = state.books.find((b) => b.title === payload.book?.title && b.author === payload.book?.author);
      if (!target && state.activeBookId) target = activeBookMeta.value;
      if (!target) {
        toast('No matching local book found for this annotation pack.', 'error');
        return;
      }
      const existing = await getAnnotationsForBook(target.id);
      const existingCfis = new Set(existing.map((a) => `${a.type}|${a.cfi}|${a.quoteText}`));
      let imported = 0;
      for (const a of (payload.annotations || [])) {
        const key = `${a.t}|${a.c}|${a.q || ''}`;
        if (existingCfis.has(key)) continue;
        await createAnnotation({
          bookId: target.id,
          type: a.t || 'highlight',
          cfi: a.c || '',
          quoteText: a.q || '',
          note: a.n || '',
          color: a.k || 'gold',
          chapterHref: a.href || '',
          chapterTitle: a.ch || '',
        });
        imported++;
      }
      if (state.activeBookId === target.id) await refreshAnnotations();
      toast(`Imported ${imported} annotation(s) into “${target.title}”.`);
    } else if (payload.type === 'shelf-bundle') {
      // Create shelf tag on matching books.
      let count = 0;
      for (const item of (payload.books || [])) {
        const b = state.books.find((x) => x.title === item.title && x.author === item.author);
        if (!b) continue;
        b.shelves = Array.isArray(b.shelves) ? b.shelves : [];
        if (!b.shelves.includes(payload.shelf)) {
          b.shelves.push(payload.shelf);
          await putBook(b);
          count++;
        }
      }
      await loadBooks();
      toast(`Shelf “${payload.shelf}” applied to ${count} book(s).`);
    }
  } catch (e) {
    console.error(e);
    toast('Share code import failed: ' + (e?.message || String(e)), 'error', 4000);
  }
}

/* ---------- Gatekeeper / permissions ---------- */
async function requestNotifications() {
  if (!('Notification' in window)) {
    state.permissions.notifications = { status: 'restricted', note: 'Notifications API not available in this browser.' };
    return;
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      state.permissions.notifications = { status: 'active', note: 'Web notifications allowed. Native scheduled reminders are not wired in this build — web notifications only.' };
      toast('Notifications enabled (web only).');
    } else {
      state.permissions.notifications = { status: 'restricted', note: 'Permission denied. Goal ring still tracks silently.' };
    }
  } catch (e) {
    state.permissions.notifications = { status: 'restricted', note: 'Request failed: ' + (e?.message || String(e)) };
  }
}

function simulateNotifications() {
  state.permissions.notifications = { status: 'simulated', note: 'SIMULATOR ACTIVE — reminder would fire at your daily goal time (web notifications only).' };
  toast('Notifications simulator active.');
}

async function requestGyroscope() {
  try {
    const DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      const res = await DOE.requestPermission();
      if (res !== 'granted') {
        state.permissions.gyroscope = { status: 'restricted', note: 'Permission denied. Use scroll buttons or simulator.' };
        return;
      }
    }
    if (!('DeviceOrientationEvent' in window)) {
      state.permissions.gyroscope = { status: 'restricted', note: 'DeviceOrientation not available. Use simulator on desktop.' };
      return;
    }
    state.permissions.gyroscope = { status: 'active', note: 'Gyroscope active. Tilt to auto-scroll in Scroll mode.' };
    window.addEventListener('deviceorientation', handleDeviceOrientation, true);
    toast('Gyroscope enabled.');
  } catch (e) {
    state.permissions.gyroscope = { status: 'restricted', note: 'Gyroscope unavailable: ' + (e?.message || String(e)) };
  }
}

function simulateGyroscope() {
  state.permissions.gyroscope = { status: 'simulated', note: 'SIMULATOR ACTIVE — demo tilt drives scroll speed in Scroll mode.' };
  toast('Gyroscope simulator active.');
}

let gyroTilt = 0;
function handleDeviceOrientation(e) {
  // beta is front-back tilt (-180..180). Use it for scroll speed.
  const beta = typeof e.beta === 'number' ? e.beta : 0;
  gyroTilt = clamp((beta - 45) / 45, -1, 1); // neutral around 45deg
}

function requestHaptics() {
  if (navigator.vibrate) {
    navigator.vibrate(10);
    state.permissions.haptics = { status: 'active', note: 'Haptics active (vibration API).' };
    toast('Haptics enabled.');
  } else {
    state.permissions.haptics = { status: 'restricted', note: 'Vibration API not available on this device.' };
  }
}
function simulateHaptics() {
  state.permissions.haptics = { status: 'simulated', note: 'SIMULATOR ACTIVE — visual pulse stands in for haptics.' };
  toast('Haptics simulator active.');
}

async function requestCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    state.permissions.camera = { status: 'restricted', note: 'Camera API not available.' };
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    stream.getTracks().forEach((t) => t.stop());
    state.permissions.camera = { status: 'active', note: 'Camera available for QR scanning (manual paste also works).' };
    toast('Camera permission granted.');
  } catch (e) {
    state.permissions.camera = { status: 'restricted', note: 'Camera denied or unavailable.' };
  }
}
function simulateCamera() {
  state.permissions.camera = { status: 'simulated', note: 'SIMULATOR ACTIVE — use manual paste for share codes.' };
}

async function requestMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) {
    state.permissions.microphone = { status: 'restricted', note: 'Microphone API not available.' };
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    state.permissions.microphone = { status: 'active', note: 'Microphone available (voice commands experimental).' };
    toast('Microphone permission granted.');
  } catch (e) {
    state.permissions.microphone = { status: 'restricted', note: 'Microphone denied or unavailable.' };
  }
}
function simulateMicrophone() {
  state.permissions.microphone = { status: 'simulated', note: 'SIMULATOR ACTIVE — voice commands not active.' };
}

async function requestPersistentStorage() {
  if (navigator.storage?.persist) {
    try {
      const granted = await navigator.storage.persist();
      state.permissions.persistentStorage = granted
        ? { status: 'active', note: 'Persistent storage granted. Offline library is durable.' }
        : { status: 'restricted', note: 'Persistence not granted. Browser may evict data under pressure.' };
      toast(granted ? 'Persistent storage granted.' : 'Persistent storage not granted.');
    } catch (e) {
      state.permissions.persistentStorage = { status: 'restricted', note: 'Request failed: ' + (e?.message || String(e)) };
    }
  } else {
    state.permissions.persistentStorage = { status: 'restricted', note: 'navigator.storage.persist() not available.' };
  }
}
function simulatePersistentStorage() {
  state.permissions.persistentStorage = { status: 'simulated', note: 'SIMULATOR ACTIVE — pretending persistence is granted.' };
}

/* ---------- Gamepad ---------- */
function pollGamepads() {
  const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
  const connected = pads.length > 0;
  if (connected !== state.gamepadConnected) {
    state.gamepadConnected = connected;
    state.permissions.gamepad = connected
      ? { status: 'active', note: `Gamepad connected: ${pads[0].id || 'Gamepad'}` }
      : { status: 'restricted', note: 'No gamepad detected. Keyboard/touch only.' };
    if (connected) toast('Gamepad connected.');
  }
  if (!connected) return;
  const pad = pads[0];
  // Buttons: 0=A, 1=B, 2=X, 3=Y, 4=LB, 5=RB, 12=Up, 13=Down, 14=Left, 15=Right
  const now = performance.now();
  if (!pollGamepads._last) pollGamepads._last = 0;
  if (now - pollGamepads._last < 160) return; // debounce
  const pressed = (i) => pad.buttons[i] && pad.buttons[i].pressed;
  let acted = false;
  if (pressed(5)) { // RB
    if (state.route === 'reader') { nextChapter(); acted = true; }
  } else if (pressed(4)) { // LB
    if (state.route === 'reader') { prevChapter(); acted = true; }
  } else if (pressed(0)) { // A
    if (state.route === 'sprint') { toggleSprint(); acted = true; }
    else if (state.route === 'focus') { focusAdvance(1); acted = true; }
  } else if (pressed(3)) { // Y
    if (state.route === 'reader') { addBookmark(); acted = true; }
  } else if (pressed(12)) { // D-pad up
    if (state.route === 'sprint') { setSprintWpm(state.sprint.wpm + 25); acted = true; }
  } else if (pressed(13)) { // D-pad down
    if (state.route === 'sprint') { setSprintWpm(state.sprint.wpm - 25); acted = true; }
  } else if (pressed(14)) { // left
    if (state.route === 'reader') { prevChapter(); acted = true; }
  } else if (pressed(15)) { // right
    if (state.route === 'reader') { nextChapter(); acted = true; }
  }
  if (acted) pollGamepads._last = now;
}

let gamepadRaf = null;
function gamepadLoop() {
  pollGamepads();
  gamepadRaf = requestAnimationFrame(gamepadLoop);
}

/* ---------- Keyboard shortcuts ---------- */
function handleKeydown(e) {
  if (state.introVisible) { dismissIntro(); return; }
  if (state.modal === 'download' && e.key === 'Escape') { state.modal = null; return; }
  if (state.modal === 'admin' && e.key === 'Escape') { state.modal = null; return; }
  if (state.modal === 'gatekeeper' && e.key === 'Escape') { state.modal = null; return; }
  if (state.modal === 'share' && e.key === 'Escape') { state.modal = null; return; }
  if (e.key === 'Escape') {
    if (state.drawer) { state.drawer = null; return; }
    if (state.route === 'sprint') { stopSprintAndResume(); return; }
    if (state.route === 'focus') { exitFocus(); return; }
    if (state.route === 'reader') { closeReader(); return; }
  }

  if (isTypingTarget(e.target)) return;

  if (e.key === '/') {
    e.preventDefault();
    if (state.route === 'reader') openSearch();
    else {
      const el = document.querySelector('[data-library-search]');
      if (el) el.focus();
    }
    return;
  }
  if (e.key === '?') {
    e.preventDefault();
    state.modal = state.modal === 'gatekeeper' ? null : 'gatekeeper';
    return;
  }

  if (state.route === 'reader') {
    if (e.key === 'ArrowRight') { e.preventDefault(); nextChapter(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); prevChapter(); }
    else if (e.key === 'b' || e.key === 'B') { e.preventDefault(); addBookmark(); }
    else if (e.key === 'h' || e.key === 'H') { e.preventDefault(); promptHighlight(); }
    else if (e.key === 's' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); startSprint(); }
    else if (e.key === 'f' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); startFocus(); }
  } else if (state.route === 'sprint') {
    if (e.key === ' ') { e.preventDefault(); toggleSprint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSprintWpm(state.sprint.wpm + 25); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSprintWpm(state.sprint.wpm - 25); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); sprintStep(10); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); sprintStep(-10); }
  } else if (state.route === 'focus') {
    if (e.key === ' ' || e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); focusAdvance(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); focusAdvance(-1); }
  }
}

const HIGHLIGHT_COLORS = ['gold', 'green', 'blue', 'rose'];
function cycleHighlightColor() {
  const idx = HIGHLIGHT_COLORS.indexOf(state.highlightColor);
  state.highlightColor = HIGHLIGHT_COLORS[(idx + 1) % HIGHLIGHT_COLORS.length];
  persistSettings();
  toast(`Highlight color: ${state.highlightColor}`);
}

function promptHighlight() {
  // Simple prompt-based highlight (works without selection API complexity).
  const sel = window.getSelection ? String(window.getSelection()) : '';
  const quote = sel && sel.trim() ? sel.trim().slice(0, 500) : '';
  if (!quote) {
    toast('Select text in the page, then press H to highlight it.');
    return;
  }
  const note = window.prompt('Add a note (optional):', '') || '';
  addHighlight({ quoteText: quote, color: state.highlightColor || 'gold', note: note.trim() });
  try { window.getSelection().removeAllRanges(); } catch {}
}

/* ---------- WebGL underlay ---------- */
const canvasRef = ref(null);
let glState = null;

function createShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error('Shader compile failed: ' + info);
  }
  return shader;
}

function createProgram(gl, vsSource, fsSource) {
  const vs = createShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = createShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error('Program link failed: ' + info);
  }
  return prog;
}

const VERT = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 pos;
  if (gl_VertexID == 0) pos = vec2(-1.0, -1.0);
  else if (gl_VertexID == 1) pos = vec2(3.0, -1.0);
  else pos = vec2(-1.0, 3.0);
  v_uv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

function initWebGL() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  if (state.appTheme === 'eco') {
    destroyWebGL();
    return;
  }
  if (glState && glState.canvas === canvas) return;
  destroyWebGL();

  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false });
  if (!gl) {
    console.warn('WebGL2 not available, falling back to static background.');
    return;
  }
  let program;
  try {
    // The fragment shader uses gl_FragCoord (no v_uv needed), which is fine.
    program = createProgram(gl, VERT, tideFrag);
  } catch (e) {
    console.warn('Shader init failed:', e);
    return;
  }
  glState = {
    canvas,
    gl,
    program,
    u: {
      resolution: gl.getUniformLocation(program, 'u_resolution'),
      time: gl.getUniformLocation(program, 'u_time'),
      wpm: gl.getUniformLocation(program, 'u_wpm'),
      hour: gl.getUniformLocation(program, 'u_hour'),
      light: gl.getUniformLocation(program, 'u_light'),
      theme: gl.getUniformLocation(program, 'u_theme'),
      grain: gl.getUniformLocation(program, 'u_grain'),
    },
    raf: null,
    start: performance.now(),
  };
  startWebGLLoop();
}

function destroyWebGL() {
  if (!glState) return;
  if (glState.raf) cancelAnimationFrame(glState.raf);
  try { glState.gl.deleteProgram(glState.program); } catch {}
  glState = null;
}

function themeIndex() {
  return ({ obsidian: 0, daylight: 1, nightlamp: 2, eco: 3 })[state.appTheme] ?? 0;
}

function resizeCanvas() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const dpr = state.appTheme === 'eco' ? 1 : Math.min(2, window.devicePixelRatio || 1);
  const w = Math.floor(canvas.clientWidth * dpr);
  const h = Math.floor(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

function startWebGLLoop() {
  if (!glState) return;
  const loop = (ts) => {
    if (!glState) return;
    glState.raf = requestAnimationFrame(loop);
    renderWebGL(ts);
  };
  glState.raf = requestAnimationFrame(loop);
}

function renderWebGL(ts) {
  if (!glState) return;
  if (state.appTheme === 'eco') {
    destroyWebGL();
    return;
  }
  const { gl, program, u, start } = glState;
  resizeCanvas();
  const canvas = glState.canvas;
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.useProgram(program);
  gl.uniform2f(u.resolution, canvas.width, canvas.height);
  gl.uniform1f(u.time, (ts - start) / 1000);
  gl.uniform1f(u.wpm, state.currentWpm || 0);
  const hour = new Date().getHours() + new Date().getMinutes() / 60;
  gl.uniform1f(u.hour, hour);
  gl.uniform2f(u.light, state.lightX ?? 0.35, state.lightY ?? 0.25);
  gl.uniform1i(u.theme, themeIndex());
  gl.uniform1f(u.grain, 0.035);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/* ---------- Specular tracking ---------- */
state.lightX = 0.35;
state.lightY = 0.25;

function handlePointerMove(e) {
  const x = clamp(e.clientX / window.innerWidth, 0, 1);
  const y = clamp(e.clientY / window.innerHeight, 0, 1);
  state.lightX = x;
  state.lightY = y;
  document.documentElement.style.setProperty('--light-x', String(x));
  document.documentElement.style.setProperty('--light-y', String(y));
}

/* ---------- Gyro scroll (scroll mode) ---------- */
let gyroScrollRaf = null;
function gyroScrollLoop() {
  gyroScrollRaf = requestAnimationFrame(gyroScrollLoop);
  if (state.route !== 'reader' || state.readerMode !== 'scroll') return;
  if (state.appTheme === 'nightlamp') return; // Night Lamp disables gyro
  if (state.permissions.gyroscope.status !== 'active' && state.permissions.gyroscope.status !== 'simulated') return;
  const scroller = document.querySelector('.scroll-viewport');
  if (!scroller) return;
  let tilt = gyroTilt;
  if (state.permissions.gyroscope.status === 'simulated') {
    // gentle demo oscillation
    tilt = Math.sin(performance.now() / 1800) * 0.35;
  }
  if (Math.abs(tilt) < 0.08) return;
  scroller.scrollTop += tilt * 2.2;
}

/* ---------- Intro ---------- */
function dismissIntro() {
  state.introVisible = false;
  state.introDone = true;
}

/* ---------- Admin / inspector helpers ---------- */
function openAdmin() {
  if (!isAdmin.value) {
    toast('Admin Inspector is available on the Admin tier.');
    return;
  }
  state.modal = 'admin';
}

function openDownload() { state.modal = 'download'; }
function openGatekeeper() { state.modal = 'gatekeeper'; }
function openSettings() { state.drawer = 'settings'; }
function openPace() {
  if (!canPace.value) { toast('PACE-LINE is available on Pro and Admin.', 'error'); return; }
  state.drawer = 'pace';
}
state.quoteSeedText = '';
function openQuote() {
  try {
    const sel = window.getSelection ? String(window.getSelection()).trim() : '';
    state.quoteSeedText = sel ? sel.slice(0, 600) : '';
  } catch { state.quoteSeedText = ''; }
  state.drawer = 'quote';
}

/* ---------- Assist preset behaviors ---------- */
watch(() => state.assist, (v) => {
  if (v === 'Deep-Read') {
    // "Night Lamp auto-theme after 21:00 local" per spec
    const hour = new Date().getHours();
    if (hour >= 21 || hour < 5) {
      state.appTheme = 'nightlamp';
    }
  }
  persistSettings();
});

watch(() => state.rbac, () => {
  persistSettings();
});

/* ---------- Eco mode auto ---------- */
function maybeAutoEco() {
  // "auto on Android API < 31 / Battery Saver; matte micro-texture instead of backdrop-filter"
  // In browser we can detect reduced motion / data saver hints; also check battery if available.
  try {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && conn.saveData) {
      state.appTheme = 'eco';
      return;
    }
  } catch {}
  // Battery API (where supported)
  if (navigator.getBattery) {
    navigator.getBattery().then((battery) => {
      if (battery && battery.saver) state.appTheme = 'eco';
      // also if very low
      if (battery && !battery.charging && battery.level < 0.15) state.appTheme = 'eco';
    }).catch(() => {});
  }
}

/* ---------- Outbox tick ---------- */
let outboxTimer = null;
async function tickOutbox() {
  state.outboxDepth = await outboxDepth().catch(() => 0);
}

/* ---------- Native bridge (Capacitor plugins with web fallbacks) ---------- */
function getCapacitorPlugin(name) {
  try {
    const C = window.Capacitor;
    if (!C) return null;
    if (C.Plugins && C.Plugins[name]) return C.Plugins[name];
    if (C.registerPlugin) return C.registerPlugin(name);
  } catch {}
  return null;
}

async function initNativeBridges() {
  // FolioShare: pending import (cold start) + live import events.
  try {
    const FolioShare = getCapacitorPlugin('FolioShare');
    if (FolioShare) {
      if (typeof FolioShare.addListener === 'function') {
        await FolioShare.addListener('importEpub', async (payload) => {
          try {
            const name = payload?.name || 'imported-book.epub';
            const base64 = payload?.base64 || '';
            if (!base64) return;
            const bin = atob(base64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const file = new File([bytes], name, { type: 'application/epub+zip' });
            await importFiles([file]);
            toast(`Imported "${name}" from Android.`, 'success');
          } catch (e) {
            console.error('importEpub failed', e);
            toast('Could not import the EPUB from Android.', 'error');
          }
        });
      }
      if (typeof FolioShare.getPendingImport === 'function') {
        const pending = await FolioShare.getPendingImport();
        if (pending && pending.hasPending && pending.base64) {
          const name = pending.name || 'imported-book.epub';
          const bin = atob(pending.base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const file = new File([bytes], name, { type: 'application/epub+zip' });
          await importFiles([file]);
          toast(`Imported "${name}" from Android.`, 'success');
        }
      }
    }
  } catch (e) {
    console.warn('FolioShare init failed', e);
  }

  // FolioRead: volume key paging + keep awake
  try {
    const FolioRead = getCapacitorPlugin('FolioRead');
    if (FolioRead) {
      if (typeof FolioRead.addListener === 'function') {
        await FolioRead.addListener('volumeKey', (payload) => {
          const dir = payload?.direction;
          if (state.route !== 'reader') return;
          if (dir === 'down') nextPage();
          else if (dir === 'up') prevPage();
        });
      }
      try { await FolioRead.setKeepAwake({ enabled: true }); } catch {}
      try { await FolioRead.setVolumeKeyPaging({ enabled: true }); } catch {}
    }
  } catch (e) {
    console.warn('FolioRead init failed', e);
  }
}

/* ---------- Lifecycle ---------- */
onMounted(async () => {
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('pointermove', handlePointerMove, { passive: true });
  window.addEventListener('resize', resizeCanvas);

  // Intro: 1.5s skippable (start timer immediately so it never blocks)
  setTimeout(() => {
    if (state.introVisible) dismissIntro();
  }, 1500);

  await boot();

  // Init WebGL after DOM is ready.
  await nextTick();
  initWebGL();
  watch(() => state.appTheme, async () => {
    await nextTick();
    if (state.appTheme === 'eco') destroyWebGL();
    else initWebGL();
  });

  // Accept share pack from URL (?pack=... or #pack=...)
  try {
    const url = new URL(window.location.href);
    const rawPack = url.searchParams.get('pack') || (url.hash.startsWith('#pack=') ? decodeURIComponent(url.hash.slice(6)) : null);
    if (rawPack) {
      await importShareCode(rawPack);
      url.searchParams.delete('pack');
      const cleanHash = url.hash.startsWith('#pack=') ? '' : url.hash;
      window.history.replaceState({}, '', url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '') + cleanHash);
    }
  } catch (e) {
    console.warn('Share pack URL import failed', e);
  }

  // Gamepad
  window.addEventListener('gamepadconnected', () => {
    state.gamepadConnected = true;
    state.permissions.gamepad = { status: 'active', note: 'Gamepad connected.' };
    toast('Gamepad connected.');
  });
  window.addEventListener('gamepaddisconnected', () => {
    pollGamepads();
  });
  gamepadRaf = requestAnimationFrame(gamepadLoop);
  gyroScrollRaf = requestAnimationFrame(gyroScrollLoop);

  // Outbox depth refresh
  outboxTimer = setInterval(tickOutbox, 5000);

  // Auto eco
  maybeAutoEco();

  // Persist storage check
  if (navigator.storage?.persisted) {
    navigator.storage.persisted().then((p) => {
      if (p) state.permissions.persistentStorage = { status: 'active', note: 'Persistent storage is granted.' };
    }).catch(() => {});
  }

  // Native plugin bridges (no-op on web)
  initNativeBridges();

  // Expose for debugging / inspector
  window.__FOLIOTIDE__ = {
    version: APP_VERSION,
    state,
    engines: { parseEpub, paginate, rsvpGoldenRows, paceGolden, searchBook },
  };
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('pointermove', handlePointerMove);
  window.removeEventListener('resize', resizeCanvas);
  destroyWebGL();
  if (gamepadRaf) cancelAnimationFrame(gamepadRaf);
  if (gyroScrollRaf) cancelAnimationFrame(gyroScrollRaf);
  if (outboxTimer) clearInterval(outboxTimer);
});

/* ---------- Template helpers ---------- */
function rbacLabel() { return state.rbac; }
function goLibrary() {
  if (state.route === 'sprint') { stopSprintAndResume(); return; }
  if (state.route === 'focus') { exitFocus(); return; }
  if (state.route === 'reader') { closeReader(); return; }
  state.route = 'library';
}
function openBookSheet(bookId) {
  // open a drawer/sheet for book details (uses state.drawer = 'book')
  state.selectedBookId = bookId;
  state.drawer = 'book';
}
state.selectedBookId = null;

const selectedBook = computed(() => state.books.find((b) => b.id === state.selectedBookId) || null);

function handleShelfChange(shelf) {
  state.libraryShelf = shelf;
}

function handleSortChange(sort) {
  state.librarySort = sort;
}

function handleOpenFromSheet(bookId) {
  state.drawer = null;
  openBook(bookId);
}

function handleDeleteBook(bookId) {
  deleteBook(bookId).then(async () => {
    await loadBooks();
    if (state.activeBookId === bookId) {
      state.activeBook = null;
      state.activeBookId = null;
      state.route = 'library';
    }
    state.drawer = null;
    toast('Book removed from library.');
  }).catch((e) => toast('Delete failed: ' + (e?.message || String(e)), 'error'));
}

function handleContinue() {
  openContinueReading();
}

function handleSearchLibraryInput(v) {
  state.libraryQuery = v;
}

function handleToggleViewMode() {
  state.viewMode = state.viewMode === 'desktop' ? 'phone' : 'desktop';
}

function handleRbacCycle() {
  const order = ['Standard', 'Professional', 'Admin'];
  const idx = order.indexOf(state.rbac);
  state.rbac = order[(idx + 1) % order.length];
  toast(`Tier: ${state.rbac}`);
}

function handleThemeButton() {
  cycleAppTheme();
}

function handleOpenSettings() { openSettings(); }
function handleOpenDownload() { openDownload(); }
function handleOpenGatekeeper() { openGatekeeper(); }
function handleOpenAdmin() { openAdmin(); }

function closeDrawer() { state.drawer = null; }
function closeModal() { state.modal = null; }

function setReaderMode(mode) {
  state.readerMode = mode;
  persistSettings();
}

function setPageTheme(t) {
  state.pageTheme = t;
  persistSettings();
}

function updateReaderPref(key, value) {
  state[key] = value;
  persistSettings();
}

function onChapterSelect(index) {
  goToChapter(index);
  state.drawer = null;
}

function onReaderPercentChange(pct) {
  state.activePercent = clamp(pct, 0, 1);
  persistReadingPositionDebounced();
}
</script>

<template>
  <div class="app-root">
    <!-- SVG defs for gooey dock -->
    <svg class="gooey-filter-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <filter id="gooey">
          <feGaussianBlur in="SourceGraphic" stdDeviation="10" result="blur" />
          <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 21 -9" result="goo" />
          <feComposite in="SourceGraphic" in2="goo" operator="atop" />
        </filter>
      </defs>
    </svg>

    <!-- L0: WebGL canvas -->
    <div class="layer-canvas" aria-hidden="true">
      <canvas ref="canvasRef" style="width:100%;height:100%;display:block;"></canvas>
      <div v-if="state.appTheme === 'eco'" style="position:absolute;inset:0;background:linear-gradient(180deg, #1a1918 0%, #141312 100%);"></div>
    </div>

    <!-- L1: underlay -->
    <div class="layer-underlay" aria-hidden="true"></div>
    <div class="grain-overlay" aria-hidden="true"></div>

    <!-- Intro -->
    <IntroOverlay v-if="state.introVisible" @dismiss="dismissIntro" @skip="dismissIntro" />

    <!-- Phone frame mode -->
    <div v-if="state.viewMode === 'phone'" class="layer-ui" style="z-index:10;">
      <div class="phone-frame-wrap">
        <div class="phone-frame">
          <div class="phone-notch"></div>
          <div class="phone-screen">
            <div class="layer-ui" style="position:absolute;inset:0;">
              <div class="depth-push-target" :class="{ pushed: depthPushed }">
                <!-- Header (compact in phone) -->
                <header class="app-header" style="padding: 0 12px; gap: 8px;">
                  <div class="brand" @click="goLibrary" role="button" tabindex="0">
                    <svg class="brand-mark" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                      <path d="M18 18h11c3.3 0 6 2.7 6 6v22c-1.6-1.8-3.8-2.8-6.2-2.8H18V18z" fill="currentColor" opacity="0.95"/>
                      <path d="M46 18H35c-3.3 0-6 2.7-6 6v22c1.6-1.8 3.8-2.8 6.2-2.8H46V18z" fill="currentColor" opacity="0.55"/>
                      <path d="M32 24v20" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.8"/>
                    </svg>
                    <div class="brand-text">
                      <div class="brand-name" style="font-size:18px;">FolioTide</div>
                    </div>
                  </div>
                  <div class="header-spacer"></div>
                  <button class="rbac-badge" @click="handleRbacCycle" :title="'Tier: ' + state.rbac">
                    <span class="dot"></span>
                    <span>{{ state.rbac }}</span>
                  </button>
                  <button class="icon-btn" @click="handleToggleViewMode" title="Switch to Desktop view" aria-label="Switch to Desktop view">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8"/></svg>
                  </button>
                </header>

                <main class="main-content">
                  <div class="view-scroll" v-if="state.route === 'library'">
                    <LibraryGrid
                      :books="state.books"
                      :filtered-books="filteredBooks"
                      :continue-book="continueBook"
                      :library-query="state.libraryQuery"
                      :library-shelf="state.libraryShelf"
                      :library-sort="state.librarySort"
                      :shelves="shelves"
                      :import-busy="state.importBusy"
                      @continue="handleContinue"
                      @open-book="openBook"
                      @open-sheet="openBookSheet"
                      @import-files="handleFileInputChange"
                      @drop-files="handleDrop"
                      @drag-over="handleDragOver"
                      @drag-leave="handleDragLeave"
                      @update:libraryQuery="handleSearchLibraryInput"
                      @update:libraryShelf="handleShelfChange"
                      @update:librarySort="handleSortChange"
                      @open-settings="openSettings"
                      @open-gatekeeper="openGatekeeper"
                      @open-download="openDownload"
                      @open-admin="openAdmin"
                      @share-shelf="copyShareShelfBundle"
                      @receive-share="receiveShareCode"
                      @import-catalog-book="importCatalogBook"
                      @import-from-url="importFromUrl"
                      :rbac="state.rbac"
                      :can-sprint="canSprint"
                      :can-pace="canPace"
                      :sources="state.catalogSources"
              :catalog-importing-key="state.catalogImportingKey"
                    />
                  </div>

                  <ReaderView
                    v-else-if="state.route === 'reader' && state.activeBook"
                    :book="state.activeBook"
                    :book-meta="activeBookMeta"
                    :chapter-index="state.activeChapterIndex"
                    :reader-mode="state.readerMode"
                    :font-size="state.fontSize"
                    :line-height="state.lineHeight"
                    :font-family="state.fontFamily"
                    :page-margin="state.pageMargin"
                    :publisher-styles="state.publisherStyles"
                    :annotations="state.annotations"
                    :percent="state.activePercent"
                    :restore-within-chapter="state.restoreWithinChapter"
                    :can-sprint="canSprint"
                    :can-focus="canFocus"
                    :can-pace="canPace"
                    @back="closeReader"
                    @prev-chapter="prevChapter"
                    @next-chapter="nextChapter"
                    @goto-chapter="goToChapter"
                    @open-toc="state.drawer = 'toc'"
                    @open-search="openSearch"
                    @open-pace="openPace"
                    @open-quote="openQuote"
                    @open-annotations="state.drawer = 'annotations'"
                    @open-settings="openSettings"
                    @cycle-highlight-color="cycleHighlightColor"
                    :highlight-color="state.highlightColor"
                    @start-sprint="startSprint()"
                    @start-focus="startFocus()"
                    @toggle-bookmark="addBookmark"
                    @highlight="addHighlight"
                    @set-reader-mode="setReaderMode"
                    @set-page-theme="setPageTheme"
                    @update:fontSize="(v) => updateReaderPref('fontSize', v)"
                    @update:lineHeight="(v) => updateReaderPref('lineHeight', v)"
                    @update:fontFamily="(v) => updateReaderPref('fontFamily', v)"
                    @update:pageMargin="(v) => updateReaderPref('pageMargin', v)"
                    @update:publisherStyles="(v) => updateReaderPref('publisherStyles', v)"
                    @percent-change="onReaderPercentChange"
                    :page-theme="state.pageTheme"
                  />

                  <SprintReader
                    v-else-if="state.route === 'sprint'"
                    :sprint="state.sprint"
                    :book-title="state.activeBook?.metadata?.title || state.activeBook?.title || 'Sprint'"
                    :chapter-title="currentChapter()?.title || ''"
                    @close="stopSprintAndResume"
                    @toggle="toggleSprint"
                    @step="sprintStep"
                    @set-wpm="setSprintWpm"
                    @jump="(i) => { state.sprint.index = i; }"
                  />

                  <FocusReader
                    v-else-if="state.route === 'focus'"
                    :sentences="state.focus.sentences"
                    :index="state.focus.index"
                    :book-title="state.activeBook?.title || 'Focus'"
                    :chapter-title="currentChapter()?.title || ''"
                    :theme="state.appTheme"
                    @close="exitFocus"
                    @advance="focusAdvance(1)"
                    @back="focusAdvance(-1)"
                    @jump="(i) => { state.focus.index = i; }"
                  />

                  <div v-else class="view-scroll">
                    <LibraryGrid
                      :books="state.books"
                      :filtered-books="filteredBooks"
                      :continue-book="continueBook"
                      :library-query="state.libraryQuery"
                      :library-shelf="state.libraryShelf"
                      :library-sort="state.librarySort"
                      :shelves="shelves"
                      :import-busy="state.importBusy"
                      @continue="handleContinue"
                      @open-book="openBook"
                      @open-sheet="openBookSheet"
                      @import-files="handleFileInputChange"
                      @drop-files="handleDrop"
                      @drag-over="handleDragOver"
                      @drag-leave="handleDragLeave"
                      @update:libraryQuery="handleSearchLibraryInput"
                      @update:libraryShelf="handleShelfChange"
                      @update:librarySort="handleSortChange"
                      @open-settings="openSettings"
                      @open-gatekeeper="openGatekeeper"
                      @open-download="openDownload"
                      @open-admin="openAdmin"
                      @share-shelf="copyShareShelfBundle"
                      @receive-share="receiveShareCode"
                      @import-catalog-book="importCatalogBook"
                      @import-from-url="importFromUrl"
                      :rbac="state.rbac"
                      :can-sprint="canSprint"
                      :can-pace="canPace"
                      :sources="state.catalogSources"
              :catalog-importing-key="state.catalogImportingKey"
                    />
                  </div>
                </main>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Desktop mode -->
    <div v-else class="layer-ui">
      <div class="depth-push-target" :class="{ pushed: depthPushed }">
        <!-- Header -->
        <header class="app-header">
          <div class="brand" @click="goLibrary" role="button" tabindex="0" @keydown.enter="goLibrary">
            <svg class="brand-mark" viewBox="0 0 64 64" fill="none" aria-hidden="true">
              <path d="M18 18h11c3.3 0 6 2.7 6 6v22c-1.6-1.8-3.8-2.8-6.2-2.8H18V18z" fill="currentColor" opacity="0.95"/>
              <path d="M46 18H35c-3.3 0-6 2.7-6 6v22c1.6-1.8 3.8-2.8 6.2-2.8H46V18z" fill="currentColor" opacity="0.55"/>
              <path d="M32 24v20" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.8"/>
            </svg>
            <div class="brand-text">
              <div class="brand-name">FolioTide</div>
              <div class="brand-tag">E-books & reading</div>
            </div>
          </div>

          <label class="header-search" v-if="state.route === 'library'">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
            <input
              data-library-search
              type="text"
              :value="state.libraryQuery"
              @input="handleSearchLibraryInput($event.target.value)"
              placeholder="Search your library..."
              aria-label="Search library"
            />
            <span class="search-kbd">/</span>
          </label>

          <div class="header-spacer"></div>

          <div class="header-actions">
            <div class="view-toggle" aria-label="View mode">
              <button class="view-toggle-btn" :class="{ active: state.viewMode === 'desktop' }" @click="state.viewMode = 'desktop'">
                <span class="label">Desktop</span>
                <span v-if="state.viewMode !== 'desktop'" class="sr-only">Desktop</span>
              </button>
              <button class="view-toggle-btn" :class="{ active: state.viewMode === 'phone' }" @click="state.viewMode = 'phone'">
                <span class="label">Mobile APK Frame Preview</span>
                <span v-if="state.viewMode !== 'phone'" class="sr-only">Mobile APK Frame Preview</span>
              </button>
            </div>

            <button class="theme-btn" @click="handleThemeButton" :title="'Theme: ' + themeLabel(state.appTheme)" aria-label="Cycle app theme">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <circle cx="12" cy="12" r="4"/>
                <path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8 6 18M18 6l1.8-1.8"/>
              </svg>
            </button>

            <button class="rbac-badge" @click="handleRbacCycle" :title="'Click to switch tier (Standard / Pro / Admin)'">
              <span class="dot"></span>
              <span>{{ state.rbac }}</span>
            </button>

            <button class="icon-btn" @click="handleOpenDownload" title="Download Hub" aria-label="Download Hub">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path d="M12 3v12"/>
                <path d="M7 11l5 5 5-5"/>
                <path d="M5 19h14"/>
              </svg>
            </button>

            <button class="icon-btn" @click="handleOpenGatekeeper" title="Permissions & sensors" aria-label="Permissions and sensors">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z"/>
                <path d="M9.5 12l1.8 1.8 3.7-4"/>
              </svg>
            </button>
          </div>
        </header>

        <!-- Main -->
        <main class="main-content">
          <div class="view-scroll" v-if="state.route === 'library'">
            <LibraryGrid
              :books="state.books"
              :filtered-books="filteredBooks"
              :continue-book="continueBook"
              :library-query="state.libraryQuery"
              :library-shelf="state.libraryShelf"
              :library-sort="state.librarySort"
              :shelves="shelves"
              :import-busy="state.importBusy"
              :rbac="state.rbac"
              :can-sprint="canSprint"
              :can-pace="canPace"
              :sources="state.catalogSources"
              :catalog-importing-key="state.catalogImportingKey"
              @continue="handleContinue"
              @open-book="openBook"
              @open-sheet="openBookSheet"
              @import-files="handleFileInputChange"
              @drop-files="handleDrop"
              @drag-over="handleDragOver"
              @drag-leave="handleDragLeave"
              @update:libraryQuery="handleSearchLibraryInput"
              @update:libraryShelf="handleShelfChange"
              @update:librarySort="handleSortChange"
              @open-settings="openSettings"
              @open-gatekeeper="openGatekeeper"
              @open-download="openDownload"
              @open-admin="openAdmin"
              @share-shelf="copyShareShelfBundle"
              @receive-share="receiveShareCode"
                      @import-catalog-book="importCatalogBook"
                      @import-from-url="importFromUrl"
            />
          </div>

          <ReaderView
            v-else-if="state.route === 'reader' && state.activeBook"
            :book="state.activeBook"
            :book-meta="activeBookMeta"
            :chapter-index="state.activeChapterIndex"
            :reader-mode="state.readerMode"
            :font-size="state.fontSize"
            :line-height="state.lineHeight"
            :font-family="state.fontFamily"
            :page-margin="state.pageMargin"
            :publisher-styles="state.publisherStyles"
            :annotations="state.annotations"
            :percent="state.activePercent"
            :restore-within-chapter="state.restoreWithinChapter"
            :page-theme="state.pageTheme"
            :can-sprint="canSprint"
            :can-focus="canFocus"
            :can-pace="canPace"
            @back="closeReader"
            @prev-chapter="prevChapter"
            @next-chapter="nextChapter"
            @goto-chapter="goToChapter"
            @open-toc="state.drawer = 'toc'"
            @open-search="openSearch"
            @open-pace="openPace"
            @open-quote="openQuote"
            @open-annotations="state.drawer = 'annotations'"
            @open-settings="openSettings"
            @cycle-highlight-color="cycleHighlightColor"
            :highlight-color="state.highlightColor"
            @start-sprint="startSprint()"
            @start-focus="startFocus()"
            @toggle-bookmark="addBookmark"
            @highlight="addHighlight"
            @set-reader-mode="setReaderMode"
            @set-page-theme="setPageTheme"
            @update:fontSize="(v) => updateReaderPref('fontSize', v)"
            @update:lineHeight="(v) => updateReaderPref('lineHeight', v)"
            @update:fontFamily="(v) => updateReaderPref('fontFamily', v)"
            @update:pageMargin="(v) => updateReaderPref('pageMargin', v)"
            @update:publisherStyles="(v) => updateReaderPref('publisherStyles', v)"
            @percent-change="onReaderPercentChange"
          />

          <SprintReader
            v-else-if="state.route === 'sprint'"
            :sprint="state.sprint"
            :book-title="state.activeBook?.title || 'Sprint'"
            :chapter-title="currentChapter()?.title || ''"
            @close="stopSprintAndResume"
            @toggle="toggleSprint"
            @step="sprintStep"
            @set-wpm="setSprintWpm"
            @jump="(i) => { state.sprint.index = i; }"
          />

          <FocusReader
            v-else-if="state.route === 'focus'"
            :sentences="state.focus.sentences"
            :index="state.focus.index"
            :book-title="state.activeBook?.title || 'Focus'"
            :chapter-title="(state.activeBook?.chapters?.[state.focus.chapterIndex]?.title) || ''"
            :theme="state.appTheme"
            @close="exitFocus"
            @advance="focusAdvance(1)"
            @back="focusAdvance(-1)"
            @jump="(i) => { state.focus.index = i; }"
          />
        </main>
      </div>

      <!-- Drawers (L2) -->
      <div v-if="state.drawer" class="drawer-overlay" :class="{ left: state.drawer === 'toc', center: state.drawer === 'quote' }">
        <div class="drawer-backdrop" @click="closeDrawer"></div>

        <TOCDrawer
          v-if="state.drawer === 'toc' && state.activeBook"
          :book="state.activeBook"
          :current-chapter-index="state.activeChapterIndex"
          @close="closeDrawer"
          @select="onChapterSelect"
        />

        <SearchDrawer
          v-else-if="state.drawer === 'search' && state.activeBook"
          :query="state.searchQuery"
          :results="state.searchResults"
          :busy="state.searchBusy"
          @close="closeDrawer"
          @update:query="(v) => { state.searchQuery = v; }"
          @select="goToSearchResult"
        />

        <PaceLineDrawer
          v-else-if="state.drawer === 'pace'"
          :book="state.activeBook"
          :sessions="state.sessions.filter(s => !state.activeBookId || s.bookId === state.activeBookId)"
          :pace="paceStatsForActiveBook()"
          :daily-goal-minutes="state.dailyGoalMinutes"
          @close="closeDrawer"
          @update:dailyGoalMinutes="(v) => { state.dailyGoalMinutes = Number(v); persistSettings(); }"
        />

        <QuoteCardStudio
          v-else-if="state.drawer === 'quote'"
          :book="state.activeBook"
          :default-text="state.quoteSeedText || ''"
          @close="closeDrawer"
        />

        <BookSheet
          v-else-if="state.drawer === 'book' && selectedBook"
          :book="selectedBook"
          :annotations="[]"
          @close="closeDrawer"
          @open="handleOpenFromSheet"
          @delete="handleDeleteBook"
          @export-json="exportAnnotationsJson"
          @export-md="exportAnnotationsMarkdown"
          @copy-share="copySharePack"
        />

        <SettingsDrawer
          v-else-if="state.drawer === 'settings'"
          :app-theme="state.appTheme"
          :page-theme="state.pageTheme"
          :rbac="state.rbac"
          :assist="state.assist"
          :reader-mode="state.readerMode"
          :font-size="state.fontSize"
          :line-height="state.lineHeight"
          :font-family="state.fontFamily"
          :page-margin="state.pageMargin"
          :publisher-styles="state.publisherStyles"
          :daily-goal-minutes="state.dailyGoalMinutes"
          :sprint-wpm="state.sprint.wpm"
          @close="closeDrawer"
          @set-app-theme="(v) => { state.appTheme = v; }"
          @set-page-theme="(v) => { state.pageTheme = v; persistSettings(); }"
          @set-rbac="(v) => { state.rbac = v; persistSettings(); }"
          @set-assist="(v) => { state.assist = v; }"
          @set-reader-mode="(v) => { state.readerMode = v; persistSettings(); }"
          @update:fontSize="(v) => updateReaderPref('fontSize', v)"
          @update:lineHeight="(v) => updateReaderPref('lineHeight', v)"
          @update:fontFamily="(v) => updateReaderPref('fontFamily', v)"
          @update:pageMargin="(v) => updateReaderPref('pageMargin', v)"
          @update:publisherStyles="(v) => updateReaderPref('publisherStyles', v)"
          @update:dailyGoalMinutes="(v) => { state.dailyGoalMinutes = Number(v); persistSettings(); }"
          @update:sprintWpm="(v) => { state.sprint.wpm = Number(v); persistSettings(); }"
        />

        <AnnotationPanel
          v-else-if="state.drawer === 'annotations'"
          :annotations="state.annotations"
          :book="state.activeBook"
          @close="closeDrawer"
          @delete="removeAnnotation"
          @jump="(ann) => { /* jump by chapter */ if (ann.chapterHref) { const idx = state.activeBook?.chapters?.findIndex(c => c.href === ann.chapterHref); if (idx >= 0) goToChapter(idx); } state.drawer = null; }"
        />
      </div>

      <!-- Modals (L3) -->
      <div v-if="state.modal" class="layer-modal">
        <div class="modal-backdrop" @click="closeModal"></div>

        <Gatekeeper
          v-if="state.modal === 'gatekeeper'"
          :permissions="state.permissions"
          @close="closeModal"
          @request-notifications="requestNotifications"
          @simulate-notifications="simulateNotifications"
          @request-gyroscope="requestGyroscope"
          @simulate-gyroscope="simulateGyroscope"
          @request-haptics="requestHaptics"
          @simulate-haptics="simulateHaptics"
          @request-camera="requestCamera"
          @simulate-camera="simulateCamera"
          @request-microphone="requestMicrophone"
          @simulate-microphone="simulateMicrophone"
          @request-persistent-storage="requestPersistentStorage"
          @simulate-persistent-storage="simulatePersistentStorage"
        />

        <DownloadHub
          v-else-if="state.modal === 'download'"
          :version="APP_VERSION"
          :package-id="PACKAGE_ID"
          @close="closeModal"
        />

        <AdminInspector
          v-else-if="state.modal === 'admin'"
          :books="state.books"
          :active-book="state.activeBook"
          :outbox-depth="state.outboxDepth"
          :permissions="state.permissions"
          @close="closeModal"
        />

        <div v-else-if="state.modal === 'share'" class="modal-panel glass-strong glass-refract" style="width:min(760px, 100%);">
          <div class="modal-header">
            <div>
              <div class="modal-title">{{ state.sharePreviewTitle || 'Share code' }}</div>
              <div class="modal-sub">FOLIO-TIDE://v1 share code (base64url JSON). Copy it, or let someone scan the QR.</div>
            </div>
            <button class="icon-btn" @click="closeModal" aria-label="Close">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
            </button>
          </div>
          <div style="display:flex; gap:24px; flex-wrap:wrap; align-items:flex-start;">
            <div v-if="state.sharePreviewQr" class="qr-box" style="width:200px; height:200px; flex-shrink:0;" v-html="state.sharePreviewQr"></div>
            <div style="flex:1; min-width:240px;">
              <p style="font-size:13px; color:var(--text-muted); line-height:1.7; margin-bottom:10px;">
                This code was copied to your clipboard (when permitted). You can also paste it into another FolioTide via <span class="mono">Receive code</span> on the Library screen, or open it as a URL with <span class="mono">?pack=</span>.
              </p>
              <textarea class="text-input mono" readonly :value="state.sharePreviewCode" style="min-height:160px; font-size:10px; line-height:1.5;"></textarea>
            </div>
          </div>
        </div>
      </div>
    </div>

    <ToastStack :toasts="state.toasts" />
  </div>
</template>
