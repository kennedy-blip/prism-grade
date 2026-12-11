<script setup>
import { computed, ref } from 'vue';
import { coverGradient, formatPercent } from '../lib/utils.js';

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

    <p style="margin-top:28px; font-size:12px; color:var(--text-faint); line-height:1.7; max-width: 900px;">
      Bundled classics are real public-domain texts (Project Gutenberg), labelled honestly. Discovery = your EPUB imports + bundled classics. No fake bookstore, no "millions of titles" claim.
    </p>
  </div>
</template>
