<script setup lang="ts">
defineProps<{ lineId: string, busId: string }>()
</script>

<template>
  <span
    class="h-8 ps-3 pe-1.5 rounded-full flex items-center gap-0.5 text-sm font-bold text-white shadow-md tabular-nums transition group-hover:brightness-110 group-active:scale-95"
    :class="getLineColor(lineId)"
  >
    {{ $t('map_card.bus_number', { id: busId }) }}
    <UIcon name="i-lucide-chevron-right" class="w-4 h-4 rtl:rotate-180" aria-hidden="true" />
  </span>
</template>
