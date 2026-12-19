<script setup lang="ts">
import type { StopArrivalsView } from '~/stores/arrivals'

/**
 * How current the arrivals on screen are, in one line: live, or how old they are. Old data is
 * never presented as live, and data too old to trust is not shown at all (the list says why).
 */
const props = defineProps<{
  view: StopArrivalsView
}>()

const { locale } = useI18n()

const age = computed(() => props.view.ageMs !== null ? formatAge(props.view.ageMs, locale.value) : '')
</script>

<template>
  <p class="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400" aria-live="polite">
    <template v-if="view.refreshing || (view.loading && view.discarded)">
      <UIcon name="i-lucide-refresh-cw" class="w-3 h-3 animate-spin" />
      <span>{{ $t('arrivals.updating') }}</span>
    </template>
    <template v-else-if="view.freshness === 'live'">
      <span class="relative flex w-2 h-2">
        <span class="absolute inline-flex w-full h-full rounded-full bg-green-500 opacity-60 motion-safe:animate-ping" />
        <span class="relative inline-flex w-2 h-2 rounded-full bg-green-500" />
      </span>
      <span>{{ $t('arrivals.live') }}</span>
    </template>
    <template v-else-if="view.freshness === 'aging'">
      <UIcon name="i-lucide-clock" class="w-3 h-3 text-amber-500" />
      <span class="text-amber-600 dark:text-amber-400">{{ $t('arrivals.updated_ago', { age }) }}</span>
    </template>
  </p>
</template>
