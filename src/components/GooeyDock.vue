<script setup>
defineProps({
  active: { type: String, default: 'library' },
  items: { type: Array, default: () => [] },
});
const emit = defineEmits(['select']);
</script>

<template>
  <nav class="gooey-dock" aria-label="Module dock">
    <button
      v-for="item in items"
      :key="item.id"
      class="dock-btn"
      :class="{ active: active === item.id }"
      @click="emit('select', item.id)"
      :title="item.label"
      :aria-label="item.label"
    >
      <slot :name="item.id">
        <span>{{ item.icon || '•' }}</span>
      </slot>
      <span class="dock-label">{{ item.label }}</span>
    </button>
  </nav>
</template>
