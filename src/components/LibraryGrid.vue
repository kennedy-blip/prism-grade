<script setup>
import { computed, ref } from 'vue';
import { coverGradient, formatPercent } from '../lib/utils.js';

const catalogQuery = ref('');
const catalogResults = ref([]);
const catalogBusy = ref(false);
const catalogError = ref('');
const catalogSearched = ref(false);
let catalogTimer = null;

async function searchCatalog() {
  const q = catalogQuery.value.trim();
  if (!q) {
    catalogResults.value = [];
    catalogSearched.value = false;
    catalogError.value = '';
    return;
  }
  catalogBusy.value = true;
  catalogError.value = '';
  catalogSearched.value = true;
  try {
    const url = 'https://openlibrary.org/search.json?' + new URLSearchParams({
      q,
      limit: '8',
      fields: 'key,title,author_name,first_publish_year,edition_count,ebook_access,ia,cover_i,subject,id_project_gutenberg',
    }).toString();
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('Search failed (' + res.status + ')');
    const data = await res.json();
    const docs = Array.isArray(data.docs) ? data.docs : [];
    catalogResults.value = docs.map((d) => {
      const title = d.title || 'Untitled';
      const author = Array.isArray(d.author_name) ? d.author_name.slice(0, 2).join(', ') : (d.author_name || 'Unknown author');
      const year = d.first_publish_year || '';
      const editions = d.edition_count || 0;
      const key = d.key || '';
      const ia = Array.isArray(d.ia) ? d.ia.find(x => typeof x === 'string' && x.length > 0) : (typeof d.ia === 'string' ? d.ia : '');
      const gutenbergId = Array.isArray(d.id_project_gutenberg)
        ? String(d.id_project_gutenberg.find(x => String(x).trim()) || '').trim()
        : (d.id_project_gutenberg ? String(d.id_project_gutenberg).trim() : '');
      const coverId = d.cover_i;
      const coverUrl = coverId ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg` : '';
      // Prefer Internet Archive page when available, else Open Library work page.
      const readUrl = ia
        ? `https://archive.org/details/${encodeURIComponent(ia)}`
        : (key ? `https://openlibrary.org${key}` : '');
      const gutenbergUrl = `https://www.gutenberg.org/ebooks/search/?query=${encodeURIComponent(title + ' ' + (Array.isArray(d.author_name) ? d.author_name[0] : ''))}`;
      const ebookAccess = d.ebook_access || '';
      // We can attempt in-app import when we have an IA id (public/borrowable metadata is imperfect)
      // or a Gutenberg id. The server/proxy will return a clear error if no EPUB exists.
      const canImport = Boolean(ia || gutenbergId);
      const importSource = ia ? { source: 'archive', ia } : (gutenbergId ? { source: 'gutenberg', id: gutenbergId } : null);
      return { title, author, year, editions, readUrl, gutenbergUrl, coverUrl, key, ia, gutenbergId, ebookAccess, canImport, importSource };
    });
  } catch (e) {
    console.error('Catalog search failed', e);
    catalogError.value = 'Could not reach Open Library right now. Check your connection, or use the source links below.';
    catalogResults.value = [];
  } finally {
    catalogBusy.value = false;
  }
}

function onCatalogInput(e) {
  catalogQuery.value = e.target.value;
  window.clearTimeout(catalogTimer);
  const v = catalogQuery.value.trim();
  if (!v) {
    catalogResults.value = [];
    catalogSearched.value = false;
    catalogError.value = '';
    return;
  }
  catalogTimer = window.setTimeout(() => { searchCatalog(); }, 450);
}

function onCatalogKeydown(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    window.clearTimeout(catalogTimer);
    searchCatalog();
  }
}

const linkImportUrl = ref('');
const linkImportBusyLocal = ref(false);

function onImportCatalogBook(result) {
  if (!result || !result.importSource) return;
  emit('import-catalog-book', {
    ...result.importSource,
    title: result.title,
    author: result.author,
    coverUrl: result.coverUrl || '',
    key: result.key || result.ia || result.gutenbergId || result.title,
  });
}

function onImportFromUrl() {
  const url = linkImportUrl.value.trim();
  if (!url) return;
  emit('import-from-url', { url });
}

function isCatalogImporting(result) {
  const key = result?.key || result?.ia || result?.gutenbergId || result?.title;
  return props.catalogImportingKey && key && props.catalogImportingKey === key;
}

