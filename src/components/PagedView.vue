<script setup>
// PagedView is a presentational helper used by ReaderView's paged mode.
// The main paged reader logic lives in ReaderView.vue (column pagination + drag).
defineProps({
  html: { type: String, default: '' },
  pageIndex: { type: Number, default: 0 },
  pageCount: { type: Number, default: 1 },
});
</script>

<template>
  <div class="paged-view">
    <div class="paged-content reader-prose" v-html="html"></div>
  </div>
</template>
