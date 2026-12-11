<script setup>
defineProps({
  toasts: { type: Array, default: () => [] },
});
</script>

<template>
  <div class="toast-stack" aria-live="polite" aria-atomic="false">
    <div v-for="t in toasts" :key="t.id" class="toast">
      {{ t.message }}
    </div>
  </div>
</template>
