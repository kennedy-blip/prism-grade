<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { clamp } from '../lib/utils.js';
import { useSpring } from '../composables/useSpringPhysics.js';

const props = defineProps({
  book: { type: Object, required: true },
  bookMeta: { type: Object, default: null },
  chapterIndex: { type: Number, default: 0 },
  readerMode: { type: String, default: 'paged' }, // paged | scroll
  fontSize: { type: Number, default: 18 },
  lineHeight: { type: Number, default: 1.75 },
  fontFamily: { type: String, default: 'serif' },
  pageMargin: { type: Number, default: 56 },
  publisherStyles: { type: Boolean, default: false },
  annotations: { type: Array, default: () => [] },
  percent: { type: Number, default: 0 },
  restoreWithinChapter: { type: Number, default: 0 },
  highlightColor: { type: String, default: 'gold' },
  pageTheme: { type: String, default: 'paper' },
  canSprint: { type: Boolean, default: true },
  canFocus: { type: Boolean, default: true },
  canPace: { type: Boolean, default: true },
});

const emit = defineEmits([
  'back', 'prev-chapter', 'next-chapter', 'goto-chapter',
  'open-toc', 'open-search', 'open-pace', 'open-quote', 'open-settings',
  'start-sprint', 'start-focus', 'toggle-bookmark', 'highlight', 'open-annotations',
  'set-reader-mode', 'set-page-theme',
  'update:fontSize', 'update:lineHeight', 'update:fontFamily', 'update:pageMargin', 'update:publisherStyles',
  'cycle-highlight-color',
  'percent-change',
]);

const chromeVisible = ref(true);
let hideTimer = null;

const pagedViewport = ref(null);
const pagedContent = ref(null);
const scrollViewport = ref(null);

const pageIndex = ref(0);
const pageCount = ref(1);
const pageInnerWidth = ref(600);
const pageGap = ref(96);
const isDragging = ref(false);
const dragX = ref(0);
let dragStartX = 0;
let dragStartY = 0;
let dragStartTime = 0;
let dragLastX = 0;
let dragLastTime = 0;
let dragVelocity = 0;
let dragMoved = false;

// Spring settle for page turns (spec: 180-260ms spring settle using useSpringPhysics.js)
const turnSpring = useSpring(0, { k: 260, c: 28, m: 1, restVelocity: 0.5, restDelta: 0.5 });

const chapter = computed(() => props.book?.chapters?.[props.chapterIndex] || null);
const chapterTitle = computed(() => chapter.value?.title || `Chapter ${props.chapterIndex + 1}`);
const bookTitle = computed(() => props.book?.title || 'Untitled');

const readerStyle = computed(() => {
  const fam = props.fontFamily === 'mono'
    ? 'var(--font-mono)'
    : props.fontFamily === 'sans'
      ? 'var(--font-sans-reader)'
      : 'var(--font-serif)';
  return {
    '--reader-font': fam,
    '--reader-font-size': props.fontSize + 'px',
    '--reader-line-height': String(props.lineHeight),
  };
});

const framePaddingStyle = computed(() => {
  const m = clamp(props.pageMargin, 24, 96);
  return {
    padding: `${m}px ${m + 8}px ${m + 8}px ${m + 8}px`,
  };
});

function showChrome() {
  chromeVisible.value = true;
  scheduleHide();
}
function scheduleHide() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    // Don't hide if a selection is active.
    const sel = window.getSelection ? String(window.getSelection()) : '';
    if (sel && sel.trim()) return;
    chromeVisible.value = false;
  }, 2500);
}
function toggleChrome() {
  if (chromeVisible.value) {
    chromeVisible.value = false;
    clearTimeout(hideTimer);
  } else {
    showChrome();
  }
}

function onReaderActivity() {
  if (!chromeVisible.value) return;
  scheduleHide();
}

function measurePages() {
  if (props.readerMode !== 'paged') return;
  const viewport = pagedViewport.value;
  const content = pagedContent.value;
  if (!viewport || !content) return;
  const m = clamp(props.pageMargin, 24, 96);
  const pad = m + 8;
  const innerW = Math.max(200, viewport.clientWidth - pad * 2);
  pageInnerWidth.value = innerW;
  pageGap.value = pad * 2;
  // Apply column sizing imperatively for reliable pagination.
  content.style.columnWidth = innerW + 'px';
  content.style.columnGap = (pad * 2) + 'px';
  content.style.height = (viewport.clientHeight - pad * 2) + 'px';
  // Force reflow
  const totalWidth = content.scrollWidth;
  const stride = innerW + pad * 2;
  const count = Math.max(1, Math.round(totalWidth / stride));
  pageCount.value = count;
  pageIndex.value = clamp(pageIndex.value, 0, count - 1);
  emitPercent();
}