function openExternal(url) {
  if (!url) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

const props = defineProps({
  books: { type: Array, default: () => [] },
  filteredBooks: { type: Array, default: () => [] },
  continueBook: { type: Object, default: null },
  libraryQuery: { type: String, default: '' },
  libraryShelf: { type: String, default: 'all' },
  librarySort: { type: String, default: 'recent' },
  shelves: { type: Array, default: () => [] },
  importBusy: { type: Boolean, default: false },
  rbac: { type: String, default: 'Professional' },
  canSprint: { type: Boolean, default: true },
  canPace: { type: Boolean, default: true },
  sources: { type: Array, default: () => [] },
  catalogImportingKey: { type: String, default: '' },
});

const emit = defineEmits([
  'continue',
  'open-book',
  'open-sheet',
  'import-files',
  'drop-files',
  'drag-over',
  'drag-leave',
  'update:libraryQuery',
  'update:libraryShelf',
  'update:librarySort',
  'open-settings',
  'open-gatekeeper',
  'open-download',
  'open-admin',
  'share-shelf',
  'receive-share',
  'import-catalog-book',
  'import-from-url',
]);

const fileInput = ref(null);

const continueProgress = computed(() => {
  const p = props.continueBook?.progress?.percent?.value || 0;
  return Math.round(p * 100);
});

function onPickImport() {
  fileInput.value?.click();
}

function onFileChange(e) {
  emit('import-files', e);
}

function progressOf(book) {
  return Math.round((book?.progress?.percent?.value || 0) * 100);
}

function isContinueBook(book) {
  return props.continueBook && book.id === props.continueBook.id;
}

function coverStyle(book) {
  const g = coverGradient(book.title || 'book');
  return { '--cover-a': g.a, '--cover-b': g.b };
}
</script>

<template>
  <div class="library-view">
    <div class="library-hero">
      <div class="library-hero-left">
        <div class="eyebrow">Your library</div>
        <h1 class="hero-title">Read. <span class="accent-word">Sprint.</span> Focus.</h1>
        <p class="hero-sub">
          A Kindle-class reader and library — real EPUBs, themes, highlights, RSVP speed reading, Focus-Reader, pace analytics, and quote-card export. Every premium feature, free.
        </p>
      </div>
      <div class="hero-actions">
        <button v-if="continueBook" class="continue-pill" @click="emit('continue')" aria-label="Continue reading">
          <span class="pill-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5l11 7-11 7V5z"/></svg>
          </span>
          <span class="pill-meta">
            <span class="pill-label">Continue reading</span>
            <span class="pill-sub">{{ continueBook.title }} · {{ continueProgress }}%</span>
          </span>
        </button>
        <button class="pill-btn" @click="onPickImport">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M5 19h14"/></svg>
          <span>{{ importBusy ? 'Importing…' : 'Import EPUB' }}</span>
        </button>
      </div>
    </div>

    <div class="library-toolbar">
      <div class="shelf-chips" aria-label="Shelves">
        <button class="chip" :class="{ active: libraryShelf === 'all' }" @click="emit('update:libraryShelf', 'all')">
          All <span class="count">{{ books.length }}</span>
        </button>
        <button
          v-for="s in shelves"
          :key="s"
          class="chip"
          :class="{ active: libraryShelf === s }"
          @click="emit('update:libraryShelf', s)"
        >
          {{ s }}
        </button>
        <button class="chip" :class="{ active: libraryShelf === 'public-domain' }" @click="emit('update:libraryShelf', 'public-domain')">
          Public domain
        </button>
      </div>

      <div class="toolbar-right">
        <button class="pill-btn sm ghost" @click="emit('share-shelf')" title="Copy a FOLIO-TIDE://v1 shelf bundle">Share shelf</button>
        <button class="pill-btn sm ghost" @click="emit('receive-share')" title="Paste a FOLIO-TIDE://v1 share code">Receive code</button>
        <button class="pill-btn sm ghost" @click="emit('open-download')" title="Download the Android APK">Get APK</button>
        <select class="sort-select" :value="librarySort" @change="emit('update:librarySort', $event.target.value)" aria-label="Sort books">
          <option value="recent">Sort: Recent</option>
          <option value="title">Sort: Title</option>
          <option value="author">Sort: Author</option>
          <option value="progress">Sort: Progress</option>
        </select>
        <button class="icon-btn" @click="emit('open-settings')" title="Settings" aria-label="Settings">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/><path d="M19 12a7 7 0 0 0-.1-1l2.1-1.6-1.5-2.6-2.4 1a7 7 0 0 0-1.7-1l-.3-2.6h-3l-.3 2.6a7 7 0 0 0-1.7 1l-2.4-1-1.5 2.6L5.1 11a7 7 0 0 0 0 2l-2.1 1.6 1.5 2.6 2.4-1c.5.4 1.1.8 1.7 1l.3 2.6h3l.3-2.6c.6-.2 1.2-.6 1.7-1l2.4 1 1.5-2.6L18.9 13c.1-.3.1-.7.1-1z"/></svg>
        </button>
        <button v-if="rbac === 'Admin'" class="icon-btn" @click="emit('open-admin')" title="Admin Inspector" aria-label="Admin Inspector">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="8" cy="7" r="1.5" fill="currentColor"/><circle cx="15" cy="12" r="1.5" fill="currentColor"/><circle cx="10" cy="17" r="1.5" fill="currentColor"/></svg>
        </button>
      </div>
    </div>

    <div class="book-grid">
      <!-- Import card -->
      <div
        class="import-card"
        @click="onPickImport"
        @dragover="emit('drag-over', $event)"
        @dragleave="emit('drag-leave', $event)"
        @drop="emit('drop-files', $event)"
        role="button"
        tabindex="0"
        @keydown.enter="onPickImport"
        aria-label="Import EPUB"
      >
        <div class="import-icon" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M5 19h14"/></svg>
        </div>
        <div class="import-title">Import an EPUB</div>
        <div class="import-sub">Drag &amp; drop a real <span class="mono">.epub</span> file here, or tap to browse. Real EPUB support (OCF/OPF/NCX/NAV).</div>
      </div>

      <!-- Book cards -->
      <article
        v-for="book in filteredBooks"
        :key="book.id"
        class="book-card"
        @click="emit('open-book', book.id)"
        @contextmenu.prevent="emit('open-sheet', book.id)"
        role="button"
        tabindex="0"
        @keydown.enter="emit('open-book', book.id)"
      >
        <div class="book-cover" :style="coverStyle(book)">
          <img v-if="book.coverDataUrl" :src="book.coverDataUrl" :alt="book.title + ' cover'" loading="lazy" />
          <div v-else class="cover-fallback">
            <div class="cover-author">{{ book.author || 'Unknown author' }}</div>
            <div>
              <div class="cover-title">{{ book.title || 'Untitled' }}</div>
              <div class="cover-ornament"></div>
            </div>
          </div>
          <div class="cover-spine" aria-hidden="true"></div>
          <div class="book-progress-bar" aria-hidden="true">
            <div class="fill" :style="{ width: progressOf(book) + '%' }"></div>
          </div>
        </div>
        <div class="book-card-meta">
          <div class="book-card-title">{{ book.title }}</div>
          <div class="book-card-author">{{ book.author }}</div>
          <div class="book-card-row">
            <span class="book-badge" v-if="isContinueBook(book)">{{ progressOf(book) }}% · CONTINUE</span>
            <span class="book-badge muted" v-else-if="book.sampler">Sampler</span>
            <span v-else>{{ progressOf(book) }}%</span>
            <span class="muted" style="font-size:10px; text-align:right; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width: 60%;">{{ book.licence || '' }}</span>
          </div>
        </div>
      </article>
    </div>

    <input
      ref="fileInput"
      type="file"
      accept=".epub,application/epub+zip"
      multiple
      style="display:none"
      @change="onFileChange"
    />

    <section class="sources-section" aria-labelledby="free-sources-heading">
      <div class="sources-head">
        <div>
          <div class="eyebrow">Free &amp; legal sources</div>
          <h2 id="free-sources-heading" class="sources-title">Discover more books</h2>
          <p class="sources-sub">
            FolioTide ships with a curated shelf of public-domain classics you can read right now. Want more? Search free catalogues and grab an EPUB from a trusted source — then import it here in one tap.
          </p>
        </div>
        <div class="sources-count" v-if="books.length">{{ books.length }} in your library</div>
      </div>

      <div class="catalog-search" role="search" aria-label="Search free books">
        <div class="catalog-search-bar">
          <span class="catalog-search-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          </span>
          <input
            class="catalog-search-input"
            type="search"
            :value="catalogQuery"
            @input="onCatalogInput"
            @keydown="onCatalogKeydown"
            placeholder="Search free books by title or author (e.g. Jane Austen, Sherlock Holmes)…"
            aria-label="Search free books"
            autocomplete="off"
            spellcheck="false"
          />
          <button class="pill-btn sm catalog-search-btn" @click="searchCatalog" :disabled="catalogBusy || !catalogQuery.trim()">
            {{ catalogBusy ? 'Searching…' : 'Search' }}
          </button>
        </div>
        <div class="catalog-search-meta">
          <span>Powered by <a class="inline-link" href="https://openlibrary.org" target="_blank" rel="noopener noreferrer">Open Library</a>. Pick a result to read it here, or use the source links.</span>
          <span v-if="catalogSearched && !catalogBusy && catalogResults.length" class="catalog-result-count">{{ catalogResults.length }} result{{ catalogResults.length === 1 ? '' : 's' }}</span>
        </div>

        <div class="catalog-link-import">
          <label class="catalog-link-label" for="catalog-link-input">Have a book link?</label>
          <div class="catalog-link-row">
            <input
              id="catalog-link-input"
              class="catalog-link-input"
              type="url"
              v-model="linkImportUrl"
              placeholder="Paste an EPUB link (Gutenberg, Internet Archive, Standard Ebooks…) "
              spellcheck="false"
              autocomplete="off"
              @keydown.enter.prevent="onImportFromUrl"
            />
            <button class="pill-btn sm" :disabled="!linkImportUrl.trim() || !!catalogImportingKey" @click="onImportFromUrl">
              {{ catalogImportingKey && catalogImportingKey.startsWith('url:') ? 'Importing…' : 'Read link' }}
            </button>
          </div>
          <div class="catalog-link-hint">Paste a direct <span class="mono">.epub</span> URL from a supported free source and FolioTide will import it into your library for reading &amp; notes (saved offline).</div>
        </div>
      </div>

      <div v-if="catalogError" class="catalog-error" role="status">{{ catalogError }}</div>

      <div v-if="catalogSearched && !catalogBusy && !catalogError && catalogResults.length === 0" class="catalog-empty" role="status">
        No results for “{{ catalogQuery.trim() }}”. Try a different title/author, or browse the sources below.
      </div>

      <div v-if="catalogResults.length" class="catalog-results" aria-label="Search results">
        <article v-for="r in catalogResults" :key="r.key || r.title + r.author" class="catalog-result">
          <div class="catalog-result-cover" :style="r.coverUrl ? {} : { background: 'linear-gradient(160deg, rgba(214,178,124,0.18), rgba(20,24,32,0.6))' }">
            <img v-if="r.coverUrl" :src="r.coverUrl" :alt="r.title + ' cover'" loading="lazy" />
            <div v-else class="catalog-result-cover-fallback" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 4h11a2 2 0 0 1 2 2v12.5a.5.5 0 0 1-.8.4L14 16H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M8 7h6M8 10h4"/></svg>
            </div>
          </div>
          <div class="catalog-result-body">
            <div class="catalog-result-title" :title="r.title">{{ r.title }}</div>
            <div class="catalog-result-author">{{ r.author }}<span v-if="r.year"> · {{ r.year }}</span></div>
            <div class="catalog-result-meta">
              <span v-if="r.editions" class="catalog-pill">{{ r.editions }} edition{{ r.editions === 1 ? '' : 's' }}</span>
              <span v-if="r.ebookAccess === 'public'" class="catalog-pill public">Public domain / open</span>
              <span v-else-if="r.ebookAccess === 'borrowable'" class="catalog-pill borrow">Borrowable</span>
            </div>
            <div class="catalog-result-actions">
              <button
                v-if="r.canImport"
                class="catalog-action primary catalog-action-btn"
                :disabled="!!catalogImportingKey"
                @click="onImportCatalogBook(r)"
                :title="r.importSource?.source === 'gutenberg' ? 'Fetch from Project Gutenberg and open in FolioTide' : 'Fetch the EPUB and open it in FolioTide'"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M5 19h14"/></svg>
                <span>{{ isCatalogImporting(r) ? 'Importing…' : 'Read in FolioTide' }}</span>
              </button>
              <a v-if="r.readUrl" class="catalog-action" :href="r.readUrl" target="_blank" rel="noopener noreferrer">
                <span>{{ r.ia ? 'Internet Archive' : 'Open Library' }}</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>
              </a>
              <a class="catalog-action" :href="r.gutenbergUrl" target="_blank" rel="noopener noreferrer">
                <span>Gutenberg</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>
              </a>
            </div>
          </div>
        </article>
      </div>

      <div class="sources-grid">
        <a
          v-for="s in sources"
          :key="s.id"
          class="source-card"
          :href="s.url"
          target="_blank"
          rel="noopener noreferrer"
          :title="s.description"
        >
          <div class="source-card-top">
            <span class="source-badge">{{ s.badge || 'Free' }}</span>
            <svg class="source-external" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>
          </div>
          <div class="source-name">{{ s.name }}</div>
          <div class="source-desc">{{ s.description }}</div>
          <div class="source-cta">
            <span>Browse library</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>
          </div>
        </a>
      </div>

      <div class="sources-note">
        <span class="sources-note-icon" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
        </span>
        <span>
          <strong>Tip:</strong> Use <em>Read in FolioTide</em> to pull a public-domain EPUB into your library for reading, notes, highlights, and offline access. You can also paste a direct <span class="mono">.epub</span> link above, or <button class="inline-link" @click="onPickImport">import an EPUB file</button> from your device.
        </span>
      </div>
    </section>

    <p style="margin-top:28px; font-size:12px; color:var(--text-faint); line-height:1.7; max-width: 980px;">
      Bundled classics are real public-domain texts sourced from Project Gutenberg and labelled honestly. Discovery = your EPUB imports + the curated public-domain shelf. No fake bookstore, no "millions of titles" claim, no locked content.
    </p>
  </div>
</template>
