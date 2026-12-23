<script setup lang="ts">
import type { BusStop } from '~/types/bus'

const props = withDefaults(defineProps<{
  stops: BusStop[]
  loading?: boolean
  showDistance?: boolean
  showFavorite?: boolean
  showLines?: boolean
  sortById?: boolean
}>(), {
  sortById: false
})

const emit = defineEmits<{
  (e: 'toggle-favorite', stop: BusStop): void
}>()

const storage = useStorage()
const localePath = useLocalePath()
const geolocation = useGeolocation()

// Sort stops numerically by ID if sortById prop is true
const sortedStops = computed(() => {
  if (!props.sortById) return props.stops
  
  return [...props.stops].sort((a, b) => {
    const numA = parseInt(a.id) || 0
    const numB = parseInt(b.id) || 0
    return numA - numB
  })
})

function isFavorite(stopId: string): boolean {
  return storage.isFavorite('stop', stopId)
}

function getDistance(stop: BusStop): string | null {
  if (!props.showDistance) return null
  const distance = geolocation.getDistanceToStop(stop)
  if (distance === null) return null
  return geolocation.formatDistance(distance)
}


</script>

<template>
  <div class="space-y-1.5" v-track-view="'bus_stops_list'">
    <!-- Loading skeleton -->
    <template v-if="loading">
      <div 
        v-for="i in 5" 
        :key="i"
        class="flush-row bg-white/80 dark:bg-gray-800/80 animate-pulse-subtle"
      >
        <div class="flush-badge bg-gray-200 dark:bg-gray-700" />
        <div class="flush-body space-y-2">
          <div class="w-3/4 h-3 bg-gray-200 dark:bg-gray-700 rounded" />
          <div class="w-1/2 h-3 bg-gray-200 dark:bg-gray-700 rounded" />
        </div>
      </div>
    </template>

    <!-- Stops list -->
    <div 
      v-else
      v-for="stop in sortedStops"
      :key="stop.id"
      class="flush-row relative [content-visibility:auto] [contain-intrinsic-size:auto_2.75rem] bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 transition-colors"
    >
        <!-- A real link, for search engines and "open in a new tab"; it covers the whole row. -->
        <NuxtLink
          :to="localePath(`/stop/${stop.id}`)"
          prefetch-on="interaction"
          class="flex flex-1 min-w-0 after:absolute after:inset-0 after:rounded-lg"
          v-track-click="{ id: 'select_stop', data: { stopId: stop.id, stopName: stop.name, distance: getDistance(stop), linesCount: stop.lines?.length || 0 } }"
        >
        <!-- Stop ID badge -->
        <div class="flush-badge text-sm bg-primary-100 dark:bg-primary-900/50 text-primary-700 dark:text-primary-400" :data-vt-badge="`stop:${stop.id}`">
          {{ stop.id }}
        </div>

        <!-- Stop info -->
        <div class="flush-body">
          <p 
            class="font-medium text-gray-900 dark:text-white truncate text-sm"
            :data-vt="`stop:${stop.id}`"
          >
            {{ stop.name }}
          </p>
          <div class="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
            <span v-if="getDistance(stop)" class="flex items-center gap-1 shrink-0 whitespace-nowrap">
              <UIcon name="i-lucide-navigation" class="w-3 h-3" />
              {{ getDistance(stop) }}
            </span>
            <!-- Lines -->
            <div v-if="showLines && stop.lines?.length" class="flex items-center gap-1">
              <template v-for="(line, idx) in stop.lines.slice(0, 6)" :key="line">
                <span 
                  class="px-1.5 py-0.5 rounded text-white text-[10px] font-medium"
                  :class="getLineColor(line)"
                >
                  {{ line }}
                </span>
              </template>
              <span v-if="stop.lines.length > 6" class="text-gray-400">
                +{{ stop.lines.length - 6 }}
              </span>
            </div>
          </div>
        </div>
        </NuxtLink>

        <!-- Favorite button -->
        <button
          v-if="showFavorite"
          class="relative z-10 self-center p-2 rounded-lg transition-all hover:bg-gray-100 dark:hover:bg-gray-700"
          :aria-label="`${isFavorite(stop.id) ? $t('index.remove_favorite') : $t('index.add_favorite')}: ${stop.name}`"
          :aria-pressed="isFavorite(stop.id)"
          :class="isFavorite(stop.id) ? 'text-amber-500' : 'text-gray-400 dark:text-gray-500'"
          v-track-click="{ id: 'toggle_favorite_stop', data: { stopId: stop.id, isFavorite: !isFavorite(stop.id), stopName: stop.name } }"
          @click="emit('toggle-favorite', stop)"
        >
          <UIcon 
            name="i-lucide-star" 
            class="w-4 h-4"
            :class="isFavorite(stop.id) ? 'fill-current' : ''"
          />
        </button>

        <UIcon name="i-lucide-chevron-right" class="w-4 h-4 text-gray-400 shrink-0 self-center" />
    </div>

    <!-- Empty state -->
    <div 
      v-if="!loading && stops.length === 0"
      class="text-center py-6 text-gray-500 dark:text-gray-400"
    >
      <UIcon name="i-lucide-map-pin-off" class="w-10 h-10 mx-auto mb-3 opacity-50" />
      <p>{{ $t('map.no_stops_available') }}</p>
    </div>
  </div>
</template>
