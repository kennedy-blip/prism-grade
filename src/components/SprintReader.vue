<script setup>
import { computed, watch, onMounted, onBeforeUnmount, ref } from 'vue';
import { orpIndex, dwellMs } from '../engines/rsvp.js';

const props = defineProps({
  sprint: { type: Object, required: true },
  bookTitle: { type: String, default: '' },
  chapterTitle: { type: String, default: '' },
});
const emit = defineEmits(['close', 'toggle', 'step', 'set-wpm', 'jump']);

let timer = null;

const current = computed(() => props.sprint.words[props.sprint.index] || null);
const currentWord = computed(() => current.value?.word || '—');
const total = computed(() => props.sprint.words.length || 0);

const orp = computed(() => {
  if (!current.value) return { left: '', pivot: '—', right: '', orp: 0 };
  const w = current.value.word;
  const chars = Array.from(w);
  const idx = Math.min(orpIndex(w), Math.max(0, chars.length - 1));
  return {
    left: chars.slice(0, idx).join(''),
    pivot: chars[idx] || '',
    right: chars.slice(idx + 1).join(''),
    orp: idx,
  };
});

const progressPct = computed(() => {
  if (total.value <= 0) return 0;
  return ((props.sprint.index + 1) / total.value) * 100;
});

const lookahead = computed(() => {
  const words = props.sprint.words || [];
  const start = props.sprint.index;
  const end = Math.min(words.length, start + 18);
  return words.slice(start, end).map((w) => w.word).join(' ');
});

function scheduleNext() {
  clearTimer();
  if (!props.sprint.playing) return;
  const w = current.value;
  if (!w) return;
  const ms = dwellMs(w.word, props.sprint.wpm, { paragraphFinal: !!w.paragraphFinal });
  timer = setTimeout(() => {
    if (!props.sprint.playing) return;
    if (props.sprint.index >= props.sprint.words.length - 1) {
      // End of chapter
      emit('toggle'); // pause
      return;
    }
    emit('step', 1);
  }, ms);
}

function clearTimer() {
  if (timer) { clearTimeout(timer); timer = null; }
}

watch(() => [props.sprint.playing, props.sprint.index, props.sprint.wpm, props.sprint.words], () => {
  if (props.sprint.playing) scheduleNext();
  else clearTimer();
});

onMounted(() => {
  if (props.sprint.playing) scheduleNext();
});
onBeforeUnmount(() => {
  clearTimer();
});

function onWpmInput(e) {
  emit('set-wpm', Number(e.target.value));
}
</script>

<template>
  <div class="sprint-view">
    <div class="sprint-top">
      <div style="display:flex; align-items:center; gap:10px; min-width:0;">
        <button class="icon-btn" @click="emit('close')" title="Back to page (resume at this position)" aria-label="Close sprint and resume reading">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
        <div style="min-width:0;">
          <div style="font-size:13px; font-weight:600; color:var(--text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">{{ bookTitle }}</div>
          <div style="font-size:11px; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">{{ chapterTitle }} · SPRINT-READER (RSVP)</div>
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:8px;">
        <span class="badge sim" style="text-transform:none;">ORP + adaptive pacing</span>
      </div>
    </div>

    <div class="sprint-stage glass-refract glass" style="border-radius:24px;">
      <div class="sprint-word-frame">
        <div class="sprint-focus-line" aria-hidden="true">
          <span class="sprint-focus-notch top"></span>
          <span class="sprint-focus-notch bottom"></span>
        </div>

        <div class="sprint-word" aria-live="polite" aria-atomic="true">
          <span class="left">{{ orp.left }}</span>
          <span class="pivot">{{ orp.pivot }}</span>
          <span class="right">{{ orp.right }}</span>
        </div>
      </div>

      <div class="sprint-context">
        <span class="muted">Lookahead: </span>
        <span class="current">{{ lookahead }}</span>
      </div>

      <div class="sprint-progress">
        <span class="meta">{{ sprint.index + 1 }} / {{ total }}</span>
        <div class="bar"><div class="bar-fill" :style="{ width: progressPct + '%' }"></div></div>
        <span class="meta">{{ Math.round(progressPct) }}%</span>
      </div>
    </div>

    <div class="sprint-controls">
      <button class="pill-btn" @click="emit('step', -10)" aria-label="Back 10 words">-10</button>
      <button class="pill-btn" @click="emit('step', -1)" aria-label="Back 1 word">-1</button>
      <button class="pill-btn primary" @click="emit('toggle')" :aria-label="sprint.playing ? 'Pause' : 'Play'">
        <svg v-if="!sprint.playing" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5l11 7-11 7V5z"/></svg>
        <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3v14H7zM14 5h3v14h-3z"/></svg>
        <span>{{ sprint.playing ? 'Pause' : 'Play' }}</span>
      </button>
      <button class="pill-btn" @click="emit('step', 1)" aria-label="Forward 1 word">+1</button>
      <button class="pill-btn" @click="emit('step', 10)" aria-label="Forward 10 words">+10</button>
    </div>

    <div style="display:flex; justify-content:center;">
      <div class="sprint-wpm">
        <span class="sprint-wpm-label">Speed</span>
        <input
          class="range-input"
          type="range"
          min="100"
          max="1000"
          step="10"
          :value="sprint.wpm"
          @input="onWpmInput"
          aria-label="Words per minute"
          :style="{ '--range-pct': ((sprint.wpm - 100) / 900 * 100) + '%' }"
        />
        <span class="sprint-wpm-value">{{ sprint.wpm }} WPM</span>
      </div>
    </div>

    <p style="text-align:center; font-size:12px; color:var(--text-faint); line-height:1.7; max-width:720px; margin:0 auto;">
      Punctuation-aware pacing (sentence/clause/number/paragraph/length). Space = play/pause, ↑/↓ = WPM. Exit to resume reading at this exact position.
    </p>
  </div>
</template>
