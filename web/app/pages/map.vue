<script setup lang="ts">
const { t } = useI18n()

usePageSeo({ title: () => t('seo.map_title'), description: () => t('map.description') })

const geolocation = useGeolocation()
const mapStore = useMapStore()

const { data: allLines } = await useBusLines()

const isRefreshing = ref(false)

// Visibility toggles (mapped to store)
const showStops = computed({
  get: () => mapStore.showStops,
  set: (val) => mapStore.toggleShowStops(val)
})
const showBuses = computed({
  get: () => mapStore.showVehicles,
  set: (val) => mapStore.toggleShowVehicles(val)
})
const showRoutes = computed({
  get: () => mapStore.showRoutes,
  set: (val) => mapStore.toggleShowRoutes(val)
})

// Select all / none helpers
const lineIds = computed(() => (allLines.value ?? []).map(line => line.id))
const hasPicks = computed(() => [mapStore.filterLineIds, mapStore.pickedStopIds, mapStore.pickedVehicleIds, mapStore.pickedClosureIds].some(ids => ids.length))

// Displayed counts for stats
const displayedStopsCount = computed(() => mapStore.stops.length)
const displayedVehiclesCount = computed(() => mapStore.vehicles.length)

// Set map context on mount
const route = useRoute()
onMounted(() => {
  void mapStore.setContextToMapPage()
  watch(lineIds, ids => mapStore.startWithAllLines(ids), { immediate: true })
  // Sent here to see one closed street (the closures page, the search).
  if (typeof route.query.closure === 'string') void mapStore.focusClosure(route.query.closure)
})

onUnmounted(() => {
  // The next page is already up by now: when it has taken the map over, it is no longer ours to clear.
  if (mapStore.currentContext === 'map') mapStore.clearContext(true) // Keep vehicles to prevent flash
})

function centerOnUser() {
  const geo = useGeolocation()
  if (geo.userLocation.value) {
    mapStore.updatePosition([
      { lat: geo.userLocation.value.lat, lng: geo.userLocation.value.lng }
    ], { zoom: 16, type: 'user' })
  }
}

async function refresh() {
  isRefreshing.value = true
  await mapStore.updateVehiclesGlobal()
  isRefreshing.value = false
}

// Refs
const mapContainer = ref<HTMLDivElement>()

// Computed for user location button visibility
const hasUserLocation = computed(() => useGeolocation().userLocation.value !== null)
</script>

