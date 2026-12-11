<script setup>
defineProps({
  label: { type: String, default: 'Mobile APK Frame Preview' },
});
</script>

<template>
  <div class="phone-frame-wrap">
    <div class="phone-frame">
      <div class="phone-notch" aria-hidden="true"></div>
      <div class="phone-screen">
        <slot />
      </div>
    </div>
    <div style="text-align:center; margin-top:10px; font-size:11px; color:var(--text-faint); letter-spacing:0.04em;">{{ label }}</div>
  </div>
</template>
