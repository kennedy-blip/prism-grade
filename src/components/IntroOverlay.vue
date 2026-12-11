<script setup>
const emit = defineEmits(['dismiss']);
</script>

<template>
  <div class="intro-overlay" role="dialog" aria-label="FolioTide intro" @click="emit('dismiss')">
    <div class="intro-card">
      <svg class="intro-glyph" viewBox="0 0 96 96" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="currentColor" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="currentColor" stop-opacity="0.45"/>
          </linearGradient>
        </defs>
        <!-- Page-turn glyph: a book that opens -->
        <path d="M20 24h20c4.4 0 8 3.6 8 8v40c-2.2-2.6-5.4-4-9-4H20V24z" fill="url(#g1)" opacity="0.95">
          <animate attributeName="d" dur="1.2s" fill="freeze"
            values="M20 24h20c4.4 0 8 3.6 8 8v40c-2.2-2.6-5.4-4-9-4H20V24z;
                    M20 24h20c4.4 0 8 3.6 8 8v40c-2.2-2.6-5.4-4-9-4H20V24z;
                    M18 24h20c5 0 9 3.2 10 8v40c-2.8-3-6.5-4.5-10.5-4.5H18V24z"
            keyTimes="0;0.4;1" />
        </path>
        <path d="M76 24H56c-4.4 0-8 3.6-8 8v40c2.2-2.6 5.4-4 9-4h19V24z" fill="url(#g1)" opacity="0.55">
          <animate attributeName="d" dur="1.2s" fill="freeze"
            values="M76 24H56c-4.4 0-8 3.6-8 8v40c2.2-2.6 5.4-4 9-4h19V24z;
                    M76 24H56c-4.4 0-8 3.6-8 8v40c2.2-2.6 5.4-4 9-4h19V24z;
                    M78 24H56c-5.5 0-9.5 3.2-10 8v40c2.8-3 6.8-4.5 11-4.5h21V24z"
            keyTimes="0;0.4;1" />
        </path>
        <!-- turning page -->
        <path d="M48 32c0 0 0 0 0 0v36c0 0 0 0 0 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.0">
          <animate attributeName="d" dur="1.2s" fill="freeze"
            values="M48 32v36;M48 32v36;M48 32c6 2 10 6 12 10v22c-2-2-6-4-12-6"
            keyTimes="0;0.35;1" />
          <animate attributeName="opacity" dur="1.2s" fill="freeze" values="0;0;0.7" keyTimes="0;0.35;1" />
        </path>
        <path d="M48 32v36" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.7"/>
      </svg>
      <div class="intro-wordmark">FolioTide</div>
      <div class="intro-tag">read · sprint · focus</div>
      <div class="intro-skip">Tap to skip</div>
    </div>
  </div>
</template>

<style scoped>
.intro-overlay {
  position: absolute;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(ellipse at 50% 30%, rgba(20,18,16,0.72), rgba(10,9,8,0.94));
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  cursor: pointer;
  animation: introFade 1.5s ease forwards;
}
@keyframes introFade {
  0% { opacity: 0; }
  10% { opacity: 1; }
  80% { opacity: 1; }
  100% { opacity: 1; }
}
.intro-card {
  text-align: center;
  color: #f3ede3;
  transform: translateY(0);
  animation: introRise 900ms cubic-bezier(0.2,0.8,0.2,1) both;
}
@keyframes introRise {
  from { opacity: 0; transform: translateY(14px) scale(0.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.intro-glyph {
  width: 96px;
  height: 96px;
  margin: 0 auto 18px;
  display: block;
  color: #e6c07a;
  filter: drop-shadow(0 10px 30px rgba(230,192,122,0.15));
}
.intro-wordmark {
  font-family: "Instrument Sans", system-ui, sans-serif;
  font-size: 44px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1;
  margin-bottom: 10px;
}
.intro-tag {
  font-size: 13px;
  letter-spacing: 0.24em;
  text-transform: lowercase;
  color: rgba(243,237,227,0.62);
  margin-bottom: 24px;
}
.intro-skip {
  font-size: 11px;
  color: rgba(243,237,227,0.38);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
</style>
