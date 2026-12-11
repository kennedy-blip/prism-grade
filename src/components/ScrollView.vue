<script setup>
// ScrollView is a presentational helper used by ReaderView's scroll mode.
// The main scroll reader logic lives in ReaderView.vue.
defineProps({
  html: { type: String, default: '' },
});
</script>

<template>
  <div class="scroll-view">
    <div class="reader-prose" v-html="html"></div>
  </div>
</template>
