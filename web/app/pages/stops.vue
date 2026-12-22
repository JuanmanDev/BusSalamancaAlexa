<script setup lang="ts">
const { t } = useI18n()

useSeoMeta({
  title: computed(() => `${t('stops.title')} - ${t('index.title')}`),
  description: computed(() => t('stops.description')),
})

const router = useRouter()
const localePath = useLocalePath()
const storage = useStorage()
const geolocation = useGeolocation()
const busService = useBusService()
const mapStore = useMapStore()

// Search and filters
const searchQuery = ref('')
const showNearby = ref(true)

// Load stops
const { data: allStops, status } = await useAsyncData(
  'all-stops',
  () => busService.fetchStops(),
  { server: true }
)

const isLoading = computed(() => status.value === 'pending')

// Filtered and sorted stops
const filteredStops = computed(() => {
  if (!allStops.value) return []
  
  let stops = [...allStops.value]
  
  // Filter by search
  const query = searchQuery.value.toLowerCase().trim()
  if (query) {
    // Literal matches, plus the same street under another spelling ("camino" for "C/mno.").
    const byStreet = new Set(rankStopsByName(stops, query, 50).map(r => r.stop.id))
    stops = stops.filter(s => 
      s.name.toLowerCase().includes(query) || 
      s.id.includes(query) ||
      byStreet.has(s.id)
    )
  }

  // Sort by distance if nearby mode and has location
  if (showNearby.value && geolocation.userLocation.value) {
    stops = stops
      .map(s => ({
        ...s,
        distance: geolocation.getDistanceToStop(s)
      }))
      .filter(s => s.distance !== null && s.distance < 2) // Within 2km
      .sort((a, b) => (a.distance || 0) - (b.distance || 0))
  } else {
    // Sort numerically by ID
    stops = stops.sort((a, b) => parseInt(a.id) - parseInt(b.id))
  }

  return stops
})

function goToStop(stop: { id: string; name: string }) {
  storage.addRecent('stop', stop.id, stop.name)
  router.push(localePath(`/stop/${stop.id}`))
}

function toggleFavorite(stop: { id: string; name: string }) {
  storage.toggleFavorite('stop', stop.id, stop.name)
}

async function handleNearbyToggle(v: boolean) {
  if (v) {
    const success = await geolocation.requestLocation()
    if (!success && geolocation.isTooFar.value) {
      useToast().add({
        title: 'Ubicación lejana',
        description: 'Estás a más de 15km de Salamanca.',
        icon: 'i-lucide-map-pin-off',
        color: 'warning'
      })
      showNearby.value = false
    }
  }
}

// Set map context on mount
onMounted(() => {
  mapStore.setContextToStopsListPage()
  if (showNearby.value) {
    geolocation.requestLocation()
  }
})
</script>

<template>
  <div class="md:flex md:min-h-full relative" v-track-view="'stops_page'">
    <!-- MapPreview: hidden on mobile, left sticky on desktop -->
    <div class="hidden md:block md:flex-1 md:sticky md:top-16 md:h-[calc(100vh-4rem)] shrink-0 md:order-first z-0">
      <MapPreview height="h-[50vh] md:h-full" />
    </div>

    <!-- Content (right side on desktop, full width on mobile) -->
    <div class="w-full md:w-[400px] lg:w-[450px] shrink-0 px-4 py-6 space-y-4 pointer-events-auto relative z-10 ml-auto" id="mapPreviewContainer__">
    <!-- Header -->
    <div class="glass-card p-5">
      <h1 class="text-2xl font-bold text-gray-900 dark:text-white mb-1">
        {{ $t('stops.title') }}
      </h1>
      <p class="text-gray-500 dark:text-gray-400">
        {{ allStops?.length || 0 }} {{ $t('stops.available') }}
      </p>
    </div>

    <!-- Search and filters -->
    <div class="glass-card p-4 space-y-3">
      <SearchInput
        v-model="searchQuery"
        :placeholder="$t('lines.search')"
      />
      
      <!-- Nearby toggle -->
      <div 
        v-if="!searchQuery"
        class="flex items-center justify-between bg-white/50 dark:bg-gray-800/50 rounded-lg p-3"
        v-track-click="'stops_toggle_nearby'"
      >
        <div class="flex items-center gap-2">
          <UIcon 
            name="i-lucide-navigation" 
            class="w-5 h-5"
            :class="geolocation.isLocating.value ? 'animate-spin text-primary-500' : 'text-gray-400'"
          />
          <span class="text-sm text-gray-700 dark:text-gray-300">
            {{ $t('stops.sort_nearby') }}
          </span>
        </div>
        <USwitch 
          v-model="showNearby"
          :loading="geolocation.isLocating.value"
          @update:model-value="handleNearbyToggle"
        />
      </div>
    </div>

    <!-- Stops list -->
    <div class="glass-card p-4">
      <BusStops
        :stops="filteredStops"
        :loading="isLoading"
        :show-favorite="true"
        :show-distance="showNearby && !!geolocation.userLocation.value"
        :show-lines="true"
        @select="goToStop"
        @toggle-favorite="toggleFavorite"
      />

      <!-- Empty state for nearby -->
      <div 
        v-if="!isLoading && showNearby && filteredStops.length === 0 && !searchQuery"
        class="text-center py-8 text-gray-500"
      >
        <UIcon name="i-lucide-map-pin-off" class="w-10 h-10 mx-auto mb-3 opacity-50" />
        <p>{{ $t('stops.no_nearby') }}</p>
        <p class="text-sm mt-1">{{ $t('stops.try_disabling') }}</p>
      </div>
    </div>
    </div>
  </div>
</template>
