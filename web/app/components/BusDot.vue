<script setup lang="ts">
/** A bus as the map draws it: white and dashed when its place is worked out. */
defineProps<{ lineId: string, estimate?: boolean }>()
</script>

<template>
  <span
    class="w-8 h-8 rounded-full flex items-center justify-center shrink-0 shadow-md border-2"
    :class="estimate ? 'bg-white border-dashed' : [getLineColor(lineId), 'border-white text-white']"
    :style="estimate ? { borderColor: getLineColorHex(lineId), color: '#374151' } : undefined"
    data-bus-badge
    aria-hidden="true"
  >
    <UIcon :name="estimate ? 'i-lucide-clock' : 'i-lucide-bus'" class="w-4 h-4" />
  </span>
</template>