<template>
  <div class="flex flex-col justify-between flex-1 w-full overflow-hidden" ref="mapContainer" v-track-view="'map_page'">
    <h1 class="sr-only">{{ $t('seo.map_title') }}</h1>
    <!-- Top controls -->
    <div class="pt-2.5 px-2.5 md:pt-4 pointer-events-none">
      <!-- First row: Line filter and actions -->
      <div class="flex items-center justify-center gap-2 flex-wrap w-full pointer-events-none">
        <!-- What to show: kinds, lines, closed streets, buses and stops -->
        <div class="glass-card p-1.5 flex-1 min-w-[200px] max-w-sm pointer-events-auto flex items-center h-10">
          <MapFilter />
        </div>

        <!-- Select All / None buttons -->
        <div class="glass-card p-1 flex gap-1 pointer-events-auto h-10 items-center">
          <button
            class="px-3 py-1.5 text-xs font-medium rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors flex items-center gap-1 h-full"
            :class="mapStore.allLinesPicked ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/30' : 'text-gray-600 dark:text-gray-400'"
            v-track-click="'map_select_all_lines'"
            @click="mapStore.setPicks({ lines: lineIds })"
            :title="$t('map.select_all')"
          >
            <UIcon name="i-lucide-check-check" class="w-4 h-4" />
            <span class="hidden sm:inline">{{ $t('map.all') }}</span>
          </button>
          <button
            class="px-3 py-1.5 text-xs font-medium rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors flex items-center gap-1 h-full"
            :class="!hasPicks ? 'text-primary-600 bg-primary-50 dark:bg-primary-900/30' : 'text-gray-600 dark:text-gray-400'"
            v-track-click="'map_deselect_all_lines'"
            @click="mapStore.setPicks({})"
            :title="$t('map.deselect_all')"
          >
            <UIcon name="i-lucide-x" class="w-4 h-4" />
            <span class="hidden sm:inline">{{ $t('map.none') }}</span>
          </button>
        </div>

        <!-- Visibility toggles -->
        <div class="glass-card px-3 flex items-center gap-3 pointer-events-auto h-10">
          <label class="flex items-center gap-1.5 cursor-pointer select-none" v-track-click="{ id: 'map_toggle_visibility', data: { type: 'stops', state: !showStops } }">
            <UCheckbox v-model="showStops" :aria-label="$t('map.stops')" />
            <UIcon name="i-lucide-map-pin" class="w-4 h-4" :class="showStops ? 'text-primary-500' : 'text-gray-400'" />
            {{ displayedStopsCount }}
            <span class="text-xs hidden sm:inline" :class="showStops ? 'text-gray-900 dark:text-white' : 'text-gray-400'">{{ $t('map.stops') }}</span>
          </label>
          <label class="flex items-center gap-1.5 cursor-pointer select-none" v-track-click="{ id: 'map_toggle_visibility', data: { type: 'buses', state: !showBuses } }">
            <UCheckbox v-model="showBuses" :aria-label="$t('map.buses')" />
            <UIcon name="i-lucide-bus" class="w-4 h-4" :class="showBuses ? 'text-green-500' : 'text-gray-400'" />
            {{ displayedVehiclesCount }}
            <span class="text-xs hidden sm:inline" :class="showBuses ? 'text-gray-900 dark:text-white' : 'text-gray-400'">{{ $t('map.buses') }}</span>
          </label>
          <label class="flex items-center gap-1.5 cursor-pointer select-none" v-track-click="{ id: 'map_toggle_visibility', data: { type: 'routes', state: !showRoutes } }">
            <UCheckbox v-model="showRoutes" :aria-label="$t('map.routes')" />
            <UIcon name="i-lucide-route" class="w-4 h-4" :class="showRoutes ? 'text-blue-500' : 'text-gray-400'" />
            <span class="text-xs hidden sm:inline" :class="showRoutes ? 'text-gray-900 dark:text-white' : 'text-gray-400'">{{ $t('map.routes') }}</span>
          </label>
          <label v-if="mapStore.closures.length" class="flex items-center gap-1.5 cursor-pointer select-none" v-track-click="{ id: 'map_toggle_visibility', data: { type: 'closures', state: !mapStore.showClosures } }">
            <UCheckbox v-model="mapStore.showClosures" :aria-label="$t('closures.title')" />
            <UIcon name="i-lucide-construction" class="w-4 h-4" :class="mapStore.showClosures ? 'text-amber-600 dark:text-amber-400' : 'text-gray-400'" />
            <span class="text-xs hidden sm:inline" :class="mapStore.showClosures ? 'text-gray-900 dark:text-white' : 'text-gray-400'">{{ $t('closures.short') }}</span>
          </label>
        </div>

        <!-- Refresh indicator -->
        <button
          class="glass-card px-3 py-1.5 h-10 flex items-center justify-center gap-2 hover:scale-105 transition-transform pointer-events-auto"
          :class="isRefreshing ? 'opacity-50' : ''"
          :disabled="isRefreshing"
          v-track-click="'map_refresh_buses'"
          @click="refresh"
          :title="$t('map.refresh_buses')"
        >
          <UIcon 
            name="i-lucide-refresh-cw" 
            class="w-4 h-4 text-gray-600 dark:text-gray-400"
            :class="isRefreshing ? 'animate-spin' : ''"
          />
          <span class="hidden md:inline text-xs font-medium text-gray-700 dark:text-gray-300">{{ $t('map.refresh') }}</span>
        </button>

        <!-- Center on user -->
        <button
          v-if="hasUserLocation"
          class="glass-card px-3 py-1.5 h-10 flex items-center justify-center gap-2 hover:scale-105 transition-transform pointer-events-auto"
          v-track-click="'map_center_on_user'"
          @click="centerOnUser"
          :title="$t('map.my_location')"
        >
          <UIcon name="i-lucide-navigation" class="w-4 h-4 text-primary-500" />
          <span class="hidden md:inline text-xs font-medium text-gray-700 dark:text-gray-300">{{ $t('map.location') }}</span>
        </button>
      </div>
    </div>

    <!-- MapPreview -->
    <MapPreview class="" height="flex-1 min-h-[30vh]" />
  </div>
</template>

<style>
.slide-up-enter-active,
.slide-up-leave-active {
  transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}

.slide-up-enter-from,
.slide-up-leave-to {
  opacity: 0;
  transform: translateY(20px);
}
</style>
