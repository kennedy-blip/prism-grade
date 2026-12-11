<script setup>
import { ref, onMounted, computed } from 'vue';
import { getAnnotationsForBook, updateBookProgress } from '../db/vault.js';
import { annotationsToJson, annotationsToMarkdown } from '../db/vault.js';
import { buildAnnotationPack, makeShareCode, makeShareQrSvg } from '../lib/share.js';
import { downloadText } from '../lib/utils.js';

const props = defineProps({
  book: { type: Object, required: true },
});
const emit = defineEmits(['close', 'open', 'delete', 'export-json', 'export-md', 'copy-share']);

const annotations = ref([]);
const loading = ref(true);
const shareCode = ref('');
const shareQr = ref('');

onMounted(async () => {
  try {
    annotations.value = await getAnnotationsForBook(props.book.id);
  } finally {
    loading.value = false;
  }
});

const progressPct = computed(() => Math.round((props.book?.progress?.percent?.value || 0) * 100));

function exportJson() {
  const json = annotationsToJson(props.book, annotations.value);
  downloadText(JSON.stringify(json, null, 2), slug(props.book.title) + '-annotations.json', 'application/json');
}
function exportMd() {
  const md = annotationsToMarkdown(props.book, annotations.value);
  downloadText(md, slug(props.book.title) + '-annotations.md', 'text/markdown;charset=utf-8');
}
async function copyShare() {
  const pack = buildAnnotationPack({ book: props.book, annotations: annotations.value });
  const code = makeShareCode(pack);
  shareCode.value = code;
  try {
    shareQr.value = makeShareQrSvg(code);
  } catch (e) {
    shareQr.value = '';
  }
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    downloadText(code, slug(props.book.title) + '-share-code.txt', 'text/plain;charset=utf-8');
  }
}
async function resetProgress() {
  await updateBookProgress(props.book.id, { cfi: null, percent: 0, lastOpened: Date.now() });
  emit('close');
}

function slug(s) {
  return String(s || 'book').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'book';
}
</script>

<template>
  <aside class="drawer-panel glass-strong glass-refract" aria-label="Book details">
    <div class="drawer-header">
      <div>
        <div class="drawer-title">{{ book.title }}</div>
        <div class="drawer-sub">{{ book.author }} · {{ book.licence || 'Imported EPUB' }}</div>
      </div>
      <button class="icon-btn" @click="emit('close')" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>

    <div class="drawer-section">
      <div style="display:flex; gap:16px; align-items:flex-start;">
        <div style="width:110px; flex-shrink:0;">
          <div class="book-cover" style="width:110px; aspect-ratio:2/3; border-radius:6px 10px 10px 6px;">
            <img v-if="book.coverDataUrl" :src="book.coverDataUrl" :alt="book.title" style="width:100%;height:100%;object-fit:cover;" />
            <div v-else class="cover-fallback">
              <div class="cover-author">{{ book.author }}</div>
              <div>
                <div class="cover-title" style="font-size:16px;">{{ book.title }}</div>
                <div class="cover-ornament"></div>
              </div>
            </div>
          </div>
        </div>
        <div style="min-width:0;">
          <div class="kv-row"><span class="kv-key">Progress</span><span class="kv-val">{{ progressPct }}%</span></div>
          <div class="kv-row"><span class="kv-key">Chapters</span><span class="kv-val">{{ (book.spine || []).length }}</span></div>
          <div class="kv-row"><span class="kv-key">TOC entries</span><span class="kv-val">{{ (book.toc || []).length }}</span></div>
          <div class="kv-row"><span class="kv-key">Format</span><span class="kv-val">EPUB</span></div>
        </div>
      </div>
    </div>

    <div class="drawer-section" style="display:flex; gap:8px; flex-wrap:wrap;">
      <button class="pill-btn primary" @click="emit('open', book.id)">Open</button>
      <button class="pill-btn" @click="exportJson">Export JSON</button>
      <button class="pill-btn" @click="exportMd">Export Markdown</button>
      <button class="pill-btn" @click="copyShare">Copy share pack + QR</button>
    </div>

    <div v-if="shareCode" class="drawer-section">
      <div class="drawer-section-title">FOLIO-TIDE://v1 share code</div>
      <p style="font-size:12px; color:var(--text-muted); line-height:1.6; margin-bottom:10px;">Annotation pack for <em>{{ book.title }}</em>. Copied to clipboard (or downloaded as a file).</p>
      <div v-if="shareQr" class="qr-box" style="width:180px; height:180px; margin-bottom:10px;" v-html="shareQr"></div>
      <textarea class="text-input mono" readonly :value="shareCode" style="min-height:88px; font-size:10px; line-height:1.5;"></textarea>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-title">Annotations ({{ annotations.length }})</div>
      <div v-if="loading" class="muted" style="font-size:13px;">Loading…</div>
      <div v-else-if="annotations.length === 0" class="muted" style="font-size:13px; line-height:1.7;">No annotations yet. Highlight text in the reader to create one.</div>
      <div v-else style="display:flex; flex-direction:column; gap:10px; max-height:280px; overflow:auto;">
        <div v-for="a in annotations" :key="a.id" style="padding:12px; border:1px solid var(--border); border-radius:12px; background:rgba(255,255,255,0.02);">
          <div style="font-size:10px; color:var(--text-faint); text-transform:uppercase; letter-spacing:0.06em; margin-bottom:6px;">{{ a.type }} · {{ a.color }}</div>
          <div v-if="a.quoteText" style="font-size:13px; color:var(--text); line-height:1.6; margin-bottom:6px;">“{{ a.quoteText }}”</div>
          <div v-if="a.note" style="font-size:12px; color:var(--text-muted); line-height:1.6;">{{ a.note }}</div>
          <div v-if="a.cfi" class="mono" style="font-size:10px; color:var(--text-faint); margin-top:6px; word-break:break-all;">{{ a.cfi }}</div>
        </div>
      </div>
    </div>

    <div class="drawer-section" style="margin-top:auto;">
      <button class="pill-btn ghost" @click="resetProgress" style="color:var(--text-muted);">Reset progress</button>
      <button class="pill-btn ghost" @click="emit('delete', book.id)" style="color:#f09a8c;">Remove from library</button>
    </div>
  </aside>
</template>
