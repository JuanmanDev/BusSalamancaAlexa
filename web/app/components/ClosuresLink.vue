<script setup lang="ts">
/** The way to the page with every closed street; nothing on a day without any. */
defineProps<{
  /** Only the sign and the number, for a corner. */
  compact?: boolean
}>()
const { data: closures } = await useRoadClosures()
const localePath = useLocalePath()
const affecting = computed(() => closures.value.filter(c => c.lines.length).length)
</script>

<template>
  <NuxtLink
    v-if="closures.length && compact"
    :to="localePath('/closures')"
    class="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 px-2 py-1 text-sm font-semibold text-gray-900 transition-colors"
    :title="$t('closures.title')"
    :aria-label="`${$t('closures.title')} (${closures.length})`"
    v-track-click="{ id: 'open_closures', data: { from: 'badge' } }"
  >
    <UIcon name="i-lucide-construction" class="w-4 h-4" aria-hidden="true" />
    {{ closures.length }}
  </NuxtLink>
  <NuxtLink
    v-else-if="closures.length"
    :to="localePath('/closures')"
    class="flush-row glass-card hover:bg-white/80 dark:hover:bg-gray-800/80 transition-colors"
    v-track-click="'open_closures'"
  >
    <span class="flush-badge bg-amber-500 text-gray-900"><UIcon name="i-lucide-construction" class="w-5 h-5" aria-hidden="true" /></span>
    <span class="flush-body">
      <span class="block text-sm font-semibold text-gray-900 dark:text-white">{{ $t('closures.title') }} ({{ closures.length }})</span>
      <span class="block text-xs text-gray-600 dark:text-gray-400">{{ $t('closures.on_lines', { count: affecting }) }}</span>
    </span>
    <UIcon name="i-lucide-chevron-right" class="w-4 h-4 text-gray-400 shrink-0 self-center rtl:rotate-180" aria-hidden="true" />
  </NuxtLink>
</template>
