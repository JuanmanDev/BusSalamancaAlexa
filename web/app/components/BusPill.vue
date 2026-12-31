<script setup lang="ts">
/** White and dashed, as on the map, when the bus's place is worked out. */
defineProps<{ lineId: string, busId: string, estimate?: boolean }>()
</script>

<template>
  <span
    class="h-8 ps-3 pe-1.5 rounded-full flex items-center gap-0.5 text-sm font-bold shadow-md border-2 tabular-nums transition group-hover:brightness-110 group-active:scale-95"
    :class="estimate ? 'bg-white text-gray-900 border-dashed' : [getLineColor(lineId), 'text-white border-transparent']"
    :style="estimate ? { borderColor: getLineColorHex(lineId) } : undefined"
  >
    {{ $t('map_card.bus_number', { id: busId }) }}
    <UIcon name="i-lucide-chevron-right" class="w-4 h-4 rtl:rotate-180" aria-hidden="true" />
  </span>
</template>
