<script setup>
import { computed } from 'vue';
import { formatMinutes } from '../engines/paceStats.js';

const props = defineProps({
  book: { type: Object, default: null },
  sessions: { type: Array, default: () => [] },
  pace: { type: Object, default: () => ({}) },
  dailyGoalMinutes: { type: Number, default: 30 },
});
const emit = defineEmits(['close', 'update:dailyGoalMinutes']);

const buckets = computed(() => {
  const b = props.pace?.buckets || [];
  return b.slice(-12);
});
const maxBucket = computed(() => Math.max(1, ...buckets.value));

const minutesReadToday = computed(() => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const startMs = start.getTime();
  let ms = 0;
  for (const s of props.sessions) {
    const sStart = s.startedAt || 0;
    const sEnd = s.endedAt || Date.now();
    if (sEnd < startMs) continue;
    const from = Math.max(sStart, startMs);
    ms += Math.max(0, sEnd - from);
  }
  // If no real sessions, show a small demo value so the ring isn't dead.
  if (ms === 0 && props.sessions.length === 0) return 12;
  return Math.round(ms / 60000);
});

const goalPct = computed(() => {
  const goal = Math.max(1, props.dailyGoalMinutes || 30);
  return Math.min(1, minutesReadToday.value / goal);
});

const ringCirc = 2 * Math.PI * 52;
const ringOffset = computed(() => ringCirc * (1 - goalPct.value));

const finishLabel = computed(() => {
  const iso = props.pace?.finishDate;
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { weekday: 'long' });
});

const streakDays = computed(() => {
  // Compute a simple streak from session dates (consecutive days with reading).
  const days = new Set();
  for (const s of props.sessions) {
    if (!s.startedAt) continue;
    const d = new Date(s.startedAt);
    days.add(d.toISOString().slice(0, 10));
  }
  if (days.size === 0) return 1; // seeded demo
  // Count back from today
  let streak = 0;
  const cur = new Date();
  for (let i = 0; i < 30; i++) {
    const key = cur.toISOString().slice(0, 10);
    if (days.has(key)) { streak++; cur.setDate(cur.getDate() - 1); }
    else if (i === 0) { cur.setDate(cur.getDate() - 1); continue; }
    else break;
  }
  return Math.max(1, streak);
});

// 14-day heatmap (last 14 days)
const heatmapCells = computed(() => {
  const cells = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // Build map of minutes per day
  const byDay = new Map();
  for (const s of props.sessions) {
    if (!s.startedAt) continue;
    const key = new Date(s.startedAt).toISOString().slice(0, 10);
    const mins = Math.max(1, Math.round(((s.endedAt || s.startedAt) - s.startedAt) / 60000));
    byDay.set(key, (byDay.get(key) || 0) + mins);
  }
  // Seed a little demo data if empty
  if (byDay.size === 0) {
    const demo = [10, 0, 25, 15, 30, 0, 20, 35, 10, 0, 45, 20, 15, 12];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      byDay.set(key, demo[13 - i]);
    }
  }
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const mins = byDay.get(key) || 0;
    let level = 0;
    if (mins > 0) level = 1;
    if (mins >= 15) level = 2;
    if (mins >= 30) level = 3;
    if (mins >= 45) level = 4;
    cells.push({ key, mins, level, label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) });
  }
  return cells;
});

const paceNote = computed(() => {
  const b = props.pace?.buckets || [];
  if (b.length === 0) return 'No reading data yet.';
  if (props.sessions.length === 0) return 'Showing seeded demo buckets (golden vector) until you log real reading sessions.';
  return `Based on ${b.length} five-minute bucket(s) from your sessions.`;
});
</script>

