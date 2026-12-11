<script setup>
const props = defineProps({
  permissions: { type: Object, required: true },
});
const emit = defineEmits([
  'close',
  'request-notifications', 'simulate-notifications',
  'request-gyroscope', 'simulate-gyroscope',
  'request-haptics', 'simulate-haptics',
  'request-camera', 'simulate-camera',
  'request-microphone', 'simulate-microphone',
  'request-persistent-storage', 'simulate-persistent-storage',
]);

const cards = [
  {
    key: 'notifications',
    name: 'Notifications',
    desc: 'Daily reading-goal reminder via the web Notification API. Honest label: native scheduled reminders are not wired in this build — web notifications only.',
    request: 'request-notifications',
    simulate: 'simulate-notifications',
    requestLabel: 'Enable',
  },
  {
    key: 'gyroscope',
    name: 'Gyroscope / IMU',
    desc: 'Tilt auto-scroll in Scroll mode (speed ∝ tilt angle, real) + specular glass lighting. Demo tilt available via simulator.',
    request: 'request-gyroscope',
    simulate: 'simulate-gyroscope',
    requestLabel: 'Enable',
  },
  {
    key: 'gamepad',
    name: 'Gamepad API',
    desc: 'Page turns, RSVP transport (A play/pause, RB/LB page, Y bookmark, D-pad speed). No permission prompt — plug in and press a button.',
    request: null,
    simulate: null,
    requestLabel: null,
  },
  {
    key: 'haptics',
    name: 'Haptics',
    desc: 'Page-snap commit, highlight set, streak pulse. Visual-only feedback when unavailable.',
    request: 'request-haptics',
    simulate: 'simulate-haptics',
    requestLabel: 'Enable',
  },
  {
    key: 'microphone',
    name: 'Microphone (optional)',
    desc: 'Voice commands ("next page", "sprint") via Web Speech API — labelled experimental.',
    request: 'request-microphone',
    simulate: 'simulate-microphone',
    requestLabel: 'Enable',
  },
  {
    key: 'camera',
    name: 'Camera (optional)',
    desc: 'Scan FOLIO-TIDE://v1: pack QR codes. Manual paste entry always available.',
    request: 'request-camera',
    simulate: 'simulate-camera',
    requestLabel: 'Enable',
  },
  {
    key: 'persistentStorage',
    name: 'Persistent storage',
    desc: 'Durable offline library vault via navigator.storage.persist().',
    request: 'request-persistent-storage',
    simulate: 'simulate-persistent-storage',
    requestLabel: 'Request',
  },
];

function badgeClass(status) {
  if (status === 'active') return 'active';
  if (status === 'simulated') return 'sim';
  if (status === 'restricted') return 'restricted';
  return 'off';
}
function badgeLabel(status) {
  if (status === 'active') return 'ACTIVE';
  if (status === 'simulated') return 'SIMULATOR ACTIVE';
  if (status === 'restricted') return 'RESTRICTED';
  return 'NOT REQUESTED';
}
</script>

<template>
  <div class="modal-panel glass-strong glass-refract" style="width:min(980px, 100%);">
    <div class="modal-header">
      <div>
        <div class="modal-title">Sensor &amp; permission gatekeeper</div>
        <div class="modal-sub">Nothing is requested until you ask. Every capability has a 1-tap simulator and a clear status badge.</div>
      </div>
      <button class="icon-btn" @click="emit('close')" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>

    <div class="gate-grid">
      <div v-for="card in cards" :key="card.key" class="gate-card">
        <div class="gate-top">
          <div>
            <div class="gate-name">{{ card.name }}</div>
            <div class="gate-desc">{{ card.desc }}</div>
          </div>
          <span class="badge" :class="badgeClass(permissions[card.key]?.status)">
            {{ badgeLabel(permissions[card.key]?.status) }}
          </span>
        </div>
        <div style="font-size:12px; color:var(--text-muted); line-height:1.6;">
          {{ permissions[card.key]?.note || '—' }}
        </div>
        <div class="gate-actions">
          <button v-if="card.request" class="pill-btn sm" @click="emit(card.request)">{{ card.requestLabel }}</button>
          <button v-if="card.simulate" class="pill-btn sm ghost" @click="emit(card.simulate)">Use simulator</button>
          <span v-if="!card.request && !card.simulate" class="muted" style="font-size:12px;">Auto-detected. Connect a gamepad and press a button.</span>
        </div>
      </div>
    </div>

    <p style="margin-top:18px; font-size:12px; color:var(--text-faint); line-height:1.7;">
      Denied behavior is always safe: the feature falls back to a non-sensor path and the app keeps working.
    </p>
  </div>
</template>