function goToPage(i) {
  pageIndex.value = clamp(i, 0, pageCount.value - 1);
  emitPercent();
}

function nextPage() {
  if (pageIndex.value < pageCount.value - 1) {
    goToPage(pageIndex.value + 1);
    // Spring settle (uses useSpringPhysics.js)
    turnSpring.snap(36);
    turnSpring.set(0);
  } else {
    emit('next-chapter');
  }
}
function prevPage() {
  if (pageIndex.value > 0) {
    goToPage(pageIndex.value - 1);
    turnSpring.snap(-36);
    turnSpring.set(0);
  } else {
    emit('prev-chapter');
  }
}

function emitPercent() {
  if (props.readerMode === 'paged') {
    // Combine chapter position and in-chapter page position.
    const chapters = props.book?.chapters?.length || 1;
    const chapterBase = props.chapterIndex / chapters;
    const chapterShare = 1 / chapters;
    const within = pageCount.value <= 1 ? 0 : pageIndex.value / pageCount.value;
    emit('percent-change', clamp(chapterBase + within * chapterShare, 0, 1));
  } else {
    // scroll mode: based on scroll position
    const el = scrollViewport.value;
    if (!el) return;
    const max = Math.max(1, el.scrollHeight - el.clientHeight);
    const within = clamp(el.scrollTop / max, 0, 1);
    const chapters = props.book?.chapters?.length || 1;
    const chapterBase = props.chapterIndex / chapters;
    const chapterShare = 1 / chapters;
    emit('percent-change', clamp(chapterBase + within * chapterShare, 0, 1));
  }
}

function onScroll() {
  emitPercent();
  onReaderActivity();
}

/* ---------- Paged drag (page-turn physics) ---------- */
function onPointerDown(e) {
  if (props.readerMode !== 'paged') return;
  // Only primary pointer
  if (e.button !== 0) return;
  isDragging.value = true;
  dragMoved = false;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragStartTime = performance.now();
  dragLastX = e.clientX;
  dragLastTime = dragStartTime;
  dragVelocity = 0;
  dragX.value = 0;
  pagedViewport.value?.setPointerCapture?.(e.pointerId);
}

