<script setup lang="ts">
/** The closed street chosen on the map: until when, and the lines that run along it. */
const mapStore = useMapStore()
const localePath = useLocalePath()
const router = useRouter()
const formatDay = useFormatDay()
const closure = computed(() => mapStore.selectedClosure)

async function goToLine(line: string) {
  // The page first: this card has to be there still when the line's number leaves for its heading.
  await router.push(localePath(`/line/${line}`))
  mapStore.leaveDetails()
}
</script>

<template>
  <div v-if="closure">
    <div class="flex items-stretch">
      <div class="w-14 shrink-0 flex items-center justify-center bg-amber-500 text-gray-900">
        <UIcon name="i-lucide-construction" class="w-7 h-7" aria-hidden="true" />
      </div>
      <div class="flex-1 min-w-0 px-3 py-2.5">
        <h2 class="font-bold text-gray-900 dark:text-white leading-tight">{{ closure.street }}</h2>
        <p class="text-sm text-gray-600 dark:text-gray-300">{{ $t('closures.until', { date: formatDay(closure.until) }) }}</p>
        <div v-if="closure.lines.length" class="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
          {{ $t('closures.affected_lines') }}
          <NuxtLink
            v-for="line in closure.lines"
            :key="line"
            :to="localePath(`/line/${line}`)"
            class="min-w-6 h-6 px-1.5 rounded flex items-center justify-center text-white font-bold"
            :class="getLineColor(line)"
            :data-vt-badge="`line:${line}`"
            :aria-label="$t('map.line_single', { id: line })"
            v-track-click="{ id: 'closure_go_to_line', data: { lineId: line } }"
            @click.exact.prevent="goToLine(line)"
          >{{ line }}</NuxtLink>
        </div>
        <p v-else class="mt-1 text-xs text-gray-600 dark:text-gray-300">{{ $t('closures.no_lines') }}</p>
      </div>
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-lucide-x"
        size="sm"
        class="self-start m-1.5"
        :aria-label="$t('general.close')"
        v-track-click="'map_close_closure_card'"
        @click="mapStore.closeClosure()"
      />
    </div>
  </div>
</template>
