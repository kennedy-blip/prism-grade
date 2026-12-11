<script setup>
const props = defineProps({
  annotations: { type: Array, default: () => [] },
  book: { type: Object, default: null },
});
const emit = defineEmits(['close', 'delete', 'jump']);
</script>

<template>
  <aside class="drawer-panel glass-strong glass-refract" aria-label="Annotations">
    <div class="drawer-header">
      <div>
        <div class="drawer-title">Annotations</div>
        <div class="drawer-sub">{{ book?.title || 'Current book' }}</div>
      </div>
      <button class="icon-btn" @click="emit('close')" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>

    <div v-if="annotations.length === 0" class="empty-state">
      <div class="empty-title">No annotations yet</div>
      <p>Select text in the reader and press <span class="kbd">H</span> to highlight, or press <span class="kbd">B</span> to bookmark the current chapter.</p>
    </div>

    <div v-else style="display:flex; flex-direction:column; gap:10px;">
      <div v-for="a in annotations" :key="a.id" style="padding:14px; border:1px solid var(--border); border-radius:14px; background:rgba(255,255,255,0.02);">
        <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:10px;">
          <div style="font-size:10px; color:var(--text-faint); text-transform:uppercase; letter-spacing:0.06em;">{{ a.type }} · {{ a.color }} · {{ a.chapterTitle || 'Chapter' }}</div>
          <div style="display:flex; gap:6px;">
            <button class="icon-btn" style="width:30px;height:30px;" @click="emit('jump', a)" title="Jump"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 17 17 7M7 7h10v10"/></svg></button>
            <button class="icon-btn" style="width:30px;height:30px;" @click="emit('delete', a.id)" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
          </div>
        </div>
        <div v-if="a.quoteText" style="font-size:13px; color:var(--text); line-height:1.7; margin-top:8px;">“{{ a.quoteText }}”</div>
        <div v-if="a.note" style="font-size:12px; color:var(--text-muted); line-height:1.6; margin-top:6px;">{{ a.note }}</div>
        <div v-if="a.cfi" class="mono" style="font-size:10px; color:var(--text-faint); margin-top:8px; word-break:break-all;">{{ a.cfi }}</div>
      </div>
    </div>
  </aside>
</template>