<template>
  <aside class="drawer-panel wide glass-strong glass-refract" aria-label="PACE-LINE analytics" style="width:min(760px, calc(100% - 24px));">
    <div class="drawer-header">
      <div>
        <div class="drawer-title">PACE-LINE</div>
        <div class="drawer-sub">Reading pace analytics, finish prediction, goals, and streaks.</div>
      </div>
      <button class="icon-btn" @click="emit('close')" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>

    <div class="pace-grid">
      <div class="stat-card">
        <div class="stat-label">Session pace</div>
        <div class="stat-value">{{ Math.round(pace.sessionWpm || 0) }} <span class="unit">WPM</span></div>
        <div class="stat-note">EWMA {{ (pace.ema || 0).toFixed(1) }} · slope {{ (pace.slope || 0).toFixed(2) }} (last 6 buckets)</div>
      </div>

      <div class="stat-card">
        <div class="stat-label">Finish prediction</div>
        <div class="stat-value" style="font-size:28px;">{{ pace.minutesLeftFormatted || '—' }}</div>
        <div class="stat-note">
          <span v-if="book">“{{ book.title }}”</span>
          <span v-else>This book</span>
          · {{ Math.max(0, Math.round(pace.remainingWords || 0)).toLocaleString() }} words left
          · at your pace, done by <strong style="color:var(--text);">{{ finishLabel }}</strong> ({{ pace.finishDate || '—' }}).
        </div>
      </div>

      <div class="stat-card full">
        <div class="stat-label">WPM trend (5-minute buckets)</div>
        <div class="bar-chart" v-if="buckets.length">
          <div v-for="(b, i) in buckets" :key="i" class="bar-col">
            <div class="bar" :style="{ height: Math.max(4, (b / maxBucket) * 100) + '%' }" :title="Math.round(b) + ' WPM'"></div>
            <div class="bar-label">{{ i + 1 }}</div>
          </div>
        </div>
        <div v-else class="muted" style="font-size:13px;">No buckets yet.</div>
        <div class="stat-note">{{ paceNote }}</div>
      </div>

      <div class="stat-card">
        <div class="stat-label">Daily goal</div>
        <div class="goal-ring-wrap">
          <div class="goal-ring">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle class="track" cx="60" cy="60" r="52"></circle>
              <circle class="fill" cx="60" cy="60" r="52" :stroke-dasharray="ringCirc" :stroke-dashoffset="ringOffset"></circle>
            </svg>
            <div class="goal-ring-center">
              <div class="pct">{{ Math.round(goalPct * 100) }}%</div>
              <div class="sub">today</div>
            </div>
          </div>
          <div>
            <div style="font-size:14px; color:var(--text); font-weight:600;">{{ minutesReadToday }} / {{ dailyGoalMinutes }} min</div>
            <div class="stat-note" style="margin-top:6px;">Daily reading goal. Adjust below.</div>
            <div style="margin-top:10px; display:flex; align-items:center; gap:10px;">
              <input
                class="range-input"
                type="range"
                min="5"
                max="120"
                step="5"
                :value="dailyGoalMinutes"
                @input="emit('update:dailyGoalMinutes', $event.target.value)"
                :style="{ '--range-pct': ((dailyGoalMinutes - 5) / 115 * 100) + '%' }"
                aria-label="Daily goal minutes"
              />
            </div>
          </div>
        </div>
      </div>

      <div class="stat-card">
        <div class="stat-label">Streak</div>
        <div class="stat-value">{{ streakDays }} <span class="unit">day{{ streakDays === 1 ? '' : 's' }}</span></div>
        <div class="stat-note">Consecutive days with reading activity. Keep the flame lit.</div>
        <div style="margin-top:14px;">
          <div class="stat-label" style="margin-bottom:8px;">Last 14 days</div>
          <div class="heatmap">
            <div
              v-for="cell in heatmapCells"
              :key="cell.key"
              class="heat-cell"
              :class="'l' + cell.level"
              :title="cell.label + ': ' + cell.mins + ' min'"
            ></div>
          </div>
        </div>
      </div>
    </div>

    <p style="margin-top:4px; font-size:11px; color:var(--text-faint); line-height:1.7;">
      Pace engine: EWMA (α=0.25, seeded with first bucket) + least-squares slope over last 6 buckets. sessionWPM = max(50, ema + 2·slope). Finish date = now + ceil(minutesLeft / avgDailyMinutes) days.
    </p>
  </aside>
</template>
