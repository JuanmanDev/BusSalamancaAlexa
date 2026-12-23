<script setup lang="ts">
/** Closed streets, one per row; choosing one takes the map there. */
defineProps<{ closures: { id: string, street: string, until: string, lines?: string[] }[] }>()

const mapStore = useMapStore()
const router = useRouter()
const localePath = useLocalePath()
const formatDay = useFormatDay()

function show(id: string) {
  // The line and stop lists have no map on a phone: the map page has.
  const onList = mapStore.currentContext === 'lines-list' || mapStore.currentContext === 'stops-list'
  if (onList && !mapStore.isWide) router.push(localePath({ path: '/map', query: { closure: id } }))
  else void mapStore.focusClosure(id)
}
</script>

<template>
  <ul class="space-y-1.5">
    <li v-for="closure in closures" :key="closure.id">
      <button
        type="button"
        class="flush-row w-full text-left bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 transition-colors"
        :class="{ 'ring-2 ring-inset ring-amber-500': mapStore.selectedClosureId === closure.id }"
        :title="$t('closures.show_on_map')"
        v-track-click="{ id: 'closure_show_on_map', data: { street: closure.street, context: mapStore.currentContext } }"
        @click="show(closure.id)"
      >
        <span class="flush-badge bg-amber-500 text-gray-900">
          <UIcon name="i-lucide-construction" class="w-5 h-5" aria-hidden="true" />
        </span>
        <span class="flush-body">
          <span class="block text-sm font-medium text-gray-900 dark:text-white">{{ closure.street }}</span>
          <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
            {{ $t('closures.until', { date: formatDay(closure.until) }) }}
            <span v-if="closure.lines?.length" class="flex flex-wrap gap-1">
              <span v-for="line in closure.lines" :key="line" class="px-1.5 rounded text-white text-[10px] leading-4 font-medium" :class="getLineColor(line)">{{ line }}</span>
            </span>
          </span>
        </span>
        <UIcon name="i-lucide-map-pin" class="w-4 h-4 text-gray-400 shrink-0 self-center" aria-hidden="true" />
      </button>
    </li>
  </ul>
</template>
