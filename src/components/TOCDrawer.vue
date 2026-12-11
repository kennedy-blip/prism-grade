<script setup>
const props = defineProps({
  book: { type: Object, required: true },
  currentChapterIndex: { type: Number, default: 0 },
});
const emit = defineEmits(['close', 'select']);

function selectChapterByHref(href) {
  const target = String(href || '').split('#')[0];
  const idx = props.book?.chapters?.findIndex((c) => c.href === target || c.href.endsWith(target));
  if (idx >= 0) emit('select', idx);
}

function isActive(href) {
  const target = String(href || '').split('#')[0];
  const ch = props.book?.chapters?.[props.currentChapterIndex];
  return ch && (ch.href === target || ch.href.endsWith(target));
}
</script>

<template>
  <aside class="drawer-panel glass-strong glass-refract" aria-label="Table of contents">
    <div class="drawer-header">
      <div>
        <div class="drawer-title">Contents</div>
        <div class="drawer-sub">{{ book.title }}</div>
      </div>
      <button class="icon-btn" @click="emit('close')" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-title">Chapters</div>
      <div class="toc-list">
        <template v-if="book.toc && book.toc.length">
          <div v-for="(item, i) in book.toc" :key="i">
            <button class="toc-item" :class="{ active: isActive(item.src) }" @click="selectChapterByHref(item.src)">
              <span class="toc-label">{{ item.label || item.src }}</span>
            </button>
            <div v-if="item.children && item.children.length" class="toc-children">
              <button
                v-for="(child, j) in item.children"
                :key="j"
                class="toc-item"
                :class="{ active: isActive(child.src) }"
                @click="selectChapterByHref(child.src)"
              >
                <span class="toc-label">{{ child.label || child.src }}</span>
              </button>
            </div>
          </div>
        </template>
        <template v-else>
          <button
            v-for="(ch, idx) in book.chapters"
            :key="ch.href || idx"
            class="toc-item"
            :class="{ active: idx === currentChapterIndex }"
            @click="emit('select', idx)"
          >
            <span class="toc-label">{{ ch.title || `Chapter ${idx + 1}` }}</span>
          </button>
        </template>
      </div>
    </div>

    <div class="drawer-section" style="margin-top:auto; padding-top:10px;">
      <p style="font-size:12px; color:var(--text-faint); line-height:1.6;">
        TOC source: <span class="mono">{{ book.tocSource || 'spine' }}</span>. Navigation jumps by chapter; position is anchored with FOLIO-CFI.
      </p>
    </div>
  </aside>
</template>