function onPointerMove(e) {
  if (!isDragging.value) return;
  const dx = e.clientX - dragStartX;
  const dy = e.clientY - dragStartY;
  if (!dragMoved && Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
  // If mostly vertical, let it go.
  if (!dragMoved && Math.abs(dy) > Math.abs(dx)) {
    isDragging.value = false;
    return;
  }
  dragMoved = true;
  dragX.value = dx;
  const now = performance.now();
  const dt = Math.max(1, now - dragLastTime);
  dragVelocity = (e.clientX - dragLastX) / dt * 1000; // px/s
  dragLastX = e.clientX;
  dragLastTime = now;
}

function onPointerUp(e) {
  if (!isDragging.value) return;
  isDragging.value = false;
  const dx = dragX.value;
  const v = dragVelocity;
  const width = pagedViewport.value?.clientWidth || 1;
  const absDx = Math.abs(dx);
  const absV = Math.abs(v);

  const commitByVelocity = absV > 700 && Math.sign(v) === Math.sign(dx);
  const commitByDistance = absDx > width * 0.3;

  if (dragMoved && (commitByVelocity || commitByDistance)) {
    if (dx < 0) nextPage();
    else prevPage();
  } else if (!dragMoved) {
    // Tap: left/right/center zones.
    const rect = pagedViewport.value?.getBoundingClientRect();
    if (rect) {
      const x = e.clientX - rect.left;
      const ratio = x / rect.width;
      if (ratio < 0.22) prevPage();
      else if (ratio > 0.78) nextPage();
      else toggleChrome();
    }
  }
  dragX.value = 0;
}

function onPointerCancel() {
  isDragging.value = false;
  dragX.value = 0;
}

/* ---------- Highlight selection ---------- */
function onMouseUp() {
  // Show chrome when selecting.
  showChrome();
}

function doHighlight() {
  emit('highlight');
}

function handleChapterTap(e) {
  // For scroll mode, tap center toggles chrome.
  if (props.readerMode !== 'paged') {
    const rect = e.currentTarget?.getBoundingClientRect?.();
    if (rect) {
      const x = e.clientX - rect.left;
      const ratio = x / rect.width;
      if (ratio > 0.22 && ratio < 0.78) toggleChrome();
    }
  }
}

/* ---------- Scroll mode: center tap ---------- */
function onScrollViewportClick(e) {
  // Ignore clicks on links/buttons
  if (e.target.closest('a, button, input, select, textarea')) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const ratio = x / rect.width;
  if (ratio < 0.15) {
    // left tap = page up
    e.currentTarget.scrollBy({ top: -e.currentTarget.clientHeight * 0.85, behavior: 'smooth' });
  } else if (ratio > 0.85) {
    e.currentTarget.scrollBy({ top: e.currentTarget.clientHeight * 0.85, behavior: 'smooth' });
  } else {
    toggleChrome();
  }
}

/* ---------- Lifecycle ---------- */
let hasRestoredPosition = false;
let lastRestoreKey = '';

function maybeRestorePosition() {
  const key = `${props.book?.id || ''}:${props.chapterIndex}:${props.restoreWithinChapter}`;
  if (hasRestoredPosition && key === lastRestoreKey) return;
  const ratio = Number(props.restoreWithinChapter || 0);
  if (!(ratio > 0.01)) {
    hasRestoredPosition = true;
    lastRestoreKey = key;
    return;
  }
  if (props.readerMode === 'paged') {
    const target = Math.round(ratio * Math.max(0, pageCount.value - 1));
    pageIndex.value = clamp(target, 0, Math.max(0, pageCount.value - 1));
    emitPercent();
  } else {
    const el = scrollViewport.value;
    if (el) {
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      el.scrollTop = Math.round(max * ratio);
      emitPercent();
    }
  }
  hasRestoredPosition = true;
  lastRestoreKey = key;
}

watch(() => [props.chapterIndex, props.book?.id], async (_new, old) => {
  pageIndex.value = 0;
  await nextTick();
  if (props.readerMode === 'paged') {
    measurePages();
  } else {
    if (scrollViewport.value) scrollViewport.value.scrollTop = 0;
  }
  // Only restore on the very first load (mount handled separately) — not on manual chapter nav.
  // (mount calls maybeRestorePosition explicitly)
  emitPercent();
  showChrome();
});

watch(() => [props.readerMode, props.fontSize, props.lineHeight, props.fontFamily, props.pageMargin], async () => {
  await nextTick();
  if (props.readerMode === 'paged') measurePages();
  else emitPercent();
});

let resizeObserver = null;
onMounted(async () => {
  showChrome();
  await nextTick();
  measurePages();
  maybeRestorePosition();
  if ('ResizeObserver' in window) {
    resizeObserver = new ResizeObserver(() => {
      if (props.readerMode === 'paged') measurePages();
    });
    if (pagedViewport.value) resizeObserver.observe(pagedViewport.value);
  }
  window.addEventListener('resize', measurePages);
});

onBeforeUnmount(() => {
  clearTimeout(hideTimer);
  window.removeEventListener('resize', measurePages);
  if (resizeObserver) resizeObserver.disconnect();
});

const pageTranslate = computed(() => {
  const base = -(pageIndex.value * 100);
  const dragPct = pagedViewport.value ? (dragX.value / pagedViewport.value.clientWidth) * 100 : 0;
  return base + dragPct;
});

const settleTransform = computed(() => {
  const v = Number(turnSpring.value?.value ?? 0);
  return v;
});

function scrubTo(v) {
  const t = Number(v);
  const chapters = props.book?.chapters?.length || 1;
  const idx = clamp(Math.round(t * (chapters - 1)), 0, chapters - 1);
  emit('goto-chapter', idx);
}
</script>

<template>
  <div class="reader-view" :style="readerStyle">
    <!-- Top chrome -->
    <div class="reader-chrome" :class="{ hidden: !chromeVisible }">
      <div class="reader-chrome-left">
        <button class="icon-btn" @click="emit('back')" title="Back to library" aria-label="Back to library">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
        <button class="icon-btn" @click="emit('open-toc')" title="Table of contents" aria-label="Table of contents">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M4 12h16M4 17h10"/></svg>
        </button>
        <button class="icon-btn" @click="emit('open-search')" title="Search in book (/)" aria-label="Search in book">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        </button>
      </div>

      <div class="reader-chrome-center">
        <div class="reader-book-title">{{ bookTitle }}</div>
        <div class="reader-chapter-title">{{ chapterTitle }}</div>
      </div>

      <div class="reader-chrome-right">
        <button v-if="canSprint" class="pill-btn sm" @click="emit('start-sprint')" title="SPRINT-READER (RSVP)">Sprint</button>
        <button v-if="canFocus" class="pill-btn sm" @click="emit('start-focus')" title="FOCUS-READER">Focus</button>
        <button class="icon-btn" @click="emit('cycle-highlight-color')" :title="'Highlight color: ' + highlightColor + ' (click to cycle)'" aria-label="Cycle highlight color">
          <span style="width:14px;height:14px;border-radius:50%;display:block;border:1px solid rgba(255,255,255,0.25);" :style="{ background: ({gold:'#e6c07a',green:'#7fd99a',blue:'#7ab6f0',rose:'#f09ab8'}[highlightColor] || '#e6c07a') }"></span>
        </button>
        <button class="icon-btn" @click="emit('toggle-bookmark')" title="Bookmark (B)" aria-label="Bookmark">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 4h12v16l-6-4-6 4V4z"/></svg>
        </button>
        <button class="icon-btn" @click="emit('open-annotations')" title="Annotations" aria-label="Annotations">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h6M8 16h4"/></svg>
        </button>
        <button class="icon-btn" @click="emit('open-quote')" title="Quote card" aria-label="Quote card">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 7h4v4H8a3 3 0 0 0 3 3v2a5 5 0 0 1-5-5V7zM14 7h4v4h-3a3 3 0 0 0 3 3v2a5 5 0 0 1-5-5V7z"/></svg>
        </button>
        <button v-if="canPace" class="icon-btn" @click="emit('open-pace')" title="PACE-LINE" aria-label="Pace analytics">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 19h16M7 16V9M12 16V5M17 16v-7"/></svg>
        </button>
        <button class="icon-btn" @click="emit('open-settings')" title="Reader settings" aria-label="Reader settings">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/><path d="M19 12a7 7 0 0 0-.1-1l2.1-1.6-1.5-2.6-2.4 1a7 7 0 0 0-1.7-1l-.3-2.6h-3l-.3 2.6a7 7 0 0 0-1.7 1l-2.4-1-1.5 2.6L5.1 11a7 7 0 0 0 0 2l-2.1 1.6 1.5 2.6 2.4-1c.5.4 1.1.8 1.7 1l.3 2.6h3l.3-2.6c.6-.2 1.2-.6 1.7-1l2.4 1 1.5-2.6L18.9 13c.1-.3.1-.7.1-1z"/></svg>
        </button>
      </div>
    </div>

    <!-- Reader surface -->
    <div class="reader-surface" @mousemove="onReaderActivity" @touchstart.passive="onReaderActivity">
      <div class="reader-page-frame">
        <!-- Paged mode -->
        <div
          v-if="readerMode === 'paged'"
          ref="pagedViewport"
          class="paged-viewport"
          :class="{ dragging: isDragging }"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerCancel"
          @mouseup="onMouseUp"
        >
          <div
            class="paged-track"
            :style="{
              transform: `translateX(calc(${pageTranslate}% + ${settleTransform}px))`,
              transition: (isDragging || turnSpring.animating) ? 'none' : 'transform 220ms ease-out',
              height: '100%'
            }"
          >
            <div class="paged-page" :style="framePaddingStyle">
              <div
                ref="pagedContent"
                class="paged-page-inner reader-content"
                :style="{
                  columnWidth: pageInnerWidth + 'px',
                  columnGap: pageGap + 'px',
                  height: '100%',
                  columnFill: 'auto',
                }"
                v-html="chapter?.html || '<p>Empty chapter.</p>'"
              ></div>
            </div>
          </div>
        </div>

        <!-- Scroll mode -->
        <div
          v-else
          ref="scrollViewport"
          class="scroll-viewport"
          @scroll="onScroll"
          @click="onScrollViewportClick"
          @mouseup="onMouseUp"
        >
          <div
            class="reader-content"
            :style="{ maxWidth: '72ch', margin: '0 auto' }"
            v-html="chapter?.html || '<p>Empty chapter.</p>'"
          ></div>
        </div>
      </div>
    </div>

    <!-- Bottom scrubber -->
    <div class="reader-scrubber" :class="{ hidden: !chromeVisible }">
      <div class="scrubber-meta">{{ Math.round(percent * 100) }}%</div>
      <div class="scrubber-track">
        <input
          class="range-input scrubber-range"
          type="range"
          min="0"
          max="1"
          step="0.001"
          :value="percent"
          @input="scrubTo($event.target.value)"
          aria-label="Reading progress"
          :style="{ '--range-pct': (percent * 100) + '%' }"
        />
        <div class="scrubber-chapter">
          {{ chapterTitle }}
          <span v-if="book?.chapters?.length"> · Chapter {{ chapterIndex + 1 }} of {{ book.chapters.length }}</span>
          <span v-if="readerMode === 'paged' && pageCount > 1"> · Page {{ pageIndex + 1 }} / {{ pageCount }}</span>
        </div>
      </div>
      <div class="scrubber-meta right">
        <div style="display:flex; gap:6px; justify-content:flex-end; align-items:center;">
          <button class="icon-btn" :class="{ active: readerMode === 'paged' }" @click="emit('set-reader-mode', 'paged')" title="Paged mode" aria-label="Paged mode" style="width:32px;height:32px;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="5" width="7" height="14" rx="1"/><rect x="13" y="5" width="7" height="14" rx="1"/></svg>
          </button>
          <button class="icon-btn" :class="{ active: readerMode === 'scroll' }" @click="emit('set-reader-mode', 'scroll')" title="Scroll mode" aria-label="Scroll mode" style="width:32px;height:32px;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="4" width="14" height="16" rx="1"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
