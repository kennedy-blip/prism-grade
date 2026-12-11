<script setup>
const props = defineProps({
  appTheme: { type: String, default: 'obsidian' },
  pageTheme: { type: String, default: 'paper' },
  rbac: { type: String, default: 'Professional' },
  assist: { type: String, default: 'Professional' },
  readerMode: { type: String, default: 'paged' },
  fontSize: { type: Number, default: 18 },
  lineHeight: { type: Number, default: 1.75 },
  fontFamily: { type: String, default: 'serif' },
  pageMargin: { type: Number, default: 56 },
  publisherStyles: { type: Boolean, default: false },
  dailyGoalMinutes: { type: Number, default: 30 },
  sprintWpm: { type: Number, default: 300 },
});
const emit = defineEmits([
  'close',
  'set-app-theme', 'set-page-theme', 'set-rbac', 'set-assist', 'set-reader-mode',
  'update:fontSize', 'update:lineHeight', 'update:fontFamily', 'update:pageMargin', 'update:publisherStyles',
  'update:dailyGoalMinutes', 'update:sprintWpm',
]);
</script>

<template>
  <aside class="drawer-panel glass-strong glass-refract" aria-label="Settings">
    <div class="drawer-header">
      <div>
        <div class="drawer-title">Settings</div>
        <div class="drawer-sub">Themes, reading preferences, assist preset, and RBAC tier.</div>
      </div>
      <button class="icon-btn" @click="emit('close')" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-title">App theme</div>
      <select class="select-input" :value="appTheme" @change="emit('set-app-theme', $event.target.value)">
        <option value="obsidian">Dark Obsidian</option>
        <option value="daylight">Daylight Frost</option>
        <option value="nightlamp">Night Lamp (darkroom)</option>
        <option value="eco">Eco-Glass / Low-GPU Fallback</option>
      </select>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-title">Reader page theme</div>
      <select class="select-input" :value="pageTheme" @change="emit('set-page-theme', $event.target.value)">
        <option value="paper">Paper</option>
        <option value="sepia">Sepia</option>
        <option value="midnight">Midnight</option>
        <option value="slate">Slate</option>
      </select>
      <p style="font-size:12px; color:var(--text-faint); line-height:1.6;">Page themes are independent of the glass app themes.</p>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-title">RBAC tier</div>
      <select class="select-input" :value="rbac" @change="emit('set-rbac', $event.target.value)">
        <option value="Standard">Standard</option>
        <option value="Professional">Pro</option>
        <option value="Admin">Admin</option>
      </select>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-title">Assist preset</div>
      <select class="select-input" :value="assist" @change="emit('set-assist', $event.target.value)">
        <option value="Guided">Guided</option>
        <option value="Professional">Professional</option>
        <option value="Deep-Read">Deep-Read</option>
      </select>
    </div>

    <hr class="divider" />

    <div class="drawer-section">
      <div class="drawer-section-title">Reader typography</div>

      <label class="field-label">Font family</label>
      <select class="select-input" :value="fontFamily" @change="emit('update:fontFamily', $event.target.value)">
        <option value="serif">Serif</option>
        <option value="sans">Sans</option>
        <option value="mono">Mono</option>
      </select>

      <label class="field-label" style="margin-top:10px;">Font size ({{ fontSize }}px)</label>
      <input class="range-input" type="range" min="14" max="28" step="1" :value="fontSize" @input="emit('update:fontSize', Number($event.target.value))" :style="{ '--range-pct': ((fontSize - 14) / 14 * 100) + '%' }" />

      <label class="field-label" style="margin-top:10px;">Line height ({{ lineHeight.toFixed(2) }})</label>
      <input class="range-input" type="range" min="1.2" max="2.2" step="0.05" :value="lineHeight" @input="emit('update:lineHeight', Number($event.target.value))" :style="{ '--range-pct': ((lineHeight - 1.2) / 1.0 * 100) + '%' }" />

      <label class="field-label" style="margin-top:10px;">Page margin ({{ pageMargin }}px)</label>
      <input class="range-input" type="range" min="24" max="96" step="4" :value="pageMargin" @input="emit('update:pageMargin', Number($event.target.value))" :style="{ '--range-pct': ((pageMargin - 24) / 72 * 100) + '%' }" />

      <label style="display:flex; align-items:center; gap:10px; margin-top:12px; font-size:13px; color:var(--text-muted);">
        <input type="checkbox" :checked="publisherStyles" @change="emit('update:publisherStyles', $event.target.checked)" />
        Publisher styles (default off)
      </label>
    </div>

    <hr class="divider" />

    <div class="drawer-section">
      <div class="drawer-section-title">Reading & Sprint</div>
      <label class="field-label">Default sprint speed ({{ sprintWpm }} WPM)</label>
      <input class="range-input" type="range" min="100" max="1000" step="10" :value="sprintWpm" @input="emit('update:sprintWpm', Number($event.target.value))" :style="{ '--range-pct': ((sprintWpm - 100) / 900 * 100) + '%' }" />

      <label class="field-label" style="margin-top:10px;">Daily goal ({{ dailyGoalMinutes }} min)</label>
      <input class="range-input" type="range" min="5" max="120" step="5" :value="dailyGoalMinutes" @input="emit('update:dailyGoalMinutes', Number($event.target.value))" :style="{ '--range-pct': ((dailyGoalMinutes - 5) / 115 * 100) + '%' }" />

      <p style="font-size:12px; color:var(--text-faint); line-height:1.7; margin-top:12px;">
        Volume-key page turns are available on Android via the native plugin (toggle in the native app). This web build uses keyboard/gamepad/tap controls.
      </p>
    </div>
  </aside>
</template>
