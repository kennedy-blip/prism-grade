<script setup>
const props = defineProps({
  query: { type: String, default: '' },
  results: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
});
const emit = defineEmits(['close', 'update:query', 'select']);

function highlightSnippet(snippet, q) {
  const s = String(snippet || '');
  const query = String(q || '').trim();
  if (!query) return escapeHtml(s);
  const idx = s.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return escapeHtml(s);
  const before = s.slice(0, idx);
  const match = s.slice(idx, idx + query.length);
  const after = s.slice(idx + query.length);
  return `${escapeHtml(before)}<mark>${escapeHtml(match)}</mark>${escapeHtml(after)}`;
}
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
</script>

<template>
  <aside class="drawer-panel glass-strong glass-refract" aria-label="Search in book">
    <div class="drawer-header">
      <div>
        <div class="drawer-title">Search in book</div>
        <div class="drawer-sub">Case-folded scan with 60-char context windows. Max 100 results.</div>
      </div>
      <button class="icon-btn" @click="emit('close')" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>

    <div class="drawer-section">
      <label class="field-label" for="book-search-input">Search</label>
      <input
        id="book-search-input"
        data-search-input
        class="text-input"
        type="text"
        :value="query"
        @input="emit('update:query', $event.target.value)"
        placeholder="Find a word or phrase…"
        autocomplete="off"
      />
    </div>

    <div class="drawer-section" style="min-height:0;">
      <div class="drawer-section-title">Results <span v-if="query.trim()">({{ results.length }})</span></div>
      <div v-if="busy" class="muted" style="font-size:13px;">Searching…</div>
      <div v-else-if="!query.trim()" class="muted" style="font-size:13px; line-height:1.7;">
        Type to search the current book. Results are ordered by spine then offset.
      </div>
      <div v-else-if="results.length === 0" class="muted" style="font-size:13px;">No matches.</div>
      <div v-else style="display:flex; flex-direction:column; gap:10px; overflow:auto;">
        <button
          v-for="(r, i) in results"
          :key="i"
          class="search-result"
          @click="emit('select', r)"
        >
          <div class="search-result-chapter">{{ r.title || r.href || ('Chapter ' + (r.spineIndex + 1)) }}</div>
          <div class="search-result-snippet" v-html="highlightSnippet(r.snippet, query)"></div>
        </button>
      </div>
    </div>
  </aside>
</template>
